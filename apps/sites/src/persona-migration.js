import { hashText, stableStringify, ok, fail } from '../../../packages/core/shared.ts';
import { byteLengthOf, PERSONA_DOCUMENT_LIMITS } from './response-budget.js';

/**
 * NOA-ADAPT-004 maintenance-only Persona authority migration.
 *
 * This module is deliberately not an MCP tool and does not change the ordinary
 * persona_update whitelist. It uses the existing V3 document, collection, head
 * CAS and idempotency-receipt facilities. All reads are owner-scoped.
 */

export const PERSONA_MIGRATION_STATUS = Object.freeze({
  FORMAL_STATUS: '正式人格；独立于 Campaign 与 Worldline 持久化',
  SCHEMA_VERSION: 2,
  LEGACY_VERSION: 1,
  OPS: ['dry-run', 'apply', 'rollback', 'status']
});
const STATUS_FAMILY = 'persona:migration:status';
const STAGING_FAMILY_PREFIX = 'persona:migration:staging:';
const STAGING_CAMPAIGN_PREFIX = 'persona-staging:';
const FINAL_CAMPAIGN = 'persona';
const PERSONA_WORLDLINE = 'noa';
const COLLECTION_KINDS = Object.freeze(['bonds', 'ledger', 'artifacts']);
const stagingCampaign = migrationId => `${STAGING_CAMPAIGN_PREFIX}${migrationId}`;

const q = (db, sql, ...params) => db.prepare(sql).bind(...params);
const encode = value => JSON.stringify(value);
const decode = text => JSON.parse(text);
const stripHash = value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const copy = JSON.parse(encode(value));
  delete copy.hash;
  return copy;
};
const contentHash = value => hashText(stableStringify(stripHash(value)));
const requestFingerprint = input => hashText(stableStringify({
  op: input.op === 'apply' ? 'apply' : input.op,
  campaignId: input.campaignId,
  expectedSourceVersion: input.expectedSourceVersion,
  expectedSourceHash: input.expectedSourceHash,
  expectedSourceFingerprint: input.expectedSourceFingerprint,
  expectedGlobalRevision: input.expectedGlobalRevision,
  targetSchemaVersion: input.targetSchemaVersion,
  planFingerprint: input.plan?.planFingerprint ?? null,
  plannedAt: input.plan?.plannedAt ?? null,
  actor: null
}));
const putDocStatement = (db, owner, family, value, version) => q(db,
  'INSERT INTO noa_v3_doc VALUES (?,?,?,?,?,?) ON CONFLICT(owner_id,family,slot) DO UPDATE SET version=excluded.version,body=excluded.body,digest=excluded.digest',
  owner, family, '', version, encode(value), hashText(encode(value)));
const putItemStatement = (db, owner, campaignId, worldlineId, kind, key, value, revision = 0) => q(db,
  'INSERT INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(owner_id,campaign_id,worldline_id,collection_id,item_key) DO UPDATE SET body=excluded.body,digest=excluded.digest,revision=excluded.revision,updated_at=excluded.updated_at',
  owner, campaignId, worldlineId, kind, String(key), encode(value), hashText(encode(value)), revision, new Date().toISOString());
const readDoc = async (db, owner, family) => {
  const row = await q(db, 'SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?', owner, family, '').first();
  return row ? decode(row.body) : null;
};
const readItem = async (db, owner, campaignId, worldlineId, kind, key) => {
  const row = await q(db, 'SELECT body,digest,revision FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=? LIMIT 1',
    owner, campaignId, worldlineId, kind, String(key)).first();
  return row ? { body: decode(row.body), digest: row.digest, revision: row.revision } : null;
};
const itemDigest = value => hashText(encode(value));
const sameItemBody = (a, b) => stableStringify(a) === stableStringify(b);

/**
 * Source identity binds declared hash and actual content. It never includes
 * wall-clock data or output schema details, so dry-run and apply can agree.
 */
export function personaSourceFingerprint(binding, campaignId) {
  return hashText(stableStringify({
    campaignId: String(campaignId),
    revision: binding?.revision ?? binding?.version ?? 0,
    declaredHash: binding?.hash ?? null,
    contentHash: contentHash(binding)
  }));
}

/**
 * A bond ID is derived only from a stable business identity field, never from
 * the full mutable record. source_save_id wins when present; otherwise the
 * immutable bond name is the business identity.
 */
const stableBondId = bond => {
  const sourceSaveId = bond?.source_save_id === undefined || bond?.source_save_id === null
    ? null : String(bond.source_save_id).trim();
  const name = bond?.name === undefined || bond?.name === null ? null : String(bond.name).trim();
  const identity = sourceSaveId ? { sourceSaveId } : name ? { name } : null;
  if (!identity) return fail('invalid_arguments', '羁绊缺少稳定业务 ID');
  return `bond-${hashText(stableStringify(identity)).slice(0, 16)}`;
};

const keyRef = record => ({ kind: record.kind, key: record.key, digest: record.digest });
const planToken = plan => ({
  planId: plan.migrationId,
  plannedAt: plan.plannedAt,
  sourceFingerprint: plan.sourceFingerprint,
  declaredSourceHash: plan.binding.hash ?? null,
  expectedGlobalRevision: plan.currentRevision,
  targetHash: plan.target.hash,
  targetRevision: plan.target.revision,
  targetSchemaVersion: plan.target.schemaVersion,
  targetVersion: plan.target.version,
  insertedKeys: plan.resolved.inserted.map(keyRef),
  reusedKeys: plan.resolved.reused.map(keyRef),
  planFingerprint: plan.planFingerprint
});
const fingerprintCollectionRows = rowsByKind => hashText(stableStringify(rowsByKind.map(({ kind, rows }) => ({
  kind,
  rows: rows.map(row => ({ key: row.key, digest: row.digest, bodyDigest: itemDigest(row.body), revision: row.revision ?? 0 }))
}))));
const collectionRowsByKind = async (db, owner) => {
  const rowsByKind = [];
  for (const kind of COLLECTION_KINDS) {
    const rows = await q(db, `SELECT item_key,body,digest,revision FROM noa_v3_collection_item
      WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? ORDER BY item_key`,
    owner, FINAL_CAMPAIGN, PERSONA_WORLDLINE, kind).all();
    rowsByKind.push({
      kind,
      rows: rows.results.map(row => ({ key: row.item_key, body: decode(row.body), digest: row.digest, revision: row.revision }))
    });
  }
  return rowsByKind;
};
const projectedCollectionFingerprint = (rowsByKind, records, reused) => {
  const reusedSet = new Set(reused.map(entry => `${entry.kind}:${entry.key}`));
  const merged = rowsByKind.map(group => ({
    kind: group.kind,
    rows: group.rows.map(row => ({ ...row }))
  }));
  for (const record of records) {
    if (reusedSet.has(`${record.kind}:${record.key}`)) continue;
    const group = merged.find(entry => entry.kind === record.kind);
    const row = { key: record.key, body: record.value, digest: record.digest, revision: 0 };
    const index = group.rows.findIndex(entry => entry.key === record.key);
    if (index >= 0) group.rows[index] = row; else group.rows.push(row);
  }
  for (const group of merged) group.rows.sort((a, b) => String(a.key).localeCompare(String(b.key)));
  return fingerprintCollectionRows(merged);
};

const requirePolicy = policy => policy?.maintenance === true && (policy?.isolated === true || policy?.production === true)
  ? null
  : fail('persona_migration_not_allowed', 'Persona 迁移需要显式维护授权');
const requireOwner = input => input?.campaignId && String(input.campaignId)
  ? null
  : fail('invalid_arguments', 'Persona 迁移必须显式指定源 Campaign');

/** Deterministic stable IDs; array position and display text are never the identity. */
function buildIndexedRecords(binding, at) {
  const profile = binding?.parts?.importedProfile ?? {};
  const bonds = Array.isArray(profile.bonds) ? profile.bonds : [];
  const inventory = Array.isArray(profile.inventory) ? profile.inventory : [];
  const asset = profile.original_profile_asset ?? null;
  const records = [];
  const seen = new Set();
  const add = (kind, key, value) => {
    const id = String(key ?? '');
    if (!id) return fail('invalid_arguments', `${kind} 缺少稳定业务 ID`);
    const composite = `${kind}:${id}`;
    if (seen.has(composite)) return fail('invalid_arguments', `${kind} 稳定业务 ID 重复`, { key: id });
    if (new TextEncoder().encode(id).length > 256) return fail('invalid_arguments', `${kind} 稳定业务 ID 超过 256 字节`);
    seen.add(composite);
    records.push({ kind, key: id, value: { ...value, at }, digest: itemDigest({ ...value, at }) });
    return null;
  };
  for (const bond of bonds) {
    const bondId = stableBondId(bond);
    if (bondId?.code) return { error: bondId };
    const error = add('bonds', bondId, { ...bond, bondId, sourceRef: { tool: 'persona_load', part: 'bonds', key: bondId } });
    if (error) return { error };
  }
  for (const item of inventory) {
    if (!item?.id) return { error: fail('invalid_arguments', '物品缺少稳定业务 ID', { name: item?.name ?? null }) };
    const error = add('ledger', item.id, { ...item, itemKey: item.id, sourceRef: { tool: 'persona_load', part: 'inventory', key: item.id } });
    if (error) return { error };
  }
  if (asset) {
    if (!asset.sha256) return { error: fail('invalid_arguments', '画像资产缺少稳定 SHA-256 ID') };
    const error = add('artifacts', asset.sha256, { ...asset, artifactId: asset.sha256, sourceRef: { tool: 'persona_load', part: 'artifacts', key: asset.sha256 } });
    if (error) return { error };
  }
  return { records };
}

function buildTargetPersona(persona, binding, plan, sourceFingerprint, input) {
  const profile = binding?.parts?.importedProfile ?? {};
  const currentRevision = Number(persona?.revision ?? persona?.version ?? 1);
  const bondRecords = plan.records.filter(record => record.kind === 'bonds');
  const inventoryRecords = plan.records.filter(record => record.kind === 'ledger');
  const bonds = bondRecords.map(record => record.value);
  const inventoryFingerprint = hashText(stableStringify(inventoryRecords.map(keyRef)));
  const bondFingerprint = hashText(stableStringify(bondRecords.map(keyRef)));
  const artifacts = plan.records.filter(record => record.kind === 'artifacts').map(record => ({
    ...record.value,
    sourceRef: { tool: 'persona_load', part: 'artifacts', artifactId: record.key }
  }));
  const rewardFlags = Array.isArray(profile.reward_flags) ? profile.reward_flags : [];
  const commemorativeFlags = rewardFlags.filter(flag => /^REUNION-01$/i.test(String(flag)));
  const campaignRewardFlags = rewardFlags.filter(flag => !/^REUNION-01$/i.test(String(flag)));
  const target = {
    ...persona,
    id: persona.id ?? 'noa',
    revision: currentRevision + 1,
    schemaVersion: Number(input.targetSchemaVersion ?? PERSONA_MIGRATION_STATUS.SCHEMA_VERSION),
    version: Number(input.targetSchemaVersion ?? PERSONA_MIGRATION_STATUS.SCHEMA_VERSION),
    versionSemantics: 'compat-schema-version',
    status: PERSONA_MIGRATION_STATUS.FORMAL_STATUS,
    parts: {
      ...(persona.parts ?? {}),
      identity: {
        ...(persona.parts?.identity ?? {}),
        ...(profile.id !== undefined ? { formalId: profile.id } : {}),
        ...(profile.english_name !== undefined ? { englishName: profile.english_name } : {}),
        ...(profile.grade !== undefined ? { grade: profile.grade } : {}),
        ...(profile.identity !== undefined ? { identityLabel: profile.identity } : {}),
        ...(profile.layer !== undefined ? { layer: profile.layer } : {}),
        ...(profile.realm !== undefined ? { realm: profile.realm } : {}),
        ...(profile.authority !== undefined ? { narrativeAuthority: profile.authority } : {}),
        sourceRef: { tool: 'persona_load', part: 'identity' }
      },
      voice: {
        ...(persona.parts?.voice ?? {}),
        ...(profile.persona?.description !== undefined ? { formalDescription: profile.persona.description } : {}),
        ...(Array.isArray(profile.persona?.speech_examples) ? { representativeDialogue: profile.persona.speech_examples } : {}),
        ...(profile.persona?.fairness !== undefined ? { fairness: profile.persona.fairness } : {}),
        sourceRef: { tool: 'persona_load', part: 'protocol' }
      },
      boundaries: persona.parts?.boundaries ?? {},
      relationship: {
        ...(persona.parts?.relationship ?? {}),
        ...(profile.affinity_display !== undefined ? { affinityDisplay: profile.affinity_display } : {}),
        bondAuthority: 'collection:persona/bonds',
        bondCount: bonds.length,
        bondFingerprint,
        confirmedBonds: bonds.map(({ bondId, sourceRef }) => ({ bondId, sourceRef })),
        bondRefs: bonds.map(bond => ({ bondId: bond.bondId, tool: 'persona_load', part: 'bonds', key: bond.bondId })),
        commemorativeFlags,
        sourceRef: { tool: 'persona_load', part: 'bond' }
      },
      preferences: persona.parts?.preferences ?? {},
      summary: {
        ...(persona.parts?.summary ?? {}),
        ...(profile.appearance !== undefined ? { appearance: profile.appearance } : {}),
        ...(profile.group_role !== undefined ? { narrativeIdentity: profile.group_role } : {}),
        personalItemSummary: {
          mode: 'collection',
          collection: 'ledger',
          authority: 'collection:persona/ledger',
          count: inventoryRecords.length,
          fingerprint: inventoryFingerprint,
          sourceRef: { tool: 'persona_load', part: 'inventory' }
        },
        artifactRefs: artifacts.map(artifact => ({ artifactId: artifact.artifactId, sha256: artifact.sha256, sourceRef: artifact.sourceRef }))
      }
    },
    memory: persona.memory ?? {},
    pending: Array.isArray(persona.pending) ? persona.pending : [],
    provenance: {
      ...(persona.provenance ?? {}),
      previousStatus: persona.status ?? null,
      previousVersion: persona.version ?? PERSONA_MIGRATION_STATUS.LEGACY_VERSION,
      declaredSourceHash: binding?.hash ?? null,
      sourceFingerprint,
      sourceCampaignId: String(input.campaignId),
      sourceRevision: binding?.revision ?? binding?.version ?? 0,
      sourceRef: binding?.source ?? null,
      migrationSource: profile.migrationSource ?? null,
      campaignRewardFlags,
      hashGap: {
        declaredPreviousHash: persona.hash ?? null,
        recomputedPreviousHash: contentHash(persona),
        algorithm: 'sha256(stableStringify(document without hash))',
        sourceRevision: currentRevision,
        status: 'known-historical-evidence-gap',
        scope: 'global V1 declared hash cannot be reproduced from current content; no historical evidence was modified'
      },
      migration: {
        status: 'applied',
        schemaVersion: Number(input.targetSchemaVersion ?? PERSONA_MIGRATION_STATUS.SCHEMA_VERSION),
        sourceFingerprint,
        declaredSourceHash: binding?.hash ?? null
      }
    }
  };
  target.hash = contentHash(target);
  return target;
}

async function buildPlan(db, owner, input) {
  const campaignId = String(input.campaignId);
  const persona = await readDoc(db, owner, 'persona');
  const binding = await readDoc(db, owner, `persona:${campaignId}`);
  const head = await q(db, 'SELECT version FROM noa_v3_head WHERE owner_id=?', owner).first();
  if (!persona) return { error: fail('persona_not_found', '全局 Persona 不存在') };
  if (!binding) return { error: fail('persona_binding_not_found', 'Campaign Binding 不存在', { campaignId }) };
  if (!head) return { error: fail('v3_not_initialized', 'V3 内核未初始化') };
  if (String(persona.id ?? 'noa') !== 'noa') return { error: fail('scope_mismatch', '稳定 Persona ID 必须为 noa', { actual: persona.id ?? null }) };
  const sourceVersion = Number(binding.version ?? binding.revision ?? 0);
  const expectedSourceVersion = Number(input.expectedSourceVersion);
  if (sourceVersion !== expectedSourceVersion) return { error: fail('source_version_mismatch', '源版本不匹配', { actual: sourceVersion, expected: expectedSourceVersion }) };
  if (String(binding.hash ?? '') !== String(input.expectedSourceHash ?? '')) {
    return { error: fail('source_hash_mismatch', '源声明哈希不匹配', { actual: binding.hash ?? null, expected: input.expectedSourceHash ?? null }) };
  }
  const currentRevision = Number(persona.revision ?? persona.version ?? 1);
  if (Number(input.expectedGlobalRevision) !== currentRevision) {
    return { error: fail('revision_conflict', '全局 Persona revision 不匹配', { actual: currentRevision, expected: Number(input.expectedGlobalRevision) }) };
  }
  const sourceFingerprint = personaSourceFingerprint(binding, campaignId);
  if (String(input.expectedSourceFingerprint ?? '') !== sourceFingerprint) {
    return { error: fail('source_fingerprint_mismatch', '当前源内容指纹不匹配', { actual: sourceFingerprint }) };
  }
  const plannedAt = input.plan?.plannedAt ?? input.at ?? new Date().toISOString();
  const indexed = buildIndexedRecords(binding, plannedAt);
  if (indexed.error) return { error: indexed.error };
  const resolved = await verifyTargetKeys(db, owner, indexed.records);
  if (resolved.error) return { error: resolved.error };
  const target = buildTargetPersona(persona, binding, indexed, sourceFingerprint, input);
  if (byteLengthOf(target) > PERSONA_DOCUMENT_LIMITS.profile) {
    return { error: fail('persona_document_too_large', '迁移后全局 Persona 超过有界上限', { bytes: byteLengthOf(target), limit: PERSONA_DOCUMENT_LIMITS.profile }) };
  }
  const migrationId = `personamig-${hashText(stableStringify({ owner, campaignId, sourceFingerprint, plannedAt, idempotencyKey: input.idempotencyKey })).slice(0, 12)}`;
  const currentRows = await collectionRowsByKind(db, owner);
  const collectionFingerprint = projectedCollectionFingerprint(currentRows, indexed.records, resolved.reused);
  const planFingerprint = hashText(stableStringify({
    migrationId, plannedAt, campaignId, sourceFingerprint,
    declaredSourceHash: binding.hash ?? null, currentRevision,
    targetHash: target.hash, targetRevision: target.revision,
    targetSchemaVersion: target.schemaVersion, targetVersion: target.version,
    insertedKeys: resolved.inserted.map(keyRef), reusedKeys: resolved.reused.map(keyRef),
    collectionFingerprint
  }));
  return {
    persona, binding, head, currentRevision, sourceFingerprint, target,
    records: indexed.records, resolved, migrationId, plannedAt,
    collectionFingerprint, planFingerprint
  };
}

async function findReceipt(db, owner, key) {
  const row = await q(db, 'SELECT body,fingerprint FROM noa_v3_tx WHERE owner_id=? AND idempotency_key=?', owner, key).first();
  return row ? { ...row, bodyObject: decode(row.body) } : null;
}

async function verifyTargetKeys(db, owner, records) {
  const inserted = [];
  const reused = [];
  for (const record of records) {
    const existing = await readItem(db, owner, FINAL_CAMPAIGN, PERSONA_WORLDLINE, record.kind, record.key);
    const entry = keyRef(record);
    if (!existing) {
      inserted.push(entry);
      continue;
    }
    if (existing.digest !== record.digest || !sameItemBody(existing.body, record.value)) {
      return { error: fail('migration_target_conflict', '目标键已被其他数据占用', { kind: record.kind, key: record.key }) };
    }
    reused.push(entry);
  }
  return { inserted, reused };
}

const sameKeySets = (left = [], right = []) => {
  if (left.length !== right.length) return false;
  const a = left.map(keyRef).sort((x, y) => `${x.kind}:${x.key}`.localeCompare(`${y.kind}:${y.key}`));
  const b = right.map(keyRef).sort((x, y) => `${x.kind}:${x.key}`.localeCompare(`${y.kind}:${y.key}`));
  return a.every((entry, index) => entry.kind === b[index].kind && entry.key === b[index].key && entry.digest === b[index].digest);
};

/** Dry run: no writes, no staging, no receipts. */
export async function personaMigrationDryRun(db, owner, input = {}, policy = {}) {
  const denied = requirePolicy(policy) ?? requireOwner(input);
  if (denied) return denied;
  const plan = await buildPlan(db, owner, input);
  if (plan.error) return plan.error;
  return ok({
    domain: 'persona_migration', op: 'dry-run', applied: false,
    campaignId: String(input.campaignId), migrationId: plan.migrationId,
    plan: planToken(plan),
    source: {
      version: Number(plan.binding.version ?? plan.binding.revision ?? 0),
      declaredHash: plan.binding.hash ?? null,
      revision: plan.binding.revision ?? plan.binding.version ?? 0,
      fingerprint: plan.sourceFingerprint
    },
    target: {
      personaId: 'noa', previousRevision: plan.currentRevision, revision: plan.target.revision,
      schemaVersion: plan.target.schemaVersion, version: plan.target.version,
      status: plan.target.status, hash: plan.target.hash, bytes: byteLengthOf(plan.target)
    },
    records: plan.records.map(record => ({ kind: record.kind, key: record.key, digest: record.digest, bytes: byteLengthOf(record.value) })),
    insertedKeys: plan.resolved.inserted,
    reusedKeys: plan.resolved.reused,
    collectionFingerprint: plan.collectionFingerprint
  });
}

async function stagePlan(db, owner, plan) {
  const statements = [
    putDocStatement(db, owner, `${STAGING_FAMILY_PREFIX}${plan.migrationId}`, {
      migrationId: plan.migrationId, persona: plan.target, records: plan.records,
      sourceFingerprint: plan.sourceFingerprint, planFingerprint: plan.planFingerprint,
      plannedAt: plan.plannedAt, preparedAt: new Date().toISOString()
    }, plan.head.version)
  ];
  for (const record of plan.records) {
    statements.push(putItemStatement(db, owner, stagingCampaign(plan.migrationId), PERSONA_WORLDLINE, record.kind, record.key, record.value));
  }
  await db.batch(statements);
  return statements.length;
}

async function verifyStaged(db, owner, plan) {
  const staged = await readDoc(db, owner, `${STAGING_FAMILY_PREFIX}${plan.migrationId}`);
  if (!staged || staged.sourceFingerprint !== plan.sourceFingerprint || staged.planFingerprint !== plan.planFingerprint
    || staged.plannedAt !== plan.plannedAt || staged.persona?.hash !== plan.target.hash) {
    return { error: fail('staging_verification_failed', 'staging Persona 校验失败') };
  }
  for (const record of plan.records) {
    const row = await readItem(db, owner, stagingCampaign(plan.migrationId), PERSONA_WORLDLINE, record.kind, record.key);
    if (!row || row.digest !== record.digest) return { error: fail('staging_verification_failed', 'staging Collection 校验失败', { kind: record.kind, key: record.key }) };
  }
  return { ok: true };
}

async function cleanupStaging(db, owner, plan) {
  try {
    const statements = [q(db, 'DELETE FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?', owner, `${STAGING_FAMILY_PREFIX}${plan.migrationId}`, '')];
    for (const record of plan.records) {
      statements.push(q(db, 'DELETE FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?',
        owner, stagingCampaign(plan.migrationId), PERSONA_WORLDLINE, record.kind, record.key));
    }
    await db.batch(statements);
    return 'clean';
  } catch {
    return 'pending';
  }
}

async function publish(db, owner, input, plan, fingerprint, sourceKey) {
  const currentPersona = await readDoc(db, owner, 'persona');
  const currentBinding = await readDoc(db, owner, `persona:${String(input.campaignId)}`);
  const currentHead = await q(db, 'SELECT version FROM noa_v3_head WHERE owner_id=?', owner).first();
  if (!currentPersona || !currentBinding || !currentHead) return { error: fail('migration_conflict', '发布前源记录缺失') };
  if (Number(currentHead.version) !== Number(plan.head.version)) {
    return { error: fail('concurrent_write', '迁移发布前 head 已变化') };
  }
  if (contentHash(currentPersona) !== contentHash(plan.persona) || Number(currentPersona.revision ?? currentPersona.version ?? 1) !== plan.currentRevision) {
    return { error: fail('migration_conflict', '发布前全局 Persona 已变化') };
  }
  const currentFingerprint = personaSourceFingerprint(currentBinding, String(input.campaignId));
  if (currentFingerprint !== plan.sourceFingerprint) return { error: fail('migration_conflict', '发布前源 Binding 已变化') };
  const resolved = await verifyTargetKeys(db, owner, plan.records);
  if (resolved.error) return { error: resolved.error };
  if (!sameKeySets(resolved.inserted, plan.resolved.inserted) || !sameKeySets(resolved.reused, plan.resolved.reused)) {
    return { error: fail('plan_drift', '计划与当前 Collection 分类不一致，需重新 dry-run 并确认') };
  }

  const version = Number(plan.head.version) + 1;
  const at = input.at ?? new Date().toISOString();
  const insertedByKey = new Map(plan.records.map(record => [`${record.kind}:${record.key}`, record]));
  const insertedKeys = resolved.inserted.map(entry => ({ ...entry, body: insertedByKey.get(`${entry.kind}:${entry.key}`).value }));
  const statusDoc = {
    migrationId: plan.migrationId, status: 'applied', appliedRevision: plan.target.revision,
    newHash: plan.target.hash, sourceFingerprint: plan.sourceFingerprint,
    planFingerprint: plan.planFingerprint, plannedAt: plan.plannedAt,
    collectionFingerprint: plan.collectionFingerprint,
    insertedKeys: insertedKeys.map(keyRef), reusedKeys: resolved.reused.map(keyRef), at
  };
  statusDoc.hash = contentHash(statusDoc);
  const receipt = {
    migrationId: plan.migrationId, status: 'applied', op: 'persona_migration.apply', at,
    actor: input.actor ?? 'maintenance', campaignId: String(input.campaignId),
    sourceFingerprint: plan.sourceFingerprint, declaredSourceHash: plan.binding.hash ?? null,
    previousRevision: plan.currentRevision, appliedRevision: plan.target.revision,
    schemaVersion: plan.target.schemaVersion, version: plan.target.version,
    newHash: plan.target.hash, previousDoc: plan.persona,
    previousDocHash: contentHash(plan.persona), statusHash: statusDoc.hash,
    collectionFingerprint: plan.collectionFingerprint, planFingerprint: plan.planFingerprint,
    insertedKeys, reusedKeys: resolved.reused
  };
  const statements = [
    q(db, 'INSERT INTO noa_v3_cas_guard SELECT EXISTS(SELECT 1 FROM noa_v3_head WHERE owner_id=? AND version=?)', owner, plan.head.version),
    q(db, 'UPDATE noa_v3_head SET version=? WHERE owner_id=? AND version=?', version, owner, plan.head.version),
    q(db, 'DELETE FROM noa_v3_cas_guard'),
    putDocStatement(db, owner, 'persona', plan.target, version),
    putDocStatement(db, owner, STATUS_FAMILY, statusDoc, version),
    q(db, 'INSERT INTO noa_v3_tx VALUES (?,?,?,?,?,?,?,?)', owner, `personamig-${plan.migrationId}`, `persona:migration:${sourceKey}:${input.idempotencyKey}`, `personamig-${plan.migrationId}`, PERSONA_WORLDLINE, 0, fingerprint, encode({ receipt, fingerprint }))
  ];
  for (const entry of insertedKeys) {
    const record = insertedByKey.get(`${entry.kind}:${entry.key}`);
    statements.push(putItemStatement(db, owner, FINAL_CAMPAIGN, PERSONA_WORLDLINE, record.kind, record.key, record.value));
  }
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error?.message ?? '').includes('CHECK constraint failed: success=1')) return { error: fail('concurrent_write', '迁移发布 CAS 冲突') };
    throw error;
  }
  return { receipt, status: 'applied' };
}

/** Apply: stage, verify, CAS publish, receipt, then best-effort staging cleanup. */
export async function personaMigrateV3(db, owner, input = {}, policy = {}) {
  const denied = requirePolicy(policy) ?? requireOwner(input);
  if (denied) return denied;
  const op = String(input.op ?? 'apply');
  if (!PERSONA_MIGRATION_STATUS.OPS.includes(op)) return fail('invalid_arguments', '不支持的 Persona 迁移操作', { op });

  if (op === 'status') {
    const status = await readDoc(db, owner, STATUS_FAMILY);
    return status ? ok({ domain: 'persona_migration', op: 'status', status }) : fail('persona_migration_not_found', 'Persona 迁移状态不存在');
  }
  if (!input.idempotencyKey) return fail('invalid_arguments', 'Persona 迁移必须提供 idempotencyKey');
  const sourceKey = String(input.expectedSourceHash ?? input.expectedSourceFingerprint ?? '');
  if (!sourceKey) return fail('invalid_arguments', 'Persona 迁移必须提供显式源校验值');
  if (op === 'dry-run' || op === 'apply') {
    const missing = ['expectedSourceVersion', 'expectedSourceHash', 'expectedSourceFingerprint', 'expectedGlobalRevision']
      .filter(field => input[field] === undefined || input[field] === null || input[field] === '');
    if (missing.length) return fail('invalid_arguments', '迁移必须显式绑定源版本、声明哈希、实际源指纹和全局 revision', { missing });
  }
  if (op === 'dry-run') return personaMigrationDryRun(db, owner, input, policy);

  const key = `persona:migration:${sourceKey}:${input.idempotencyKey}`;
  const fingerprint = requestFingerprint(input);
  if (op === 'apply') {
    const prior = await findReceipt(db, owner, key);
    if (prior) {
      if ((prior.fingerprint ?? prior.bodyObject?.fingerprint) !== fingerprint) return fail('idempotency_conflict', '幂等键已绑定不同迁移内容');
      const receipt = prior.bodyObject.receipt;
      const current = await readDoc(db, owner, 'persona');
      const status = await readDoc(db, owner, STATUS_FAMILY);
      const stillEffective = current && status
        && Number(current.revision) === Number(receipt.appliedRevision)
        && current.hash === receipt.newHash && contentHash(current) === receipt.newHash
        && status.status === 'applied' && status.migrationId === receipt.migrationId
        && contentHash(status) === receipt.statusHash;
      if (!stillEffective) return fail('migration_not_effective', '历史 applied 回执不代表当前生效状态，请使用新的幂等键');
      return ok({ ...receipt, duplicate: true });
    }
    if (!input.plan || typeof input.plan !== 'object') return fail('invalid_arguments', 'apply 必须携带已确认的 dry-run plan');

    const plan = await buildPlan(db, owner, input);
    if (plan.error) return plan.error;
    const token = planToken(plan);
    const supplied = input.plan;
    const binds = ['planId', 'plannedAt', 'sourceFingerprint', 'targetHash', 'targetSchemaVersion', 'targetVersion', 'planFingerprint'];
    const drift = binds.filter(field => String(supplied[field] ?? '') !== String(token[field] ?? ''));
    if (drift.length || !sameKeySets(supplied.insertedKeys, token.insertedKeys) || !sameKeySets(supplied.reusedKeys, token.reusedKeys)) {
      return fail('plan_drift', '已确认迁移计划与实际计划漂移，需重新 dry-run 并确认', { drift });
    }

    const stagedStatements = await stagePlan(db, owner, plan);
    const verified = await verifyStaged(db, owner, plan);
    if (verified.error) return verified.error;
    const published = await publish(db, owner, input, plan, fingerprint, sourceKey);
    if (published.error) return published.error;
    const cleanup = await cleanupStaging(db, owner, plan);
    return ok({ ...published.receipt, stagedStatements, cleanup });
  }

  // rollback: capture the CAS baseline before every business check.
  const receiptKey = `persona:migration:${sourceKey}:${input.idempotencyKey}`;
  const receiptRow = await findReceipt(db, owner, receiptKey);
  if (!receiptRow || receiptRow.bodyObject?.receipt?.status !== 'applied') return fail('persona_migration_not_found', '可回滚的迁移回执不存在');
  const receipt = receiptRow.bodyObject.receipt;
  const head = await q(db, 'SELECT version FROM noa_v3_head WHERE owner_id=?', owner).first();
  if (!head) return fail('v3_not_initialized', 'V3 内核未初始化');
  const casBaseVersion = Number(head.version);

  const current = await readDoc(db, owner, 'persona');
  const status = await readDoc(db, owner, STATUS_FAMILY);
  const currentRows = await collectionRowsByKind(db, owner);
  const actualCollectionFingerprint = fingerprintCollectionRows(currentRows);
  const documentFingerprintOk = current && contentHash(current) === receipt.newHash
    && current.hash === receipt.newHash && Number(current.revision) === Number(receipt.appliedRevision)
    && contentHash(receipt.previousDoc) === receipt.previousDocHash;
  const statusFingerprintOk = status && status.status === 'applied'
    && status.migrationId === receipt.migrationId && contentHash(status) === receipt.statusHash;
  if (!documentFingerprintOk || !statusFingerprintOk || actualCollectionFingerprint !== receipt.collectionFingerprint) {
    return fail('rollback_conflict', '迁移后文档、状态或 Collection 指纹与回执不一致', {
      actualRevision: current?.revision ?? null, expectedRevision: receipt.appliedRevision,
      actualHash: current?.hash ?? null, expectedHash: receipt.newHash,
      actualCollectionFingerprint, expectedCollectionFingerprint: receipt.collectionFingerprint ?? null
    });
  }
  for (const entry of receipt.insertedKeys) {
    const row = await readItem(db, owner, FINAL_CAMPAIGN, PERSONA_WORLDLINE, entry.kind, entry.key);
    if (!row || row.digest !== entry.digest || !sameItemBody(row.body, entry.body)) {
      return fail('rollback_conflict', '新增 Collection 记录与回执不一致', { kind: entry.kind, key: entry.key });
    }
  }
  for (const entry of receipt.reusedKeys ?? []) {
    const row = await readItem(db, owner, FINAL_CAMPAIGN, PERSONA_WORLDLINE, entry.kind, entry.key);
    if (!row || row.digest !== entry.digest) {
      return fail('rollback_conflict', '复用 Collection 记录与回执不一致', { kind: entry.kind, key: entry.key });
    }
  }

  const version = casBaseVersion + 1;
  const at = input.at ?? new Date().toISOString();
  const rollbackKey = `${receiptKey}:rollback`;
  const rollbackFingerprint = hashText(stableStringify({ receiptKey, targetHash: receipt.newHash, appliedRevision: receipt.appliedRevision, casBaseVersion }));
  const rolledStatus = { ...status, status: 'rolled_back', rolledBackAt: at };
  delete rolledStatus.hash;
  rolledStatus.hash = contentHash(rolledStatus);
  const statements = [
    q(db, 'INSERT INTO noa_v3_cas_guard SELECT EXISTS(SELECT 1 FROM noa_v3_head WHERE owner_id=? AND version=?)', owner, casBaseVersion),
    q(db, 'UPDATE noa_v3_head SET version=? WHERE owner_id=? AND version=?', version, owner, casBaseVersion),
    q(db, 'DELETE FROM noa_v3_cas_guard'),
    putDocStatement(db, owner, 'persona', receipt.previousDoc, version),
    putDocStatement(db, owner, STATUS_FAMILY, rolledStatus, version),
    q(db, 'INSERT INTO noa_v3_tx VALUES (?,?,?,?,?,?,?,?)', owner, `personamig-${receipt.migrationId}-rollback`, rollbackKey, `personamig-${receipt.migrationId}-rollback`, PERSONA_WORLDLINE, 0, rollbackFingerprint, encode({ rollback: { migrationId: receipt.migrationId, at, restoredRevision: receipt.previousDoc.revision ?? receipt.previousDoc.version, deletedKeys: receipt.insertedKeys, retainedReusedKeys: receipt.reusedKeys ?? [] }, fingerprint: rollbackFingerprint }))
  ];
  for (const entry of receipt.insertedKeys) {
    statements.push(q(db, 'DELETE FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key=?',
      owner, FINAL_CAMPAIGN, PERSONA_WORLDLINE, entry.kind, entry.key));
  }
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error?.message ?? '').includes('CHECK constraint failed: success=1')) return fail('concurrent_write', '回滚 CAS 冲突');
    throw error;
  }
  return ok({
    domain: 'persona_migration', op: 'rollback', status: 'rolled_back', migrationId: receipt.migrationId,
    restoredRevision: receipt.previousDoc.revision ?? receipt.previousDoc.version,
    deletedKeys: receipt.insertedKeys.map(({ kind, key }) => ({ kind, key })),
    retainedReusedKeys: (receipt.reusedKeys ?? []).map(({ kind, key }) => ({ kind, key }))
  });
}
