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

async function residue(s: any, campaignId: string, worldlineId: string) {
  const single = async (sql: string, ...params: any[]) => (await s.db.prepare(sql).bind(...params).first()).n;
  const owner = s.owner;
  return {
    revision: await single('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', owner, campaignId, worldlineId),
    // 分片 family 形如 manifest:<campaign>:<wl> / working:<campaign>:<wl> /
    // entity:<campaign>:<wl>:<id>；结尾不能要求额外冒号，否则成功创建的
    // manifest/working 永远不会被计数。
    docs: await single('SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family GLOB ?', owner, `*:${campaignId}:${worldlineId}*`),
    components: await single('SELECT count(*) n FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=?', owner, campaignId, worldlineId),
    componentIndex: await single('SELECT count(*) n FROM noa_v3_component_index WHERE owner_id=? AND campaign_id=? AND worldline_id=?', owner, campaignId, worldlineId),
    collectionItems: await single('SELECT count(*) n FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=?', owner, campaignId, worldlineId),
    entities: await single('SELECT count(*) n FROM noa_v3_entity WHERE owner_id=? AND campaign_id=? AND worldline_id=?', owner, campaignId, worldlineId),
    receipts: await single("SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND worldline_id=? AND json_extract(body,'$.receipt.campaignId')=?", owner, worldlineId, campaignId)
  };
}

/** 让前两个创建请求都完成预读取，再按到达顺序提交批次，构造真实 TOCTOU 交错。 */
function gateFirstTwoBatches(db: any) {
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const original = db.batch.bind(db);
  db.batch = async (statements: any[]) => {
    arrived += 1;
    if (arrived === 2) release();
    if (arrived === 1) await gate;
    return original(statements);
  };
  return () => { db.batch = original; };
}

/**
 * 精确复现原 TOCTOU：在首个 campaign_create 完成「Campaign 不存在」预检查后、
 * 读取 head 之前暂停；另一个请求可完整创建。恢复后前者读到最新 head，
 * 唯一能阻止它的必须是写入批次内的 Campaign 唯一性断言。
 */
function pauseBeforeFirstHeadRead(db: any) {
  const originalPrepare = db.prepare.bind(db);
  const headSql = 'SELECT version FROM noa_v3_head WHERE owner_id=?';
  let armed = false;
  let hit = false;
  let reachedResolve!: () => void;
  const reached = new Promise<void>(resolve => { reachedResolve = resolve; });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let versionAfterResume: number | undefined;
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (sql !== headSql || !armed || hit) return statement;
    hit = true;
    return {
      sql,
      params: [],
      bind(...params: any[]) {
        const bound = statement.bind(...params);
        return {
          async all() { return bound.all(); },
          async first() {
            reachedResolve();
            await gate;
            const row = await bound.first();
            versionAfterResume = row?.version;
            return row;
          },
          async run() { return bound.run(); }
        };
      },
      async all() { return statement.all(); },
      async first() { return statement.first(); },
      async run() { return statement.run(); }
    };
  };
  return {
    arm: () => { armed = true; },
    reached,
    resume: () => release(),
    versionAfterResume: () => versionAfterResume,
    restore: () => { db.prepare = originalPrepare; }
  };
}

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

    const read = await s.call('state_read', { campaignId: 'FADING-STARS', worldlineId: 'wl-main',section:'actors',view:'list' });
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.data.revision, 1);
    assert.deepEqual(read.data.items, []);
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
    // 正向证明 residue() 能识别真实存在的 Campaign 分片，而不是恒定返回 0。
    const found = await residue(s, NEW.campaignId, NEW.worldlineId);
    assert.ok(found.docs >= 2, `residue() 必须检测到 manifest/working: ${JSON.stringify(found)}`);
    assert.ok(found.components > 0, JSON.stringify(found));
    assert.equal(found.revision, 1, JSON.stringify(found));
    assert.equal(found.receipts, 1, JSON.stringify(found));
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
    const commit = await s.call('state_commit', { ...scope, expectedRevision: 3, operations:[{op:'set',section:'noa',path:'/hs001Created',value:true}], idempotencyKey: 'HS001-STATE-01' });
    assert.equal(commit.ok, true, JSON.stringify(commit));
    const read = await s.call('state_read', {...scope,section:'noa',view:'value',path:'/hs001Created'});
    assert.equal(read.data.value, true);
    const memory = await s.call('memory_record', { ...scope, kind: 'episode', data: { id: 'ep-hs001', title: '试演角色', summary:'试演角色', knownBy: ['*'] }, idempotencyKey: 'HS001-MEM-01' });
    assert.equal(memory.ok, true, JSON.stringify(memory));
    const event = await s.call('event_commit', { ...scope, eventId: 'HS001-EVENT-01', expectedRevision: 4, idempotencyKey: 'HS001-EVENT-01', operations:[{op:'set',section:'noa',path:'/hs001Event',value:true}] });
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
    const commit = await s.call('state_commit', { ...scope, expectedRevision: 1, operations:[{op:'set',section:'noa',path:'/onlyNewCampaign',value:true}], idempotencyKey: 'HS001-ISO-STATE' });
    assert.equal(commit.ok, true, JSON.stringify(commit));
    const memory = await s.call('memory_record', { ...scope, kind: 'episode', data: { id: 'ep-hs001-isolated', title: '仅新 Campaign', summary:'仅新 Campaign', knownBy: ['*'] }, idempotencyKey: 'HS001-ISO-MEM' });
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
    assert.ok(!JSON.stringify(demoRecall.data).includes('ep-hs001-isolated'), '记忆不得跨 Campaign 泄漏');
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

test('P1: 真实 SQLite 批次中途失败完整回滚，原幂等键可安全重试', async () => {
  const s = await setup();
  try {
    const headBefore = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    const trigger = 'noa_hs001_mid_batch_failure';
    // 前 3 个组件写入成功后，在第 4 个组件 INSERT 时由约束中断真实事务。
    s.db.db.exec(`CREATE TRIGGER ${trigger} BEFORE INSERT ON noa_v3_component
      WHEN NEW.owner_id='${s.owner}' AND NEW.campaign_id='${NEW.campaignId}'
        AND (SELECT count(*) FROM noa_v3_component WHERE owner_id=NEW.owner_id AND campaign_id=NEW.campaign_id)>=3
      BEGIN SELECT RAISE(ABORT,'injected_mid_batch_failure'); END`);
    const originalPrepare = s.db.db.prepare.bind(s.db.db);
    const attempted: string[] = [];
    s.db.db.prepare = ((sql: string) => {
      const statement = originalPrepare(sql);
      return {
        run: (...args: any[]) => { attempted.push(sql); return statement.run(...args); },
        all: (...args: any[]) => statement.all(...args),
        get: (...args: any[]) => statement.get(...args)
      };
    }) as any;
    const input = { ...NEW, idempotencyKey: 'HS001-ROLLBACK' };
    try {
      await assert.rejects(() => campaignCreateV3(s.db, s.owner, input), /injected_mid_batch_failure/);
    } finally {
      s.db.db.prepare = originalPrepare;
      s.db.db.exec(`DROP TRIGGER ${trigger}`);
    }
    assert.ok(attempted.some(sql => sql.includes('UPDATE noa_v3_head')), '失败前必须已执行 head 更新');
    assert.ok(attempted.some(sql => sql.includes('INSERT INTO noa_v3_doc')), '失败前必须已执行 manifest/working 写入');
    assert.ok(attempted.some(sql => sql.includes('INSERT INTO noa_v3_revision')), '失败前必须已执行 revision 写入');
    assert.ok(attempted.filter(sql => sql.includes('INSERT INTO noa_v3_component ')).length >= 3, '失败前必须已执行部分组件写入');

    assert.deepEqual(await residue(s, NEW.campaignId, NEW.worldlineId), {
      revision: 0, docs: 0, components: 0, componentIndex: 0, collectionItems: 0, entities: 0, receipts: 0
    }, '事务中途失败后不得留下任何半成品');
    const headAfter = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    assert.equal(headAfter.version, headBefore.version, '失败后 head 版本必须完整回滚');
    const retry = await s.call('campaign_create', input);
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.notEqual(retry.data.duplicate, true, '失败事务不得占用幂等键');
  } finally { s.close(); }
});

test('P0: 可控交错的 Campaign 级并发唯一性（同 Campaign、不同 Worldline、不同幂等键）', async () => {
  const s = await setup();
  let restore = () => {};
  try {
    restore = gateFirstTwoBatches(s.db);
    const [a, b] = await Promise.all([
      s.call('campaign_create', { ...NEW, worldlineId: 'wl-main', idempotencyKey: 'HS001-INTERLEAVE-A' }),
      s.call('campaign_create', { ...NEW, worldlineId: 'wl-branch', title: '并发分支', idempotencyKey: 'HS001-INTERLEAVE-B' })
    ]);
    restore(); restore = () => {};
    const winner = a.ok ? a : b;
    const loser = a.ok ? b : a;
    assert.equal(winner.ok, true, JSON.stringify({ a, b }));
    assert.equal(loser.ok, false, JSON.stringify({ a, b }));
    assert.ok(['campaign_exists', 'concurrent_write'].includes(loser.code), JSON.stringify(loser));
    const losingWl = winner.data.worldlineId === 'wl-main' ? 'wl-branch' : 'wl-main';
    assert.deepEqual(await residue(s, NEW.campaignId, losingWl), {
      revision: 0, docs: 0, components: 0, componentIndex: 0, collectionItems: 0, entities: 0, receipts: 0
    }, '失败方不得留下任何 Campaign 分片');
    const list = await s.call('campaign_list');
    const entries = list.data.campaigns.filter((c: any) => c.id === NEW.campaignId);
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].worldlines, [winner.data.worldlineId]);
    const receipts = await s.db.prepare("SELECT idempotency_key,worldline_id FROM noa_v3_tx WHERE owner_id=? AND json_extract(body,'$.receipt.campaignId')=?").bind(s.owner, NEW.campaignId).all();
    assert.equal(receipts.results.length, 1, '只允许一个成功回执');
    assert.equal(receipts.results[0].idempotency_key,
      [NEW.campaignId, winner.data.worldlineId, winner.data.receipt.idempotencyKey].join(':'));
    const retry = await s.call('campaign_create', {
      ...NEW, worldlineId: winner.data.worldlineId, title: winner.data.title, worldId: winner.data.worldId,
      idempotencyKey: winner.data.receipt.idempotencyKey
    });
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.data.duplicate, true);
    assert.equal(retry.data.receipt.id, winner.data.receipt.id);
  } finally { restore(); s.close(); }
});

test('P0: 精确 TOCTOU 交错——B 预检后暂停、A 创建完成、B 读最新 head 仍被批次内断言拒绝', async () => {
  const s = await setup();
  const hook = pauseBeforeFirstHeadRead(s.db);
  let bPromise: Promise<any> | undefined;
  let resumed = false;
  const resume = () => { if (!resumed) { resumed = true; hook.resume(); } };
  try {
    const headBefore = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    hook.arm();
    bPromise = s.call('campaign_create', {
      ...NEW, worldlineId: 'wl-branch', title: 'TOCTOU 分支', idempotencyKey: 'HS001-TOCTOU-B'
    });
    await hook.reached;
    // B 已完成 Campaign 不存在预检查，但在读取 head 之前被精确暂停。
    const beforeA = await s.db.prepare('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, NEW.campaignId).first();
    assert.equal(beforeA.n, 0, '交错点必须在 B 预检确认 Campaign 不存在之后');
    const a = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-TOCTOU-A' });
    assert.equal(a.ok, true, JSON.stringify(a));
    const headAfterA = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    assert.equal(headAfterA.version, headBefore.version + 1, 'A 必须完整推进 head');
    resume();
    const b = await bPromise;
    assert.equal(b.ok, false, 'B 读取最新 head 后必须被 Campaign 唯一性断言拒绝');
    assert.equal(b.code, 'campaign_exists', JSON.stringify(b));
    assert.equal(hook.versionAfterResume(), headAfterA.version, 'B 必须读取到 A 已提交的最新 head');
    assert.deepEqual(await residue(s, NEW.campaignId, 'wl-branch'), {
      revision: 0, docs: 0, components: 0, componentIndex: 0, collectionItems: 0, entities: 0, receipts: 0
    }, '被拒绝的 B 不得留下任何分片');
    const list = await s.call('campaign_list');
    assert.deepEqual(list.data.campaigns.find((c: any) => c.id === NEW.campaignId).worldlines, ['wl-main']);
  } finally {
    resume();
    if (bPromise) await bPromise.catch(() => {});
    hook.restore();
    s.close();
  }
});

test('P0: 相同请求并发提交后，原幂等键重试取得原成功回执', async () => {
  const s = await setup();
  let restore = () => {};
  try {
    restore = gateFirstTwoBatches(s.db);
    const input = { ...NEW, idempotencyKey: 'HS001-SAME-CONCURRENT' };
    const [a, b] = await Promise.all([s.call('campaign_create', input), s.call('campaign_create', input)]);
    restore(); restore = () => {};
    const winner = a.ok ? a : b;
    const loser = a.ok ? b : a;
    assert.equal(winner.ok, true, JSON.stringify({ a, b }));
    assert.equal(loser.ok, false, JSON.stringify({ a, b }));
    assert.ok(['campaign_exists', 'concurrent_write'].includes(loser.code), JSON.stringify(loser));
    const retry = await s.call('campaign_create', input);
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.data.duplicate, true);
    assert.equal(retry.data.receipt.id, winner.data.receipt.id);
    const rows = await s.db.prepare('SELECT count(*) n FROM noa_v3_revision WHERE owner_id=? AND campaign_id=?').bind(s.owner, NEW.campaignId).first();
    assert.equal(rows.n, 1, '并发重放不得创建第二个世界线');
    const receipts = await s.db.prepare('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?').bind(s.owner, [NEW.campaignId, NEW.worldlineId, input.idempotencyKey].join(':')).first();
    assert.equal(receipts.n, 1);
  } finally { restore(); s.close(); }
});

test('RNG: 已初始化随机流不得被 state_commit / event_commit 清空、换 seed 或回退 cursor', async () => {
  const s = await setup();
  try {
    const created = await s.call('campaign_create', { ...NEW, idempotencyKey: 'HS001-RNG-PROTECT-CREATE' });
    assert.equal(created.ok, true, JSON.stringify(created));
    const scope = { campaignId: NEW.campaignId, worldlineId: NEW.worldlineId };
    const init = await s.call('runtime_init', { ...scope, expectedRevision: 1, idempotencyKey: 'HS001-RNG-PROTECT-INIT' });
    assert.equal(init.ok, true, JSON.stringify(init));
    const roll = await s.call('runtime_execute', { ...scope, skill: 1, difficulty: 1, expectedRevision: 2, idempotencyKey: 'HS001-RNG-PROTECT-ROLL' });
    assert.equal(roll.ok, true, JSON.stringify(roll));
    const protectedRng = (await s.call('session_bootstrap', {...scope,viewer:'gm'})).data.state.rng;
    assert.equal(protectedRng.cursor, 1);
    assert.ok(Number.isInteger(protectedRng.seed));

    const attempts: Array<[string, Record<string, any>]> = [
      ['state_commit', { ...scope, expectedRevision: 3, changes: { rng: null }, idempotencyKey: 'HS001-RNG-CLEAR' }],
      ['state_commit', { ...scope, expectedRevision: 3, changes: { rng: { algorithm: 'mulberry32', seed: 1, cursor: 0 } }, idempotencyKey: 'HS001-RNG-REPLACE' }],
      ['state_commit', { ...scope, expectedRevision: 3, changes: { rngCursor: 0 }, idempotencyKey: 'HS001-RNG-REWIND' }],
      ['event_commit', { ...scope, eventId: 'HS001-RNG-EVENT-CLEAR', expectedRevision: 3, idempotencyKey: 'HS001-RNG-EVENT-CLEAR', statePatch: { rng: null } }],
      ['event_commit', { ...scope, eventId: 'HS001-RNG-EVENT-REPLACE', expectedRevision: 3, idempotencyKey: 'HS001-RNG-EVENT-REPLACE', statePatch: { rng: { seed: 1, cursor: 0 } } }],
      ['event_commit', { ...scope, eventId: 'HS001-RNG-EVENT-REWIND', expectedRevision: 3, idempotencyKey: 'HS001-RNG-EVENT-REWIND', statePatch: { rngCursor: 0 } }]
    ];
    for (const [name, args] of attempts) {
      const result = await s.call(name, args);
      assert.equal(result.ok, false, `${name} 不得改写 RNG: ${JSON.stringify(result)}`);
      assert.equal(result.code, 'v5_operations_required', JSON.stringify(result));
    }
    const after = await s.call('session_bootstrap', {...scope,viewer:'gm'});
    assert.deepEqual(after.data.state.rng, protectedRng, 'RNG seed 与 cursor 必须保持原值');
    assert.equal(after.data.revision, 3, '所有拒绝路径都不得推进 revision');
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
