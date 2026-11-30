import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import '../apps/sites/src/shared-hash.ts';
import { sha256 } from '../packages/core/shared.ts';
import { openLocalDb } from '../packages/local/d1-sqlite.ts';
import worker from '../apps/sites/src/worker.js';
import {
  RECOVERY_BATCH_FORMAT, RECOVERY_MANIFEST_FORMAT, normalizeBatch, recoveryBatchSha256,
  recoveryBegin, recoveryPush, recoveryStatus, recoveryVerify, recoveryFinalize, recoveryAbort
} from '../apps/sites/src/recovery-batch.js';
import { unfreezeAuthority } from '../apps/sites/src/storage-v3.js';
import { initialVault } from '../apps/sites/src/vault.js';
import { prepareBatches } from '../scripts/noa-infra-003.mjs';

const ROOT = resolve(process.cwd());
const ARTIFACT = join(ROOT, 'deploy/data/r1550-recovery');
const DATA_OWNER = 'save481-recovery';
const CALLER = 'sites-owner';

function makeBatch(batchId: string, ordinal: number, key: string) {
  return {
    format: RECOVERY_BATCH_FORMAT, version: 1, batchId, ordinal,
    records: [{ table: 'noa_v3_index', columns: ['owner_id', 'kind', 'key', 'value'], rows: [[DATA_OWNER, 'probe', key, '1']] }]
  };
}

function makeManifest(batches: any[]) {
  const meta = batches.map((batch, ordinal) => {
    const normalized = normalizeBatch(batch);
    assert.equal(normalized.ok, true, JSON.stringify(normalized));
    return { batchId: batch.batchId, ordinal, sha256: recoveryBatchSha256(batch), rows: 1, bytes: normalized.data.bytes };
  });
  return {
    format: RECOVERY_MANIFEST_FORMAT, version: 1,
    ownerMapping: { target: DATA_OWNER, env: 'NOA_RECOVERY_OWNER' },
    maxRequestBytes: 1_950_000,
    evidence: { revision: 1550, rngCursor: 657, rngSeed: 1581654255, counts: {}, tableHashes: {} },
    batches: meta, order: meta.map(row => row.batchId)
  };
}

test('INFRA-003 白名单拒绝任意表与字段', () => {
  const base = makeBatch('b-1', 0, 'a');
  const wrongTable = normalizeBatch({ ...base, records: [{ table: 'sqlite_master', columns: ['name'], rows: [['x']] }] });
  assert.equal(wrongTable.ok, false);
  assert.equal(wrongTable.code, 'recovery_table_not_allowed');
  const wrongField = normalizeBatch({ ...base, records: [{ table: 'noa_v3_index', columns: ['owner_id', 'evil'], rows: [[DATA_OWNER, 'x']] }] });
  assert.equal(wrongField.ok, false);
  assert.equal(wrongField.code, 'recovery_field_not_allowed');
});

test('INFRA-003 owner/session/abort 安全与事务边界', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-boundary-'));
  const db = openLocalDb(join(dir, 'boundary.sqlite'), join(ROOT, 'apps/sites'));
  try {
    const wrongBatch = makeBatch('b-wrong', 0, 'wrong');
    wrongBatch.records[0].rows[0][0] = 'other-owner';
    const wrongManifest = makeManifest([wrongBatch]);
    const wrongBegin = await recoveryBegin(db, DATA_OWNER, { manifest: wrongManifest, manifestSha256: sha256(wrongManifest), sessionId: 'rec-wrong' });
    assert.equal(wrongBegin.ok, true, JSON.stringify(wrongBegin));
    const wrongPush = await recoveryPush(db, DATA_OWNER, {
      sessionId: 'rec-wrong', batchId: 'b-wrong', sha256: recoveryBatchSha256(wrongBatch), batch: wrongBatch
    });
    assert.equal(wrongPush.ok, false);
    assert.equal(wrongPush.code, 'recovery_owner_mismatch');
    const wrongRows = await db.prepare('SELECT count(*) n FROM noa_v3_index WHERE key=?').bind('wrong').first();
    assert.equal(wrongRows.n, 0);
    await recoveryAbort(db, DATA_OWNER, { sessionId: 'rec-wrong' });

    const batch = makeBatch('b-a', 0, 'boundary-a');
    const manifest = makeManifest([batch]);
    const manifestSha256 = sha256(manifest);
    const first = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256, sessionId: 'rec-a' });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256, sessionId: 'rec-b-active' });
    assert.equal(second.ok, false);
    assert.equal(second.code, 'recovery_session_conflict');

    // A non-active session and published authority are independent of this session.
    await db.prepare('INSERT INTO noa_recovery_session (owner_id,session_id,manifest_sha256,manifest,state,expected_batches,applied_batches,expected_rows,applied_rows,started_at,finalized_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(DATA_OWNER, 'rec-b-finalized', 'manual', '{}', 'finalized', 0, 0, 0, 0, new Date().toISOString(), new Date().toISOString()).run();
    await db.prepare('INSERT INTO noa_v3_index (owner_id,kind,key,value) VALUES (?,?,?,?)')
      .bind(DATA_OWNER, 'probe', 'boundary-b', '1').run();
    await db.prepare('INSERT OR REPLACE INTO noa_authority_pointer VALUES (?,?,?,?,?)')
      .bind(DATA_OWNER, 'v3', 'manual-generation', 1, new Date().toISOString()).run();

    const digest = recoveryBatchSha256(batch) as any;
    const pushed = await recoveryPush(db, DATA_OWNER, { sessionId: 'rec-a', batchId: 'b-a', sha256: digest, batch });
    assert.equal(pushed.ok, true, JSON.stringify(pushed));
    const aborted = await recoveryAbort(db, DATA_OWNER, { sessionId: 'rec-a' });
    assert.equal(aborted.ok, true, JSON.stringify(aborted));

    const ownRow = await db.prepare('SELECT count(*) n FROM noa_v3_index WHERE key=?').bind('boundary-a').first();
    assert.equal(ownRow.n, 0);
    const otherRow = await db.prepare('SELECT count(*) n FROM noa_v3_index WHERE key=?').bind('boundary-b').first();
    assert.equal(otherRow.n, 1);
    const otherSession = await db.prepare('SELECT count(*) n FROM noa_recovery_session WHERE session_id=?').bind('rec-b-finalized').first();
    assert.equal(otherSession.n, 1);
    const pointer = await db.prepare('SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.deepEqual({ target: pointer.target, frozen: Number(pointer.frozen), generation: pointer.v3_generation }, { target: 'v3', frozen: 1, generation: 'manual-generation' });
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 默认 DEMO 清理仅在隔离鉴权、内容精确匹配且原子条件下执行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-demo-'));
  const db = openLocalDb(join(dir, 'demo.sqlite'), join(ROOT, 'apps/sites'));
  const otherOwner = 'other-owner';
  const defaultDocument = JSON.stringify(initialVault());
  try {
    for (const owner of [DATA_OWNER, otherOwner]) {
      await db.prepare('INSERT INTO noa_vault(owner_id,version,document) VALUES (?,?,?)').bind(owner, 0, defaultDocument).run();
    }
    const batch = makeBatch('b-demo', 0, 'demo');
    const manifest = makeManifest([batch]);
    const manifestSha256 = sha256(manifest);
    const context = { isolated: true, ownerAuthenticated: true };
    const begin = (ctx: any, sessionId = 'rec-demo') => recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256, sessionId }, ctx);

    const notIsolated = await begin({ isolated: false, ownerAuthenticated: true });
    assert.equal(notIsolated.ok, false);
    assert.equal(notIsolated.code, 'recovery_target_conflict');
    const notOwner = await begin({ isolated: true, ownerAuthenticated: false });
    assert.equal(notOwner.ok, false);
    assert.equal(notOwner.code, 'recovery_target_conflict');

    const tampered = structuredClone(initialVault()) as any;
    tampered.active.campaignId = 'tampered';
    await db.prepare('UPDATE noa_vault SET document=? WHERE owner_id=?').bind(JSON.stringify(tampered), DATA_OWNER).run();
    const wrongContent = await begin(context);
    assert.equal(wrongContent.ok, false);
    assert.equal(wrongContent.code, 'recovery_target_conflict');
    await db.prepare('UPDATE noa_vault SET document=?,version=0 WHERE owner_id=?').bind(defaultDocument, DATA_OWNER).run();

    await db.prepare('INSERT INTO noa_v3_index (owner_id,kind,key,value) VALUES (?,?,?,?)').bind(DATA_OWNER, 'probe', 'demo-v3', '1').run();
    const withV3 = await begin(context);
    assert.equal(withV3.ok, false);
    assert.equal(withV3.code, 'recovery_target_conflict');
    await db.prepare('DELETE FROM noa_v3_index WHERE owner_id=?').bind(DATA_OWNER).run();

    await db.prepare('INSERT OR REPLACE INTO noa_authority_pointer VALUES (?,?,?,?,?)').bind(DATA_OWNER, 'v3', 'demo-generation', 1, new Date().toISOString()).run();
    const withPointer = await begin(context);
    assert.equal(withPointer.ok, false);
    assert.equal(withPointer.code, 'recovery_target_conflict');
    await db.prepare('DELETE FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).run();

    await db.prepare('INSERT INTO noa_recovery_session (owner_id,session_id,manifest_sha256,manifest,state,expected_batches,applied_batches,expected_rows,applied_rows,started_at,finalized_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(DATA_OWNER, 'rec-other', 'manual', '{}', 'finalized', 0, 0, 0, 0, new Date().toISOString(), new Date().toISOString()).run();
    const withSession = await begin(context);
    assert.equal(withSession.ok, false);
    assert.equal(withSession.code, 'recovery_target_conflict');
    await db.prepare('DELETE FROM noa_recovery_session WHERE session_id=?').bind('rec-other').run();

    const originalBatch = (db as any).batch.bind(db);
    (db as any).batch = async () => { throw new Error('forced batch failure'); };
    await assert.rejects(() => begin(context));
    (db as any).batch = originalBatch;
    const afterFailure = await db.prepare('SELECT count(*) n FROM noa_vault WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(afterFailure.n, 1);
    const noSession = await db.prepare('SELECT count(*) n FROM noa_recovery_session WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(noSession.n, 0);

    const rpc = async (env: any, user: string) => {
      const req = new Request('https://sites.local/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': user },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'recovery_begin', arguments: { manifest, manifestSha256, sessionId: 'rec-demo-worker' } } })
      });
      const res = await (worker.fetch as any)(req, env, {});
      const json: any = await res.json();
      return JSON.parse(json.result.content[0].text);
    };
    const base = { DB: db, NOA_REPAIR_OWNER: CALLER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
    const wrongCaller = await rpc({ ...base, NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER }, 'other-user');
    assert.equal(wrongCaller.ok, false);
    assert.equal(wrongCaller.code, 'forbidden');
    const workerNotIsolated = await rpc({ ...base, NOA_RECOVERY_OWNER: DATA_OWNER }, CALLER);
    assert.equal(workerNotIsolated.ok, false);
    assert.equal(workerNotIsolated.code, 'recovery_not_allowed');

    const workerBegin = await rpc({ ...base, NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER }, CALLER);
    assert.equal(workerBegin.ok, true, JSON.stringify(workerBegin));
    assert.equal(workerBegin.data.defaultDemoCleaned, true);
    const cleaned = await db.prepare('SELECT count(*) n FROM noa_vault WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(cleaned.n, 0);
    const untouched = await db.prepare('SELECT document FROM noa_vault WHERE owner_id=?').bind(otherOwner).first();
    assert.equal(untouched.document, defaultDocument);
    const created = await db.prepare('SELECT count(*) n FROM noa_recovery_session WHERE session_id=?').bind('rec-demo-worker').first();
    assert.equal(created.n, 1);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 begin/push/status/abort：幂等、哈希冲突、断点与冲突拒绝', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-unit-'));
  const db = openLocalDb(join(dir, 'unit.sqlite'), join(ROOT, 'apps/sites'));
  try {
    const batchA = makeBatch('b-1', 0, 'a');
    const batchB = makeBatch('b-2', 1, 'b');
    const manifest = makeManifest([batchA, batchB]);
    const manifestSha256 = sha256(manifest);

    const begun = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256 });
    assert.equal(begun.ok, true, JSON.stringify(begun));
    const again = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256 });
    assert.equal(again.ok, true);
    assert.equal(again.data.duplicate, true);

    const digestA = recoveryBatchSha256(batchA) as any;
    const pushed = await recoveryPush(db, DATA_OWNER, { sessionId: begun.data.sessionId, batchId: 'b-1', sha256: digestA, batch: batchA });
    assert.equal(pushed.ok, true, JSON.stringify(pushed));
    const duplicate = await recoveryPush(db, DATA_OWNER, { sessionId: begun.data.sessionId, batchId: 'b-1', sha256: digestA, batch: batchA });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.data.duplicate, true);

    const conflict = await recoveryPush(db, DATA_OWNER, {
      sessionId: begun.data.sessionId, batchId: 'b-1', sha256: digestA,
      batch: makeBatch('b-1', 0, 'different')
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'recovery_sha256_mismatch');

    const early = await recoveryFinalize(db, DATA_OWNER, { sessionId: begun.data.sessionId });
    assert.equal(early.ok, false);
    assert.equal(early.code, 'recovery_incomplete');

    const status = await recoveryStatus(db, DATA_OWNER, { sessionId: begun.data.sessionId });
    assert.equal(status.ok, true);
    assert.equal(status.data.appliedBatches, 1);
    assert.deepEqual(status.data.applied, ['b-1']);

    await recoveryPush(db, DATA_OWNER, { sessionId: begun.data.sessionId, batchId: 'b-2', sha256: recoveryBatchSha256(batchB), batch: batchB });
    const unverified = await recoveryFinalize(db, DATA_OWNER, { sessionId: begun.data.sessionId });
    assert.equal(unverified.ok, false);
    assert.equal(unverified.code, 'recovery_verify_incomplete');

    const targetConflict = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256, sessionId: 'rec-conflict' });
    assert.equal(targetConflict.ok, false);
    assert.equal(targetConflict.code, 'recovery_session_conflict');

    const aborted = await recoveryAbort(db, DATA_OWNER, { sessionId: begun.data.sessionId });
    assert.equal(aborted.ok, true, JSON.stringify(aborted));
    const rows = await db.prepare('SELECT count(*) n FROM noa_v3_index WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(rows.n, 0);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 隔离环境与真实 MCP 身份映射不可绕过', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-auth-'));
  const db = openLocalDb(join(dir, 'auth.sqlite'), join(ROOT, 'apps/sites'));
  try {
    const call = async (env: any, user: string) => {
      const req = new Request('https://sites.local/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': user },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'recovery_status', arguments: { sessionId: 'rec-none' } } })
      });
      const res = await (worker.fetch as any)(req, env, {});
      const json: any = await res.json();
      return JSON.parse(json.result.content[0].text);
    };
    const base = { DB: db, NOA_REPAIR_OWNER: CALLER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
    const notIsolated = await call(base, CALLER);
    assert.equal(notIsolated.ok, false);
    assert.equal(notIsolated.code, 'recovery_not_allowed');

    const isolated = { ...base, NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER };
    const wrongCaller = await call(isolated, 'other-user');
    assert.equal(wrongCaller.ok, false);
    assert.equal(wrongCaller.code, 'forbidden');
    const noSession = await call(isolated, CALLER);
    assert.equal(noSession.ok, false);
    assert.equal(noSession.code, 'recovery_session_not_found');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 Machine API 网关消费认证头后的机器密钥认证、固定 owner 与权限边界', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-machine-'));
  const db = openLocalDb(join(dir, 'machine.sqlite'), join(ROOT, 'apps/sites'));
  const serviceToken = 'test-service-token';
  const machineSecret = 'test-machine-secret';
  try {
    const batch = makeBatch('b-machine', 0, 'machine');
    const manifest = makeManifest([batch]);
    const manifestSha256 = sha256(manifest);
    const sessionId = 'rec-machine';
    const begun = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256, sessionId });
    assert.equal(begun.ok, true, JSON.stringify(begun));
    // Worker 不配置 SITES_SERVICE_TOKEN：Service Access Token 由网关消费，不转发给 Worker。
    const env = {
      DB: db, NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER,
      NOA_MACHINE_SECRET: machineSecret
    };
    const call = async (headers: Record<string, string>, body: Record<string, unknown>) => {
      const request = new Request('https://sites.local/api/maintenance', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body)
      });
      const response = await (worker.fetch as any)(request, env, {});
      const json: any = await response.json();
      return { status: response.status, json };
    };
    const machineHeaders = { 'x-noa-machine-key': machineSecret };

    // 回归：网关已消费认证头，Worker 仅收到合法机器密钥时必须放行。
    const gatewayConsumed = await call(machineHeaders, { op: 'recovery_status', args: { sessionId } });
    assert.equal(gatewayConsumed.status, 200, JSON.stringify(gatewayConsumed));
    assert.equal(gatewayConsumed.json.ok, true);
    assert.equal(gatewayConsumed.json.data.sessionId, sessionId);
    // Worker 不读取网关认证头：误传且错误的认证头不影响合法机器密钥。
    const staleGatewayHeader = await call({ ...machineHeaders, 'oai-sites-authorization': 'Bearer wrong' }, { op: 'recovery_status', args: { sessionId } });
    assert.equal(staleGatewayHeader.status, 200);
    const noMachineKey = await call({ 'oai-sites-authorization': `Bearer ${serviceToken}` }, { op: 'recovery_status', args: { sessionId } });
    assert.equal(noMachineKey.status, 403);
    const wrongKey = await call({ ...machineHeaders, 'x-noa-machine-key': 'wrong' }, { op: 'recovery_status', args: { sessionId } });
    assert.equal(wrongKey.status, 403);
    const forbiddenOp = await call(machineHeaders, { op: 'recovery_abort', args: { sessionId } });
    assert.equal(forbiddenOp.status, 403);
    assert.equal(forbiddenOp.json.code, 'machine_op_not_allowed');

    const noUser = await call(machineHeaders, { op: 'recovery_status', args: { sessionId } });
    assert.equal(noUser.status, 200, JSON.stringify(noUser));
    assert.equal(noUser.json.ok, true);
    assert.equal(noUser.json.data.sessionId, sessionId);
    const forgedUser = await call({ ...machineHeaders, 'oai-authenticated-user-id': 'other-user' }, { op: 'recovery_status', args: { sessionId } });
    assert.equal(forgedUser.status, 200);
    assert.equal(forgedUser.json.data.sessionId, sessionId);

    const audit = await db.prepare('SELECT actor,op,ok FROM noa_recovery_audit WHERE op=?').bind('recovery_status').all();
    assert.ok(audit.results.length >= 4);
    assert.ok(audit.results.every((row: any) => row.actor === 'machine:noa-infra-003' && row.ok === 1));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 独立 Node 进程经 Machine API 完成真实 R1550 校验与 finalize', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-machine-e2e-'));
  const db = openLocalDb(join(dir, 'machine-e2e.sqlite'), join(ROOT, 'apps/sites'));
  const serviceToken = 'e2e-service-token';
  const machineSecret = 'e2e-machine-secret';
  let server: ReturnType<typeof createServer> | null = null;
  try {
    const prepared = prepareBatches(ARTIFACT);
    const manifestSha256 = sha256(prepared.manifest);
    const sessionId = `rec-${manifestSha256.slice(0, 16)}`;
    const begun = await recoveryBegin(db, DATA_OWNER, { manifest: prepared.manifest, manifestSha256, sessionId });
    assert.equal(begun.ok, true, JSON.stringify(begun));
    for (const [index, batch] of prepared.batches.entries()) {
      const meta = prepared.manifest.batches[index];
      const pushed = await recoveryPush(db, DATA_OWNER, { sessionId, batchId: batch.batchId, sha256: meta.sha256, batch });
      assert.equal(pushed.ok, true, `${batch.batchId}: ${JSON.stringify(pushed)}`);
    }
    const env = {
      DB: db, NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER,
      NOA_MACHINE_SECRET: machineSecret
    };
    server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        // 模拟 Sites 网关消费并剥离 Service Access Token 认证头。
        const headers = { ...req.headers } as Record<string, string>;
        delete headers['oai-sites-authorization'];
        const request = new Request(`http://127.0.0.1${req.url}`, {
          method: req.method ?? 'POST', headers, body: Buffer.concat(chunks)
        });
        const response = await (worker.fetch as any)(request, env, {});
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(error) }));
      }
    });
    await new Promise<void>(resolveListen => server!.listen(0, '127.0.0.1', resolveListen));
    const address = server.address() as { port: number };
    const child = spawn(process.execPath, [
      'scripts/noa-infra-003.mjs', 'verify', '--artifact', ARTIFACT, '--session', sessionId, '--page-size', '250'
    ], {
      cwd: ROOT,
      env: {
        ...process.env, SITES_URL: `http://127.0.0.1:${address.port}`,
        SITES_SERVICE_TOKEN: serviceToken, NOA_MACHINE_SECRET: machineSecret
      }
    });
    let stdout = '', stderr = '';
    child.stdout!.setEncoding('utf8');
    child.stderr!.setEncoding('utf8');
    child.stdout!.on('data', chunk => { stdout += chunk; });
    child.stderr!.on('data', chunk => { stderr += chunk; });
    const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
      const timer = setTimeout(() => { child.kill(); rejectExit(new Error(`CLI 超时: ${stderr.slice(-500)}`)); }, 180000);
      child.on('error', error => { clearTimeout(timer); rejectExit(error); });
      child.on('close', code => { clearTimeout(timer); resolveExit(code); });
    });
    assert.equal(exitCode, 0, stderr.slice(-2000));
    const report = JSON.parse(stdout.trim());
    assert.equal(report.verdict, 'PASS');
    assert.ok(report.maxRowsRead <= report.rowBudget);
    assert.equal(report.authority.target, 'v3');
    assert.equal(report.authority.frozen, 1);

    const pointer = await db.prepare('SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.deepEqual({ target: pointer.target, frozen: Number(pointer.frozen), generation: pointer.v3_generation }, report.authority);
    const audit = await db.prepare("SELECT count(*) n FROM noa_recovery_audit WHERE actor='machine:noa-infra-003' AND op='recovery_finalize' AND ok=1").first();
    assert.ok(audit.n >= 1);
  } finally {
    if (server) await new Promise<void>(resolveClose => server!.close(() => resolveClose()));
    db.close(); rmSync(dir, { recursive: true, force: true });
  }
}, { timeout: 240000 });

test('INFRA-003 校验游标 CAS 与重启续传：陈旧写入拒绝且进度不回退', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-resume-'));
  const file = join(dir, 'resume.sqlite');
  let db = openLocalDb(file, join(ROOT, 'apps/sites'));
  try {
    const batches = [makeBatch('b-r1', 0, 'resume-1'), makeBatch('b-r2', 1, 'resume-2'), makeBatch('b-r3', 2, 'resume-3')];
    const manifest = makeManifest(batches);
    const manifestSha256 = sha256(manifest);
    const sessionId = 'rec-resume';
    const begun = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256, sessionId });
    assert.equal(begun.ok, true, JSON.stringify(begun));
    for (const [index, batch] of batches.entries()) {
      const pushed = await recoveryPush(db, DATA_OWNER, {
        sessionId, batchId: batch.batchId, sha256: recoveryBatchSha256(batch), batch
      });
      assert.equal(pushed.ok, true, JSON.stringify(pushed));
    }
    const first = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'batch', pageSize: 1 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.cursor, 1);
    assert.ok(first.data.rowsRead <= first.data.rowBudget);

    // Simulate a stale writer: mutate the persisted cursor after the segment
    // state was read but before its CAS save, then require rejection.
    const originalBatch = db.batch.bind(db);
    const saved = await db.prepare("SELECT * FROM noa_recovery_verify WHERE segment='batch'").first();
    let poisoned = false;
    (db as any).batch = async (statements: any[]) => {
      if (!poisoned) {
        poisoned = true;
        await originalBatch([
          db.prepare("UPDATE noa_recovery_verify SET cursor=?,data=?,checks=? WHERE owner_id=? AND session_id=? AND segment=?")
            .bind(99, '{"poison":true}', '[]', DATA_OWNER, sessionId, 'batch')
        ]);
      }
      return originalBatch(statements);
    };
    const stale = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'batch', pageSize: 1 });
    (db as any).batch = originalBatch;
    assert.equal(stale.ok, false, JSON.stringify(stale));
    assert.equal(stale.code, 'recovery_verify_conflict');
    await db.prepare("UPDATE noa_recovery_verify SET status=?,cursor=?,data=?,checks=?,updated_at=? WHERE owner_id=? AND session_id=? AND segment=?")
      .bind(saved.status, saved.cursor, saved.data, saved.checks, saved.updated_at, DATA_OWNER, sessionId, 'batch').run();

    // Simulate a process restart by closing and reopening the same D1 file.
    db.close();
    db = openLocalDb(file, join(ROOT, 'apps/sites'));
    const resumed = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'batch', pageSize: 1 });
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    assert.equal(resumed.data.cursor, 2);
    const finished = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'batch', pageSize: 1 });
    assert.equal(finished.ok, true, JSON.stringify(finished));
    assert.equal(finished.data.cursor, 3);
    assert.equal(finished.data.done, true);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 CLI 遇到 403 立即终止，不重试且不泄漏凭据', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-cli-auth-'));
  const serviceToken = 'SITES_TOKEN_SHOULD_NOT_LEAK';
  const machineSecret = 'MACHINE_SECRET_SHOULD_NOT_LEAK';
  let server: ReturnType<typeof createServer> | null = null;
  try {
    let requests = 0;
    server = createServer((req, res) => {
      requests++;
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'forbidden', code: 'forbidden' }));
    });
    await new Promise<void>(resolveListen => server!.listen(0, '127.0.0.1', resolveListen));
    const address = server.address() as { port: number };
    const child = spawn(process.execPath, [
      'scripts/noa-infra-003.mjs', 'verify', '--artifact', ARTIFACT, '--session', 'rec-cli-auth'
    ], {
      cwd: ROOT,
      env: {
        ...process.env, SITES_URL: `http://127.0.0.1:${address.port}`,
        SITES_SERVICE_TOKEN: serviceToken, NOA_MACHINE_SECRET: machineSecret
      }
    });
    let stdout = '', stderr = '';
    child.stdout!.setEncoding('utf8');
    child.stderr!.setEncoding('utf8');
    child.stdout!.on('data', chunk => { stdout += chunk; });
    child.stderr!.on('data', chunk => { stderr += chunk; });
    const exitCode = await new Promise<number | null>(resolveExit => child.on('close', resolveExit));
    assert.notEqual(exitCode, 0);
    assert.equal(requests, 1);
    assert.match(stderr, /HTTP 403/);
    assert.doesNotMatch(`${stdout}${stderr}`, new RegExp(serviceToken));
    assert.doesNotMatch(`${stdout}${stderr}`, new RegExp(machineSecret));
  } finally {
    if (server) await new Promise<void>(resolveClose => server!.close(() => resolveClose()));
    rmSync(dir, { recursive: true, force: true });
  }
});

let Miniflare: any = null;
try { ({ Miniflare } = await import('miniflare')); } catch {}

test('INFRA-003 实际 R1550 产物在 workerd D1 端到端恢复与业务冒烟', { skip: !Miniflare ? 'miniflare 未安装' : false }, async () => {
  const prepared = prepareBatches(ARTIFACT);
  assert.equal(prepared.source.format, 'noa-v3-init-batch');
  assert.equal(prepared.manifest.ownerMapping.target, DATA_OWNER);
  assert.ok(prepared.batches.length > 300);
  assert.equal(prepared.manifest.totalRows, 15182);
  assert.ok(Math.max(...prepared.batches.map((batch: any) => batch.bytes)) <= 900_000);

  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-mf-'));
  const mf = new Miniflare({
    modules: true,
    scriptPath: join(ROOT, 'apps/sites/dist/server/index.js'),
    d1Databases: ['DB'],
    bindings: {
      NOA_REPAIR_OWNER: CALLER, NOA_ALLOW_LEGACY_GOVERNANCE: '0',
      NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER
    },
    compatibilityFlags: ['nodejs_compat'],
    persist: join(dir, 'd1')
  });
  let id = 0;
  const call = async (name: string, args: Record<string, unknown> = {}, user = CALLER) => {
    const response = await mf.dispatchFetch('https://sites.local/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': user },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    assert.equal(response.status, 200);
    const json: any = await response.json();
    assert.ok(json.result?.content?.[0]?.text, JSON.stringify(json));
    return JSON.parse(json.result.content[0].text);
  };
  try {
    const db: any = await mf.getD1Database('DB');
    const schema = readFileSync(join(ARTIFACT, 'sql', prepared.source.schema.file), 'utf8');
    for (const statement of schema.split('--> statement-breakpoint').flatMap(part => part.split(/;\s*(?:\n|$)/))) {
      if (statement.trim()) await db.exec(statement.replace(/\s+/g, ' ').trim() + ';');
    }

    const manifestSha256 = sha256(prepared.manifest);
    const sessionId = `rec-${manifestSha256.slice(0, 16)}`;
    const begun = await call('recovery_begin', { manifestSha256, manifest: prepared.manifest, sessionId });
    assert.equal(begun.ok, true, JSON.stringify(begun));
    const early = await call('recovery_finalize', { sessionId });
    assert.equal(early.ok, false);
    assert.equal(early.code, 'recovery_incomplete');

    const wrongCaller = await call('recovery_status', { sessionId }, 'other-user');
    assert.equal(wrongCaller.ok, false);
    assert.equal(wrongCaller.code, 'forbidden');

    for (const [index, batch] of prepared.batches.entries()) {
      const meta = prepared.manifest.batches[index];
      const result = await call('recovery_push', { sessionId, batchId: batch.batchId, sha256: meta.sha256, batch });
      assert.equal(result.ok, true, `${batch.batchId}: ${JSON.stringify(result)}`);
      if (index === 0) {
        const duplicate = await call('recovery_push', { sessionId, batchId: batch.batchId, sha256: meta.sha256, batch });
        assert.equal(duplicate.ok, true);
        assert.equal(duplicate.data.duplicate, true);
      }
    }

    const status = await call('recovery_status', { sessionId });
    assert.equal(status.ok, true);
    assert.equal(status.data.appliedBatches, prepared.batches.length);
    assert.equal(status.data.appliedRows, 15182);
    assert.equal(status.data.authority?.target ?? null, null);
    assert.equal(status.data.verification.complete, false);

    const unverified = await call('recovery_finalize', { sessionId });
    assert.equal(unverified.ok, false);
    assert.equal(unverified.code, 'recovery_verify_incomplete');

    const firstPage = await call('recovery_verify', { sessionId, pageSize: 250 });
    assert.equal(firstPage.ok, true, JSON.stringify(firstPage));
    assert.ok(firstPage.data.cursor > 0);
    assert.equal(firstPage.data.complete, false);
    assert.ok(firstPage.data.rowsRead <= firstPage.data.rowBudget);
    let verifyPages = 1;
    let verification = firstPage;
    while (!verification.data.complete) {
      verification = await call('recovery_verify', { sessionId, pageSize: 250 });
      assert.equal(verification.ok, true, JSON.stringify(verification));
      assert.equal(verification.data.failed, 0);
      assert.ok(verification.data.rowsRead <= verification.data.rowBudget);
      verifyPages++;
      assert.ok(verifyPages < 6000);
    }
    assert.equal(verification.data.verification.total, 38);
    const verifyRows = await db.prepare('SELECT count(*) n FROM noa_recovery_verify WHERE session_id=?').bind(sessionId).first();
    assert.equal(verifyRows.n, 38);
    assert.ok(verifyPages > 50);

    const finalized = await call('recovery_finalize', { sessionId });
    assert.equal(finalized.ok, true, JSON.stringify(finalized));
    assert.equal(finalized.data.authority.target, 'v3');
    assert.equal(finalized.data.authority.frozen, 1);
    assert.ok(finalized.data.checks > 30);

    const replay = await call('recovery_finalize', { sessionId });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);
    assert.deepEqual(replay.data.authority, finalized.data.authority);

    const read = await call('state_read', { campaignId: 'SAVE-481', worldlineId: 'wl-main', paths: ['revision', 'rng'] });
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.data.state.revision, 1550);
    assert.equal(read.data.state.rng.cursor, 657);
    const boot = await call('session_bootstrap', { campaignId: 'SAVE-481', worldlineId: 'wl-main' });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    const recall = await call('memory_recall', { campaignId: 'SAVE-481', worldlineId: 'wl-main', query: '萧炎', limit: 3 });
    assert.equal(recall.ok, true, JSON.stringify(recall));
    // Frozen authority permits read-only archive download only; this recovery
    // artifact has no materialized archive, so the fail-closed code is expected.
    const archive = await call('archive_export', { pageBytes: 40000, materialize: false });
    assert.equal(archive.ok, false, JSON.stringify(archive));
    assert.equal(archive.code, 'archive_not_materialized');
    const frozenWrite = await call('event_commit', {
      campaignId: 'SAVE-481', worldlineId: 'wl-main', eventId: 'INFRA003-FROZEN',
      expectedRevision: 1550, idempotencyKey: 'INFRA003-FROZEN', statePatch: { flags: { infra003Frozen: true } }
    });
    assert.equal(frozenWrite.ok, false);
    assert.equal(frozenWrite.code, 'authority_frozen');

    const thaw = await unfreezeAuthority(db, DATA_OWNER);
    assert.equal(thaw.ok, true, JSON.stringify(thaw));
    const commit = await call('event_commit', {
      campaignId: 'SAVE-481', worldlineId: 'wl-main', eventId: 'INFRA003-WRITE',
      expectedRevision: 1550, idempotencyKey: 'INFRA003-WRITE', statePatch: { flags: { infra003Write: true } }
    });
    assert.equal(commit.ok, true, JSON.stringify(commit));
    const receipt = await call('event_receipt', { campaignId: 'SAVE-481', worldlineId: 'wl-main', lookup: 'INFRA003-WRITE' });
    assert.equal(receipt.ok, true);
    const after = await call('state_read', { campaignId: 'SAVE-481', worldlineId: 'wl-main', paths: ['revision', 'flags'] });
    assert.equal(after.data.state.revision, 1551);
    assert.equal(after.data.state.flags.infra003Write, true);
  } finally { await mf.dispose(); rmSync(dir, { recursive: true, force: true }); }
});
