import { ok, fail, sha256, hashText } from '../../../packages/core/shared.ts';
import { promoteV3, verifyV3, activateV3, rollbackToV2, unfreezeAuthority } from './storage-v3.js';
import { openV2 } from './storage-v2.js';
import { readV2Backup } from './v2-backup.js';
import { personaMigrateV3 } from './persona-migration.js';

const q = (db, sql, ...params) => db.prepare(sql).bind(...params);
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{3,127}$/;
const MAX_LEASE_SECONDS = 120;
const proofLifetime = 900;
const phases = {
  build: ['paused'],
  verify: ['built', 'verified'],
  activate: ['verified'],
  persona: ['active'],
  rollback: ['active'],
  unfreeze: ['active']
};
const validFields = {
  status: [], backup: ['cursor'], pause: ['expectedEpoch', 'expectedStorageVersion'],
  build: ['expectedSourceDigest'], verify: [], activate: ['verificationId', 'verificationDigest'],
  rollback: ['generation'],
  unfreeze: ['generation', 'expectedHeadVersion', 'approvalId', 'approvalExpiresAt'],
  persona: ['persona']
};
const sessionFor = (db, owner) => q(db, 'SELECT * FROM noa_production_session WHERE owner_id=?', owner).first();

function equalSecret(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left || left.length > 1024 || right.length > 1024) return false;
  const a = hashText(left);
  const b = hashText(right);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Each mutation, including core migration batches, is fenced in the same transaction.
// A worker that resumes after losing its lease cannot write a stale batch.
function underLease(db, owner, token, expiresAt) {
  const runBatch = statements => db.batch([
    q(db, `INSERT INTO noa_v3_cas_guard SELECT EXISTS(
      SELECT 1 FROM noa_production_lease WHERE owner_id=? AND token=? AND expires>unixepoch()
      AND (? IS NULL OR unixepoch(?)>unixepoch()))`, owner, token, expiresAt, expiresAt),
    db.prepare('DELETE FROM noa_v3_cas_guard'),
    ...statements
  ]);
  const wrap = statement => ({
    statement, first: (...args) => statement.first(...args), all: () => statement.all(),
    async run() { const result = await runBatch([statement]); return result.at(-1); }
  });
  return {
    prepare(sql) {
      const statement = db.prepare(sql);
      return { ...wrap(statement), bind: (...args) => wrap(statement.bind(...args)) };
    },
    batch: statements => runBatch(statements.map(statement => statement.statement))
  };
}

const expired = (at, now) => !Number.isFinite(Date.parse(at)) || Date.parse(at) <= now
  || Date.parse(at) > now + proofLifetime * 1000;

export async function productionMaintenance(env, caller, headers, readBody) {
  const owner = env.NOA_PRODUCTION_OWNER;
  const actor = env.NOA_PRODUCTION_ACTOR;
  const maintenanceSecret = env.NOA_PRODUCTION_MAINTENANCE_SECRET;
  if (env.NOA_PRODUCTION_MAINTENANCE !== 'enabled' || env.NOA_RECOVERY_MODE === 'isolated' || !owner || !actor
      || (caller && caller !== actor) || !equalSecret(maintenanceSecret, headers.get('x-noa-production-maintenance')))
    return fail('forbidden', '正式维护未启用或凭据不匹配');

  const input = await readBody();
  if (!input || typeof input !== 'object' || !Object.hasOwn(validFields, input.op)
      || Object.keys(input).some(key => !['op', 'idempotencyKey', 'sessionId', ...validFields[input.op]].includes(key)))
    return fail('invalid_arguments', '未知操作或请求字段');
  const { op, idempotencyKey, sessionId } = input;
  const db = env.DB;

  if (op === 'status') {
    const session = await sessionFor(db, owner);
    const pointer = await q(db, 'SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?', owner).first();
    const head = await q(db, 'SELECT version FROM noa_v3_head WHERE owner_id=?', owner).first();
    return ok({ session, pointer, headVersion: head?.version ?? null });
  }
  if (op === 'backup') {
    if (!KEY.test(sessionId ?? '')) return fail('invalid_arguments', '备份需要明确维护会话');
    return readV2Backup(db, owner, sessionId, input.cursor);
  }
  if (!KEY.test(idempotencyKey ?? '') || (op !== 'pause' && !KEY.test(sessionId ?? '')))
    return fail('invalid_arguments', '维护写入需要幂等键与会话 ID');
  if (op === 'persona') {
    if (!input.persona || typeof input.persona !== 'object'
        || ['owner', 'ownerId', 'dataOwner'].some(key => Object.hasOwn(input.persona, key)))
      return fail('invalid_arguments', 'Persona 维护不接受 owner 覆盖');
    const personaSecret = env.NOA_PRODUCTION_PERSONA_SECRET;
    if (personaSecret === maintenanceSecret || !equalSecret(personaSecret, headers.get('x-noa-production-persona')))
      return fail('forbidden', '缺少独立 Persona 维护授权');
  }
  if (op === 'unfreeze') {
    const approval = env.NOA_PRODUCTION_RELEASE_SECRET;
    if (approval === maintenanceSecret || !equalSecret(approval, headers.get('x-noa-production-release')))
      return fail('forbidden', '缺少独立发布授权');
  }

  const fingerprint = sha256(input);
  const replay = async () => {
    const record = await q(db, 'SELECT fingerprint,response FROM noa_production_receipt WHERE owner_id=? AND id=?', owner, idempotencyKey).first();
    if (!record) return null;
    return record.fingerprint === fingerprint ? ok({ ...JSON.parse(record.response), duplicate: true })
      : fail('idempotency_conflict', '维护幂等键已绑定不同请求');
  };
  const prior = await replay();
  if (prior) return prior;
  if (op === 'unfreeze' && (!KEY.test(input.approvalId ?? '') || expired(input.approvalExpiresAt, Date.now())))
    return fail('approval_expired', '解冻授权已过期或有效期不合法');

  const token = crypto.randomUUID();
  const lease = await q(db, `INSERT INTO noa_production_lease VALUES (?,?,unixepoch()+?)
    ON CONFLICT(owner_id) DO UPDATE SET token=excluded.token,expires=excluded.expires
    WHERE noa_production_lease.expires<=unixepoch()`, owner, token, MAX_LEASE_SECONDS).run();
  if (!lease.meta.changes) return fail('authority_state_conflict', '另一维护事务正在执行');
  const guarded = underLease(db, owner, token, op === 'unfreeze' ? input.approvalExpiresAt : null);
  const receipt = result => q(guarded, 'INSERT INTO noa_production_receipt VALUES (?,?,?,?,?,?,?)',
    owner, idempotencyKey, op, fingerprint, caller ?? actor, JSON.stringify(result), new Date().toISOString());
  try {
    const already = await replay();
    if (already) return already;
    const session = await sessionFor(guarded, owner);
    if (op === 'pause') {
      if (session || typeof input.expectedEpoch !== 'string' || !Number.isSafeInteger(input.expectedStorageVersion))
        return fail('source_version_changed', '维护会话已存在或缺少明确 V2 基线');
      const result = { sessionId: idempotencyKey, phase: 'paused', epoch: input.expectedEpoch, storageVersion: input.expectedStorageVersion };
      await guarded.batch([
        q(guarded, `INSERT INTO noa_v3_cas_guard SELECT EXISTS(SELECT 1 FROM noa_head
          WHERE owner_id=? AND epoch=? AND version=?)
          AND NOT EXISTS(SELECT 1 FROM noa_v3_head WHERE owner_id=?)
          AND NOT EXISTS(SELECT 1 FROM noa_authority_pointer WHERE owner_id=? AND target='v3')`,
          owner, input.expectedEpoch, input.expectedStorageVersion, owner, owner),
        q(guarded, "INSERT INTO noa_production_session VALUES (?,?,'paused',?,?,NULL,NULL)",
          owner, idempotencyKey, input.expectedEpoch, input.expectedStorageVersion),
        receipt(result), guarded.prepare('DELETE FROM noa_v3_cas_guard')
      ]);
      return ok(result);
    }
    if (session?.id !== sessionId || !phases[op]?.includes(session.phase))
      return fail('maintenance_state_conflict', '维护会话或阶段不匹配');
    const sessionCAS = () => q(guarded, `INSERT INTO noa_v3_cas_guard SELECT EXISTS(
      SELECT 1 FROM noa_production_session s JOIN noa_head h USING(owner_id)
      WHERE s.owner_id=? AND s.id=? AND s.phase=? AND h.epoch=s.epoch AND h.version=s.version)`,
      owner, sessionId, session.phase);
    const commit = (result, phase, generation = session.generation, verificationId = session.verification_id) => [
      sessionCAS(),
      q(guarded, 'UPDATE noa_production_session SET phase=?,generation=?,verification_id=? WHERE owner_id=? AND id=?',
        phase, generation, verificationId, owner, sessionId),
      receipt(result), guarded.prepare('DELETE FROM noa_v3_cas_guard')
    ];
    if (op === 'build' || op === 'verify') {
      const source = await openV2(guarded, owner);
      if (source?.epoch !== session.epoch || source.version !== session.version)
        return fail('source_version_changed', 'V2 停写基线已变化');
      if (op === 'build' && input.expectedSourceDigest !== sha256(source.document))
        return fail('backup_digest_mismatch', '备份源摘要与固定 V2 权威不一致');
      const result = op === 'build'
        ? await promoteV3(guarded, owner, source.document, { maintenanceSource: { sessionId, epoch: session.epoch, version: session.version } })
        : await verifyV3(guarded, owner, source.document);
      if (!result.ok) return result;
      await guarded.batch(commit(result.data, op === 'build' ? 'built' : 'verified',
        result.data.generation, result.data.verificationId ?? null));
      return result;
    }
    if (op === 'activate') {
      if (!input.verificationId || input.verificationId !== session.verification_id)
        return fail('activation_invalid', '验证凭证不属于该维护会话');
      return await activateV3(guarded, owner, {
        verificationId: input.verificationId, expectedDigest: input.verificationDigest,
        maintenanceSessionId: sessionId, frozen: 1, maxProofAge: proofLifetime,
        onCommit: result => commit(result, 'active')
      });
    }
    const pointer = await q(guarded, 'SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?', owner).first();
    if (pointer?.target !== 'v3' || pointer.frozen !== 1 || pointer.v3_generation !== session.generation)
      return fail('authority_state_conflict', '当前正式权威不是本会话冻结的 V3');
    if (op === 'persona') {
      const result = await personaMigrateV3(guarded, owner, input.persona, { maintenance: true, production: true });
      if (result.ok) await guarded.batch([receipt(result.data)]);
      return result;
    }
    if (input.generation !== session.generation) return fail('generation_changed', '权威 generation 已变化');
    if (op === 'rollback') return await rollbackToV2(guarded, owner, {
      generation: session.generation, onCommit: result => commit(result, 'rolled_back')
    });
    if (!Number.isSafeInteger(input.expectedHeadVersion)) return fail('invalid_arguments', '解冻需绑定已验收 V3 Head');
    return await unfreezeAuthority(guarded, owner, {
      generation: session.generation, expectedHeadVersion: input.expectedHeadVersion,
      onCommit: result => commit({ ...result, approvalId: input.approvalId }, 'unfrozen')
    });
  } catch (error) {
    if (String(error?.message ?? '').includes('CHECK constraint failed: success=1'))
      return fail('maintenance_state_conflict', '维护授权已过期或提交基线发生变化');
    throw error;
  } finally {
    await q(db, 'DELETE FROM noa_production_lease WHERE owner_id=? AND token=?', owner, token).run();
  }
}
