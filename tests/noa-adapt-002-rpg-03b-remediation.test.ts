// RPG-03B remediation — Golden Acceptance through the real Worker dispatch.
//
// Every identity/permission assertion goes Worker -> executeTool -> policy ->
// storage/adapter -> recall/traverse. Tests never inject viewerIdentityMap or
// any other production-only authorization field.
//
// Real data: R1550 backup (12 entities / 41 relations / 614 episodes).
// Synthetic scope only: a second group and an alternate worldline are
// constructed from real documents and are labelled as such in the report.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import { legacyChatGroupId } from '../apps/sites/src/world-extension-chat-group.js';
import worker from '../apps/sites/src/worker.js';

const ROOT = process.cwd();
const BACKUP = join(ROOT, 'backups', 'R1550', 'noa-library-backup.json');
const BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const OWNER = 'rpg03b-remediation';
const CAMPAIGN = 'RPG03B-REM';
const WORLDLINE = 'wl-qa';
const VAULT_OWNER = OWNER;
const FROM = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
const GROUP = '诸天万界聊天群';
const GROUP_ALIAS = '一群';
const GROUP_B = '诸天万界聊天群·二群';
const GROUP_B_ID = 'GROUP-B-01';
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
    if (key === 'campaignId' && child === FROM.campaignId) out[key] = CAMPAIGN;
    else if (key === 'worldlineId' && child === FROM.worldlineId) out[key] = WORLDLINE;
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
  line.manifest = { ...line.manifest, id: CAMPAIGN };
  line.state = { ...line.state, docId: CAMPAIGN };
  const alt = structuredClone(line);
  alt.entities = []; alt.relations = []; alt.episodes = [];
  alt.working = { ...(alt.working ?? {}), pendingEvents: [], scene: 'QA-ALT-EMPTY', playerViewer: 'person.player' };
  alt.manifest = { ...alt.manifest, id: CAMPAIGN };
  doc.campaigns = { [CAMPAIGN]: { ...doc.campaigns[FROM.campaignId], lines: { [WORLDLINE]: line, 'wl-qa-alt': alt } } };
  doc.active = { campaignId: CAMPAIGN, worldlineId: WORLDLINE };
  if (doc.campaignPersonas?.[FROM.campaignId]) doc.campaignPersonas = { [CAMPAIGN]: doc.campaignPersonas[FROM.campaignId] };
  doc.events = (doc.events ?? []).map(event => ({ ...event, historicalSourceScope: FROM }));
  const receipts = {};
  for (const [key, value] of Object.entries(doc.receipts ?? {})) {
    receipts[key.startsWith(`${FROM.campaignId}:${FROM.worldlineId}:`)
      ? key.replace(`${FROM.campaignId}:${FROM.worldlineId}:`, `${CAMPAIGN}:${WORLDLINE}:`) : key] = value;
  }
  doc.receipts = receipts;
  const transformed = rewriteScope(doc);
  if (mutate) mutate(transformed);
  return transformed;
}

async function setup(mutate = null) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-rpg03b-remediation-'));
  const db = new D1Sqlite(join(dir, 'remediation.sqlite'));
  applyMigrations(db, join(ROOT, 'apps', 'sites'));
  const document = buildDocument(mutate);
  const activated = await promoteV3AndActivate(db, VAULT_OWNER, document, { frozen: 0, sourceVersion: 'QA-RPG03B-REM' });
  assert.equal(activated.ok, true, `promote failed: ${JSON.stringify(activated)}`);
  const gmEnv = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  const playerEnv = { DB: db, NOA_REPAIR_OWNER: 'not-the-owner', NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name, args = {}, { gm = false, owner = OWNER } = {}) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, gm ? gmEnv : playerEnv, {});
    const json = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  return {
    db, document, call,
    gm: (name, args) => call(name, args, { gm: true }),
    player: (name, args, owner) => call(name, args, { gm: false, owner }),
    revision: async (worldline = WORLDLINE) => (await db.prepare(
      'SELECT revision FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?'
    ).bind(VAULT_OWNER, CAMPAIGN, worldline).first())?.revision,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const rowsOf = result => (Array.isArray(result) ? result : (result?.results ?? []));
const extensionDocs = async (db, worldline = WORLDLINE) => rowsOf(await db.prepare(
  'SELECT slot,body FROM noa_v3_doc WHERE owner_id=? AND family=? ORDER BY slot'
).bind(VAULT_OWNER, `extension:${CAMPAIGN}:${worldline}`).all()).map(row => ({ slot: row.slot, ...JSON.parse(row.body) }));

async function commitExtension(s, patch, key) {
  const revision = await s.revision();
  const result = await s.gm('event_commit', {
    campaignId: CAMPAIGN, worldlineId: WORLDLINE,
    eventId: `EVT-${key}`, expectedRevision: revision, idempotencyKey: key,
    statePatch: { extension: { business: { chat_group: patch } } }
  });
  assert.equal(result.ok, true, `event_commit failed: ${JSON.stringify(result)}`);
  return result;
}

function groupOf(docs, name = GROUP) {
  return docs.find(doc => doc.objectType === 'chat_group' && doc.name === name);
}

function membersOf(docs, groupId) {
  return docs.filter(doc => doc.objectType === 'person_reference' && doc.groupId === groupId);
}

// GA-01 --------------------------------------------------------------------
test('GA-01 production Worker recall resolves the group for the authenticated player', async () => {
  const s = await setup();
  try {
    const byName = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, limit: 20 });
    assert.equal(byName.ok, true, JSON.stringify(byName));
    const hit = byName.data.hits.find(item => item.id.startsWith('biz-chat-group-'));
    assert.ok(hit, `group not found: ${JSON.stringify(byName.data.hits)}`);
    assert.equal(hit.title, GROUP);
    assert.equal(hit.sourceRef.sourceEventId, 'GROUP-RESEARCH-SHARE-01');
    assert.equal(byName.data.coverage.viewer, 'xiao_yan', 'viewer must resolve from working.playerViewer');

    const legacy = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, viewer: 'person.player', limit: 20 });
    assert.equal(legacy.ok, true);
    assert.ok(legacy.data.hits.some(item => item.id.startsWith('biz-chat-group-')), 'legacy placeholder must map to the same player');

    const oldId = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: legacyChatGroupId(CAMPAIGN, WORLDLINE), limit: 20 });
    assert.ok(oldId.data.hits.some(item => item.id === hit.id), 'pre-remediation id must resolve to the new object');
  } finally { s.close(); }
});

// GA-02 --------------------------------------------------------------------
test('GA-02 a client cannot forge a narrative viewer', async () => {
  const s = await setup();
  try {
    for (const viewer of ['五条悟', '两面宿傩', 'ghost']) {
      const recall = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, viewer, limit: 20 });
      assert.equal(recall.ok, false, `forged viewer ${viewer} must be rejected`);
      assert.equal(recall.code, 'permission_denied');
      const traverse = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: 'xiao_yan', viewer, hops: 2 });
      assert.equal(traverse.ok, false, `forged traverse viewer ${viewer} must be rejected`);
      assert.equal(traverse.code, 'permission_denied');
    }
    const gmEscalation = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, viewer: 'gm', limit: 20 });
    assert.equal(gmEscalation.ok, false, 'a player cannot claim GM');
    assert.equal(gmEscalation.code, 'permission_denied');
    const gmImpersonation = await s.gm('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, viewer: '五条悟', limit: 20 });
    assert.equal(gmImpersonation.ok, true, 'GM perspective selection is an explicit GM capability');
  } finally { s.close(); }
});

// GA-03 --------------------------------------------------------------------
test('GA-03 a client-supplied identity map is not part of the tool contract', async () => {
  const s = await setup();
  try {
    const result = await s.player('memory_recall', {
      campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, limit: 20,
      viewerIdentityMap: { 'person.player': ['五条悟'] }
    });
    assert.equal(result.ok, false, 'unknown authorization fields must be rejected by the strict schema');
    assert.equal(result.code, 'invalid_arguments');
  } finally { s.close(); }
});

// GA-04 --------------------------------------------------------------------
test('GA-04 another authenticated player cannot read this vault', async () => {
  const s = await setup();
  try {
    const result = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, limit: 20 }, 'other-player');
    assert.equal(result.ok, false, 'a different owner must not reach the vault');
    assert.notEqual(result.code, undefined);
  } finally { s.close(); }
});

// GA-05 --------------------------------------------------------------------
test('GA-05 a viewer valid in one worldline is rejected in another', async () => {
  const s = await setup();
  try {
    const alt = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: 'wl-qa-alt', query: GROUP, viewer: 'xiao_yan', limit: 20 });
    assert.equal(alt.ok, false, 'cross-worldline identity must fail closed');
    assert.equal(alt.code, 'permission_denied');
    const altDefault = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: 'wl-qa-alt', query: GROUP, limit: 20 });
    assert.equal(altDefault.ok, true);
    assert.equal(altDefault.data.hits.length, 0, 'alt worldline has no visible group');
  } finally { s.close(); }
});

// GA-06 --------------------------------------------------------------------
test('GA-06 a pending member never becomes a fact relation', async () => {
  const s = await setup();
  try {
    const docs = await extensionDocs(s.db);
    const group = groupOf(docs);
    assert.equal(group.members.confirmed.length, 6);
    assert.equal(group.members.projected.length, 7);
    assert.deepEqual(group.members.pending, [TANJIRO]);
    assert.ok(group.members.pendingEvents.some(event => event.id === TANJIRO_EVENT));
    const pendingRelations = docs.filter(doc => doc.predicate === 'restored_member' && doc.membership === 'pending');
    assert.equal(pendingRelations.length, 1);
    assert.equal(pendingRelations[0].epistemic, 'pending');
    assert.equal(pendingRelations[0].status, 'pending');

    const traverse = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: group.id, hops: 1, maxBytes: 4000 });
    assert.equal(traverse.ok, true, JSON.stringify(traverse));
    const nodeIds = new Set(traverse.data.nodes.map(node => node.id));
    const memberIds = new Set(membersOf(docs, group.id).map(doc => doc.id));
    const pendingId = membersOf(docs, group.id).find(doc => doc.name === TANJIRO).id;
    assert.ok(!nodeIds.has(pendingId), 'pending member must not appear as a fact node');
    assert.equal([...nodeIds].filter(id => memberIds.has(id)).length, 6, 'six confirmed members are reachable');
    assert.equal(traverse.data.edges.filter(edge => edge.to === pendingId).length, 0);
  } finally { s.close(); }
});

// GA-07 --------------------------------------------------------------------
test('GA-07 confirming a pending member turns it into a fact', async () => {
  const s = await setup();
  try {
    const before = groupOf(await extensionDocs(s.db));
    const confirmed = [...before.members.confirmed, TANJIRO];
    await commitExtension(s, { confirmed_members: confirmed }, 'CONFIRM-TANJIRO-01');

    const docs = await extensionDocs(s.db);
    const group = groupOf(docs);
    assert.equal(group.id, before.id, 'identity must not change on confirmation');
    assert.equal(group.members.confirmed.length, 7);
    assert.equal(group.members.pending.length, 0);
    const tanjiro = docs.find(doc => doc.objectType === 'person_reference' && doc.name === TANJIRO && doc.groupId === group.id);
    assert.equal(tanjiro.membership, 'confirmed');
    assert.equal(tanjiro.status, 'active');
    const relation = docs.find(doc => doc.object === tanjiro.id && doc.predicate === 'restored_member');
    assert.equal(relation.epistemic, 'fact');
    assert.equal(relation.status, 'active');

    const traverse = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: group.id, hops: 1, maxBytes: 4000 });
    assert.ok(traverse.data.nodes.some(node => node.id === tanjiro.id), 'confirmed member is reachable');
  } finally { s.close(); }
});

// GA-08 --------------------------------------------------------------------
test('GA-08 rejecting a pending member leaves no fact relation', async () => {
  const s = await setup();
  try {
    const before = groupOf(await extensionDocs(s.db));
    const projected = before.members.projected.filter(name => name !== TANJIRO);
    await commitExtension(s, { restored_members: projected, rejected_members: [TANJIRO] }, 'REJECT-TANJIRO-01');

    const docs = await extensionDocs(s.db);
    const group = groupOf(docs);
    assert.equal(group.id, before.id);
    assert.equal(group.members.confirmed.length, 6);
    assert.equal(group.members.projected.length, 6);
    assert.equal(group.members.pending.length, 0);
    assert.equal(docs.filter(doc => doc.objectType === 'person_reference' && doc.name === TANJIRO).length, 0);
    assert.equal(docs.filter(doc => doc.predicate === 'restored_member' && doc.membership === 'pending').length, 0);
  } finally { s.close(); }
});

// GA-09 --------------------------------------------------------------------
test('GA-09 removing a member deletes the stale derived object and edge', async () => {
  const s = await setup();
  try {
    const before = groupOf(await extensionDocs(s.db));
    const removed = before.members.confirmed[0];
    const projected = before.members.projected.filter(name => name !== removed);
    await commitExtension(s, { restored_members: projected, rejected_members: [removed] }, 'REMOVE-MEMBER-01');

    const docs = await extensionDocs(s.db);
    const group = groupOf(docs);
    assert.equal(group.members.confirmed.includes(removed), false);
    assert.equal(docs.filter(doc => doc.objectType === 'person_reference' && doc.name === removed).length, 0);

    const traverse = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: group.id, hops: 1, maxBytes: 4000 });
    assert.equal(traverse.ok, true);
    const names = new Set(docs.filter(doc => doc.objectType === 'person_reference').map(doc => doc.name));
    assert.equal(names.has(removed), false, 'removed member must not survive in the derived graph');
    assert.equal(group.members.confirmed.length, 5);
  } finally { s.close(); }
});

// GA-10 --------------------------------------------------------------------
test('GA-10 an already-migrated vault still refreshes its derived indexes', async () => {
  const s = await setup();
  try {
    const family = `extension:${CAMPAIGN}:${WORLDLINE}`;
    await s.db.batch([
      s.db.prepare('DELETE FROM noa_v3_doc WHERE owner_id=? AND family=?').bind(VAULT_OWNER, family),
      s.db.prepare("DELETE FROM noa_v3_component_index WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND component_type='extension'").bind(VAULT_OWNER, CAMPAIGN, WORLDLINE),
      s.db.prepare("DELETE FROM noa_v3_adjacency WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND relation_id LIKE 'extrel-%'").bind(VAULT_OWNER, CAMPAIGN, WORLDLINE)
    ]);
    assert.equal((await extensionDocs(s.db)).length, 0, 'fixture starts without derived docs');

    const again = await promoteV3AndActivate(s.db, VAULT_OWNER, s.document, { frozen: 0 });
    assert.equal(again.alreadyActive, true, 'migration must early-return');
    const restored = await extensionDocs(s.db);
    assert.ok(restored.some(doc => doc.objectType === 'chat_group'), 'promote early return must still refresh the extension');

    const toolRefresh = await s.gm('extension_refresh', { campaignId: CAMPAIGN, worldlineId: WORLDLINE });
    assert.equal(toolRefresh.ok, true, JSON.stringify(toolRefresh));
    assert.equal(toolRefresh.data.groups, 1);
  } finally { s.close(); }
});

// GA-11 --------------------------------------------------------------------
test('GA-11 two groups in one worldline keep independent identities and members', async () => {
  const s = await setup(doc => {
    const line = doc.campaigns[CAMPAIGN].lines[WORLDLINE];
    const legacy = structuredClone(line.state.extension.business.chat_group);
    line.state.extension.business.chat_groups = [
      { ...legacy, relation_id: RELATION },
      {
        group_id: GROUP_B_ID,
        name: GROUP_B,
        group_alias: '二群',
        restored_members: ['韩立', '叶凡'],
        confirmed_members: ['韩立', '叶凡'],
        member_list_complete: true,
        capabilities: ['信息交流'],
        prohibited: []
      }
    ];
    delete line.state.extension.business.chat_group;
    line.relations.push({
      id: 'rel-GROUP-B-SHARE-01-0',
      subject: 'xiao_yan',
      object: GROUP_B,
      predicate: 'shared_nonconfidential_summary_with',
      epistemic: 'fact',
      status: 'active',
      knownBy: ['xiao_yan', '韩立', '叶凡'],
      campaignId: CAMPAIGN,
      worldlineId: WORLDLINE,
      sourceEventId: 'GROUP-B-SHARE-01'
    });
  });
  try {
    const docs = await extensionDocs(s.db);
    const a = groupOf(docs, GROUP);
    const b = groupOf(docs, GROUP_B);
    assert.ok(a && b);
    assert.notEqual(a.id, b.id, 'two groups must not share an identity');
    assert.equal(b.identitySource, 'group_id');
    assert.equal(a.identitySource, 'relation_id');

    const aMembers = membersOf(docs, a.id);
    const bMembers = membersOf(docs, b.id);
    assert.equal(aMembers.filter(m => m.membership === 'confirmed').length, 6);
    assert.equal(aMembers.length, 7, 'one projected member is pending in group A');
    assert.equal(bMembers.length, 2);
    const intersection = aMembers.map(m => m.id).filter(id => bMembers.some(m => m.id === id));
    assert.deepEqual(intersection, [], 'member objects are group-scoped');

    const ta = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: a.id, hops: 1, maxBytes: 4000 });
    const tb = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: b.id, hops: 1, maxBytes: 4000 });
    const aNodes = new Set(ta.data.nodes.map(n => n.id));
    const bNodes = new Set(tb.data.nodes.map(n => n.id));
    assert.ok(bMembers.every(m => bNodes.has(m.id)));
    assert.ok(bMembers.every(m => !aNodes.has(m.id)), 'group B members must not leak into group A');

    const aliasA = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP_ALIAS, limit: 20 });
    const aliasB = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: '二群', limit: 20 });
    assert.ok(aliasA.data.hits.some(h => h.id === a.id));
    assert.ok(aliasB.data.hits.some(h => h.id === b.id));
    assert.ok(!aliasB.data.hits.some(h => h.id === a.id), 'alias must not merge the two groups');
  } finally { s.close(); }
});

// GA-12 --------------------------------------------------------------------
test('GA-12 renaming a group keeps its id and resolves the historical name', async () => {
  const s = await setup();
  try {
    const before = groupOf(await extensionDocs(s.db));
    await commitExtension(s, { name: '诸天万界聊天群·改名后', relation_id: RELATION }, 'RENAME-GROUP-01');
    const after = (await extensionDocs(s.db)).find(doc => doc.objectType === 'chat_group' && doc.id === before.id);
    assert.equal(after.id, before.id, 'rename must not change the business id');
    assert.equal(after.name, '诸天万界聊天群·改名后');
    assert.ok(after.historicalNames.includes(GROUP));
    assert.ok(after.aliases.includes(GROUP));

    const oldName = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, limit: 20 });
    assert.ok(oldName.data.hits.some(h => h.id === before.id), 'historical name must still resolve');
    const newName = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: '诸天万界聊天群·改名后', limit: 20 });
    assert.ok(newName.data.hits.some(h => h.id === before.id));
  } finally { s.close(); }
});

// GA-13 --------------------------------------------------------------------
test('GA-13 repeated refresh is idempotent', async () => {
  const s = await setup();
  try {
    const snapshot = async () => {
      const docs = rowsOf(await s.db.prepare('SELECT slot,digest FROM noa_v3_doc WHERE owner_id=? AND family=? ORDER BY slot')
        .bind(VAULT_OWNER, `extension:${CAMPAIGN}:${WORLDLINE}`).all());
      const indexes = rowsOf(await s.db.prepare('SELECT index_name,index_key,component_key FROM noa_v3_component_index WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND component_type=? ORDER BY index_name,index_key')
        .bind(VAULT_OWNER, CAMPAIGN, WORLDLINE, 'extension').all());
      return { docs, indexes };
    };
    const first = await snapshot();
    for (let i = 0; i < 2; i++) {
      const refreshed = await s.gm('extension_refresh', { campaignId: CAMPAIGN, worldlineId: WORLDLINE });
      assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
    }
    const second = await snapshot();
    assert.deepEqual(second.docs, first.docs);
    assert.deepEqual(second.indexes, first.indexes);
    assert.equal(new Set(second.indexes.map(row => `${row.index_name}:${row.index_key}`)).size, second.indexes.length);
  } finally { s.close(); }
});

// GA-14 --------------------------------------------------------------------
test('GA-14 recall and traverse agree on identity, facts and permissions', async () => {
  const s = await setup();
  try {
    const group = groupOf(await extensionDocs(s.db));
    const recall = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, limit: 20 });
    const hit = recall.data.hits.find(item => item.id === group.id);
    assert.ok(hit);
    assert.equal(hit.id, group.id);
    const traverse = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: group.id, hops: 1, maxBytes: 4000 });
    assert.ok(traverse.data.nodes.some(node => node.id === group.id));

    const forgedRecall = await s.player('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, viewer: '五条悟', limit: 20 });
    const forgedTraverse = await s.player('memory_traverse', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, start: group.id, viewer: '五条悟', hops: 1 });
    assert.equal(forgedRecall.ok, false);
    assert.equal(forgedTraverse.ok, false);
    assert.equal(forgedRecall.code, forgedTraverse.code);

    const gm = await s.gm('memory_recall', { campaignId: CAMPAIGN, worldlineId: WORLDLINE, query: GROUP, viewer: 'gm', includeL3: true, limit: 20 });
    assert.ok(gm.data.hits.some(item => item.id === group.id));
    assert.doesNotMatch(gm.data.hits.find(item => item.id === group.id).text, /群总数\s*[=:]\s*\d/);
  } finally { s.close(); }
});
