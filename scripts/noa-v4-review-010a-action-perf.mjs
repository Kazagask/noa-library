#!/usr/bin/env node
/**
 * NOA-V4-REVIEW-010A dedicated action_execute benchmark.
 *
 * Runs through the real Worker MCP tools/call handler. The workload uses an
 * isolated PERF010A campaign and synthetic benchmark Programs; it never reads
 * or mutates GODS business assets or an existing play save.
 */
import '../apps/sites/src/shared-hash.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { sha256 } from '../packages/core/shared.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITES = join(ROOT, 'apps', 'sites');
const OWNER = 'v4-perf-owner';
const CAMPAIGN = 'PERF010A';
const WORLDLINE = 'wl-perf';
const ITERATIONS = Number(process.env.NOA_PERF_ITERATIONS ?? 24);
const LABEL = process.argv.includes('--label') ? process.argv[process.argv.indexOf('--label') + 1] : 'baseline';

const LIGHT_ACTION = 'perf.light';
const SETTLEMENT_ACTION = 'perf.settlement';

const lightSource = `globalThis.noaAction = {
  run(ctx) {
    const prior = ctx.state.extension && ctx.state.extension.perf ? ctx.state.extension.perf : {};
    const count = (Number(prior.count) || 0) + 1;
    ctx.emit({ op: 'set', path: 'extension.perf.count', value: count });
    return { outcome: 'LIGHT_OK', projection: { count, availableActionIds: ['perf.light'] } };
  }
};`;

const settlementSource = `globalThis.noaAction = {
  run(ctx) {
    const draws = [];
    for (let i = 0; i < 16; i++) draws.push(ctx.rng.draw());
    const score = draws.reduce((sum, value) => sum + value, 0);
    const prior = ctx.state.extension && ctx.state.extension.perf ? ctx.state.extension.perf : {};
    const count = (Number(prior.count) || 0) + 1;
    for (let i = 0; i < 30; i++) {
      ctx.emit({ op: 'set', path: 'extension.perf.s' + i, value: { draw: draws[i % 16], score } });
    }
    ctx.emit({ op: 'set', path: 'extension.perf.count', value: count });
    return {
      outcome: 'SETTLED',
      projection: { score, count, draws, availableActionIds: ['perf.settlement'] },
      receipt: { op: 'settlement' },
      event: { type: 'perf.settlement' },
      result: { score, draws }
    };
  }
};`;

const assetFor = (actionId, surface) => ({
  schema: 'noa-v4-ui-asset/v1', assetId: actionId + '.panel', version: 1,
  surface, format: 'html-fragment', html: '<section>REVIEW-010A benchmark</section>', bindings: []
});

const programFor = (programId, source) => ({
  schema: 'noa-v4-action-program/v1', programId, version: 1,
  language: 'javascript', source, digest: sha256(source)
});

const configFor = (actionId, program, asset, params, writes, limits) => ({
  schema: 'noa-v4-action-config/v1', actionId, version: 1, campaignId: CAMPAIGN,
  rule: {
    kind: 'noa-v4-action-program/v1',
    program: { programId: program.programId, version: program.version, digest: program.digest },
    params,
    stateScope: { reads: ['extension.perf.count'], writes },
    limits
  },
  ui: {
    surface: asset.surface, assetId: asset.assetId, assetVersion: asset.version,
    assetDigest: sha256({ ...asset, digest: undefined })
  }
});

const settlementWrites = ['extension.perf.count', ...Array.from({ length: 30 }, (_, i) => `extension.perf.s${i}`)];

function prepareDocument(document) {
  const base = document.campaigns.demo.lines['wl-main'];
  const snapshot = structuredClone(base);
  const extension = { perf: { count: 0 } };
  for (let i = 0; i < 30; i++) extension.perf[`s${i}`] = { seed: i, text: `benchmark-${i}`.repeat(4) };
  const state = {
    ...snapshot.state,
    docId: `state-${CAMPAIGN}-main`, worldlineId: WORLDLINE, campaignId: CAMPAIGN,
    revision: 10, worldId: 'gods', updatedAt: '2026-12-13T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 10101, cursor: 0 },
    actors: {}, extension, dense: Object.fromEntries(
      Array.from({ length: 160 }, (_, i) => [`component_${String(i).padStart(3, '0')}`, { i, label: `dense-${i}`.repeat(3) }])
    )
  };
  snapshot.state = state;
  snapshot.working = { ...snapshot.working, campaignId: CAMPAIGN, worldlineId: WORLDLINE, memoryRevision: 0 };
  snapshot.manifest = { ...snapshot.manifest, id: CAMPAIGN, title: 'REVIEW-010A benchmark', worldId: 'gods' };
  document.campaigns[CAMPAIGN] = { manifest: snapshot.manifest, lines: { [WORLDLINE]: snapshot } };
}

const SQL_TABLES = [
  'noa_authority_pointer', 'noa_v3_cas_guard', 'noa_v3_tx', 'noa_v3_index',
  'noa_v3_revision', 'noa_v3_component', 'noa_v3_collection_item', 'noa_v3_head',
  'noa_v3_rng', 'noa_v3_event'
];
function sqlTable(sql) {
  return SQL_TABLES.find(table => String(sql).includes(table)) ?? 'other';
}

function instrumentDb(db) {
  const stats = {
    prepare: 0, reads: 0, batch: 0, batchStatements: 0, sqlMs: {}, batchMs: 0,
    readTables: {}, batchTables: {}
  };
  const bump = (object, key, amount = 1) => { object[key] = (object[key] ?? 0) + amount; };
  const wrapStatement = (statement, table, read = true) => {
    for (const method of ['all', 'first', 'run']) {
      const original = statement[method]?.bind(statement);
      if (!original) continue;
      statement[method] = async (...args) => {
        const started = performance.now();
        try { return await original(...args); }
        finally {
          const ms = performance.now() - started;
          bump(stats.sqlMs, table, ms);
          if (read) { stats.reads++; bump(stats.readTables, table); }
        }
      };
    }
    return statement;
  };
  const originalPrepare = db.prepare.bind(db);
  db.prepare = sql => {
    stats.prepare++;
    const table = sqlTable(sql);
    const prepared = originalPrepare(sql);
    const originalBind = prepared.bind.bind(prepared);
    prepared.bind = (...params) => wrapStatement(originalBind(...params), table);
    return wrapStatement(prepared, table);
  };
  const originalBatch = db.batch.bind(db);
  db.batch = async statements => {
    stats.batch++;
    stats.batchStatements += statements.length;
    for (const statement of statements) bump(stats.batchTables, sqlTable(statement.sql));
    const started = performance.now();
    try { return await originalBatch(statements); }
    finally { stats.batchMs += performance.now() - started; }
  };
  return stats;
}

const snapshotStats = stats => structuredClone(stats);
function diffStats(before, after) {
  const diff = { prepare: 0, reads: 0, batch: 0, batchStatements: 0, sqlMs: {}, batchMs: 0, readTables: {}, batchTables: {} };
  for (const key of ['prepare', 'reads', 'batch', 'batchStatements']) diff[key] = after[key] - before[key];
  diff.batchMs = after.batchMs - before.batchMs;
  for (const table of new Set([...Object.keys(after.sqlMs), ...Object.keys(before.sqlMs)]))
    diff.sqlMs[table] = (after.sqlMs[table] ?? 0) - (before.sqlMs[table] ?? 0);
  for (const key of ['readTables', 'batchTables'])
    for (const table of new Set([...Object.keys(after[key]), ...Object.keys(before[key])]))
      diff[key][table] = (after[key][table] ?? 0) - (before[key][table] ?? 0);
  return diff;
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v4-review-010a-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  prepareDocument(document);
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const stats = instrumentDb(db);
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER };
  let id = 0;
  const rpc = async (method, params, caller = OWNER) => {
    const request = new Request('https://sites.local/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': caller },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
    });
    return (await (await worker.fetch(request, env, {})).json());
  };
  const callTool = async (name, args) => {
    const json = await rpc('tools/call', { name, arguments: args });
    if (json.error) throw new Error(`${name} RPC error: ${JSON.stringify(json.error)}`);
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const publish = async (program, asset, config) => {
    for (const result of [
      await callTool('action_manage', { op: 'publishProgram', campaignId: CAMPAIGN, program }),
      await callTool('action_manage', { op: 'activateProgram', campaignId: CAMPAIGN, programId: program.programId, version: program.version }),
      await callTool('action_manage', { op: 'publishAsset', campaignId: CAMPAIGN, asset }),
      await callTool('action_manage', { op: 'activateAsset', campaignId: CAMPAIGN, assetId: asset.assetId, version: asset.version, surface: asset.surface }),
      await callTool('action_manage', { op: 'publishConfig', campaignId: CAMPAIGN, config }),
      await callTool('action_manage', { op: 'activateConfig', campaignId: CAMPAIGN, actionId: config.actionId, version: config.version })
    ]) if (!result.ok) throw new Error(JSON.stringify(result));
  };

  const lightProgram = programFor('perf.light.program', lightSource);
  const settlementProgram = programFor('perf.settlement.program', settlementSource);
  const lightAsset = assetFor(LIGHT_ACTION, 'perf.light');
  const settlementAsset = assetFor(SETTLEMENT_ACTION, 'perf.settlement');
  await publish(lightProgram, lightAsset, configFor(
    LIGHT_ACTION, lightProgram, lightAsset, { label: 'string' }, ['extension.perf.count'],
    { rngBudget: 0, maxEffects: 1, maxCycles: 100000 }
  ));
  await publish(settlementProgram, settlementAsset, configFor(
    SETTLEMENT_ACTION, settlementProgram, settlementAsset, { total: 'integer' }, settlementWrites,
    { rngBudget: 16, maxEffects: 31, maxCycles: 400000 }
  ));

  return {
    env, stats,
    revision: async () => {
      // Read the revision outside the measured MCP call to keep the response
      // budget of state_read out of the action_execute attribution.
      const row = await db.prepare('SELECT revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?')
        .bind(OWNER, CAMPAIGN, WORLDLINE).first();
      if (!row) throw new Error('benchmark worldline not found');
      return row.revision;
    },
    execute: async (args, profile = false) => {
      const before = snapshotStats(stats);
      env.NOA_ACTION_PROFILE = profile ? {} : null;
      const started = performance.now();
      const json = await rpc('tools/call', { name: 'action_execute', arguments: args });
      const ms = performance.now() - started;
      const profileData = env.NOA_ACTION_PROFILE;
      env.NOA_ACTION_PROFILE = null;
      const parsed = json.result?.content ? JSON.parse(json.result.content[0].text) : json;
      return {
        ms,
        ok: parsed.ok === true,
        code: parsed.code ?? null,
        responseBytes: Buffer.byteLength(JSON.stringify(json.result ?? json.error ?? {})),
        profile: profileData,
        db: diffStats(before, stats)
      };
    },
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

function percentile(values, p) {
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * p) - 1);
  return sorted[index] ?? 0;
}
function summarize(samples) {
  const ms = samples.map(sample => sample.ms);
  const first = samples[0] ?? {};
  return {
    count: samples.length,
    p50Ms: percentile(ms, 0.5), p95Ms: percentile(ms, 0.95),
    minMs: Math.min(...ms), maxMs: Math.max(...ms),
    avgResponseBytes: samples.reduce((sum, sample) => sum + sample.responseBytes, 0) / samples.length,
    first: { ms: first.ms, profile: first.profile ?? null, db: first.db ?? null }
  };
}
function aggregateProfiles(samples) {
  const keys = new Set(samples.flatMap(sample => Object.keys(sample.profile ?? {})));
  const result = {};
  for (const key of keys) result[key] = samples.reduce((sum, sample) => sum + (sample.profile?.[key] ?? 0), 0) / samples.length;
  return result;
}

const s = await setup();
try {
  const cases = {};
  const firstRevision = await s.revision();
  const cold = await s.execute({
    campaignId: CAMPAIGN, worldlineId: WORLDLINE, actionId: LIGHT_ACTION,
    expectedRevision: firstRevision, idempotencyKey: `perf-${LABEL}-cold`,
    params: { label: 'cold' }
  }, true);
  if (!cold.ok) throw new Error('cold action failed: ' + JSON.stringify(cold));
  cases.coldLight = { ms: cold.ms, profile: cold.profile, db: cold.db, responseBytes: cold.responseBytes };

  const runHot = async (label, actionId, params) => {
    const samples = [];
    for (let i = 0; i < ITERATIONS; i++) {
      const revision = await s.revision();
      const sample = await s.execute({
        campaignId: CAMPAIGN, worldlineId: WORLDLINE, actionId,
        expectedRevision: revision, idempotencyKey: `perf-${LABEL}-${label}-${i}`,
        params
      }, true);
      if (!sample.ok) throw new Error(label + ' action failed: ' + JSON.stringify(sample));
      samples.push(sample);
    }
    return { ...summarize(samples), avgProfileMs: aggregateProfiles(samples),
      avgDb: samples.reduce((acc, sample) => {
        acc.prepare += sample.db.prepare / samples.length;
        acc.reads += sample.db.reads / samples.length;
        acc.batch += sample.db.batch / samples.length;
        acc.batchStatements += sample.db.batchStatements / samples.length;
        acc.batchMs += sample.db.batchMs / samples.length;
        return acc;
      }, { prepare: 0, reads: 0, batch: 0, batchStatements: 0, batchMs: 0 }) };
  };

  cases.light = await runHot('light', LIGHT_ACTION, { label: 'hot' });
  cases.settlement = await runHot('settlement', SETTLEMENT_ACTION, { total: 40 });

  const state = await s.revision();
  const report = {
    label: LABEL,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
    iterations: ITERATIONS,
    workload: {
      campaign: CAMPAIGN, worldline: WORLDLINE,
      light: { rngBudget: 0, maxEffects: 1, stateComponents: 160 + 31 },
      settlement: { rngBudget: 16, maxEffects: 31, stateComponents: 160 + 31 },
      note: 'Synthetic isolated benchmark Programs; no GODS business asset or live save is used.'
    },
    finalRevision: state,
    cases
  };
  const output = join(ROOT, 'reports', `noa-v4-review-010a-${LABEL}.json`);
  writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ok: true, report: output, p50: { light: cases.light.p50Ms, settlement: cases.settlement.p50Ms },
    p95: { light: cases.light.p95Ms, settlement: cases.settlement.p95Ms } }, null, 2));
} finally {
  s.close();
}
