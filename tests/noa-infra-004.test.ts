import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { sha256 } from '../packages/core/shared.ts';
import { openLocalDb } from '../packages/local/d1-sqlite.ts';
import worker from '../apps/sites/src/worker.js';
import {
  RECOVERY_BATCH_FORMAT, RECOVERY_MANIFEST_FORMAT, normalizeBatch, recoveryBatchSha256,
  ensureRecoverySchema, verificationPlan, recoveryRepairDemo, recoveryVerify,
  recoveryFinalize, recoveryStatus
} from '../apps/sites/src/recovery-batch.js';
import { initialVault } from '../apps/sites/src/vault.js';

const ROOT = resolve(process.cwd());
const DATA_OWNER = 'save481-recovery';
const CALLER = 'sites-owner';
const SESSION = 'rec-62a789646453a20b';
const ROW_SHA = 'c6b6271f00f0c35d6228d62061008d6023622b3db12f6a563f24a80a90358442';
const DOCUMENT = JSON.stringify(initialVault());
const EMPTY_TABLE_SHA = sha256([]);
const OTHER_TABLE_SEGMENTS = 37;
const PRESERVED_SEGMENTS = 10 + OTHER_TABLE_SEGMENTS;

type Db = ReturnType<typeof openLocalDb>;

function makeHostedManifest() {
  const batch = {
    format: RECOVERY_BATCH_FORMAT, version: 1, batchId: 'b-000', ordinal: 0,
    records: [{ table: 'noa_v3_index', columns: ['owner_id', 'kind', 'key', 'value'], rows: [[DATA_OWNER, 'probe', 'hosted', '1']] }]
  };
  const normalized = normalizeBatch(batch);
  assert.equal(normalized.ok, true);
  const tableHashes: Record<string, { rows: number; sha256: string }> = {};
  for (let i = 0; i < OTHER_TABLE_SEGMENTS; i++) tableHashes[`table:probe-${String(i).padStart(2, '0')}`] = { rows: 0, sha256: EMPTY_TABLE_SHA };
  tableHashes.noa_vault = { rows: 0, sha256: EMPTY_TABLE_SHA };
  const manifest = {
    format: RECOVERY_MANIFEST_FORMAT, version: 1,
    ownerMapping: { target: DATA_OWNER, env: 'NOA_RECOVERY_OWNER' },
    maxRequestBytes: 1_950_000,
    evidence: { revision: 1550, rngCursor: 657, rngSeed: 1581654255, counts: {}, tableHashes },
    batches: [{ batchId: 'b-000', ordinal: 0, sha256: recoveryBatchSha256(batch), rows: 1, bytes: normalized.data.bytes }],
    order: ['b-000']
  };
  return { manifest, manifestSha256: sha256(manifest) };
}

/** Reproduce the hosted baseline: applying session, 397/15182 imported, 38 segment evidence rows. */
async function seedHosted(db: Db, options: {
  document?: string | null;
  version?: number;
  otherOwner?: boolean;
  pointer?: boolean;
  batches?: number;
} = {}) {
  await ensureRecoverySchema(db);
  const { manifest, manifestSha256 } = makeHostedManifest();
  const at = new Date().toISOString();
  await db.prepare('INSERT INTO noa_recovery_session VALUES (?,?,?,?,?,?,?,?,?,?,NULL)')
    .bind(DATA_OWNER, SESSION, manifestSha256, JSON.stringify(manifest), 'applying', 397, 397, 15182, 15182, at).run();
  const totalBatches = options.batches ?? 397;
  for (let i = 0; i < totalBatches; i++) {
    const rows = i === totalBatches - 1 ? 15182 - (totalBatches - 1) * 38 : 38;
    await db.prepare('INSERT INTO noa_recovery_batch VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(DATA_OWNER, SESSION, `b-${String(i).padStart(3, '0')}`, i, 'a'.repeat(64), rows, 1000, 'applied', at).run();
  }
  await db.prepare('INSERT INTO noa_v3_head (owner_id,generation,version,migration) VALUES (?,?,?,?)')
    .bind(DATA_OWNER, 'gen-1550', 1, JSON.stringify({ generation: 'gen-1550', status: 'complete' })).run();
  const failedChecks = [{
    name: 'table:noa_vault', ok: false, actualRows: 1, expectedRows: 0,
    actualSha256: ROW_SHA, expectedSha256: EMPTY_TABLE_SHA
  }];
  for (const segment of verificationPlan(manifest)) {
    const checks = segment.id === 'table:noa_vault' ? failedChecks : [];
    await db.prepare('INSERT INTO noa_recovery_verify VALUES (?,?,?,?,?,?,?,?)')
      .bind(DATA_OWNER, SESSION, segment.id, 'done', 0, '{}', JSON.stringify(checks), at).run();
  }
  const document = options.document === undefined ? DOCUMENT : options.document;
  if (document !== null) {
    await db.prepare('INSERT INTO noa_vault(owner_id,version,document) VALUES (?,?,?)')
      .bind(DATA_OWNER, options.version ?? 0, document).run();
  }
  if (options.otherOwner) {
    await db.prepare('INSERT INTO noa_vault(owner_id,version,document) VALUES (?,?,?)')
      .bind('other-owner', 0, DOCUMENT).run();
  }
  if (options.pointer) {
    await db.prepare('INSERT OR REPLACE INTO noa_authority_pointer VALUES (?,?,?,?,?)')
      .bind(DATA_OWNER, 'v3', 'gen-1550', 1, at).run();
  }
  return { manifest, manifestSha256 };
}

const readEvidence = async (db: Db) => (await db.prepare(
  "SELECT segment,status,cursor,data,checks FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment!='table:noa_vault' ORDER BY segment"
).bind(DATA_OWNER, SESSION).all()).results;

const vaultCount = async (db: Db, owner = DATA_OWNER) =>
  Number((await db.prepare('SELECT count(*) n FROM noa_vault WHERE owner_id=?').bind(owner).first())?.n ?? 0);

test('INFRA-004 applying 期间普通业务接口不初始化 DEMO，恢复工具仍可用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra004-isolation-'));
  const db = openLocalDb(join(dir, 'isolation.sqlite'), join(ROOT, 'apps/sites'));
  try {
    await seedHosted(db, { document: null });
    const env = {
      DB: db, NOA_REPAIR_OWNER: CALLER, NOA_RECOVERY_OWNER: DATA_OWNER,
      NOA_RECOVERY_MODE: 'isolated', NOA_MACHINE_SECRET: 'test-machine-secret'
    };
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const request = new Request('https://sites.local/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': CALLER },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      });
      const response = await (worker.fetch as any)(request, env, {});
      return JSON.parse((await response.json()).result.content[0].text);
    };
    const blocked = await call('campaign_list');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'recovery_in_progress');
    assert.equal(await vaultCount(db), 0, '普通业务读取不得触发 initialVault() 初始化');

    const admin = await (worker.fetch as any)(new Request('https://sites.local/api/admin', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': CALLER },
      body: JSON.stringify({ op: 'list' })
    }), env, {});
    assert.equal(admin.status, 409);
    assert.equal((await admin.json()).code, 'recovery_in_progress');
    assert.equal(await vaultCount(db), 0);

    const recovery = await call('recovery_status', { sessionId: SESSION });
    assert.equal(recovery.ok, true, JSON.stringify(recovery));
    assert.equal(recovery.data.state, 'applying');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-004 精确 DEMO 清理：其他分段/owner 不变，单段重验与重复执行安全', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra004-repair-'));
  const db = openLocalDb(join(dir, 'repair.sqlite'), join(ROOT, 'apps/sites'));
  try {
    const { manifestSha256 } = await seedHosted(db, { otherOwner: true });
    const before = await readEvidence(db);
    assert.equal(before.length, PRESERVED_SEGMENTS);
    const context = { isolated: true, ownerAuthenticated: true };
    const first = await recoveryRepairDemo(db, DATA_OWNER, { sessionId: SESSION, manifestSha256 }, context);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.cleaned, true);
    assert.equal(first.data.rowSha256, ROW_SHA);
    assert.equal(await vaultCount(db), 0);
    assert.equal(await vaultCount(db, 'other-owner'), 1);
    assert.deepEqual(await readEvidence(db), before);

    const status = await recoveryStatus(db, DATA_OWNER, { sessionId: SESSION });
    assert.equal(status.data.state, 'applying');
    assert.equal(status.data.manifestSha256, manifestSha256);
    assert.equal(status.data.appliedBatches, 397);
    assert.equal(status.data.appliedRows, 15182);

    const again = await recoveryRepairDemo(db, DATA_OWNER, { sessionId: SESSION, manifestSha256 }, context);
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.data.duplicate, true);
    assert.equal(again.data.cleaned, false);
    assert.deepEqual(await readEvidence(db), before);

    const verified = await recoveryVerify(db, DATA_OWNER, { sessionId: SESSION, segment: 'table:noa_vault', pageSize: 256 });
    assert.equal(verified.ok, true, JSON.stringify(verified));
    assert.equal(verified.data.done, true);
    assert.equal(verified.data.failed, 0);
    assert.equal(verified.data.checks[0].ok, true);
    const after = await recoveryStatus(db, DATA_OWNER, { sessionId: SESSION });
    assert.equal(after.data.verification.done, after.data.verification.total);
    assert.deepEqual(await readEvidence(db), before);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-004 非标准 DEMO、非目标 owner、非零版本与异常前置条件均拒绝且无部分提交', async () => {
  const cases: Array<{ name: string; options: any; args?: any; expected: string }> = [
    { name: '非标准 DEMO', options: { document: JSON.stringify({ ...initialVault(), active: { campaignId: 'tampered', worldlineId: 'wl-main' } }) }, expected: 'recovery_repair_precondition' },
    { name: '非目标 owner', options: { document: null, otherOwner: true }, expected: 'recovery_repair_precondition' },
    { name: '非零版本', options: { version: 1 }, expected: 'recovery_repair_precondition' },
    { name: '权威指针已发布', options: { pointer: true }, expected: 'recovery_authority_conflict' },
    { name: '批次不完整', options: { batches: 396 }, expected: 'recovery_repair_precondition' },
    { name: 'Manifest 哈希不符', options: {}, args: { manifestSha256: '0'.repeat(64) }, expected: 'recovery_manifest_hash' }
  ];
  for (const entry of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'noa-infra004-reject-'));
    const db = openLocalDb(join(dir, 'reject.sqlite'), join(ROOT, 'apps/sites'));
    try {
      const { manifestSha256 } = await seedHosted(db, entry.options);
      const before = await readEvidence(db);
      const result = await recoveryRepairDemo(db, DATA_OWNER, {
        sessionId: SESSION, manifestSha256, ...(entry.args ?? {})
      }, { isolated: true, ownerAuthenticated: true });
      assert.equal(result.ok, false, `${entry.name}: ${JSON.stringify(result)}`);
      assert.equal(result.code, entry.expected, entry.name);
      assert.equal(await vaultCount(db, 'other-owner'), entry.options.otherOwner ? 1 : 0);
      assert.deepEqual(await readEvidence(db), before, `${entry.name} 不得改动其他证据`);
      const evidence = await db.prepare("SELECT checks FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment='table:noa_vault'").bind(DATA_OWNER, SESSION).first();
      assert.ok(evidence, `${entry.name} 失败证据必须保留`);
      assert.equal(JSON.parse(evidence.checks)[0].actualSha256, ROW_SHA);
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  }
});

test('INFRA-004 finalize 原子护栏：额外记录重现时拒绝发布权威指针', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra004-finalize-'));
  const db = openLocalDb(join(dir, 'finalize.sqlite'), join(ROOT, 'apps/sites'));
  try {
    const { manifestSha256 } = await seedHosted(db);
    const context = { isolated: true, ownerAuthenticated: true };
    const repaired = await recoveryRepairDemo(db, DATA_OWNER, { sessionId: SESSION, manifestSha256 }, context);
    assert.equal(repaired.ok, true, JSON.stringify(repaired));
    const verified = await recoveryVerify(db, DATA_OWNER, { sessionId: SESSION, segment: 'table:noa_vault', pageSize: 256 });
    assert.equal(verified.ok, true, JSON.stringify(verified));

    await db.prepare('INSERT INTO noa_vault(owner_id,version,document) VALUES (?,?,?)').bind(DATA_OWNER, 0, DOCUMENT).run();
    const rejected = await recoveryFinalize(db, DATA_OWNER, { sessionId: SESSION });
    assert.equal(rejected.ok, false, JSON.stringify(rejected));
    assert.equal(rejected.code, 'recovery_vault_dirty');
    assert.equal(await vaultCount(db), 1);
    const pointer = await db.prepare('SELECT count(*) n FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(pointer.n, 0, '拒绝时不得写入权威指针');
    assert.equal((await recoveryStatus(db, DATA_OWNER, { sessionId: SESSION })).data.state, 'applying');

    await db.prepare('DELETE FROM noa_vault WHERE owner_id=?').bind(DATA_OWNER).run();
    const finalized = await recoveryFinalize(db, DATA_OWNER, { sessionId: SESSION });
    assert.equal(finalized.ok, true, JSON.stringify(finalized));
    assert.deepEqual(finalized.data.authority, { target: 'v3', frozen: 1, generation: 'gen-1550' });
    assert.equal((await recoveryStatus(db, DATA_OWNER, { sessionId: SESSION })).data.state, 'finalized');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
