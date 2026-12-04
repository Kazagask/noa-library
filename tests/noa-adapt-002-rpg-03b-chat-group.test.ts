// RPG-03B Chat Group Business Modeling — fixture-level Golden Acceptance.
// Read-only against the R1550 backup; all writes go to an isolated temp SQLite.
// Historical evidence, Ground Truth and formal archives are never touched.
//
// These 8 cases were kept from the original fix commit and adjusted to the
// remediation semantics: trusted viewer resolution (no caller-supplied map),
// confirmed-vs-pending member split, group-scoped member ids, and ambiguous
// identity handling. End-to-end Worker coverage lives in
// tests/noa-adapt-002-rpg-03b-remediation.test.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { promoteV3AndActivate, memoryRecallV3, memoryTraverseV3, extensionBusinessStatements } from '../apps/sites/src/storage-v3.js';
import { deriveChatGroupExtension } from '../apps/sites/src/world-extension-chat-group.js';

const ROOT = process.cwd();
const BACKUP = join(ROOT, 'backups', 'R1550', 'noa-library-backup.json');
const BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const OWNER = 'QA-RPG03B-LOCAL';
const SCOPE = { campaignId: 'QA-R1550', worldlineId: 'wl-qa' };
const FROM = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
const GROUP = '诸天万界聊天群';
const GROUP_ALIAS = '一群';
const TANJIRO = '灶门炭治郎';
const TANJIRO_EVENT = 'MULTIVERSE-GROUP-1-TANJIRO-01';
const RELATION = 'rel-GROUP-RESEARCH-SHARE-01-0';

function rewriteScope(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => rewriteScope(item, seen));
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'historicalSourceScope' || key === 'sourceRef' || key === 'source') { out[key] = child; continue; }
    if (key === 'campaignId' && child === FROM.campaignId) out[key] = SCOPE.campaignId;
    else if (key === 'worldlineId' && child === FROM.worldlineId) out[key] = SCOPE.worldlineId;
    else out[key] = rewriteScope(child, seen);
  }
  return out;
}

function buildDocument(mutate = null) {
  const raw = readFileSync(BACKUP, 'utf8');
  const backup = JSON.parse(raw);
  assert.equal(createHash('sha256').update(raw).digest('hex'), BACKUP_SHA256, 'R1550 backup hash changed');
  const doc = structuredClone(backup.document);
  const line = doc.campaigns[FROM.campaignId].lines[FROM.worldlineId];
  line.working = { ...(line.working ?? {}), playerViewer: 'xiao_yan' };
  const alt = structuredClone(line);
  alt.entities = []; alt.relations = []; alt.episodes = [];
  alt.working = { ...(alt.working ?? {}), pendingEvents: [], scene: 'QA-ALT-EMPTY', playerViewer: 'person.player' };
  doc.campaigns = { [SCOPE.campaignId]: { ...doc.campaigns[FROM.campaignId], lines: { [SCOPE.worldlineId]: line, 'wl-qa-alt': alt } } };
  doc.active = { ...SCOPE };
  if (doc.campaignPersonas?.[FROM.campaignId]) doc.campaignPersonas = { [SCOPE.campaignId]: doc.campaignPersonas[FROM.campaignId] };
  doc.events = (doc.events ?? []).map(event => ({ ...event, historicalSourceScope: FROM }));
  const receipts = {};
  for (const [key, value] of Object.entries(doc.receipts ?? {})) {
    receipts[key.startsWith(`${FROM.campaignId}:${FROM.worldlineId}:`)
      ? key.replace(`${FROM.campaignId}:${FROM.worldlineId}:`, `${SCOPE.campaignId}:${SCOPE.worldlineId}:`) : key] = value;
  }
  doc.receipts = receipts;
  const transformed = rewriteScope(doc);
  if (mutate) mutate(transformed);
  return transformed;
}

async function setup(mutate = null) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-rpg03b-chat-group-'));
  const db = new D1Sqlite(join(dir, 'rpg03b.sqlite'));
  applyMigrations(db, join(ROOT, 'apps', 'sites'));
  const document = buildDocument(mutate);
  const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: 1, sourceVersion: 'QA-RPG03B' });
  assert.equal(activated.ok, true, `promote failed: ${JSON.stringify(activated)}`);
  return { db, document, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const recall = (db, query, viewer = 'person.player') => memoryRecallV3(db, OWNER,
  { ...SCOPE, query, viewer, limit: 20, maxBytes: 4000 }, { allowGM: viewer === 'gm' });

const traverse = (db, start, viewer = 'person.player', hops = 1) => memoryTraverseV3(db, OWNER,
  { ...SCOPE, start, viewer, hops, maxBytes: 4000 }, { allowGM: viewer === 'gm' });

const groupObject = () => deriveChatGroupExtension(buildDocument(), SCOPE).objects.find(item => item.objectType === 'chat_group');
const rowsOf = result => (Array.isArray(result) ? result : (result?.results ?? []));

// GA-01 / GA-02 -----------------------------------------------------------
test('GA-01/02: exact group name and sourced alias resolve to the same stable business object', async () => {
  const s = await setup();
  try {
    const byName = await recall(s.db, GROUP);
    const byAlias = await recall(s.db, GROUP_ALIAS);
    assert.equal(byName.ok, true);
    assert.equal(byAlias.ok, true);
    const nameHit = byName.data.hits.find(hit => hit.kind === 'extension' && hit.id.startsWith('biz-chat-group-'));
    const aliasHit = byAlias.data.hits.find(hit => hit.kind === 'extension' && hit.id.startsWith('biz-chat-group-'));
    assert.ok(nameHit, `group not found by name: ${JSON.stringify(byName.data.hits)}`);
    assert.ok(aliasHit, `group not found by alias: ${JSON.stringify(byAlias.data.hits)}`);
    assert.equal(aliasHit.id, nameHit.id, 'alias must resolve to the same object identity');
    assert.equal(nameHit.title, GROUP);
    assert.equal(nameHit.sourceRef.sourceEventId, 'GROUP-RESEARCH-SHARE-01');
    const family = `extension:${SCOPE.campaignId}:${SCOPE.worldlineId}`;
    const docRow = rowsOf(await s.db.prepare('SELECT slot,body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
      .bind(OWNER, family, nameHit.id).all())[0];
    assert.ok(docRow, `extension doc missing for ${nameHit.id}`);
    const object = JSON.parse(docRow.body);
    assert.equal(object.sourceRef.relationId, RELATION);
    assert.equal(object.derived, true);
    assert.equal(object.authoritativeEntityId, 'MISSING', 'must not claim a Core Entity id');
    assert.ok(object.aliases.includes(GROUP_ALIAS));
    assert.ok(object.legacyIds.includes('biz-chat-group-7281080cd918'), 'old derived id stays resolvable');
  } finally { s.close(); }
});

// GA-03 / GA-04 -----------------------------------------------------------
test('GA-03/04: member reverse lookup and member role facts are returned from authoritative data', async () => {
  const s = await setup();
  try {
    const memberHit = (await recall(s.db, '韩立')).data.hits.find(hit =>
      hit.kind === 'extension' && hit.id.startsWith('biz-member-'));
    assert.ok(memberHit, 'member reference not found');
    assert.match(memberHit.text, /诸天万界聊天群/);
    assert.match(memberHit.text, /restored_member/);

    const groupHit = (await recall(s.db, GROUP)).data.hits.find(hit => hit.id.startsWith('biz-chat-group-'));
    assert.match(groupHit.text, /已确认成员\(6\)/);
    assert.match(groupHit.text, /投影成员\(7\)/);
    assert.match(groupHit.text, /待确认\(1\): 灶门炭治郎/);
    assert.match(groupHit.text, /韩立、方源、叶凡、五条悟、两面宿傩、澪/);
    assert.match(groupHit.text, /member_list_complete=false/);
    assert.match(groupHit.text, new RegExp(TANJIRO_EVENT));

    const gm = await memoryRecallV3(s.db, OWNER, { ...SCOPE, query: GROUP, viewer: 'gm', limit: 20, maxBytes: 4000 }, { allowGM: true });
    assert.equal(gm.ok, true);
    const gmHit = gm.data.hits.find(hit => hit.id.startsWith('biz-chat-group-'));
    assert.ok(gmHit, 'GM must be able to recall the group object');
    const family = `extension:${SCOPE.campaignId}:${SCOPE.worldlineId}`;
    const gmDocRow = rowsOf(await s.db.prepare('SELECT slot,body FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?')
      .bind(OWNER, family, gmHit.id).all())[0];
    const doc = JSON.parse(gmDocRow.body);
    assert.equal(doc.groupRole.value, '诸天万界聊天群管理员');
    assert.equal(doc.groupRole.holder, '诺娅');
    assert.match(doc.groupRole.sourceRef.path, /campaignPersonas\.QA-R1550\.parts\.importedProfile\.group_role/);
  } finally { s.close(); }
});

// GA-05 -------------------------------------------------------------------
test('GA-05: traverse from the group reaches confirmed member objects with provenance', async () => {
  const s = await setup();
  try {
    const id = groupObject().id;
    const t = await traverse(s.db, id, 'person.player', 1);
    assert.equal(t.ok, true, JSON.stringify(t));
    const memberNodes = t.data.nodes.filter(node => node.id.startsWith('biz-member-'));
    assert.equal(memberNodes.length, 6, `expected six confirmed members: ${JSON.stringify(t.data.nodes)}`);
    const pending = deriveChatGroupExtension(buildDocument(), SCOPE).objects
      .find(item => item.objectType === 'person_reference' && item.name === TANJIRO);
    assert.ok(!t.data.nodes.some(node => node.id === pending.id), 'pending member must not be a fact node');
    const memberEdges = t.data.edges.filter(edge => edge.derived && edge.sourceRef);
    assert.ok(memberEdges.length >= 5, 'derived member edges must carry sourceRef');
    assert.ok(memberEdges.every(edge => edge.to.startsWith('biz-member-')), 'endpoints must be canonical business ids');
    assert.match(memberEdges[0].sourceRef.sourcePath, /state\.extension\.sourceState\.chat_group\.restored_members/);
  } finally { s.close(); }
});

// GA-06 -------------------------------------------------------------------
test('GA-06: identity is resolved from authority; caller maps and forged viewers fail closed', async () => {
  const s = await setup();
  try {
    const baseline = await recall(s.db, GROUP);
    assert.ok(baseline.data.hits.some(hit => hit.id.startsWith('biz-chat-group-')), 'player binding resolves');

    const forbidden = await recall(s.db, GROUP, 'ghost');
    assert.equal(forbidden.ok, false, 'unknown viewer must be rejected');
    assert.equal(forbidden.code, 'permission_denied');

    const wildcard = await memoryRecallV3(s.db, OWNER,
      { ...SCOPE, query: GROUP, viewer: 'person.player', limit: 20, maxBytes: 4000 },
      { allowGM: false, viewerIdentityMap: { 'person.player': ['*'] } });
    assert.equal(wildcard.ok, true);
    assert.equal(wildcard.data.hits.length, baseline.data.hits.length, 'a policy map must not widen the result');

    const outOfScope = await memoryRecallV3(s.db, OWNER,
      { ...SCOPE, query: GROUP, viewer: 'person.player', limit: 20, maxBytes: 4000 },
      { allowGM: false, viewerIdentityMap: { 'person.player': ['萧炎'] } });
    assert.equal(outOfScope.data.hits.length, baseline.data.hits.length, 'a policy map must not add identities');

    const unmappedTraverse = await memoryTraverseV3(s.db, OWNER,
      { ...SCOPE, start: 'xiao_yan', viewer: 'ghost', hops: 2, maxBytes: 4000 }, { allowGM: false });
    assert.equal(unmappedTraverse.ok, false);
    assert.equal(unmappedTraverse.code, 'permission_denied');
  } finally { s.close(); }
});

// GA-07 / GA-08 -----------------------------------------------------------
test('GA-07/08: GM sees full facts while the 7/6 projection divergence is preserved', async () => {
  const s = await setup();
  try {
    const object = groupObject();
    assert.equal(object.members.projected.length, 7);
    assert.equal(object.members.confirmed.length, 6);
    assert.equal(object.members.complete, false);
    assert.equal(object.members.confirmedComplete, false);
    assert.deepEqual(object.members.pending, [TANJIRO]);
    const pending = object.members.pendingEvents.find(event => event.id === TANJIRO_EVENT);
    assert.ok(pending, 'pending event must be preserved');
    assert.equal(pending.status, 'joined');
    assert.equal(pending.sourceEventId, 'LI-FEIYU-TANJIRO-COUNCIL-01');
    assert.equal(pending.restoredMembers.length, 7);

    const gm = await memoryRecallV3(s.db, OWNER, { ...SCOPE, query: GROUP, viewer: 'gm', includeL3: true, limit: 20, maxBytes: 4000 }, { allowGM: true });
    const gmHit = gm.data.hits.find(hit => hit.id.startsWith('biz-chat-group-'));
    assert.match(gmHit.text, new RegExp(TANJIRO_EVENT));
    assert.doesNotMatch(gmHit.text, /群总数\s*[=:]\s*\d/, 'must not assert a group count');
  } finally { s.close(); }
});

// GA-09 -------------------------------------------------------------------
test('GA-09: rename preserves stable id and historical name remains resolvable', async () => {
  const original = groupObject();
  const renamed = deriveChatGroupExtension(buildDocument(doc => {
    const line = doc.campaigns[SCOPE.campaignId].lines[SCOPE.worldlineId];
    line.state.extension.business.chat_group.name = '诸天万界聊天群（新名）';
    line.state.extension.sourceState.chat_group.name = '诸天万界聊天群（新名）';
    line.state.extension.business.chat_group.relation_id = RELATION;
  }), SCOPE).objects.find(item => item.objectType === 'chat_group');
  assert.equal(renamed.id, original.id, 'business id must not depend on display name');
  assert.equal(renamed.authoritativeEntityId, 'MISSING');

  const s = await setup(doc => {
    const line = doc.campaigns[SCOPE.campaignId].lines[SCOPE.worldlineId];
    line.state.extension.business.chat_group.name = '诸天万界聊天群（新名）';
    line.state.extension.sourceState.chat_group.name = '诸天万界聊天群（新名）';
    line.state.extension.business.chat_group.relation_id = RELATION;
  });
  try {
    const hit = (await recall(s.db, GROUP)).data.hits.find(item => item.id.startsWith('biz-chat-group-'));
    assert.ok(hit, 'historical name must still resolve after rename');
    assert.equal(hit.id, original.id);
  } finally { s.close(); }
});

// GA-10 -------------------------------------------------------------------
test('GA-10: repeated normalization is idempotent with stable sourceRefs', async () => {
  const s = await setup();
  try {
    const derived = deriveChatGroupExtension(s.document, SCOPE);
    const family = `extension:${SCOPE.campaignId}:${SCOPE.worldlineId}`;
    await s.db.batch(extensionBusinessStatements(s.db, OWNER, SCOPE.campaignId, SCOPE.worldlineId, derived));
    const first = rowsOf(await s.db.prepare('SELECT slot,body,digest FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(OWNER, family).all());
    await s.db.batch(extensionBusinessStatements(s.db, OWNER, SCOPE.campaignId, SCOPE.worldlineId, derived));
    const second = rowsOf(await s.db.prepare('SELECT slot,body,digest FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(OWNER, family).all());
    assert.equal(second.length, first.length, 'no duplicate business objects');
    assert.deepEqual(second.map(row => row.slot).sort(), first.map(row => row.slot).sort());
    assert.deepEqual(second.map(row => row.digest).sort(), first.map(row => row.digest).sort());
    const aliasRows = rowsOf(await s.db.prepare('SELECT index_key FROM noa_v3_component_index WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND index_name=?')
      .bind(OWNER, SCOPE.campaignId, SCOPE.worldlineId, 'memory.alias').all());
    assert.equal(new Set(aliasRows.map(row => row.index_key)).size, aliasRows.length, 'no duplicate aliases');
  } finally { s.close(); }
});

// Scope isolation ---------------------------------------------------------
test('GA-11: a worldline without a resolvable anchor is ambiguous, not a guessed group', async () => {
  const s = await setup();
  try {
    const alt = await memoryRecallV3(s.db, OWNER,
      { campaignId: SCOPE.campaignId, worldlineId: 'wl-qa-alt', query: GROUP, viewer: 'gm', limit: 20, maxBytes: 4000 },
      { allowGM: true });
    assert.equal(alt.ok, true);
    assert.equal(alt.data.hits.length, 0, 'ambiguous identity is not exposed as a group');

    const family = `extension:${SCOPE.campaignId}:wl-qa-alt`;
    const docs = rowsOf(await s.db.prepare('SELECT slot,body FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(OWNER, family).all())
      .map(row => JSON.parse(row.body));
    assert.equal(docs.length, 1, 'only the ambiguity record is materialized');
    assert.equal(docs[0].objectType, 'chat_group_identity_ambiguity');
    assert.equal(docs[0].requiresGmDecision, true);
    assert.equal(docs[0].identityStatus, 'AMBIGUOUS');
    assert.equal(docs.filter(doc => doc.objectType === 'person_reference').length, 0);
  } finally { s.close(); }
});
