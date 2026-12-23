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
import {
  promoteV3AndActivate, personaLoadV3, memoryRecordV3, memoryRecallV3
} from '../apps/sites/src/storage-v3.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const keyOf = index => String(index).padStart(16, '0');

async function setup(label: string) {
  const dir = mkdtempSync(join(tmpdir(), `noa-persona-bounded-${label}-`));
  const db = new D1Sqlite(join(dir, 'bounded.sqlite'));
  applyMigrations(db, SITES);
  const owner = `persona-bounded-${label}`;
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  return { dir, db, owner, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function seedCollection(db: D1Sqlite, owner: string, kind: string, count: number, body: (index: number) => object) {
  for (let start = 0; start < count; start += 500) {
    const statements = [];
    for (let i = start; i < Math.min(count, start + 500); i++) {
      const encoded = JSON.stringify(body(i));
      statements.push(db.prepare('INSERT OR REPLACE INTO noa_v3_collection_item VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(owner, 'persona', 'noa', kind, keyOf(i), encoded, hashText(encoded), 0, '2026-11-29T00:00:00.000Z'));
    }
    await db.batch(statements);
  }
}

const ledgerItem = index => ({ id: `ledger-${index}`, quantity: index % 7 });
const artifactItem = index => ({
  artifactId: keyOf(index), sha256: `sha-${index}`, mediaType: 'image/png', kind: 'original',
  filename: `asset-${index}.png`, bytes: 2_000_000,
  storage: { adapter: 'filesystem', key: `objects/${index}`, secret: 'must-not-leak' },
  content: 'LARGE-ASSET-CONTENT'.repeat(256), sourceRef: { tool: 'asset.resolve', assetId: keyOf(index) }
});

test('P1 growth: default core and artifact pages never issue COUNT(*) and stay flat at 100/1000/10000', async () => {
  for (const count of [100, 1_000, 10_000]) {
    const s = await setup(`growth-${count}`);
    try {
      await seedCollection(s.db, s.owner, 'ledger', count, ledgerItem);
      await seedCollection(s.db, s.owner, 'episodes', count, index => ({ id: `episode-${index}` }));
      await seedCollection(s.db, s.owner, 'artifacts', count, artifactItem);

      const coreSql: string[] = [];
      let capture = coreSql;
      const basePrepare = s.db.prepare.bind(s.db);
      s.db.prepare = ((statement: string) => { if (/noa_v3_collection_item/.test(statement)) capture.push(statement); return basePrepare(statement); }) as typeof s.db.prepare;
      // CUTOVER-001: persona readRefs/partRefs now carry the explicit
      // persona_manage arguments ({op:'load',part}), so the minimal legal core
      // grew from ~3.9KB to ~4.3KB; the budget is calibrated, still bounded and flat.
      const coreBudget = 4600;
      const core = await personaLoadV3(s.db, s.owner, { campaignId: 'demo', maxBytes: coreBudget });
      assert.equal(core.ok, true, JSON.stringify(core));
      assert.equal(core.data.history.mode, 'collection');
      assert.equal(core.data.history.bounded, true);
      assert.equal(core.data.refs.ledger.nonEmpty, true);
      assert.equal(core.data.refs.ledger.total, null);
      assert.equal(core.data.read.sqlRows, 3);
      assert.ok(bytes(core.data) <= coreBudget);
      assert.ok(!JSON.stringify(core.data).includes('LARGE-ASSET-CONTENT'));
      assert.equal(coreSql.length, 3);
      assert.ok(coreSql.every(sql => /LIMIT \?/.test(sql) && !/count\s*\(\s*\*\s*\)/i.test(sql)), JSON.stringify(coreSql));

      const pageSql: string[] = [];
      capture = pageSql;
      const page = await personaLoadV3(s.db, s.owner, { part: 'artifacts', limit: 20, maxBytes: 4000 });
      assert.equal(page.ok, true, JSON.stringify(page));
      assert.equal(page.data.items.length, 9);
      assert.equal(page.data.hasMore, true);
      assert.equal(page.data.read.sqlRows, 10);
      assert.equal(page.data.read.returned, 9);
      assert.equal(page.data.read.scanCost.startsWith('not-measured'), true);
      assert.ok(page.data.nextCursor.startsWith('h1.'));
      assert.ok(bytes(page.data) <= 4000);
      assert.ok(!JSON.stringify(page.data).includes('LARGE-ASSET-CONTENT'));
      assert.ok(!JSON.stringify(page.data).includes('must-not-leak'));
      assert.equal(pageSql.length, 1);
      assert.ok(!/count\s*\(\s*\*\s*\)/i.test(pageSql[0]));
      assert.ok(/item_key>\?/.test(pageSql[0]) && /LIMIT \?/.test(pageSql[0]));

      const plan = await s.db.prepare(`EXPLAIN QUERY PLAN SELECT item_key,body,digest,revision FROM noa_v3_collection_item
        WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key>?
        ORDER BY item_key LIMIT ?`)
        .bind(s.owner, 'persona', 'noa', 'artifacts', '', 10).all();
      assert.ok(plan.results.some((row: any) => /item_key>/.test(row.detail)), JSON.stringify(plan.results));
      assert.ok(!plan.results.some((row: any) => /TEMP B-TREE|SCAN noa_v3_collection_item/i.test(row.detail)), JSON.stringify(plan.results));
    } finally { s.close(); }
  }
});

test('P1 artifact: exact read, continuation and unsupported operations are explicit', async () => {
  const s = await setup('artifact');
  try {
    await seedCollection(s.db, s.owner, 'artifacts', 25, artifactItem);
    const exact = await personaLoadV3(s.db, s.owner, { part: 'artifact', artifactId: keyOf(7), maxBytes: 4000 });
    assert.equal(exact.ok, true, JSON.stringify(exact));
    assert.equal(exact.data.part, 'artifact');
    assert.equal(exact.data.artifact.artifactId, keyOf(7));
    assert.equal(exact.data.artifact.storage.key, 'objects/7');
    assert.equal(exact.data.artifact.storage.secret, undefined);
    assert.equal(exact.data.artifact.content, undefined);
    assert.equal(exact.data.read.mode, 'primary-key-lookup');

    const first = await personaLoadV3(s.db, s.owner, { part: 'artifacts', limit: 10, maxBytes: 4000 });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await personaLoadV3(s.db, s.owner, { part: 'artifacts', limit: 10, cursor: first.data.nextCursor, maxBytes: 4000 });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.notEqual(first.data.items[0].key, second.data.items[0].key);
    assert.equal(first.data.items.at(-1).key, keyOf(8));
    assert.equal(second.data.items[0].key, keyOf(9));

    const missingId = await personaLoadV3(s.db, s.owner, { part: 'artifact' });
    assert.equal(missingId.ok, false);
    assert.equal(missingId.code, 'invalid_arguments');
    const unknownOp = await personaLoadV3(s.db, s.owner, { part: 'artifact', artifactId: keyOf(1), op: 'delete' });
    assert.equal(unknownOp.ok, false);
    assert.equal(unknownOp.code, 'unsupported_operation');
    const expanded = await personaLoadV3(s.db, s.owner, { part: 'artifacts', includeContent: true });
    assert.equal(expanded.ok, false);
    assert.equal(expanded.code, 'unsupported_operation');
    const badCursor = await personaLoadV3(s.db, s.owner, { part: 'artifacts', cursor: 'raw-offset' });
    assert.equal(badCursor.ok, false);
    assert.equal(badCursor.code, 'invalid_cursor');
    const crossedCursor = await personaLoadV3(s.db, s.owner, { part: 'episodes', cursor: first.data.nextCursor });
    assert.equal(crossedCursor.ok, false);
    assert.equal(crossedCursor.code, 'stale_cursor');
  } finally { s.close(); }
});

test('P1 legacy inline fixture: no full-history-read-then-truncate, explicit compatibility marker', async () => {
  const s = await setup('legacy');
  try {
    const legacyEpisodes = Array.from({ length: 12 }, (_, i) => ({ id: `inline-episode-${i}`, summary: 'legacy' }));
    const legacyLedger = Array.from({ length: 12 }, (_, i) => ({ id: `inline-ledger-${i}` }));
    const legacyArtifacts = Array.from({ length: 12 }, (_, i) => ({ artifactId: `inline-artifact-${i}`, content: 'x'.repeat(16) }));
    const row = await s.db.prepare('SELECT body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
      .bind(s.owner, 'persona', '').first();
    const persona = JSON.parse(row.body);
    persona.ledger = legacyLedger;
    persona.memory = { ...(persona.memory ?? {}), episodes: legacyEpisodes };
    persona.parts = { ...(persona.parts ?? {}), artifacts: legacyArtifacts };
    const body = JSON.stringify(persona);
    await s.db.prepare('UPDATE noa_v3_doc SET body=?,digest=? WHERE owner_id=? AND family=? AND slot=?')
      .bind(body, hashText(body), s.owner, 'persona', '').run();

    const core = await personaLoadV3(s.db, s.owner, { campaignId: 'demo', maxBytes: 16000 });
    assert.equal(core.ok, true, JSON.stringify(core));
    assert.equal(core.data.history.mode, 'legacy-inline');
    assert.equal(core.data.history.bounded, false);
    assert.deepEqual(core.data.history.legacyInline.sort(), ['artifacts', 'episodes', 'ledger']);
    assert.ok(!JSON.stringify(core.data).includes('inline-episode-'));

    for (const part of ['inventory', 'episodes', 'artifacts']) {
      const seen: string[] = [];
      const original = s.db.prepare.bind(s.db);
      s.db.prepare = ((statement: string) => { if (/noa_v3_collection_item/.test(statement)) seen.push(statement); return original(statement); }) as typeof s.db.prepare;
      const result = await personaLoadV3(s.db, s.owner, { part, limit: 20, maxBytes: 4000 });
      assert.equal(result.ok, false, JSON.stringify(result));
      assert.equal(result.code, 'legacy_inline_history');
      assert.equal(result.data, undefined);
      assert.equal(seen.length, 0);
    }
  } finally { s.close(); }
});

test('GM07 capability: synthetic fixture proves paging, sourceRef, precise continuation, permission and scope isolation', async () => {
  const s = await setup('gm07');
  try {
    const recorded = await memoryRecordV3(s.db, s.owner, {
      campaignId: 'demo', worldlineId: 'wl-main', kind: 'episode', idempotencyKey: 'GM07-SYNTHETIC-01',
      data: { id: 'ep-GM07-0001', title: 'synthetic fixture', summary: 'SYNTHETIC-FIXTURE-NOT-FACT', knownBy: ['*'], tags: ['synthetic'] }
    });
    assert.equal(recorded.ok, true, JSON.stringify(recorded));

    const recalled = await memoryRecallV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', query: 'ep-GM07-0001' });
    assert.equal(recalled.ok, true, JSON.stringify(recalled));
    const hit = recalled.data.hits.find((item: any) => item.id === 'ep-GM07-0001');
    assert.ok(hit, JSON.stringify(recalled.data));
    assert.equal(hit.sourceRef.tool, 'memory_recall');
    assert.equal(hit.sourceRef.family, 'episode:demo:wl-main');
    assert.equal(hit.sourceRef.id, 'ep-GM07-0001');

    await seedCollection(s.db, s.owner, 'episodes', 25, index => ({
      id: index === 0 ? 'ep-GM07-0001' : `persona-episode-${index}`,
      summary: 'SYNTHETIC-FIXTURE-NOT-FACT',
      sourceRef: index === 0 ? hit.sourceRef : null
    }));
    const first = await personaLoadV3(s.db, s.owner, { part: 'episodes', limit: 10, maxBytes: 4000 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(first.data.items[0].sourceRef, hit.sourceRef);
    const second = await personaLoadV3(s.db, s.owner, { part: 'episodes', limit: 10, cursor: first.data.nextCursor, maxBytes: 4000 });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.items[0].key, keyOf(10));

    const denied = await memoryRecallV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', query: 'ep-GM07-0001', viewer: 'gm' }, { allowGM: false });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'permission_denied');

    const isolated = await personaLoadV3(s.db, s.owner, { part: 'episodes', cursor: first.data.nextCursor, personaId: 'other' });
    assert.equal(isolated.ok, false);
    assert.equal(isolated.code, 'scope_mismatch');
    assert.ok(!JSON.stringify(second.data).includes('真实剧情'));
  } finally { s.close(); }
});
