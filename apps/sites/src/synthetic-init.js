import { initialVault } from './vault.js';
import { promoteVault } from './storage-v2.js';
import { promoteV3AndActivate, applyV3Schema, hasV3 } from './storage-v3.js';

/**
 * NOA-V5.1-REWORK-002 synthetic acceptance fixture for an empty independent D1.
 *
 * This is operational bootstrap for the personal-Cloudflare development
 * environment only. It never reads or copies any formal user campaign, persona
 * memory or asset: the vault is built from the repository's synthetic seed and
 * immediately narrowed to a single UAT campaign/persona with empty memory.
 */
export const SYNTHETIC_CAMPAIGN_ID = 'NOA-CF-V51-UAT-001';
export const SYNTHETIC_WORLDLINE_ID = 'wl-main';
const CAMPAIGN_RE = /^NOA-CF-V51-UAT-[A-Za-z0-9-]{1,16}$/;

function syntheticDocument(campaignId, worldlineId) {
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines['wl-main']);
  const revision = 1;
  base.state = {
    ...base.state, docId: `state-${campaignId}-main`, campaignId, worldId: campaignId, worldlineId,
    revision, updatedAt: '2026-12-23T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 20261223, cursor: 0 },
    clock: { turn: 1, date: '2026-12-23', period: 'day' },
    actors: { 'actor.a': { name: '验收角色甲' }, 'actor.b': { name: '验收角色乙' } },
    inventory: [], resources: {}, quests: [], flags: {},
    v5: {
      actors: {
        'actor.a': { id: 'actor.a', name: '甲', training: 0 },
        'actor.b': { id: 'actor.b', name: '乙', training: 0 }
      },
      factions: {}, spaces: {},
      noa: { rules: 'UAT 合成导演规则' },
      clocks: { main: { id: 'main', name: '主时钟', now: 0, unit: 'day' } },
      schedules: {}
    }
  };
  base.working = { ...base.working, campaignId, worldlineId, memoryRevision: 0 };
  base.entities = [];
  base.relations = [];
  base.episodes = [];
  base.manifest = {
    ...base.manifest, id: campaignId, title: 'NOA V5.1 合成验收世界', worldId: campaignId, worldlineId,
    status: 'active', updatedAt: '2026-12-23T00:00:00.000Z', timeIndex: [],
    v5: { enabled: true, migrationId: 'synthetic-v51-uat', enabledAtRevision: revision }
  };
  const persona = structuredClone(document.persona);
  persona.id = 'noa';
  persona.namespace = 'noa/uat-synthetic';
  persona.parts = {
    ...persona.parts,
    identity: { ...persona.parts.identity, name: '合成验收诺娅', status: 'synthetic', sources: ['NOA-V5.1-REWORK-002 UAT fixture'] },
    relationship: {
      ...persona.parts.relationship, namespace: 'noa/uat-synthetic', summary: '合成验收关系（UAT），不含正式人格经历。',
      confirmedFacts: [], pending: [], sources: ['NOA-V5.1-REWORK-002 UAT fixture']
    },
    preferences: {
      confirmed: [], pending: [], sources: ['NOA-V5.1-REWORK-002 UAT fixture'],
      noaHome: {
        personality: { name: '神女' }, skin: 'default', pendant: 'none',
        model: { id: 'uat-model', reasoning: 'low' }
      }
    }
  };
  persona.memory = { entities: [], relations: [], episodes: [], examples: [] };
  persona.additions = [];
  persona.pending = [];
  persona.source = 'NOA-V5.1-REWORK-002 synthetic UAT fixture';
  document.format = 'noa-sites-v1';
  document.active = { campaignId, worldlineId };
  document.persona = persona;
  document.campaigns = { [campaignId]: { manifest: base.manifest, lines: { [worldlineId]: base } } };
  document.checkpoints = {};
  document.operations = {};
  document.receipts = {};
  document.events = [];
  return { document, expected: { revision, day: '2026-12-23', turn: 1, memoryRevision: 0, rngCursor: 0, rngSeed: 20261223 } };
}

/** Create the synthetic UAT vault in an empty D1. Returns an explicit conflict if already initialized. */
export async function initSyntheticVault(db, owner, input = {}) {
  const campaignId = input.campaignId ?? SYNTHETIC_CAMPAIGN_ID;
  const worldlineId = input.worldlineId ?? SYNTHETIC_WORLDLINE_ID;
  if (typeof campaignId !== 'string' || !CAMPAIGN_RE.test(campaignId)) {
    return { ok: false, code: 'invalid_arguments', message: '仅允许初始化 NOA-CF-V51-UAT-* 合成验收世界' };
  }
  if (worldlineId !== SYNTHETIC_WORLDLINE_ID) {
    return { ok: false, code: 'invalid_arguments', message: '合成验收仅允许 wl-main 世界线' };
  }
  if (await hasV3(db, owner)) {
    return { ok: false, code: 'already_initialized', message: '该部署已完成初始化，拒绝重复写入合成数据' };
  }
  const existing = await db.prepare('SELECT version,document FROM noa_vault WHERE owner_id=?').bind(owner).first();
  if (existing) {
    // A read on an empty deployment may have auto-created the untouched V2
    // seed row (version 0, exact initialVault document). Only that disposable
    // baseline may be replaced; any other vault is refused.
    const untouched = existing.version === 0 && existing.document === JSON.stringify(initialVault());
    if (!untouched) return { ok: false, code: 'already_initialized', message: '该部署已存在档案，拒绝覆盖' };
  }
  await applyV3Schema(db);
  const { document, expected } = syntheticDocument(campaignId, worldlineId);
  // promoteVault returns storage stats (not an {ok} envelope) on success and
  // throws VaultError on baseline/roundtrip failures.
  const promoted = await promoteVault(db, owner, { dryRun: false }, null, document);
  if (!promoted || promoted.schemaVersion !== 2) return { ok: false, code: 'init_failed', message: '合成档案写入失败' };
  const activated = await promoteV3AndActivate(db, owner, document, { frozen: false });
  if (!activated?.ok) return { ok: false, code: activated?.code ?? 'init_failed', message: activated?.message ?? 'V3 激活失败' };
  const row = await db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
    .bind(owner, campaignId, worldlineId).first();
  return {
    ok: true,
    data: {
      campaignId, worldlineId,
      initial: {
        revision: row?.revision ?? null,
        memoryRevision: row?.memory_revision ?? null,
        rngCursor: row?.rng_cursor ?? null,
        rngSeed: expected.rngSeed,
        day: expected.day, turn: expected.turn,
        stateHash: row?.state_hash ?? null
      },
      personaId: 'noa', v5Enabled: true, syntheticOnly: true
    }
  };
}
