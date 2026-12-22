import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';

const SITES = join(process.cwd(), 'apps', 'sites');
const OWNER = 'v5-world-owner';
const CAMPAIGN = 'V5W';
const WL = 'wl-main';
const REVISION = 401;
const LONG_TEXT = '斗破苍穹·世界书长文档·' + '异火与星门交错，世界设定持续展开。'.repeat(2400);

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-v5-world-'));
  const db = new D1Sqlite(join(dir, 'state.sqlite'));
  applyMigrations(db, SITES);
  const document = initialVault();
  const base = structuredClone(document.campaigns.demo.lines[WL]);
  const state = {
    ...base.state, docId: `state-${CAMPAIGN}-main`, campaignId: CAMPAIGN, worldId: CAMPAIGN, worldlineId: WL,
    revision: REVISION, updatedAt: '2026-12-22T00:00:00.000Z',
    rng: { algorithm: 'mulberry32', seed: 401, cursor: 3 },
    v5: {
      actors: { 'actor.a': { id: 'actor.a', name: '甲' } },
      factions: { 'faction.a': { id: 'faction.a', name: '势力' } },
      spaces: { 'space.a': { id: 'space.a', name: '空间' } },
      noa: { rules: '导演规则' },
      clocks: { main: { id: 'main', name: '主时钟', now: 1, unit: 'day' } },
      schedules: {}
    }
  };
  base.state = state;
  base.working = { ...base.working, campaignId: CAMPAIGN, worldlineId: WL, memoryRevision: 2 };
  base.manifest = {
    ...base.manifest, id: CAMPAIGN, title: 'V5 世界大卡验收', worldId: CAMPAIGN, worldlineId: WL,
    v5: { enabled: true, migrationId: 'fixture-v5-world', enabledAtRevision: REVISION }
  };
  document.campaigns = { [CAMPAIGN]: { manifest: base.manifest, lines: { [WL]: base } } };
  document.active = { campaignId: CAMPAIGN, worldlineId: WL };
  await promoteVault(db, OWNER, { dryRun: false }, null, document);
  await promoteV3AndActivate(db, OWNER, document, { frozen: false });
  const env = { DB: db, NOA_REPAIR_OWNER: OWNER, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const callAs = async (caller: string | null, name: string, args: Record<string, any> = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (caller) headers['oai-authenticated-user-id'] = caller;
    const request = new Request('https://sites.local/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const json: any = await (await worker.fetch(request, env, {})).json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  const publishDoc = async (documentId: string, kind: string, version: number, text: string, visibility = 'public') => {
    const doc = {
      schema: 'noa-v4-library-document/v1', campaignId: CAMPAIGN, documentId, kind, version,
      visibility, title: `设定 ${documentId} v${version}`, content: { chapter: text }
    };
    const result = await callAs(OWNER, 'worldline_manage', { campaignId: CAMPAIGN, op: 'saveSettingDocument', expectedRevision:version-1, document: doc });
    assert.equal(result.ok, true, JSON.stringify(result));
    return { documentId, version, digest: result.data.digest };
  };
  const publishTemplate = async (templateId: string, version: number, refs: any) => {
    const template = {
      schema: 'noa-v4-worldline-template/v1', campaignId: CAMPAIGN, templateId, version,
      worldId: CAMPAIGN, title: `开局模板 v${version}`, approvedBy: 'author', approvedAt: '2026-12-22T00:00:00.000Z',
      settingRefs: refs,
      requiredRefs: [],
      initial: {
        actors: {}, inventory: [], resources: {}, quests: [], flags: {}, extension: {},
        clock: { turn: 0, date: '', period: 'day' }, scene: '', pendingEvents: [],
        entities: [], relations: [], episodes: []
      }
    };
    const result = await callAs(OWNER, 'worldline_manage', { campaignId: CAMPAIGN, op: 'saveTemplate', expectedRevision:version-1, template: {templateId,title:template.title,initial:{actors:{},factions:{},spaces:{},noa:{},clocks:{},schedules:{}}} });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data;
  };
  const bind = async (_template: any) => {}; // No binding exists in V5.
  return {
    dir, db, env, callAs, publishDoc, publishTemplate, bind,
    call: (name: string, args: Record<string, any> = {}) => callAs(OWNER, name, args),
    close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); }
  };
}

const world = (s: any, op: string, args: Record<string, any> = {}) =>
  s.call('worldline_manage', { campaignId: CAMPAIGN, worldlineId: WL, op, ...args });

async function fingerprint(s: any) {
  const row = (sql: string, ...p: any[]) => s.db.prepare(sql).bind(...p).first();
  const rev = await row('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?', OWNER, CAMPAIGN, WL);
  const counts = await row(`SELECT
    (SELECT count(*) FROM noa_v3_index WHERE owner_id=?) AS idx,
    (SELECT count(*) FROM noa_v3_collection_item WHERE owner_id=?) AS items,
    (SELECT count(*) FROM noa_v3_doc WHERE owner_id=?) AS docs`, OWNER, OWNER, OWNER);
  return JSON.stringify({ rev, counts });
}

test('C1-01 World list and big card expand progressively without full assembly', async t => {
  const s = await setup();
  t.after(s.close);
  const bible = await s.publishDoc('world-bible', 'worldBible', 1, '世界观定义');
  const template = await s.publishTemplate('opening', 1, {
    worldBible: bible, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: []
  });
  await s.bind(template);

  const list = await world(s, 'worldList', { limit: 1 });
  assert.equal(list.ok, true, JSON.stringify(list));
  assert.equal(list.data.items.length, 1);
  assert.equal(list.data.items[0].nextQuery.arguments.op, 'worldCard');

  const seen: string[] = [];
  const original = s.db.prepare.bind(s.db);
  s.db.prepare = (sql: string) => { seen.push(String(sql)); return original(sql); };
  const card = await world(s, 'worldCard');
  s.db.prepare = original;
  assert.equal(card.ok, true, JSON.stringify(card));
  assert.equal(card.data.view, 'worldCard');
  assert.equal(card.data.settingBinding,undefined);
  assert.deepEqual(card.data.entries.map((entry: any) => entry.id), ['setting', 'template', 'action', 'worldline', 'state']);
  assert.equal(seen.some(sql => sql.includes('noa_v3_collection_item')), false, '世界大卡不得读取 V5 状态分片');
  assert.equal(seen.some(sql => sql.includes('v4.worldline.library')), false, '世界大卡不得读取世界书正文');
  assert.equal(seen.some(sql => /noa_v3_doc/.test(sql)), true);
});

test('C1-02 Setting catalog is revision-bound and hides GM docs by viewer', async t => {
  const s = await setup();
  t.after(s.close);
  const bible = await s.publishDoc('world-bible', 'worldBible', 1, '世界观定义');
  const secret = await s.publishDoc('secret-fate', 'secrets', 1, '命运秘密', 'gm');
  const template = await s.publishTemplate('opening', 1, {
    worldBible: bible, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: [secret]
  });
  await s.bind(template);

  const gm = await world(s, 'listSettingDocuments', { viewer: 'gm' });
  const player = await world(s, 'listSettingDocuments', { viewer: 'player' });
  assert.equal(gm.ok, true, JSON.stringify(gm));
  assert.equal(gm.data.items.length, 2);
  assert.equal(gm.data.items.every((item: any) => item.metaSource === 'index'), true);
  assert.equal(player.data.items.length, 1);
  assert.equal(player.data.items[0].documentId, 'world-bible');
  assert.equal(gm.data.items.find(item=>item.documentId==='world-bible').digest,bible.digest);

  const page1 = await world(s, 'listSettingDocuments', { viewer: 'gm', limit: 1 });
  assert.ok(page1.data.nextCursor);
  const bible2 = await s.publishDoc('world-bible', 'worldBible', 2, '世界观定义修订');
  const template2 = await s.publishTemplate('opening', 2, {
    worldBible: bible2, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: [secret]
  });
  await s.bind(template2);
  const crossVersion = await world(s, 'listSettingDocuments', { viewer: 'gm', limit: 1, cursor: page1.data.nextCursor });
  assert.equal(crossVersion.ok, false);
  assert.equal(crossVersion.code, 'stale_cursor');
});

test('C1-03 Long setting document reassembles across UTF-8-safe pages', async t => {
  const s = await setup();
  t.after(s.close);
  const bible = await s.publishDoc('world-bible', 'worldBible', 1, LONG_TEXT);
  const template = await s.publishTemplate('opening', 1, {
    worldBible: bible, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: []
  });
  await s.bind(template);
  const before = await fingerprint(s);
  const meta = await world(s, 'readSettingDocument', {
    documentId: bible.documentId, view: 'meta'
  });
  assert.equal(meta.ok, true, JSON.stringify(meta));
  assert.equal(meta.data.contentLoaded, false);
  assert.equal(meta.data.fieldCount, 1);

  const chunks: string[] = [];
  let cursor: string | null = null;
  let firstBytes = 0;
  let sawSplitCJK = false;
  for (let page = 0; page < 300; page++) {
    const out: any = await world(s, 'readSettingDocument', {
      documentId: bible.documentId,
      view: 'value', path: '/chapter', maxBytes: 8000, ...(cursor ? { cursor } : {})
    });
    assert.equal(out.ok, true, JSON.stringify(out));
    chunks.push(out.data.value);
    if (!firstBytes) firstBytes = out.data.slice.bytes;
    sawSplitCJK = sawSplitCJK || /[\uD800-\uDFFF]$/.test(out.data.value);
    cursor = out.data.nextCursor;
    if (!cursor) break;
  }
  assert.equal(cursor, null, '长文档必须可读完');
  assert.equal(chunks.join(''), LONG_TEXT);
  assert.ok(firstBytes < 8000, '首段必须按预算截断');
  assert.equal(sawSplitCJK, false, '不得在 UTF-8 代理对中间切分');
  assert.equal(await fingerprint(s), before, '读取必须零副作用');

  const priorPage=await world(s,'readSettingDocument',{documentId:bible.documentId,view:'value',path:'/chapter',maxBytes:8000});
  const bible2 = await s.publishDoc('world-bible', 'worldBible', 2, LONG_TEXT + '补充');
  const template2 = await s.publishTemplate('opening', 2, {
    worldBible: bible2, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: []
  });
  await s.bind(template2);
  const stale = await world(s, 'readSettingDocument', {
    documentId: bible.documentId,
    view: 'value', path: '/chapter', maxBytes: 8000,cursor:priorPage.data.nextCursor
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale_cursor');
});

test('C1-04 Worldline detail exposes six V5 entries and rejects state reads on stale revision', async t => {
  const s = await setup();
  t.after(s.close);
  const bible = await s.publishDoc('world-bible', 'worldBible', 1, '世界观定义');
  const template = await s.publishTemplate('opening', 1, {
    worldBible: bible, axioms: [], prehistory: [], archetypes: [], factions: [], secrets: []
  });
  await s.bind(template);
  const before = await fingerprint(s);
  const lines = await world(s, 'listWorldlines');
  assert.equal(lines.ok, true, JSON.stringify(lines));
  assert.equal(lines.data.items[0].v5Enabled, true);
  const seen: string[] = [];
  const original = s.db.prepare.bind(s.db);
  s.db.prepare = (sql: string) => { seen.push(String(sql)); return original(sql); };
  const detail = await world(s, 'worldlineCard');
  s.db.prepare = original;
  assert.equal(detail.ok, true, JSON.stringify(detail));
  assert.deepEqual(detail.data.entries.map((entry: any) => entry.id).slice(1),
    ['actors', 'factions', 'spaces', 'noa', 'clocks', 'schedules']);
  assert.equal(seen.some(sql => sql.includes('noa_v3_collection_item')), false);
  const stale = await s.call('state_read', {
    campaignId: CAMPAIGN, worldlineId: WL, section: 'actors', view: 'list', expectedRevision: REVISION + 99
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'revision_conflict');
  assert.equal(await fingerprint(s), before, '所有 C1 读取零副作用');
});

test('FINAL empty world has a usable unbound worldline and shared setting edits do not advance state', async t=>{
  const s=await setup(); t.after(s.close);
  const before=await fingerprint(s);
  const detail=await world(s,'worldlineCard');assert.equal(detail.ok,true);assert.equal(detail.data.settingBinding,undefined);
  const empty=await world(s,'listSettingDocuments');assert.deepEqual(empty.data.items,[]);
  await s.publishDoc('shared','worldBible',1,'original');
  const read=await s.call('worldline_manage',{campaignId:CAMPAIGN,op:'readSettingDocument',documentId:'shared',view:'value',path:'/chapter'});
  assert.equal(read.data.value,'original');
  const conflict=await s.call('worldline_manage',{campaignId:CAMPAIGN,op:'deleteSettingDocument',documentId:'shared',expectedRevision:0});
  assert.equal(conflict.code,'revision_conflict');
  const removed=await s.call('worldline_manage',{campaignId:CAMPAIGN,op:'deleteSettingDocument',documentId:'shared',expectedRevision:1});
  assert.equal(removed.ok,true,JSON.stringify(removed));
  assert.equal(await fingerprint(s),before);
});

test('FINAL current template restarts without binding; default UI needs no Asset',async t=>{
  const s=await setup();t.after(s.close);
  const initial={actors:{'actor.new':{id:'actor.new',name:'开局'}},factions:{},spaces:{},noa:{},clocks:{main:{id:'main',name:'主时钟',now:0,unit:'day'}},schedules:{}};
  const saved=await s.call('worldline_manage',{campaignId:CAMPAIGN,op:'saveTemplate',expectedRevision:0,template:{templateId:'opening',title:'开局',initial}});
  assert.equal(saved.ok,true,JSON.stringify(saved));
  const restart=await s.call('worldline_manage',{campaignId:CAMPAIGN,worldlineId:'wl-new',op:'restart',templateId:'opening',expectedRevision:1,idempotencyKey:'final-new-worldline',rngSeed:7});
  assert.equal(restart.ok,true,JSON.stringify(restart));
  const detail=await s.call('worldline_manage',{campaignId:CAMPAIGN,worldlineId:'wl-new',op:'worldlineCard'});
  assert.equal(detail.data.v5Enabled,true);assert.equal(detail.data.settingBinding,undefined);
  const actor=await s.call('state_read',{campaignId:CAMPAIGN,worldlineId:'wl-new',section:'actors',view:'card',id:'actor.new'});
  assert.equal(actor.data.card.name,'开局');
  const before=await fingerprint(s);
  const ui=await s.call('ui_view',{campaignId:CAMPAIGN,worldlineId:'wl-new',surface:'v5'});
  assert.equal(ui.ok,true,JSON.stringify(ui));assert.equal(ui.data.builtin,'v5');assert.equal(ui.data.revision,1);
  assert.equal(await fingerprint(s),before);
});

test('V5.1 A2UI registration reuses existing UI index, private object and scoped reads', async t=>{
  const s=await setup();t.after(s.close);
  const objects=new Map<string,string>();
  Object.assign(s.env,{NOA_ASSETS:{
    put:async (key:string,value:string)=>{objects.set(key,value);},
    get:async (key:string)=>objects.has(key)?{text:async()=>objects.get(key)}:null
  }});
  const before=await s.db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER,CAMPAIGN,WL).first();
  const template={assetId:'actor.card',surface:'actor-card',version:1,label:'人物卡',director:'查看人物',mounts:['inline','page'],query:{section:'actors',id:'actor.a'},components:[{id:'root',component:'Text',text:{'@path':'/card/name'}}]};
  const manage=(op:string,args:Record<string,any>={})=>s.call('action_manage',{campaignId:CAMPAIGN,op,...args});
  const published=await manage('publishA2ui',{template});assert.equal(published.ok,true,JSON.stringify(published));
  assert.equal(objects.size,1);
  const duplicate=await manage('publishA2ui',{template});assert.equal(duplicate.data.duplicate,true);
  const conflict=await manage('publishA2ui',{template:{...template,label:'Changed'}});assert.equal(conflict.code,'asset_version_conflict');
  const activated=await manage('activateA2ui',{assetId:template.assetId,version:1,surface:template.surface,expectedDigest:null});assert.equal(activated.ok,true,JSON.stringify(activated));
  const list=await manage('listA2ui');assert.equal(list.data.items[0].director,'查看人物');
  const read=await s.call('ui_view',{campaignId:CAMPAIGN,worldlineId:WL,surface:template.surface});assert.equal(read.ok,true,JSON.stringify(read));
  assert.equal(read.data.builtin,'a2ui');assert.equal(read.data.revision,REVISION);
  assert.match(JSON.stringify(read.data.messages),/甲/);
  const bad=await manage('publishA2ui',{template:{...template,version:2,components:[{id:'root',component:'Text',text:{'@path':'/card/name'},action:{event:{name:'evil'}}}]}});assert.equal(bad.ok,false);
  const denied=await s.callAs('other-owner','action_manage',{campaignId:CAMPAIGN,op:'readA2ui',surface:template.surface,active:true});assert.notEqual(denied.ok,true);
  const stale=await manage('deactivateA2ui',{surface:template.surface,expectedDigest:null});assert.equal(stale.code,'revision_conflict');
  const key=[...objects.keys()][0];objects.set(key,'{}');
  const corrupted=await s.call('ui_view',{campaignId:CAMPAIGN,worldlineId:WL,surface:template.surface});assert.equal(corrupted.code,'asset_unavailable');
  const after=await s.db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER,CAMPAIGN,WL).first();
  assert.deepEqual(after,before);
});
