import { sha256, hashText, stableStringify, ok, fail, isObject } from '../../../packages/core/shared.ts';
import { readDoc, wfamily, readCheckpointDelta, unfreezeAuthority } from './storage-v3.js';
import {
  STATE_COLLECTION_FIELDS, stateCollectionId, readStateComponent,
  readStateComponentPage, readStateCollectionPage,
  MAX_COMPONENT_KEY_BYTES, MAX_ITEM_KEY_BYTES, validateComponentKey, validateItemKey
} from './state-core.js';
import { initialVault } from './vault.js';
import { Sha256Stream } from './archive-stream.js';

/**
 * NOA-INFRA-003: minimum structured batch recovery.
 * No arbitrary SQL is accepted: only fixed tables/fields are translated into
 * parameterized INSERT OR REPLACE statements executed via D1 batch().
 */

export const RECOVERY_BATCH_FORMAT = 'noa-v3-recovery-batch';
export const RECOVERY_MANIFEST_FORMAT = 'noa-v3-recovery-manifest';
export const RECOVERY_LIMITS = Object.freeze({
  maxRequestBytes: 1_950_000,
  maxPayloadBytes: 900_000,
  maxStatementsPerBatch: 44,
  maxRowsPerBatch: 40,
  maxColumnsPerStatement: 16,
  maxValueBytes: 1_000_000
});

const OWNER_TABLE = 'owner_id';
export const RECOVERY_TABLES = Object.freeze({
  noa_head: ['owner_id', 'epoch', 'version', 'migration'],
  noa_shard: ['owner_id', 'epoch', 'family', 'slot', 'ordinal', 'part', 'body', 'digest'],
  noa_v3_activation: ['owner_id', 'id', 'source_version', 'generation', 'summary', 'digest', 'created_at', 'consumed_at'],
  noa_v3_adjacency: ['owner_id', 'campaign_id', 'worldline_id', 'from_id', 'to_id', 'relation_id', 'direction'],
  noa_v3_archive: ['owner_id', 'id', 'revision', 'sha256', 'bytes', 'chunk_bytes', 'created_at'],
  noa_v3_archive_chunk: ['owner_id', 'archive_id', 'ordinal', 'body', 'digest'],
  noa_v3_archive_integrity: ['owner_id', 'archive_id', 'manifest', 'digest'],
  noa_v3_checkpoint: ['owner_id', 'id', 'parent_id', 'state_hash', 'memory_hash', 'rng_cursor', 'delta', 'digest', 'created_at'],
  noa_v3_checkpoint_chunk: ['owner_id', 'checkpoint_id', 'ordinal', 'body', 'digest'],
  noa_v3_checkpoint_meta: ['owner_id', 'id', 'campaign_id', 'worldline_id', 'label', 'created_at', 'source', 'source_version', 'format', 'revision', 'parent_id'],
  noa_v3_collection_item: ['owner_id', 'campaign_id', 'worldline_id', 'collection_id', 'item_key', 'body', 'digest', 'revision', 'updated_at'],
  noa_v3_component: ['owner_id', 'campaign_id', 'worldline_id', 'entity_id', 'component_type', 'component_key', 'body', 'digest', 'revision', 'updated_at'],
  noa_v3_component_checkpoint: ['owner_id', 'id', 'parent_id', 'delta', 'digest', 'created_at'],
  noa_v3_component_index: ['owner_id', 'campaign_id', 'worldline_id', 'index_name', 'index_key', 'entity_id', 'component_type', 'component_key'],
  noa_v3_doc: ['owner_id', 'family', 'slot', 'version', 'body', 'digest'],
  noa_v3_doc_chunk: ['owner_id', 'family', 'slot', 'ordinal', 'body', 'digest'],
  noa_v3_entity: ['owner_id', 'campaign_id', 'worldline_id', 'entity_id', 'entity_type', 'meta', 'digest', 'revision', 'updated_at'],
  noa_v3_event: ['owner_id', 'campaign_id', 'worldline_id', 'event_id', 'seq', 'body', 'digest'],
  noa_v3_head: ['owner_id', 'generation', 'version', 'migration'],
  noa_v3_index: ['owner_id', 'kind', 'key', 'value'],
  noa_v3_memory_order: ['owner_id', 'campaign_id', 'worldline_id', 'kind', 'memory_id', 'seq'],
  noa_v3_migration_progress: ['owner_id', 'stage', 'cursor', 'batches', 'bytes', 'updated_at'],
  noa_v3_revision: ['owner_id', 'campaign_id', 'worldline_id', 'revision', 'memory_revision', 'rng_cursor', 'state_hash'],
  noa_v3_rng: ['owner_id', 'receipt_id', 'event_id', 'consumed', 'body'],
  noa_v3_schema: ['owner_id', 'component_type', 'version', 'schema_json', 'digest', 'registered_at'],
  noa_v3_todo: ['owner_id', 'campaign_id', 'worldline_id', 'todo_id', 'status', 'updated_at'],
  noa_v3_tx: ['owner_id', 'event_id', 'idempotency_key', 'receipt_id', 'worldline_id', 'seq', 'fingerprint', 'body'],
  noa_vault: ['owner_id', 'version', 'document']
});

// Authority tables are never pushed: the pointer is published only by finalize,
// and the smoke marker is owned by the separate unfreeze boundary.
const SKIP_TABLES = new Set(['noa_authority_pointer', 'noa_authority_smoke', 'noa_cas_guard', 'noa_v3_cas_guard']);
// Every known business/authority/recovery table except noa_vault must be empty
// before the tightly scoped default-DEMO cleanup is allowed.
const DEFAULT_DEMO_EMPTY_TABLES = Object.freeze([...new Set([
  ...Object.keys(RECOVERY_TABLES).filter(table => table !== 'noa_vault'),
  'noa_authority_pointer', 'noa_authority_smoke', 'noa_cas_guard', 'noa_v3_cas_guard',
  'noa_recovery_session', 'noa_recovery_batch', 'noa_recovery_batch_payload', 'noa_recovery_cas_guard',
  'noa_recovery_verify', 'noa_recovery_verify_sort'
])]);
const utf8 = value => new TextEncoder().encode(value).length;
// INFRA-004: hosted evidence for the single stray initialVault() DEMO row.
const INFRA004_DEMO_ROW_SHA256 = 'c6b6271f00f0c35d6228d62061008d6023622b3db12f6a563f24a80a90358442';
const INFRA004_EXPECTED_BATCHES = 397;
const INFRA004_EXPECTED_ROWS = 15182;

export const RECOVERY_SCHEMA_SQL = [
  'CREATE TABLE IF NOT EXISTS noa_recovery_session (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, manifest_sha256 TEXT NOT NULL, manifest TEXT NOT NULL, state TEXT NOT NULL, expected_batches INTEGER NOT NULL, applied_batches INTEGER NOT NULL DEFAULT 0, expected_rows INTEGER NOT NULL, applied_rows INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, finalized_at TEXT, PRIMARY KEY(owner_id,session_id))',
  'CREATE UNIQUE INDEX IF NOT EXISTS noa_recovery_active_session ON noa_recovery_session(owner_id) WHERE state=\'applying\'',
  'CREATE TABLE IF NOT EXISTS noa_recovery_batch (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, batch_id TEXT NOT NULL, ordinal INTEGER NOT NULL, sha256 TEXT NOT NULL, rows INTEGER NOT NULL, bytes INTEGER NOT NULL, state TEXT NOT NULL, applied_at TEXT, PRIMARY KEY(owner_id,session_id,batch_id))',
  'CREATE TABLE IF NOT EXISTS noa_recovery_batch_payload (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, batch_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(owner_id,session_id,batch_id))',
  'CREATE TABLE IF NOT EXISTS noa_recovery_cas_guard (success INTEGER CHECK(success=1))',
  'CREATE TABLE IF NOT EXISTS noa_recovery_verify (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, segment TEXT NOT NULL, status TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, checks TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner_id,session_id,segment))',
  'CREATE TABLE IF NOT EXISTS noa_recovery_verify_sort (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, segment TEXT NOT NULL, pass INTEGER NOT NULL, run INTEGER NOT NULL, ordinal INTEGER NOT NULL, sort_key TEXT NOT NULL, ref_key TEXT NOT NULL, PRIMARY KEY(owner_id,session_id,segment,pass,run,ordinal))',
  'CREATE TABLE IF NOT EXISTS noa_recovery_audit (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, actor TEXT NOT NULL, op TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL)'
];

const statementMeta = new WeakMap();
const q = (db, sql, ...params) => {
  const statement = db.prepare(sql).bind(...params);
  statementMeta.set(statement, { bytes: sql.length + JSON.stringify(params).length });
  return statement;
};
const bytesOf = statement => statementMeta.get(statement)?.bytes ?? 0;

// INFRA-003 P0: every recovery_verify invocation is hard-capped at this many
// materialized D1 rows. The budget is enforced around the segment computation;
// session/state bookkeeping before and after the segment is not counted.
const VERIFY_MAX_ROWS_PER_CALL = 256;
class VerifyRowBudgetError extends Error {
  constructor(limit, message = `verification exceeded ${limit} materialized rows in one call`) {
    super(message);
    this.code = 'recovery_verify_row_budget';
  }
}
function createRowBudget(limit = VERIFY_MAX_ROWS_PER_CALL) {
  const budget = { used: 0, limit, add(count) {
    budget.used += Math.max(0, Number(count) || 0);
    if (budget.used > limit) throw new VerifyRowBudgetError(limit);
  } };
  return budget;
}
/**
 * The only read handle verification helpers may use. Every materialized row
 * path (all/first/raw) is counted; batch/exec are deliberately unavailable so
 * no helper can silently bypass the budget through another D1 read API.
 */
function withRowBudget(db, budget) {
  const wrap = statement => ({
    bind: (...params) => wrap(statement.bind(...params)),
    all: async (...args) => {
      const result = await statement.all(...args);
      budget.add((result?.results ?? []).length);
      return result;
    },
    first: async (...args) => {
      const row = await statement.first(...args);
      budget.add(row === null || row === undefined ? 0 : 1);
      return row;
    },
    raw: async (...args) => {
      const rows = await statement.raw(...args);
      budget.add(Array.isArray(rows) ? rows.length : 0);
      return rows;
    },
    run: async (...args) => statement.run(...args)
  });
  return {
    prepare: sql => wrap(db.prepare(sql)),
    batch: async () => { throw new VerifyRowBudgetError(budget.limit, 'D1 batch reads are not allowed during verification'); },
    exec: async () => { throw new VerifyRowBudgetError(budget.limit, 'D1 exec reads are not allowed during verification'); }
  };
}
const rethrowBudget = error => { if (error instanceof VerifyRowBudgetError) throw error; return error; };

export async function ensureRecoverySchema(db) {
  for (const sql of RECOVERY_SCHEMA_SQL) await db.prepare(sql).run();
}

function statementBytes(records) {
  let bytes = 0;
  for (const record of records) {
    const columns = record.columns.map(name => `"${name}"`).join(',');
    const sql = `INSERT OR REPLACE INTO "${record.table}" (${columns}) VALUES (${record.columns.map(() => '?').join(',')})`;
    for (const row of record.rows) bytes += sql.length + JSON.stringify(row).length;
  }
  return bytes;
}

function normalizeValue(value, table, column) {
  if (value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && utf8(value) <= RECOVERY_LIMITS.maxValueBytes) return value;
  return fail('recovery_invalid_value', `非法字段值 ${table}.${column}`);
}

/** Canonicalize a batch before hashing or binding. Shared by Worker and CLI. */
export function normalizeBatch(batch, expectedOwner = null) {
  if (!isObject(batch) || batch.format !== RECOVERY_BATCH_FORMAT || batch.version !== 1) return fail('recovery_invalid_batch', '批量格式不支持');
  if (typeof batch.batchId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(batch.batchId)) return fail('recovery_invalid_batch', 'batchId 非法');
  if (!Number.isInteger(batch.ordinal) || batch.ordinal < 0) return fail('recovery_invalid_batch', 'ordinal 非法');
  if (!Array.isArray(batch.records) || batch.records.length === 0 || batch.records.length > 16) return fail('recovery_invalid_batch', 'records 非法');
  let rows = 0, bytes = 0;
  const records = [];
  for (const record of batch.records) {
    if (!isObject(record) || typeof record.table !== 'string') return fail('recovery_invalid_batch', '记录缺少表名');
    const allowed = RECOVERY_TABLES[record.table];
    if (!allowed) return fail('recovery_table_not_allowed', `表 ${record.table} 不在白名单`);
    if (!Array.isArray(record.columns) || record.columns.length === 0 || record.columns.length > RECOVERY_LIMITS.maxColumnsPerStatement) return fail('recovery_invalid_batch', `${record.table} 字段数量非法`);
    if (new Set(record.columns).size !== record.columns.length || record.columns.some(c => typeof c !== 'string' || !allowed.includes(c))) return fail('recovery_field_not_allowed', `${record.table} 字段不在白名单`);
    if (!Array.isArray(record.rows) || record.rows.length === 0) return fail('recovery_invalid_batch', `${record.table} 行集合为空`);
    rows += record.rows.length;
    const values = [];
    for (const row of record.rows) {
      if (!Array.isArray(row) || row.length !== record.columns.length) return fail('recovery_invalid_batch', `${record.table} 行列数不一致`);
      if (expectedOwner !== null) {
        const ownerIndex = record.columns.indexOf(OWNER_TABLE);
        if (ownerIndex < 0) return fail('recovery_owner_required', `${record.table} 缺少 owner_id`);
        if (row[ownerIndex] !== expectedOwner) return fail('recovery_owner_mismatch', `${record.table} 包含非 ${expectedOwner} 的 owner_id`);
      }
      const normalized = [];
      for (let i = 0; i < row.length; i++) {
        const value = normalizeValue(row[i], record.table, record.columns[i]);
        if (value && typeof value === 'object' && value.ok === false) return value;
        if (record.columns[i] === 'item_key' || record.columns[i] === 'component_key') {
          const isItem = record.columns[i] === 'item_key';
          const checked = isItem ? validateItemKey(value) : validateComponentKey(value);
          if (!checked.ok) return fail(checked.code, `${record.table}.${record.columns[i]} 非法: ${checked.code}`, {
            bytes: checked.bytes, maxBytes: isItem ? MAX_ITEM_KEY_BYTES : MAX_COMPONENT_KEY_BYTES
          });
        }
        normalized.push(value);
      }
      values.push(normalized);
    }
    records.push({ table: record.table, columns: [...record.columns], rows: values });
  }
  if (rows > RECOVERY_LIMITS.maxRowsPerBatch) return fail('recovery_too_many_rows', `单批最多 ${RECOVERY_LIMITS.maxRowsPerBatch} 行`);
  const canonical = { format: RECOVERY_BATCH_FORMAT, version: 1, batchId: batch.batchId, ordinal: batch.ordinal, records };
  bytes = statementBytes(records);
  if (bytes > RECOVERY_LIMITS.maxPayloadBytes) return fail('recovery_batch_too_large', `单批 ${bytes} bytes 超出 ${RECOVERY_LIMITS.maxPayloadBytes}`);
  return ok({ ...canonical, bytes, rows });
}

export function recoveryBatchSha256(batch, expectedOwner = null) {
  const normalized = normalizeBatch(batch, expectedOwner);
  if (!normalized.ok) return null;
  return sha256({ format: RECOVERY_BATCH_FORMAT, version: 1, batchId: normalized.data.batchId, ordinal: normalized.data.ordinal, records: normalized.data.records });
}

/** Byte estimate used by both CLI sharding and Worker request checks. */
export function recoveryStatementBytes(batch) {
  if (!isObject(batch) || !Array.isArray(batch.records)) return -1;
  const records = batch.records.map(record => ({
    table: record.table, columns: record.columns, rows: record.rows
  }));
  return statementBytes(records);
}

function validateManifest(manifest, dataOwner) {
  if (!isObject(manifest) || manifest.format !== RECOVERY_MANIFEST_FORMAT || manifest.version !== 1) return fail('recovery_invalid_manifest', '恢复清单格式不支持');
  if (manifest.ownerMapping?.target !== dataOwner) return fail('recovery_owner_mismatch', `清单 owner 必须为 ${dataOwner}`);
  if (!(manifest.maxRequestBytes > 0 && manifest.maxRequestBytes <= RECOVERY_LIMITS.maxRequestBytes)) return fail('recovery_invalid_manifest', '请求体上限非法');
  if (!Array.isArray(manifest.batches) || manifest.batches.length === 0) return fail('recovery_invalid_manifest', '清单缺少批次');
  const seen = new Set();
  for (const [index, batch] of manifest.batches.entries()) {
    if (!isObject(batch) || typeof batch.batchId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(batch.batchId)) return fail('recovery_invalid_manifest', `批次 ${index} id 非法`);
    if (seen.has(batch.batchId)) return fail('recovery_invalid_manifest', `批次 ${batch.batchId} 重复`);
    seen.add(batch.batchId);
    if (batch.ordinal !== index) return fail('recovery_invalid_manifest', `批次 ${batch.batchId} ordinal 不连续`);
    if (!/^[a-f0-9]{64}$/.test(batch.sha256 ?? '')) return fail('recovery_invalid_manifest', `批次 ${batch.batchId} sha256 非法`);
    if (!(batch.rows > 0) || !(batch.bytes > 0)) return fail('recovery_invalid_manifest', `批次 ${batch.batchId} 计数非法`);
  }
  if (!isObject(manifest.evidence) || manifest.evidence.revision !== 1550 || manifest.evidence.rngCursor !== 657) return fail('recovery_invalid_manifest', '业务证据基线不匹配');
  return ok(manifest);
}

async function loadSession(db, dataOwner, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return fail('recovery_session_required', '缺少 sessionId');
  const row = await q(db, 'SELECT * FROM noa_recovery_session WHERE owner_id=? AND session_id=?', dataOwner, sessionId).first();
  if (!row) return fail('recovery_session_not_found', '恢复会话不存在');
  return ok({ row, manifest: JSON.parse(row.manifest) });
}

async function authorityState(db, dataOwner) {
  const pointer = await q(db, 'SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?', dataOwner).first();
  return pointer ? { target: pointer.target, frozen: Number(pointer.frozen), generation: pointer.v3_generation } : null;
}

const isUniqueConflict = error => /UNIQUE constraint failed/i.test(String(error?.message ?? error));

/**
 * Inspect the only tolerated pre-existing state in a freshly provisioned
 * isolated D1: one untouched default DEMO vault row for the recovery owner.
 * Other owners are never inspected for cleanup or deleted.
 */
async function inspectDefaultDemo(db, dataOwner, allowCleanup) {
  const rows = await q(db, 'SELECT version,document FROM noa_vault WHERE owner_id=?', dataOwner).all();
  if (rows.results.length === 0) return ok({ cleanup: false, document: null });
  if (!allowCleanup) return fail('recovery_target_conflict', `目标库已存在 ${dataOwner} 的 noa_vault 数据，拒绝覆盖`);
  if (rows.results.length !== 1) return fail('recovery_target_conflict', '默认 DEMO 记录数量不符合预期');
  const row = rows.results[0];
  if (Number(row.version) !== 0) return fail('recovery_target_conflict', '默认 DEMO 版本不是 0');
  let document;
  try { document = JSON.parse(row.document); } catch { return fail('recovery_target_conflict', '默认 DEMO 文档无法解析'); }
  if (stableStringify(document) !== stableStringify(initialVault())) return fail('recovery_target_conflict', '默认 DEMO 内容与 seed 不一致');
  for (const table of DEFAULT_DEMO_EMPTY_TABLES) {
    const exists = await q(db, `SELECT 1 AS ok FROM "${table}" LIMIT 1`).first();
    if (exists) return fail('recovery_target_conflict', `默认 DEMO 之外仍存在 ${table} 数据`);
  }
  return ok({ cleanup: true, document: row.document });
}

async function assertTargetEmpty(db, dataOwner) {
  // noa_vault is validated separately by inspectDefaultDemo.
  const tables = [...Object.keys(RECOVERY_TABLES).filter(table => table !== 'noa_vault'), 'noa_authority_pointer', 'noa_authority_smoke'];
  for (const table of tables) {
    const exists = await q(db, `SELECT 1 AS ok FROM "${table}" WHERE owner_id=? LIMIT 1`, dataOwner).first();
    if (exists) return fail('recovery_target_conflict', `目标库已存在 ${table} 数据，拒绝覆盖`);
  }
  return ok({});
}

export async function recoveryBegin(db, dataOwner, args = {}, context = {}) {
  await ensureRecoverySchema(db);
  const checked = validateManifest(args.manifest, dataOwner);
  if (!checked.ok) return checked;
  const manifest = checked.data;
  const manifestSha256 = sha256(manifest);
  if (args.manifestSha256 !== manifestSha256) return fail('recovery_manifest_hash', '清单 SHA-256 不匹配');
  const sessionId = args.sessionId ?? `rec-${manifestSha256.slice(0, 16)}`;
  if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_.:-]{4,128}$/.test(sessionId)) return fail('recovery_invalid_session', 'sessionId 非法');

  const existing = await q(db, 'SELECT * FROM noa_recovery_session WHERE owner_id=? AND session_id=?', dataOwner, sessionId).first();
  if (existing) {
    if (existing.manifest_sha256 !== manifestSha256) return fail('recovery_session_conflict', '会话已绑定其他清单');
    return ok({ sessionId, state: existing.state, appliedBatches: existing.applied_batches, expectedBatches: existing.expected_batches, appliedRows: existing.applied_rows, expectedRows: existing.expected_rows, manifestSha256, duplicate: true });
  }
  const active = await q(db, 'SELECT session_id FROM noa_recovery_session WHERE owner_id=? AND state=? LIMIT 1', dataOwner, 'applying').first();
  if (active) return fail('recovery_session_conflict', `dataOwner ${dataOwner} 已有活动恢复会话 ${active.session_id}`);
  const allowDefaultDemoCleanup = context.isolated === true && context.ownerAuthenticated === true;
  const demo = await inspectDefaultDemo(db, dataOwner, allowDefaultDemoCleanup);
  if (!demo.ok) return demo;
  const conflict = await assertTargetEmpty(db, dataOwner);
  if (!conflict.ok) return conflict;

  const expectedBatches = manifest.batches.length;
  const expectedRows = manifest.batches.reduce((n, batch) => n + batch.rows, 0);
  const sessionValues = [dataOwner, sessionId, manifestSha256, stableStringify(manifest), 'applying', expectedBatches, 0, expectedRows, 0, new Date().toISOString()];
  const sessionInsert = q(db, 'INSERT INTO noa_recovery_session VALUES (?,?,?,?,?,?,?,?,?,?,NULL)', ...sessionValues);
  try {
    if (demo.data.cleanup) {
      await db.batch([
        q(db, 'DELETE FROM noa_vault WHERE owner_id=? AND version=0 AND document=?', dataOwner, demo.data.document),
        // CHECK(success=1) makes the batch fail if the exact DEMO row survived.
        q(db, 'INSERT INTO noa_recovery_cas_guard SELECT CASE WHEN (SELECT count(*) FROM noa_vault WHERE owner_id=?) = 0 THEN 1 ELSE 0 END', dataOwner),
        q(db, 'DELETE FROM noa_recovery_cas_guard'),
        sessionInsert
      ]);
    } else await sessionInsert.run();
  } catch (error) {
    if (isUniqueConflict(error)) return fail('recovery_session_conflict', `dataOwner ${dataOwner} 已有活动恢复会话`);
    throw error;
  }
  return ok({ sessionId, state: 'applying', appliedBatches: 0, expectedBatches, appliedRows: 0, expectedRows, manifestSha256, duplicate: false, defaultDemoCleaned: demo.data.cleanup });
}

export async function recoveryPush(db, dataOwner, args = {}) {
  await ensureRecoverySchema(db);
  const session = await loadSession(db, dataOwner, args.sessionId);
  if (!session.ok) return session;
  if (session.data.row.state === 'finalized') return fail('recovery_session_finalized', '会话已 finalize，禁止继续推送');
  if (session.data.row.state === 'aborted') return fail('recovery_session_aborted', '会话已 abort');
  const verifying = await q(db, 'SELECT 1 FROM noa_recovery_verify WHERE owner_id=? AND session_id=? LIMIT 1', dataOwner, args.sessionId).first();
  if (verifying) return fail('recovery_verify_started', '完整性校验已开始，禁止继续导入');
  const normalized = normalizeBatch(args.batch, dataOwner);
  if (!normalized.ok) return normalized;
  const batch = normalized.data;
  const expected = session.data.manifest.batches.find(row => row.batchId === batch.batchId);
  if (!expected) return fail('recovery_batch_unknown', `批次 ${batch.batchId} 不在清单`);
  if (expected.ordinal !== batch.ordinal) return fail('recovery_ordinal_conflict', `批次 ${batch.batchId} ordinal 不匹配`);
  if (expected.rows !== batch.rows) return fail('recovery_row_count', `批次 ${batch.batchId} 行数不匹配`);
  const digest = recoveryBatchSha256(batch, dataOwner);
  if (digest !== expected.sha256) return fail('recovery_sha256_mismatch', `批次 ${batch.batchId} SHA-256 与清单不一致`);
  if (args.sha256 !== digest) return fail('recovery_sha256_mismatch', `批次 ${batch.batchId} 提交 SHA-256 不一致`);

  const prior = await q(db, 'SELECT * FROM noa_recovery_batch WHERE owner_id=? AND session_id=? AND batch_id=?', dataOwner, args.sessionId, batch.batchId).first();
  if (prior) {
    if (prior.sha256 !== digest || prior.rows !== batch.rows) return fail('recovery_batch_conflict', `批次 ${batch.batchId} 已以不同内容提交`);
    return ok({ batchId: batch.batchId, rows: batch.rows, duplicate: true, appliedBatches: session.data.row.applied_batches, expectedBatches: session.data.row.expected_batches });
  }

  const statements = [];
  for (const record of batch.records) {
    const columns = record.columns.map(name => `"${name}"`).join(',');
    const placeholders = record.columns.map(() => '?').join(',');
    const sql = `INSERT OR REPLACE INTO "${record.table}" (${columns}) VALUES (${placeholders})`;
    for (const row of record.rows) statements.push(q(db, sql, ...row));
  }
  if (statements.length > RECOVERY_LIMITS.maxStatementsPerBatch - 3) return fail('recovery_too_many_statements', `单批语句数超出 ${RECOVERY_LIMITS.maxStatementsPerBatch - 3}`);
  const bytes = statements.reduce((n, statement) => n + bytesOf(statement), 0);
  if (bytes > RECOVERY_LIMITS.maxPayloadBytes) return fail('recovery_batch_too_large', `单批语句 ${bytes} bytes 超出上限`);
  const at = new Date().toISOString();
  statements.push(
    q(db, 'INSERT INTO noa_recovery_batch VALUES (?,?,?,?,?,?,?,?,?)', dataOwner, args.sessionId, batch.batchId, batch.ordinal, digest, batch.rows, batch.bytes, 'applied', at),
    q(db, 'INSERT INTO noa_recovery_batch_payload VALUES (?,?,?,?)', dataOwner, args.sessionId, batch.batchId, stableStringify(batch.records)),
    q(db, 'UPDATE noa_recovery_session SET applied_batches=applied_batches+1, applied_rows=applied_rows+? WHERE owner_id=? AND session_id=?', batch.rows, dataOwner, args.sessionId)
  );
  await db.batch(statements);
  return ok({ batchId: batch.batchId, rows: batch.rows, sha256: digest, duplicate: false, appliedBatches: session.data.row.applied_batches + 1, expectedBatches: session.data.row.expected_batches });
}

export async function recoveryStatus(db, dataOwner, args = {}) {
  const session = await loadSession(db, dataOwner, args.sessionId);
  if (!session.ok) return session;
  const batches = await q(db, 'SELECT batch_id,ordinal,sha256,rows,state FROM noa_recovery_batch WHERE owner_id=? AND session_id=? ORDER BY ordinal', dataOwner, args.sessionId).all();
  return ok({
    sessionId: args.sessionId, state: session.data.row.state,
    appliedBatches: session.data.row.applied_batches, expectedBatches: session.data.row.expected_batches,
    appliedRows: session.data.row.applied_rows, expectedRows: session.data.row.expected_rows,
    manifestSha256: session.data.row.manifest_sha256, applied: batches.results.map(row => row.batch_id),
    authority: await authorityState(db, dataOwner),
    verification: await verificationSummary(db, dataOwner, args.sessionId, session.data.manifest)
  });
}

/**
 * INFRA-004 one-shot repair: delete only the known stray initialVault() DEMO
 * row and its failed table:noa_vault evidence. Every other segment, owner,
 * recovery row and the original manifest are untouched. All preconditions are
 * re-checked inside the same D1 atomic batch with CHECK(success=1) guards.
 */
export async function recoveryRepairDemo(db, dataOwner, args = {}, context = {}) {
  await ensureRecoverySchema(db);
  if (context.isolated !== true || context.ownerAuthenticated !== true)
    return fail('forbidden', 'DEMO 修复仅允许隔离恢复环境的所有者调用');
  const session = await loadSession(db, dataOwner, args.sessionId);
  if (!session.ok) return session;
  if (session.data.row.state !== 'applying') return fail('recovery_session_invalid', `会话状态 ${session.data.row.state} 不可修复`);
  const manifestSha256 = session.data.row.manifest_sha256;
  if (args.manifestSha256 !== manifestSha256 || sha256(session.data.manifest) !== manifestSha256)
    return fail('recovery_manifest_hash', '原 Manifest 哈希不匹配');
  const vaultEvidence = session.data.manifest.evidence?.tableHashes?.noa_vault;
  if (!vaultEvidence || Number(vaultEvidence.rows) !== 0 || vaultEvidence.sha256 !== sha256([]))
    return fail('recovery_manifest_vault_conflict', '原 Manifest 预期 noa_vault 非零行');
  if (await q(db, 'SELECT 1 FROM noa_authority_pointer WHERE owner_id=?', dataOwner).first())
    return fail('recovery_authority_conflict', '权威指针已发布，禁止 DEMO 修复');
  const row = session.data.row;
  if (Number(row.expected_batches) !== INFRA004_EXPECTED_BATCHES || Number(row.applied_batches) !== INFRA004_EXPECTED_BATCHES
    || Number(row.expected_rows) !== INFRA004_EXPECTED_ROWS || Number(row.applied_rows) !== INFRA004_EXPECTED_ROWS)
    return fail('recovery_repair_precondition', '恢复会话批次或行数不符合已验收基线');
  const applied = await q(db, 'SELECT count(*) n,COALESCE(sum(rows),0) total FROM noa_recovery_batch WHERE owner_id=? AND session_id=?', dataOwner, args.sessionId).first();
  if (Number(applied.n) !== INFRA004_EXPECTED_BATCHES || Number(applied.total) !== INFRA004_EXPECTED_ROWS)
    return fail('recovery_repair_precondition', '已应用批次记录不符合已验收基线');
  const vaultRows = (await q(db, 'SELECT owner_id,version,document FROM noa_vault WHERE owner_id=?', dataOwner).all()).results;
  const evidence = await q(db, "SELECT status,cursor,data,checks FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment='table:noa_vault'", dataOwner, args.sessionId).first();
  if (vaultRows.length === 0 && !evidence) return ok({ sessionId: args.sessionId, duplicate: true, cleaned: false, manifestSha256 });
  if (vaultRows.length !== 1 || !evidence) return fail('recovery_repair_precondition', '额外记录或失败校验证据不完整');
  const extra = vaultRows[0];
  const document = JSON.stringify(initialVault());
  if (Number(extra.version) !== 0 || extra.document !== document || sha256([extra]) !== INFRA004_DEMO_ROW_SHA256)
    return fail('recovery_repair_precondition', '额外记录不是标准 initialVault() DEMO');
  let checks;
  try { checks = JSON.parse(evidence.checks ?? '[]'); } catch { return fail('recovery_repair_precondition', '失败校验证据无法解析'); }
  const failed = checks.find(entry => entry.name === 'table:noa_vault' && entry.ok === false
    && Number(entry.actualRows) === 1 && Number(entry.expectedRows) === 0
    && entry.actualSha256 === INFRA004_DEMO_ROW_SHA256);
  if (evidence.status !== 'done' || !failed) return fail('recovery_repair_precondition', 'table:noa_vault 失败证据不匹配');
  const guard = (sql, ...params) => q(db, `INSERT INTO noa_recovery_cas_guard SELECT CASE WHEN ${sql} THEN 1 ELSE 0 END`, ...params);
  const unguard = () => q(db, 'DELETE FROM noa_recovery_cas_guard');
  const statements = [
    guard('NOT EXISTS (SELECT 1 FROM noa_authority_pointer WHERE owner_id=?)', dataOwner), unguard(),
    guard("(SELECT state FROM noa_recovery_session WHERE owner_id=? AND session_id=?)='applying'", dataOwner, args.sessionId), unguard(),
    guard('(SELECT manifest_sha256 FROM noa_recovery_session WHERE owner_id=? AND session_id=?)=?', dataOwner, args.sessionId, manifestSha256), unguard(),
    guard(`(SELECT count(*) FROM noa_recovery_batch WHERE owner_id=? AND session_id=?)=${INFRA004_EXPECTED_BATCHES}
      AND (SELECT COALESCE(sum(rows),0) FROM noa_recovery_batch WHERE owner_id=? AND session_id=?)=${INFRA004_EXPECTED_ROWS}
      AND (SELECT applied_batches FROM noa_recovery_session WHERE owner_id=? AND session_id=?)=${INFRA004_EXPECTED_BATCHES}
      AND (SELECT applied_rows FROM noa_recovery_session WHERE owner_id=? AND session_id=?)=${INFRA004_EXPECTED_ROWS}`,
      dataOwner, args.sessionId, dataOwner, args.sessionId, dataOwner, args.sessionId, dataOwner, args.sessionId), unguard(),
    guard('(SELECT count(*) FROM noa_vault WHERE owner_id=?)=1 AND EXISTS (SELECT 1 FROM noa_vault WHERE owner_id=? AND version=0 AND document=?)', dataOwner, dataOwner, document), unguard(),
    guard("(SELECT count(*) FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment='table:noa_vault' AND status='done' AND checks=?)=1", dataOwner, args.sessionId, evidence.checks), unguard(),
    q(db, 'DELETE FROM noa_vault WHERE owner_id=? AND version=0 AND document=?', dataOwner, document),
    q(db, "DELETE FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment='table:noa_vault' AND status='done' AND checks=?", dataOwner, args.sessionId, evidence.checks),
    guard('(SELECT count(*) FROM noa_vault WHERE owner_id=?)=0', dataOwner), unguard(),
    guard("(SELECT count(*) FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment='table:noa_vault')=0", dataOwner, args.sessionId), unguard()
  ];
  try { await db.batch(statements); }
  catch (error) {
    if (/constraint failed/i.test(String(error?.message ?? error))) return fail('recovery_repair_conflict', '修复前置条件在事务中不再满足，已原子回滚');
    throw error;
  }
  return ok({ sessionId: args.sessionId, duplicate: false, cleaned: true, manifestSha256, rowSha256: sha256([extra]) });
}

const VERIFY_SKIP_TABLES = new Set(['noa_authority_pointer', 'noa_authority_smoke', 'noa_cas_guard', 'noa_v3_cas_guard']);
const checkRow = (name, okValue, detail = {}) => ({ name, ok: Boolean(okValue), ...detail });
const verifyEncoder = new TextEncoder();
const pushText = (stream, text) => stream.update(verifyEncoder.encode(text));
const pushValue = (stream, value) => pushText(stream, stableStringify(value));
const copyStream = state => new Sha256Stream(state);
const arrayStream = state => {
  const stream = state ? new Sha256Stream(state) : new Sha256Stream();
  if (!state) pushText(stream, '[');
  return stream;
};
const finishStream = (stream, suffix) => {
  const copy = copyStream(stream.state());
  pushText(copy, suffix);
  return copy.digest();
};
const sortById = rows => rows.slice().sort((a, b) => String(a.id ?? a.eventId ?? a.receipt?.id ?? '').localeCompare(String(b.id ?? b.eventId ?? b.receipt?.id ?? '')));

/** Deterministic, resumable verification plan derived from the original manifest. */
export function verificationPlan(manifest) {
  const plan = [
    { id: 'batch' }, { id: 'counts' },
    { id: 'domain:persona' }, { id: 'domain:campaigns' },
    { id: 'history:events' }, { id: 'history:receipts' }, { id: 'history:checkpoints' },
    { id: 'business:working' }, { id: 'business:state' }, { id: 'graph:head' }
  ];
  for (const table of Object.keys(manifest.evidence?.tableHashes ?? {}).sort()) {
    if (!VERIFY_SKIP_TABLES.has(table)) plan.push({ id: `table:${table}` });
  }
  return plan;
}

async function loadVerify(db, dataOwner, sessionId, segment) {
  const row = await q(db, 'SELECT * FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment=?', dataOwner, sessionId, segment).first();
  if (!row) return { exists: false, status: 'pending', cursor: 0, data: {}, checks: [], dataText: '{}', checksText: '[]' };
  let data = {}, checks = [];
  try { data = JSON.parse(row.data ?? '{}'); } catch {}
  try { checks = JSON.parse(row.checks ?? '[]'); } catch {}
  return { exists: true, status: row.status, cursor: row.cursor, data, checks,
    dataText: row.data ?? '{}', checksText: row.checks ?? '[]' };
}

/**
 * Persist one segment page with an expected-state CAS. Concurrent racers or a
 * retry using a stale cursor fail atomically instead of overwriting newer
 * progress with INSERT OR REPLACE.
 */
async function saveVerify(db, dataOwner, sessionId, segment, value, prior, cleanup = null) {
  const at = new Date().toISOString();
  const data = stableStringify(value.data ?? {});
  const checks = stableStringify(value.checks ?? []);
  const guard = (sql, ...params) => q(db, `INSERT INTO noa_recovery_cas_guard SELECT CASE WHEN ${sql} THEN 1 ELSE 0 END`, ...params);
  const unguard = () => q(db, 'DELETE FROM noa_recovery_cas_guard');
  // Crash consistency: old sort-pass deletion and the CAS cursor advance share
  // one D1 batch. A failed CAS rolls the deletion back; a crash before the
  // batch leaves the old pass and the old cursor together.
  const cleanupStatements = cleanup
    ? [q(db, 'DELETE FROM noa_recovery_verify_sort WHERE owner_id=? AND session_id=? AND segment=? AND pass=?',
      dataOwner, sessionId, cleanup.segmentId ?? segment, cleanup.pass)]
    : [];
  let statements;
  if (!prior?.exists) {
    statements = [
      ...cleanupStatements,
      q(db, 'INSERT INTO noa_recovery_verify VALUES (?,?,?,?,?,?,?,?)', dataOwner, sessionId, segment, value.status, value.cursor, data, checks, at),
      guard('(SELECT count(*) FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment=?)=1', dataOwner, sessionId, segment),
      unguard()
    ];
  } else {
    const expected = [dataOwner, sessionId, segment, prior.status, prior.cursor, prior.dataText ?? '{}', prior.checksText ?? '[]'];
    statements = [
      ...cleanupStatements,
      q(db, 'UPDATE noa_recovery_verify SET status=?,cursor=?,data=?,checks=?,updated_at=? WHERE owner_id=? AND session_id=? AND segment=? AND status=? AND cursor=? AND data=? AND checks=?',
        value.status, value.cursor, data, checks, at, ...expected),
      guard('(SELECT count(*) FROM noa_recovery_verify WHERE owner_id=? AND session_id=? AND segment=? AND status=? AND cursor=? AND data=? AND checks=?)=1',
        dataOwner, sessionId, segment, value.status, value.cursor, data, checks),
      unguard()
    ];
  }
  try { await db.batch(statements); }
  catch (error) {
    if (/constraint failed|UNIQUE constraint failed/i.test(String(error?.message ?? error)))
      return fail('recovery_verify_conflict', '校验游标已变化，拒绝陈旧写入', { segment });
    throw error;
  }
  return ok({});
}

async function verificationSummary(db, dataOwner, sessionId, manifest) {
  await ensureRecoverySchema(db);
  const plan = verificationPlan(manifest);
  const rows = await q(db, 'SELECT segment,status FROM noa_recovery_verify WHERE owner_id=? AND session_id=?', dataOwner, sessionId).all();
  const bySegment = new Map(rows.results.map(row => [row.segment, row.status]));
  const done = plan.filter(segment => bySegment.get(segment.id) === 'done').length;
  return { done, total: plan.length, complete: done === plan.length };
}

async function nextVerifySegment(db, dataOwner, sessionId, manifest) {
  const summary = await verificationSummary(db, dataOwner, sessionId, manifest);
  const plan = verificationPlan(manifest);
  const rows = await q(db, 'SELECT segment,status FROM noa_recovery_verify WHERE owner_id=? AND session_id=?', dataOwner, sessionId).all();
  const bySegment = new Map(rows.results.map(row => [row.segment, row.status]));
  return { ...summary, segment: plan.find(segment => bySegment.get(segment.id) !== 'done')?.id ?? null };
}

async function verificationChecks(db, dataOwner, sessionId) {
  const rows = await q(db, 'SELECT checks FROM noa_recovery_verify WHERE owner_id=? AND session_id=?', dataOwner, sessionId).all();
  const checks = [];
  for (const row of rows.results) {
    try { checks.push(...JSON.parse(row.checks ?? '[]')); } catch {}
  }
  return checks;
}

async function evidenceCountChecks(db, dataOwner, evidence) {
  const checks = [];
  const count = async (sql, ...params) => Number((await q(db, sql, ...params).first())?.n ?? 0);
  const expected = evidence.counts ?? {};
  const actual = {
    events: await count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=?', dataOwner),
    receipts: await count('SELECT count(*) n FROM noa_v3_tx WHERE owner_id=?', dataOwner),
    checkpoints: await count('SELECT count(*) n FROM noa_v3_checkpoint WHERE owner_id=?', dataOwner),
    entities: await count("SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family LIKE 'entity:%'", dataOwner),
    relations: await count("SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family LIKE 'relation:%'", dataOwner),
    episodes: await count("SELECT count(*) n FROM noa_v3_doc WHERE owner_id=? AND family LIKE 'episode:%'", dataOwner),
    rng: await count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', dataOwner)
  };
  for (const key of Object.keys(actual)) checks.push(checkRow(`count:${key}`, actual[key] === expected[key], { actual: actual[key], expected: expected[key] }));
  return checks;
}

/** Re-hash stored batch payloads against the manifest, one bounded page per call. */
async function verifyBatchPage(db, dataOwner, session, manifest, cursor, pageSize, checks) {
  // Count underlying batch rows, not just payload statements: 256 batches of
  // 40 rows each would otherwise process 10,240 records in a single call.
  let take = 0, rows = 0;
  while (cursor + take < manifest.batches.length && take < pageSize
    && rows + Number(manifest.batches[cursor + take].rows || 0) <= VERIFY_MAX_ROWS_PER_CALL) {
    rows += Number(manifest.batches[cursor + take].rows || 0);
    take++;
  }
  if (take === 0 && cursor < manifest.batches.length) take = 1;
  const slice = manifest.batches.slice(cursor, cursor + take);
  for (const expected of slice) {
    const row = await q(db, 'SELECT payload FROM noa_recovery_batch_payload WHERE owner_id=? AND session_id=? AND batch_id=?', dataOwner, session.session_id, expected.batchId).first();
    if (!row) { checks.push(checkRow(`batch:${expected.batchId}`, false, { reason: 'missing_payload' })); continue; }
    let batch;
    try { batch = { format: RECOVERY_BATCH_FORMAT, version: 1, batchId: expected.batchId, ordinal: expected.ordinal, records: JSON.parse(row.payload) }; }
    catch { checks.push(checkRow(`batch:${expected.batchId}`, false, { reason: 'invalid_payload' })); continue; }
    const digest = recoveryBatchSha256(batch, dataOwner);
    checks.push(checkRow(`batch:${expected.batchId}`, digest === expected.sha256, { actual: digest, expected: expected.sha256 }));
  }
  const next = cursor + slice.length;
  return { cursor: next, done: next >= manifest.batches.length, checks };
}

/**
 * External, resumable sort. The index lives in D1 scratch rows, never in the
 * verification cursor: collect bounded runs, pairwise-merge runs with the
 * original JS comparator, then hash the sorted index in bounded pages.
 */
const MERGE_STEPS_PER_CALL = 64;
const SORT_HASH_PAGE = 64;

async function sortedIndexPage(readDb, writeDb, dataOwner, sessionId, segmentId, segmentState, cursor, pageSize, source, element, expected) {
  const state = { ...segmentState };
  const sort = state.sort ??= { phase: 'collect', collectCursor: 0, run: 0, runCount: 0, pass: 0 };
  const scope = [dataOwner, sessionId, segmentId];
  const scratch = 'noa_recovery_verify_sort';
  const insertEntry = (pass, run, ordinal, entry) => q(writeDb,
    `INSERT OR REPLACE INTO ${scratch} VALUES (?,?,?,?,?,?,?,?)`, ...scope, pass, run, ordinal, entry.sortKey, JSON.stringify(entry.key)).run();
  const readRunRow = (pass, run, ordinal) => q(readDb,
    `SELECT sort_key,ref_key FROM ${scratch} WHERE owner_id=? AND session_id=? AND segment=? AND pass=? AND run=? AND ordinal=?`,
    ...scope, pass, run, ordinal).first();
  const checks = [];

  if (sort.phase === 'collect') {
    if (!sort.collectCursor && !sort.run) await q(writeDb, `DELETE FROM ${scratch} WHERE owner_id=? AND session_id=? AND segment=?`, ...scope).run();
    const rows = await source.fetch(pageSize, sort.collectCursor);
    const entries = rows.map(row => ({ sortKey: String(row.sortKey), key: row.key }));
    // The comparator is the same one used by the original in-memory hash path.
    entries.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    for (const [ordinal, entry] of entries.entries()) await insertEntry(0, sort.run, ordinal, entry);
    sort.collectCursor += rows.length;
    if (!rows.length || sort.collectCursor >= source.total) {
      sort.entryCount = sort.collectCursor;
      sort.runCount = entries.length ? sort.run + 1 : 0;
      sort.pass = 0;
      sort.runPair = 0; sort.leftCursor = 0; sort.rightCursor = 0; sort.outOrdinal = 0;
      sort.phase = sort.runCount <= 1 ? 'hash' : 'merge';
      if (sort.phase === 'hash') { sort.finalRun = 0; sort.hashCursor = 0; }
      return { state, cursor: (cursor ?? 0) + 1, done: false, checks };
    }
    sort.run++;
    return { state, cursor: (cursor ?? 0) + 1, done: false, checks };
  }

  if (sort.phase === 'merge') {
    const nextPass = sort.pass + 1;
    let steps = 0;
    while (sort.runPair < sort.runCount && steps < MERGE_STEPS_PER_CALL) {
      const left = await readRunRow(sort.pass, sort.runPair, sort.leftCursor ?? 0);
      const right = sort.runPair + 1 < sort.runCount
        ? await readRunRow(sort.pass, sort.runPair + 1, sort.rightCursor ?? 0) : null;
      let chosen = null;
      if (left && (!right || left.sort_key.localeCompare(right.sort_key) <= 0)) {
        chosen = left; sort.leftCursor = (sort.leftCursor ?? 0) + 1;
      } else if (right) {
        chosen = right; sort.rightCursor = (sort.rightCursor ?? 0) + 1;
      }
      if (!chosen) { sort.runPair += 2; sort.leftCursor = 0; sort.rightCursor = 0; sort.outOrdinal = 0; continue; }
      await insertEntry(nextPass, Math.floor(sort.runPair / 2), sort.outOrdinal ?? 0, {
        sortKey: chosen.sort_key, key: JSON.parse(chosen.ref_key)
      });
      sort.outOrdinal = (sort.outOrdinal ?? 0) + 1;
      steps++;
    }
    let cleanup = null;
    if (sort.runPair >= sort.runCount) {
      // Do not delete here: saveVerify() puts this DELETE into the same atomic
      // batch as the CAS cursor advance. A crash or CAS failure leaves the old
      // pass and the old cursor either both present or both gone.
      cleanup = { segmentId, pass: sort.pass };
      sort.pass = nextPass;
      sort.runCount = Math.ceil(sort.runCount / 2);
      sort.runPair = 0; sort.leftCursor = 0; sort.rightCursor = 0; sort.outOrdinal = 0;
      if (sort.runCount <= 1) { sort.phase = 'hash'; sort.finalRun = 0; sort.hashCursor = 0; }
    }
    return { state, cursor: (cursor ?? 0) + 1, done: false, checks, cleanup };
  }

  if (!state.stream) {
    const stream = new Sha256Stream();
    pushText(stream, '[');
    state.stream = stream.state();
    state.count = 0;
  }
  const stream = new Sha256Stream(state.stream);
  const hashPageSize = Math.max(1, Math.min(Number(source.hashPageSize) || SORT_HASH_PAGE, SORT_HASH_PAGE));
  const rows = (await q(readDb,
    `SELECT ref_key FROM ${scratch} WHERE owner_id=? AND session_id=? AND segment=? AND pass=? AND run=? ORDER BY ordinal LIMIT ? OFFSET ?`,
    ...scope, sort.pass, sort.finalRun ?? 0, hashPageSize, sort.hashCursor ?? 0).all()).results;
  for (const row of rows) {
    const valueRow = await source.resolve(JSON.parse(row.ref_key));
    if (!valueRow) throw new Error(`verify_sorted_missing:${segmentId}`);
    if (state.count++) pushText(stream, ',');
    pushValue(stream, await element.value(valueRow));
  }
  sort.hashCursor = (sort.hashCursor ?? 0) + rows.length;
  state.stream = stream.state();
  if (sort.hashCursor >= (sort.entryCount ?? 0)) {
    const actual = finishStream(stream, ']');
    checks.push(checkRow(element.name, actual === expected, { actual, expected, elements: state.count }));
    return { state, cursor: (cursor ?? 0) + 1, done: true, checks };
  }
  return { state, cursor: (cursor ?? 0) + 1, done: false, checks };
}

/** Stream a JSON array hash in the exact sha256(stableStringify(array)) form. */
async function verifyOrderPage(db, writeDb, dataOwner, sessionId, segmentId, segmentState, cursor, pageSize, source, makeElement) {
  const sortedSource = {
    total: source.total,
    hashPageSize: source.hashPageSize,
    fetch: async (limit, offset) => {
      const rows = (await q(db, `${source.sql} LIMIT ? OFFSET ?`, ...source.params, limit, offset).all()).results;
      return rows.map(row => ({ sortKey: makeElement.id(row), key: row.__noa_rowid }));
    },
    resolve: async key => q(db, source.byKey, ...source.params, key).first()
  };
  return sortedIndexPage(db, writeDb, dataOwner, sessionId, segmentId, segmentState, cursor, pageSize,
    sortedSource, makeElement, makeElement.expected);
}

/**
 * Incremental stableStringify(stateFromComponents(...)) emitter.
 *
 * stableStringify sorts object keys with JavaScript's default UTF-16 code-unit
 * comparator, while SQLite ORDER BY uses BINARY/UTF-8. To make the hash
 * independent of that difference, component and collection keys are collected
 * into the D1 sort scratch table under a fixed-width UTF-16 hex sort key. The
 * hash phase keyset-paginates that table in sort_key order. The persisted
 * cursor contains only counters, one `after` key (code-length bounded) and the
 * outer SHA-256 stream state, never a full key array.
 */
const STATE_STREAM_PAGE = 64;
const STATE_STREAM_ROW_CAP = 96;
const STATE_STREAM_VERSION = 3;
const STATE_SORT_SCRATCH = 'noa_recovery_verify_sort';
const SORTED_STATE_COLLECTION_FIELDS = Object.freeze([...STATE_COLLECTION_FIELDS].sort());
const STATE_SHAPE_KEYS = new Set(SORTED_STATE_COLLECTION_FIELDS.map(field => `${field}@shape`));

/** Fixed-width UTF-16 code units: BINARY order equals Object.keys().sort(). */
function utf16SortKey(value) {
  let out = '';
  for (let index = 0; index < value.length; index++) out += value.charCodeAt(index).toString(16).padStart(4, '0');
  return out;
}

function resetStateStream(progress) {
  const format = progress.format;
  for (const key of Object.keys(progress)) delete progress[key];
  if (format !== undefined) progress.format = format;
  progress.stateStream = STATE_STREAM_VERSION;
  progress.phase = 'collect';
  progress.after = '';
  progress.collected = 0;
  progress.entryCount = 0;
  progress.hashCursor = 0;
  progress.shapes = {};
  progress.shapesLoaded = false;
  progress.emitted = 0;
  progress.started = false;
}

async function emitStateField(db, dataOwner, scope, progress, field, stream, localRows) {
  progress.field ??= field;
  if (progress.field !== field) throw new Error(`state_field_cursor_mismatch:${progress.field}/${field}`);
  const array = progress.shapes?.[field] === 'array';
  if (!progress.fieldOpen) {
    if (progress.emitted) pushText(stream, ',');
    progress.emitted++;
    pushText(stream, `${JSON.stringify(field)}:`);
    pushText(stream, array ? '[' : '{');
    progress.fieldOpen = true;
    progress.fieldCount = 0;
    progress.collectionAfter = null;
  }
  const page = await readStateCollectionPage(db, dataOwner, scope,
    stateCollectionId(scope.worldlineId, field), STATE_STREAM_PAGE, progress.collectionAfter, array);
  localRows += page.length;
  for (const item of page) {
    const keyCheck = validateItemKey(item.key);
    if (!keyCheck.ok) throw new Error(keyCheck.code);
    if (progress.fieldCount++) pushText(stream, ',');
    if (array) pushValue(stream, item.value);
    else { pushText(stream, `${JSON.stringify(item.key)}:`); pushValue(stream, item.value); }
    progress.collectionAfter = item.key;
  }
  if (page.length < STATE_STREAM_PAGE) {
    pushText(stream, array ? ']' : '}');
    delete progress.field;
    progress.fieldOpen = false;
    progress.fieldCount = 0;
    progress.collectionAfter = null;
    return { done: true, localRows };
  }
  return { done: false, localRows };
}

async function streamStatePage(db, dataOwner, sessionId, stateSegmentId, scope, progress, stream) {
  if (progress.stateStream !== STATE_STREAM_VERSION || Object.hasOwn(progress, 'keys')) resetStateStream(progress);
  progress.shapes ??= {};
  progress.shapesLoaded ??= false;
  progress.phase ??= 'collect';
  progress.after ??= '';
  progress.collected ??= 0;
  progress.entryCount ??= 0;
  progress.hashCursor ??= 0;
  progress.emitted ??= 0;
  progress.started ??= false;
  const scratchScope = [dataOwner, sessionId, stateSegmentId];
  const insertScratch = (ordinal, ref) => q(db,
    `INSERT OR REPLACE INTO ${STATE_SORT_SCRATCH} VALUES (?,?,?,?,?,?,?,?)`,
    ...scratchScope, 0, 0, ordinal, utf16SortKey(ref.key), JSON.stringify(ref)).run();
  let localRows = 0;
  if (!progress.started) {
    pushText(stream, '{');
    progress.started = true;
  }
  if (!progress.shapesLoaded) {
    for (const field of SORTED_STATE_COLLECTION_FIELDS) {
      const shape = await readStateComponent(db, dataOwner, scope, `${field}@shape`);
      localRows++;
      if (shape !== null) progress.shapes[field] = shape;
    }
    progress.shapesLoaded = true;
  }

  if (progress.phase === 'collect') {
    if (!progress.collected) {
      await q(db, `DELETE FROM ${STATE_SORT_SCRATCH} WHERE owner_id=? AND session_id=? AND segment=?`, ...scratchScope).run();
      for (const field of SORTED_STATE_COLLECTION_FIELDS) {
        await insertScratch(progress.collected++, { kind: 'collection', key: field });
      }
    }
    const rows = await readStateComponentPage(db, dataOwner, scope, STATE_STREAM_PAGE, progress.after);
    localRows += rows.length;
    for (const row of rows) {
      if (!STATE_SHAPE_KEYS.has(row.key) && !SORTED_STATE_COLLECTION_FIELDS.includes(row.key)) {
        await insertScratch(progress.collected++, { kind: 'component', key: row.key });
      }
      progress.after = row.key;
    }
    if (rows.length < STATE_STREAM_PAGE) {
      progress.entryCount = progress.collected;
      progress.phase = 'emit';
      progress.hashCursor = 0;
    }
    return { done: false, localRows };
  }

  const rows = (await q(db,
    `SELECT ref_key FROM ${STATE_SORT_SCRATCH} WHERE owner_id=? AND session_id=? AND segment=?
     ORDER BY sort_key, ref_key LIMIT ? OFFSET ?`, ...scratchScope, STATE_STREAM_PAGE, progress.hashCursor).all()).results;
  localRows += rows.length;
  for (const row of rows) {
    const ref = JSON.parse(row.ref_key);
    if (ref.kind === 'collection') {
      const step = await emitStateField(db, dataOwner, scope, progress, ref.key, stream, localRows);
      localRows = step.localRows;
      if (!step.done) return { done: false, localRows };
    } else {
      const value = await readStateComponent(db, dataOwner, scope, ref.key);
      localRows++;
      if (value === null) throw new Error(`state_component_missing:${ref.key}`);
      if (progress.emitted) pushText(stream, ',');
      progress.emitted++;
      pushText(stream, `${JSON.stringify(ref.key)}:`);
      if (ref.key === 'rng') progress.rng = value;
      pushValue(stream, value);
    }
    progress.hashCursor++;
    if (localRows >= STATE_STREAM_ROW_CAP) break;
  }
  if (progress.hashCursor >= progress.entryCount) {
    pushText(stream, '}');
    await q(db, `DELETE FROM ${STATE_SORT_SCRATCH} WHERE owner_id=? AND session_id=? AND segment=?`, ...scratchScope).run();
    return { done: true, localRows };
  }
  return { done: false, localRows };
}

async function verifyOrderedEvents(db, writeDb, dataOwner, sessionId, segmentState, cursor, pageSize, evidence) {
  const source = {
    sql: 'SELECT rowid AS __noa_rowid,body FROM noa_v3_event WHERE owner_id=? ORDER BY campaign_id,worldline_id,seq,event_id,rowid',
    byKey: 'SELECT rowid AS __noa_rowid,body FROM noa_v3_event WHERE owner_id=? AND rowid=?',
    params: [dataOwner],
    total: Number((await q(db, 'SELECT count(*) n FROM noa_v3_event WHERE owner_id=?', dataOwner).first())?.n ?? 0)
  };
  return verifyOrderPage(db, writeDb, dataOwner, sessionId, 'history:events', segmentState, cursor, pageSize, source, {
    name: 'history:events', expected: evidence.eventSha256,
    id: row => { try { const event = JSON.parse(row.body); return String(event.id ?? event.eventId ?? ''); } catch { return ''; } },
    value: async row => JSON.parse(row.body)
  });
}

async function verifyOrderedReceipts(db, writeDb, dataOwner, sessionId, segmentState, cursor, pageSize, evidence) {
  const source = {
    sql: 'SELECT rowid AS __noa_rowid,body FROM noa_v3_tx WHERE owner_id=? ORDER BY rowid',
    byKey: 'SELECT rowid AS __noa_rowid,body FROM noa_v3_tx WHERE owner_id=? AND rowid=?',
    params: [dataOwner],
    total: Number((await q(db, 'SELECT count(*) n FROM noa_v3_tx WHERE owner_id=?', dataOwner).first())?.n ?? 0)
  };
  return verifyOrderPage(db, writeDb, dataOwner, sessionId, 'history:receipts', segmentState, cursor, pageSize, source, {
    name: 'history:receipts', expected: evidence.receiptSha256,
    id: row => { try { const stored = JSON.parse(row.body); return String(stored.receipt?.id ?? ''); } catch { return ''; } },
    value: async row => JSON.parse(row.body)
  });
}

async function verifyOrderedCheckpoints(db, writeDb, dataOwner, sessionId, segmentState, cursor, pageSize, evidence) {
  const source = {
    sql: 'SELECT c.rowid AS __noa_rowid,c.id,c.delta,c.digest,m.campaign_id,m.worldline_id,m.label,m.created_at,m.source,m.source_version,m.format,m.revision,m.parent_id FROM noa_v3_checkpoint c LEFT JOIN noa_v3_checkpoint_meta m ON m.owner_id=c.owner_id AND m.id=c.id WHERE c.owner_id=? ORDER BY c.id',
    byKey: 'SELECT c.rowid AS __noa_rowid,c.id,c.delta,c.digest,m.campaign_id,m.worldline_id,m.label,m.created_at,m.source,m.source_version,m.format,m.revision,m.parent_id FROM noa_v3_checkpoint c LEFT JOIN noa_v3_checkpoint_meta m ON m.owner_id=c.owner_id AND m.id=c.id WHERE c.owner_id=? AND c.rowid=?',
    params: [dataOwner],
    // One checkpoint can expand into ~63 chunk rows; hash a single checkpoint
    // per page so chunk reads share the same hard row budget.
    hashPageSize: 1,
    total: Number((await q(db, 'SELECT count(*) n FROM noa_v3_checkpoint WHERE owner_id=?', dataOwner).first())?.n ?? 0)
  };
  return verifyOrderPage(db, writeDb, dataOwner, sessionId, 'history:checkpoints', segmentState, cursor, pageSize, source, {
    name: 'history:checkpoints', expected: evidence.checkpointSha256,
    id: row => String(row.id ?? ''),
    value: async row => ({ id: row.id, snapshot: await readCheckpointDelta(db, dataOwner, row) })
  });
}

const CAMPAIGN_DOC_KINDS = ['entity', 'episode', 'relation'];

/**
 * Streaming reproduction of stableStringify(documentV3().campaigns). Campaign
 * and line order comes from DISTINCT keyset queries; docs are read one at a
 * time; each line's state is streamed by streamStatePage. The persisted cursor
 * contains no campaign index, doc-order array or task array.
 */
async function verifyCampaignsPage(db, dataOwner, sessionId, segmentState, cursor, pageSize, evidence) {
  const state = { ...segmentState };
  const stream = new Sha256Stream(state.stream);
  if (!state.started) { pushText(stream, '{'); state.started = true; }
  let localRows = 0;
  const cap = Math.max(16, Math.min(STATE_STREAM_ROW_CAP, Number(pageSize) || STATE_STREAM_ROW_CAP));
  while (state.phase !== 'done' && localRows < cap) {
    if (!state.phase || state.phase === 'campaign') {
      state.phase = 'campaign';
      const campaignIndex = state.campaignIndex ?? 0;
      const campaignRow = await q(db, 'SELECT DISTINCT campaign_id id FROM noa_v3_revision WHERE owner_id=? ORDER BY campaign_id LIMIT 1 OFFSET ?', dataOwner, campaignIndex).first();
      localRows++;
      if (!campaignRow) { pushText(stream, '}'); state.phase = 'done'; break; }
      state.campaignId = campaignRow.id;
      const lineIndex = state.lineIndex ?? 0;
      if (lineIndex === 0) {
        if (campaignIndex) pushText(stream, ',');
        pushText(stream, `${JSON.stringify(campaignRow.id)}:{"lines":{`);
        state.firstLine = null;
      }
      const lineRow = await q(db, 'SELECT DISTINCT worldline_id id FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? ORDER BY worldline_id LIMIT 1 OFFSET ?', dataOwner, campaignRow.id, lineIndex).first();
      localRows++;
      if (!lineRow) {
        pushText(stream, '},"manifest":');
        const manifest = await readDoc(db, dataOwner, wfamily('manifest', campaignRow.id, state.firstLine ?? 'wl-main'));
        if (manifest === null) throw new Error('campaign_line_incomplete');
        pushValue(stream, manifest);
        pushText(stream, '}');
        state.campaignIndex = campaignIndex + 1;
        state.lineIndex = 0;
        state.firstLine = null;
        continue;
      }
      if (lineIndex === 0) state.firstLine = lineRow.id;
      if (lineIndex) pushText(stream, ',');
      pushText(stream, `${JSON.stringify(lineRow.id)}:{`);
      state.lineId = lineRow.id;
      state.line = { kind: 0, docCursor: 0, docIndex: 0, stage: 'docs', state: null };
      state.phase = 'line';
      continue;
    }
    const line = state.line;
    if (line.stage === 'docs') {
      if (line.kind === 0 && line.docCursor === 0 && line.docIndex === 0) pushText(stream, '"entities":[');
      const kind = CAMPAIGN_DOC_KINDS[line.kind];
      const family = wfamily(kind, state.campaignId, state.lineId);
      const row = await q(db, `SELECT d.body FROM noa_v3_doc d
        LEFT JOIN noa_v3_memory_order o ON o.owner_id=d.owner_id AND o.campaign_id=? AND o.worldline_id=? AND o.kind=? AND o.memory_id=d.slot
        WHERE d.owner_id=? AND d.family=? ORDER BY o.seq,d.family,d.slot LIMIT 1 OFFSET ?`,
      state.campaignId, state.lineId, kind, dataOwner, family, line.docCursor).first();
      localRows++;
      if (row) {
        if (line.docIndex++) pushText(stream, ',');
        pushValue(stream, JSON.parse(row.body));
        line.docCursor++;
        continue;
      }
      if (line.kind === 0) {
        pushText(stream, '],"episodes":[');
        line.kind = 1; line.docCursor = 0; line.docIndex = 0;
      } else if (line.kind === 1) {
        pushText(stream, '],"manifest":');
        const manifest = await readDoc(db, dataOwner, wfamily('manifest', state.campaignId, state.lineId));
        if (manifest === null) throw new Error('campaign_line_incomplete');
        pushValue(stream, manifest);
        pushText(stream, ',"relations":[');
        line.kind = 2; line.docCursor = 0; line.docIndex = 0;
      } else {
        pushText(stream, '],"state":');
        line.stage = 'state';
      }
      continue;
    }
    if (line.stage === 'state') {
      line.state ??= { stateStream: STATE_STREAM_VERSION };
      const stateSegmentId = `domain:campaigns:${state.campaignId}:${state.lineId}`;
      const step = await streamStatePage(db, dataOwner, sessionId, stateSegmentId,
        { campaignId: state.campaignId, worldlineId: state.lineId }, line.state, stream);
      localRows += step.localRows;
      if (!step.done) break;
      pushText(stream, ',"working":');
      line.stage = 'working';
      continue;
    }
    const working = await readDoc(db, dataOwner, wfamily('working', state.campaignId, state.lineId));
    if (working === null) throw new Error('campaign_line_incomplete');
    pushValue(stream, working);
    pushText(stream, '}');
    state.lineIndex = (state.lineIndex ?? 0) + 1;
    state.line = null;
    state.phase = 'campaign';
  }
  state.stream = stream.state();
  const checks = [];
  if (state.phase === 'done') {
    const actual = stream.digest();
    checks.push(checkRow('domain:campaigns', actual === evidence.businessSha256, {
      actual, expected: evidence.businessSha256, elements: state.campaignIndex ?? 0
    }));
  }
  return { state, cursor: (cursor ?? 0) + 1, done: state.phase === 'done', checks };
}

async function tableHasRowid(db, table) {
  try { await q(db, `SELECT rowid FROM "${table}" LIMIT 1`).first(); return true; }
  catch { return false; }
}

async function tablePkOrder(db, table) {
  const row = await q(db, 'SELECT sql FROM sqlite_master WHERE type=? AND name=?', 'table', table).first();
  const match = row?.sql?.match(/PRIMARY\s+KEY\s*\(([^)]+)\)/i);
  const columns = match ? match[1].split(',').map(column => column.trim().replace(/^"|"$/g, '')) : [];
  return {
    columns,
    clause: columns.length ? ` ORDER BY ${columns.map(column => `"${column}"`).join(',')}` : ''
  };
}

async function verifyTableHashPage(db, writeDb, dataOwner, sessionId, segmentId, table, expected, segmentState, cursor, pageSize) {
  const state = { ...segmentState };
  const newChecks = [];
  state.total ??= Number((await q(db, `SELECT count(*) n FROM "${table}" WHERE owner_id=?`, dataOwner).first())?.n ?? 0);
  state.mode ??= await tableHasRowid(db, table) ? 'rowid' : 'hashsort';
  if (!state.stream) {
    const stream = new Sha256Stream();
    pushText(stream, '[');
    state.stream = stream.state();
    state.count = 0;
  }
  if (state.mode === 'rowid') {
    const rows = (await q(db, `SELECT rowid AS __noa_rowid,* FROM "${table}" WHERE owner_id=? ORDER BY rowid LIMIT ? OFFSET ?`, dataOwner, pageSize, cursor).all()).results;
    const stream = new Sha256Stream(state.stream);
    for (const row of rows) {
      const { __noa_rowid: _ignored, ...value } = row;
      if (state.count++) pushText(stream, ',');
      pushValue(stream, value);
    }
    state.stream = stream.state();
    const next = cursor + rows.length;
    if (rows.length === 0 || next >= state.total) {
      const actual = finishStream(stream, ']');
      newChecks.push(checkRow(`table:${table}`, state.total === expected.rows && actual === expected.sha256, {
        actualRows: state.total, expectedRows: expected.rows, actualSha256: actual, expectedSha256: expected.sha256
      }));
      return { state, cursor: next, done: true, checks: newChecks };
    }
    return { state, cursor: next, done: false, checks: newChecks };
  }
  const pk = state.pk ??= await tablePkOrder(db, table);
  const select = pk.columns.length
    ? `SELECT ${pk.columns.map(column => `"${column}"`).join(',')},* FROM "${table}"`
    : `SELECT * FROM "${table}"`;
  const source = {
    total: state.total,
    fetch: async (limit, offset) => {
      const rows = (await q(db, `${select} WHERE owner_id=?${pk.clause} LIMIT ? OFFSET ?`, dataOwner, limit, offset).all()).results;
      return rows.map((row, index) => ({
        sortKey: sha256(row),
        key: pk.columns.length ? pk.columns.map(column => row[column]) : offset + index
      }));
    },
    resolve: async key => pk.columns.length
      ? q(db, `SELECT * FROM "${table}" WHERE owner_id=? AND ${pk.columns.map(column => `"${column}"=?`).join(' AND ')}`, dataOwner, ...key).first()
      : q(db, `SELECT * FROM "${table}" WHERE owner_id=?${pk.clause} LIMIT 1 OFFSET ?`, dataOwner, key).first()
  };
  const page = await sortedIndexPage(db, writeDb, dataOwner, sessionId, segmentId, state, cursor, pageSize, source,
    { name: `table:${table}`, value: async row => row }, expected.sha256);
  if (page.done && page.checks.length) {
    page.checks[0] = checkRow(`table:${table}`, state.total === expected.rows && page.checks[0].ok, {
      actualRows: state.total, expectedRows: expected.rows,
      actualSha256: page.checks[0].actual, expectedSha256: expected.sha256
    });
  }
  return { state: page.state, cursor: page.cursor, done: page.done, checks: page.checks };
}

export async function recoveryVerify(db, dataOwner, args = {}) {
  await ensureRecoverySchema(db);
  const session = await loadSession(db, dataOwner, args.sessionId);
  if (!session.ok) return session;
  if (session.data.row.state === 'finalized') return ok({
    sessionId: args.sessionId, state: 'finalized', duplicate: true,
    complete: true, checks: [], failed: 0, verification: { done: 0, total: 0 },
    rowsRead: 0, rowBudget: VERIFY_MAX_ROWS_PER_CALL
  });
  if (session.data.row.state !== 'applying') return fail('recovery_session_invalid', `会话状态 ${session.data.row.state} 不可校验`);
  if (session.data.row.applied_batches !== session.data.row.expected_batches || session.data.row.applied_rows !== session.data.row.expected_rows) {
    return fail('recovery_incomplete', `尚有 ${session.data.row.expected_batches - session.data.row.applied_batches} 批未导入`);
  }
  const manifest = session.data.manifest;
  const evidence = manifest.evidence ?? {};
  const plan = verificationPlan(manifest);
  const next = await nextVerifySegment(db, dataOwner, args.sessionId, manifest);
  const segmentId = args.segment ?? next.segment;
  if (!segmentId) return ok({
    sessionId: args.sessionId, complete: true, checks: [], failed: 0,
    verification: { done: next.done, total: next.total }, nextSegment: null,
    rowsRead: 0, rowBudget: VERIFY_MAX_ROWS_PER_CALL
  });
  if (!plan.some(segment => segment.id === segmentId)) return fail('recovery_verify_segment', `未知校验分段 ${segmentId}`);
  const prior = await loadVerify(db, dataOwner, args.sessionId, segmentId);
  // Segment helpers mutate nested state; keep the persisted snapshot immutable
  // so the CAS guard still compares against the value that was actually read.
  const segmentState = JSON.parse(stableStringify(prior.data ?? {}));
  const segmentChecks = [...(prior.checks ?? [])];
  if (prior.status === 'done') {
    const current = await nextVerifySegment(db, dataOwner, args.sessionId, manifest);
    return ok({
      sessionId: args.sessionId, segment: segmentId, cursor: prior.cursor, done: true,
      duplicate: true, complete: current.complete, checks: [], failed: 0,
      verification: { done: current.done, total: current.total }, nextSegment: current.segment,
      rowsRead: 0, rowBudget: VERIFY_MAX_ROWS_PER_CALL
    });
  }
  // Cursor format upgraded from full task/index arrays to streaming state. A
  // pending legacy cursor is discarded atomically on its next verified page.
  if ((segmentId === 'domain:campaigns' || segmentId === 'business:state') && segmentState.format !== 'stream-v4') {
    for (const key of Object.keys(segmentState)) delete segmentState[key];
    segmentState.format = 'stream-v4';
    segmentChecks.length = 0;
  }
  const sortedSegment = segmentId.startsWith('table:')
    || segmentId === 'history:events' || segmentId === 'history:receipts' || segmentId === 'history:checkpoints';
  if (sortedSegment && segmentState.format !== 'sort-v2') {
    for (const key of ['order', 'phase', 'sort', 'stream', 'count', 'total', 'byKey', 'pk', 'mode']) delete segmentState[key];
    segmentState.format = 'sort-v2';
    segmentChecks.length = 0;
    await q(db, 'DELETE FROM noa_recovery_verify_sort WHERE owner_id=? AND session_id=? AND segment=?', dataOwner, args.sessionId, segmentId).run();
  }
  // Reserve rows for count/schema probes used by paged segments so a single
  // call never materializes more than 256 rows in total.
  const pageSize = Math.max(1, Math.min(VERIFY_MAX_ROWS_PER_CALL - 6, Number(args.pageSize ?? 64) || 64));
  const cursor = prior.cursor ?? 0;
  const budget = createRowBudget();
  const computeDb = withRowBudget(db, budget);
  let result;
  try {
    if (segmentId === 'batch') result = await verifyBatchPage(computeDb, dataOwner, session.data.row, manifest, cursor, pageSize, []);
    else if (segmentId === 'counts') result = { state: {}, cursor: 0, done: true, checks: await evidenceCountChecks(computeDb, dataOwner, evidence) };
    else if (segmentId === 'domain:persona') {
      let actual = null;
      try { actual = sha256(await readDoc(computeDb, dataOwner, 'persona')); }
      catch (error) { rethrowBudget(error); actual = null; }
      result = { state: {}, cursor: 0, done: true, checks: [checkRow('domain:persona', actual === evidence.personaSha256, { actual, expected: evidence.personaSha256 })] };
    }
    else if (segmentId === 'domain:campaigns') result = await verifyCampaignsPage(computeDb, dataOwner, args.sessionId, segmentState, cursor, pageSize, evidence);
    else if (segmentId === 'history:events') result = await verifyOrderedEvents(computeDb, db, dataOwner, args.sessionId, segmentState, cursor, pageSize, evidence);
    else if (segmentId === 'history:receipts') result = await verifyOrderedReceipts(computeDb, db, dataOwner, args.sessionId, segmentState, cursor, pageSize, evidence);
    else if (segmentId === 'history:checkpoints') result = await verifyOrderedCheckpoints(computeDb, db, dataOwner, args.sessionId, segmentState, cursor, pageSize, evidence);
    else if (segmentId === 'business:working') {
      let actual = null;
      try { actual = sha256(await readDoc(computeDb, dataOwner, wfamily('working', 'SAVE-481', 'wl-main'))); }
      catch (error) { rethrowBudget(error); actual = null; }
      result = { state: {}, cursor: 0, done: true, checks: [checkRow('business:working', actual === evidence.workingSha256, { actual, expected: evidence.workingSha256 })] };
    }
    else if (segmentId === 'business:state') {
      const scope = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
      const stream = new Sha256Stream(segmentState.stream);
      const step = await streamStatePage(computeDb, dataOwner, args.sessionId, 'business:state', scope, segmentState, stream);
      segmentState.stream = stream.state();
      if (!step.done) result = { state: segmentState, cursor: (cursor ?? 0) + 1, done: false, checks: [] };
      else {
        const actual = stream.digest();
        result = { state: segmentState, cursor: (cursor ?? 0) + 1, done: true, checks: [
          checkRow('business:state', actual === evidence.stateSha256, { actual, expected: evidence.stateSha256 }),
          checkRow('business:rng-cursor', segmentState.rng?.cursor === evidence.rngCursor, { actual: segmentState.rng?.cursor, expected: evidence.rngCursor }),
          checkRow('business:rng-seed', segmentState.rng?.seed === evidence.rngSeed, { actual: segmentState.rng?.seed, expected: evidence.rngSeed })
        ] };
      }
    }
    else if (segmentId === 'graph:head') {
      const graph = await q(computeDb, 'SELECT count(*) n FROM noa_v3_adjacency WHERE owner_id=?', dataOwner).first();
      const head = await q(computeDb, 'SELECT migration FROM noa_v3_head WHERE owner_id=?', dataOwner).first();
      let migration = {}; try { migration = JSON.parse(head?.migration ?? '{}'); } catch {}
      result = { state: {}, cursor: 0, done: true, checks: [
        checkRow('graph:adjacency', sha256([graph?.n ?? 0]) === evidence.graphSha256, { actual: [graph?.n ?? 0], expected: evidence.graphSha256, edges: graph?.n }),
        checkRow('head:complete', migration.status === 'complete', { status: migration.status })
      ] };
    }
    else if (segmentId.startsWith('table:')) {
      const table = segmentId.slice(6);
      const expected = (evidence.tableHashes ?? {})[table];
      if (!expected) return fail('recovery_verify_segment', `清单缺少表哈希 ${table}`);
      result = await verifyTableHashPage(computeDb, db, dataOwner, args.sessionId, segmentId, table, expected, segmentState, cursor, pageSize);
    }
    else return fail('recovery_verify_segment', `未知校验分段 ${segmentId}`);
  } catch (error) {
    if (error instanceof VerifyRowBudgetError) return fail(error.code, error.message, { segment: segmentId, rowsRead: budget.used, rowBudget: budget.limit });
    throw error;
  }

  const checks = [...segmentChecks, ...result.checks];
  const saved = await saveVerify(db, dataOwner, args.sessionId, segmentId, {
    status: result.done ? 'done' : 'pending', cursor: result.cursor, data: result.state ?? {}, checks
  }, prior, result.cleanup ?? null);
  if (!saved.ok) return saved;
  const current = await nextVerifySegment(db, dataOwner, args.sessionId, manifest);
  return ok({
    sessionId: args.sessionId, segment: segmentId, cursor: result.cursor, done: result.done,
    complete: current.complete, checks: result.checks, failed: result.checks.filter(row => !row.ok).length,
    verification: { done: current.done, total: current.total }, nextSegment: current.segment,
    rowsRead: budget.used, rowBudget: budget.limit
  });
}

export async function recoveryFinalize(db, dataOwner, args = {}) {
  await ensureRecoverySchema(db);
  const session = await loadSession(db, dataOwner, args.sessionId);
  if (!session.ok) return session;
  if (session.data.row.state === 'finalized') return ok({
    sessionId: args.sessionId, state: 'finalized', duplicate: true,
    authority: await authorityState(db, dataOwner), checks: 0, failed: 0
  });
  if (session.data.row.state !== 'applying') return fail('recovery_session_invalid', `会话状态 ${session.data.row.state} 不可 finalize`);
  if (session.data.row.applied_batches !== session.data.row.expected_batches || session.data.row.applied_rows !== session.data.row.expected_rows) {
    return fail('recovery_incomplete', `尚有 ${session.data.row.expected_batches - session.data.row.applied_batches} 批未导入`);
  }
  const verification = await verificationSummary(db, dataOwner, args.sessionId, session.data.manifest);
  if (!verification.complete) return fail('recovery_verify_incomplete', `完整性校验仅完成 ${verification.done}/${verification.total} 段`, { verification });
  const checks = await verificationChecks(db, dataOwner, args.sessionId);
  const failed = checks.filter(row => !row.ok);
  if (failed.length) return fail('recovery_evidence_failed', '业务证据校验失败', { failed });
  const head = await q(db, 'SELECT migration FROM noa_v3_head WHERE owner_id=?', dataOwner).first();
  let migration = {}; try { migration = JSON.parse(head?.migration ?? '{}'); } catch {}
  if (!migration.generation) return fail('recovery_generation_missing', 'V3 generation 缺失');
  const at = new Date().toISOString();
  // INFRA-004: manifests expecting zero noa_vault rows must still see zero rows
  // inside the same atomic transaction that publishes the authority pointer.
  const zeroVault = Number(session.data.manifest.evidence?.tableHashes?.noa_vault?.rows ?? -1) === 0;
  const statements = [];
  if (zeroVault) {
    statements.push(q(db, 'INSERT INTO noa_recovery_cas_guard SELECT CASE WHEN (SELECT count(*) FROM noa_vault WHERE owner_id=?)=0 THEN 1 ELSE 0 END', dataOwner));
  }
  statements.push(
    q(db, 'INSERT OR REPLACE INTO noa_authority_pointer VALUES (?,?,?,?,?)', dataOwner, 'v3', migration.generation, 1, at),
    q(db, 'UPDATE noa_recovery_session SET state=?,finalized_at=? WHERE owner_id=? AND session_id=?', 'finalized', at, dataOwner, args.sessionId),
    q(db, 'DELETE FROM noa_recovery_verify_sort WHERE owner_id=? AND session_id=?', dataOwner, args.sessionId)
  );
  if (zeroVault) statements.push(q(db, 'DELETE FROM noa_recovery_cas_guard'));
  try { await db.batch(statements); }
  catch (error) {
    if (zeroVault && /constraint failed/i.test(String(error?.message ?? error)))
      return fail('recovery_vault_dirty', 'noa_vault 仍有额外记录，拒绝发布权威指针');
    throw error;
  }
  return ok({ sessionId: args.sessionId, state: 'finalized', authority: await authorityState(db, dataOwner), checks: checks.length, failed: 0, verification });
}

export async function recoveryAbort(db, dataOwner, args = {}) {
  await ensureRecoverySchema(db);
  const session = await loadSession(db, dataOwner, args.sessionId);
  if (!session.ok) return session;
  if (session.data.row.state === 'finalized') return fail('recovery_session_finalized', '已发布权威指针，禁止 abort');
  const payloads = await q(db, 'SELECT b.ordinal,p.payload FROM noa_recovery_batch_payload p JOIN noa_recovery_batch b ON b.owner_id=p.owner_id AND b.session_id=p.session_id AND b.batch_id=p.batch_id WHERE p.owner_id=? AND p.session_id=? ORDER BY b.ordinal', dataOwner, args.sessionId).all();
  const deletes = [];
  for (const entry of payloads.results) {
    const canonical = {
      format: RECOVERY_BATCH_FORMAT, version: 1,
      batchId: `abort-${entry.ordinal}`, ordinal: entry.ordinal,
      records: JSON.parse(entry.payload)
    };
    const normalized = normalizeBatch(canonical, dataOwner);
    if (!normalized.ok) return normalized;
    for (const record of normalized.data.records) {
      const where = record.columns.map(name => `"${name}" IS ?`).join(' AND ');
      const sql = `DELETE FROM "${record.table}" WHERE ${where}`;
      for (const row of record.rows) deletes.push(q(db, sql, ...row));
    }
  }
  for (let i = 0; i < deletes.length; i += RECOVERY_LIMITS.maxRowsPerBatch) {
    await db.batch(deletes.slice(i, i + RECOVERY_LIMITS.maxRowsPerBatch));
  }
  await db.batch([
    q(db, 'DELETE FROM noa_recovery_batch_payload WHERE owner_id=? AND session_id=?', dataOwner, args.sessionId),
    q(db, 'DELETE FROM noa_recovery_batch WHERE owner_id=? AND session_id=?', dataOwner, args.sessionId),
    q(db, 'DELETE FROM noa_recovery_verify_sort WHERE owner_id=? AND session_id=?', dataOwner, args.sessionId),
    q(db, 'DELETE FROM noa_recovery_session WHERE owner_id=? AND session_id=?', dataOwner, args.sessionId)
  ]);
  return ok({ sessionId: args.sessionId, state: 'aborted', removedRows: deletes.length });
}

/**
 * Isolated-only unfreeze for an authenticated MCP owner or the double-gated
 * recovery maintenance route. Neither caller selects a data owner.
 * The actual authority mutation is the
 * existing storage-v3 unfreezeAuthority(); this wrapper only adds the
 * recovery/generation preconditions and explicit replay semantics.
 */
async function recoveryUnfreeze(db, dataOwner, args = {}, context = {}) {
  if (context.isolated !== true || (context.ownerAuthenticated !== true && context.machineAuthenticated !== true))
    return fail('recovery_not_allowed', '解冻仅允许隔离环境中的授权恢复调用');
  await ensureRecoverySchema(db);
  const finalized = await q(db, 'SELECT session_id FROM noa_recovery_session WHERE owner_id=? AND state=? ORDER BY finalized_at DESC LIMIT 1',
    dataOwner, 'finalized').first();
  if (!finalized) return fail('recovery_not_finalized', '恢复会话尚未 finalized，禁止解冻');
  const pointer = await q(db, 'SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?', dataOwner).first();
  if (!pointer || pointer.target !== 'v3') return fail('authority_not_v3', '当前不在 V3 权威');
  const head = await q(db, 'SELECT migration FROM noa_v3_head WHERE owner_id=?', dataOwner).first();
  let migration = {};
  try { migration = JSON.parse(head?.migration ?? '{}'); } catch {}
  const generation = migration.generation;
  if (!generation) return fail('recovery_generation_missing', 'V3 generation 缺失');
  const normalizeGeneration = value => {
    const numeric = Number(value);
    return value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(numeric)
      ? String(numeric) : String(value);
  };
  if (normalizeGeneration(pointer.v3_generation) !== normalizeGeneration(generation))
    return fail('recovery_generation_mismatch', 'V3 Authority generation 与恢复 generation 不一致', {
      actual: normalizeGeneration(pointer.v3_generation), expected: normalizeGeneration(generation)
    });
  const smoke = await q(db, 'SELECT started_at FROM noa_authority_smoke WHERE owner_id=?', dataOwner).first();
  if (Number(pointer.frozen) === 0) {
    if (!smoke) return fail('authority_smoke_missing', 'V3 已解冻但缺少 smoke 标记');
    return ok({
      target: 'v3', frozen: false, phase: 'smoke', startedAt: smoke.started_at,
      authority: await authorityState(db, dataOwner), sessionId: finalized.session_id,
      generation: String(generation), duplicate: true
    });
  }
  const thaw = await unfreezeAuthority(db, dataOwner);
  if (!thaw.ok) return thaw;
  return ok({
    ...thaw.data, authority: await authorityState(db, dataOwner),
    sessionId: finalized.session_id, generation: String(generation), duplicate: false
  });
}

const MACHINE_OPS = new Set(['recovery_status', 'recovery_verify', 'recovery_finalize', 'recovery_repair_demo', 'recovery_unfreeze']);

/** Machine API uses a fixed data owner and a separate audit actor; no user identity is forged. */
export async function recoveryMachineTool(db, dataOwner, actor, name, args = {}, context = {}) {
  await ensureRecoverySchema(db);
  if (!MACHINE_OPS.has(name)) return fail('machine_op_not_allowed', `机器接口不允许 ${name}`);
  const at = new Date().toISOString();
  const result = await recoveryTool(db, dataOwner, name, args, context);
  const detail = { op: name, args, ok: result.ok, code: result.ok ? null : result.code };
  const nonce = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}:${Math.random()}`);
  await q(db, 'INSERT OR REPLACE INTO noa_recovery_audit VALUES (?,?,?,?,?,?,?)',
    sha256({ at, actor, detail, nonce }), dataOwner, actor, name, result.ok ? 1 : 0, stableStringify(detail), at).run();
  return result;
}

export async function recoveryTool(db, dataOwner, name, args, context = {}) {
  switch (name) {
    case 'recovery_begin': return recoveryBegin(db, dataOwner, args, context);
    case 'recovery_push': return recoveryPush(db, dataOwner, args);
    case 'recovery_status': return recoveryStatus(db, dataOwner, args);
    case 'recovery_repair_demo': return recoveryRepairDemo(db, dataOwner, args, context);
    case 'recovery_verify': return recoveryVerify(db, dataOwner, args);
    case 'recovery_finalize': return recoveryFinalize(db, dataOwner, args);
    case 'recovery_unfreeze': return recoveryUnfreeze(db, dataOwner, args, context);
    case 'recovery_abort': return recoveryAbort(db, dataOwner, args);
    default: return fail('unknown_recovery_tool', `未知恢复工具 ${name}`);
  }
}

export { hashText };
