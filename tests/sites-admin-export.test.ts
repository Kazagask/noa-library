import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { hashText, stableStringify, sha256 } from '../packages/core/shared.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteV3AndActivate, createWorldlineV3, commitEventV3, actionManageV3, campaignCreateV3, v4IndexKey } from '../apps/sites/src/storage-v3.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import worker from '../apps/sites/src/worker.js';
import { page } from '../apps/sites/src/page.js';
import vm from 'node:vm';

const caller='authenticated-owner';
const owner='isolated-data-owner';
const large='秘密档案𠀋🌟\n'.repeat(6800);
const hash=(bytes: Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

async function setup() {
 const db = new D1Sqlite(); applyMigrations(db,join(process.cwd(),'apps/sites'));
 const doc=initialVault();
 await promoteVault(db,caller,{dryRun:false},null,doc); // stale V2 caller vault must never be exported
 const authority=initialVault();
 const snap=authority.campaigns.demo.lines['wl-main'];
 snap.state.extension={...snap.state.extension,exportLarge:large};
 const activated=await promoteV3AndActivate(db,owner,authority);
 assert.ok(activated.ok,JSON.stringify(activated));
 const fork=await createWorldlineV3(db,owner,{campaignId:'demo',from:'wl-main',to:'wl-export-test'});
 assert.ok(fork.ok,JSON.stringify(fork));
 const other=await promoteV3AndActivate(db,'other-owner',doc);assert.ok(other.ok,JSON.stringify(other));
 const changed=await commitEventV3(db,owner,{campaignId:'demo',worldlineId:'wl-main',eventId:'EX-TEST',idempotencyKey:'EX-TEST-K',expectedRevision:snap.state.revision,statePatch:{flags:{exportAuthority:true}},actor:caller});
 assert.ok(changed.ok,JSON.stringify(changed));
 const env={DB:db,NOA_REPAIR_OWNER:caller,NOA_RECOVERY_OWNER:owner,NOA_RECOVERY_MODE:'isolated'};
 const admin=async(input:any,as=caller)=>{
  const headers:Record<string,string>={'content-type':'application/json'};
  if(as)headers['oai-authenticated-user-id']=as;
  const res=await worker.fetch(new Request('https://test.site/api/admin',{method:'POST',headers,body:JSON.stringify(input)}),env,{});
  return {status:res.status,body:await res.json() as any};
 };
 const readEvidence=async()=>({head:await db.prepare('SELECT * FROM noa_v3_head ORDER BY owner_id').all(),rev:await db.prepare('SELECT * FROM noa_v3_revision ORDER BY owner_id,campaign_id,worldline_id').all(),tx:await db.prepare('SELECT count(*) n FROM noa_v3_tx').first(),events:await db.prepare('SELECT count(*) n FROM noa_v3_event').first(),rng:await db.prepare('SELECT count(*) n FROM noa_v3_rng').first(),legacy:await db.prepare('SELECT * FROM noa_head ORDER BY owner_id').all()});
 return {db,admin,readEvidence};
}

test('authority-aware Campaign export: owner mapping, selected campaign, large Unicode field, no state changes',async()=>{
 const s=await setup();try{
  const before=await s.readEvidence();
  const catalog=await s.admin({action:'export_catalog',ownerId:'other-owner'});
  assert.equal(catalog.status,200,JSON.stringify(catalog));assert.equal(catalog.body.source,'v3-authority');
  assert.ok(catalog.body.campaigns.find((c:any)=>c.id==='demo').worldlines.includes('wl-export-test'));
  const exported=await s.admin({action:'export',campaignId:'demo',ownerId:'other-owner'});
  assert.equal(exported.status,200,JSON.stringify(exported).slice(0,1000));
  const b=exported.body;assert.equal(b.source,'v3-authority');assert.equal(b.campaignId,'demo');
  assert.equal(b.snapshots['wl-main'].state.flags.exportAuthority,true);
  assert.equal(b.snapshots['wl-main'].state.extension.exportLarge,large);
  assert.ok(Buffer.byteLength(large)>92000);
  assert.equal(b.snapshots['wl-export-test'].state.extension.exportLarge,large);
  assert.equal(b.scopeRevisions['wl-main'].revision,b.snapshots['wl-main'].state.revision);
  assert.equal(b.snapshots['wl-export-test'].state.flags.exportAuthority,undefined);
  assert.equal((await s.admin({action:'export',campaignId:'unknown'})).status,404);
  assert.equal((await s.admin({action:'export',campaignId:'demo'},'other-owner')).status,403);
  assert.equal((await s.admin({action:'export'},'')).status,401);
  assert.deepEqual(await s.readEvidence(),before);
 }finally{s.db.close();}
});

test('V3 logical backup multi-worldline archive reconstructs and verifies every page; archived content is not legacy',async()=>{
 const s=await setup();try{
  const before=await s.readEvidence();
  const archiveId='ar-web-test';const header=await s.admin({action:'backup',archiveId,materialize:true});
  assert.equal(header.status,200,JSON.stringify(header));const h=header.body;
  assert.equal(h.integrity.valid,true);assert.equal(h.integrity.counts.campaigns,1);assert.equal(h.integrity.counts.worldlines,2);
  const chunks:Buffer[]=[];
  for(let i=0;i<h.pages;i++){
   const result=await s.admin({action:'backup',archiveId,page:i,materialize:false});
   assert.equal(result.status,200,JSON.stringify(result).slice(0,500));const p=result.body;
   const bytes=Buffer.from(p.base64,'base64');assert.equal(hash(bytes),p.pageHash);assert.equal(p.sha256,h.sha256);assert.equal(p.page,i);chunks.push(bytes);
  }
  const bytes=Buffer.concat(chunks);assert.equal(bytes.length,h.bytes);assert.equal(hash(bytes),h.sha256);
  const archive=JSON.parse(bytes.toString('utf8'));assert.equal(archive.document.campaigns.demo.lines['wl-main'].state.extension.exportLarge,large);assert.equal(archive.document.campaigns.demo.lines['wl-main'].state.flags.exportAuthority,true);
  assert.equal(hashText(stableStringify(archive)),h.sha256);
  assert.equal((await s.admin({action:'backup',archiveId:'ar-nothing',page:0})).body.code,'archive_not_materialized');
  assert.equal((await s.admin({action:'backup',archiveId,page:h.pages})).body.code,'invalid_cursor');
  assert.equal((await s.admin({action:'backup',archiveId,page:0},'other-owner')).status,403);
  assert.deepEqual(await s.readEvidence(),before);
 }finally{s.db.close();}
});

test('Campaign export fails closed for missing/corrupt authority records; browser script remains compilable',async()=>{
 const s=await setup();try{
  assert.doesNotThrow(()=>new vm.Script(page.match(/<script>([\s\S]+)<\/script>/)![1]));
  assert.ok(page.includes('请选择')||page.includes('选择 Campaign'));assert.ok(page.includes('export_catalog'));
  await s.db.prepare("UPDATE noa_v3_doc SET digest='corrupt' WHERE owner_id=? AND family='manifest:demo:wl-main'").bind(owner).run();
  const failed=await s.admin({action:'export',campaignId:'demo'});assert.equal(failed.status,409);assert.equal(failed.body.code,'export_incomplete');assert.equal(failed.body.snapshots,undefined);
 }finally{s.db.close();}
});


test('Action/UI export: immutable versions, active pointers, headless presentation, paginated complete source and owner isolation',async()=>{
 const s=await setup();try{
  const manage=async(op:string,params:any={},campaignId='demo',as=owner)=>{
   const r=await actionManageV3(s.db,as,{op,campaignId,...params});assert.ok(r.ok,JSON.stringify(r));return r.data;
  };
  const source='// 迁移🌟'.repeat(7000)+'\n globalThis.noaAction={run(){return {outcome:"OK"}}};';
  const program=(version:number)=>({schema:'noa-v4-action-program/v1',programId:'migrate.demo',version,language:'javascript',source:version===1?source:'globalThis.noaAction={run(){return {outcome:"OK"}}};'});
  for(let v=1;v<=18;v++)await manage('publishProgram',{program:program(v)});
  await manage('activateProgram',{programId:'migrate.demo',version:1});
  const asset={schema:'noa-v4-ui-asset/v1',assetId:'migrate.ui',version:1,surface:'migrate.panel',format:'html-fragment',html:'<section>旧 UI 🌟</section>',bindings:[]};
  for(let version=1;version<=2;version++)await manage('publishAsset',{asset:{...asset,version}});
  await manage('activateAsset',{assetId:asset.assetId,version:1,surface:asset.surface});
  const config={schema:'noa-v4-action-config/v1',campaignId:'demo',actionId:'migrate.act',version:1,rule:{kind:'noa-v4-action-program/v1',program:{programId:'migrate.demo',version:1,digest:sha256(source)},params:{},stateScope:{reads:[],writes:[]},limits:{rngBudget:0,maxEffects:1}},ui:{surface:asset.surface,assetId:asset.assetId,assetVersion:1,assetDigest:sha256({...asset,digest:undefined})}};
  await manage('publishConfig',{config});const {ui,...headless}=config;await manage('publishConfig',{config:{...headless,version:2,presentation:{mode:'native',instructions:'星夜紫'}}});
  await manage('activateConfig',{actionId:config.actionId,version:1});
  await manage('setCampaignPresentation',{expectedRevision:0,instructions:'银白风格'});
  const other=await campaignCreateV3(s.db,owner,{campaignId:'other-test',worldlineId:'wl-main',title:'Other Campaign',idempotencyKey:'ACTION-EXPORT-OTHER'});assert.ok(other.ok,JSON.stringify(other));
  await manage('saveAction',{actionId:'other.scope',expectedRevision:0,program:program(1),config:{rule:{...config.rule,v5:{adapter:'noa-v5-operations/v1',effects:{}}}}},'other-test');
  await manage('publishProgram',{program:{...program(1),programId:'other.owner'}},'demo','other-owner');
  const before=await s.readEvidence();
  const cat=await s.admin({action:'export_actions'});assert.equal(cat.status,200,JSON.stringify(cat));assert.equal(cat.body.totalCounts.programs,19);
  const all:any[]=[];let cursor:any;let pages=0;
  do{
   const r=await s.admin({action:'export_actions',campaignId:'demo',anchor:cat.body.anchor,...(cursor?{cursor}:{})});assert.equal(r.status,200,JSON.stringify(r).slice(0,300));assert.equal(r.body.anchor,cat.body.anchor);all.push(...r.body.records);cursor=r.body.nextCursor;pages++;
  }while(cursor);
  assert.ok(pages>1);assert.equal(all.length,26);
  const of=(type:string)=>all.filter(r=>r.type===type).map(r=>r.record);
  assert.equal(of('programs').length,18);assert.equal(of('programs').find(r=>r.version===1).source,source);assert.ok(Buffer.byteLength(source)>64000);
  assert.equal(of('activePrograms')[0].version,1);assert.equal(of('activeConfigs')[0].version,1);assert.equal(of('activeAssets')[0].version,1);
  assert.equal(of('configs').find(r=>r.version===2).presentation.instructions,'星夜紫');assert.equal(of('assets').length,2);
  assert.equal(of('campaignPresentation')[0].instructions,'银白风格');assert.ok(all.every(r=>!r.warning));
  const otherPage=await s.admin({action:'export_actions',campaignId:'other-test',anchor:cat.body.anchor});assert.equal(otherPage.body.records.length,3);assert.equal(otherPage.body.records.find(r=>r.type==='programs').record.programId,'other.scope');
  assert.equal((await s.admin({action:'export_actions',campaignId:'demo',anchor:cat.body.anchor},'other-owner')).status,403);
  assert.equal((await s.admin({action:'export_actions',campaignId:'missing',anchor:cat.body.anchor})).status,404);
  assert.equal((await s.admin({action:'export_actions',campaignId:'demo',anchor:cat.body.anchor,cursor:{kind:'bad',key:'oops'}})).status,400);
  assert.deepEqual(await s.readEvidence(),before);
  await manage('activateProgram',{programId:'migrate.demo',version:2});
  assert.equal((await s.admin({action:'export_actions',campaignId:'demo',anchor:cat.body.anchor})).body.code,'export_revision_conflict');
 }finally{s.db.close();}
});


test('Action/UI migration export preserves legacy active records instead of silently discarding them',async()=>{
 const s=await setup();try{
  const legacy={version:2,digest:'legacy-digest'};
  await s.db.prepare('INSERT INTO noa_v3_index VALUES (?,?,?,?)').bind(owner,'v4.action.active',v4IndexKey('demo','old-action'),JSON.stringify(legacy)).run();
  const cat=await s.admin({action:'export_actions'});
  const page=await s.admin({action:'export_actions',campaignId:'demo',anchor:cat.body.anchor});
  assert.equal(page.status,200);assert.deepEqual(page.body.records[0].record,legacy);
  assert.equal(page.body.records[0].warning,'legacy_definition_key_mismatch');assert.equal(page.body.records[0].sourceKey,v4IndexKey('demo','old-action'));
 }finally{s.db.close();}
});
