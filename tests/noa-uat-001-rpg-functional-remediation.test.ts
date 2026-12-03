import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { stateReadV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const LOADED = join(process.cwd(), 'deploy', 'data', 'r1550-recovery', 'loaded.sqlite');
const DATA_OWNER = 'save481-recovery';
const CALLER = 'sites-repair-identity';
const CAMPAIGN = 'SAVE-481';
const WORLD = 'wl-main';
const SESSION = 'uat001-finalized';
const GENERATION = 7;

const makeDb = (source = null) => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-uat001-'));
  const path = join(dir, 'uat.sqlite');
  if (source) copyFileSync(source, path);
  const db = new D1Sqlite(path);
  if (!source) applyMigrations(db, SITES);
  return { db, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
};

const insertAuthority = async (db, overrides = {}) => {
  const at = '2026-12-03T00:00:00.000Z';
  const generation = overrides.generation ?? GENERATION;
  const pointerGeneration = overrides.pointerGeneration ?? generation;
  const state = Object.hasOwn(overrides, 'state') ? overrides.state : 'finalized';
  await db.prepare('INSERT OR REPLACE INTO noa_v3_head VALUES (?,?,?,?)')
    .bind(DATA_OWNER, generation, 1, JSON.stringify({ generation })).run();
  await db.prepare('INSERT OR REPLACE INTO noa_authority_pointer VALUES (?,?,?,?,?)')
    .bind(DATA_OWNER, 'v3', pointerGeneration, overrides.frozen ?? 1, at).run();
  if (state) {
    await db.prepare('INSERT OR REPLACE INTO noa_recovery_session VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(DATA_OWNER, SESSION, 'a'.repeat(64), '{}', state, 0, 0, 0, 0, at, state === 'finalized' ? at : null).run();
  }
};

const rpc = async (env, method, params = {}, user = CALLER) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (user !== null) headers['oai-authenticated-user-id'] = user;
  const response = await worker.fetch(new Request('https://sites.local/mcp', {
    method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  }), env, {});
  return await response.json();
};

const callTool = async (env, name, args = {}, user = CALLER) => {
  const json = await rpc(env, 'tools/call', { name, arguments: args }, user);
  return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
};

const authorityEnv = (db, overrides = {}) => ({
  DB: db,
  NOA_REPAIR_OWNER: CALLER,
  NOA_RECOVERY_MODE: overrides.mode ?? 'isolated',
  NOA_RECOVERY_OWNER: overrides.recoveryOwner ?? DATA_OWNER,
  NOA_MACHINE_SECRET: overrides.machineSecret ?? 'uat-machine-secret',
  NOA_ALLOW_LEGACY_GOVERNANCE: '0'
});

test('UAT-001 P0: recovery_unfreeze is discoverable through real MCP and only runs in isolated owner context', async () => {
  const { db, close } = makeDb();
  try {
    await insertAuthority(db);
    const env = authorityEnv(db);

    const listed = await rpc(env, 'tools/list');
    const tool = listed.result?.tools?.find((entry: any) => entry.name === 'recovery_unfreeze');
    assert.ok(tool, JSON.stringify(listed));
    assert.deepEqual(tool.inputSchema.required, []);
    assert.deepEqual(Object.keys(tool.inputSchema.properties), []);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, false);

    const wrongOwner = await callTool(env, 'recovery_unfreeze', {}, 'other-user');
    assert.equal(wrongOwner.ok, false, JSON.stringify(wrongOwner));
    assert.equal(wrongOwner.code, 'forbidden');

    const notIsolated = await callTool(authorityEnv(db, { mode: 'live' }), 'recovery_unfreeze');
    assert.equal(notIsolated.ok, false, JSON.stringify(notIsolated));
    assert.equal(notIsolated.code, 'recovery_not_allowed');

    const thaw = await callTool(env, 'recovery_unfreeze');
    assert.equal(thaw.ok, true, JSON.stringify(thaw));
    assert.equal(thaw.data.duplicate, false);
    assert.equal(thaw.data.sessionId, SESSION);
    assert.equal(thaw.data.authority.frozen, 0);
    assert.equal(thaw.data.generation, String(GENERATION));
    const pointer = await db.prepare('SELECT target,frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(pointer.frozen, 0);
    assert.equal(Number(pointer.v3_generation), GENERATION);
    const smoke = await db.prepare('SELECT started_at FROM noa_authority_smoke WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.ok(smoke?.started_at);

    const replay = await callTool(env, 'recovery_unfreeze');
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.data.duplicate, true);
    assert.equal(replay.data.startedAt, smoke.started_at);
    const smokeAgain = await db.prepare('SELECT started_at FROM noa_authority_smoke WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(smokeAgain.started_at, smoke.started_at);
  } finally { close(); }
});

test('INFRA-007B: isolated machine unfreeze uses existing credentials and records the audited operation', async () => {
  const { db, close } = makeDb();
  try {
    await insertAuthority(db);
    const env = authorityEnv(db);
    const call = async (runtime, key: string | null, args = {}, owner: string | null = null) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (key !== null) headers['x-noa-machine-key'] = key;
      if (owner !== null) headers['oai-authenticated-user-id'] = owner;
      const response = await worker.fetch(new Request('https://sites.local/api/maintenance', {
        method: 'POST', headers, body: JSON.stringify({ op: 'recovery_unfreeze', args })
      }), runtime, {});
      return { status: response.status, body: await response.json() };
    };
    const secret = env.NOA_MACHINE_SECRET;
    assert.equal((await call(env, null)).status, 403);
    assert.equal((await call(env, 'wrong')).status, 403);
    assert.equal((await call(env, secret, {}, 'other-user')).status, 403);
    assert.equal((await call({ ...env, NOA_REPAIR_OWNER: undefined }, secret)).status, 403);
    assert.equal((await call(authorityEnv(db, { mode: 'live' }), secret)).status, 403);
    assert.equal((await call(env, secret, { ownerId: 'other-owner' })).status, 400);
    const selectPointer = () => db.prepare('SELECT frozen,v3_generation FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal((await selectPointer()).frozen, 1);

    const thaw = await call(env, secret);
    assert.equal(thaw.status, 200, JSON.stringify(thaw));
    assert.equal(thaw.body.data.sessionId, SESSION);
    assert.equal((await selectPointer()).frozen, 0);
    assert.equal(Number((await selectPointer()).v3_generation), GENERATION);
    const smoke = await db.prepare('SELECT started_at FROM noa_authority_smoke WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(smoke.started_at, thaw.body.data.startedAt);
    const audit = await db.prepare('SELECT actor,ok FROM noa_recovery_audit WHERE owner_id=? AND op=?')
      .bind(DATA_OWNER, 'recovery_unfreeze').all();
    assert.deepEqual(audit.results.map(({ actor, ok }) => ({ actor, ok })), [{ actor: 'machine:noa-infra-003', ok: 1 }]);
  } finally { close(); }
});

test('UAT-001 P0: unfreeze rejects missing finalization and generation mismatch', async () => {
  const { db, close } = makeDb();
  try {
    await insertAuthority(db, { state: null });
    const env = authorityEnv(db);
    const missing = await callTool(env, 'recovery_unfreeze');
    assert.equal(missing.ok, false, JSON.stringify(missing));
    assert.equal(missing.code, 'recovery_not_finalized');

    await insertAuthority(db, { state: 'finalized', pointerGeneration: GENERATION + 1 });
    const mismatch = await callTool(env, 'recovery_unfreeze');
    assert.equal(mismatch.ok, false, JSON.stringify(mismatch));
    assert.equal(mismatch.code, 'recovery_generation_mismatch');
    const pointer = await db.prepare('SELECT frozen FROM noa_authority_pointer WHERE owner_id=?').bind(DATA_OWNER).first();
    assert.equal(pointer.frozen, 1);
  } finally { close(); }
});

test('UAT-002/003: real R1550 actors support collection paging, item reads and nested projection', async () => {
  const { db, close } = makeDb(LOADED);
  try {
    const args = { campaignId: CAMPAIGN, worldlineId: WORLD };
    const listed = await stateReadV3(db, DATA_OWNER, { ...args, section: 'actors' });
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.deepEqual(Object.keys(listed.data.actors).sort(), ['MEDUSA', 'xiao_yan']);

    const one = await stateReadV3(db, DATA_OWNER, {
      ...args, section: 'actors', itemKey: 'xiao_yan', paths: ['realm.stage', 'realm.exp']
    });
    assert.equal(one.ok, true, JSON.stringify(one));
    assert.deepEqual(Object.keys(one.data.actors), ['xiao_yan']);
    assert.equal(one.data.actors.xiao_yan.realm.stage, '斗圣');
    assert.equal(typeof one.data.actors.xiao_yan.realm.exp, 'number');

    const missing = await stateReadV3(db, DATA_OWNER, {
      ...args, section: 'actors', itemKey: 'xiao_yan', paths: ['__proto__.polluted']
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'invalid_arguments');

    const extension = await stateReadV3(db, DATA_OWNER, {
      ...args, section: 'extension', paths: ['business.skills.0.name', 'business.research.projects.AEGIS.name']
    });
    assert.equal(extension.ok, true, JSON.stringify(extension));
    assert.equal(typeof extension.data.extension.business.skills[0].name, 'string');
    assert.equal(extension.data.extension.business.research.projects.AEGIS.name, '神盾·不动如山');

    const listedSchema = await rpc(authorityEnv(db), 'tools/list');
    const stateTool = listedSchema.result.tools.find((entry: any) => entry.name === 'state_read');
    assert.equal(typeof stateTool.inputSchema.properties.itemKey.type, 'string');
    assert.equal(typeof stateTool.inputSchema.properties.entityId.type, 'string');
  } finally { close(); }
});

test('UAT-005: chunked real R1550 working slices read without service_error and stay bounded', async () => {
  const { db, close } = makeDb(LOADED);
  try {
    const args = { campaignId: CAMPAIGN, worldlineId: WORLD };
    const scene = await stateReadV3(db, DATA_OWNER, { ...args, section: 'scene' });
    assert.equal(scene.ok, true, JSON.stringify(scene));
    assert.equal(typeof scene.data.scene, 'string');

    const events = await stateReadV3(db, DATA_OWNER, { ...args, section: 'pendingEvents' });
    assert.equal(events.ok, true, JSON.stringify(events));
    assert.ok(Array.isArray(events.data.pendingEvents));
    assert.ok(events.data.pendingEvents.length > 0);
    assert.ok(events.data.nextCursor);

    const history = await stateReadV3(db, DATA_OWNER, { ...args, section: 'pendingHistory' });
    assert.equal(history.ok, true, JSON.stringify(history));
    assert.ok(Array.isArray(history.data.pendingHistory));
    assert.ok(history.data.pendingHistory.length > 0);

    const party = await stateReadV3(db, DATA_OWNER, { ...args, section: 'party' });
    assert.equal(party.ok, true, JSON.stringify(party));
    assert.equal(party.data.party.id, 'CENTRAL-EXPEDITION');
  } finally { close(); }
});
