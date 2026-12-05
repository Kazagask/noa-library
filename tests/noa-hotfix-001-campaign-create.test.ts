import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, campaignCreateV3, authorityFrozen } from '../apps/sites/src/storage-v3.js';
import { AUTHORITY_MATRIX } from '../apps/sites/src/authority-matrix.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup(opts: { frozen?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-hotfix-001-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'hotfix-owner';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc, { frozen: opts.frozen ?? false });
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_REPAIR_SECRET: 'hotfix-secret' };
  let id = 0;
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, env, {});
    const json: any = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const listTools = async () => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list', params: {} })
    });
    const json: any = await (await worker.fetch(req, env, {})).json();
    return json.result.tools;
  };
  return { dir, db, owner, env, call: (name: string, args: Record<string, any> = {}) => callAs(owner, name, args), callAs, listTools, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const NEW = { campaignId: 'FADING-STARS', worldlineId: 'wl-main', title: '群星亦有黄昏', worldId: 'fading-stars' };

test('campaign_create 已注册，Schema 严格且与权威矩阵一致', async () => {
  const s = await setup();
  try {
    const list = await s.listTools();
    const tool = list.find((t: any) => t.name === 'campaign_create');
    assert.ok(tool, 'campaign_create 必须在 tools/list 中暴露');
    assert.deepEqual([...tool.inputSchema.required].sort(), ['campaignId', 'idempotencyKey', 'title', 'worldlineId']);
    assert.equal(tool.inputSchema.additionalProperties, false);
    for (const p of ['campaignId', 'worldlineId', 'title', 'worldId', 'idempotencyKey']) assert.ok(tool.inputSchema.properties[p], `缺少参数 ${p}`);
    assert.equal(tool.inputSchema.properties.campaignId.pattern, '^[a-zA-Z0-9_-]{1,64}$');
    assert.equal(tool.inputSchema.properties.worldlineId.pattern, '^wl-[a-zA-Z0-9_-]{1,64}$');
    assert.equal(tool.inputSchema.properties.idempotencyKey.pattern, '^[a-zA-Z0-9_.:-]{4,128}$');
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.deepEqual(Object.keys(AUTHORITY_MATRIX).sort(), list.map((t: any) => t.name).sort());
    assert.equal(AUTHORITY_MATRIX.campaign_create.access, 'write');
    assert.equal(AUTHORITY_MATRIX.campaign_create.status, 'adapted');
    assert.equal(AUTHORITY_MATRIX.campaign_create.scope, 'admin');
  } finally { s.close(); }
});

test('正式创建原子落库，可被列表发现、独立读取并恢复', async () => {
  const s = await setup();
  try {
    const before = await s.call('campaign_list');
    assert.deepEqual(before.data.campaigns.map((c: any) => c.id), ['demo']);
    const created = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-CREATE-01' });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(created.data.campaignId, 'FADING-STARS');
    assert.equal(created.data.worldlineId, 'wl-main');
    assert.equal(created.data.title, '群星亦有黄昏');
    assert.equal(created.data.revision, 1);
    assert.equal(created.data.rngInitialized, false);
    assert.equal(created.data.rngCursor, null);
    assert.equal(created.data.receipt.op, 'campaign_create');

    const after = await s.call('campaign_list');
    assert.ok(after.data.campaigns.some((c: any) => c.id === 'FADING-STARS' && c.title === '群星亦有黄昏' && c.worldlines.includes('wl-main')), JSON.stringify(after));

    const read = await s.call('state_read', { campaignId: 'FADING-STARS', worldlineId: 'wl-main' });
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.data.revision, 1);
    assert.equal(read.data.state.rng, null);
    assert.deepEqual(read.data.state.actors, {});
    assert.deepEqual(read.data.state.inventory, []);
    const boot = await s.call('session_bootstrap', { campaignId: 'FADING-STARS', worldlineId: 'wl-main', viewer: 'gm' });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    assert.equal(boot.data.campaignId, 'FADING-STARS');
    assert.equal(boot.data.revision, 1);
    const recover = await s.call('session_recover', { campaignId: 'FADING-STARS', worldlineId: 'wl-main' });
    assert.equal(recover.ok, true, JSON.stringify(recover));

    const rows = await s.db.prepare('SELECT * FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, 'FADING-STARS').all();
    assert.equal(rows.results.length, 1);
    const components = await s.db.prepare('SELECT count(*) n FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(s.owner, 'FADING-STARS', 'wl-main').first();
    assert.ok(components.n > 0, '初始状态必须写入组件存储');
    const active = JSON.parse((await s.db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(s.owner, 'active').first()).body);
    assert.deepEqual(active, { campaignId: 'demo', worldlineId: 'wl-main' });
  } finally { s.close(); }
});

test('幂等重放返回原回执，冲突与重复 ID 创建被拒绝', async () => {
  const s = await setup();
  try {
    const first = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-CREATE-02' });
    assert.equal(first.ok, true, JSON.stringify(first));
    const headBefore = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    const replay = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-CREATE-02' });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);
    assert.equal(replay.data.revision, first.data.revision);
    const headAfter = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    assert.equal(headAfter.version, headBefore.version, '重放不得再次推进 head');

    const conflict = await s.call('campaign_create', { ...NEW, title: '另一个标题', idempotencyKey: 'HS001-CREATE-02' });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'idempotency_conflict');

    const duplicateId = await s.call('campaign_create', { ...NEW, title: '覆盖尝试', idempotencyKey: 'HS001-CREATE-03' });
    assert.equal(duplicateId.ok, false, JSON.stringify(duplicateId));
    assert.equal(duplicateId.code, 'campaign_exists');
    const list = await s.call('campaign_list');
    assert.equal(list.data.campaigns.filter((c: any) => c.id === 'FADING-STARS').length, 1);
    assert.equal(list.data.campaigns.find((c: any) => c.id === 'FADING-STARS').title, '群星亦有黄昏', '已存在 Campaign 不得被覆盖');
  } finally { s.close(); }
});

test('RNG 不隐式初始化；显式 runtime_init 后可通过既有接口继续写入', async () => {
  const s = await setup();
  try {
    const created = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-CREATE-04' });
    assert.equal(created.ok, true, JSON.stringify(created));
    const scope = { campaignId: NEW.campaignId, worldlineId: NEW.worldlineId };
    const earlyRoll = await s.call('runtime_execute', { ...scope, skill: 1, difficulty: 1, expectedRevision: 1, idempotencyKey: 'HS001-EARLY-ROLL' });
    assert.equal(earlyRoll.ok, false);
    assert.equal(earlyRoll.code, 'rng_unavailable');
    const init = await s.call('runtime_init', { ...scope, expectedRevision: 1, idempotencyKey: 'HS001-INIT-01' });
    assert.equal(init.ok, true, JSON.stringify(init));
    assert.equal(init.data.revision, 2);
    assert.equal(init.data.rng.cursor, 0);
    const roll = await s.call('runtime_execute', { ...scope, skill: 1, difficulty: 1, expectedRevision: 2, idempotencyKey: 'HS001-ROLL-01' });
    assert.equal(roll.ok, true, JSON.stringify(roll));
    const commit = await s.call('state_commit', { ...scope, expectedRevision: 3, changes: { flags: { hs001Created: true } }, idempotencyKey: 'HS001-STATE-01' });
    assert.equal(commit.ok, true, JSON.stringify(commit));
    const read = await s.call('state_read', scope);
    assert.equal(read.data.state.flags.hs001Created, true);
    const memory = await s.call('memory_record', { ...scope, kind: 'entity', data: { id: 'person.hs001', type: 'person', name: '试演角色', knownBy: ['*'] }, idempotencyKey: 'HS001-MEM-01' });
    assert.equal(memory.ok, true, JSON.stringify(memory));
    const event = await s.call('event_commit', { ...scope, eventId: 'HS001-EVENT-01', expectedRevision: 4, idempotencyKey: 'HS001-EVENT-01', statePatch: { flags: { hs001Event: true } } });
    assert.equal(event.ok, true, JSON.stringify(event));
  } finally { s.close(); }
});

test('全局 Persona、active 与既有 Campaign 数据不变；跨 Campaign 状态与记忆隔离', async () => {
  const s = await setup();
  try {
    const personaBefore = await s.call('persona_load');
    assert.equal(personaBefore.ok, true);
    const demoBefore = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main' });
    const demoHash = sha256(JSON.stringify(demoBefore.data.state));
    const created = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-CREATE-05' });
    assert.equal(created.ok, true, JSON.stringify(created));
    const scope = { campaignId: NEW.campaignId, worldlineId: NEW.worldlineId };
    const commit = await s.call('state_commit', { ...scope, expectedRevision: 1, changes: { flags: { onlyNewCampaign: true } }, idempotencyKey: 'HS001-ISO-STATE' });
    assert.equal(commit.ok, true, JSON.stringify(commit));
    const memory = await s.call('memory_record', { ...scope, kind: 'entity', data: { id: 'person.hs001-isolated', type: 'person', name: '仅新 Campaign', knownBy: ['*'] }, idempotencyKey: 'HS001-ISO-MEM' });
    assert.equal(memory.ok, true, JSON.stringify(memory));

    const personaAfter = await s.call('persona_load');
    assert.equal(sha256(JSON.stringify(personaAfter.data)), sha256(JSON.stringify(personaBefore.data)), '全局 Persona 不得变化');
    const newPersona = await s.call('persona_load', { campaignId: 'FADING-STARS' });
    assert.equal(newPersona.data.personaId, personaBefore.data.personaId, '新 Campaign 按引用绑定全局 Persona');
    const demoAfter = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main' });
    assert.equal(sha256(JSON.stringify(demoAfter.data.state)), demoHash, '既有 Campaign 状态不得变化');
    assert.equal(demoAfter.data.state.flags?.onlyNewCampaign, undefined);
    const demoRecall = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', query: '仅新 Campaign', viewer: 'gm' });
    assert.equal(demoRecall.ok, true, JSON.stringify(demoRecall));
    assert.ok(!JSON.stringify(demoRecall.data).includes('person.hs001-isolated'), '记忆不得跨 Campaign 泄漏');
    const receipts = await s.db.prepare('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND worldline_id=?').bind(s.owner, 'wl-main').all();
    assert.ok(receipts.results.length >= 1);
  } finally { s.close(); }
});

test('V2、冻结、QA 作用域、非法参数与未授权调用正确拒绝', async () => {
  const v2Dir = mkdtempSync(join(tmpdir(), 'noa-hotfix-001-v2-'));
  const v2Db = new D1Sqlite(join(v2Dir, 'v2.sqlite'));
  applyMigrations(v2Db, SITES);
  const v2Owner = 'v2-owner';
  await promoteVault(v2Db, v2Owner, { dryRun: false }, null, initialVault());
  const v2Env = { DB: v2Db, NOA_REPAIR_OWNER: v2Owner };
  try {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': v2Owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'campaign_create', arguments: { ...NEW, idempotencyKey: 'HS001-V2-01' } } })
    });
    const json: any = await (await worker.fetch(req, v2Env, {})).json();
    const nonV3 = JSON.parse(json.result.content[0].text);
    assert.equal(nonV3.code, 'v3_governance_not_adapted');
  } finally { v2Db.close(); rmSync(v2Dir, { recursive: true, force: true }); }

  const frozen = await setup({ frozen: true });
  try {
    assert.equal(await authorityFrozen(frozen.db, frozen.owner), true);
    const blocked = await frozen.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-FROZEN' });
    assert.equal(blocked.code, 'authority_frozen');
  } finally { frozen.close(); }

  const s = await setup();
  try {
    const qa = await s.call('campaign_create', { ...NEW, campaignId: 'QA-HS001', worldlineId: 'wl-qa', idempotencyKey: 'HS001-QA' });
    assert.equal(qa.code, 'invalid_arguments');
    const badWl = await s.call('campaign_create', { ...NEW, worldlineId: 'main', idempotencyKey: 'HS001-BADWL' });
    assert.equal(badWl.code, 'invalid_arguments');
    const noTitle = await s.call('campaign_create', { ...NEW, title: '', idempotencyKey: 'HS001-NOTITLE' });
    assert.equal(noTitle.code, 'invalid_arguments');
    const denied = await s.callAs('other-user', 'campaign_create', { ...NEW, idempotencyKey: 'HS001-DENIED' });
    assert.equal(denied.code, 'permission_denied');
    const list = await s.call('campaign_list');
    assert.deepEqual(list.data.campaigns.map((c: any) => c.id), ['demo'], '任何拒绝路径都不得留下 Campaign');
  } finally { s.close(); }
});

test('事务中途失败完整回滚，原幂等键可安全重试', async () => {
  const s = await setup();
  try {
    const headBefore = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    const failingDb = Object.create(s.db);
    failingDb.batch = async () => { throw new Error('injected_batch_failure'); };
    const input = { ...NEW, idempotencyKey: 'HS001-ROLLBACK' };
    await assert.rejects(() => campaignCreateV3(failingDb, s.owner, input), /injected_batch_failure/);
    const rows = await s.db.prepare('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, 'FADING-STARS').first();
    assert.equal(rows.n, 0, '失败后不得留下 revision 半成品');
    const docs = await s.db.prepare('SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family LIKE ?').bind(s.owner, 'manifest:FADING-STARS:%').first();
    assert.equal(docs.n, 0, '失败后不得留下 manifest 半成品');
    const headAfter = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    assert.equal(headAfter.version, headBefore.version, '失败后 head 版本不得变化');
    const retry = await s.call('campaign_create', input);
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.notEqual(retry.data.duplicate, true, '失败事务不得占用幂等键');
  } finally { s.close(); }
});

test('并发不同幂等键创建同一 ID 只有一个成功，不产生重复世界线', async () => {
  const s = await setup();
  try {
    const [a, b] = await Promise.all([
      s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-RACE-A' }),
      s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-RACE-B' })
    ]);
    assert.deepEqual([a.ok, b.ok].sort(), [false, true], JSON.stringify({ a, b }));
    const failed = a.ok ? b : a;
    assert.ok(['campaign_exists', 'concurrent_write'].includes(failed.code), JSON.stringify(failed));
    const rows = await s.db.prepare('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, 'FADING-STARS').first();
    assert.equal(rows.n, 1);
  } finally { s.close(); }
});
