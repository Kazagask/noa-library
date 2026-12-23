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
  const manage=(op:string,args:Record<string,any>={})=>s.call('a2ui_manage',{campaignId:CAMPAIGN,op,...args});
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
  const denied=await s.callAs('other-owner','a2ui_manage',{campaignId:CAMPAIGN,op:'readA2ui',surface:template.surface,active:true});assert.notEqual(denied.ok,true);
  const stale=await manage('deactivateA2ui',{surface:template.surface,expectedDigest:null});assert.equal(stale.code,'revision_conflict');
  const key=[...objects.keys()][0];objects.set(key,'{}');
  const corrupted=await s.call('ui_view',{campaignId:CAMPAIGN,worldlineId:WL,surface:template.surface});assert.equal(corrupted.code,'asset_unavailable');
  const after=await s.db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(OWNER,CAMPAIGN,WL).first();
  assert.deepEqual(after,before);
});

test('V5.1 parameterized surfaces, director index, rollback and mount guards', async t=>{
  const s=await setup();t.after(s.close);
  const objects=new Map<string,string>();
  Object.assign(s.env,{NOA_ASSETS:{put:async(k:string,v:string)=>objects.set(k,v),get:async(k:string)=>objects.has(k)?{text:async()=>objects.get(k)}:null}});
  const manage=(op:string,args:Record<string,any>={})=>s.call('a2ui_manage',{campaignId:CAMPAIGN,op,...args});
  const template={assetId:'inspect',surface:'inspect',version:1,label:'人物检视',director:'查看人物时使用',mounts:['inline','page','drawer','modal'],query:{section:'actors',idParameter:'characterId'},components:[{id:'root',component:'Text',text:{'@path':'/card/name'}}]};
  const scope={campaignId:CAMPAIGN,worldlineId:WL,surface:template.surface};
  for(const components of [[{id:'root',component:'Column',children:['root']}],[{id:'root',component:'Column',children:['missing']}],[{id:'root',component:'Text',text:{'@call':'formatString',args:{value:'evil'}}}]]){
    assert.equal((await manage('publishA2ui',{template:{...template,components}})).ok,false);
  }
  const p=await manage('publishA2ui',{template});assert.equal(p.ok,true,JSON.stringify(p));
  assert.equal((await manage('activateA2ui',{surface:template.surface,assetId:template.assetId,version:1,expectedDigest:null})).ok,true);
  const base=await fingerprint(s);
  for(const mount of template.mounts){
    const r=await s.call('ui_view',{...scope,mount,params:{characterId:'actor.a'},expectedRevision:REVISION});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.data.mount,mount);assert.match(JSON.stringify(r.data.messages),/甲/);
  }
  for(const args of [{},{params:{}},{params:{characterId:'actor.a',campaignId:CAMPAIGN}},{params:{characterId:'../etc'}},{params:{characterId:'actor.a'},expectedRevision:REVISION+1}]){
    assert.equal((await s.call('ui_view',{...scope,...args})).ok,false,JSON.stringify(args));
  }
  const minimal=await s.call('session_bootstrap',{campaignId:CAMPAIGN,worldlineId:WL});
  assert.equal(minimal.data.a2ui,undefined);
  const director=await s.call('session_bootstrap',{campaignId:CAMPAIGN,worldlineId:WL,includeA2ui:true,maxBytes:20000});
  assert.equal(director.ok,true,JSON.stringify(director));assert.equal(director.data.a2ui.items[0].parameter,'characterId');
  const nonGM=await s.call('session_bootstrap',{campaignId:CAMPAIGN,worldlineId:WL,viewer:'person.player',includeA2ui:true,maxBytes:20000});
  assert.equal(nonGM.data.a2ui,undefined);
  assert.equal(await fingerprint(s),base);
  const p2=await manage('publishA2ui',{template:{...template,version:2,mounts:['page']}});assert.equal(p2.ok,true,JSON.stringify(p2));
  assert.equal((await manage('activateA2ui',{surface:template.surface,assetId:template.assetId,version:2,expectedDigest:p.data.digest})).ok,true);
  assert.equal((await s.call('ui_view',{...scope,mount:'drawer',params:{characterId:'actor.a'}})).code,'invalid_arguments');
  assert.equal((await manage('activateA2ui',{surface:template.surface,assetId:template.assetId,version:1,expectedDigest:p2.data.digest})).ok,true);
  assert.equal((await manage('deactivateA2ui',{surface:template.surface,expectedDigest:p.data.digest})).ok,true);
  const off=await s.call('session_bootstrap',{campaignId:CAMPAIGN,worldlineId:WL,includeA2ui:true,maxBytes:20000});
  assert.deepEqual(off.data.a2ui.items,[]);
  assert.equal((await s.call('ui_view',{...scope,params:{characterId:'actor.a'}})).ok,false);
});

async function registerSmokeAction(s:any){
  const actionId='smoke.train';
  const config={rule:{kind:'noa-v4-action-program/v1',params:{amount:'integer'},stateScope:{reads:[],writes:['x']},limits:{rngBudget:0,maxEffects:1},v5:{adapter:'noa-v5-operations/v1',effects:{x:{section:'actors',id:'actor.a',path:'/training'}}}}};
  const source="globalThis.noaAction={run(ctx){ctx.emit({op:'set',path:'x',value:7});return {outcome:'SETTLED',projection:{value:7}}}};";
  const manage=(op:string,args:any={})=>s.call('action_manage',{campaignId:CAMPAIGN,op,...args});
  const manageA2ui=(op:string,args:any={})=>s.call('a2ui_manage',{campaignId:CAMPAIGN,op,...args});
  const action=await manage('saveAction',{actionId,expectedRevision:0,config,program:{language:'javascript',source}});assert.equal(action.ok,true,JSON.stringify(action));
  const template={assetId:'training',surface:'training',version:1,label:'训练',director:'训练',mounts:['inline'],query:{section:'actors',id:'actor.a'},actionBindings:{train:actionId},components:[{id:'root',component:'Column',children:['name','button']},{id:'name',component:'Text',text:{'@path':'/card/name'}},{id:'buttonLabel',component:'Text',text:'确认为合成人物训练'},{id:'button',component:'Button',child:'buttonLabel',action:{event:{name:'train',context:{amount:7}}}}]};
  const p=await manageA2ui('publishA2ui',{template});assert.equal(p.ok,true,JSON.stringify(p));
  assert.equal((await manageA2ui('activateA2ui',{assetId:'training',surface:'training',version:1,expectedDigest:null})).ok,true);
  return {actionId,digest:p.data.digest};
}

test('V5.1 registered Button uses existing Action CAS and does not bypass activation or params',async t=>{
  const s=await setup();t.after(s.close);
  const objects=new Map<string,string>();
  Object.assign(s.env,{NOA_ASSETS:{put:async(k:string,v:string)=>objects.set(k,v),get:async(k:string)=>objects.has(k)?{text:async()=>objects.get(k)}:null}});
  const {actionId,digest}=await registerSmokeAction(s);
  const scope={campaignId:CAMPAIGN,worldlineId:WL};
  const input={...scope,actionId,expectedRevision:REVISION,params:{amount:7},idempotencyKey:'v51-action-valid',uiBinding:{surface:'training',digest,sourceComponentId:'button',event:'train'}};
  const before=await fingerprint(s);
  assert.equal((await s.call('action_execute',{...input,params:{amount:8}})).code,'invalid_arguments');
  assert.equal((await s.call('action_execute',{...input,uiBinding:{...input.uiBinding,event:'other'}})).code,'permission_denied');
  assert.equal((await s.call('action_execute',{...input,uiBinding:{...input.uiBinding,digest:'wrong'}})).code,'revision_conflict');
  assert.equal(await fingerprint(s),before);
  const r=await s.call('action_execute',input);assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.data.receipt.appliedRevision,REVISION+1);
  const replay=await s.call('action_execute',input);assert.equal(replay.data.duplicate,true);assert.equal(replay.data.receipt.id,r.data.receipt.id);
  const read=await s.call('state_read',{...scope,section:'actors',id:'actor.a',view:'card'});assert.equal(read.data.card.training,7);
  assert.equal((await s.call('a2ui_manage',{campaignId:CAMPAIGN,op:'deactivateA2ui',surface:'training',expectedDigest:digest})).ok,true);
  assert.equal((await s.call('action_execute',{...input,expectedRevision:REVISION+1,idempotencyKey:'v51-action-disabled'})).code,'revision_conflict');
});

// Opt-in browser smoke against the actual bundled Worker over real HTTP,
// disposable SQLite and private filesystem object adapter. No production host.
test('V5.1 bundled Worker browser smoke: four tabs, publish, render, profile, deactivate', {skip:!process.env.PLAYWRIGHT_PATH}, async t=>{
  const s=await setup();t.after(s.close);
  const {createServer}=await import('node:http');
  const {mkdir,writeFile,readFile}=await import('node:fs/promises');
  const {dirname}=await import('node:path');
  const bundled=(await import('../apps/sites/dist/server/index.node.js')).default;
  const {chromium}=await import(process.env.PLAYWRIGHT_PATH!);
  const objectRoot=join(s.dir,'objects');
  const objectPath=(key:string)=>{assert.match(key,/^a2ui\/[a-f0-9]+\/[a-f0-9]+\/[a-f0-9]+\.json$/);return join(objectRoot,key);};
  Object.assign(s.env,{NOA_ASSETS:{put:async(key:string,v:string)=>{const p=objectPath(key);await mkdir(dirname(p),{recursive:true});await writeFile(p,v);},get:async(key:string)=>{try{const text=await readFile(objectPath(key),'utf8');return {text:async()=>text};}catch(e:any){if(e.code==='ENOENT')return null;throw e;}}}});
  const server=createServer(async(req,res)=>{
    try{
      const chunks=[];for await(const c of req)chunks.push(c);
      const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);
      headers.delete('oai-authenticated-user-id');
      if(!req.url?.startsWith('/unauth'))headers.set('oai-authenticated-user-id',OWNER);
      const path=req.url?.replace(/^\/unauth/,'')??'/';
      const r=await bundled.fetch(new Request('http://'+req.headers.host+path,{method:req.method,headers,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})}),s.env,{});
      res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
    }catch(e){console.error(e);res.writeHead(500);res.end('test adapter failed');}
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise<void>(r=>server.close(()=>r())));
  const url='http://127.0.0.1:'+(server.address() as any).port;
  assert.equal((await fetch(url+'/unauth/world')).status,401);
  const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
  t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(7000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  const initial={actors:{'actor.a':{id:'actor.a',name:'另一世界线'}},factions:{},spaces:{},noa:{},clocks:{},schedules:{}};
  const saved=await s.call('worldline_manage',{campaignId:CAMPAIGN,op:'saveTemplate',expectedRevision:0,template:{templateId:'smoke',title:'冒烟世界',initial}});assert.equal(saved.ok,true,JSON.stringify(saved));
  const restarted=await s.call('worldline_manage',{campaignId:CAMPAIGN,worldlineId:'wl-alt',op:'restart',templateId:'smoke',expectedRevision:1,idempotencyKey:'smoke-new-worldline',rngSeed:7});assert.equal(restarted.ok,true,JSON.stringify(restarted));
  const fingerprintBoth=()=>s.db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? ORDER BY worldline_id').bind(OWNER,CAMPAIGN).all();
  const before=await fingerprintBoth();
  await page.goto(url+'/world');
  await page.getByText('R401 · V5W / wl-main',{exact:true}).waitFor();
  assert.equal(await page.locator('nav button').count(),4);
  await page.locator('nav').getByText('图书馆',{exact:false}).click();
  await page.getByRole('button',{name:'人物',exact:true}).click();await page.getByRole('button',{name:'查看 甲',exact:true}).click();
  await page.getByText('全部字段',{exact:true}).waitFor();
  await page.locator('nav').getByText('管理',{exact:false}).click();
  const admin=page.locator('section[aria-label="管理"]');
  await admin.getByRole('button',{name:'A2UI 注册',exact:true}).click();
  const template={assetId:'smoke.inspect',surface:'smoke-inspect',version:1,label:'合成人物卡',director:'查看人物',mounts:['inline','page','drawer','modal'],query:{section:'actors',idParameter:'characterId'},components:[{id:'root',component:'Column',children:['name','draft']},{id:'name',component:'Text',text:{'@path':'/card/name'}},{id:'draft',component:'TextField',label:'临时备注',value:{'@path':'/draft/note'}}],draft:{note:''}};
  await admin.locator('textarea').fill(JSON.stringify(template));
  await admin.getByRole('button',{name:'发布不可变版本',exact:true}).click();
  await admin.getByText('已登记 smoke.inspect v1',{exact:false}).waitFor();
  await admin.getByRole('button',{name:'激活 v1',exact:true}).click();
  await admin.getByRole('button',{name:'确认',exact:true}).click();
  await admin.getByText('已激活 smoke-inspect v1',{exact:true}).waitFor();
  await page.locator('nav').getByText('世界',{exact:false}).click();
  const world=page.locator('section[aria-label="世界"]');
  await world.getByPlaceholder('输入 smoke-inspect 的 characterId').fill('actor.a');
  await world.getByRole('button',{name:'内嵌',exact:true}).click();
  await page.getByRole('article',{name:'合成人物卡 inline'}).getByText('甲',{exact:true}).waitFor();
  await page.getByRole('article',{name:'合成人物卡 inline'}).locator('input').fill('独立草稿');
  await world.getByRole('button',{name:'页面',exact:true}).click();
  await page.getByRole('article',{name:'合成人物卡 page'}).getByText('甲',{exact:true}).waitFor();
  assert.equal(await page.getByRole('article',{name:'合成人物卡 page'}).locator('input').inputValue(),'');
  assert.equal(await page.getByRole('article',{name:'合成人物卡 inline'}).locator('input').inputValue(),'独立草稿');
  await world.getByRole('button',{name:'抽屉',exact:true}).click();
  await page.getByRole('dialog').getByText('甲',{exact:true}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
  await world.getByRole('button',{name:'弹窗',exact:true}).click();
  await page.getByRole('dialog').getByText('甲',{exact:true}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
  await page.locator('select').nth(1).selectOption('wl-alt');
  await page.getByText('R1 · V5W / wl-alt',{exact:true}).waitFor();
  assert.equal(await page.getByRole('article',{name:'合成人物卡 inline'}).count(),0);
  const worldAlt=page.locator('section[aria-label="世界"]');
  await worldAlt.getByPlaceholder('输入 smoke-inspect 的 characterId').fill('actor.a');
  await worldAlt.getByRole('button',{name:'内嵌',exact:true}).click();
  await page.getByRole('article',{name:'合成人物卡 inline'}).getByText('另一世界线',{exact:true}).waitFor();
  await page.locator('nav').getByText('诺娅',{exact:false}).click();
  const noa=page.locator('section[aria-label="诺娅"]');
  await noa.getByText('人格标识 noa',{exact:true}).waitFor();
  await noa.getByRole('radio',{name:'夜巡者'}).click();
  await noa.getByRole('button',{name:'保存人格预设',exact:true}).click();
  await page.getByText('人格预设已提交并独立回读。模型执行仍待接入。',{exact:true}).waitFor();
  await noa.getByRole('radio',{name:'鹈鹕羽衣'}).click();
  await noa.getByRole('button',{name:'保存衣装配置',exact:true}).click();
  await page.getByText('衣装配置已提交并独立回读。模型执行仍待接入。',{exact:true}).waitFor();
  const profile=await s.call('persona_manage',{op:'load'});assert.equal(profile.data.core.preferences.noaHome.personality.name,'夜巡者');assert.equal(profile.data.core.preferences.noaHome.skin,'pelican');
  await page.locator('nav').getByText('管理',{exact:false}).click();
  const admin2=page.locator('section[aria-label="管理"]');
  await admin2.getByRole('button',{name:'A2UI 注册',exact:true}).click();
  await admin2.getByRole('button',{name:'停用 smoke-inspect',exact:true}).click();
  await admin2.getByRole('button',{name:'确认',exact:true}).click();
  await admin2.getByText('已停用 smoke-inspect',{exact:true}).waitFor();
  const after=await fingerprintBoth();
  assert.deepEqual(after,before);assert.deepEqual(errors,[]);
  // Explicit write scenario only after the zero-side-effect scenario is proven.
  await registerSmokeAction(s);
  await page.locator('nav').getByText('世界',{exact:false}).click();
  await page.locator('select').nth(1).selectOption(WL);
  await page.getByText('R401 · V5W / wl-main',{exact:true}).waitFor();
  const worldMain=page.locator('section[aria-label="世界"]');
  await worldMain.getByRole('button',{name:'内嵌',exact:true}).click();
  await page.getByText('确认为合成人物训练',{exact:true}).click();
  await page.getByText('已提交回执',{exact:false}).waitFor();
  const read=await s.call('state_read',{campaignId:CAMPAIGN,worldlineId:WL,section:'actors',id:'actor.a',view:'card'});
  assert.equal(read.data.card.training,7);assert.equal(read.data.revision,REVISION+1);
  assert.deepEqual(errors,[]);
});
