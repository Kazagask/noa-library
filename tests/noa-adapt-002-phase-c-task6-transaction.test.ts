import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { sha256, stableStringify } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import {
  promoteV3AndActivate, commitEventV3, checkpointV3, restoreCheckpointV3,
  runtimeExecuteV3, memoryRecordV3, memoryReviseV3, runtimeInitV3, todoStatusV3,
  archiveImportV3
} from '../apps/sites/src/storage-v3.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setupV3() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task6-'));
  const db = new D1Sqlite(join(dir, 'task6.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task6';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  return { dir, db, owner, doc, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('Task 6: every V3 write adapter rejects a frozen authority before writing', async () => {
  const s = await setupV3();
  try {
    const cp = await checkpointV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'TASK6-CP', idempotencyKey: 'TASK6-CP' });
    assert.equal(cp.ok, true, JSON.stringify(cp));
    await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(s.owner).run();

    const before = await s.db.prepare('SELECT count(*) AS n FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(s.owner, 'entity:demo:wl-main').first();
    const calls = [
      ['commitEvent', () => commitEventV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', eventId: 'TASK6-EVENT', expectedRevision: 7, idempotencyKey: 'TASK6-EVENT', entities: [{ id: 'frozen-entity', knownBy: ['*'] }] })],
      ['checkpoint', () => checkpointV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'TASK6-CP2', idempotencyKey: 'TASK6-CP2' })],
      ['restore', () => restoreCheckpointV3(s.db, s.owner, 'TASK6-CP', { campaignId: 'demo', worldlineId: 'wl-main', idempotencyKey: 'TASK6-RESTORE' })],
      ['runtimeExecute', () => runtimeExecuteV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', expectedRevision: 7, skill: 1, difficulty: 1, idempotencyKey: 'TASK6-ROLL' })],
      ['memoryRecord', () => memoryRecordV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'frozen-entity', knownBy: ['*'] }, idempotencyKey: 'TASK6-MEM' })],
      ['memoryRevise', () => memoryReviseV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', id: 'person.player', patch: { name: 'x' }, expectedRevision: 0, idempotencyKey: 'TASK6-REV' })],
      ['runtimeInit', () => runtimeInitV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', expectedRevision: 7, idempotencyKey: 'TASK6-INIT' })],
      ['todoStatus', () => todoStatusV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', id: 'todo.x', status: 'closed', idempotencyKey: 'TASK6-TODO' })]
    ];
    for (const [name, call] of calls) {
      const result = await call();
      assert.equal(result.ok, false, `${name}: ${JSON.stringify(result)}`);
      assert.equal(result.code, 'authority_frozen', `${name}: ${JSON.stringify(result)}`);
    }
    const after = await s.db.prepare('SELECT count(*) AS n FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(s.owner, 'entity:demo:wl-main').first();
    assert.equal(after.n, before.n, 'frozen writes must not add an entity');
    const frozenEntity = await s.db.prepare('SELECT 1 AS ok FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?').bind(s.owner, 'entity:demo:wl-main', 'frozen-entity').first();
    assert.equal(frozenEntity ?? null, null);
  } finally { s.close(); }
});

test('Task 6: archive import is idempotent and rejects key reuse for another archive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task6-archive-'));
  const db = new D1Sqlite(join(dir, 'archive.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task6-archive';
  try {
    const doc = initialVault();
    const archive = { format: 'noa-archive-v3', revision: 0, document: doc, sha256: sha256({ format: 'noa-archive-v3', revision: 0, document: doc }), idempotencyKey: 'TASK6-ARCHIVE' };
    const first = await archiveImportV3(db, owner, archive);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.status, 'active');
    const replay = await archiveImportV3(db, owner, archive);
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);

    const other = initialVault();
    other.manifest = { ...other.manifest, title: 'different' };
    const conflict = await archiveImportV3(db, owner, { ...archive, document: other, sha256: sha256({ format: 'noa-archive-v3', revision: 0, document: other }) });
    assert.equal(conflict.ok, false, JSON.stringify(conflict));
    assert.equal(conflict.code, 'idempotency_conflict');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Task 6: activation evidence is single-use under repeated activation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task6-activate-'));
  const db = new D1Sqlite(join(dir, 'activate.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task6-activate';
  try {
    const doc = initialVault();
    await promoteVault(db, owner, { dryRun: false }, null, doc);
    const { verifyV3, promoteV3, activateV3 } = await import('../apps/sites/src/storage-v3.js');
    await promoteV3(db, owner, doc);
    const verified = await verifyV3(db, owner, doc);
    assert.equal(verified.ok, true, JSON.stringify(verified));
    const first = await activateV3(db, owner, { verificationId: verified.data.verificationId, frozen: 1 });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = await activateV3(db, owner, { verificationId: verified.data.verificationId, frozen: 1 });
    assert.equal(second.ok, false, JSON.stringify(second));
    assert.ok(['activation_invalid', 'concurrent_write'].includes(second.code), JSON.stringify(second));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
