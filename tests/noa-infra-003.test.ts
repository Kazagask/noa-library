import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import '../apps/sites/src/shared-hash.ts';
import { sha256, hashText, stableStringify } from '../packages/core/shared.ts';
import { openLocalDb } from '../packages/local/d1-sqlite.ts';
import worker from '../apps/sites/src/worker.js';
import {
  RECOVERY_BATCH_FORMAT, RECOVERY_MANIFEST_FORMAT, normalizeBatch, recoveryBatchSha256,
  recoveryBegin, recoveryPush, recoveryStatus, recoveryVerify, recoveryFinalize, recoveryAbort
} from '../apps/sites/src/recovery-batch.js';
import {
  stateFromComponents, readStateComponentPage, readStateCollectionPage, applyEffects,
  writeStateDiffToComponents, stateCollectionId,
  MAX_COMPONENT_KEY_BYTES, MAX_ITEM_KEY_BYTES, validateComponentKey, validateItemKey
} from '../apps/sites/src/state-core.js';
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

test('INFRA-003 两个真实 Node 进程跨服务重启续传并完成 R1550 校验', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-machine-e2e-'));
  const file = join(dir, 'machine-e2e.sqlite');
  let db = openLocalDb(file, join(ROOT, 'apps/sites'));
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
    let env = {
      DB: db as any, NOA_RECOVERY_MODE: 'isolated', NOA_RECOVERY_OWNER: DATA_OWNER,
      NOA_MACHINE_SECRET: machineSecret
    };
    const startServer = async () => {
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
      return (server.address() as { port: number }).port;
    };
    const runCli = async (port: number, extra: string[]) => {
      const child = spawn(process.execPath, [
        'scripts/noa-infra-003.mjs', 'verify', '--artifact', ARTIFACT, '--session', sessionId,
        '--page-size', '250', ...extra
      ], {
        cwd: ROOT,
        env: {
          ...process.env, SITES_URL: `http://127.0.0.1:${port}`,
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
      return JSON.parse(stdout.trim());
    };

    // Process #1: bounded run, no authority publication.
    const firstPort = await startServer();
    const partial = await runCli(firstPort, ['--max-pages', '3']);
    assert.equal(partial.verdict, 'PARTIAL');
    assert.equal(partial.partial, true);
    assert.equal(partial.pages, 3);
    assert.equal(partial.samples.length, 3);
    const midway = await db.prepare('SELECT count(*) n FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(midway.n, 0);

    // Real boundary: terminate the first Worker and reopen the D1 file before
    // process #2 starts. This is not a reopened handle inside one process.
    await new Promise<void>(resolveClose => server!.close(() => resolveClose()));
    db.close();
    db = openLocalDb(file, join(ROOT, 'apps/sites'));
    env = { ...env, DB: db as any };
    const secondPort = await startServer();
    const report = await runCli(secondPort, []);
    assert.equal(report.verdict, 'PASS');
    assert.equal(report.samples.length, report.pages);
    assert.ok(report.samples.every((sample: any) => sample.rowsRead <= sample.rowBudget));
    assert.equal(new Set(report.samples.map((sample: any) => sample.segment)).size, report.verification.total);
    assert.equal(report.maxRowsRead, Math.max(...report.samples.map((sample: any) => sample.rowsRead)));
    assert.ok(report.maxRowsRead <= report.rowBudget);
    assert.equal(report.authority.target, 'v3');
    assert.equal(report.authority.frozen, 1);

    const cursors = await db.prepare('SELECT segment,data FROM noa_recovery_verify WHERE session_id=?').bind(sessionId).all();
    assert.equal(cursors.results.length, report.verification.total);
    for (const row of cursors.results) {
      const data = JSON.parse(row.data);
      assert.ok(JSON.stringify(data).length < 10000, `${row.segment} cursor too large`);
      for (const forbidden of ['tasks', 'docOrders', 'docJobs', 'campaignOrder', 'campaigns']) {
        assert.equal(Object.hasOwn(data, forbidden), false, `${row.segment} persists full ${forbidden}`);
      }
      for (const key of ['order', 'keys']) {
        if (Object.hasOwn(data, key)) assert.ok((data[key] as unknown[]).length < 1000);
      }
    }

    const pointer = await db.prepare('SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.deepEqual({ target: pointer.target, frozen: Number(pointer.frozen), generation: pointer.v3_generation }, report.authority);
    const audit = await db.prepare("SELECT count(*) n FROM noa_recovery_audit WHERE actor='machine:noa-infra-003' AND op='recovery_finalize' AND ok=1").first();
    assert.ok(audit.n >= 1);
  } finally {
    if (server) await new Promise<void>(resolveClose => server!.close(() => resolveClose()));
    db.close(); rmSync(dir, { recursive: true, force: true });
  }
}, { timeout: 360000 });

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
    modulesRules: [{ type: 'CompiledWasm', include: ['**/*.wasm'] }],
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
  const list = async () => {
    const response = await mf.dispatchFetch('https://sites.local/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list', params: {} })
    });
    assert.equal(response.status, 200);
    return await response.json();
  };
  try {
    const db: any = await mf.getD1Database('DB');
    const advertised = await list();
    const unfreezeTool = advertised.result?.tools?.find((tool: any) => tool.name === 'recovery_unfreeze');
    assert.ok(unfreezeTool, JSON.stringify(advertised));
    assert.deepEqual(unfreezeTool.inputSchema.required, []);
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
    const actors = await call('state_read', { campaignId: 'SAVE-481', worldlineId: 'wl-main', section: 'actors' });
    assert.equal(actors.ok, true, JSON.stringify(actors));
    assert.deepEqual(Object.keys(actors.data.actors).sort(), ['MEDUSA', 'xiao_yan']);
    const actorOne = await call('state_read', { campaignId: 'SAVE-481', worldlineId: 'wl-main', section: 'actors', itemKey: 'xiao_yan', paths: ['realm.stage'] });
    assert.equal(actorOne.ok, true, JSON.stringify(actorOne));
    assert.equal(actorOne.data.actors.xiao_yan.realm.stage, '斗圣');
    for (const section of ['party', 'scene', 'pendingEvents', 'pendingHistory']) {
      const sectionRead = await call('state_read', { campaignId: 'SAVE-481', worldlineId: 'wl-main', section });
      assert.equal(sectionRead.ok, true, `${section}: ${JSON.stringify(sectionRead)}`);
    }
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

    const wrongCallerThaw = await call('recovery_unfreeze', {}, 'other-user');
    assert.equal(wrongCallerThaw.ok, false, JSON.stringify(wrongCallerThaw));
    assert.equal(wrongCallerThaw.code, 'forbidden');
    const thaw = await call('recovery_unfreeze');
    assert.equal(thaw.ok, true, JSON.stringify(thaw));
    assert.equal(thaw.data.duplicate, false);
    assert.equal(thaw.data.authority.frozen, 0);
    const thawReplay = await call('recovery_unfreeze');
    assert.equal(thawReplay.ok, true, JSON.stringify(thawReplay));
    assert.equal(thawReplay.data.duplicate, true);
    assert.equal(thawReplay.data.startedAt, thaw.data.startedAt);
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

async function setupBudgetSession(db: any, sessionId: string, evidence: Record<string, unknown> = {}) {
  const batch = makeBatch(`b-${sessionId}`, 0, sessionId);
  const manifest = makeManifest([batch]);
  manifest.evidence = { ...manifest.evidence, ...evidence };
  const begun = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256: sha256(manifest), sessionId });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const pushed = await recoveryPush(db, DATA_OWNER, {
    sessionId, batchId: batch.batchId, sha256: recoveryBatchSha256(batch), batch
  });
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  return manifest;
}

function insertCheckpointChunks(db: any, id: string, text: string) {
  for (let ordinal = 0; ordinal < text.length; ordinal++) {
    const body = btoa(text[ordinal]);
    db.prepare('INSERT INTO noa_v3_checkpoint_chunk (owner_id,checkpoint_id,ordinal,body,digest) VALUES (?,?,?,?,?)')
      .bind(DATA_OWNER, id, ordinal, body, hashText(body)).run();
  }
}

test('INFRA-003 checkpoint chunk 读取计入行预算，超预算返回可恢复错误', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-chunk-budget-'));
  const db = openLocalDb(join(dir, 'chunk.sqlite'), join(ROOT, 'apps/sites'));
  const sessionId = 'rec-chunk-budget';
  const smallText = stableStringify({ ok: 1 });
  try {
    await setupBudgetSession(db, sessionId, {
      checkpointSha256: sha256([{ id: 'cp-chunk', snapshot: { ok: 1 } }])
    });
    const insert = (digest: string) => db.prepare('INSERT INTO noa_v3_checkpoint (owner_id,id,parent_id,state_hash,memory_hash,rng_cursor,delta,digest,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(DATA_OWNER, 'cp-chunk', '', 'state', 'memory', 0, '', digest, new Date().toISOString()).run();
    insert(hashText(stableStringify({ padded: 'a'.repeat(300) })));
    insertCheckpointChunks(db, 'cp-chunk', stableStringify({ padded: 'a'.repeat(300) }));

    // First call builds the bounded sorted index; chunk rows are read in the
    // hash phase of the second call, which must carry the same row budget.
    const indexed = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'history:checkpoints', pageSize: 1 });
    assert.equal(indexed.ok, true, JSON.stringify(indexed));
    assert.equal(indexed.data.done, false);
    const over = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'history:checkpoints', pageSize: 1 });
    assert.equal(over.ok, false, JSON.stringify(over));
    assert.equal(over.code, 'recovery_verify_row_budget');
    assert.equal(over.details.segment, 'history:checkpoints');
    assert.ok(over.details.rowsRead > over.details.rowBudget, JSON.stringify(over.details));
    const pending = await db.prepare('SELECT status FROM noa_recovery_verify WHERE segment=?').bind('history:checkpoints').first();
    assert.equal(pending.status, 'pending', '超预算不得把 segment 标记为已完成');

    db.prepare('DELETE FROM noa_recovery_verify WHERE segment=?').bind('history:checkpoints').run();
    db.prepare('DELETE FROM noa_recovery_verify_sort WHERE segment=?').bind('history:checkpoints').run();
    db.prepare('DELETE FROM noa_v3_checkpoint_chunk WHERE checkpoint_id=?').bind('cp-chunk').run();
    db.prepare('UPDATE noa_v3_checkpoint SET digest=? WHERE id=?').bind(hashText(smallText), 'cp-chunk').run();
    insertCheckpointChunks(db, 'cp-chunk', smallText);
    await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'history:checkpoints', pageSize: 1 });
    const verified = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'history:checkpoints', pageSize: 1 });
    assert.equal(verified.ok, true, JSON.stringify(verified));
    assert.equal(verified.data.done, true);
    assert.equal(verified.data.failed, 0, JSON.stringify(verified.data.checks));
    // count probe + index row + hash row + every checkpoint chunk row.
    assert.ok(verified.data.rowsRead >= smallText.length + 3, JSON.stringify(verified.data));
    assert.ok(verified.data.rowsRead <= verified.data.rowBudget);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 business:state 超预算是可恢复错误，不会被业务检查吞掉', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-state-budget-'));
  const db = openLocalDb(join(dir, 'state.sqlite'), join(ROOT, 'apps/sites'));
  const sessionId = 'rec-state-budget';
  try {
    await setupBudgetSession(db, sessionId);
    const prepare = db.prepare.bind(db);
    (db as any).prepare = (sql: string) => {
      if (sql.includes("component_type='state'") && sql.includes('component_key>?')) {
        const results = Array.from({ length: 300 }, (_, index) => ({ key: `k${index}`, value: {}, digest: '' }));
        return { bind: () => ({ all: async () => ({ results }), first: async () => null, run: async () => ({}) }) };
      }
      return prepare(sql);
    };
    const over = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'business:state' });
    (db as any).prepare = prepare;
    assert.equal(over.ok, false, JSON.stringify(over));
    assert.equal(over.code, 'recovery_verify_row_budget');
    assert.equal(over.details.segment, 'business:state');
    const pending = await db.prepare('SELECT status,checks FROM noa_recovery_verify WHERE segment=?').bind('business:state').first();
    assert.equal(pending, null, '超预算不得写出 done/failed 的 business:state 证据');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 state keyset 游标不随 1000+ component keys 增长且哈希一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-state-keyset-'));
  const db = openLocalDb(join(dir, 'keyset.sqlite'), join(ROOT, 'apps/sites'));
  const sessionId = 'rec-state-keyset';
  const scope = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
  const at = new Date().toISOString();
  try {
    const insertStateRows = () => {
      const putComponent = db.prepare('INSERT OR REPLACE INTO noa_v3_component (owner_id,campaign_id,worldline_id,entity_id,component_type,component_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
      for (let index = 0; index < 1200; index++) {
        const key = `k${String(index).padStart(4, '0')}`;
        const body = stableStringify({ index, label: `v${index}` });
        putComponent.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', key, body, hashText(body), 1, at).run();
      }
      const rngBody = stableStringify({ cursor: 657, seed: 1581654255 });
      putComponent.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', 'rng', rngBody, hashText(rngBody), 1, at).run();
      const shapeBody = stableStringify('array');
      putComponent.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', 'actors@shape', shapeBody, hashText(shapeBody), 1, at).run();
      const putItem = db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item (owner_id,campaign_id,worldline_id,collection_id,item_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
      for (let index = 0; index < 3; index++) {
        const body = stableStringify({ id: `a${index}` });
        putItem.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, `${scope.worldlineId}:state:actors`, `a${index}`, body, hashText(body), 1, at).run();
      }
    };
    insertStateRows();
    // Oracle: the original rebuild path still produces this exact hash.
    const expected = sha256(await stateFromComponents(db, DATA_OWNER, scope));
    // recoveryBegin requires an empty isolated target; restore the same rows
    // after the session manifest has absorbed their expected hash.
    db.prepare('DELETE FROM noa_v3_component WHERE owner_id=?').bind(DATA_OWNER).run();
    db.prepare('DELETE FROM noa_v3_collection_item WHERE owner_id=?').bind(DATA_OWNER).run();
    await setupBudgetSession(db, sessionId, { stateSha256: expected });
    insertStateRows();

    let result: any;
    for (let calls = 0; calls < 200; calls++) {
      result = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'business:state', pageSize: 64 });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.ok(result.data.rowsRead <= result.data.rowBudget, JSON.stringify(result.data));
      const row = await db.prepare('SELECT data FROM noa_recovery_verify WHERE segment=?').bind('business:state').first();
      const data = JSON.parse(row.data);
      assert.equal(Object.hasOwn(data, 'keys'), false, 'state cursor must not persist a full keys array');
      assert.equal(Object.hasOwn(data, 'tasks'), false);
      assert.ok(JSON.stringify(data).length < 4000, `state cursor grew to ${JSON.stringify(data).length} bytes`);
      if (result.data.done) break;
    }
    assert.equal(result.data.done, true);
    assert.equal(result.data.failed, 0, JSON.stringify(result.data.checks));
    const eventCheck = result.data.checks.find((check: any) => check.name === 'business:state');
    assert.equal(eventCheck.ok, true, JSON.stringify(eventCheck));
    const final = JSON.parse((await db.prepare('SELECT data FROM noa_recovery_verify WHERE segment=?').bind('business:state').first()).data);
    assert.equal(Object.hasOwn(final, 'keys'), false);
    assert.ok(typeof final.after === 'string');
    assert.ok(JSON.stringify(final).length < 4000, `final state cursor ${JSON.stringify(final).length} bytes`);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 排序阶段跨独立进程重启续传，旧 pass 清理先于游标推进', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-sort-restart-'));
  const file = join(dir, 'sort.sqlite');
  let db = openLocalDb(file, join(ROOT, 'apps/sites'));
  const sessionId = 'rec-sort-restart';
  const pageSize = 8;
  const childCalls = 42;
  try {
    const events = Array.from({ length: 300 }, (_, index) => ({ id: `e${String(index).padStart(3, '0')}`, seq: index, value: index }));
    const insertEvents = () => {
      const putEvent = db.prepare('INSERT OR REPLACE INTO noa_v3_event (owner_id,campaign_id,worldline_id,event_id,seq,body,digest) VALUES (?,?,?,?,?,?,?)');
      for (const event of events) {
        const body = stableStringify(event);
        putEvent.bind(DATA_OWNER, 'SAVE-481', 'wl-main', event.id, event.seq, body, hashText(body)).run();
      }
    };
    insertEvents();
    const expected = sha256([...events].sort((left, right) => String(left.id).localeCompare(String(right.id))));
    db.prepare('DELETE FROM noa_v3_event WHERE owner_id=?').bind(DATA_OWNER).run();
    await setupBudgetSession(db, sessionId, { eventSha256: expected });
    insertEvents();

    const childCode = `
      import { openLocalDb } from ${JSON.stringify(pathToFileURL(join(ROOT, 'packages/local/d1-sqlite.ts')).href)};
      import { recoveryVerify } from ${JSON.stringify(pathToFileURL(join(ROOT, 'apps/sites/src/recovery-batch.js')).href)};
      const db = openLocalDb(process.env.NOA_TEST_DB, process.env.NOA_TEST_ROOT);
      for (let call = 0; call < ${childCalls}; call++) {
        const result = await recoveryVerify(db, process.env.NOA_TEST_OWNER, {
          sessionId: process.env.NOA_TEST_SESSION, segment: 'history:events', pageSize: ${pageSize}
        });
        if (!result.ok) { console.error(JSON.stringify(result)); process.exit(1); }
      }
      db.close();
    `;
    db.close();
    const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
      cwd: ROOT,
      env: {
        ...process.env, NOA_TEST_DB: file, NOA_TEST_ROOT: join(ROOT, 'apps/sites'),
        NOA_TEST_OWNER: DATA_OWNER, NOA_TEST_SESSION: sessionId
      }
    });
    let stderr = '';
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', chunk => { stderr += chunk; });
    const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
      const timer = setTimeout(() => { child.kill(); rejectExit(new Error(`子进程超时: ${stderr.slice(-500)}`)); }, 120000);
      child.on('error', error => { clearTimeout(timer); rejectExit(error); });
      child.on('close', code => { clearTimeout(timer); resolveExit(code); });
    });
    assert.equal(exitCode, 0, stderr.slice(-1000));

    db = openLocalDb(file, join(ROOT, 'apps/sites'));
    const readCursor = async () => JSON.parse((await db.prepare('SELECT data FROM noa_recovery_verify WHERE segment=?').bind('history:events').first()).data);
    const resumed = await readCursor();
    assert.ok(['merge', 'hash'].includes(resumed.sort?.phase), `unexpected restart phase: ${resumed.sort?.phase}`);
    let observedPass = Number(resumed.sort?.pass ?? 0);
    let result: any;
    for (let calls = 0; calls < 200; calls++) {
      result = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'history:events', pageSize });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.ok(result.data.rowsRead <= result.data.rowBudget, JSON.stringify(result.data));
      const cursor = await readCursor();
      const nextPass = Number(cursor.sort?.pass ?? 0);
      if (nextPass > observedPass) {
        const stale = await db.prepare('SELECT count(*) n FROM noa_recovery_verify_sort WHERE segment=? AND pass=?').bind('history:events', observedPass).first();
        assert.equal(stale.n, 0, `pass ${observedPass} still present after cursor advanced to ${nextPass}`);
      }
      observedPass = nextPass;
      if (result.data.done) break;
    }
    assert.equal(result.data.done, true);
    assert.equal(result.data.failed, 0, JSON.stringify(result.data.checks));
    const finalCursor = await readCursor();
    for (let pass = 0; pass < Number(finalCursor.sort?.pass ?? 0); pass++) {
      const stale = await db.prepare('SELECT count(*) n FROM noa_recovery_verify_sort WHERE segment=? AND pass=?').bind('history:events', pass).first();
      assert.equal(stale.n, 0, `stale sort pass ${pass} survived completion`);
    }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 排序 pass 清理与 cursor 推进具备崩溃一致性', async () => {
  const dbUrl = pathToFileURL(join(ROOT, 'packages/local/d1-sqlite.ts')).href;
  const recoveryUrl = pathToFileURL(join(ROOT, 'apps/sites/src/recovery-batch.js')).href;

  const runScenario = async (mode: 'before' | 'rolledback' | 'after') => {
    const dir = mkdtempSync(join(tmpdir(), `noa-infra003-sort-crash-${mode}-`));
    const file = join(dir, 'sort.sqlite');
    let db = openLocalDb(file, join(ROOT, 'apps/sites'));
    const sessionId = `rec-sort-${mode}`;
    const pageSize = 8;
    const childCalls = mode === 'before' ? 8 : 9;
    try {
      const events = [
        ...Array.from({ length: 58 }, (_, index) => ({ id: `e${String(index).padStart(2, '0')}`, seq: index, value: index })),
        { id: '\uE000', seq: 58, value: 'bmp-private-use' },
        { id: '\u{10000}', seq: 59, value: 'supplementary-plane' }
      ];
      const insertEvents = () => {
        const put = db.prepare('INSERT OR REPLACE INTO noa_v3_event (owner_id,campaign_id,worldline_id,event_id,seq,body,digest) VALUES (?,?,?,?,?,?,?)');
        for (const event of events) {
          const body = stableStringify(event);
          put.bind(DATA_OWNER, 'SAVE-481', 'wl-main', event.id, event.seq, body, hashText(body)).run();
        }
      };
      insertEvents();
      const expected = sha256([...events].sort((left, right) => String(left.id).localeCompare(String(right.id))));
      db.prepare('DELETE FROM noa_v3_event WHERE owner_id=?').bind(DATA_OWNER).run();
      await setupBudgetSession(db, sessionId, { eventSha256: expected });
      insertEvents();

      const childCode = `
        import { openLocalDb } from ${JSON.stringify(dbUrl)};
        import { recoveryVerify } from ${JSON.stringify(recoveryUrl)};
        const mode = process.env.NOA_FAULT_MODE;
        const calls = Number(process.env.NOA_FAULT_CALLS);
        const db = openLocalDb(process.env.NOA_TEST_DB, process.env.NOA_TEST_ROOT);
        for (let call = 0; call < calls; call++) {
          const poison = mode === 'rolledback' && call === calls - 1;
          if (poison) {
            const originalBatch = db.batch.bind(db);
            let injected = false;
            db.batch = async statements => {
              if (!injected) {
                injected = true;
                await db.prepare('UPDATE noa_recovery_verify SET checks=? WHERE owner_id=? AND session_id=? AND segment=?')
                  .bind('[{"name":"injected","ok":true}]', process.env.NOA_TEST_OWNER, process.env.NOA_TEST_SESSION, 'history:events').run();
              }
              return originalBatch(statements);
            };
          }
          const result = await recoveryVerify(db, process.env.NOA_TEST_OWNER, {
            sessionId: process.env.NOA_TEST_SESSION, segment: 'history:events', pageSize: ${pageSize}
          });
          if (poison) {
            if (result.ok || result.code !== 'recovery_verify_conflict') {
              console.error(JSON.stringify(result)); process.exit(1);
            }
          } else if (!result.ok) {
            console.error(JSON.stringify(result)); process.exit(1);
          }
        }
        db.close();
      `;
      db.close();
      const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
        cwd: ROOT,
        env: {
          ...process.env, NOA_FAULT_MODE: mode, NOA_FAULT_CALLS: String(childCalls),
          NOA_TEST_DB: file, NOA_TEST_ROOT: join(ROOT, 'apps/sites'),
          NOA_TEST_OWNER: DATA_OWNER, NOA_TEST_SESSION: sessionId
        }
      });
      let stderr = '';
      child.stderr!.setEncoding('utf8');
      child.stderr!.on('data', chunk => { stderr += chunk; });
      const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
        const timer = setTimeout(() => { child.kill(); rejectExit(new Error(`子进程超时: ${stderr.slice(-500)}`)); }, 120000);
        child.on('error', error => { clearTimeout(timer); rejectExit(error); });
        child.on('close', code => { clearTimeout(timer); resolveExit(code); });
      });
      assert.equal(exitCode, 0, stderr.slice(-1000));

      db = openLocalDb(file, join(ROOT, 'apps/sites'));
      const cursorRow = await db.prepare('SELECT cursor,data FROM noa_recovery_verify WHERE segment=?').bind('history:events').first();
      const cursor = JSON.parse(cursorRow.data);
      const scratchRows = await db.prepare('SELECT pass,count(*) n FROM noa_recovery_verify_sort WHERE owner_id=? AND session_id=? AND segment=? GROUP BY pass')
        .bind(DATA_OWNER, sessionId, 'history:events').all();
      const passCounts = new Map(scratchRows.results.map((row: any) => [Number(row.pass), Number(row.n)]));
      if (mode === 'before') {
        assert.equal(cursor.sort?.phase, 'merge');
        assert.equal(Number(cursor.sort?.pass ?? 0), 0);
        assert.ok((passCounts.get(0) ?? 0) > 0);
        assert.equal(passCounts.get(1) ?? 0, 0);
      } else if (mode === 'rolledback') {
        // CAS failure inside the atomic batch must roll the DELETE back.
        assert.equal(cursor.sort?.phase, 'merge');
        assert.equal(Number(cursor.sort?.pass ?? 0), 0);
        assert.ok((passCounts.get(0) ?? 0) > 0, 'CAS rollback must restore old pass rows');
        // New-pass rows written outside the CAS batch are harmless reentrant
        // leftovers: the persisted cursor still points to the intact old pass.
      } else {
        assert.equal(Number(cursor.sort?.pass ?? -1), 1);
        assert.equal(passCounts.get(0) ?? 0, 0, 'cursor advanced but old pass survived');
        assert.ok((passCounts.get(1) ?? 0) > 0);
      }

      let result: any;
      for (let calls = 0; calls < 200; calls++) {
        result = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'history:events', pageSize });
        assert.equal(result.ok, true, JSON.stringify(result));
        if (result.data.done) break;
      }
      assert.equal(result.data.done, true);
      const check = result.data.checks.find((row: any) => row.name === 'history:events');
      assert.equal(check.ok, true, JSON.stringify(check));
      assert.equal(check.actual, expected);
      return check.actual;
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };

  const before = await runScenario('before');
  const rolledback = await runScenario('rolledback');
  const after = await runScenario('after');
  assert.equal(before, rolledback);
  assert.equal(after, rolledback);
});

test('INFRA-003 state key 排序与 stableStringify 的 UTF-16 顺序一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-unicode-sort-'));
  const db = openLocalDb(join(dir, 'unicode.sqlite'), join(ROOT, 'apps/sites'));
  const sessionId = 'rec-unicode-sort';
  const scope = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
  const at = new Date().toISOString();
  try {
    const keys = [
      'k0000', 'k0001', '\uE000', '\u{10000}', '\u{10001}', 'z0000', '\uE001'
    ];
    for (let index = 2; index < 140; index++) keys.push(`k${String(index).padStart(4, '0')}`);
    const insertStateRows = () => {
      const put = db.prepare('INSERT OR REPLACE INTO noa_v3_component (owner_id,campaign_id,worldline_id,entity_id,component_type,component_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
      for (const key of keys) {
        const body = stableStringify({ key });
        put.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', key, body, hashText(body), 1, at).run();
      }
      const rngBody = stableStringify({ cursor: 657, seed: 1581654255 });
      put.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', 'rng', rngBody, hashText(rngBody), 1, at).run();
    };
    insertStateRows();
    const expected = sha256(await stateFromComponents(db, DATA_OWNER, scope));
    db.prepare('DELETE FROM noa_v3_component WHERE owner_id=?').bind(DATA_OWNER).run();
    await setupBudgetSession(db, sessionId, { stateSha256: expected });
    insertStateRows();

    let result: any;
    for (let calls = 0; calls < 200; calls++) {
      result = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'business:state', pageSize: 64 });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.ok(result.data.rowsRead <= result.data.rowBudget, JSON.stringify(result.data));
      if (result.data.done) break;
    }
    assert.equal(result.data.done, true);
    const check = result.data.checks.find((row: any) => row.name === 'business:state');
    assert.equal(check.ok, true, JSON.stringify(check));
    assert.equal(check.actual, expected, 'UTF-16 sort must match stateFromComponents/stableStringify');
    const cursor = JSON.parse((await db.prepare('SELECT data FROM noa_recovery_verify WHERE segment=?').bind('business:state').first()).data);
    assert.equal(Object.hasOwn(cursor, 'keys'), false);
    assert.ok(JSON.stringify(cursor).length < 4000);
    const scratch = await db.prepare('SELECT count(*) n FROM noa_recovery_verify_sort WHERE owner_id=? AND session_id=?').bind(DATA_OWNER, sessionId).first();
    assert.equal(scratch.n, 0, 'state scratch rows must be cleaned after completion');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 component_key 长度边界在写入与分页读取处强制', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-key-length-'));
  const db = openLocalDb(join(dir, 'length.sqlite'), join(ROOT, 'apps/sites'));
  const owner = 'key-length-owner';
  const scope = { campaignId: 'demo', worldlineId: 'wl-main' };
  const at = new Date().toISOString();
  try {
    assert.equal(validateComponentKey('a'.repeat(MAX_COMPONENT_KEY_BYTES)).ok, true);
    assert.equal(validateComponentKey('a'.repeat(MAX_COMPONENT_KEY_BYTES + 1)).code, 'component_key_too_long');
    db.prepare('INSERT OR REPLACE INTO noa_v3_head (owner_id,generation,version,migration) VALUES (?,?,?,?)')
      .bind(owner, 'gen', 1, '{}').run();

    const applied = await applyEffects(db, owner, {
      scope, expectedVersion: 1, idempotencyKey: 'key-max', at,
      effects: [{
        op: 'upsertComponent', entityId: scope.worldlineId, componentType: 'state',
        key: 'a'.repeat(MAX_COMPONENT_KEY_BYTES), value: { ok: true }, entityType: 'generic'
      }]
    });
    assert.equal(applied.ok, true, JSON.stringify(applied));

    const rejected = await applyEffects(db, owner, {
      scope, expectedVersion: 2, idempotencyKey: 'key-too-long', at,
      effects: [
        { op: 'upsertComponent', entityId: scope.worldlineId, componentType: 'state', key: 'valid-first', value: { ok: 1 }, entityType: 'generic' },
        { op: 'upsertComponent', entityId: scope.worldlineId, componentType: 'state', key: 'a'.repeat(MAX_COMPONENT_KEY_BYTES + 1), value: { ok: 2 }, entityType: 'generic' }
      ]
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.code, 'component_key_too_long');
    const head = await db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(owner).first();
    assert.equal(head.version, 2, 'rejected effect list must not advance head');
    const partial = await db.prepare('SELECT count(*) n FROM noa_v3_component WHERE owner_id=? AND component_key=?').bind(owner, 'valid-first').first();
    assert.equal(partial.n, 0, 'rejected effect list must not leave partial writes');

    // Legacy oversized rows are detected, never truncated.
    const legacyKey = 'b'.repeat(MAX_COMPONENT_KEY_BYTES + 1);
    const body = stableStringify({ legacy: true });
    db.prepare('INSERT OR REPLACE INTO noa_v3_component (owner_id,campaign_id,worldline_id,entity_id,component_type,component_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(owner, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', legacyKey, body, hashText(body), 1, at).run();
    await assert.rejects(() => readStateComponentPage(db, owner, scope, 64, ''), /component_key_too_long/);
    const raw = await db.prepare('SELECT component_key FROM noa_v3_component WHERE owner_id=? AND component_key=?').bind(owner, legacyKey).first();
    assert.equal(raw.component_key, legacyKey, 'legacy key must not be truncated or rewritten');
    await assert.rejects(() => readStateComponentPage(db, owner, scope, 64, 'c'.repeat(MAX_COMPONENT_KEY_BYTES + 1)), /component_key_too_long/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 collection item_key 长度边界覆盖写入与分页读取', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-item-key-length-'));
  const db = openLocalDb(join(dir, 'item-length.sqlite'), join(ROOT, 'apps/sites'));
  const owner = 'item-key-length-owner';
  const scope = { campaignId: 'demo', worldlineId: 'wl-main' };
  const collection = stateCollectionId(scope.worldlineId, 'flags');
  const at = new Date().toISOString();
  const maxKey = 'a'.repeat(MAX_ITEM_KEY_BYTES);
  const overKey = 'b'.repeat(MAX_ITEM_KEY_BYTES + 1);
  try {
    assert.equal(MAX_ITEM_KEY_BYTES, MAX_COMPONENT_KEY_BYTES);
    assert.equal(validateItemKey(maxKey).ok, true);
    assert.equal(validateItemKey(overKey).code, 'item_key_too_long');
    assert.equal(validateItemKey(42).code, 'item_key_invalid');

    db.prepare('INSERT OR REPLACE INTO noa_v3_head (owner_id,generation,version,migration) VALUES (?,?,?,?)')
      .bind(owner, 'gen', 1, '{}').run();

    const applied = await applyEffects(db, owner, {
      scope, expectedVersion: 1, idempotencyKey: 'item-max', at,
      effects: [{ op: 'upsertCollectionItem', collectionId: collection, itemKey: maxKey, value: { ok: true } }]
    });
    assert.equal(applied.ok, true, JSON.stringify(applied));
    const stored = await db.prepare('SELECT item_key FROM noa_v3_collection_item WHERE owner_id=? AND item_key=?')
      .bind(owner, maxKey).first();
    assert.equal(stored.item_key, maxKey);

    const countItems = async () => Number((await db.prepare('SELECT count(*) n FROM noa_v3_collection_item WHERE owner_id=?').bind(owner).first()).n);
    const beforeCount = await countItems();
    const rejected = await applyEffects(db, owner, {
      scope, expectedVersion: 2, idempotencyKey: 'item-too-long', at,
      effects: [
        { op: 'upsertCollectionItem', collectionId: collection, itemKey: 'valid-first', value: { ok: 1 } },
        { op: 'upsertCollectionItem', collectionId: collection, itemKey: overKey, value: { ok: 2 } }
      ]
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.code, 'item_key_too_long');
    const head = await db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(owner).first();
    assert.equal(head.version, 2, 'rejected effects must not advance head');
    const partial = await db.prepare('SELECT count(*) n FROM noa_v3_collection_item WHERE owner_id=? AND item_key=?')
      .bind(owner, 'valid-first').first();
    assert.equal(partial.n, 0, 'rejected effects must not leave partial writes');
    assert.equal(await countItems(), beforeCount);

    const rejectedDelete = await applyEffects(db, owner, {
      scope, expectedVersion: 2, idempotencyKey: 'item-delete-too-long', at,
      effects: [{ op: 'deleteCollectionItem', collectionId: collection, itemKey: overKey }]
    });
    assert.equal(rejectedDelete.ok, false);
    assert.equal(rejectedDelete.code, 'item_key_too_long');

    await assert.rejects(
      () => writeStateDiffToComponents(db, owner, scope, {}, {
        flags: { [maxKey]: 1, [overKey]: 2 }, actors: [{ id: 'x' }]
      }, 2, at),
      /item_key_too_long/
    );
    assert.equal(await countItems(), beforeCount, 'rejected diff must not write collection items');
    const shape = await db.prepare('SELECT count(*) n FROM noa_v3_component WHERE owner_id=? AND component_key=?')
      .bind(owner, 'flags@shape').first();
    assert.equal(shape.n, 0, 'rejected diff must not stage component writes');

    // Legacy oversized rows are detected, never truncated or rewritten.
    const legacyKey = 'c'.repeat(MAX_ITEM_KEY_BYTES + 1);
    const body = stableStringify({ legacy: true });
    db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item (owner_id,campaign_id,worldline_id,collection_id,item_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(owner, scope.campaignId, scope.worldlineId, collection, legacyKey, body, hashText(body), 1, at).run();
    await assert.rejects(() => readStateCollectionPage(db, owner, scope, collection, 64, null), /item_key_too_long/);
    const legacy = await db.prepare('SELECT item_key FROM noa_v3_collection_item WHERE owner_id=? AND item_key=?')
      .bind(owner, legacyKey).first();
    assert.equal(legacy.item_key, legacyKey);
    await assert.rejects(() => readStateCollectionPage(db, owner, scope, collection, 64, overKey), /item_key_too_long/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 Recovery 批量导入拒绝超长 item_key/component_key 且无部分写入', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-item-key-import-'));
  const db = openLocalDb(join(dir, 'import.sqlite'), join(ROOT, 'apps/sites'));
  const sessionId = 'rec-item-key-import';
  const at = new Date().toISOString();
  const maxKey = 'm'.repeat(MAX_ITEM_KEY_BYTES);
  const overKey = 'n'.repeat(MAX_ITEM_KEY_BYTES + 1);
  const itemBatch = (batchId: string, key: string) => {
    const body = stableStringify({ ok: true });
    return {
      format: RECOVERY_BATCH_FORMAT, version: 1, batchId, ordinal: 0,
      records: [{
        table: 'noa_v3_collection_item',
        columns: ['owner_id', 'campaign_id', 'worldline_id', 'collection_id', 'item_key', 'body', 'digest', 'revision', 'updated_at'],
        rows: [[DATA_OWNER, 'SAVE-481', 'wl-main', 'wl-main:state:flags', key, body, hashText(body), 1, at]]
      }]
    };
  };
  try {
    const valid = itemBatch('b-item-max', maxKey);
    const invalid = itemBatch('b-item-max', overKey);
    assert.equal(normalizeBatch(valid).ok, true, JSON.stringify(normalizeBatch(valid)));
    const rejectedItem = normalizeBatch(invalid);
    assert.equal(rejectedItem.ok, false);
    assert.equal(rejectedItem.code, 'item_key_too_long');

    const componentBody = stableStringify({ ok: true });
    const componentBatch = {
      format: RECOVERY_BATCH_FORMAT, version: 1, batchId: 'b-component-long', ordinal: 0,
      records: [{
        table: 'noa_v3_component',
        columns: ['owner_id', 'campaign_id', 'worldline_id', 'entity_id', 'component_type', 'component_key', 'body', 'digest', 'revision', 'updated_at'],
        rows: [[DATA_OWNER, 'SAVE-481', 'wl-main', 'wl-main', 'state', overKey, componentBody, hashText(componentBody), 1, at]]
      }]
    };
    const rejectedComponent = normalizeBatch(componentBatch);
    assert.equal(rejectedComponent.ok, false);
    assert.equal(rejectedComponent.code, 'component_key_too_long');

    const manifest = makeManifest([valid]);
    const begun = await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256: sha256(manifest), sessionId });
    assert.equal(begun.ok, true, JSON.stringify(begun));
    const pushed = await recoveryPush(db, DATA_OWNER, {
      sessionId, batchId: invalid.batchId, sha256: recoveryBatchSha256(valid), batch: invalid
    });
    assert.equal(pushed.ok, false);
    assert.equal(pushed.code, 'item_key_too_long');
    const items = await db.prepare('SELECT count(*) n FROM noa_v3_collection_item WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(items.n, 0, 'rejected recovery batch must not write items');
    const session = await db.prepare('SELECT applied_batches,applied_rows FROM noa_recovery_session WHERE owner_id=? AND session_id=?')
      .bind(DATA_OWNER, sessionId).first();
    assert.equal(session.applied_batches, 0);
    assert.equal(session.applied_rows, 0);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 最大合法 item_key 跨页并由独立进程续传', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-item-key-resume-'));
  const file = join(dir, 'max-item-key.sqlite');
  let db = openLocalDb(file, join(ROOT, 'apps/sites'));
  const sessionId = 'rec-max-item-key';
  const scope = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
  const collection = stateCollectionId(scope.worldlineId, 'flags');
  const maxKey = 'm'.repeat(MAX_ITEM_KEY_BYTES);
  const pageSize = 32;
  const childCalls = 2;
  const dbUrl = pathToFileURL(join(ROOT, 'packages/local/d1-sqlite.ts')).href;
  const recoveryUrl = pathToFileURL(join(ROOT, 'apps/sites/src/recovery-batch.js')).href;
  const stateUrl = pathToFileURL(join(ROOT, 'apps/sites/src/state-core.js')).href;
  const hashUrl = pathToFileURL(join(ROOT, 'apps/sites/src/shared-hash.ts')).href;
  const insertStateRows = () => {
    const at = new Date().toISOString();
    const putComponent = db.prepare('INSERT OR REPLACE INTO noa_v3_component (owner_id,campaign_id,worldline_id,entity_id,component_type,component_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const rngBody = stableStringify({ cursor: 657, seed: 1581654255 });
    putComponent.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', 'rng', rngBody, hashText(rngBody), 1, at).run();
    const shapeBody = stableStringify('map');
    putComponent.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, scope.worldlineId, 'state', 'flags@shape', shapeBody, hashText(shapeBody), 1, at).run();
    const putItem = db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item (owner_id,campaign_id,worldline_id,collection_id,item_key,body,digest,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
    const keys = [
      ...Array.from({ length: 40 }, (_, index) => `k${String(index).padStart(3, '0')}`),
      maxKey,
      ...Array.from({ length: 40 }, (_, index) => `n${String(index).padStart(3, '0')}`)
    ];
    for (const key of keys) {
      const body = stableStringify({ key: key.slice(0, 8), bytes: key.length });
      putItem.bind(DATA_OWNER, scope.campaignId, scope.worldlineId, collection, key, body, hashText(body), 1, at).run();
    }
  };
  try {
    insertStateRows();
    const expected = sha256(await stateFromComponents(db, DATA_OWNER, scope));
    db.prepare('DELETE FROM noa_v3_component WHERE owner_id=?').bind(DATA_OWNER).run();
    db.prepare('DELETE FROM noa_v3_collection_item WHERE owner_id=?').bind(DATA_OWNER).run();
    await setupBudgetSession(db, sessionId, { stateSha256: expected });
    insertStateRows();

    const childCode = `
      import ${JSON.stringify(hashUrl)};
      import { openLocalDb } from ${JSON.stringify(dbUrl)};
      import { recoveryVerify } from ${JSON.stringify(recoveryUrl)};
      import { MAX_ITEM_KEY_BYTES } from ${JSON.stringify(stateUrl)};
      const db = openLocalDb(process.env.NOA_TEST_DB, process.env.NOA_TEST_ROOT);
      for (let call = 0; call < ${childCalls}; call++) {
        const result = await recoveryVerify(db, process.env.NOA_TEST_OWNER, {
          sessionId: process.env.NOA_TEST_SESSION, segment: 'business:state', pageSize: ${pageSize}
        });
        if (!result.ok) { console.error(JSON.stringify(result)); process.exit(1); }
        const row = await db.prepare('SELECT data,status FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment=?')
          .bind(process.env.NOA_TEST_OWNER, process.env.NOA_TEST_SESSION, 'business:state').first();
        const cursor = JSON.parse(row.data);
        if (cursor.collectionAfter && Buffer.byteLength(cursor.collectionAfter, 'utf8') > MAX_ITEM_KEY_BYTES) {
          console.error('collectionAfter exceeded item key limit'); process.exit(1);
        }
        if (row.status === 'done') { console.error('child finished before restart'); process.exit(1); }
      }
      db.close();
    `;
    db.close();
    const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
      cwd: ROOT,
      env: {
        ...process.env, NOA_TEST_DB: file, NOA_TEST_ROOT: join(ROOT, 'apps/sites'),
        NOA_TEST_OWNER: DATA_OWNER, NOA_TEST_SESSION: sessionId
      }
    });
    let stderr = '';
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', chunk => { stderr += chunk; });
    const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
      const timer = setTimeout(() => { child.kill(); rejectExit(new Error(`子进程超时: ${stderr.slice(-500)}`)); }, 120000);
      child.on('error', error => { clearTimeout(timer); rejectExit(error); });
      child.on('close', code => { clearTimeout(timer); resolveExit(code); });
    });
    assert.equal(exitCode, 0, stderr.slice(-1000));

    db = openLocalDb(file, join(ROOT, 'apps/sites'));
    const pending = await db.prepare('SELECT status FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment=?')
      .bind(DATA_OWNER, sessionId, 'business:state').first();
    assert.equal(pending.status, 'pending', 'child must stop mid-verification');
    let result: any;
    for (let calls = 0; calls < 200; calls++) {
      result = await recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'business:state', pageSize });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.ok(result.data.rowsRead <= result.data.rowBudget, JSON.stringify(result.data));
      const row = await db.prepare('SELECT data FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment=?')
        .bind(DATA_OWNER, sessionId, 'business:state').first();
      const cursor = JSON.parse(row.data);
      if (cursor.collectionAfter) {
        assert.ok(Buffer.byteLength(cursor.collectionAfter, 'utf8') <= MAX_ITEM_KEY_BYTES,
          `collectionAfter grew to ${Buffer.byteLength(cursor.collectionAfter, 'utf8')} bytes`);
      }
      assert.ok(JSON.stringify(cursor).length < 4000);
      if (result.data.done) break;
    }
    assert.equal(result.data.done, true);
    assert.equal(result.data.failed, 0, JSON.stringify(result.data.checks));
    const stateCheck = result.data.checks.find((check: any) => check.name === 'business:state');
    assert.equal(stateCheck.ok, true, JSON.stringify(stateCheck));
    assert.equal(stateCheck.actual, expected);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('INFRA-003 真实并发 verify 由 CAS 裁决，进度只前进一次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-infra003-concurrency-'));
  const db = openLocalDb(join(dir, 'concurrency.sqlite'), join(ROOT, 'apps/sites'));
  const sessionId = 'rec-concurrent';
  try {
    const batches = [makeBatch('b-c1', 0, 'c1'), makeBatch('b-c2', 1, 'c2'), makeBatch('b-c3', 2, 'c3')];
    const manifest = makeManifest(batches);
    await recoveryBegin(db, DATA_OWNER, { manifest, manifestSha256: sha256(manifest), sessionId });
    for (const [index, batch] of batches.entries()) {
      await recoveryPush(db, DATA_OWNER, {
        sessionId, batchId: batch.batchId, sha256: recoveryBatchSha256(batch), batch, ordinal: index
      });
    }
    let arrivals = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const originalBatch = db.batch.bind(db);
    (db as any).batch = async (statements: any[]) => {
      arrivals++;
      if (arrivals === 2) release();
      await Promise.race([gate, new Promise<void>((_, reject) => setTimeout(() => reject(new Error('concurrency gate timeout')), 5000))]);
      return originalBatch(statements);
    };
    const [left, right] = await Promise.all([
      recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'batch', pageSize: 1 }),
      recoveryVerify(db, DATA_OWNER, { sessionId, segment: 'batch', pageSize: 1 })
    ]);
    (db as any).batch = originalBatch;
    assert.equal(arrivals, 2);
    assert.equal([left.ok, right.ok].filter(Boolean).length, 1, JSON.stringify({ left, right }));
    const conflict = left.ok ? right : left;
    assert.equal(conflict.code, 'recovery_verify_conflict');
    const winner = left.ok ? left : right;
    assert.equal(winner.data.cursor, 1);
    const stored = await db.prepare("SELECT cursor,status FROM noa_recovery_verify WHERE segment='batch'").first();
    assert.equal(stored.cursor, 1);
    assert.equal(stored.status, 'pending');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
