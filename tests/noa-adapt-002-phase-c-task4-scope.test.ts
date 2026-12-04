import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, stateReadV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task4-'));
  const db = new D1Sqlite(join(dir, 'task4.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task4';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  await db.prepare('INSERT OR REPLACE INTO noa_v3_revision VALUES (?,?,?,?,?,?,?)').bind(owner, 'OTHER', 'wl-main', 0, 0, 0, 'x').run();
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}, as = owner) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': as },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, env, {});
    const json: any = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  return { dir, db, owner, call, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('Task 4: explicit campaign without worldline does not guess a worldline', async () => {
  const s = await setup();
  try {
    const direct = await stateReadV3(s.db, s.owner, { campaignId: 'demo' });
    assert.equal(direct.ok, false);
    assert.equal(direct.code, 'scope_not_found');

    const state = await s.call('state_read', { campaignId: 'demo' });
    assert.equal(state.ok, false);
    assert.equal(state.code, 'scope_not_found');

    const recall = await s.call('memory_recall', { campaignId: 'demo', query: 'x' });
    assert.equal(recall.ok, false);
    assert.equal(recall.code, 'scope_not_found');

    const worldlineOnly = await s.call('state_read', { worldlineId: 'wl-main' });
    assert.equal(worldlineOnly.ok, false);
    assert.equal(worldlineOnly.code, 'scope_not_found');
  } finally { s.close(); }
});

test('Task 4: identical memory IDs remain isolated by campaign', async () => {
  const s = await setup();
  try {
    const demo = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'same-id', name: 'DEMO-ONLY', knownBy: ['*'] }, idempotencyKey: 'TASK4-DEMO' });
    const other = await s.call('memory_record', { campaignId: 'OTHER', worldlineId: 'wl-main', kind: 'entity', data: { id: 'same-id', name: 'OTHER-ONLY', knownBy: ['*'] }, idempotencyKey: 'TASK4-OTHER' });
    assert.equal(demo.ok, true, JSON.stringify(demo));
    assert.equal(other.ok, true, JSON.stringify(other));

    const demoRecall = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'DEMO-ONLY', limit: 10 });
    const otherRecall = await s.call('memory_recall', { campaignId: 'OTHER', worldlineId: 'wl-main', viewer: 'person.player', query: 'OTHER-ONLY', limit: 10 });
    assert.equal(demoRecall.ok, true, JSON.stringify(demoRecall));
    assert.equal(otherRecall.ok, true, JSON.stringify(otherRecall));
    assert.equal(demoRecall.data.hits.some((hit: any) => hit.id === 'same-id'), true);
    assert.equal(otherRecall.data.hits.some((hit: any) => hit.id === 'same-id'), true);
    assert.equal(demoRecall.data.hits.some((hit: any) => hit.text.includes('OTHER-ONLY')), false);
    assert.equal(otherRecall.data.hits.some((hit: any) => hit.text.includes('DEMO-ONLY')), false);
  } finally { s.close(); }
});

test('Task 4: relation recall does not expose a hidden endpoint', async () => {
  const s = await setup();
  try {
    const publicEntity = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'rel-public', name: 'PUBLIC-ENTITY', knownBy: ['*'] }, idempotencyKey: 'TASK4-PUBLIC' });
    const hiddenEntity = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'rel-hidden', name: 'HIDDEN-ENTITY', knownBy: ['person.other'] }, idempotencyKey: 'TASK4-HIDDEN' });
    const relation = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'relation', data: { id: 'rel-secret-link', subject: 'rel-public', predicate: 'secretly-knows', object: 'rel-hidden', description: 'SECRET-RELATION-TEXT', knownBy: ['*'], status: 'active' }, idempotencyKey: 'TASK4-REL' });
    assert.equal(publicEntity.ok && hiddenEntity.ok && relation.ok, true);

    const player = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'SECRET-RELATION-TEXT', limit: 10 });
    assert.equal(player.ok, true, JSON.stringify(player));
    assert.equal(player.data.hits.some((hit: any) => hit.id === 'rel-secret-link'), false, JSON.stringify(player.data));

    const gm = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'gm', query: 'SECRET-RELATION-TEXT', limit: 10 });
    assert.equal(gm.ok, true, JSON.stringify(gm));
    assert.equal(gm.data.hits.some((hit: any) => hit.id === 'rel-secret-link'), true, JSON.stringify(gm.data));
  } finally { s.close(); }
});

test('Task 4: invalid asOf and GM-only knowledge are enforced', async () => {
  const s = await setup();
  try {
    const badRecall = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', query: 'x', asOf: 'not-a-date' });
    assert.equal(badRecall.ok, false);
    assert.equal(badRecall.code, 'invalid_arguments');
    const badTraverse = await s.call('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'person.player', asOf: 'not-a-date' });
    assert.equal(badTraverse.ok, false);
    assert.equal(badTraverse.code, 'invalid_arguments');

    const gmOnly = await s.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'gm-only', name: 'GM-ONLY-ENTITY', knownBy: ['gm'] }, idempotencyKey: 'TASK4-GM-ONLY' });
    assert.equal(gmOnly.ok, true, JSON.stringify(gmOnly));
    const player = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'GM-ONLY-ENTITY', limit: 10 });
    assert.equal(player.ok, true, JSON.stringify(player));
    assert.equal(player.data.hits.some((hit: any) => hit.id === 'gm-only'), false);
    const gm = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'gm', query: 'GM-ONLY-ENTITY', limit: 10 });
    assert.equal(gm.ok, true, JSON.stringify(gm));
    assert.equal(gm.data.hits.some((hit: any) => hit.id === 'gm-only'), true, JSON.stringify(gm.data));
  } finally { s.close(); }
});
