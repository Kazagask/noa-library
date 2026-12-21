import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import '../apps/sites/src/shared-hash.ts';
import { sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'query-owner';
const CAMPAIGN = 'QUERY01';
const WL = 'wl-main';
const REVISION = 42;
const READ_KIND = 'noa-v4-read-query/v1';

const COUNTRIES = [
  { id: 'country.fire', name: '火之国', region: '东洲', population: 1200000, capital: 'city.fire', active: true },
  { id: 'country.water', name: '水之国', region: '东洲', population: 800000, capital: 'city.water', active: true },
  { id: 'country.wind', name: '风之国', region: '西洲', population: 500000, capital: 'city.wind', active: false }
];
const MAPS = [
  { id: 'map.east', name: '东部地图', region: 'east', tiles: 24, owner: 'guild.a' },
  { id: 'map.west', name: '西部地图', region: 'west', tiles: 18, owner: 'guild.b' }
];
const ACCOUNTS = [
  { id: 'acct.a', owner: 'guild.a', region: 'east', balance: 1200, currency: 'coin' },
  { id: 'acct.b', owner: 'guild.b', region: 'west', balance: 800, currency: 'coin' },
  { id: 'acct.c', owner: 'guild.c', region: 'east', balance: 450, currency: 'coin' }
];

function buildDocument() {
  const document = initialVault();
  const base = document.campaigns.demo.lines[WL];
  const snapshot = structuredClone(base);
  snapshot.state = {
    ...snapshot.state,
    docId: `state-${CAMPAIGN}-main`, worldId: 'noa', worldlineId: WL, campaignId: CAMPAIGN, revision: REVISION,
    updatedAt: '2026-12-20T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 20261220, cursor: 7 },
    clock: { turn: 3, date: 'NOA-03', period: 'day', elapsedMinutes: 180, anchor: 'save' },
    actors: {
      'person.hero': { id: 'person.hero', type: 'person', name: '萧炎', realm: { stage: '斗者' }, faction: 'country.fire', age: 18 },
      'person.rival': { id: 'person.rival', type: 'person', name: '纳兰嫣然', realm: { stage: '斗师' }, faction: 'country.water', age: 20 },
      'person.noa': { id: 'person.noa', type: 'person', name: '诺娅', realm: { stage: '叙事层' }, faction: 'country.narrative', age: null }
    },
    inventory: { 'item.map-east': { id: 'item.map-east', name: '东部地图', region: 'east', tiles: ['A1', 'A2'] } },
    quests: {},
    resources: { gold: 1200, food: 50 },
    flags: { met_hero: true },
    extension: {
      business: { countries: COUNTRIES, maps: MAPS, accounts: ACCOUNTS }
    }
  };
  snapshot.working = { ...snapshot.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 11, scene: '议政厅' };
  snapshot.manifest = { ...snapshot.manifest, id: CAMPAIGN, title: 'QUERY01', worldId: 'noa', worldlineId: WL };
  snapshot.entities = [
    { id: 'person.hero', type: 'person', name: '萧炎', aliases: ['炎帝'], worldlineId: WL, scope: 'world', knownBy: ['*'], attributes: { country: 'country.fire' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'country.fire', type: 'country', name: '火之国', aliases: [], worldlineId: WL, scope: 'world', knownBy: ['*'], attributes: { region: '东洲' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'country.water', type: 'country', name: '水之国', aliases: [], worldlineId: WL, scope: 'world', knownBy: ['*'], attributes: { region: '东洲' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'map.east', type: 'map', name: '东部地图', aliases: [], worldlineId: WL, scope: 'world', knownBy: ['*'], attributes: { region: 'east' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }
  ];
  snapshot.relations = [
    { id: 'rel-hero-fire', subject: 'person.hero', predicate: '属于', object: 'country.fire', description: '萧炎来自火之国。', worldlineId: WL, validFrom: '2026-12-01T00:00:00.000Z', validUntil: null, recordedAt: '2026-12-01T00:00:00.000Z', scope: 'world', knownBy: ['*'], confidence: 1, sourceEventId: 'ep-001', epistemic: 'fact', holder: null, status: 'active', revision: 1 }
  ];
  snapshot.episodes = [
    { id: 'ep-001', at: '2026-12-01T00:00:00.000Z', turn: 1, title: '出使火之国', summary: '萧炎抵达火之国。', excerpt: '', worldlineId: WL, entities: ['person.hero', 'country.fire'], relationIds: ['rel-hero-fire'], knownBy: ['*'], sourceEventId: 'ep-001', path: 'ep-001.md', tags: ['travel'], confidence: 1 }
  ];
  document.campaigns = { [CAMPAIGN]: { manifest: snapshot.manifest, lines: { [WL]: snapshot } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  return document;
}

async function setup(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v41-query-'));
  const db = new D1Sqlite(join(dir, 'query.sqlite'));
  applyMigrations(db, SITES);
  const document = buildDocument();
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: options.frozen ?? false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const callAs = async (caller, name, args = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json = await (await worker.fetch(request, env, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const call = (name, args = {}) => callAs(OWNER, name, args);
  const row = async (sql, ...params) => db.prepare(sql).bind(...params).first();
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  return {
    dir, db, env, call, callAs, row, all,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

function readConfig(actionId, version, rule) {
  return {
    schema: 'noa-v4-action-config/v1', actionId, version, campaignId: CAMPAIGN,
    rule: { kind: READ_KIND, ...rule }
  };
}

async function publish(s, config) {
  const published = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config });
  assert.equal(published.ok, true, `publishConfig failed: ${JSON.stringify(published)}`);
  const activated = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'activateConfig', actionId: config.actionId, version: config.version });
  assert.equal(activated.ok, true, `activateConfig failed: ${JSON.stringify(activated)}`);
  return activated;
}

const query = (s, actionId, params = {}, caller = OWNER) => s.callAs(caller, 'action_query', {
  campaignId: CAMPAIGN, worldlineId: WL, actionId, params
});

async function snapshotSideEffects(s) {
  const revision = await s.row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const head = await s.row('SELECT version FROM noa_v3_head WHERE owner_id=?', OWNER);
  const counts = await s.row(`SELECT
    (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
    (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
    (SELECT count(*) FROM noa_v3_rng WHERE owner_id=?) AS rng,
    (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
    (SELECT count(*) FROM noa_v3_component WHERE owner_id=?) AS components`, OWNER, OWNER, OWNER, OWNER, OWNER);
  const stateDigests = await s.all('SELECT entity_id,component_type,component_key,digest FROM noa_v3_component WHERE owner_id=? ORDER BY entity_id,component_type,component_key', OWNER);
  const docDigests = await s.all('SELECT family,slot,digest FROM noa_v3_doc WHERE owner_id=? ORDER BY family,slot', OWNER);
  const working = await s.row('SELECT digest FROM noa_v3_doc WHERE owner_id=? AND family=?', OWNER, `working:${CAMPAIGN}:${WL}`);
  return { revision, head, counts, stateHash: createHash('sha256').update(JSON.stringify(stateDigests)).digest('hex'), docHash: createHash('sha256').update(JSON.stringify(docDigests)).digest('hex'), working: working?.digest ?? null };
}

test('QUERY-01 action_query is registered as a read-only admin MCP tool', async t => {
  const s = await setup();
  t.after(s.close);
  const request = new Request('https://sites.local/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  });
  const json = await (await worker.fetch(request, s.env, {})).json();
  const tool = json.result.tools.find(item => item.name === 'action_query');
  assert.ok(tool, 'action_query must be listed');
  assert.deepEqual(tool.inputSchema.required, ['campaignId', 'worldlineId', 'actionId']);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  const denied = await query(s, 'any.action', {}, 'other-owner');
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'permission_denied');
});

test('QUERY-02 parameterized person query reads one collection item and returns versions', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.person', 1, {
    params: { personId: 'string' },
    query: {
      id: 'person',
      source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } },
      select: { id: 'id', name: 'name', stage: 'realm.stage', faction: 'faction' }
    }
  }));
  const result = await query(s, 'query.person', { personId: 'person.hero' });
  assert.equal(result.ok, true, JSON.stringify(result));
  const data = result.data;
  assert.equal(data.mode, 'read');
  assert.equal(data.readOnly, true);
  assert.equal(data.committed, false);
  assert.equal(data.revision, REVISION);
  assert.equal(data.configVersion, 1);
  assert.deepEqual(data.program, { programId: 'noa-v4-read-query', version: 1, kind: 'builtin-read-query' });
  assert.equal(data.projection.person.kind, 'object');
  assert.equal(data.projection.person.found, true);
  assert.deepEqual(data.projection.person.data, { id: 'person.hero', name: '萧炎', stage: '斗者', faction: 'country.fire' });
  assert.equal(data.meta.physical.collectionReads, 1);
  assert.equal(data.meta.physical.collectionRows, 1);
  assert.equal(data.meta.physical.docReads, 0);
  assert.equal(data.meta.physical.componentReads, 1, 'only the actors@shape component is read');
  assert.equal(data.meta.returned.rows, 1);

  const missing = await query(s, 'query.person', { personId: 'person.nobody' });
  assert.equal(missing.ok, true, JSON.stringify(missing));
  assert.equal(missing.data.projection.person.found, false);
  assert.equal(missing.data.projection.person.data, null);

  await publish(s, readConfig('query.person', 2, {
    params: { personId: 'string' },
    query: { id: 'person', source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } }, select: { name: 'name' } }
  }));
  const v2 = await query(s, 'query.person', { personId: 'person.hero' });
  assert.equal(v2.data.configVersion, 2);
  assert.equal(v2.data.configDigest.length, 64);
  assert.deepEqual(v2.data.projection.person.data, { name: '萧炎' });
});

test('QUERY-03 country/map/account queries support filter, order, pagination and aggregation', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.countries', 1, {
    params: { cursor: 'string' },
    query: {
      id: 'countries',
      source: { kind: 'path', path: 'extension.business.countries' },
      where: [{ path: 'region', op: 'eq', value: '东洲' }],
      select: { id: 'id', name: 'name', population: 'population', active: 'active' },
      orderBy: { path: 'population', direction: 'desc' },
      page: { limit: 1, cursorParam: 'cursor' }
    }
  }));
  const first = await query(s, 'query.countries', { cursor: '' });
  assert.equal(first.ok, true, JSON.stringify(first));
  const page1 = first.data.projection.countries;
  assert.equal(page1.kind, 'list');
  assert.equal(page1.rows.length, 1);
  assert.equal(page1.rows[0].value.id, 'country.fire');
  assert.ok(page1.page.nextCursor, 'second page cursor expected');
  const second = await query(s, 'query.countries', { cursor: page1.page.nextCursor });
  assert.equal(second.ok, true, JSON.stringify(second));
  const page2 = second.data.projection.countries;
  assert.equal(page2.rows.length, 1);
  assert.equal(page2.rows[0].value.id, 'country.water');
  assert.equal(page2.page.nextCursor, null);
  assert.equal(page2.page.scanned, 3, 'the whole three-row component array is read, two rows match the filter');

  await publish(s, readConfig('query.accounts', 1, {
    params: {},
    query: {
      id: 'accounts',
      source: { kind: 'path', path: 'extension.business.accounts' },
      groupBy: 'region',
      aggregate: [
        { as: 'count', op: 'count' },
        { as: 'totalBalance', op: 'sum', path: 'balance' },
        { as: 'maxBalance', op: 'max', path: 'balance' }
      ],
      orderBy: { path: 'region', direction: 'asc' }
    }
  }));
  const accounts = await query(s, 'query.accounts', {});
  assert.equal(accounts.ok, true, JSON.stringify(accounts));
  assert.equal(accounts.data.projection.accounts.kind, 'aggregate');
  const rows = accounts.data.projection.accounts.rows;
  assert.deepEqual(rows.map(row => row.value), [
    { region: 'east', count: 2, totalBalance: 1650, maxBalance: 1200 },
    { region: 'west', count: 1, totalBalance: 800, maxBalance: 800 }
  ]);

  await publish(s, readConfig('query.multi', 1, {
    params: { personId: 'string', cursor: 'string' },
    queries: [
      {
        id: 'person',
        source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } },
        select: { id: 'id', name: 'name' }
      },
      {
        id: 'maps',
        source: { kind: 'path', path: 'extension.business.maps' },
        select: { id: 'id', name: 'name', tiles: 'tiles' },
        orderBy: { path: 'tiles', direction: 'desc' },
        page: { limit: 1, cursorParam: 'cursor' }
      }
    ]
  }));
  const multi = await query(s, 'query.multi', { personId: 'person.rival', cursor: '' });
  assert.equal(multi.ok, true, JSON.stringify(multi));
  assert.equal(multi.data.projection.person.data.name, '纳兰嫣然');
  assert.deepEqual(multi.data.projection.maps.rows.map(row => row.value), [{ id: 'map.east', name: '东部地图', tiles: 24 }]);
  assert.equal(multi.data.meta.queries, 2);
  assert.equal(multi.data.meta.physical.componentReads, 2, 'one shape read for actors and one extension component read for maps');
});

test('QUERY-04 historical business documents are queried with filters and projection', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.history', 1, {
    params: {},
    query: {
      id: 'countries',
      source: { kind: 'docs', family: 'entity' },
      where: [{ path: 'type', op: 'eq', value: 'country' }],
      select: { id: 'id', name: 'name', region: 'attributes.region' },
      orderBy: { path: 'name', direction: 'asc' }
    }
  }));
  const result = await query(s, 'query.history', {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.data.projection.countries.rows.map(row => row.value), [
    { id: 'country.fire', name: '火之国', region: '东洲' },
    { id: 'country.water', name: '水之国', region: '东洲' }
  ]);
  assert.equal(result.data.projection.countries.page.scanned, 4, 'entity family has four documents');

  await publish(s, readConfig('query.one-rel', 1, {
    params: { relationId: 'string' },
    query: {
      id: 'relation',
      source: { kind: 'doc', family: 'relation', id: { param: 'relationId' } },
      select: ['id', 'predicate', 'subject', 'object']
    }
  }));
  const relation = await query(s, 'query.one-rel', { relationId: 'rel-hero-fire' });
  assert.equal(relation.ok, true, JSON.stringify(relation));
  assert.deepEqual(relation.data.projection.relation.data, { id: 'rel-hero-fire', predicate: '属于', subject: 'person.hero', object: 'country.fire' });
});

test('QUERY-05 invalid params, malformed specs and write actions are rejected', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.person', 1, {
    params: { personId: 'string' },
    query: { source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } }, select: ['id', 'name'] }
  }));
  const missing = await query(s, 'query.person', {});
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'invalid_arguments');
  const extra = await query(s, 'query.person', { personId: 'person.hero', extra: 'x' });
  assert.equal(extra.ok, false);
  assert.equal(extra.code, 'invalid_arguments');
  const wrongType = await query(s, 'query.person', { personId: 123 });
  assert.equal(wrongType.ok, false);
  assert.equal(wrongType.code, 'invalid_arguments');
  const extraField = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'query.person', params: { personId: 'person.hero' }, expectedRevision: 1 });
  assert.equal(extraField.ok, false, 'unknown MCP arg must be rejected by strict schema');

  const writeSpec = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: readConfig('query.bad', 1, {
    params: {},
    writes: ['extension.x'],
    query: { source: { kind: 'path', path: 'extension.business.countries' } }
  }) });
  assert.equal(writeSpec.ok, false);
  assert.equal(writeSpec.code, 'invalid_arguments');
  const protoSource = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: readConfig('query.proto', 1, {
    params: {},
    query: { source: { kind: 'path', path: '__proto__.polluted' } }
  }) });
  assert.equal(protoSource.ok, false);
  const badLimit = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: readConfig('query.limit', 1, {
    params: {},
    query: { source: { kind: 'path', path: 'extension.business.countries' }, page: { limit: 101 } }
  }) });
  assert.equal(badLimit.ok, false);
  const badOp = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: readConfig('query.op', 1, {
    params: {},
    query: { source: { kind: 'path', path: 'extension.business.countries' }, where: [{ path: 'region', op: 'regex', value: '.*' }] }
  }) });
  assert.equal(badOp.ok, false);

  const source = `globalThis.noaAction = { run(ctx) { ctx.emit({ op: 'set', path: 'extension.query.answer', value: ctx.params.value }); return { outcome: 'SET', projection: { value: ctx.params.value } }; } };`;
  const program = { schema: 'noa-v4-action-program/v1', programId: 'write.action', version: 1, language: 'javascript', source, digest: sha256(source) };
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishProgram', program })).ok, true);
  const writeConfig = {
    schema: 'noa-v4-action-config/v1', actionId: 'write.action', version: 1, campaignId: CAMPAIGN,
    rule: {
      kind: 'noa-v4-action-program/v1',
      program: { programId: program.programId, version: 1, digest: program.digest },
      params: { value: 'string' },
      stateScope: { reads: [], writes: ['extension.query.answer'] },
      limits: { rngBudget: 0, maxEffects: 2 }
    }
  };
  await publish(s, writeConfig);
  const wrongKind = await query(s, 'write.action', { value: 'x' });
  assert.equal(wrongKind.ok, false);
  assert.equal(wrongKind.code, 'action_not_read_query');
  const unknown = await query(s, 'query.missing', {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'action_config_not_active');
});

test('QUERY-06 scope isolation and frozen authority still allow read queries', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.person', 1, {
    params: { personId: 'string' },
    query: { source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } }, select: ['id', 'name'] }
  }));
  const wrongCampaign = await s.call('action_query', { campaignId: 'OTHER', worldlineId: WL, actionId: 'query.person', params: { personId: 'person.hero' } });
  assert.equal(wrongCampaign.ok, false);
  const wrongWorldline = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: 'wl-missing', actionId: 'query.person', params: { personId: 'person.hero' } });
  assert.equal(wrongWorldline.ok, false);
  assert.equal(wrongWorldline.code, 'scope_not_found');

  await s.db.prepare('UPDATE noa_authority_pointer SET frozen=1 WHERE owner_id=?').bind(OWNER).run();
  const frozen = await query(s, 'query.person', { personId: 'person.hero' });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(frozen.data.projection.result.data.name, '萧炎');
  const writeAttempt = await s.call('action_execute', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'write.action', expectedRevision: REVISION, idempotencyKey: 'frozen-1', params: { value: 'x' } });
  assert.equal(writeAttempt.ok, false);
  assert.equal(writeAttempt.code, 'authority_frozen');
});

test('QUERY-07 read queries leave authority, revision, memory, RNG, time and transactions untouched', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.person', 1, {
    params: { personId: 'string' },
    query: { source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } }, select: ['id', 'name'] }
  }));
  await publish(s, readConfig('query.multi', 1, {
    params: {},
    queries: [
      { id: 'countries', source: { kind: 'path', path: 'extension.business.countries' }, where: [{ path: 'region', op: 'eq', value: '东洲' }] },
      { id: 'accounts', source: { kind: 'path', path: 'extension.business.accounts' }, groupBy: 'region', aggregate: [{ as: 'total', op: 'sum', path: 'balance' }] }
    ]
  }));
  const before = await snapshotSideEffects(s);
  const first = await query(s, 'query.person', { personId: 'person.hero' });
  const second = await query(s, 'query.multi', {});
  const repeat = await query(s, 'query.person', { personId: 'person.hero' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(repeat.data, first.data, 'identical read queries are deterministic and side-effect free');
  const after = await snapshotSideEffects(s);
  assert.deepEqual(after, before, 'authority snapshot must be identical before and after reads');
  assert.equal(after.revision.revision, REVISION);
  assert.equal(after.revision.memory_revision, 11);
  assert.equal(after.revision.rng_cursor, 7);
  assert.equal(after.head.version, before.head.version);
  assert.equal(after.counts.tx, before.counts.tx);
  assert.equal(after.counts.events, before.counts.events);
  assert.equal(after.counts.rng, before.counts.rng);
  assert.equal(after.counts.docs, before.counts.docs);
  assert.equal(after.counts.components, before.counts.components);
});

test('QUERY-08 read query uses far fewer reads and bytes than a full state read', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.person', 1, {
    params: { personId: 'string' },
    query: { source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } }, select: { name: 'name', stage: 'realm.stage' } }
  }));
  // Instrument the D1 adapter for one comparison sample.
  let statements = 0;
  const realPrepare = s.db.prepare.bind(s.db);
  s.db.prepare = sql => { statements++; return realPrepare(sql); };
  statements = 0;
  const queryResult = await query(s, 'query.person', { personId: 'person.hero' });
  const queryStatements = statements;
  const queryBytes = JSON.stringify(queryResult).length;
  statements = 0;
  const full = await s.call('state_read', { campaignId: CAMPAIGN, worldlineId: WL });
  const fullStatements = statements;
  const fullBytes = JSON.stringify(full).length;
  s.db.prepare = realPrepare;
  assert.equal(queryResult.ok, true, JSON.stringify(queryResult));
  assert.equal(full.ok, true, JSON.stringify(full));
  assert.ok(queryStatements < fullStatements, `projection ${queryStatements} must use fewer SQL statements than full state ${fullStatements}`);
  assert.ok(queryBytes < fullBytes, `projection ${queryBytes}B must be smaller than full state ${fullBytes}B`);
  const physical = queryResult.data.meta.physical;
  assert.equal(physical.collectionReads, 1);
  assert.equal(physical.collectionRows, 1);
  assert.equal(physical.docReads, 0);
  const returned = queryResult.data.meta.returned;
  assert.equal(returned.rows, 1);
  assert.equal(returned.queries, 1);
  assert.ok(returned.bytes < 4096);
});

test('QUERY-09 write Action compatibility and revision consistency', async t => {
  const s = await setup();
  t.after(s.close);
  const source = `globalThis.noaAction = { run(ctx) { ctx.emit({ op: 'set', path: 'extension.query.answer', value: ctx.params.value }); return { outcome: 'SET', projection: { value: ctx.params.value } }; } };`;
  const program = { schema: 'noa-v4-action-program/v1', programId: 'write.action', version: 1, language: 'javascript', source, digest: sha256(source) };
  assert.equal((await s.call('action_manage', { campaignId: CAMPAIGN, op: 'publishProgram', program })).ok, true);
  const writeConfig = {
    schema: 'noa-v4-action-config/v1', actionId: 'write.action', version: 1, campaignId: CAMPAIGN,
    rule: {
      kind: 'noa-v4-action-program/v1',
      program: { programId: program.programId, version: 1, digest: program.digest },
      params: { value: 'string' },
      stateScope: { reads: [], writes: ['extension.query.answer'] },
      limits: { rngBudget: 0, maxEffects: 2 }
    }
  };
  await publish(s, writeConfig);
  await publish(s, readConfig('query.answer', 1, {
    params: {},
    query: { id: 'answer', source: { kind: 'path', path: 'extension.query.answer' } }
  }));
  const before = await query(s, 'query.answer', {});
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.equal(before.data.revision, REVISION);
  assert.equal(before.data.projection.answer.data, null);
  const committed = await s.call('action_execute', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'write.action', expectedRevision: REVISION, idempotencyKey: 'compat-1', params: { value: 'committed' } });
  assert.equal(committed.ok, true, JSON.stringify(committed));
  assert.equal(committed.data.revision, REVISION + 1);
  const after = await query(s, 'query.answer', {});
  assert.equal(after.ok, true, JSON.stringify(after));
  assert.equal(after.data.revision, REVISION + 1);
  assert.equal(after.data.projection.answer.data, 'committed');
});

test('QUERY-10 component source, collection pagination and filter operators', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.component', 1, {
    params: {},
    query: {
      id: 'countries',
      source: { kind: 'component', componentType: 'state', key: 'extension', path: 'business.countries' },
      where: [{ path: 'population', op: 'gte', value: 800000 }, { path: 'region', op: 'in', value: ['东洲', '西洲'] }],
      select: ['id', 'population', 'active']
    }
  }));
  const component = await query(s, 'query.component', {});
  assert.equal(component.ok, true, JSON.stringify(component));
  assert.deepEqual(component.data.projection.countries.rows.map(row => row.value), [
    { id: 'country.fire', population: 1200000, active: true },
    { id: 'country.water', population: 800000, active: true }
  ]);

  await publish(s, readConfig('query.actors', 1, {
    params: { cursor: 'string' },
    query: {
      id: 'actors',
      source: { kind: 'collection', collection: 'actors' },
      select: { id: 'id', name: 'name' },
      page: { limit: 1, cursorParam: 'cursor' }
    }
  }));
  const seen = [];
  let cursor = '';
  let pages = 0;
  let firstPhysical = null;
  for (;;) {
    const page = await query(s, 'query.actors', { cursor });
    assert.equal(page.ok, true, JSON.stringify(page));
    const body = page.data.projection.actors;
    if (pages === 0) firstPhysical = page.data.meta.physical;
    seen.push(...body.rows.map(row => row.value.id));
    pages++;
    if (!body.page.nextCursor) break;
    cursor = body.page.nextCursor;
    assert.ok(pages < 10, 'pagination must terminate');
  }
  assert.equal(pages, 3, 'three actor rows produce three pages without an empty trailing page');
  assert.deepEqual(seen.sort(), ['person.hero', 'person.noa', 'person.rival']);
  assert.equal(firstPhysical.collectionRows, 2, 'page 1 reads one row plus one lookahead row');

  await publish(s, readConfig('query.accounts.filter', 1, {
    params: {},
    query: {
      id: 'accounts',
      source: { kind: 'path', path: 'extension.business.accounts' },
      where: [{ path: 'balance', op: 'gt', value: 500 }, { path: 'currency', op: 'eq', value: 'coin' }],
      select: { id: 'id', balance: 'balance' }
    }
  }));
  const accounts = await query(s, 'query.accounts.filter', {});
  assert.equal(accounts.ok, true, JSON.stringify(accounts));
  assert.deepEqual(accounts.data.projection.accounts.rows.map(row => row.value), [
    { id: 'acct.a', balance: 1200 },
    { id: 'acct.b', balance: 800 }
  ]);

  const omitted = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'query.component' });
  assert.equal(omitted.ok, true, 'empty params may be omitted');
});

/** Wrap the D1 adapter so a test can interleave a write after a real read. */
function instrumentedDb(db, onRead) {
  const wrapBound = (sql, bound) => {
    const wrap = exec => async () => {
      const value = await exec();
      onRead(sql);
      return value;
    };
    return {
      all: wrap(() => bound.all()),
      first: wrap(() => bound.first()),
      run: wrap(() => bound.run())
    };
  };
  const wrapStmt = (sql, stmt) => ({
    bind(...params) { return wrapBound(sql, stmt.bind(...params)); },
    all() { return wrapBound(sql, stmt).all(); },
    first() { return wrapBound(sql, stmt).first(); },
    run() { return wrapBound(sql, stmt).run(); }
  });
  return {
    prepare(sql) { return wrapStmt(sql, db.prepare(sql)); },
    batch(statements) { return db.batch(statements); },
    close() { return db.close(); }
  };
}

test('QUERY-11 multi-component reads fail closed when the worldline changes mid-query', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.multi', 1, {
    params: {},
    queries: [
      { id: 'person', source: { kind: 'collection', collection: 'actors', itemKey: 'person.hero' }, select: { id: 'id', name: 'name' } },
      { id: 'maps', source: { kind: 'path', path: 'extension.business.maps' }, orderBy: { path: 'tiles', direction: 'desc' } },
      { id: 'accounts', source: { kind: 'path', path: 'extension.business.accounts' }, groupBy: 'region', aggregate: [{ as: 'count', op: 'count' }, { as: 'total', op: 'sum', path: 'balance' }], orderBy: { path: 'region', direction: 'asc' } }
    ]
  }));
  const clean = await query(s, 'query.multi', {});
  assert.equal(clean.ok, true, JSON.stringify(clean));
  assert.equal(clean.data.revision, REVISION);
  assert.deepEqual(clean.data.meta.consistency, {
    revisionChecked: true,
    columns: ['revision', 'memory_revision', 'rng_cursor'],
    revision: REVISION,
    memoryRevision: 11,
    rngCursor: 7
  });
  assert.equal(clean.data.projection.person.data.name, '萧炎');
  assert.equal(clean.data.projection.maps.rows[0].value.id, 'map.east');
  assert.equal(clean.data.projection.accounts.rows.length, 2);

  const bump = async (sql, expected, actual) => {
    let fired = false;
    const original = s.env.DB;
    s.env.DB = instrumentedDb(original, statement => {
      if (fired || !/FROM\s+noa_v3_(component|collection_item)\b/.test(statement)) return;
      fired = true;
      s.db.db.prepare(sql).run(OWNER, CAMPAIGN, WL);
    });
    let response;
    try { response = await query(s, 'query.multi', {}); }
    finally { s.env.DB = original; }
    assert.equal(fired, true, 'concurrent write hook must fire during the read');
    assert.equal(response.ok, false, 'mixed-revision projection must not be returned');
    assert.equal(response.code, 'revision_conflict');
    assert.deepEqual(response.details.expected, expected);
    assert.deepEqual(response.details.actual, actual);
  };

  await bump('UPDATE noa_v3_revision SET revision = revision + 1 WHERE owner_id=? AND campaign_id=? AND worldline_id=?',
    { revision: REVISION, memoryRevision: 11, rngCursor: 7 },
    { revision: REVISION + 1, memoryRevision: 11, rngCursor: 7 });
  await bump('UPDATE noa_v3_revision SET memory_revision = memory_revision + 1 WHERE owner_id=? AND campaign_id=? AND worldline_id=?',
    { revision: REVISION + 1, memoryRevision: 11, rngCursor: 7 },
    { revision: REVISION + 1, memoryRevision: 12, rngCursor: 7 });

  const afterBumps = await query(s, 'query.multi', {});
  assert.equal(afterBumps.ok, true, JSON.stringify(afterBumps));
  assert.equal(afterBumps.data.revision, REVISION + 1);
  assert.equal(afterBumps.data.memoryRevision, 12);
});

test('QUERY-12 aggregate group paging and scan truncation boundaries are explicit', async t => {
  const s = await setup();
  t.after(s.close);
  await publish(s, readConfig('query.accounts.paged', 1, {
    params: { cursor: 'string' },
    query: {
      id: 'accounts',
      source: { kind: 'path', path: 'extension.business.accounts' },
      groupBy: 'region',
      aggregate: [{ as: 'count', op: 'count' }, { as: 'total', op: 'sum', path: 'balance' }],
      orderBy: { path: 'region', direction: 'asc' },
      page: { limit: 1, cursorParam: 'cursor' }
    }
  }));
  const page1 = await query(s, 'query.accounts.paged', { cursor: '' });
  assert.equal(page1.ok, true, JSON.stringify(page1));
  const first = page1.data.projection.accounts;
  assert.deepEqual(first.rows.map(row => row.value), [{ region: 'east', count: 2, total: 1650 }]);
  assert.equal(first.page.limit, 1, 'page.limit governs aggregate group paging');
  assert.equal(first.page.nextCursor !== null, true);
  assert.equal(first.page.truncated, true);
  assert.equal(first.page.complete, false);
  assert.equal(page1.data.meta.complete, false);
  const page2 = await query(s, 'query.accounts.paged', { cursor: first.page.nextCursor });
  assert.equal(page2.ok, true, JSON.stringify(page2));
  const second = page2.data.projection.accounts;
  assert.deepEqual(second.rows.map(row => row.value), [{ region: 'west', count: 1, total: 800 }]);
  assert.equal(second.page.nextCursor, null);
  assert.equal(second.page.truncated, false);
  assert.equal(second.page.complete, true);
  assert.equal(page2.data.meta.complete, true);

  await publish(s, readConfig('query.accounts.bounded', 1, {
    params: {},
    limits: { maxScan: 2 },
    query: {
      id: 'accounts',
      source: { kind: 'path', path: 'extension.business.accounts' },
      aggregate: [{ as: 'count', op: 'count' }, { as: 'total', op: 'sum', path: 'balance' }]
    }
  }));
  const bounded = await query(s, 'query.accounts.bounded', {});
  assert.equal(bounded.ok, true, JSON.stringify(bounded));
  const boundedBody = bounded.data.projection.accounts;
  assert.equal(boundedBody.page.scanned, 2);
  assert.equal(boundedBody.page.truncated, true);
  assert.equal(boundedBody.page.complete, false);
  assert.equal(bounded.data.meta.complete, false);
  assert.equal(bounded.data.meta.trimmed, true);
  assert.deepEqual(boundedBody.rows.map(row => row.value), [{ count: 2, total: 2000 }], 'aggregate covers only the scanned window');

  await publish(s, readConfig('query.accounts.exact', 1, {
    params: {},
    limits: { maxScan: 3 },
    query: {
      id: 'accounts',
      source: { kind: 'path', path: 'extension.business.accounts' },
      aggregate: [{ as: 'count', op: 'count' }, { as: 'total', op: 'sum', path: 'balance' }]
    }
  }));
  const exact = await query(s, 'query.accounts.exact', {});
  assert.equal(exact.ok, true, JSON.stringify(exact));
  assert.equal(exact.data.projection.accounts.page.scanned, 3);
  assert.equal(exact.data.projection.accounts.page.complete, true);
  assert.equal(exact.data.meta.complete, true);
  assert.deepEqual(exact.data.projection.accounts.rows.map(row => row.value), [{ count: 3, total: 2450 }]);

  await publish(s, readConfig('query.actors.exact', 1, {
    params: {},
    limits: { maxScan: 3 },
    query: { id: 'actors', source: { kind: 'collection', collection: 'actors' }, aggregate: [{ as: 'count', op: 'count' }] }
  }));
  const actorsExact = await query(s, 'query.actors.exact', {});
  assert.equal(actorsExact.ok, true, JSON.stringify(actorsExact));
  assert.equal(actorsExact.data.projection.actors.page.scanned, 3);
  assert.equal(actorsExact.data.projection.actors.page.complete, true);
  assert.equal(actorsExact.data.meta.complete, true);

  await publish(s, readConfig('query.actors.truncated', 1, {
    params: {},
    limits: { maxScan: 2 },
    query: { id: 'actors', source: { kind: 'collection', collection: 'actors' }, aggregate: [{ as: 'count', op: 'count' }] }
  }));
  const actorsTrunc = await query(s, 'query.actors.truncated', {});
  assert.equal(actorsTrunc.ok, true, JSON.stringify(actorsTrunc));
  assert.equal(actorsTrunc.data.projection.actors.page.scanned, 2);
  assert.equal(actorsTrunc.data.projection.actors.page.complete, false);
  assert.equal(actorsTrunc.data.projection.actors.page.truncated, true);
  assert.equal(actorsTrunc.data.meta.complete, false);
  assert.deepEqual(actorsTrunc.data.projection.actors.rows.map(row => row.value), [{ count: 2 }]);
});

test('QUERY-13 filtered pagination keeps unread matches and continues past maxScan', async t => {
  const s = await setup();
  t.after(s.close);
  const paged = async actionId => {
    const ids = [];
    const infos = [];
    let cursor = '';
    let pages = 0;
    for (;;) {
      const page = await query(s, actionId, { cursor });
      assert.equal(page.ok, true, JSON.stringify(page));
      const body = page.data.projection.actors ?? page.data.projection.entities;
      ids.push(...body.rows.map(row => row.value.id));
      infos.push(body.page);
      pages++;
      if (!body.page.nextCursor) break;
      cursor = body.page.nextCursor;
      assert.ok(pages < 10, 'pagination must terminate');
    }
    return { ids, infos, pages, last: infos.at(-1) };
  };

  // A short batch (3 rows read for an 8-row request) must not mark the source
  // exhausted when the page filled on the first row and two rows are unread.
  await publish(s, readConfig('query.actors.filtered', 1, {
    params: { cursor: 'string' },
    query: {
      id: 'actors',
      source: { kind: 'collection', collection: 'actors' },
      where: [{ path: 'type', op: 'eq', value: 'person' }],
      select: { id: 'id', name: 'name' },
      page: { limit: 1, cursorParam: 'cursor' }
    }
  }));
  const allMatched = await paged('query.actors.filtered');
  assert.equal(allMatched.pages, 3, 'each of the three matching people is returned on its own page');
  assert.deepEqual(allMatched.ids.slice().sort(), ['person.hero', 'person.noa', 'person.rival']);
  assert.equal(allMatched.last.nextCursor, null);
  assert.equal(allMatched.last.complete, true);
  for (const info of allMatched.infos.slice(0, -1)) {
    assert.equal(info.complete, false);
    assert.ok(info.nextCursor, 'non-final filtered pages must carry a continuation cursor');
  }

  // Same short-batch case for the docs source.
  await publish(s, readConfig('query.entities.filtered', 1, {
    params: { cursor: 'string' },
    query: {
      id: 'entities',
      source: { kind: 'docs', family: 'entity' },
      where: [{ path: 'type', op: 'eq', value: 'country' }],
      select: { id: 'id', name: 'name' },
      page: { limit: 1, cursorParam: 'cursor' }
    }
  }));
  const filteredDocs = await paged('query.entities.filtered');
  assert.deepEqual(filteredDocs.ids.slice().sort(), ['country.fire', 'country.water']);
  assert.equal(filteredDocs.last.nextCursor, null);
  assert.equal(filteredDocs.last.complete, true);

  // Reaching maxScan without filling the page must yield a continuation cursor.
  await publish(s, readConfig('query.actors.scanned', 1, {
    params: { cursor: 'string' },
    limits: { maxScan: 1 },
    query: {
      id: 'actors',
      source: { kind: 'collection', collection: 'actors' },
      where: [{ path: 'type', op: 'eq', value: 'person' }],
      select: { id: 'id', name: 'name' },
      page: { limit: 2, cursorParam: 'cursor' }
    }
  }));
  const scanned = await paged('query.actors.scanned');
  assert.equal(scanned.pages, 3, 'maxScan=1 with page.limit=2 must continue across pages');
  assert.deepEqual(scanned.ids.slice().sort(), ['person.hero', 'person.noa', 'person.rival']);
  assert.equal(scanned.last.complete, true);
  assert.equal(scanned.last.nextCursor, null);
  for (const info of scanned.infos.slice(0, -1)) {
    assert.equal(info.complete, false);
    assert.equal(info.truncated, true);
    assert.ok(info.nextCursor, 'a page cut by maxScan must carry a continuation cursor');
  }
});
