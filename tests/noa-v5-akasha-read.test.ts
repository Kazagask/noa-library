import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, stateReadV3 } from '../apps/sites/src/storage-v3.js';
import { escapeJsonPointer } from '../apps/sites/src/v5-read.js';
import worker from '../apps/sites/src/worker.js';

const ROOT = process.cwd();
const SITES = join(ROOT, 'apps', 'sites');
const OWNER = 'v5-slice-a-owner';
const CAMPAIGN = 'V5A';
const WL = 'wl-main';
const REVISION = 293;
const MEMORY_REVISION = 13;
const RNG_CURSOR = 17;
const READ_KIND = 'noa-v4-read-query/v1';

const LONG_PIECE = '山海😀"引号"\\反斜杠/斜杠~\n第二行';
const encode = text => new TextEncoder().encode(text);

function makeLongText(targetBytes = 92 * 1024) {
  let text = '';
  for (;;) {
    const next = text + LONG_PIECE;
    if (encode(next).length > targetBytes) break;
    text = next;
  }
  return text;
}

const LONG_TEXT = makeLongText();
const WEIRD_KEY = '奇怪/key~名';
const WEIRD_FIELD = {
  flag: false,
  zero: 0,
  empty: '',
  nil: null,
  nested: ['首项', { deep: '嵌套值' }]
};

function buildV5() {
  const actors = {
    'actor.subaru': {
      id: 'actor.subaru', name: '菜月昴', aliases: ['昴'], status: 'active',
      equipment: { weapon: '村好剑', armor: '旧外套' },
      location: { spaceId: 'space.capital' },
      goals: ['寻找回家的方法'],
      conditions: [{ name: '左手受伤', note: '持续疼痛，等待治疗排期', relatedScheduleId: 'sched.heal' }]
    },
    'actor.rem': {
      id: 'actor.rem', name: '蕾姆', aliases: ['蓝发女仆'], status: 'active',
      [WEIRD_KEY]: WEIRD_FIELD,
      nickname: '蕾姆',
      conditions: '持续守护状态'
    },
    'actor.emilia': {
      id: 'actor.emilia', name: '艾米莉亚', aliases: ['冰之魔女'], status: 'active',
      profile: '银发半精灵',
      extensions: {
        未知领域: { meta: { flag: true }, note: LONG_TEXT }
      }
    },
    'actor.puck': { id: 'actor.puck', name: '帕克', type: 'spirit', status: 'active' },
    'actor.beatrice': { id: 'actor.beatrice', name: '贝阿朵莉切', type: 'spirit', status: 'archived' }
  };
  const factions = {
    'faction.crown': {
      id: 'faction.crown', name: '铁冠王国势力', type: 'state', status: 'active',
      leaderIds: ['actor.subaru'], headquartersId: 'space.capital', territoryIds: ['space.capital', 'space.village'],
      conditions: [{ name: '国库紧张', note: '月度结算压力' }]
    },
    'faction.mist': { id: 'faction.mist', name: '迷雾商会', type: 'guild', status: 'active' }
  };
  const spaces = {
    'space.capital': { id: 'space.capital', name: '王都', type: 'city', status: 'active', clockId: 'main', conditions: '高度警戒' },
    'space.village': { id: 'space.village', name: '新手村', type: 'village', status: 'active', parentId: 'space.capital' },
    'space.forest': { id: 'space.forest', name: '迷雾森林', type: 'wild', status: 'active', parentId: 'space.capital' }
  };
  const noa = {
    persona: 'noa',
    director: '保持权威、公正与节奏，不替角色做价值判断。',
    gameplay: '普通裁决由导演完成；需要精确结算时使用已发布 Action。',
    workflow: '读权威 → 裁决 → 提交 → 回执 → 叙述。',
    presentation: '中文叙事，关键信息可追溯。',
    extensions: { note: '仅用于排期关联说明' }
  };
  const clocks = {
    main: { id: 'main', name: '世界时间', now: REVISION, unit: 'day', description: '默认时间轴' },
    alt: { id: 'alt', name: '里世界', now: 7, unit: 'hour' }
  };
  const schedules = {
    'sched.heal': { id: 'sched.heal', clockId: 'main', ownerRef: 'actor.subaru', dueAt: 300, recurrence: null, status: 'scheduled', description: '伤势恢复检查', actionRef: 'heal' },
    'sched.tax': { id: 'sched.tax', clockId: 'main', ownerRef: 'faction.crown', dueAt: 310, recurrence: 30, status: 'scheduled', description: '月度结算' },
    'sched.done': { id: 'sched.done', clockId: 'alt', ownerRef: 'space.capital', dueAt: 5, status: 'resolved', description: '已结算' }
  };
  return { actors, factions, spaces, noa, clocks, schedules };
}

function buildDocument(options = {}) {
  const document = initialVault();
  const base = document.campaigns.demo.lines[WL];
  const snapshot = structuredClone(base);
  const v5Enabled = options.v5Enabled !== false;
  const v5 = buildV5();
  if (options.withScanFillers) {
    for (let i = 0; i < 1000; i++) {
      const id = `actor.f${String(i).padStart(4, '0')}`;
      v5.actors[id] = { id, name: `填充人物${i}`, status: 'filler' };
    }
    v5.actors['actor.ztarget'] = { id: 'actor.ztarget', name: '目标人物', status: 'target' };
  }
  if (options.bigExtension === false) {
    v5.actors['actor.emilia'].extensions = {
      未知领域: { meta: { flag: true }, note: LONG_TEXT.slice(0, 1024) }
    };
  }
  const state = {
    ...snapshot.state,
    docId: `state-${CAMPAIGN}-main`, worldId: 'noa', worldlineId: WL, campaignId: CAMPAIGN,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 20261222, cursor: RNG_CURSOR },
    clock: { turn: 4, date: 'V5-01', period: 'day' }
  };
  if (v5Enabled) state.v5 = v5;
  snapshot.state = state;
  snapshot.working = { ...snapshot.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: MEMORY_REVISION, scene: '王都议事厅' };
  snapshot.manifest = {
    ...snapshot.manifest, id: CAMPAIGN, title: 'V5-SLICE-A', worldId: 'noa', worldlineId: WL,
    ...(v5Enabled ? { v5: { enabled: true, migrationId: 'fixture-v5-slice-a', enabledAtRevision: REVISION } } : {})
  };
  document.campaigns = { [CAMPAIGN]: { manifest: snapshot.manifest, lines: { [WL]: snapshot } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  return document;
}

async function setup(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v5-read-'));
  const db = new D1Sqlite(join(dir, 'v5.sqlite'));
  applyMigrations(db, SITES);
  const document = buildDocument(options);
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  assert.equal(activated.ok, true, `promoteV3AndActivate failed: ${JSON.stringify(activated)}`);
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let rid = 0;
  const callRawAs = async (caller, name, args = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } })
    });
    const text = await (await worker.fetch(request, env, {})).text();
    const json = JSON.parse(text);
    return {
      bytes: encode(text).length,
      payload: json.result?.content ? JSON.parse(json.result.content[0].text) : json
    };
  };
  const callAs = async (caller, name, args = {}) => (await callRawAs(caller, name, args)).payload;
  const call = (name, args = {}) => callAs(OWNER, name, args);
  const callRaw = (name, args = {}) => callRawAs(OWNER, name, args);
  const row = async (sql, ...params) => db.prepare(sql).bind(...params).first();
  const all = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
  const read = (args = {}) => call('state_read', { campaignId: CAMPAIGN, worldlineId: WL, ...args });
  return {
    dir, db, env, document, call, callAs, callRaw, row, all, read,
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

async function sideEffects(s) {
  const revision = await s.row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const head = await s.row('SELECT version FROM noa_v3_head WHERE owner_id=?', OWNER);
  const counts = await s.row(`SELECT
    (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS collections,
    (SELECT count(*) FROM noa_v3_component WHERE owner_id=?) AS components,
    (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs,
    (SELECT count(*) FROM noa_v3_component_index WHERE owner_id=?) AS indexes,
    (SELECT count(*) FROM noa_v3_event WHERE owner_id=?) AS events,
    (SELECT count(*) FROM noa_v3_tx WHERE owner_id=?) AS tx,
    (SELECT count(*) FROM noa_v3_rng WHERE owner_id=?) AS rng,
    (SELECT count(*) FROM noa_v3_todo WHERE owner_id=?) AS todos,
    (SELECT count(*) FROM noa_v3_checkpoint WHERE owner_id=?) AS checkpoints`,
    OWNER, OWNER, OWNER, OWNER, OWNER, OWNER, OWNER, OWNER, OWNER);
  const tables = ['noa_v3_collection_item', 'noa_v3_component', 'noa_v3_doc', 'noa_v3_doc_chunk', 'noa_v3_component_index', 'noa_v3_index', 'noa_v3_event', 'noa_v3_tx', 'noa_v3_rng', 'noa_v3_todo'];
  const hashes = {};
  for (const table of tables) {
    const rows = await s.all(`SELECT * FROM ${table} WHERE owner_id=?`, OWNER);
    const canonical = rows.map(entry => JSON.stringify(entry)).sort().join('\n');
    hashes[table] = createHash('sha256').update(canonical).digest('hex');
  }
  return { revision, head, counts, hashes };
}

async function collectFields(s, args, limit = 20) {
  const fields = [];
  let cursor;
  let pages = 0;
  for (;;) {
    const result = await s.read({ ...args, limit, ...(cursor ? { cursor } : {}) });
    assert.equal(result.ok, true, JSON.stringify(result));
    fields.push(...result.data.fields);
    pages++;
    if (!result.data.nextCursor) break;
    cursor = result.data.nextCursor;
    assert.ok(pages < 100, 'fields pagination must terminate');
  }
  return { fields, pages };
}

test('V5-A READ-01: actor full card returns authoritative fields, equipment, conditions and revision anchor', async t => {
  const s = await setup();
  t.after(s.close);
  const before = await sideEffects(s);
  const result = await s.read({ section: 'actors', view: 'card', id: 'actor.subaru', maxBytes: 16384 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const data = result.data;
  assert.equal(data.revision, REVISION);
  assert.equal(data.memoryRevision, MEMORY_REVISION);
  assert.equal(data.found, true);
  assert.equal(data.complete, true);
  assert.equal(data.card.id, 'actor.subaru');
  assert.equal(data.card.name, '菜月昴');
  assert.deepEqual(data.card.equipment, { weapon: '村好剑', armor: '旧外套' });
  assert.equal(data.card.conditions[0].name, '左手受伤');
  assert.equal(data.card.conditions[0].relatedScheduleId, 'sched.heal');
  assert.deepEqual(data.unloaded, []);
  assert.equal(data.meta.physical.collectionReads, 2);
  assert.equal(data.meta.physical.collectionRows, 2);
  assert.deepEqual(data.card.$ref, { "space.capital": { name: "王都", type: "city", status: "active" } });
  assert.equal(data.meta.physical.bytesRead > 0, true);
  assert.equal(data.meta.consistency.revisionChecked, true);
  assert.equal(data.meta.consistency.revision, REVISION);
  assert.equal(data.meta.consistency.memoryRevision, MEMORY_REVISION);
  assert.equal(data.meta.consistency.rngCursor, RNG_CURSOR);
  assert.deepEqual(await sideEffects(s), before, 'read must not change any authoritative row');
});

test('V5-A READ-02: 92KB unknown field is discovered via fields and reassembled from UTF-8 safe value pages', async t => {
  const s = await setup();
  t.after(s.close);
  const before = await sideEffects(s);
  // Card fits small fields, keeps the huge field unloaded with a nextQuery.
  const card = await s.read({ section: 'actors', view: 'card', id: 'actor.emilia', maxBytes: 4096 });
  assert.equal(card.ok, true, JSON.stringify(card));
  assert.equal(card.data.found, true);
  assert.equal(card.data.complete, false);
  assert.equal(card.data.truncated, true);
  const unloaded = card.data.unloaded.find(item => item.path === '/extensions');
  assert.ok(unloaded, `extensions must be unloaded: ${JSON.stringify(card.data.unloaded)}`);
  assert.equal(unloaded.type, 'object');
  assert.equal(unloaded.nextQuery.tool, 'state_read');
  assert.equal(unloaded.nextQuery.arguments.section, 'actors');
  assert.equal(unloaded.nextQuery.arguments.id, 'actor.emilia');
  assert.equal(unloaded.nextQuery.arguments.view, 'value');
  assert.equal(unloaded.nextQuery.arguments.path, '/extensions');
  assert.equal(unloaded.nextQuery.arguments.expectedRevision, REVISION);
  assert.equal(JSON.stringify(card.data).includes('山海😀'), false, 'card must not inline a truncated field');

  // Field discovery on the unknown extension object.
  const top = await collectFields(s, { section: 'actors', view: 'fields', id: 'actor.emilia', path: '/extensions' }, 1);
  assert.equal(top.fields.length, 1);
  assert.equal(top.fields[0].key, '未知领域');
  assert.equal(top.fields[0].path, '/extensions/未知领域');
  assert.equal(top.fields[0].type, 'object');
  assert.equal(top.fields[0].bytes, encode(JSON.stringify({ meta: { flag: true }, note: LONG_TEXT })).length);

  const unknown = await collectFields(s, { section: 'actors', view: 'fields', id: 'actor.emilia', path: '/extensions/未知领域' }, 1);
  const keys = unknown.fields.map(item => item.key);
  assert.deepEqual(keys, ['meta', 'note'].sort());
  const noteEntry = unknown.fields.find(item => item.key === 'note');
  assert.equal(noteEntry.type, 'string');
  assert.equal(noteEntry.path, '/extensions/未知领域/note');
  assert.equal(noteEntry.bytes, encode(JSON.stringify(LONG_TEXT)).length);

  // Long string value paged by UTF-8 bytes and reassembled byte-for-byte.
  const chunks = [];
  let cursor;
  let pages = 0;
  let lastOffset = 0;
  const expectedBytes = encode(LONG_TEXT);
  for (;;) {
    const raw = await s.callRaw('state_read', { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'value', id: 'actor.emilia', path: '/extensions/未知领域/note', maxBytes: 16384, ...(cursor ? { cursor } : {}) });
    const page = raw.payload;
    assert.equal(page.ok, true, JSON.stringify(page));
    assert.ok(raw.bytes <= 16384, `full MCP envelope ${raw.bytes} must fit requested maxBytes`);
    assert.equal(page.data.found, true);
    assert.equal(page.data.type, 'string');
    assert.equal(page.data.slice.offset, lastOffset, 'cursor offset must advance exactly');
    assert.equal(page.data.slice.totalBytes, expectedBytes.length);
    if (pages === 0) assert.equal(page.data.complete, false);
    chunks.push(page.data.value);
    lastOffset = page.data.slice.offset + page.data.slice.bytes;
    pages++;
    if (!page.data.nextCursor) {
      assert.equal(page.data.complete, true);
      assert.equal(page.data.slice.nextCursor, null);
      break;
    }
    cursor = page.data.nextCursor;
    assert.ok(pages < 50, 'value pagination must terminate');
  }
  assert.ok(pages >= 3, `92KB value should require several pages, got ${pages}`);
  const rebuilt = chunks.join('');
  assert.equal(rebuilt, LONG_TEXT);
  assert.deepEqual(encode(rebuilt), expectedBytes);
  assert.equal(pages + 1 > 1, true);
  assert.deepEqual(await sideEffects(s), before, 'long-value reads must not mutate state');
});

test('V5-A READ-03: expectedRevision conflict and stale cursor after concurrent commit', async t => {
  const s = await setup();
  t.after(s.close);
  const conflict = await s.read({ section: 'actors', view: 'card', id: 'actor.subaru', expectedRevision: REVISION - 1 });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'revision_conflict');
  assert.equal(conflict.details.actualRevision, REVISION);

  const fields = await collectFields(s, { section: 'actors', view: 'fields', id: 'actor.subaru' }, 2);
  assert.ok(fields.fields.length > 2, 'need multiple fields to produce a cursor');
  const first = await s.read({ section: 'actors', view: 'fields', id: 'actor.subaru', limit: 2 });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.ok(first.data.nextCursor, 'fields page must provide a cursor');

  // Simulate another commit advancing the worldline revision.
  await s.db.prepare('UPDATE noa_v3_revision SET revision=revision+1 WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).run();
  const stale = await s.read({ section: 'actors', view: 'fields', id: 'actor.subaru', limit: 2, cursor: first.data.nextCursor });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale_cursor');
  const missing = await s.read({ section: 'actors', view: 'card', id: 'actor.subaru', cursor: first.data.nextCursor });
  assert.equal(missing.ok, false, 'card view rejects cursor');
});

test('V5-A READ-03: mid-read revision change fails closed with revision_conflict', async t => {
  const s = await setup();
  t.after(s.close);
  let raced = false;
  const racingDb = {
    prepare(sql) {
      const statement = s.db.prepare(sql);
      return {
        bind(...params) {
          const bound = statement.bind(...params);
          const wrap = name => async (...args) => {
            const result = await bound[name](...args);
            if (!raced && name === 'first' && sql.includes('FROM noa_v3_collection_item') && sql.includes('SELECT item_key,body')) {
              raced = true;
              await s.db.prepare('UPDATE noa_v3_revision SET revision=revision+1 WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER, CAMPAIGN, WL).run();
            }
            return result;
          };
          return { first: wrap('first'), all: wrap('all'), run: wrap('run') };
        }
      };
    }
  };
  const result = await stateReadV3(racingDb, OWNER, { campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'card', id: 'actor.subaru' });
  assert.equal(raced, true, 'race hook must have fired');
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'revision_conflict');
  assert.equal(result.details.expected.revision, REVISION);
  assert.equal(result.details.actual.revision, REVISION + 1);
});

test('V5-A READ-04: JSON Pointer escapes, null/false/0/empty vs missing, nested arrays and fields paging', async t => {
  const s = await setup();
  t.after(s.close);
  const escaped = escapeJsonPointer(WEIRD_KEY);
  assert.equal(escaped, '奇怪~1key~0名');
  const basePath = `/${escaped}`;
  const listed = await collectFields(s, { section: 'actors', view: 'fields', id: 'actor.rem', path: basePath }, 2);
  const byKey = Object.fromEntries(listed.fields.map(item => [item.key, item]));
  assert.deepEqual(Object.keys(byKey).sort(), ['empty', 'flag', 'nested', 'nil', 'zero']);
  assert.equal(byKey.flag.type, 'boolean');
  assert.equal(byKey.zero.type, 'number');
  assert.equal(byKey.empty.type, 'string');
  assert.equal(byKey.nil.type, 'null');
  assert.equal(byKey.nested.type, 'array');
  assert.ok(listed.pages > 1, 'fields should paginate with limit 2');

  for (const [key, expected, type] of [
    ['flag', false, 'boolean'],
    ['zero', 0, 'number'],
    ['empty', '', 'string'],
    ['nil', null, 'null']
  ]) {
    const value = await s.read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${basePath}/${key}` });
    assert.equal(value.ok, true, JSON.stringify(value));
    assert.equal(value.data.found, true);
    assert.equal(value.data.type, type);
    assert.equal(value.data.value, expected);
    assert.equal(value.data.complete, true);
  }

  const missing = await s.read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${basePath}/missing` });
  assert.equal(missing.ok, true, JSON.stringify(missing));
  assert.equal(missing.data.found, false);
  assert.equal('value' in missing.data, false, 'missing path must not be confused with null');
  const missingFields = await s.read({ section: 'actors', view: 'fields', id: 'actor.rem', path: `${basePath}/missing` });
  assert.equal(missingFields.ok, true, JSON.stringify(missingFields));
  assert.equal(missingFields.data.found, false);
  assert.deepEqual(missingFields.data.fields, []);

  const nestedFields = await collectFields(s, { section: 'actors', view: 'fields', id: 'actor.rem', path: `${basePath}/nested` }, 1);
  assert.deepEqual(nestedFields.fields.map(item => item.index), [0, 1]);
  assert.equal(nestedFields.fields[0].path, `${basePath}/nested/0`);
  const deep = await s.read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${basePath}/nested/1/deep` });
  assert.equal(deep.ok, true, JSON.stringify(deep));
  assert.equal(deep.data.value, '嵌套值');
  const arrayFull = await s.read({ section: 'actors', view: 'value', id: 'actor.rem', path: `${basePath}/nested`, limit: 1 });
  assert.equal(arrayFull.ok, true, JSON.stringify(arrayFull));
  assert.equal(arrayFull.data.type, 'array');
  assert.equal(arrayFull.data.complete, true);
  assert.deepEqual(arrayFull.data.value, ['首项', { deep: '嵌套值' }]);

  // Oversized objects paginate as descriptors (each entry has path/key/type/bytes).
  const objectPage1 = await s.read({ section: 'actors', view: 'value', id: 'actor.emilia', path: '/extensions/未知领域', maxBytes: 4096, limit: 1 });
  assert.equal(objectPage1.ok, true, JSON.stringify(objectPage1));
  assert.equal(objectPage1.data.type, 'object');
  assert.equal(objectPage1.data.complete, false);
  assert.ok(objectPage1.data.nextCursor);
  assert.equal(objectPage1.data.entries.length, 1);
  assert.equal(objectPage1.data.entries[0].key, 'meta');
  assert.equal(objectPage1.data.entries[0].path, '/extensions/未知领域/meta');
  const objectPage2 = await s.read({ section: 'actors', view: 'value', id: 'actor.emilia', path: '/extensions/未知领域', maxBytes: 4096, limit: 1, cursor: objectPage1.data.nextCursor });
  assert.equal(objectPage2.ok, true, JSON.stringify(objectPage2));
  assert.equal(objectPage2.data.complete, true);
  assert.equal(objectPage2.data.entries[0].key, 'note');
  assert.equal(objectPage2.data.entries[0].type, 'string');

  const invalidPointer = await s.read({ section: 'actors', view: 'fields', id: 'actor.rem', path: 'no-leading-slash' });
  assert.equal(invalidPointer.ok, false);
  assert.equal(invalidPointer.code, 'invalid_arguments');
  const tooDeep = await s.read({ section: 'actors', view: 'fields', id: 'actor.rem', path: '/a/b/c/d/e/f/g/h/i' });
  assert.equal(tooDeep.ok, false);
  assert.equal(tooDeep.code, 'invalid_arguments');
  const tiny = await s.read({ section: 'actors', view: 'value', id: 'actor.emilia', path: '/extensions/未知领域/note', maxBytes: 100 });
  assert.equal(tiny.ok, false);
  assert.equal(tiny.code, 'budget_too_small');
});

test('V5-A READ-04: maxScan boundary keeps a continuation cursor and eventually returns the target', async t => {
  const s = await setup({ withScanFillers: true, bigExtension: false });
  t.after(s.close);
  const before = await sideEffects(s);
  const first = await s.read({ section: 'actors', view: 'list', where: [{ path: '/status', op: 'eq', value: 'target' }], limit: 1 });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.items.length, 0, 'target lies beyond maxScan=1000');
  assert.equal(first.data.truncated, true);
  assert.equal(first.data.complete, false);
  assert.ok(first.data.nextCursor);
  assert.equal(first.data.meta.trimmed, true);
  const second = await s.read({ section: 'actors', view: 'list', where: [{ path: '/status', op: 'eq', value: 'target' }], limit: 1, cursor: first.data.nextCursor });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second.data.items.map(item => item.id), ['actor.ztarget']);
  assert.equal(second.data.complete, true);
  assert.equal(second.data.nextCursor, null);
  assert.deepEqual(await sideEffects(s), before);
});

test('V5-A list views: filtered short-batch pagination completes without stranding rows', async t => {
  const s = await setup();
  t.after(s.close);
  const all = [];
  let cursor;
  let pages = 0;
  for (;;) {
    const page = await s.read({ section: 'actors', view: 'list', limit: 2, ...(cursor ? { cursor } : {}) });
    assert.equal(page.ok, true, JSON.stringify(page));
    all.push(...page.data.items);
    pages++;
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
    assert.ok(pages < 20);
  }
  assert.deepEqual(all.map(item => item.id).sort(), ['actor.beatrice', 'actor.emilia', 'actor.puck', 'actor.rem', 'actor.subaru']);
  assert.ok(pages >= 3);

  const filtered = [];
  cursor = undefined;
  pages = 0;
  for (;;) {
    const page = await s.read({
      section: 'actors', view: 'list', limit: 1,
      where: [{ path: '/status', op: 'eq', value: 'active' }],
      ...(cursor ? { cursor } : {})
    });
    assert.equal(page.ok, true, JSON.stringify(page));
    filtered.push(...page.data.items);
    pages++;
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
    assert.ok(pages < 20);
  }
  assert.deepEqual(filtered.map(item => item.id).sort(), ['actor.emilia', 'actor.puck', 'actor.rem', 'actor.subaru']);
  assert.equal(pages, 4);

  const conditions = await s.read({ section: 'actors', view: 'list', where: [{ path: '/conditions', op: 'exists' }] });
  assert.equal(conditions.ok, true, JSON.stringify(conditions));
  assert.deepEqual(conditions.data.items.map(item => item.id).sort(), ['actor.rem', 'actor.subaru']);

  const weirdFilter = await s.read({
    section: 'actors', view: 'list',
    where: [{ path: `/${escapeJsonPointer(WEIRD_KEY)}/zero`, op: 'eq', value: 0 }]
  });
  assert.equal(weirdFilter.ok, true, JSON.stringify(weirdFilter));
  assert.deepEqual(weirdFilter.data.items.map(item => item.id), ['actor.rem']);

  const badWhere = await s.read({ section: 'actors', view: 'list', where: [{ path: 'id', op: 'eq', value: 'actor.rem' }] });
  assert.equal(badWhere.ok, false);
  assert.equal(badWhere.code, 'invalid_arguments');
  const badLimit = await s.read({ section: 'actors', view: 'list', limit: 201 });
  assert.equal(badLimit.ok, false);
  assert.equal(badLimit.code, 'invalid_arguments');
  const badView = await s.read({ section: 'actors', view: 'tree', id: 'actor.rem' });
  assert.equal(badView.ok, false);
  assert.equal(badView.code, 'invalid_arguments');
  const badId = await s.read({ section: 'actors', view: 'card', id: '../escape' });
  assert.equal(badId.ok, false);
  assert.equal(badId.code, 'invalid_arguments');
  const whereOnCard = await s.read({ section: 'actors', view: 'card', id: 'actor.rem', where: [] });
  assert.equal(whereOnCard.ok, false);
  assert.equal(whereOnCard.code, 'invalid_arguments');
});

test('V5-A conditions: optional conditions field reads on all three rich cards without an effect engine', async t => {
  const s = await setup();
  t.after(s.close);
  const actor = await s.read({ section: 'actors', view: 'card', id: 'actor.rem' });
  assert.equal(actor.ok, true, JSON.stringify(actor));
  assert.equal(actor.data.card.conditions, '持续守护状态');
  const faction = await s.read({ section: 'factions', view: 'card', id: 'faction.crown' });
  assert.equal(faction.ok, true, JSON.stringify(faction));
  assert.equal(faction.data.card.conditions[0].name, '国库紧张');
  const space = await s.read({ section: 'spaces', view: 'card', id: 'space.capital' });
  assert.equal(space.ok, true, JSON.stringify(space));
  assert.equal(space.data.card.conditions, '高度警戒');
  const fields = await collectFields(s, { section: 'spaces', view: 'fields', id: 'space.capital' }, 50);
  assert.ok(fields.fields.some(item => item.key === 'conditions' && item.path === '/conditions'));
  const value = await s.read({ section: 'spaces', view: 'value', id: 'space.capital', path: '/conditions' });
  assert.equal(value.ok, true, JSON.stringify(value));
  assert.equal(value.data.value, '高度警戒');
});

test('V5-A unique authority: V5 sections read only V5 partitions and legacy business surfaces are rejected', async t => {
  const s = await setup();
  t.after(s.close);
  for (const section of ['inventory', 'quests', 'resources', 'flags', 'extension', 'clock', 'party', 'settlementLedger']) {
    const result = await s.read({ section });
    assert.equal(result.ok, false, `${section} must be rejected in V5 mode: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'unsupported_section');
    assert.equal(result.details.v5, true);
  }
  const full = await s.read();
  assert.equal(full.ok, false);
  assert.equal(full.code, 'unsupported_section');
  assert.equal(full.details.v5, true);
  const legacyParam = await s.read({ section: 'actors', itemKey: 'actor.subaru' });
  assert.equal(legacyParam.ok, false);
  assert.equal(legacyParam.code, 'invalid_arguments');
  const session = await s.read({ section: 'scene' });
  assert.equal(session.ok, true, JSON.stringify(session));
  assert.equal(session.data.scene, '王都议事厅');
  const manifest = await s.read({ section: 'manifest' });
  assert.equal(manifest.ok, true, JSON.stringify(manifest));
  assert.equal(manifest.data.manifest.v5.enabled, true);
  const noaCard = await s.read({ section: 'noa', view: 'card' });
  assert.equal(noaCard.ok, true, JSON.stringify(noaCard));
  assert.equal(noaCard.data.card.director.includes('权威'), true);
  const noaBadId = await s.read({ section: 'noa', view: 'card', id: 'other' });
  assert.equal(noaBadId.ok, false);
  assert.equal(noaBadId.code, 'invalid_arguments');
  const altClock = await s.read({ section: 'clocks', view: 'card', id: 'alt' });
  assert.equal(altClock.ok, true, JSON.stringify(altClock));
  assert.equal(altClock.data.card.now, 7);
  const schedule = await s.read({ section: 'schedules', view: 'card', id: 'sched.tax' });
  assert.equal(schedule.ok, true, JSON.stringify(schedule));
  assert.equal(schedule.data.card.dueAt, 310);
});

test('V5-A legacy worldline remains on legacy state and never gains state.v5', async t => {
  const s = await setup({ v5Enabled: false, bigExtension: false });
  t.after(s.close);
  const full = await s.read();
  assert.equal(full.ok, true, JSON.stringify(full));
  assert.equal(full.data.revision, REVISION);
  assert.equal('v5' in full.data.state, false);
  const actors = await s.read({ section: 'actors' });
  assert.equal(actors.ok, true, JSON.stringify(actors));
  assert.equal(actors.data.section, 'actors');
  const v5Only = await s.read({ section: 'actors', view: 'card', id: 'actor.subaru' });
  assert.equal(v5Only.ok, false);
  assert.equal(v5Only.code, 'invalid_arguments');
});

test('V5-A bootstrap: V5 summary uses bounded reads, exposes key entries and resume anchors', async t => {
  const s = await setup();
  t.after(s.close);
  const before = await sideEffects(s);
  const boot = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, resume: true });
  assert.equal(boot.ok, true, JSON.stringify(boot));
  const data = boot.data;
  assert.equal(data.revision, REVISION);
  assert.equal(data.memoryRevision, MEMORY_REVISION);
  assert.equal(data.rngCursor, RNG_CURSOR);
  assert.equal(data.state.revision, REVISION);
  assert.equal(data.state.clock.id, 'main');
  assert.equal(data.state.clock.now, REVISION);
  assert.equal(data.state.noa.present, true);
  assert.equal(data.state.noa.readRef.tool, 'state_read');
  assert.equal(data.state.noa.readRef.arguments.section, 'noa');
  assert.equal(data.scene, '王都议事厅');
  assert.equal(Array.isArray(data.pendingSchedules), true);
  assert.deepEqual(data.pendingSchedules.map(item => item.id).sort(), ['sched.heal', 'sched.tax']);
  assert.equal(JSON.stringify(data).includes('山海😀'), false, 'bootstrap must not inline huge card fields');
  assert.equal(JSON.stringify(data).includes('保持权威、公正与节奏'), false, 'bootstrap must not inline director rule body');
  assert.equal(data.resume.scope.revision, REVISION);
  assert.equal(data.resume.scope.memoryRevision, MEMORY_REVISION);
  assert.equal(data.resume.scope.rngCursor, RNG_CURSOR);
  assert.equal(data.resume.available.readRefs.state.tool, 'state_read');
  assert.equal(data.resume.available.readRefs.state.args.section, 'actors');
  assert.equal(data.resume.available.readRefs.state.args.view, 'list');
  assert.equal(data.resume.pendingSchedules.length, 2);

  const tight = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, maxBytes: 1500 });
  assert.equal(tight.ok, true, JSON.stringify(tight));
  assert.equal(tight.data.state.revision, REVISION);
  assert.equal(tight.data.scene, '王都议事厅');
  assert.equal(tight.data.campaignId, CAMPAIGN);
  assert.equal(tight.data.worldlineId, WL);
  assert.equal(tight.data.budget.maxBytes, 1500);
  const tooSmall = await s.call('session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL, maxBytes: 600 });
  assert.equal(tooSmall.ok, false);
  assert.equal(tooSmall.code, 'budget_too_small');
  assert.deepEqual(await sideEffects(s), before, 'bootstrap reads must have zero side effects');

  const nonOwner = await s.callAs('someone-else', 'session_bootstrap', { campaignId: CAMPAIGN, worldlineId: WL });
  assert.equal(nonOwner.ok, false);
});

test('V5-A action_query: collection sources resolve V5 partitions and reject legacy sources', async t => {
  const s = await setup();
  t.after(s.close);
  const publish = async config => {
    const published = await s.call('action_manage', { campaignId: CAMPAIGN, op: 'saveAction', config, expectedRevision:0 });
    assert.equal(published.ok, true, JSON.stringify(published));

  };
  const config = {
    schema: 'noa-v4-action-config/v1', actionId: 'query.v5.spaces', version: 1, campaignId: CAMPAIGN,
    rule: {
      kind: READ_KIND,
      params: {},
      query: {
        id: 'spaces',
        source: { kind: 'collection', collection: 'spaces' },
        where: [{ path: 'type', op: 'eq', value: 'city' }],
        select: { id: 'id', name: 'name' }
      }
    }
  };
  await publish(config);
  const result = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'query.v5.spaces', params: {} });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.projection.spaces.rows.length, 1);
  assert.deepEqual(result.data.projection.spaces.rows[0].value, { id: 'space.capital', name: '王都' });

  const legacyConfig = {
    schema: 'noa-v4-action-config/v1', actionId: 'query.v5.legacy', version: 1, campaignId: CAMPAIGN,
    rule: {
      kind: READ_KIND,
      params: {},
      query: {
        id: 'legacy',
        source: { kind: 'collection', collection: 'inventory' },
        select: { id: 'id' }
      }
    }
  };
  await publish(legacyConfig);
  const legacy = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'query.v5.legacy', params: {} });
  assert.equal(legacy.ok, false, JSON.stringify(legacy));
  assert.equal(legacy.code, 'invalid_arguments');

  const componentConfig = {
    schema: 'noa-v4-action-config/v1', actionId: 'query.v5.component', version: 1, campaignId: CAMPAIGN,
    rule: {
      kind: READ_KIND,
      params: {},
      query: {
        id: 'legacyComponent',
        source: { kind: 'component', entityId: WL, componentType: 'state', key: 'extension' },
        select: { id: 'id' }
      }
    }
  };
  await publish(componentConfig);
  const component = await s.call('action_query', { campaignId: CAMPAIGN, worldlineId: WL, actionId: 'query.v5.component', params: {} });
  assert.equal(component.ok, false, JSON.stringify(component));
  assert.equal(component.code, 'unsupported_source');
});

test('CUTOVER-001 tool registry exposes the 13 converged tools and extended state_read schema', async t => {
  const s = await setup();
  t.after(s.close);
  const request = new Request('https://sites.local/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  });
  const json = await (await worker.fetch(request, s.env, {})).json();
  assert.deepEqual(json.result.tools.map(item => item.name), [
    'session_bootstrap', 'worldline_manage', 'state_read', 'memory_recall', 'memory_record',
    'action_manage', 'action_query', 'action_execute', 'event_receipt', 'a2ui_manage',
    'director_query', 'ui_view', 'persona_manage'
  ]);
  const tool = json.result.tools.find(item => item.name === 'state_read');
  assert.ok(tool);
  for (const field of ['view', 'id', 'path', 'where', 'expectedRevision']) {
    assert.ok(tool.inputSchema.properties[field], `state_read must declare ${field}`);
  }
  assert.equal(tool.inputSchema.additionalProperties, false);
});

test('FINAL reference dictionaries use target keys, deduplicate, page and never become state', async t => {
  const s = await setup(); t.after(s.close);
  const before = await sideEffects(s);
  const args = { section: 'factions', id: 'faction.crown' };
  const card = await s.read({ ...args, view:'card' });
  assert.equal(card.ok,true,JSON.stringify(card));
  assert.deepEqual(card.data.card.leaderIds,['actor.subaru']);
  assert.equal(card.data.card.headquartersId,'space.capital');
  assert.deepEqual(Object.keys(card.data.card.$ref).sort(),['actor.subaru','space.capital','space.village']);
  assert.equal(card.data.card.$ref['actor.subaru'].equipment,undefined);
  const result = {};
  let cursor;
  do {
    const page = await s.read({ ...args, view:'value', path:'/$ref', limit:1, cursor, expectedRevision:REVISION });
    assert.equal(page.ok,true,JSON.stringify(page));
    Object.assign(result,page.data.value);
    cursor=page.data.nextCursor;
  } while(cursor);
  assert.deepEqual(result,card.data.card.$ref);
  const point=await s.read({ ...args,view:'value',path:'/$ref/space.capital' });
  assert.deepEqual(point.data.value,card.data.card.$ref['space.capital']);
  const raw=await s.read({ ...args,view:'value',path:'' });
  assert.equal(raw.data.value.$ref,undefined);
  assert.deepEqual(await sideEffects(s),before);
  const bad=await s.call('state_commit',{ campaignId:CAMPAIGN,worldlineId:WL,expectedRevision:REVISION,idempotencyKey:'REF-WRITE-FAIL',
    operations:[{op:'set',...args,path:'/$ref',value:{}}] });
  assert.equal(bad.ok,false);
  assert.deepEqual(await sideEffects(s),before);
});
