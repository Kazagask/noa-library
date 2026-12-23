// Standalone local browser acceptance for the unified NOA UI Kit preview
// (`/ui`) and the dual-theme design system. Boots the real A2UI host bundle in
// Chromium with a minimal read-only transport (shell campaign list only; the
// preview is presentation-only), then verifies:
//   - 星夜 / 晨曦 / 系统 (system) switching, runtime system-scheme following
//   - local `noa.theme` persistence and isolation from `noa.scope` / saves
//   - component inventory, interaction states and overlay geometry
//     (button radius 12px, card 16px, dialog/drawer 24px, touch target 44px)
//   - dual-theme text contrast (WCAG 2.x AA) on all rendered preview text
//   - mobile layout (375/390/402/430) with no horizontal overflow
// Optional: NOA_SHOT_DIR -> writes screenshots + contrast-audit.json.
// Synthetic transport only: this is NOT hosted business acceptance.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {mkdirSync, writeFileSync} from 'node:fs';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH??'playwright');
const SHOTS=process.env.NOA_SHOT_DIR||'';
if(SHOTS)mkdirSync(SHOTS,{recursive:true});

const result=await build({
  entryPoints:['src/a2ui-host.jsx'],bundle:true,write:false,format:'iife',globalName:'NoaA2uiHost',
  plugins:[{name:'a2ui-zod-compat',setup(b){b.onResolve({filter:/^zod$/},()=>({path:resolve('node_modules/zod/v3/index.js')}));}}],
  define:{'process.env.NODE_ENV':'"production"'}
});
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});

async function openPreview(width=390,height=844,path='/ui'){
  const page=await browser.newPage({viewport:{width,height}});
  page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://test.invalid/**',r=>r.fulfill({status:200,contentType:'text/html',body:'<div id="app"></div><div id="card"></div>'}));
  await page.goto('https://test.invalid'+path);
  await page.addScriptTag({content:result.outputFiles[0].text});
  await page.evaluate(()=>{
    window.state={calls:[]};
    window.api={callServerTool:async req=>{
      window.state.calls.push(req);
      const {name,arguments:a={}}=req;
      const data=(()=>{
        if(name==='worldline_manage'&&a.op==='listCampaigns')return {active:{campaignId:'test',worldlineId:'wl-test'},campaigns:[{id:'test',title:'测试世界',status:'active',worldlines:['wl-test','wl-alt'],v5ByWorldline:{'wl-test':true,'wl-alt':true}}]};
        if(name==='worldline_manage'&&a.op==='worldCard')return {view:'worldCard',id:'test',title:'测试世界',entries:[]};
        if(name==='worldline_manage'&&a.op==='listWorldlines')return {items:[{id:'wl-test',title:'wl-test'}]};
        if(name==='ui_view')return {builtin:'v5',campaignId:a.campaignId??'test',worldlineId:a.worldlineId??'wl-test',revision:7};
        if(name==='session_bootstrap')return {campaignId:'test',worldlineId:'wl-test',revision:7,state:{clock:{name:'星历',now:12,unit:'日'}},scene:{name:'星港'},memory:[],pendingSchedules:[],waitingOn:[],resume:{recent:[]},a2ui:[]};
        return {items:[]};
      })();
      return {structuredContent:{data}};
    }};
    NoaA2uiHost.renderWebShell(document.querySelector('#app'),window.api);
  });
  return {page,errors};
}

const themeOf=page=>page.evaluate(()=>{const el=document.querySelector('#app > div');return {pref:el?.dataset.themePref,mode:el?.dataset.theme,cls:el?.className??'',bg:el?getComputedStyle(el).backgroundColor:'',fg:el?getComputedStyle(el).color:''};});
const settle=(page,mode)=>page.waitForFunction(w=>document.querySelector('#app > div')?.dataset.theme===w,mode);

// ---------------------------------------------------------------------------
// 1) Interaction, theme and geometry checks at 390px
// ---------------------------------------------------------------------------
{
  const {page,errors}=await openPreview(390,844);
  const preview=page.locator('.noa-preview');
  await preview.locator('h1').filter({hasText:'NOA 组件与主题预览'}).waitFor();

  // presentation-only: the shell only performs its read-only scope reads;
  // the preview never calls a business or mutation tool.
  const calls=[...new Set((await page.evaluate(()=>window.state.calls)).map(c=>c.name))];
  assert.ok(calls.every(n=>['worldline_manage','ui_view'].includes(n)),'preview must stay read-only: '+calls.join(','));

  // default preference: system (not persisted until chosen)
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),null);
  const sys0=await themeOf(page);
  assert.equal(sys0.pref,'system');
  const prefersLight=await page.evaluate(()=>matchMedia('(prefers-color-scheme: light)').matches);
  assert.equal(sys0.mode,prefersLight?'light':'dark');
  assert.equal(await page.locator('[data-theme-option="system"]').getAttribute('aria-label'),'主题 · 系统（跟随系统，当前'+(prefersLight?'晨曦':'星夜')+'）');

  // 晨曦 Daybreak (light)
  await preview.getByRole('button',{name:'主题 · 晨曦',exact:true}).click();
  await settle(page,'light');
  let t=await themeOf(page);
  assert.equal(t.pref,'daybreak');assert.ok(t.cls.includes('noa-theme-light'));assert.ok(t.cls.includes('a2ui-light'));
  assert.equal(await preview.getByRole('button',{name:'主题 · 晨曦',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),'daybreak');
  const lightBg=t.bg, lightFg=t.fg;
  assert.equal(await page.evaluate(()=>document.documentElement.style.colorScheme),'light');

  // 星夜 Starlight (dark)
  await preview.getByRole('button',{name:'主题 · 星夜',exact:true}).click();
  await settle(page,'dark');
  t=await themeOf(page);
  assert.equal(t.pref,'starlight');assert.ok(t.cls.includes('noa-theme-dark'));assert.ok(t.cls.includes('a2ui-dark'));
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),'starlight');
  assert.notEqual(lightBg,t.bg,'background must resolve from theme tokens');
  assert.notEqual(lightFg,t.fg,'text colour must resolve from theme tokens');
  assert.equal(await page.evaluate(()=>document.documentElement.style.colorScheme),'dark');

  // 系统 System: follows OS scheme at runtime, label reflects the resolved mode
  await page.locator('[data-theme-option="system"]').click();
  await settle(page,prefersLight?'light':'dark');
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.theme')),'system');
  assert.equal((await themeOf(page)).pref,'system');
  const flipped=prefersLight?'dark':'light';
  await page.emulateMedia({colorScheme:flipped});
  await settle(page,flipped);
  assert.equal(await page.locator('[data-theme-option="system"]').getAttribute('aria-label'),'主题 · 系统（跟随系统，当前'+(flipped==='dark'?'星夜':'晨曦')+'）');
  await page.emulateMedia({colorScheme:prefersLight?'light':'dark'});
  await settle(page,prefersLight?'light':'dark');
  await page.emulateMedia({colorScheme:null});
  await settle(page,prefersLight?'light':'dark');

  // preference isolation: no world scope/save key is ever written by theming
  assert.equal(await page.evaluate(()=>localStorage.getItem('noa.scope')),null,'theme preference must stay isolated from world saves');
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).sort()),['noa.theme']);

  // persistence: a fresh mount reads `noa.theme` back
  await preview.getByRole('button',{name:'主题 · 晨曦',exact:true}).click();
  await settle(page,'light');
  await page.evaluate(()=>{NoaA2uiHost.renderWebShell(document.querySelector('#card'),window.api);});
  await page.waitForFunction(()=>document.querySelector('#card > div')?.dataset.theme==='light');
  const remount=page.locator('#card > div');
  assert.equal(await remount.getAttribute('data-theme-pref'),'daybreak');
  assert.ok((await remount.getAttribute('class')).includes('noa-theme-light'));
  await page.evaluate(()=>{document.querySelector('#card').remove();});
  await preview.getByRole('button',{name:'主题 · 星夜',exact:true}).click();
  await settle(page,'dark');

  // ---- component inventory & states (starlight)
  const btn=preview.getByRole('button',{name:'主要操作',exact:true});
  await btn.waitFor();
  const btnBox=await btn.boundingBox();
  assert.ok(btnBox&&btnBox.height>=44&&btnBox.width>=44,'primary button touch target >= 44px');
  assert.equal(await btn.evaluate(el=>getComputedStyle(el).borderRadius),'12px','button radius 12px');
  assert.equal(await btn.evaluate(el=>getComputedStyle(el).minHeight),'44px','button min-height 44px');
  // every elevation/radius contract
  assert.equal(await preview.locator('section.rounded-card').first().evaluate(el=>getComputedStyle(el).borderRadius),'16px','card radius 16px');
  assert.equal(await preview.locator('input').first().evaluate(el=>getComputedStyle(el).borderRadius),'12px','input radius 12px');
  assert.equal(await preview.locator('select').first().evaluate(el=>getComputedStyle(el).borderRadius),'12px','select radius 12px');
  // loading + disabled states
  const loadingBtn=preview.getByRole('button',{name:/保存中/});
  assert.equal(await loadingBtn.getAttribute('aria-busy'),'true');
  assert.equal(await loadingBtn.isDisabled(),true);
  assert.equal(await preview.getByRole('button',{name:'已禁用',exact:true}).isDisabled(),true);
  // inputs incl. error state
  const emailInput=preview.getByLabel('联系邮箱');
  await emailInput.fill('bad-email');
  await preview.getByText('请输入有效的邮箱地址',{exact:true}).waitFor();
  assert.equal(await emailInput.getAttribute('aria-invalid'),'true');
  const invalidBorder=await emailInput.evaluate(el=>getComputedStyle(el).borderColor);
  await emailInput.fill('noa@example.com');
  const validBorder=await emailInput.evaluate(el=>getComputedStyle(el).borderColor);
  assert.notEqual(invalidBorder,validBorder,'error state must change the field border');
  assert.equal(await emailInput.getAttribute('aria-invalid'),null);
  // select / checkbox / switch / radio / slider
  await preview.getByLabel('世界').selectOption('test2');
  assert.equal(await preview.getByLabel('世界').inputValue(),'test2');
  const cb=preview.getByRole('checkbox',{name:'未勾选'});
  assert.equal(await cb.getAttribute('aria-checked'),'false');
  await cb.click();assert.equal(await cb.getAttribute('aria-checked'),'true');
  assert.equal(await preview.getByRole('checkbox',{name:'部分选中（indeterminate）'}).getAttribute('aria-checked'),'mixed');
  const sw=preview.getByRole('switch',{name:'已关闭'});
  assert.equal(await sw.getAttribute('aria-checked'),'false');
  await sw.click();assert.equal(await sw.getAttribute('aria-checked'),'true');
  const radio=preview.getByRole('radio',{name:/星夜 · 星夜紫/});
  await radio.click();assert.equal(await radio.getAttribute('aria-checked'),'true');
  const slider=preview.getByRole('slider',{name:'思考强度'});
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await slider.getAttribute('aria-valuenow'),'65');
  assert.equal(await preview.getByText('65',{exact:true}).count()>=1,true);
  // tabs
  await preview.getByRole('tab',{name:'记录',exact:true}).click();
  assert.equal(await preview.getByRole('tab',{name:'记录',exact:true}).getAttribute('data-state'),'active');
  await preview.getByText('标签内容使用同一套排版刻度与令牌。',{exact:true}).waitFor();
  await preview.getByRole('tab',{name:'概览',exact:true}).click();
  // tooltip on hover (portalled, theme scoped)
  await preview.getByRole('button',{name:'编辑',exact:true}).hover();
  const tip=page.getByRole('tooltip').filter({hasText:'编辑条目'});
  await tip.waitFor();
  assert.ok((await tip.getAttribute('class')).includes('noa-theme-dark'));
  // toast: role=status in a polite live region, dismissible
  await preview.getByRole('button',{name:'成功通知',exact:true}).click();
  const toast=page.locator('[data-tone="success"]').filter({hasText:'操作成功'});
  await toast.waitFor();
  await toast.getByRole('button',{name:'关闭通知'}).click();
  await toast.waitFor({state:'detached'});
  // dialog (radius 24px): open, geometry, Esc closes
  await preview.getByRole('button',{name:'打开弹窗 Dialog',exact:true}).click();
  const modal=page.locator('dialog.noa-overlay.modal');
  await modal.getByText('弹窗示例',{exact:true}).first().waitFor();
  assert.equal(await modal.evaluate(el=>getComputedStyle(el).borderRadius),'24px','dialog radius 24px');
  assert.equal(await modal.evaluate(el=>el.open),true);
  assert.equal(await modal.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(17, 13, 34)');
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'preview-390-starlight-dialog.png')});
  await page.keyboard.press('Escape');
  await modal.waitFor({state:'detached'});
  // dialog closes via its footer confirm and fires a toast
  await preview.getByRole('button',{name:'打开弹窗 Dialog',exact:true}).click();
  await modal.getByRole('button',{name:'确认',exact:true}).click();
  await modal.waitFor({state:'detached'});
  await page.locator('[data-tone="success"]').filter({hasText:'已确认弹窗操作'}).waitFor();
  await page.waitForTimeout(360); // let the toast enter animation settle (scale -> 1) before geometry checks
  // drawer (bottom-anchored, top corners 24px)
  await preview.getByRole('button',{name:'打开底部抽屉 Drawer',exact:true}).click();
  const drawer=page.locator('dialog.noa-overlay.drawer');
  await drawer.getByText('底部抽屉',{exact:true}).first().waitFor();
  await page.waitForTimeout(400); // let the short rise animation settle before measuring geometry
  const ds=await drawer.evaluate(el=>{const s=getComputedStyle(el);const r=el.getBoundingClientRect();return {tl:s.borderTopLeftRadius,tr:s.borderTopRightRadius,left:Math.round(r.left),right:Math.round(r.right),bottom:Math.round(r.bottom),win:innerWidth};});
  assert.equal(ds.tl,'24px');assert.equal(ds.tr,'24px');
  assert.equal(ds.bottom,844,'drawer is anchored to the bottom edge');
  assert.equal(ds.left,0);assert.equal(ds.right,ds.win,'drawer spans the mobile viewport width');
  if(SHOTS)await page.screenshot({path:resolve(SHOTS,'preview-390-starlight-drawer.png')});
  await drawer.getByRole('button',{name:'完成',exact:true}).click();
  await drawer.waitFor({state:'detached'});
  await page.waitForTimeout(400); // "抽屉已关闭" toast enter animation settles

  // every visible button is at least 44x44px (Radix checkbox/radio boxes are
  // 20px visually but expose a 44px ::after hit area)
  const small=await preview.locator('button:visible').evaluateAll(els=>els.map(el=>{
    el.scrollIntoView({block:'center',inline:'center'});
    const r=el.getBoundingClientRect();const role=el.getAttribute('role');
    let w=Math.round(r.width),h=Math.round(r.height);
    if(role==='checkbox'||role==='radio'){
      const hit=document.elementFromPoint(r.left-10,r.top+r.height/2);
      if(hit===el||el.contains(hit)){w=44;h=44;}
    }
    return {label:el.getAttribute('aria-label')||el.textContent.trim().slice(0,14),role,w,h};
  }).filter(x=>x.w<44||x.h<44));
  assert.deepEqual(small,[],'all preview buttons must meet the 44x44 touch target');
  // every form control is at least 44px tall
  const shortInputs=await preview.locator('input:visible, select:visible, textarea:visible').evaluateAll(els=>els.filter(el=>el.type!=='checkbox'&&el.type!=='radio').map(el=>{const r=el.getBoundingClientRect();return {id:el.id,tag:el.tagName,h:Math.round(r.height)};}).filter(x=>x.h<44));
  assert.deepEqual(shortInputs,[],'all text inputs/selects must be at least 44px tall');

  // back to the shell route
  await preview.getByRole('button',{name:'返回世界',exact:true}).click();
  await page.locator('.noa-shell').waitFor();
  assert.equal(await page.evaluate(()=>location.pathname),'/world');
  await page.locator('nav.noa-nav button').first().waitFor();
  assert.equal(await page.locator('#app > div').getAttribute('data-theme-pref'),'starlight','shell shares the persisted theme preference');
  assert.deepEqual(errors,[],'no page errors on the preview route');
  await page.close();
  console.log('PASS: /ui preview — themes, persistence, isolation, states, overlays, touch targets');
}

// ---------------------------------------------------------------------------
// 2) Dual-theme screenshots + runtime WCAG text contrast audit
// ---------------------------------------------------------------------------
async function auditContrast(page){
  return page.evaluate(()=>{
    const parse=c=>{const m=c&&c.match(/rgba?\(([^)]+)\)/);if(!m)return null;const p=m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);return {r:p[0],g:p[1],b:p[2],a:p[3]??1};};
    const chan=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};
    const lum=c=>0.2126*chan(c.r)+0.7152*chan(c.g)+0.0722*chan(c.b);
    const blend=(fg,bg)=>({r:fg.r*fg.a+bg.r*(1-fg.a),g:fg.g*fg.a+bg.g*(1-fg.a),b:fg.b*fg.a+bg.b*(1-fg.a),a:1});
    const root=document.querySelector('.noa-preview');
    const effectiveBg=el=>{
      const layers=[];let n=el;
      while(n&&n.nodeType===1){const c=parse(getComputedStyle(n).backgroundColor);if(c&&c.a>0)layers.push(c);n=n.parentElement;}
      let base={r:255,g:255,b:255,a:1};
      for(let i=layers.length-1;i>=0;i--)base=blend(layers[i],base);
      return base;
    };
    const disabledOrFaded=el=>{let n=el;while(n&&n!==document.body){const cs=getComputedStyle(n);if(parseFloat(cs.opacity)<0.95||n.hasAttribute('disabled')||n.getAttribute('aria-disabled')==='true')return true;n=n.parentElement;}return false;};
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const seen=new Set();const rows=[];const failures=[];
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      const text=node.nodeValue.replace(/\s+/g,' ').trim();if(!text)continue;
      const el=node.parentElement;if(!el||seen.has(el))continue;seen.add(el);
      if(el.closest('[aria-hidden="true"]'))continue;
      if(disabledOrFaded(el))continue;
      const cs=getComputedStyle(el);if(cs.visibility==='hidden'||cs.display==='none')continue;
      const range=document.createRange();range.selectNodeContents(node);const rect=range.getBoundingClientRect();
      if(rect.width<1||rect.height<1)continue;
      const fg=parse(cs.color);if(!fg)continue;
      const bg=effectiveBg(el);const fgc=fg.a<1?blend(fg,bg):fg;
      const L1=lum(fgc),L2=lum(bg);const ratio=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
      const size=parseFloat(cs.fontSize);const weight=parseInt(cs.fontWeight,10)||400;
      const large=size>=24||(size>=18.66&&weight>=700);
      const need=large?3:4.5;
      const rgb=c=>'rgb('+[c.r,c.g,c.b].map(Math.round).join(',')+')';
      const row={text:text.slice(0,24),ratio:Math.round(ratio*100)/100,size:Math.round(size*10)/10,weight,need,tag:el.tagName.toLowerCase(),cls:String(el.className).slice(0,60),fg:rgb(fgc),bg:rgb(bg),raw:cs.color};
      rows.push(row);
      if(ratio+0.005<need)failures.push(row);
    }
    rows.sort((a,b)=>a.ratio-b.ratio);
    return {audited:rows.length,min:rows[0]?.ratio??null,minRow:rows[0]??null,failures};
  });
}

const auditReport={};
for(const [width,height] of [[390,844],[1280,900]]){
  for(const [pref,label,expectMode] of [['starlight','starlight','dark'],['daybreak','daybreak','light']]){
    const {page,errors}=await openPreview(width,height);
    const preview=page.locator('.noa-preview');
    await preview.locator('h1').filter({hasText:'NOA 组件与主题预览'}).waitFor();
    await page.locator(`[data-theme-option="${pref}"]`).click();
    await settle(page,expectMode);
    assert.equal((await themeOf(page)).pref,pref);
    // layout sanity: no horizontal overflow at every supported mobile width
    const overflow=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,win:innerWidth}));
    assert.ok(overflow.doc<=overflow.win+1,`preview horizontal overflow at ${width}px (${pref}): ${overflow.doc}>${overflow.win}`);
    // scroll to top so full-page screenshots start from the header
    await page.evaluate(()=>scrollTo(0,0));
    if(SHOTS){
      await page.screenshot({path:resolve(SHOTS,`preview-${width}-${label}.png`),fullPage:true});
      // dialog + drawer in daybreak too (starlight already captured above)
      if(pref==='daybreak'&&width===390){
        await preview.getByRole('button',{name:'打开弹窗 Dialog',exact:true}).click();
        await page.locator('dialog.noa-overlay.modal').getByText('弹窗示例',{exact:true}).first().waitFor();
        await page.screenshot({path:resolve(SHOTS,'preview-390-daybreak-dialog.png')});
        await page.locator('dialog.noa-overlay.modal').getByRole('button',{name:'关闭',exact:true}).click();
        await page.locator('dialog.noa-overlay.modal').waitFor({state:'detached'});
        await preview.getByRole('button',{name:'打开底部抽屉 Drawer',exact:true}).click();
        await page.locator('dialog.noa-overlay.drawer').getByText('底部抽屉',{exact:true}).first().waitFor();
        await page.screenshot({path:resolve(SHOTS,'preview-390-daybreak-drawer.png')});
        await page.locator('dialog.noa-overlay.drawer').getByRole('button',{name:'完成',exact:true}).click();
        await page.locator('dialog.noa-overlay.drawer').waitFor({state:'detached'});
      }
    }
    if(width===390){
      const audit=await auditContrast(page);
      auditReport[pref]=audit;
      if(SHOTS)writeFileSync(resolve(SHOTS,'contrast-audit.json'),JSON.stringify(auditReport,null,2));
      assert.ok(audit.audited>=60,`contrast audit must cover the preview text (${audit.audited})`);
      assert.deepEqual(audit.failures,[],`${pref} contrast failures: `+JSON.stringify(audit.failures.slice(0,6)));
    }
    assert.deepEqual(errors,[],`no page errors at ${width}px ${pref}`);
    await page.close();
  }
  // system theme follows an emulated dark OS at desktop width too
  if(width===1280){
    const {page,errors}=await openPreview(width,height);
    await page.locator('.noa-preview h1').waitFor();
    await page.emulateMedia({colorScheme:'dark'});
    await page.locator('[data-theme-option="system"]').click();
    await settle(page,'dark');
    if(SHOTS)await page.screenshot({path:resolve(SHOTS,'preview-1280-system-dark.png'),fullPage:true});
    await page.emulateMedia({colorScheme:'light'});
    await settle(page,'light');
    if(SHOTS)await page.screenshot({path:resolve(SHOTS,'preview-1280-system-light.png'),fullPage:true});
    assert.deepEqual(errors,[]);
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// 3) Remaining mobile widths (375 / 402 / 430) overflow + touch sanity
// ---------------------------------------------------------------------------
for(const width of [375,402,430]){
  const {page,errors}=await openPreview(width,860);
  await page.locator('.noa-preview h1').waitFor();
  const overflow=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,win:innerWidth}));
  assert.ok(overflow.doc<=overflow.win+1,`preview horizontal overflow at ${width}px: ${overflow.doc}>${overflow.win}`);
  const header=await page.locator('.noa-preview header').boundingBox();
  assert.ok(header&&header.height>=44);
  assert.deepEqual(errors,[],`no page errors at ${width}px`);
  await page.close();
  console.log(`PASS: preview layout ${width}px`);
}

await browser.close();
if(SHOTS){
  writeFileSync(resolve(SHOTS,'contrast-audit.json'),JSON.stringify(auditReport,null,2));
}
console.log(JSON.stringify({ok:true,contrast:Object.fromEntries(Object.entries(auditReport).map(([k,v])=>[k,{audited:v.audited,min:v.min,minRow:v.minRow?.text,failures:v.failures.length}]))}));
console.log('PASS: NOA UI Kit preview + dual-theme local browser acceptance (synthetic transport; hosted acceptance pending)');
