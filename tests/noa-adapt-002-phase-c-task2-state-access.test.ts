import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, stateReadV3 } from '../apps/sites/src/storage-v3.js';
import { applyEffects } from '../apps/sites/src/state-core.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task2-'));
  const db = new D1Sqlite(join(dir, 'task2.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task2';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  return { dir, db, owner, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('Task 2: discover returns metadata and no world body', async () => {
  const s = await setup();
  try {
    const result = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'discover' });
    assert.equal(result.ok, true, JSON.stringify(result));
    const data = result.data;
    assert.equal(data.state, undefined);
    assert.ok(Array.isArray(data.sections));
    assert.ok(data.sections.some((section: any) => section.name === 'clock'));
    assert.ok(data.sections.some((section: any) => section.name === 'inventory'));
    assert.ok(data.componentTypes.some((row: any) => row.type === 'state' && row.rows > 0));
  } finally { s.close(); }
});

test('Task 2: clock read does not reconstruct unrelated state shards', async () => {
  const s = await setup();
  try {
    // Corrupt an unrelated collection descriptor. A full state reconstruction
    // would fail while decoding it; the clock adapter must not touch it.
    const shape = await s.db.prepare('SELECT body,digest FROM noa_v3_component WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND component_type=? AND component_key=?')
      .bind(s.owner, 'demo', 'wl-main', 'state', 'inventory@shape').first();
    assert.ok(shape, 'fixture must contain inventory shape');
    await s.db.prepare('UPDATE noa_v3_component SET body=?,digest=? WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND component_type=? AND component_key=?')
      .bind('not-json', hashText('not-json'), s.owner, 'demo', 'wl-main', 'state', 'inventory@shape').run();

    const clock = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'clock' });
    assert.equal(clock.ok, true, JSON.stringify(clock));
    assert.equal(clock.data.section, 'clock');
    assert.ok(clock.data.clock);

    await assert.rejects(() => stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main' }), /JSON|Unexpected|not-json/);
  } finally { s.close(); }
});

test('Task 2: collection section reads are bounded and resumable', async () => {
  const s = await setup();
  try {
    const first = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'inventory', limit: 1 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.section, 'inventory');
    assert.ok(Array.isArray(first.data.inventory));
    assert.equal(first.data.inventory.length, 1);
    assert.ok(first.data.nextCursor !== null);
    assert.ok(first.data.meta.rowsRead >= 2);

    const second = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'inventory', limit: 1, cursor: first.data.nextCursor });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.notDeepEqual(second.data.inventory, first.data.inventory);

    const projected = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'inventory', limit: 2, fields: ['id'] });
    assert.equal(projected.ok, true, JSON.stringify(projected));
    assert.deepEqual(Object.keys(projected.data.inventory[0]), ['id']);
  } finally { s.close(); }
});

test('Task 2: generic component sections are served without a full-state fallback', async () => {
  const s = await setup();
  try {
    const head = await s.db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(s.owner).first();
    const applied = await applyEffects(s.db, s.owner, {
      scope: { campaignId: 'demo', worldlineId: 'wl-main' },
      expectedVersion: head.version,
      idempotencyKey: 'TASK2-GENERIC',
      effects: [{ op: 'upsertComponent', entityId: 'project.alpha', componentType: 'research', key: 'status', value: { stage: 'fieldwork' } }]
    });
    assert.equal(applied.ok, true, JSON.stringify(applied));
    const result = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'research' });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.section, 'research');
    assert.equal(result.data.items[0].entityId, 'project.alpha');
    assert.equal(result.data.state, undefined);
    assert.equal(result.data.meta.source, 'component:research');
  } finally { s.close(); }
});

test('Task 2: missing and unknown sections fail explicitly', async () => {
  const s = await setup();
  try {
    const unknown = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'not-a-section' });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, 'unsupported_section');
    const missing = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'settlementLedger' });
    // Known catalog entries may be absent in a synthetic fixture, but must not
    // fall back to the full state envelope.
    assert.ok(missing.ok === false || missing.data.state === undefined, JSON.stringify(missing));
  } finally { s.close(); }
});
