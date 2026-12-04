import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../apps/sites/src/shared-hash.ts';
import { sha256, hashText } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { openV2, promoteVault, transactVault } from '../apps/sites/src/storage-v2.js';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteV3, verifyV3, activateV3, rollbackToV2, unfreezeAuthority } from '../apps/sites/src/storage-v3.js';
import { assembleV2Backup } from '../apps/sites/src/v2-backup.js';
import { personaSourceFingerprint } from '../apps/sites/src/persona-migration.js';
import worker from '../apps/sites/src/worker.js';

const OWNER = 'release-002b-test-owner';
const ACTOR = 'release-002b-test-actor';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/r1550-persona.json', import.meta.url), 'utf8'));

function barrier() {
  let release, arrive;
  const waiting = new Promise<void>(resolve => { arrive = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  return { waiting, release, async stop() { arrive(); await released; } };
}

async function setup({ persona = false, large = false } = {}) {
  const db = new D1Sqlite();
  applyMigrations(db, './apps/sites');
  const doc = initialVault();
  if (persona) {
    doc.persona = { ...fixture.persona, id: 'noa' };
    doc.campaignPersonas = { demo: { ...fixture.binding, id: 'noa' } };
  }
  if (large) {
    const snapshot = structuredClone(doc.campaigns.demo.lines['wl-main']);
    snapshot.state.flags.largeQa = 'X'.repeat(3_200_000);
    doc.checkpoints['demo:large-qa'] = { id: 'large-qa', campaignId: 'demo', worldlineId: 'wl-main', snapshot };
  }
  await promoteVault(db, OWNER, { dryRun: false }, null, doc);
  const base = await openV2(db, OWNER);
  assert.equal(sha256(base.document), sha256(doc));
  const head = () => db.prepare('SELECT epoch,version FROM noa_head WHERE owner_id=?').bind(OWNER).first();
  const pointer = () => db.prepare('SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?').bind(OWNER).first();
  const env = { DB: db, NOA_PRODUCTION_MAINTENANCE: 'enabled', NOA_PRODUCTION_OWNER: OWNER,
    NOA_PRODUCTION_ACTOR: ACTOR, NOA_PRODUCTION_MAINTENANCE_SECRET: 'fixture-maintenance',
    NOA_PRODUCTION_RELEASE_SECRET: 'fixture-release', NOA_PRODUCTION_PERSONA_SECRET: 'fixture-persona' };
  const call = async (body, headers = {}, changes = {}) => {
    const r = await worker.fetch(new Request('https://qa.local/api/production-maintenance', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': ACTOR,
        'x-noa-production-maintenance': 'fixture-maintenance', ...headers }, body: JSON.stringify(body)
    }), { ...env, ...changes });
    return await r.json();
  };
  const phase = (op, args = {}, key = `receipt-${op}`, headers = {}) =>
    call({ op, sessionId: 'session-qa', idempotencyKey: key, ...args }, headers);
  const pause = () => call({ op: 'pause', idempotencyKey: 'session-qa', expectedEpoch: base.epoch, expectedStorageVersion: base.version });
  const build = () => phase('build', { expectedSourceDigest: sha256(base.document) });
  const verify = (key = 'receipt-verify') => phase('verify', {}, key);
  const activate = proof => phase('activate', { verificationId: proof.verificationId, verificationDigest: proof.digest });
  const migrate = async () => {
    assert.equal((await pause()).ok, true);
    assert.equal((await build()).ok, true);
    const proof = await verify();
    assert.equal(proof.ok, true, JSON.stringify(proof));
    const active = await activate(proof.data);
    assert.equal(active.ok, true, JSON.stringify(active));
    return active.data;
  };
  return { db, doc, base, head, pointer, call, phase, pause, build, verify, activate, migrate };
}

test('RELEASE-002B pause atomically fences V2 commits already preparing writes', async () => {
  const s = await setup();
  try {
    const gate = barrier();
    const pending = transactVault(s.db, OWNER, async document => {
      await gate.stop();
      document.active.pending = true;
      return { write: true, document, value: 'written' };
    });
    await gate.waiting;
    const paused = await s.pause();
    assert.equal(paused.ok, true, JSON.stringify(paused));
    gate.release();
    await assert.rejects(pending, /noa_production_paused/);
    assert.equal((await s.head()).version, 0);
    for (const sql of [
      "UPDATE noa_shard SET ordinal=ordinal WHERE owner_id=?",
      "DELETE FROM noa_shard WHERE owner_id=?",
      "INSERT INTO noa_vault(owner_id,version,document) VALUES(?,0,'{}')"
    ]) await assert.rejects(() => s.db.prepare(sql).bind(OWNER).run(), /noa_production_paused/);
    assert.equal((await s.pause()).data.duplicate, true);
    assert.equal((await s.pointer()), null);
  } finally { s.db.close(); }
});

test('RELEASE-002B stale proof and a winning V2 commit inside the activation boundary are rejected', async () => {
  for (const atCommit of [false, true]) {
    const s = await setup();
    try {
      await s.db.prepare("INSERT INTO noa_authority_pointer VALUES (?,'v2',NULL,0,'baseline')").bind(OWNER).run();
      assert.equal((await promoteV3(s.db, OWNER, s.base.document)).ok, true);
      const verified = await verifyV3(s.db, OWNER, s.base.document);
      assert.equal(verified.ok, true, JSON.stringify(verified));
      const mutate = () => transactVault(s.db, OWNER, document => ({ write:true, document, value:'v2-commit' }));
      const gate = barrier();
      const batch = s.db.batch.bind(s.db);
      if (atCommit) {
        s.db.batch = async statements => {
          if (statements.some(statement => statement.sql.includes('UPDATE noa_v3_activation SET consumed_at'))) await gate.stop();
          return batch(statements);
        };
      } else await mutate();
      const pending = activateV3(s.db, OWNER, { verificationId: verified.data.verificationId, frozen: 1 });
      if (atCommit) {
        await gate.waiting;
        // Model an in-flight V2 batch winning before an unpaused legacy activation.
        assert.equal(await mutate(), 'v2-commit');
        gate.release();
      }
      const refused = await pending;
      assert.equal(refused.code, 'source_version_changed');
      assert.equal((await s.head()).version, 1);
      assert.equal((await s.pointer()).target, 'v2');
      assert.equal((await s.db.prepare('SELECT consumed_at FROM noa_v3_activation').first()).consumed_at, null);
    } finally { s.db.close(); }
  }
});

test('RELEASE-002B a V2 CAS that loses to activation cannot commit', async () => {
  const s = await setup();
  try {
    await s.db.prepare("INSERT INTO noa_authority_pointer VALUES (?,'v2',NULL,0,'baseline')").bind(OWNER).run();
    assert.equal((await promoteV3(s.db, OWNER, s.base.document)).ok, true);
    const proof = await verifyV3(s.db, OWNER, s.base.document);
    const gate = barrier();
    const batch = s.db.batch.bind(s.db);
    s.db.batch = async statements => {
      if (statements.some(statement => statement.sql.includes('UPDATE noa_head SET version'))) await gate.stop();
      return batch(statements);
    };
    const pending = transactVault(s.db, OWNER, document => ({ write:true, document, value:'unexpected' }));
    await gate.waiting;
    assert.equal((await activateV3(s.db, OWNER, {verificationId:proof.data.verificationId})).ok,true);
    gate.release();
    await assert.rejects(pending, error => error.code === 'authority_v3_active');
    assert.equal((await s.head()).version, 0);
    assert.equal((await s.pointer()).target,'v3');
  } finally { s.db.close(); }
});

for (const first of ['rollback', 'unfreeze']) {
  test(`RELEASE-002B ${first} wins a controlled competing authority CAS`, async () => {
    const s = await setup();
    try {
      const built = await promoteV3(s.db, OWNER, s.base.document);
      assert.equal(built.ok, true);
      const proof = await verifyV3(s.db, OWNER, s.base.document);
      assert.equal((await activateV3(s.db, OWNER, { verificationId: proof.data.verificationId })).ok, true);
      const slow = first === 'rollback' ? unfreezeAuthority : rollbackToV2;
      const fast = first === 'rollback' ? rollbackToV2 : unfreezeAuthority;
      const gate = barrier();
      const batch = s.db.batch.bind(s.db);
      s.db.batch = async statements => {
        if (statements.some(statement => statement.sql.includes('UPDATE noa_authority_pointer'))) {
          s.db.batch = batch;
          await gate.stop();
        }
        return batch(statements);
      };
      const loser = slow(s.db, OWNER);
      await gate.waiting;
      assert.equal((await fast(s.db, OWNER)).ok, true);
      gate.release();
      assert.equal((await loser).code, 'authority_state_conflict');
      assert.equal((await s.pointer()).target, first === 'rollback' ? 'v2' : 'v3');
      assert.equal(!!await s.db.prepare('SELECT 1 FROM noa_authority_smoke').first(), first === 'unfreeze');
      assert.equal((await s.db.prepare("SELECT count(*) AS n FROM noa_v3_index WHERE kind='authority.transition'").first()).n, 1);
    } finally { s.db.close(); }
  });
}

test('RELEASE-002B authorized production workflow resumes, binds its proof, rejects expiry and audits rollback once', async () => {
  const s = await setup();
  try {
    assert.equal((await s.call({op:'status'}, {}, {NOA_PRODUCTION_MAINTENANCE:'off'})).code, 'forbidden');
    assert.equal((await s.call({op:'status'}, {'x-noa-production-maintenance':'incorrect'})).code, 'forbidden');
    assert.equal((await s.call({op:'status'}, {'oai-authenticated-user-id':'incorrect'})).code, 'forbidden');
    assert.equal((await s.call({op:'status',ownerId:'external'})).code, 'invalid_arguments');
    assert.equal((await s.build()).code, 'maintenance_state_conflict');
    assert.equal((await s.pause()).ok, true);
    const batch = s.db.batch.bind(s.db);
    let pages = 0;
    s.db.batch = async statements => {
      if (statements.some(statement => statement.sql.includes('INTO noa_v3_migration_progress') && statement.params.includes('documents'))
          && ++pages === 2) throw new Error('injected build interruption');
      return batch(statements);
    };
    assert.equal((await s.build()).code, 'service_error');
    assert.equal((await s.pointer()), null);
    s.db.batch = batch;
    assert.equal((await s.build()).ok, true);
    assert.equal((await s.build()).data.duplicate, true);
    const proof = await s.verify();
    assert.equal(proof.ok, true, JSON.stringify(proof));
    await s.db.prepare("UPDATE noa_v3_activation SET created_at='2000-01-01T00:00:00Z'").run();
    assert.equal((await s.activate(proof.data)).code, 'activation_expired');
    const second = await s.verify('receipt-verify-2');
    assert.equal(second.ok, true);
    assert.equal((await s.activate({ ...second.data, digest: 'incorrect' })).code, 'activation_invalid');
    const active = await s.activate(second.data);
    assert.equal(active.ok, true, JSON.stringify(active));
    assert.equal((await s.activate(second.data)).data.duplicate, true);
    assert.equal((await s.pointer()).frozen, 1);
    const rolled = await s.phase('rollback', {generation:active.data.generation});
    assert.equal(rolled.ok, true, JSON.stringify(rolled));
    assert.equal((await s.phase('rollback',{generation:active.data.generation})).data.duplicate,true);
    assert.equal((await s.pointer()).target, 'v2');
    assert.equal((await transactVault(s.db, OWNER, document => ({ write: true, document, value: 'writable' }))), 'writable');
    assert.equal((await s.db.prepare("SELECT count(*) AS n FROM noa_production_receipt WHERE operation='rollback'").first()).n, 1);
  } finally { s.db.close(); }
});

test('RELEASE-002B production Persona apply/rollback and independent release authorization', async () => {
  const s = await setup({persona:true});
  try {
    const active = await s.migrate();
    const planInput = {op:'dry-run',campaignId:'demo',expectedSourceVersion:2,
      expectedSourceHash:s.doc.campaignPersonas.demo.hash,
      expectedSourceFingerprint:personaSourceFingerprint(s.doc.campaignPersonas.demo,'demo'),
      expectedGlobalRevision:1,idempotencyKey:'persona-inner-apply'};
    assert.equal((await s.phase('persona',{persona:planInput})).code,'forbidden');
    const callPersona = (persona,key) => s.phase('persona',{persona},key,{'x-noa-production-persona':'fixture-persona'});
    const plan = await callPersona(planInput,'persona-dry-run');
    assert.equal(plan.ok,true,JSON.stringify(plan));
    const apply = await callPersona({...planInput,op:'apply',plan:plan.data.plan},'persona-apply');
    assert.equal(apply.ok,true,JSON.stringify(apply));
    const rollback = await callPersona({...planInput,op:'rollback',expectedGlobalRevision:apply.data.appliedRevision},'persona-rollback');
    assert.equal(rollback.ok,true,JSON.stringify(rollback));
    const status = await s.call({op:'status'});
    const args = {generation:active.generation,expectedHeadVersion:status.data.headVersion,
      approvalId:'qa-release-approval',approvalExpiresAt:new Date(Date.now()+60_000).toISOString()};
    assert.equal((await s.phase('unfreeze',args)).code,'forbidden');
    const release = {'x-noa-production-release':'fixture-release'};
    assert.equal((await s.phase('unfreeze',{...args,approvalExpiresAt:'2000-01-01T00:00:00Z'},'unfreeze-expired',release)).code,'approval_expired');
    assert.equal((await s.phase('unfreeze',args,'unfreeze-approved',release)).ok,true);
    assert.equal((await s.phase('unfreeze',args,'unfreeze-approved',release)).data.duplicate,true);
    assert.equal((await s.phase('rollback',{generation:active.generation})).code,'maintenance_state_conflict');
    assert.equal((await s.pointer()).frozen,0);
  } finally { s.db.close(); }
});

test('RELEASE-002B paged V2 backup reconstructs and restores >3 MB checkpoint without projection truncation', async () => {
  const s = await setup({large:true});
  const restoredDb = new D1Sqlite();
  try {
    assert.equal((await s.pause()).ok, true);
    const pages = [];
    let cursor;
    do {
      const reply = await s.call({op:'backup',sessionId:'session-qa',cursor});
      assert.equal(reply.ok,true,JSON.stringify(reply).slice(0,300));
      pages.push(reply.data);
      cursor = reply.data.nextCursor;
    } while (cursor !== null);
    assert.throws(() => assembleV2Backup(pages.slice(0,-1)), /backup_incomplete|chain_mismatch/);
    const content = assembleV2Backup(pages);
    assert.equal(content.sourceDigest,sha256(s.base.document));
    applyMigrations(restoredDb,'./apps/sites');
    await promoteVault(restoredDb,'independent-restore-owner',{dryRun:false},null,content.document);
    const restored = await openV2(restoredDb,'independent-restore-owner');
    assert.equal(sha256(restored.document),content.sourceDigest);
    assert.equal(restored.document.checkpoints['demo:large-qa'].snapshot.state.flags.largeQa.length,3_200_000);
  } finally { s.db.close(); restoredDb.close(); }
});
