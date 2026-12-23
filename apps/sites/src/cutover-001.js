// INFRA-001-only, one-shot maintenance. Not an MCP tool or legacy online path.
// Requires a separate deployment secret, the fixed data binding, and exact
// source revisions. Terminal receipt permanently consumes the entry.
import { hashText, sha256 } from '../../../packages/core/shared.ts';
import { cutoverFourWorldlinesV3, readAuthoritySnapshot } from './storage-v3.js';
const OWNER='save481-recovery';
const CAMPAIGN='FADING-STARS-EPIC-UAT-1212';
const TARGETS=Object.freeze({
 'wl-astraea-multiverse':{revision:293,memoryRevision:0,rngCursor:0,stateHash:'bed4186750014d19db1fbcc2cc958b1cfbf539114127659524c894ca0494c5e8'},
 'wl-econ002-test':{revision:8,memoryRevision:0,rngCursor:0,stateHash:'6af0b6fdc8df07562409b0e54b0e9b804d23d3f5c67799ba6bdbaba76faf515e'},
 'wl-opening':{revision:1822,memoryRevision:1261,rngCursor:62,stateHash:'c45c6a4feac3681c55c4146a33ee0ff9a54bb9bc8a083f9591437fdbe9216dd7'},
 'wl-staging':{revision:221,memoryRevision:0,rngCursor:8,stateHash:'2ab6b9830a2e84d5fc93f8c25575e85c27e9345d2ff45e14accdbe3f2bfb573b'}
});
const headers={'cache-control':'no-store','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff'};
const reply=(data,status=200)=>{const raw=JSON.stringify(data);return new Response(raw,{status,headers:{...headers,'x-noa-page-sha256':hashText(raw)}})};
const denied=()=>reply({ok:false,code:'cutover_disabled'},404);
function authorized(request,env){
 if(env.NOA_AUTH_MODE==='bearer'||env.NOA_DATA_OWNER!==OWNER||env.NOA_CUTOVER_ENABLED!=='1'||typeof env.NOA_CUTOVER_SECRET!=='string'||env.NOA_CUTOVER_SECRET.length<32)return false;
 const got=request.headers.get('x-noa-cutover-token')||'';
 const a=sha256(got),b=sha256(env.NOA_CUTOVER_SECRET);
 let diff=0;for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i);
 return diff===0;
}
const quote=s=>'"'+s.replaceAll('"','""')+'"';
async function tables(db){
 const rows=(await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name LIKE 'noa_%' ORDER BY name").all()).results;
 if(!rows.length||rows.some(r=>!/^noa_[a-z0-9_]+$/.test(r.name)))throw Error('unsupported_table');
 return rows;
}
async function snapshot(db){
 const pointer=await readAuthoritySnapshot(db,OWNER);
 const head=await db.prepare('SELECT version FROM noa_v3_head WHERE owner_id=?').bind(OWNER).first();
 const revisions=(await db.prepare('SELECT * FROM noa_v3_revision WHERE owner_id=? ORDER BY campaign_id,worldline_id').bind(OWNER).all()).results;
 const physical=[];
 for(const t of await tables(db)){
  const stats=await db.prepare('SELECT count(*) AS count'+(/WITHOUT ROWID/i.test(t.sql)?'':',coalesce(max(rowid),0) AS maxRowid')+' FROM '+quote(t.name)).first();
  physical.push({...t,...stats});
 }
 const data={pointer,head:head?.version??null,revisions,tables:physical};
 return {...data,digest:hashText(JSON.stringify(data))};
}
async function readPage(db,table,cursor){
 const t=(await tables(db)).find(t=>t.name===table);
 if(!t)throw Error('invalid_page');
 const name=quote(table),info=(await db.prepare('PRAGMA table_info('+name+')').all()).results;
 const without=/WITHOUT ROWID/i.test(t.sql);
 const keys=without?info.filter(c=>c.pk>0).sort((a,b)=>a.pk-b.pk).map(c=>quote(c.name)):['rowid'];
 if(!keys.length)throw Error('invalid_key');
 const tuple=keys.length===1?keys[0]:'('+keys.join(',')+')';
 const binds=keys.length===1?'?':'('+keys.map(()=>'?').join(',')+')';
 if(cursor!==null&&(!Array.isArray(cursor)||cursor.length!==keys.length||cursor.some(x=>typeof x!=='string'&&typeof x!=='number')))throw Error('invalid_page');
 const lower=cursor?' WHERE '+tuple+'>'+binds:'';
 const size=info.map(c=>'coalesce(length(CAST('+quote(c.name)+' AS BLOB)),0)').join('+');
 const cols=keys.map((k,i)=>k+' AS k'+i).join(',');
 const meta=(await db.prepare('SELECT '+cols+',('+size+') AS bytes FROM '+name+lower+' ORDER BY '+keys.join(',')+' LIMIT 200').bind(...(cursor??[])).all()).results;
 let bytes=0;let end=null;
 for(const m of meta){if(end&&bytes+m.bytes>950000)break;end=m;bytes+=m.bytes;}
 if(!end)return {rows:[],next:null};
 const last=keys.map((_,i)=>end['k'+i]);
 const where=lower+(cursor?' AND ':' WHERE ')+tuple+'<='+binds;
 const projection=without?'*':'rowid AS __cutover_rowid,*';
 const rows=(await db.prepare('SELECT '+projection+' FROM '+name+where+' ORDER BY '+keys.join(',')).bind(...(cursor??[]),...last).all()).results;
 return {rows,next:meta.length<200&&end===meta.at(-1)?null:last};
}
export async function cutoverEndpoint(request,env,url){
 if(!authorized(request,env))return denied();
 const db=env.DB;
 const done=await db.prepare('SELECT value FROM noa_v3_index WHERE owner_id=? AND kind=? AND key=?').bind(OWNER,'v5.cutover.001',CAMPAIGN).first();
 if(done)return reply({ok:false,code:'cutover_already_complete',receipt:JSON.parse(done.value)},409);
 const ptr=await readAuthoritySnapshot(db,OWNER);
 if(!ptr||ptr.target!=='v3'||Number(ptr.frozen)!==0)return reply({ok:false,code:'cutover_authority_invalid'},409);
 if(request.method==='GET'&&url.searchParams.get('op')==='r2-get'){
  if(!env.NOA_ASSETS)return reply({ok:false,code:'r2_missing'},409);
  const key=url.searchParams.get('key');const offset=Number(url.searchParams.get('offset')||0);
  if(!key||!Number.isSafeInteger(offset)||offset<0)return reply({ok:false,code:'invalid_range'},400);
  const obj=await env.NOA_ASSETS.get(key,{range:{offset,length:1048576}});
  if(!obj)return reply({ok:false,code:'object_not_found'},404);
  return new Response(obj.body,{headers:{'cache-control':'no-store','content-type':'application/octet-stream','x-noa-object-size':String(obj.size),'etag':obj.etag}});
 }
 if(request.method!=='POST')return denied();
 const args=await request.json();
 if(args.op==='snapshot')return reply({ok:true,data:await snapshot(db)});
 if(args.op==='page')return reply({ok:true,data:await readPage(db,args.table,args.cursor??null)});
 if(args.op==='r2-list'){
  if(!env.NOA_ASSETS)return reply({ok:false,code:'r2_missing'},409);
  const r=await env.NOA_ASSETS.list({limit:100,...(args.cursor?{cursor:args.cursor}:{})});
  return reply({ok:true,data:{objects:r.objects.map(o=>({key:o.key,size:o.size,etag:o.etag,uploaded:o.uploaded,customMetadata:o.customMetadata,httpMetadata:o.httpMetadata})),cursor:r.truncated?r.cursor:null}});
 }
 if(args.op==='plan'||args.op==='adapt'){
  const actual=await snapshot(db);
  if(actual.head!==args.expectedHead||actual.digest!==args.snapshotDigest)return reply({ok:false,code:'cutover_snapshot_changed'},409);
  if(args.op==='adapt'&&!/^[a-f0-9]{64}$/.test(args.backupSha256??''))return reply({ok:false,code:'backup_digest_required'},400);
  const result=await cutoverFourWorldlinesV3(db,OWNER,{...args,apply:args.op==='adapt'},ptr,TARGETS);
  return reply(result,result.ok?200:409);
 }
 return denied();
}
