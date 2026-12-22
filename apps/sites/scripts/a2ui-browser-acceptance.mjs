// Run after npm ci, with Playwright available (PLAYWRIGHT_PATH may point to an
// existing test installation). CHROMIUM_EXECUTABLE may select local Chromium.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH??'playwright');
const result=await build({entryPoints:['src/a2ui-host.jsx'],bundle:true,write:false,format:'iife',globalName:'NoaA2uiHost',plugins:[{name:'a2ui-zod-compat',setup(b){b.onResolve({filter:/^zod$/},()=>({path:resolve('node_modules/zod/v3/index.js')}));}}],define:{'process.env.NODE_ENV':'"production"'}});
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://test.invalid/**',r=>r.fulfill({status:200,contentType:'text/html',body:'<div id="app"></div><div id="card"></div>'}));
  await page.goto('https://test.invalid/world');
  await page.addScriptTag({content:result.outputFiles[0].text});
  await page.evaluate(()=>{
    window.calls=[];
    window.profile={personaId:'noa',revision:1,core:{preferences:{preserve:true,noaHome:{personality:{name:'神女',model:'test-model',reasoning:'high'},skin:'default'}}}};
    window.api={callServerTool:async req=>{
      window.calls.push(req);
      const {name,arguments:a}=req;
      const data=name==='campaign_list'?{active:{campaignId:'test',worldlineId:'wl-test'},campaigns:[{id:'test',title:'测试世界',worldlines:['wl-test','wl-alt']}]}:
        name==='ui_view'?{builtin:'v5',campaignId:a.campaignId,worldlineId:a.worldlineId,revision:7}:
        name==='persona_load'?structuredClone(window.profile):
        name==='persona_update'?(()=>{if(a.expectedRevision!==window.profile.revision)throw Error('CAS');window.profile.core.preferences=a.patch.parts.preferences;window.profile.revision++;return {revision:window.profile.revision};})():
        name==='state_read'?{items:[{id:'p1',name:'合成人物'}],revision:7}:{entries:{},label:'合成世界'};
      return {structuredContent:{data}};
    }};
    NoaA2uiHost.renderWebShell(document.querySelector('#app'),window.api);
  });
  await page.getByText('合成世界',{exact:false}).waitFor();
  assert.equal(await page.locator('nav button').count(),4);
  assert.deepEqual(await page.locator('nav button').allTextContents(),['◈世界','✦诺娅','▤图书馆','⚙管理']);
  await page.locator('nav').getByText('图书馆',{exact:false}).click();
  await page.getByText('人物',{exact:true}).click();
  await page.getByText('合成人物',{exact:true}).waitFor();
  await page.locator('nav').getByText('诺娅',{exact:false}).click();
  await page.getByText('人格标识 noa',{exact:true}).waitFor();
  page.on('dialog',d=>d.accept());
  await page.locator('input').nth(3).fill('pelican');
  await page.getByText('保存衣装配置',{exact:true}).click();
  await page.getByRole('status').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.profile.core.preferences),{preserve:true,noaHome:{personality:{name:'神女',model:'test-model',reasoning:'high'},skin:'pelican'}});
  assert.equal(await page.evaluate(()=>window.profile.revision),2);
  await page.locator('nav').getByText('世界',{exact:false}).click();
  await page.locator('select').nth(1).selectOption('wl-alt');
  await page.getByText('R7 · test / wl-alt',{exact:true}).waitFor();
  assert.ok((await page.evaluate(()=>window.calls)).every(c=>!['state_commit','action_execute'].includes(c.name)));
  const component={id:'root',component:'Svg','@catalogId':'https://noa.local/catalogs/core/v1',markup:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="purple"/></svg>',description:'王庭纹章'};
  await page.evaluate(c=>NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',messages:NoaA2uiHost.wire([c])},document.querySelector('#card')),component);
  await page.getByRole('img',{name:'王庭纹章'}).waitFor();
  await page.evaluate(c=>NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',messages:NoaA2uiHost.wire([{...c,markup:'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'}])},document.querySelector('#card')),component);
  await page.getByText('SVG 已拒绝',{exact:false}).waitFor();
  await page.evaluate(()=>NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',messages:NoaA2uiHost.wire([{id:'root',component:'Column',children:['prose','progress']},{id:'prose',component:'RichMarkdown','@catalogId':'https://noa.local/catalogs/core/v1',text:'**任务状态**\n\n- 进度正常'},{id:'progress',component:'Progress','@catalogId':'https://noa.local/catalogs/core/v1',label:'任务',value:70}])},document.querySelector('#card')));
  await page.locator('#card strong').filter({hasText:'任务状态'}).waitFor();
  assert.equal(await page.locator('#card progress').getAttribute('value'),'70');
  await page.evaluate(()=>NoaA2uiHost.renderV5Builtin(window.api,{builtin:'a2ui',messages:NoaA2uiHost.wire([{id:'root',component:'Column',children:['grid','order']},{id:'grid',component:'ItemGrid','@catalogId':'https://noa.local/catalogs/core/v1',label:'背包',columns:2,items:[{id:'a',label:'长剑',detail:'装备'},{id:'b',label:'药水',detail:'消耗品'}]},{id:'order',component:'LocalOrder','@catalogId':'https://noa.local/catalogs/core/v1',label:'出战顺序',items:[{id:'a',label:'甲'},{id:'b',label:'乙'}]}])},document.querySelector('#card')));
  await page.getByRole('region',{name:'背包'}).getByText('长剑').waitFor();
  const order=page.getByRole('region',{name:'出战顺序'});
  await order.getByRole('button',{name:'乙 上移'}).click();
  assert.match(await order.locator('li').first().innerText(),/乙/);
  await order.getByRole('button',{name:'乙 下移'}).click();
  assert.match(await order.locator('li').first().innerText(),/甲/);
  assert.deepEqual(errors,[]);
  console.log('PASS: four tabs, scoped world switch, A2UI query interaction, NOA profile and skin CAS, Markdown + Progress, grid, local sort, SVG allow/reject; synthetic transport only');
}finally{await browser.close();}
