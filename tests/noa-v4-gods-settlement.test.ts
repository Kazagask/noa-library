import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { deterministicRoll, mulberry32, sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import { GODS_CONTRACT_HASH, GODS_SUPPLEMENT_HASH } from '../apps/sites/src/gods-engine.js';
import { stateFromComponents } from '../apps/sites/src/state-core.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v4-owner';
const GODS = 'GODS';
const WL = 'wl-main';
const ACTION = 'gods.match.resolve';
const SURFACE = 'gods.match';
const MATCH = 'SW-R2-2-G1';
const SEED = 1248149359;

const ASSET = {
  schema: 'noa-v4-ui-asset/v1', assetId: 'gods.match.panel', version: 1, surface: SURFACE,
  format: 'html-fragment',
  html: '<section data-noa-surface="gods.match"><span data-noa-bind="scoreByTeam.JDG">0</span><span data-noa-bind="match.tactical.target">0</span></section>',
  bindings: [
    { id: 'jdg', path: 'scoreByTeam.JDG', label: 'JDG 比分' },
    { id: 'target', path: 'match.tactical.target', label: '战术阈值' }
  ]
};

const TEAMS = {
  JDG: {
    difficulty: 2, synergy: 96,
    players: {
      TOP: { name: '369', attrs: [91, 91, 94, 93, 93] },
      JGL: { name: 'Kanavi', attrs: [96, 96, 97, 95, 95] },
      MID: { name: 'knight', attrs: [97, 98, 95, 91, 96] },
      ADC: { name: 'Ruler', attrs: [98, 96, 98, 95, 95] },
      SUP: { name: 'MISSING', attrs: [90, 90, 94, 94, 92] }
    }
  },
  GAM: {
    difficulty: 6, synergy: 78,
    players: {
      TOP: { name: 'Kiaya', attrs: [89, 90, 91, 85, 89] },
      JGL: { name: 'Levi', attrs: [94, 93, 95, 93, 95] },
      MID: { name: 'Kati', attrs: [85, 86, 89, 86, 89] },
      ADC: { name: 'Slayder', attrs: [88, 89, 90, 84, 89] },
      SUP: { name: 'Palette', attrs: [86, 87, 89, 87, 90] }
    }
  }
};

function makeCatalog(teamOverrides = {}) {
  return {
    teams: {
      JDG: { ...TEAMS.JDG, ...(teamOverrides.JDG ?? {}) },
      GAM: { ...TEAMS.GAM, ...(teamOverrides.GAM ?? {}) }
    },
    tactics: {
      TEAMFIGHT: { weights: [0.20, 0.10, 0.45, 0.20, 0.05], fitTag: 'DPS', roles: ['ADC', 'MID'] },
      LATE_CARRY: { weights: [0.20, 0.10, 0.45, 0.15, 0.10], fitTag: 'DPS', roles: ['ADC', 'MID'] },
      EARLY_TEMPO: { weights: [0.20, 0.40, 0.10, 0.20, 0.10], fitTag: 'EARLY', roles: ['JGL', 'MID'] }
    },
    tags: {
      FRONT: ['Poppy', 'Rell', 'Sejuani'], ENGAGE: ['Nocturne', 'Sejuani', 'Rell'],
      DPS: ['Orianna', 'Zeri', "Kai'Sa", 'Syndra'], POKE: [],
      AD: ['Zeri', "Kai'Sa"], AP: ['Orianna', 'Syndra', 'Rumble'], EARLY: ['Nocturne']
    },
    meta: {
      TOP: { S: ['Rumble'], A: ['Poppy'] }, JGL: { A: ['Nocturne', 'Sejuani'] },
      MID: { S: ['Orianna'], A: ['Syndra'] }, ADC: { S: ["Kai'Sa"], A: ['Zeri'] },
      SUP: { S: ['Rell'], A: ['Lulu'] }
    },
    signatures: { JDG: { TOP: ['Renekton', 'Ornn'], ADC: ['Xayah', 'Zeri', 'Varus'], SUP: ['Rakan', 'Lulu', 'RenataGlasc'] },
      GAM: { MID: ['Ahri', 'Syndra', 'Orianna'], ADC: ['Draven', "Kai'Sa", 'Xayah'], SUP: ['Rakan', 'Nautilus', 'Rell'] } },
    counters: { TEAMFIGHT: 'EARLY_TEMPO', EARLY_TEMPO: 'LATE_CARRY' },
    hexes: {
      G02: { check: 'T', bonus: 3, trigger: 'EARLY_TEMPO', family: 'S' },
      G03: { check: 'C', bonus: 3, trigger: 'LANE', family: 'C' },
      G12: { check: 'T', bonus: 8, trigger: 'TEAM_COORDINATION', family: 'P' },
      G16: { check: 'C', bonus: 0, trigger: 'PERFECT_RESOLVE', family: 'M' }
    },
    nightmares: {
      N01: { check: 'T', penalty: 8, trigger: { type: 'opponentRegion', value: 'VCS' }, redeem: 'R-N01/JDG.knight' },
      N13: { check: 'C', penalty: 5, trigger: { type: 'stage', value: 'swiss' } }
    },
    bonds: {
      B05: { members: ['Ruler', 'MISSING'], check: 'C', bonus: 3, tags: ['LATE_CARRY', 'PEEL'] }
    },
    rivals: {
      R19: { endpoints: ['knight', 'Levi'], check: 'T', bonus: 4, tags: ['INVADE', 'EARLY_TEMPO'] }
    }
  };
}

function makeGame(overrides = {}) {
  const game = {
    gameId: MATCH, fixtureId: 'SW-R2-2', runId: 'GODS-NG-002', locked: true,
    ruleVersion: '0.8', contractHash: GODS_CONTRACT_HASH, supplementHash: GODS_SUPPLEMENT_HASH,
    blue: 'JDG', red: 'GAM', focalTeam: 'JDG', side: 'BLUE', bestOf: 5, stage: 'swiss',
    regionByTeam: { JDG: 'LCK', GAM: 'VCS' },
    roles: { 'JDG.Ruler': { team: 'JDG', role: 'ADC', name: 'Ruler' }, 'GAM.Levi': { team: 'GAM', role: 'JGL', name: 'Levi' } },
    picks: {
      JDG: { TOP: 'Poppy', JGL: 'Nocturne', MID: 'Orianna', ADC: 'Zeri', SUP: 'Lulu' },
      GAM: { TOP: 'Rumble', JGL: 'Sejuani', MID: 'Syndra', ADC: "Kai'Sa", SUP: 'Rell' }
    },
    bans: {
      JDG: ['LeeSin', 'JarvanIV', 'Karthus', 'Maokai', 'Ahri'],
      GAM: ["K'Sante", 'Renekton', 'Xayah', 'Rakan', 'Ornn']
    },
    tactic: { JDG: 'TEAMFIGHT', GAM: 'LATE_CARRY' },
    resources: {
      JDG: { TOP: 10, JGL: 20, MID: 30, ADC: 30, SUP: 10 },
      GAM: { TOP: 10, JGL: 20, MID: 30, ADC: 30, SUP: 10 }
    },
    prep: { JDG: { training: 0, research: {}, scouting: 0 }, GAM: { training: 0, research: {}, scouting: 0 } },
    dynamic: {
      JDG: { confidence: [80, 80, 80, 80, 80], fatigue: [0, 0, 0, 0, 0] },
      GAM: { confidence: [80, 80, 80, 80, 80], fatigue: [0, 0, 0, 0, 0] }
    },
    preflags: ['META_BP', 'TEAMFIGHT', 'LATE_CARRY', 'ENGAGE', 'DPS', 'LANE'],
    equipment: [], nightmareState: [], relationships: {},
    series: { JDG: 0, GAM: 0 }, history: [], pendingDecision: null,
    ...overrides
  };
  game.digest = sha256({ ...game, digest: undefined });
  return game;
}

function makeConfig(catalog, version = 1) {
  return {
    schema: 'noa-v4-action-config/v1', actionId: ACTION, version, campaignId: GODS,
    rule: { kind: 'gods.match.resolve/v1', gods: {
      mode: 'gods_v08', ruleVersion: '0.8', contractHash: GODS_CONTRACT_HASH,
      supplementHash: GODS_SUPPLEMENT_HASH, catalogHash: sha256(catalog), catalog
    } },
    ui: { surface: SURFACE, assetId: ASSET.assetId, assetVersion: 1, assetDigest: sha256({ ...ASSET, digest: undefined }) }
  };
}

async function setup({ cursor = 176, game = makeGame(), catalog = makeCatalog(), revision = 311 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-gods-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = document.campaigns.demo.lines['wl-main'];
  const snapshot = structuredClone(base);
  snapshot.state = {
    ...snapshot.state,
    docId: `state-${GODS}-main`, worldlineId: WL, campaignId: GODS, revision,
    worldId: 'gods', updatedAt: '2026-12-10T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: SEED, cursor },
    actors: {
      [OWNER]: { name: 'NOA 测试标识', skills: {} },
      'JDG.Ruler': { name: 'Ruler', team: 'JDG', role: 'ADC', skills: {} },
      'GAM.Levi': { name: 'Levi', team: 'GAM', role: 'JGL', skills: {} }
    },
    extension: { v4: { gods: { games: { [MATCH]: game } } } }
  };
  snapshot.working = { ...snapshot.working, campaignId: GODS, worldlineId: WL, memoryRevision: 212 };
  snapshot.manifest = { ...snapshot.manifest, id: GODS, title: 'GODS', worldId: 'gods' };
  document.campaigns[GODS] = { manifest: snapshot.manifest, lines: { [WL]: snapshot } };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_REPAIR_SECRET: 'v4-secret' };
  let id = 0;
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}, activeEnv = env) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(request, activeEnv, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const publish = async () => {
    const a = await callAs(OWNER, 'action_manage', { op: 'publishAsset', campaignId: GODS, asset: ASSET });
    assert.equal(a.ok, true, JSON.stringify(a));
    const aa = await callAs(OWNER, 'action_manage', { op: 'activateAsset', campaignId: GODS, assetId: ASSET.assetId, version: 1, surface: SURFACE });
    assert.equal(aa.ok, true, JSON.stringify(aa));
    const config = makeConfig(catalog);
    const p = await callAs(OWNER, 'action_manage', { op: 'publishConfig', campaignId: GODS, config });
    assert.equal(p.ok, true, JSON.stringify(p));
    const ac = await callAs(OWNER, 'action_manage', { op: 'activateConfig', campaignId: GODS, actionId: ACTION, version: 1 });
    assert.equal(ac.ok, true, JSON.stringify(ac));
  };
  const revisionRow = () => db.prepare(
    'SELECT revision,rng_cursor FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
  ).bind(OWNER, GODS, WL).first() as Promise<any>;
  const state = () => stateFromComponents(db, OWNER, { campaignId: GODS, worldlineId: WL });
  const count = async (sql: string, ...params: any[]) => (await db.prepare(sql).bind(...params).first()).n;
  return {
    dir, db, env, callAs, publish, revisionRow, state, count,
    call: (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args),
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const executeArgs = (revision: number, key: string, actorId = 'JDG.Ruler') => ({
  campaignId: GODS, worldlineId: WL, actionId: ACTION, expectedRevision: revision,
  idempotencyKey: key, actorId, params: { matchId: MATCH }
});

function at(cursor: number) { const rng = mulberry32(SEED); for (let i = 0; i < cursor; i++) rng(); return Math.floor(rng() * 100) + 1; }

test('A-01 historical replay keeps 16/60 and the native V3 adapter, without business constants', async t => {
  const s = await setup(); t.after(s.close);
  const tactical = deterministicRoll({ skill: 50.4000000001, difficulty: 50, seed: SEED, cursor: 176 });
  const competitive = deterministicRoll({ skill: 53.0000000001, difficulty: 50, seed: SEED, cursor: 177 });
  assert.equal(tactical.value, 16); assert.equal(Math.floor(tactical.threshold), 54);
  assert.equal(competitive.value, 60); assert.equal(Math.floor(competitive.threshold), 80);
  const json = JSON.stringify(makeConfig(makeCatalog()));
  assert.ok(!json.includes('"target":54') && !json.includes('"target":80'));
});

test('G-01 owner differs from the acting RPG role and both identities are recorded', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const before = await s.revisionRow();
  const result = await s.call('action_execute', executeArgs(before.revision, 'gods-g01', 'JDG.Ruler'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.receipt.actor, OWNER);
  assert.equal(result.data.receipt.actorId, 'JDG.Ruler');
  assert.equal(result.data.receipt.engine, 'gods_v08');
  assert.equal(result.data.receipt.actorTeam, 'JDG');
  const after = await s.revisionRow();
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.rng_cursor, before.rng_cursor + 2);
  const state: any = await s.state();
  assert.equal(state.actors['JDG.Ruler'].name, 'Ruler');
  assert.equal(state.actors[OWNER].skills && Object.keys(state.actors[OWNER].skills).length, 0);
});

test('G-02 tactical success then competitive success consumes exactly two natural rolls', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const before = await s.revisionRow();
  const result = await s.call('action_execute', executeArgs(before.revision, 'gods-g02'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.receipt.tactical.natural, 16);
  assert.equal(result.data.receipt.competitive.natural, 60);
  assert.equal(result.data.receipt.tactical.level, 'SUCCESS');
  assert.equal(result.data.receipt.competitive.outcome, 'WIN');
  assert.equal(result.data.receipt.tactical.effect, 7);
  assert.ok(result.data.receipt.tactical.target >= 16);
  assert.ok(result.data.receipt.competitive.target >= 60);
  const state: any = await s.state();
  const game = state.extension.v4.gods.games[MATCH];
  assert.equal(game.series.JDG, 1);
  assert.equal(game.history.length, 1);
  assert.equal(game.history[0].tactical.natural, 16);
  assert.equal(game.history[0].competitive.natural, 60);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', OWNER), 1);
});

test('G-03 tactical failure feeds the real competitive effect and can lose the game', async t => {
  const s = await setup({ cursor: 181 }); t.after(s.close); await s.publish();
  const result = await s.call('action_execute', executeArgs(311, 'gods-g03'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.receipt.tactical.natural, 90);
  assert.equal(result.data.receipt.tactical.level, 'FAILURE');
  assert.equal(result.data.receipt.tactical.effect, -7);
  assert.equal(result.data.receipt.competitive.natural, 95);
  assert.equal(result.data.receipt.competitive.outcome, 'LOSS');
  assert.ok(result.data.receipt.competitive.raw < 60, '战术失败必须压低竞技阈值');
  const state: any = await s.state();
  assert.equal(state.extension.v4.gods.games[MATCH].series.GAM, 1);
});

test('G-04 hextech, nightmare and relationship consume only on non-zero contribution', async t => {
  const game = makeGame({
    equipment: [
      { id: 'G12', owner: 'JDG/Ruler:personal', consumed: false },
      { id: 'G03', owner: 'JDG/Ruler:personal', consumed: false },
      { id: 'G02', owner: 'JDG/Ruler:personal', consumed: false }
    ],
    nightmareState: [{ id: 'N01', ownerTeam: 'JDG', consumed: false, suppressed: false }],
    relationships: { JDG: { B05: { level: 2, initialLevel: 2, consumed: false } } },
    preflags: ['META_BP', 'TEAMFIGHT', 'LATE_CARRY', 'ENGAGE', 'DPS', 'LANE', 'TEAM_COORDINATION', 'PEEL']
  });
  const s = await setup({ game }); t.after(s.close); await s.publish();
  const result = await s.call('action_execute', executeArgs(311, 'gods-g04'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.data.receipt.hexConsumed.includes('G12'));
  assert.ok(result.data.receipt.hexConsumed.includes('G03'));
  assert.ok(!result.data.receipt.hexConsumed.includes('G02'));
  assert.ok(result.data.receipt.nightmareConsumed.includes('N01'));
  assert.ok(result.data.receipt.relationshipConsumed.includes('B05'));
  assert.ok(result.data.receipt.tactical.target > 51, 'G12 应提高战术阈值');
});

test('G-04b G16 rewrites only a qualifying great failure; natural 100 is never exempted', async t => {
  const extremePlayers = (attrs: number[]) => Object.fromEntries(
    Object.entries(TEAMS.JDG.players).map(([role, player]) => [role, { ...player, attrs }])
  );
  const catalog = makeCatalog({
    JDG: { synergy: 100, players: extremePlayers([100, 100, 100, 100, 100]) },
    GAM: { synergy: 0, players: extremePlayers([0, 0, 0, 0, 0]) }
  });
  const game = makeGame({
    equipment: [{ id: 'G16', owner: 'JDG/Ruler:personal', consumed: false }],
    dynamic: {
      JDG: { confidence: [95, 95, 95, 95, 95], fatigue: [0, 0, 0, 0, 0] },
      GAM: { confidence: [60, 60, 60, 60, 60], fatigue: [8, 8, 8, 8, 8] }
    },
    preflags: ['META_BP', 'TEAMFIGHT', 'LATE_CARRY', 'ENGAGE', 'DPS', 'LANE', 'TEAM_COORDINATION', 'PEEL', 'PERFECT_RESOLVE']
  });
  const s = await setup({ cursor: 39, game, catalog }); t.after(s.close); await s.publish();
  const result = await s.call('action_execute', executeArgs(311, 'gods-g16'));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.receipt.tactical.natural, 13);
  assert.equal(result.data.receipt.competitive.natural, 97);
  assert.equal(typeof result.data.receipt.competitive.raw, 'number', JSON.stringify(result));
  assert.ok(result.data.receipt.competitive.raw >= 100, JSON.stringify(result.data.receipt.competitive));
  assert.deepEqual(result.data.receipt.competitive.override, {
    id: 'G16', reason: 'PERFECT_RESOLVE', from: 'GREAT_FAILURE', to: 'NORMAL_WIN', natural: 97
  });
  assert.equal(result.data.receipt.competitive.outcome, 'WIN');
  assert.ok(result.data.receipt.hexConsumed.includes('G16'));

  const never = await setup({ cursor: 309, game: makeGame({
    equipment: [{ id: 'G16', owner: 'JDG/Ruler:personal', consumed: false }],
    preflags: game.preflags
  }), catalog });
  t.after(never.close);
  await never.publish();
  const final = await never.call('action_execute', executeArgs(311, 'gods-g16-100'));
  assert.equal(final.ok, true, JSON.stringify(final));
  assert.equal(final.data.receipt.competitive.natural, 100);
  assert.equal(final.data.receipt.competitive.override, null);
  assert.equal(final.data.receipt.competitive.outcome, 'LOSS');
});

test('G-05 BO5 terminal closes the series and rejects further settlement', async t => {
  const game = makeGame({ series: { JDG: 2, GAM: 1 } });
  const s = await setup({ game }); t.after(s.close); await s.publish();
  const first = await s.call('action_execute', executeArgs(311, 'gods-g05-a'));
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.receipt.scoreByTeam.JDG, 3);
  assert.equal(first.data.receipt.seriesComplete, true);
  const after = await s.revisionRow();
  const second = await s.call('action_execute', executeArgs(after.revision, 'gods-g05-b'));
  assert.equal(second.ok, false);
  assert.equal(second.code, 'series_finished');
  const finalState: any = await s.state();
  assert.equal(finalState.extension.v4.gods.games[MATCH].history.length, 1);
  assert.equal(finalState.extension.v4.gods.games[MATCH].pendingDecision, null);
});

test('G-06 same-key replay and concurrent calls settle once', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const args = executeArgs(311, 'gods-g06');
  const [a, b] = await Promise.all([s.call('action_execute', args), s.call('action_execute', args)]);
  assert.equal(a.ok, true, JSON.stringify(a)); assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(a.data.receipt.id, b.data.receipt.id);
  assert.equal(a.data.duplicate === true || b.data.duplicate === true, true);
  const replay = await s.call('action_execute', args);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.receipt.id, a.data.receipt.id);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', OWNER), 1);
  assert.equal((await s.state() as any).extension.v4.gods.games[MATCH].history.length, 1);
});

test('G-07 injected commit failure leaves no partial GODS state, RNG or receipt', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const before = await s.revisionRow();
  const rngBefore = await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', OWNER);
  const eventBefore = await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=?', OWNER);
  const failedDb = {
    prepare: (sql: string) => s.db.prepare(sql),
    batch: async (statements: any[]) => {
      if (statements.some(stmt => String(stmt.sql).includes('INSERT INTO noa_v3_rng'))) throw new Error('injected batch failure');
      return s.db.batch(statements);
    }
  };
  const result = await s.callAs(OWNER, 'action_execute', executeArgs(before.revision, 'gods-g07'), { ...s.env, DB: failedDb });
  assert.equal(result.ok, false);
  const after = await s.revisionRow();
  assert.deepEqual(after, before);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', OWNER), rngBefore);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_event WHERE owner_id=?', OWNER), eventBefore);
  assert.equal((await s.state() as any).extension.v4.gods.games[MATCH].history.length, 0);
});

test('G-08 stale revision, wrong role and cross-worldline scope fail before any write', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const before = await s.revisionRow();
  const stale = await s.call('action_execute', executeArgs(before.revision + 3, 'gods-g08-stale'));
  assert.equal(stale.ok, false); assert.equal(stale.code, 'revision_conflict');
  const wrongRole = await s.call('action_execute', executeArgs(before.revision, 'gods-g08-role', 'GAM.Levi'));
  assert.equal(wrongRole.ok, false); assert.equal(wrongRole.code, 'scope_mismatch');
  const unknown = await s.call('action_execute', executeArgs(before.revision, 'gods-g08-unknown', 'NoSuchRole'));
  assert.equal(unknown.ok, false); assert.equal(unknown.code, 'actor_not_found');
  const cross = await s.call('action_execute', { ...executeArgs(before.revision, 'gods-g08-cross'), worldlineId: 'wl-other' });
  assert.equal(cross.ok, false);
  assert.deepEqual(await s.revisionRow(), before);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', OWNER), 0);
});

test('G-09 UI projection is bound to the committed receipt and historical snapshots stay immutable', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const settled = await s.call('action_execute', executeArgs(311, 'gods-g09'));
  assert.equal(settled.ok, true, JSON.stringify(settled));
  const first = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.receiptId, settled.data.receipt.id);
  assert.equal(first.data.viewData.receipt.engine, 'gods_v08');
  assert.equal(first.data.projection.match.tactical.natural, 16);
  assert.equal(first.data.projection.gods.scoreByTeam.JDG, 1);
  const after = await s.revisionRow();
  const second = await s.call('action_execute', executeArgs(after.revision, 'gods-g09-second'));
  assert.equal(second.ok, false);
  assert.equal(second.code, 'decision_pending', '未消费选边决策前禁止自动结算下一局');
  const historical = await s.call('ui_view', { campaignId: GODS, worldlineId: WL, surface: SURFACE, receiptId: settled.data.receipt.id });
  assert.equal(historical.data.receiptId, settled.data.receipt.id);
  assert.equal(historical.data.projection.gods.scoreByTeam.JDG, 1);
  assert.equal(historical.data.projection.revision, settled.data.receipt.appliedRevision);
  assert.equal(historical.data.viewData.receipt.competitive.natural, 60);
});

test('G-10 session recovery exposes the next decision after a committed single game', async t => {
  const s = await setup(); t.after(s.close); await s.publish();
  const settled = await s.call('action_execute', executeArgs(311, 'gods-g10'));
  assert.equal(settled.ok, true, JSON.stringify(settled));
  const recovered = await s.call('session_recover', { campaignId: GODS, worldlineId: WL });
  assert.equal(recovered.ok, true, JSON.stringify(recovered));
  const state: any = await s.state();
  assert.equal(state.extension.v4.gods.games[MATCH].pendingDecision.type, 'side_selection');
  assert.equal(state.extension.v4.gods.games[MATCH].pendingDecision.scoreByTeam.JDG, 1);
  assert.equal((await s.revisionRow()).rng_cursor, 178);
  void recovered;
});

test('G-11 unsupported mechanics and malformed BP fail closed with zero writes', async t => {
  const badGame = makeGame({ picks: { ...makeGame().picks, JDG: { TOP: 'Poppy', JGL: 'Nocturne', MID: 'Orianna', ADC: 'Zeri', SUP: 'UnknownHero' } } });
  const s = await setup({ game: badGame }); t.after(s.close); await s.publish();
  const before = await s.revisionRow();
  const result = await s.call('action_execute', executeArgs(before.revision, 'gods-g11'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'unsupported_mechanic');
  assert.deepEqual(await s.revisionRow(), before);
  assert.equal(await s.count('SELECT count(*) n FROM noa_v3_rng WHERE owner_id=?', OWNER), 0);
});
