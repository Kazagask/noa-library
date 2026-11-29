#!/usr/bin/env node
/**
 * NOA-ADAPT-002 Phase C — repeatable local acceptance harness.
 *
 * Local synthetic execution only. Golden QA/Hosted cases are emitted as
 * BLOCKED because no independent QA environment or Ground Truth is authorized.
 * The output is deterministic in structure and auditable case by case.
 *
 * Usage: node scripts/phase-c-acceptance.mjs [--out=reports/phase-c-local-acceptance.json]
 */
import './../apps/sites/src/shared-hash.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const startedAt = new Date().toISOString();
const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-acceptance-'));
const db = new D1Sqlite(join(dir, 'acceptance.sqlite'));
const SITES = join(process.cwd(), 'apps', 'sites');
applyMigrations(db, SITES);
const owner = 'phase-c-acceptance';
const doc = initialVault();
await promoteVault(db, owner, { dryRun: false }, null, doc);
await promoteV3AndActivate(db, owner, doc);
await db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)').bind(owner, 'OTHER', 'wl-main', 0, 0, 0, 'x').run();
const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
let rpcId = 0;
const call = async (name, args = {}, as = owner, envOverride = env) => {
  const req = new Request('https://sites.local/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': as },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } })
  });
  const res = await worker.fetch(req, envOverride, {});
  const json = await res.json();
  return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
};
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const cases = [];
const addCase = async (id, area, description, fn) => {
  const started = Date.now();
  let verdict = 'FAIL';
  let evidence = {};
  try {
    const result = await fn();
    verdict = result.ok ? 'PASS' : 'FAIL';
    evidence = result.evidence ?? result;
  } catch (error) {
    evidence = { error: String(error?.message ?? error) };
  }
  cases.push({ id, area, description, verdict, evidence, durationMs: Date.now() - started });
};
const recordEntity = (campaignId, id, name, extra = {}) => call('memory_record', {
  campaignId, worldlineId: 'wl-main', kind: 'entity',
  data: { id, name, knownBy: ['*'], ...extra }, idempotencyKey: `ACCEPT-${campaignId}-${id}`
});

try {
  await addCase('P01', 'protocol', 'unknown parameter is rejected', async () => {
    const result = await call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', bogus: true });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid_arguments');
    return { ok: true, evidence: { code: result.code } };
  });
  await addCase('P02', 'protocol', 'unknown section is rejected without full state', async () => {
    const result = await call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', section: 'not-a-section' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'unsupported_section');
    assert.equal(result.data, undefined);
    return { ok: true, evidence: { code: result.code } };
  });
  await addCase('P03', 'budget', 'bootstrap honors UTF-8 maxBytes', async () => {
    const result = await call('session_bootstrap', { campaignId: 'demo', worldlineId: 'wl-main', maxBytes: 1000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(bytes(result.data) <= 1000);
    return { ok: true, evidence: { bytes: bytes(result.data), budget: result.data.budget } };
  });
  await addCase('P04', 'budget', 'state projection honors maxBytes', async () => {
    const result = await call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', fields: ['clock'], maxBytes: 400 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(bytes(result.data) <= 400);
    return { ok: true, evidence: { bytes: bytes(result.data), budget: result.data.budget } };
  });
  await addCase('P05', 'state', 'clock section is exact', async () => {
    const result = await call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', section: 'clock' });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.section, 'clock');
    assert.ok(result.data.clock);
    return { ok: true, evidence: { keys: Object.keys(result.data).sort(), section: result.data.section } };
  });
  await addCase('P06', 'persona', 'persona_load is bounded and independent', async () => {
    const result = await call('persona_load', { campaignId: 'demo', maxBytes: 4000 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(bytes(result.data) <= 4000);
    return { ok: true, evidence: { bytes: bytes(result.data), id: result.data.id, budget: result.data.budget ?? null } };
  });
  await addCase('P07', 'cognition', 'viewer=gm cannot self-elevate', async () => {
    const nonGmEnv = { ...env, NOA_REPAIR_OWNER: undefined };
    const result = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'gm', query: 'x' }, owner, nonGmEnv);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'permission_denied');
    return { ok: true, evidence: { code: result.code } };
  });
  await addCase('P08', 'cognition', 'hidden relation endpoint is not disclosed', async () => {
    await recordEntity('demo', 'accept-public', 'PUBLIC');
    await recordEntity('demo', 'accept-hidden', 'HIDDEN', { knownBy: ['person.other'] });
    await call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'relation', data: { id: 'accept-secret-rel', subject: 'accept-public', predicate: 'secret', object: 'accept-hidden', description: 'ACCEPT-SECRET-TEXT', knownBy: ['*'], status: 'active' }, idempotencyKey: 'ACCEPT-SECRET-REL' });
    const result = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'ACCEPT-SECRET-TEXT', limit: 10 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.hits.some(hit => hit.id === 'accept-secret-rel'), false);
    return { ok: true, evidence: { hits: result.data.hits.length, code: null } };
  });
  await addCase('P09', 'cognition', 'expired relation is filtered by asOf', async () => {
    await recordEntity('demo', 'accept-expired-a', 'A');
    await recordEntity('demo', 'accept-expired-b', 'B');
    await call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'relation', data: { id: 'accept-expired-rel', subject: 'accept-expired-a', predicate: 'knows', object: 'accept-expired-b', knownBy: ['*'], status: 'active', validUntil: '2020-01-01T00:00:00.000Z' }, idempotencyKey: 'ACCEPT-EXPIRED-REL' });
    const graph = await call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'accept-expired-a', hops: 1, asOf: '2026-01-01T00:00:00.000Z' });
    assert.equal(graph.ok, true, JSON.stringify(graph));
    assert.equal(graph.data.edges.some(edge => edge.relationId === 'accept-expired-rel'), false);
    return { ok: true, evidence: { nodes: graph.data.nodes.length, edges: graph.data.edges.length } };
  });
  await addCase('P10', 'scope', 'same memory id is isolated by campaign', async () => {
    const a = await recordEntity('demo', 'accept-same-id', 'DEMO-ONLY');
    const b = await recordEntity('OTHER', 'accept-same-id', 'OTHER-ONLY');
    assert.equal(a.ok && b.ok, true);
    const recall = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'OTHER-ONLY', limit: 10 });
    assert.equal(recall.ok, true, JSON.stringify(recall));
    assert.equal(recall.data.hits.some(hit => hit.id === 'accept-same-id'), false);
    return { ok: true, evidence: { demo: a.data.id, other: b.data.id, leaked: false } };
  });
  await addCase('P11', 'scope', 'campaign-only read does not guess a worldline', async () => {
    const result = await call('state_read', { campaignId: 'demo' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'scope_not_found');
    return { ok: true, evidence: { code: result.code } };
  });
  await addCase('P12', 'recall', 'recall cursor is deterministic and bounded', async () => {
    for (let i = 0; i < 4; i++) await recordEntity('demo', `accept-cursor-${i}`, `CURSOR-${i}`);
    const first = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'CURSOR-', limit: 2 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(typeof first.data.nextCursor, 'string');
    const second = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'CURSOR-', limit: 2, cursor: first.data.nextCursor });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.hits.some(hit => first.data.hits.some(prev => prev.id === hit.id)), false);
    return { ok: true, evidence: { first: first.data.hits.length, second: second.data.hits.length, cursor: 'recall-v1' } };
  });
  await addCase('P13', 'recall', 'sourceRefs and resolvedEntities are present', async () => {
    await recordEntity('demo', 'accept-provenance', 'PROVENANCE', { aliases: ['PROV-ALIAS'], sourceEventId: 'accept-event-1' });
    const result = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'PROV-ALIAS', limit: 10 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(Array.isArray(result.data.sourceRefs));
    assert.ok(result.data.resolvedEntities.some(row => row.id === 'accept-provenance'));
    return { ok: true, evidence: { sourceRefs: result.data.sourceRefs.length, resolvedEntities: result.data.resolvedEntities.length } };
  });
  await addCase('P14', 'recall', 'keyword miss is not absence of history', async () => {
    const result = await call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'ACCEPT-NO-SUCH-KEYWORD', limit: 5 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.coverage.keywordMiss, true);
    return { ok: true, evidence: { keywordMiss: result.data.coverage.keywordMiss, note: result.data.note } };
  });
  await addCase('P15', 'archive', 'archive export header is materialized and bounded', async () => {
    const header = await call('archive_export', { pageBytes: 12000 });
    assert.equal(header.ok, true, JSON.stringify(header));
    assert.equal(header.data.format, 'noa-archive-v3');
    assert.ok(Number.isInteger(header.data.pages));
    return { ok: true, evidence: { pages: header.data.pages, bytes: header.data.bytes, sha256: header.data.sha256 } };
  });
  await addCase('W01', 'transaction', 'same key different fingerprint is rejected', async () => {
    const first = await call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'accept-fp', knownBy: ['*'] }, idempotencyKey: 'ACCEPT-FP' });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'accept-fp-2', knownBy: ['*'] }, idempotencyKey: 'ACCEPT-FP' });
    assert.equal(second.ok, false);
    assert.equal(second.code, 'idempotency_conflict');
    return { ok: true, evidence: { code: second.code } };
  });
  await addCase('W09', 'transaction', 'checkpoint receipt and replay are atomic', async () => {
    const cp = await call('save_checkpoint', { campaignId: 'demo', worldlineId: 'wl-main', label: 'accept', idempotencyKey: 'ACCEPT-CP' });
    assert.equal(cp.ok, true, JSON.stringify(cp));
    const replay = await call('save_checkpoint', { campaignId: 'demo', worldlineId: 'wl-main', label: 'accept', idempotencyKey: 'ACCEPT-CP' });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);
    return { ok: true, evidence: { checkpointId: cp.data.checkpointId, duplicate: replay.data.duplicate } };
  });
  await addCase('W11', 'transaction', 'frozen authority rejects direct business write', async () => {
    await db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(owner).run();
    const result = await call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'accept-frozen', knownBy: ['*'] }, idempotencyKey: 'ACCEPT-FROZEN' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'authority_frozen');
    return { ok: true, evidence: { code: result.code } };
  });
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}

for (let i = 1; i <= 9; i++) {
  const id = `G${String(i).padStart(2, '0')}`;
  cases.push({
    id, area: 'golden-qa', description: `Golden QA ${id}`,
    verdict: 'BLOCKED',
    evidence: { reason: 'independent QA environment and Ground Truth are not available in this workspace' },
    durationMs: 0
  });
}

const summary = {
  total: cases.length,
  pass: cases.filter(row => row.verdict === 'PASS').length,
  fail: cases.filter(row => row.verdict === 'FAIL').length,
  blocked: cases.filter(row => row.verdict === 'BLOCKED').length
};
const report = {
  schemaVersion: 'phase-c-acceptance-v1',
  generatedAt: startedAt,
  environment: { kind: 'local-synthetic', hosted: false, fixture: 'initialVault', database: 'temporary SQLite' },
  hostedStatus: 'BLOCKED — independent QA environment and authorization required',
  releaseStatus: 'NO-GO — Awaiting Independent Acceptance',
  cases,
  summary
};
const outArg = process.argv.find(arg => arg.startsWith('--out='))?.slice(6);
if (outArg) writeFileSync(outArg, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report, null, 2));
process.exit(summary.fail === 0 ? 0 : 1);
