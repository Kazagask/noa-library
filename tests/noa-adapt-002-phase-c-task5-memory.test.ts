import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, memoryRecallV3, memoryWriteV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task5-'));
  const db = new D1Sqlite(join(dir, 'task5.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task5';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, env, {});
    const json: any = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  return { dir, db, owner, call, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('Task 5: alias and event resolution return provenance and sourceRefs', async () => {
  const s = await setup();
  try {
    const record = await memoryWriteV3(s.db, s.owner, {
      campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity',
      data: { id: 'person.alias-target', name: '别名目标', aliases: ['别名-甲', 'ALIAS-B'], sourceEventId: 'evt-alias-001', knownBy: ['*'] },
      idempotencyKey: 'TASK5-ALIAS'
    });
    assert.equal(record.ok, true, JSON.stringify(record));

    const alias = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: '别名-甲', limit: 10 });
    assert.equal(alias.ok, true, JSON.stringify(alias));
    const hit = alias.data.hits.find((row: any) => row.id === 'person.alias-target');
    assert.ok(hit, JSON.stringify(alias.data));
    assert.equal(hit.match, 'alias');
    assert.equal(hit.sourceRef.tool, 'memory_recall');
    assert.equal(hit.sourceRef.campaignId, 'demo');
    assert.equal(hit.sourceRef.worldlineId, 'wl-main');
    assert.equal(hit.eventRef.eventId, 'evt-alias-001');
    assert.ok(Array.isArray(alias.data.sourceRefs));
    assert.equal(alias.data.sourceRefs.length, alias.data.hits.length);
    assert.ok(alias.data.resolvedEntities.some((row: any) => row.id === 'person.alias-target' && row.matchedBy === 'alias'));

    const event = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'evt-alias-001', limit: 10 });
    assert.equal(event.ok, true, JSON.stringify(event));
    assert.ok(event.data.hits.some((row: any) => row.id === 'person.alias-target' && row.match === 'event'), JSON.stringify(event.data));
  } finally { s.close(); }
});

test('Task 5: deterministic cursor is stable across pages and rejects stale state', async () => {
  const s = await setup();
  try {
    for (let i = 0; i < 5; i++) {
      const r = await memoryWriteV3(s.db, s.owner, {
        campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity',
        data: { id: `cursor-entity-${i}`, name: `游标实体${i}`, knownBy: ['*'] },
        idempotencyKey: `TASK5-CURSOR-${i}`
      });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const first = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: '游标实体', limit: 2 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.hits.length, 2);
    assert.equal(typeof first.data.nextCursor, 'string');
    assert.equal(first.data.coverage.cursor, 'recall-v1');
    const idsFirst = first.data.hits.map((row: any) => row.id);

    const second = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: '游标实体', limit: 2, cursor: first.data.nextCursor });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.hits.length, 2);
    assert.equal(second.data.hits.some((row: any) => idsFirst.includes(row.id)), false);

    // A memory write advances memoryRevision; the old cursor must fail closed.
    const mutation = await memoryWriteV3(s.db, s.owner, {
      campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity',
      data: { id: 'cursor-mutation', name: '游标实体突变', knownBy: ['*'] },
      idempotencyKey: 'TASK5-CURSOR-MUTATION'
    });
    assert.equal(mutation.ok, true, JSON.stringify(mutation));
    const stale = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: '游标实体', limit: 2, cursor: second.data.nextCursor });
    assert.equal(stale.ok, false, JSON.stringify(stale));
    assert.equal(stale.code, 'stale_cursor');
  } finally { s.close(); }
});

test('Task 5: keyword miss is reported as coverage, not as absence of history', async () => {
  const s = await setup();
  try {
    const miss = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: '完全不存在-关键词', limit: 5 });
    assert.equal(miss.ok, true, JSON.stringify(miss));
    assert.equal(miss.data.hits.length, 0);
    assert.equal(miss.data.coverage.keywordMiss, true);
    assert.match(miss.data.note, /不等于历史事实不存在/);
    assert.equal(miss.data.more, false);
  } finally { s.close(); }
});

test('Task 5: bounded compatibility fallback is labelled and still scoped', async () => {
  const s = await setup();
  try {
    const record = await memoryWriteV3(s.db, s.owner, {
      campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity',
      data: { id: 'attribute-only', name: '属性实体', attributes: { hiddenNote: 'ATTRIBUTE-ONLY-TEXT' }, knownBy: ['*'] },
      idempotencyKey: 'TASK5-ATTR'
    });
    assert.equal(record.ok, true, JSON.stringify(record));
    const result = await s.call('memory_recall', { campaignId: 'demo', worldlineId: 'wl-main', viewer: 'person.player', query: 'ATTRIBUTE-ONLY-TEXT', limit: 10 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(result.data.hits.some((row: any) => row.id === 'attribute-only'), JSON.stringify(result.data));
    assert.equal(result.data.coverage.compatibility, 'bounded-LIKE');
  } finally { s.close(); }
});
