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
 const env={DB:db,NOA_REPAIR_OWNER:owner};
 const admin=async(input:any,as=owner)=>{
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
  assert.equal(catalog.status,200,JSON.stringify(catalog));assert.equal(catalog.body.source,'v5-authority');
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

test('Campaign export fails closed for missing/corrupt authority records',async()=>{
 const s=await setup();try{
  await s.db.prepare("UPDATE noa_v3_doc SET digest='corrupt' WHERE owner_id=? AND family='manifest:demo:wl-main'").bind(owner).run();
  const failed=await s.admin({action:'export',campaignId:'demo'});assert.equal(failed.status,409);assert.equal(failed.body.code,'export_incomplete');assert.equal(failed.body.snapshots,undefined);
 }finally{s.db.close();}
});

