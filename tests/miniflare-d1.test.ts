import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { sha256 } from '../packages/core/shared.ts';
import { V3_SCHEMA_SQL } from '../apps/sites/src/storage-v3.js';
import { COMPONENT_SCHEMA_SQL } from '../apps/sites/src/state-core.js';
import { seedDocument } from '../packages/local/host.ts';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';

let Miniflare: any = null;
try { ({ Miniflare } = await import('miniflare')); } catch {}

const TOOL_NAMES = [
  'session_bootstrap', 'worldline_manage', 'state_read', 'memory_recall', 'memory_record',
  'action_manage', 'action_query', 'action_execute', 'event_receipt', 'a2ui_manage',
  'director_query', 'ui_view', 'persona_manage'
];

test('Miniflare workerd D1 Binding 复用 Worker 契约', { skip: !Miniflare ? 'miniflare 未安装' : false }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-miniflare-'));
  const mf = new Miniflare({ modules: true, scriptPath: join(process.cwd(), 'apps/sites/dist/server/index.js'), modulesRules: [{ type: 'CompiledWasm', include: ['**/*.wasm'] }], d1Databases: ['DB'], bindings: { NOA_REPAIR_OWNER: 'miniflare-owner', NOA_ALLOW_LEGACY_GOVERNANCE: '0' }, compatibilityFlags: ['nodejs_compat'], persist: join(dir, 'd1') });
  try {
    const db: any = await mf.getD1Database('DB');
    for (const file of ['0000_vault.sql', '0001_shards.sql']) {
      const sql = readFileSync(join(process.cwd(), 'apps/sites/drizzle', file), 'utf8');
      for (const statement of sql.split('--> statement-breakpoint').flatMap(part => part.split(/;\s*(?:\n|$)/))) if (statement.trim()) await db.exec(statement.replace(/\s+/g, ' ').trim() + ';');
    }
    for (const sql of [...V3_SCHEMA_SQL, ...COMPONENT_SCHEMA_SQL]) await db.exec(sql.replace(/\s+/g, ' ').trim() + ';');
    const document = seedDocument();
    await promoteVault(db, 'miniflare-owner', { dryRun: false }, null, document);
    const active = await promoteV3AndActivate(db, 'miniflare-owner', document, { frozen: false });
    assert.equal((active as any).ok, true, JSON.stringify(active));
    const response = await mf.dispatchFetch('http://local/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'miniflare-owner' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    const json: any = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(json.result.tools.map((tool: any) => tool.name), TOOL_NAMES);
    const boot = await mf.dispatchFetch('http://local/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'miniflare-owner' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'session_bootstrap', arguments: { campaignId: 'demo', worldlineId: 'wl-main' } } }) });
    const bootJson: any = await boot.json();
    assert.equal(JSON.parse(bootJson.result.content[0].text).ok, true);
    let nextId = 2;
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await mf.dispatchFetch('http://local/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'miniflare-owner' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++nextId, method: 'tools/call', params: { name, arguments: args } })
      });
      assert.equal(response.status, 200);
      const json: any = await response.json();
      assert.ok(json.result?.content?.[0]?.text, JSON.stringify(json));
      return JSON.parse(json.result.content[0].text);
    };
    const admin = async (action: Record<string, unknown>) => {
      const r = await mf.dispatchFetch('http://local/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'miniflare-owner' }, body: JSON.stringify(action) });
      assert.equal(r.status, 200);
      return await r.json() as any;
    };

    // CUTOVER-001: retired tools are rejected on real workerd D1 as well.
    const retired = await call('event_commit', { campaignId: 'demo', worldlineId: 'wl-main', eventId: 'X', expectedRevision: 1, idempotencyKey: 'X-K', statePatch: { flags: { x: true } } });
    assert.equal(retired.ok, false);
    assert.equal(retired.code, 'unknown_tool');

    // 真实业务写入（V5 Action Runtime）→ 回执 → 状态推进 → 归档分页/摘要，全部经 workerd D1 绑定与 Worker 入口。
    const created = await call('worldline_manage', { op: 'createCampaign', campaignId: 'MINIFLARE', worldlineId: 'wl-main', title: 'workerd 契约世界', worldId: 'miniflare', idempotencyKey: 'miniflare-create' });
    assert.equal(created.ok, true, JSON.stringify(created));
    const template = await call('worldline_manage', { op: 'saveTemplate', campaignId: 'MINIFLARE', templateId: 'opening', expectedRevision: 0, template: { title: 'workerd 开局', initial: { actors: { 'actor.a': { id: 'actor.a', name: 'workerd 甲' } }, factions: {}, spaces: {}, noa: {}, clocks: { main: { id: 'main', name: '主时钟', now: 0, unit: 'day' } }, schedules: {} } } });
    assert.equal(template.ok, true, JSON.stringify(template));
    const restarted = await call('worldline_manage', { op: 'restart', campaignId: 'MINIFLARE', worldlineId: 'wl-write', templateId: 'opening', expectedRevision: template.data.revision, idempotencyKey: 'miniflare-restart', rngSeed: 20261223 });
    assert.equal(restarted.ok, true, JSON.stringify(restarted));
    assert.equal(restarted.data.revision, 1);
    assert.deepEqual(restarted.data.rng, { algorithm: 'mulberry32', seed: 20261223, cursor: 0 });
    const config = {
      rule: {
        kind: 'noa-v4-action-program/v1', params: { amount: 'integer' },
        stateScope: { reads: [], writes: ['x'] }, limits: { rngBudget: 1, maxEffects: 1 },
        v5: { adapter: 'noa-v5-operations/v1', effects: { x: { section: 'actors', id: 'actor.a', path: '/training' } } }
      }
    };
    const source = "globalThis.noaAction={run:function(ctx){var r=ctx.rng.draw();ctx.emit({op:'set',path:'x',value:r+ctx.params.amount});return {outcome:'SETTLED',projection:{draw:r}};}};";
    const saved = await call('action_manage', { campaignId: 'MINIFLARE', op: 'saveAction', actionId: 'miniflare.train', expectedRevision: 0, config, program: { language: 'javascript', source } });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const read = await call('state_read', { campaignId: 'MINIFLARE', worldlineId: 'wl-write', section: 'actors', view: 'list' });
    assert.equal(read.ok, true, JSON.stringify(read));
    const revision = Number(read.data.revision);
    assert.equal(revision, 1);
    const exec = await call('action_execute', { campaignId: 'MINIFLARE', worldlineId: 'wl-write', actionId: 'miniflare.train', expectedRevision: revision, idempotencyKey: 'MINIFLARE-EVENT-K', params: { amount: 7 } });
    assert.equal(exec.ok, true, JSON.stringify(exec));
    assert.equal(exec.data.outcome, 'SETTLED');
    assert.equal(exec.data.revision, revision + 1);
    const draw = exec.data.roll.draws[0].value;
    assert.ok(draw >= 1 && draw <= 100, JSON.stringify(exec.data.roll));
    const receipt = await call('event_receipt', { campaignId: 'MINIFLARE', worldlineId: 'wl-write', lookup: 'MINIFLARE-EVENT-K' });
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    assert.equal(receipt.data.receipt.id, exec.data.receipt.id);
    assert.equal(receipt.data.receipt.appliedRevision, revision + 1);
    const after = await call('state_read', { campaignId: 'MINIFLARE', worldlineId: 'wl-write', section: 'actors', id: 'actor.a', view: 'card' });
    assert.equal(after.ok, true, JSON.stringify(after));
    assert.ok(after.data.revision > revision, '业务写入必须推进 revision');
    assert.equal(after.data.card.training, draw + 7);
    const header = await admin({ action: 'backup' });
    assert.equal(header.format, 'noa-archive-v3', JSON.stringify(header));
    assert.equal(header.source, 'v5-authority');
    assert.ok(Number.isSafeInteger(header.pages) && header.pages >= 1, JSON.stringify(header));
    const chunks: Buffer[] = [];
    for (let page = 0; page < header.pages; page++) {
      const part = await admin({ action: 'backup', archiveId: header.archiveId, page });
      const bytes = Buffer.from(part.base64, 'base64');
      const expected = Math.min(header.pageBytes, header.bytes - page * header.pageBytes);
      assert.equal(part.page, page);
      assert.equal(bytes.length, expected);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), part.pageHash);
      chunks.push(bytes);
    }
    const archiveBytes = Buffer.concat(chunks);
    assert.equal(archiveBytes.length, header.bytes);
    const parsed = JSON.parse(archiveBytes.toString('utf8'));
    assert.equal(sha256(parsed), header.sha256);
  } finally { await mf.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('V5.1 workerd D1 + R2 bindings: publish activate read and disable, no world mutation', {skip:!Miniflare}, async()=>{
  const mf=new Miniflare({modules:true,scriptPath:join(process.cwd(),'apps/sites/dist/server/index.js'),modulesRules:[{type:'CompiledWasm',include:['**/*.wasm']}],d1Databases:['DB'],r2Buckets:['NOA_ASSETS'],bindings:{NOA_REPAIR_OWNER:'v51-smoke-owner',NOA_ALLOW_LEGACY_GOVERNANCE:'0'},compatibilityFlags:['nodejs_compat']});
  try{
    const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('NOA_ASSETS');
    for(const file of ['0000_vault.sql','0001_shards.sql']){
      const sql=readFileSync(join(process.cwd(),'apps/sites/drizzle',file),'utf8');
      for(const statement of sql.split('--> statement-breakpoint').flatMap(part=>part.split(/;\s*(?:\n|$)/)))if(statement.trim())await db.exec(statement.replace(/\s+/g,' ').trim()+';');
    }
    for(const sql of [...V3_SCHEMA_SQL,...COMPONENT_SCHEMA_SQL])await db.exec(sql.replace(/\s+/g,' ').trim()+';');
    const {initialVault}=await import('../apps/sites/src/vault.js'),document=initialVault(),base=document.campaigns.demo.lines['wl-main'];
    (base.state as any).v5={actors:{'actor.a':{id:'actor.a',name:'workerd actor'}},factions:{},spaces:{},noa:{},clocks:{},schedules:{}};
    (base.manifest as any).v5={enabled:true,migrationId:'fixture-v51-workerd',enabledAtRevision:base.state.revision};
    document.campaigns.demo.manifest=base.manifest;
    await promoteVault(db,'v51-smoke-owner',{dryRun:false},null,document);
    const active:any=await promoteV3AndActivate(db,'v51-smoke-owner',document,{frozen:false});assert.equal(active.ok,true,JSON.stringify(active));
    const scope={campaignId:'demo',worldlineId:'wl-main'};
    const call=async(name:string,args:Record<string,unknown>)=>{
      const r=await mf.dispatchFetch('http://local/api/tools',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-id':'v51-smoke-owner'},body:JSON.stringify({name,arguments:args})});assert.equal(r.status,200);return await r.json() as any;
    };
    const manage=(op:string,args:Record<string,unknown>={})=>call('a2ui_manage',{campaignId:'demo',op,...args});
    const fingerprint=()=>db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind('v51-smoke-owner','demo','wl-main').first();
    const before=await fingerprint();
    const template={assetId:'inspect',surface:'inspect',version:1,label:'inspect',director:'inspect actor',mounts:['inline','page'],query:{section:'actors',idParameter:'id'},components:[{id:'root',component:'Text',text:{'@path':'/card/name'}}]};
    const p=await manage('publishA2ui',{template});assert.equal(p.ok,true,JSON.stringify(p));
    const objects=await bucket.list();assert.equal(objects.objects.length,1);
    assert.equal((await manage('activateA2ui',{assetId:'inspect',surface:'inspect',version:1,expectedDigest:null})).ok,true);
    const view=await call('ui_view',{...scope,surface:'inspect',params:{id:'actor.a'},mount:'page'});assert.equal(view.ok,true,JSON.stringify(view));assert.match(JSON.stringify(view.data.messages),/workerd actor/);
    const boot=await call('session_bootstrap',{...scope,includeA2ui:true,maxBytes:20000});assert.equal(boot.data.a2ui.items[0].parameter,'id');
    await bucket.delete(objects.objects[0].key);
    assert.equal((await call('ui_view',{...scope,surface:'inspect',params:{id:'actor.a'}})).code,'asset_unavailable');
    assert.equal((await manage('deactivateA2ui',{surface:'inspect',expectedDigest:p.data.digest})).ok,true);
    assert.deepEqual(await fingerprint(),before);
  }finally{await mf.dispose();}
});
