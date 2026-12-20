#!/usr/bin/env node
/**
 * NOA-V4.1-QUERY-001 isolated acceptance.
 *
 * Starts a local HTTP MCP endpoint that serves the built Node Worker artifact
 * (`apps/sites/dist/server/index.node.js`) over an isolated D1-compatible
 * SQLite database, then drives it through JSON-RPC `tools/call`:
 *   - parameterized / multi-component / paginated / aggregate read queries
 *   - invalid arguments, unauthorized caller, write-action rejection
 *   - independent before/after authority snapshot audit
 *   - full state_read vs read projection comparison (SQL reads, physical bytes,
 *     returned bytes, Worker time, MCP RTT)
 *
 * This is an isolated runtime, not the hosted Cloudflare INFRA-001 deployment.
 * It never touches SAVE-481, DEMO or any formal environment.
 */
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const SITES = join(ROOT, 'apps', 'sites');
const OWNER = 'query-owner';
const CAMPAIGN = 'QUERY01';
const WL = 'wl-main';
const REVISION = 42;
const READ_KIND = 'noa-v4-read-query/v1';
const WORKER_ARTIFACT = join(SITES, 'dist', 'server', 'index.node.js');
const OUT = join(ROOT, 'reports', 'noa-v4-query-001-acceptance.json');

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

if (!existsSync(WORKER_ARTIFACT)) {
  console.error(JSON.stringify({ ok: false, error: 'worker_artifact_missing', path: WORKER_ARTIFACT }));
  process.exit(1);
}
// The built Node artifact reuses the pinned QuickJS binary. Hand it the same
// compiled module the Sites entry receives instead of reading a relative file.
globalThis.__NOA_QUICKJS_WASM_MODULE__ = new WebAssembly.Module(readFileSync(join(SITES, 'src', 'RELEASE_SYNC.wasm')));

const { D1Sqlite, applyMigrations } = await import(pathToFileURL(join(SITES, 'test', 'd1-sqlite.mjs')).href);
await import(pathToFileURL(join(SITES, 'src', 'shared-hash.ts')).href);
const { sha256 } = await import(pathToFileURL(join(ROOT, 'packages', 'core', 'shared.ts')).href);
const { initialVault } = await import(pathToFileURL(join(SITES, 'src', 'vault.js')).href);
const { promoteVault } = await import(pathToFileURL(join(SITES, 'src', 'storage-v2.js')).href);
const { promoteV3AndActivate } = await import(pathToFileURL(join(SITES, 'src', 'storage-v3.js')).href);
const worker = (await import(pathToFileURL(WORKER_ARTIFACT).href)).default;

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
    extension: { business: { countries: COUNTRIES, maps: MAPS, accounts: ACCOUNTS } }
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

const dir = mkdtempSync(join(tmpdir(), 'noa-v41-query-accept-'));
const db = new D1Sqlite(join(dir, 'accept.sqlite'));
applyMigrations(db, SITES);
const document = buildDocument();
await promoteVault(db, OWNER, { dryRun: false }, null, document);
const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: false });
if (!activated.ok) throw new Error(`promote failed: ${JSON.stringify(activated)}`);

let statements = 0;
const realPrepare = db.prepare.bind(db);
db.prepare = sql => { statements++; return realPrepare(sql); };

const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
const server = createServer(async (req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, service: 'noa-v41-query-isolated', artifact: 'index.node.js' })); return; }
  if (req.url !== '/mcp' || req.method !== 'POST') { res.writeHead(404); res.end(); return; }
  let body = '';
  for await (const chunk of req) body += chunk;
  const owner = req.headers['oai-authenticated-user-id'];
  const request = new Request('https://isolated.local/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(owner ? { 'oai-authenticated-user-id': String(owner) } : {}) },
    body
  });
  const started = performance.now();
  const response = await worker.fetch(request, env, {});
  const workerMs = performance.now() - started;
  const text = await response.text();
  res.writeHead(response.status, { 'content-type': 'application/json; charset=utf-8', 'x-noa-worker-ms': workerMs.toFixed(3) });
  res.end(text);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const endpoint = `http://127.0.0.1:${port}/mcp`;
console.log(JSON.stringify({ isolatedHttpMcp: endpoint, workerArtifact: WORKER_ARTIFACT }));

let requestId = 0;
async function rawMcp(method, params = {}, { owner = OWNER } = {}) {
  const before = statements;
  const t0 = performance.now();
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(owner ? { 'oai-authenticated-user-id': owner } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params })
  });
  const text = await response.text();
  const rttMs = performance.now() - t0;
  const workerMs = Number(response.headers.get('x-noa-worker-ms') ?? 0);
  const sqlStatements = statements - before;
  return { json: JSON.parse(text), rttMs, workerMs, bytes: Buffer.byteLength(text), sqlStatements, text };
}
async function tool(name, args = {}, options = {}) {
  const result = await rawMcp('tools/call', { name, arguments: args }, options);
  const payload = result.json.result?.content ? JSON.parse(result.json.result.content[0].text) : result.json;
  return { ...result, payload };
}
const actionQuery = (actionId, params = {}, options = {}) => tool('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId, params }, options);

function config(actionId, version, rule) {
  return { schema: 'noa-v4-action-config/v1', actionId, version, campaignId: CAMPAIGN, rule: { kind: READ_KIND, ...rule } };
}
async function publish(cfg) {
  const p = await tool('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: cfg });
  if (!p.payload.ok) throw new Error(`publishConfig ${cfg.actionId}: ${JSON.stringify(p.payload)}`);
  const a = await tool('action_manage', { campaignId: CAMPAIGN, op: 'activateConfig', actionId: cfg.actionId, version: cfg.version });
  if (!a.payload.ok) throw new Error(`activateConfig ${cfg.actionId}: ${JSON.stringify(a.payload)}`);
}

async function snapshot() {
  const row = async (sql, ...params) => db.prepare(sql).bind(...params).first();
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  const revision = await row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const head = await row('SELECT version FROM noa_v3_head WHERE owner_id=?', OWNER);
  const counts = await row(`SELECT
    (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
    (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
    (SELECT count(*) FROM noa_v3_rng WHERE owner_id=?) AS rng,
    (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
    (SELECT count(*) FROM noa_v3_component WHERE owner_id=?) AS components`, OWNER, OWNER, OWNER, OWNER, OWNER);
  const state = await all('SELECT entity_id,component_type,component_key,digest FROM noa_v3_component WHERE owner_id=? ORDER BY entity_id,component_type,component_key', OWNER);
  const docs = await all('SELECT family,slot,digest FROM noa_v3_doc WHERE owner_id=? ORDER BY family,slot', OWNER);
  const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  return { revision, head, counts, stateDigest: sha(state), docDigest: sha(docs) };
}

const evidence = {
  task: 'NOA-V4.1-QUERY-001',
  baseline: { main: 'd19622ec84aaa884a2403c201dd9cb3f3336cb95', workerArtifact: WORKER_ARTIFACT, workerArtifactSha256: createHash('sha256').update(readFileSync(WORKER_ARTIFACT)).digest('hex') },
  environment: { kind: 'isolated-local-http-mcp', d1: 'D1Sqlite(node:sqlite)', endpoint: `http://127.0.0.1:${port}/mcp`, node: process.version },
  mcp: {},
  sideEffects: {},
  performance: {},
  checks: []
};
const check = (name, pass, detail = {}) => {
  evidence.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) throw new Error(`check failed: ${name} ${JSON.stringify(detail)}`);
};

// 1. tools/list over MCP
const listed = await rawMcp('tools/list', {});
const tools = listed.json.result.tools;
const queryTool = tools.find(item => item.name === 'action_query');
check('mcp.tools_list.action_query', Boolean(queryTool) && tools.length === 38 && queryTool.annotations.readOnlyHint === true, { tools: tools.length, required: queryTool?.inputSchema?.required });
evidence.mcp.tools = { count: tools.length, actionQueryReadOnlyHint: queryTool?.annotations?.readOnlyHint ?? null };

// 2. Publish read-query configs over MCP
await publish(config('query.person', 1, {
  params: { personId: 'string' },
  query: { id: 'person', source: { kind: 'collection', collection: 'actors', itemKey: { param: 'personId' } }, select: { id: 'id', name: 'name', stage: 'realm.stage', faction: 'faction' } }
}));
await publish(config('query.multi', 1, {
  params: { cursor: 'string' },
  queries: [
    { id: 'countries', source: { kind: 'path', path: 'extension.business.countries' }, where: [{ path: 'region', op: 'eq', value: '东洲' }], select: { id: 'id', name: 'name', population: 'population' }, orderBy: { path: 'population', direction: 'desc' }, page: { limit: 1, cursorParam: 'cursor' } },
    { id: 'accounts', source: { kind: 'path', path: 'extension.business.accounts' }, groupBy: 'region', aggregate: [{ as: 'count', op: 'count' }, { as: 'totalBalance', op: 'sum', path: 'balance' }], orderBy: { path: 'region', direction: 'asc' } },
    { id: 'actors', source: { kind: 'collection', collection: 'actors' }, select: { id: 'id', name: 'name' } }
  ]
}));
await publish(config('query.history', 1, {
  params: {},
  query: { id: 'countries', source: { kind: 'docs', family: 'entity' }, where: [{ path: 'type', op: 'eq', value: 'country' }], select: { id: 'id', name: 'name' }, orderBy: { path: 'name', direction: 'asc' } }
}));
await publish(config('query.accounts.page', 1, {
  params: { cursor: 'string' },
  query: {
    id: 'accounts',
    source: { kind: 'path', path: 'extension.business.accounts' },
    groupBy: 'region',
    aggregate: [{ as: 'count', op: 'count' }, { as: 'totalBalance', op: 'sum', path: 'balance' }],
    orderBy: { path: 'region', direction: 'asc' },
    page: { limit: 1, cursorParam: 'cursor' }
  }
}));
await publish(config('query.accounts.bounded', 1, {
  params: {},
  limits: { maxScan: 2 },
  query: {
    id: 'accounts',
    source: { kind: 'path', path: 'extension.business.accounts' },
    aggregate: [{ as: 'count', op: 'count' }, { as: 'totalBalance', op: 'sum', path: 'balance' }]
  }
}));

// 3. MCP acceptance calls + independent side-effect audit
const before = await snapshot();
const person = await actionQuery('query.person', { personId: 'person.hero' });
check('mcp.person_projection', person.payload.ok && person.payload.data.projection.person.data.name === '萧炎'
  && person.payload.data.revision === REVISION && person.payload.data.configVersion === 1
  && person.payload.data.program.programId === 'noa-v4-read-query' && person.payload.data.runtime.quickjs === false,
  { projection: person.payload.data?.projection, revision: person.payload.data?.revision });
const multi = await actionQuery('query.multi', { cursor: '' });
check('mcp.multi_component', multi.payload.ok
  && multi.payload.data.projection.countries.rows.length === 1
  && multi.payload.data.projection.accounts.kind === 'aggregate'
  && multi.payload.data.projection.accounts.rows.length === 2
  && multi.payload.data.projection.actors.kind === 'list',
  { queries: Object.keys(multi.payload.data?.projection ?? {}) });
check('mcp.multi_consistency_proof', multi.payload.ok
  && multi.payload.data.meta?.consistency?.revisionChecked === true
  && JSON.stringify(multi.payload.data.meta?.consistency?.columns) === JSON.stringify(['revision', 'memory_revision', 'rng_cursor'])
  && multi.payload.data.meta.consistency.revision === REVISION
  && multi.payload.data.meta.consistency.memoryRevision === 11
  && multi.payload.data.meta.consistency.rngCursor === 7,
  { consistency: multi.payload.data?.meta?.consistency });
const aggPage1 = await actionQuery('query.accounts.page', { cursor: '' });
check('mcp.aggregate_paging_page1', aggPage1.payload.ok
  && aggPage1.payload.data.projection.accounts.rows.length === 1
  && aggPage1.payload.data.projection.accounts.rows[0].value.region === 'east'
  && aggPage1.payload.data.projection.accounts.page.limit === 1
  && aggPage1.payload.data.projection.accounts.page.truncated === true
  && aggPage1.payload.data.projection.accounts.page.complete === false
  && typeof aggPage1.payload.data.projection.accounts.page.nextCursor === 'string',
  { page: aggPage1.payload.data?.projection?.accounts?.page, rows: aggPage1.payload.data?.projection?.accounts?.rows });
const aggPage2 = await actionQuery('query.accounts.page', { cursor: aggPage1.payload.data.projection.accounts.page.nextCursor });
check('mcp.aggregate_paging_page2', aggPage2.payload.ok
  && aggPage2.payload.data.projection.accounts.rows.length === 1
  && aggPage2.payload.data.projection.accounts.rows[0].value.region === 'west'
  && aggPage2.payload.data.projection.accounts.page.nextCursor === null
  && aggPage2.payload.data.projection.accounts.page.truncated === false
  && aggPage2.payload.data.projection.accounts.page.complete === true
  && aggPage2.payload.data.meta.complete === true,
  { page: aggPage2.payload.data?.projection?.accounts?.page, rows: aggPage2.payload.data?.projection?.accounts?.rows });
const aggBounded = await actionQuery('query.accounts.bounded', {});
check('mcp.aggregate_scan_boundary', aggBounded.payload.ok
  && aggBounded.payload.data.projection.accounts.page.scanned === 2
  && aggBounded.payload.data.projection.accounts.page.truncated === true
  && aggBounded.payload.data.projection.accounts.page.complete === false
  && aggBounded.payload.data.meta.complete === false
  && aggBounded.payload.data.projection.accounts.rows[0].value.count === 2
  && aggBounded.payload.data.projection.accounts.rows[0].value.totalBalance === 2000,
  { page: aggBounded.payload.data?.projection?.accounts?.page, rows: aggBounded.payload.data?.projection?.accounts?.rows });
const page2 = await actionQuery('query.multi', { cursor: multi.payload.data.projection.countries.page.nextCursor });
check('mcp.pagination', page2.payload.ok && page2.payload.data.projection.countries.rows[0].value.id === 'country.water'
  && page2.payload.data.projection.countries.page.nextCursor === null,
  { page2: page2.payload.data?.projection?.countries });
const history = await actionQuery('query.history', {});
check('mcp.history_documents', history.payload.ok && history.payload.data.projection.countries.rows.length === 2,
  { history: history.payload.data?.projection?.countries });
const invalid = await actionQuery('query.person', { personId: 123 });
check('mcp.invalid_args_rejected', invalid.payload.ok === false && invalid.payload.code === 'invalid_arguments', { code: invalid.payload.code });
const crossed = await actionQuery('query.person', { personId: 'person.hero' }, { owner: 'other-owner' });
check('mcp.owner_isolation', crossed.payload.ok === false && crossed.payload.code === 'permission_denied', { code: crossed.payload.code });

const after = await snapshot();
evidence.sideEffects = { before, after, unchanged: JSON.stringify(before) === JSON.stringify(after) };
check('side_effects.unchanged', JSON.stringify(before) === JSON.stringify(after), { before, after });

// 4. Write Action compatibility through the same MCP endpoint
const source = `globalThis.noaAction = { run(ctx) { ctx.emit({ op: 'set', path: 'extension.query.answer', value: ctx.params.value }); return { outcome: 'SET', projection: { value: ctx.params.value } }; } };`;
const program = { schema: 'noa-v4-action-program/v1', programId: 'write.action', version: 1, language: 'javascript', source, digest: sha256(source) };
const pp = await tool('action_manage', { campaignId: CAMPAIGN, op: 'publishProgram', program });
check('compat.program_publish', pp.payload.ok === true, { payload: pp.payload });
const wp = await tool('action_manage', { campaignId: CAMPAIGN, op: 'publishConfig', config: {
  schema: 'noa-v4-action-config/v1', actionId: 'write.action', version: 1, campaignId: CAMPAIGN,
  rule: { kind: 'noa-v4-action-program/v1', program: { programId: program.programId, version: 1, digest: program.digest }, params: { value: 'string' }, stateScope: { reads: [], writes: ['extension.query.answer'] }, limits: { rngBudget: 0, maxEffects: 2 } }
} });
check('compat.write_config_publish', wp.payload.ok === true, { payload: wp.payload });
const wa = await tool('action_manage', { campaignId: CAMPAIGN, op: 'activateConfig', actionId: 'write.action', version: 1 });
check('compat.write_config_activate', wa.payload.ok === true, { payload: wa.payload });
const wrongQuery = await actionQuery('write.action', { value: 'x' });
check('compat.write_action_not_query', wrongQuery.payload.ok === false && wrongQuery.payload.code === 'action_not_read_query', { code: wrongQuery.payload.code });
const writeExec = await tool('action_execute', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'write.action', expectedRevision: REVISION, idempotencyKey: 'accept-compat-1', params: { value: 'committed' } });
check('compat.write_action_executes', writeExec.payload.ok === true && writeExec.payload.data.revision === REVISION + 1, { payload: writeExec.payload.ok ? { revision: writeExec.payload.data.revision } : writeExec.payload });
await publish(config('query.answer', 1, { params: {}, query: { id: 'answer', source: { kind: 'path', path: 'extension.query.answer' } } }));
const afterWrite = await actionQuery('query.answer', {});
check('compat.read_sees_committed', afterWrite.payload.ok && afterWrite.payload.data.revision === REVISION + 1 && afterWrite.payload.data.projection.answer.data === 'committed', { data: afterWrite.payload.data?.projection?.answer, revision: afterWrite.payload.data?.revision });

// 5. Full state read vs read projection, same isolated HTTP MCP endpoint
await db.prepare('UPDATE noa_authority_pointer SET frozen=0 WHERE owner_id=?').bind(OWNER).run();
const iterations = 25;
const warmup = 4;
const samples = { full: [], projection: [] };
const measure = async (key, fn) => {
  const sample = await fn();
  samples[key].push(sample);
  return sample;
};
for (let i = 0; i < warmup; i++) { await tool('state_read', { campaignId: CAMPAIGN, worldlineId: WL }); await actionQuery('query.person', { personId: 'person.hero' }); }
for (let i = 0; i < iterations; i++) {
  // Alternate order to reduce ordering bias.
  if (i % 2 === 0) {
    await measure('full', () => tool('state_read', { campaignId: CAMPAIGN, worldlineId: WL }));
    await measure('projection', () => actionQuery('query.person', { personId: 'person.hero' }));
  } else {
    await measure('projection', () => actionQuery('query.person', { personId: 'person.hero' }));
    await measure('full', () => tool('state_read', { campaignId: CAMPAIGN, worldlineId: WL }));
  }
}
const stats = values => {
  const sorted = values.slice().sort((a, b) => a - b);
  const mean = values.reduce((sum, n) => sum + n, 0) / values.length;
  return { n: values.length, min: sorted[0], mean: Number(mean.toFixed(3)), p50: sorted[Math.floor((sorted.length - 1) * 0.5)], p95: sorted[Math.floor((sorted.length - 1) * 0.95)], max: sorted.at(-1) };
};
const summarize = list => ({
  n: list.length,
  sqlStatements: stats(list.map(s => s.sqlStatements)),
  workerMs: stats(list.map(s => s.workerMs)),
  mcpRttMs: stats(list.map(s => s.rttMs)),
  responseBytes: stats(list.map(s => s.bytes))
});
evidence.performance = {
  workload: 'read person.hero through full state_read vs parameterized action_query (same source revision)',
  iterations, warmup,
  full: summarize(samples.full),
  projection: summarize(samples.projection),
  fullDataStateBytes: Math.round(samples.full.reduce((sum, s) => sum + (s.payload?.data?.state ? Buffer.byteLength(JSON.stringify(s.payload.data.state)) : 0), 0) / samples.full.length),
  projectionPhysicalBytes: Math.round(samples.projection.reduce((sum, s) => sum + (s.payload?.data?.meta?.physical?.bytesRead ?? 0), 0) / samples.projection.length),
  projectionRuntime: samples.projection[0]?.payload?.data?.runtime ?? null,
  reduction: {}
};
const p50Full = evidence.performance.full.sqlStatements.p50;
const p50Proj = evidence.performance.projection.sqlStatements.p50;
const rttFull = evidence.performance.full.mcpRttMs.p50;
const rttProj = evidence.performance.projection.mcpRttMs.p50;
const bytesFull = evidence.performance.full.responseBytes.p50;
const bytesProj = evidence.performance.projection.responseBytes.p50;
evidence.performance.reduction = {
  sqlStatementsP50Ratio: p50Full ? Number((p50Proj / p50Full).toFixed(3)) : null,
  mcpRttP50Ratio: rttFull ? Number((rttProj / rttFull).toFixed(3)) : null,
  responseBytesP50Ratio: bytesFull ? Number((bytesProj / bytesFull).toFixed(3)) : null,
  physicalBytesRatio: evidence.performance.fullDataStateBytes ? Number((evidence.performance.projectionPhysicalBytes / evidence.performance.fullDataStateBytes).toFixed(3)) : null
};
check('performance.projection_smaller_reads', p50Proj < p50Full, { full: p50Full, projection: p50Proj });
evidence.ok = evidence.checks.every(item => item.pass);

writeFileSync(OUT, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
server.close();
db.close();
rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify({ ok: evidence.ok, checks: evidence.checks.length, report: OUT, performance: evidence.performance.reduction, sideEffectsUnchanged: evidence.sideEffects.unchanged }, null, 2));
