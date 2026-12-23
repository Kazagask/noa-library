import test from 'node:test';
import assert from 'node:assert/strict';
import '../apps/sites/src/shared-hash.ts';
import { resolveAuth } from '../apps/sites/src/auth.js';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteV3AndActivate, cutoverFourWorldlinesV3, readAuthoritySnapshot } from '../apps/sites/src/storage-v3.js';
import { stateFromComponents } from '../apps/sites/src/state-core.js';
import { hashText } from '../packages/core/shared.ts';
import { cutoverEndpoint } from '../apps/sites/src/cutover-001.js';
import worker from '../apps/sites/src/worker.js';
import { tools } from '../apps/sites/src/tools.js';
const OWNER='save481-recovery', CAMPAIGN='FADING-STARS-EPIC-UAT-1212';
const req=(principal:string|null)=>new Request('https://sites.local/api/health',{headers:principal?{'oai-authenticated-user-id':principal}:{}});
test('CUTOVER-BIND: verified Sites principal maps to fixed owner; no caller override or bearer mixing',async()=>{
 const env={NOA_REPAIR_OWNER:'trusted',NOA_DATA_OWNER:OWNER};
 assert.equal((await resolveAuth(req('trusted'),env)).owner,OWNER);
 assert.equal((await resolveAuth(req(OWNER),env)).owner,null);
 assert.equal((await resolveAuth(req('other'),env)).owner,null);
 assert.equal((await resolveAuth(req(null),env)).owner,null);
 assert.equal((await resolveAuth(req('trusted'),{...env,NOA_AUTH_MODE:'bearer'})).owner,null);
 assert.equal((await resolveAuth(req('other'),{NOA_REPAIR_OWNER:'trusted'})).owner,'other');
 assert.equal(tools.length,13);
});
test('CUTOVER-ONE: read-only physical export, fixed gate, atomic CAS activation, archive preservation, consumed entry',async()=>{
 const db=new D1Sqlite();applyMigrations(db,'apps/sites');
 try{
  const vault=initialVault();const src=vault.campaigns.demo.lines['wl-main'];const worlds=['wl-astraea-multiverse','wl-econ002-test','wl-opening','wl-staging'];
  const lines:any={};
  for(const [i,w] of worlds.entries()){
   const s=structuredClone(src);s.manifest={...s.manifest,id:CAMPAIGN,worldId:CAMPAIGN,worldlineId:w};
   delete s.manifest.v5;
   s.working={...s.working,campaignId:CAMPAIGN,worldlineId:w};
   s.state={...s.state,campaignId:CAMPAIGN,worldId:CAMPAIGN,worldlineId:w,revision:10+i,actors:{legacy:{name:'既有人物',status:'alive'}},clock:{turn:i,period:'night'},flags:{archived:'unchanged'}};
   delete s.state.v5; lines[w]=s;
  }
  vault.campaigns={[CAMPAIGN]:{manifest:lines[worlds[0]].manifest,lines}};
  vault.active={campaignId:CAMPAIGN,worldlineId:worlds[0]};
  const init=await promoteV3AndActivate(db,OWNER,vault,{frozen:false});assert.equal(init.ok,true,JSON.stringify(init));
  // promote imports the fixture's object insertion order, while ordinary v50
  // writes use the reconstructed component order. Match that persisted hash
  // convention for this synthetic cutover source.
  for (const w of worlds) {
    const state=await stateFromComponents(db,OWNER,{campaignId:CAMPAIGN,worldlineId:w});
    await db.prepare('UPDATE noa_v3_revision SET state_hash=? WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind(hashText(JSON.stringify(state)),OWNER,CAMPAIGN,w).run();
  }
  const env={DB:db,NOA_REPAIR_OWNER:'trusted',NOA_DATA_OWNER:OWNER,NOA_CUTOVER_ENABLED:'1',NOA_CUTOVER_SECRET:'x'.repeat(64)};
  const post=async(body:any,tok='x'.repeat(64))=>{const u=new URL('https://sites.local/api/admin/cutover-001');return cutoverEndpoint(new Request(u,{method:'POST',headers:{'content-type':'application/json','x-noa-cutover-token':tok},body:JSON.stringify(body)}),env,u)};
  assert.equal((await post({op:'snapshot'},'bad')).status,404);
  const health=await worker.fetch(req('trusted'),env,{});assert.equal(health.status,200);
  assert.equal((await worker.fetch(req(OWNER),env,{})).status,401);
  const snap=await (await post({op:'snapshot'})).json();assert.equal(snap.ok,true);
  const pg=await (await post({op:'page',table:'noa_v3_revision',cursor:null})).json();assert.equal(pg.data.rows.length,4);
  const targets=Object.fromEntries(snap.data.revisions.map((x:any)=>[x.worldline_id,{revision:x.revision,memoryRevision:x.memory_revision,rngCursor:x.rng_cursor,stateHash:x.state_hash}]));
  const authority=await readAuthoritySnapshot(db,OWNER);
  const bad=await cutoverFourWorldlinesV3(db,OWNER,{expectedHead:snap.data.head+1,apply:true,backupSha256:'a'.repeat(64)},authority,targets);assert.equal(bad.ok,false);
  const badScope=structuredClone(targets);badScope[worlds[3]].revision++;
  const bad2=await cutoverFourWorldlinesV3(db,OWNER,{expectedHead:snap.data.head,apply:true,backupSha256:'a'.repeat(64)},authority,badScope);assert.equal(bad2.ok,false);
  const plan=await cutoverFourWorldlinesV3(db,OWNER,{expectedHead:snap.data.head,apply:false},authority,targets);assert.equal(plan.ok,true,JSON.stringify(plan));
  const applied=await cutoverFourWorldlinesV3(db,OWNER,{expectedHead:snap.data.head,apply:true,backupSha256:'a'.repeat(64)},authority,targets);assert.equal(applied.ok,true,JSON.stringify(applied));
  for(const p of applied.data.plans){const state=await stateFromComponents(db,OWNER,{campaignId:CAMPAIGN,worldlineId:p.worldlineId});assert.equal(state.revision,p.toRevision);assert.equal(hashText(JSON.stringify(state)),p.stateHash);assert.equal(state.flags.archived,'unchanged');assert.equal(state.v5.actors.legacy.id,'legacy');assert.equal(state.v5.clocks.main.unit,'turn');}
  const closed=await post({op:'page',table:'noa_v3_revision'});assert.equal(closed.status,409);assert.equal((await closed.json()).code,'cutover_already_complete');
 }finally{db.close();}
});
