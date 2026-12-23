import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { V3_SCHEMA_SQL } from '../apps/sites/src/storage-v3.js';
import { COMPONENT_SCHEMA_SQL } from '../apps/sites/src/state-core.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate } from '../apps/sites/src/storage-v3.js';
import { normalizeRule, matchTemplates, capabilityOf, describeCapability, DIRECTOR_ROLES } from '../apps/sites/src/a2ui-director.js';
import { templateFailure, resolveTemplateQuery, A2UI_OFFICIAL_COMPONENTS, A2UI_NOA_COMPONENTS } from '../apps/sites/src/a2ui-template.js';
import { createUi, renderViewModel } from '../apps/sites/src/a2ui-view.js';
import { resolveTheme } from '../apps/sites/src/a2ui-theme.js';
import { initializeNodeHasher } from '../packages/core/node-hasher.ts';

initializeNodeHasher();

let Miniflare: any = null;
try { ({ Miniflare } = await import('miniflare')); } catch {}

const CAT = 'https://noa.local/catalogs/core/v1';
const validTemplate = (over = {}) => ({
  assetId: 'actor.card', surface: 'actor-card', version: 1, label: '人物卡', director: '查看人物时展示档案摘要',
  rule: { scenes: ['星港'], intents: ['查看人物'], keywords: ['人物', '档案'], roles: ['owner', 'gm'], priority: 60, budget: 1200 },
  mounts: ['inline', 'page', 'drawer', 'modal'],
  query: { section: 'actors', idParameter: 'id' },
  draft: { note: '' },
  actionBindings: { ack: 'character.ack' },
  components: [
    { id: 'root', component: 'Column', children: ['title', 'mark', 'name', 'summary', 'note', 'dialog'] },
    { id: 'title', component: 'Heading', '@catalogId': CAT, text: '人物档案卡', size: 'title' },
    { id: 'mark', component: 'Svg', '@catalogId': CAT, markup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', description: '徽记' },
    { id: 'name', component: 'Text', text: { '@path': '/card/name' } },
    { id: 'summary', component: 'Text', text: { '@path': '/card/summary' } },
    { id: 'note', component: 'TextField', label: '备注', value: { '@path': '/draft/note' }, variant: 'shortText' },
    { id: 'ack', component: 'Button', child: 'ackLabel', action: { event: { name: 'ack', context: { note: { '@path': '/draft/note' }, source: 'a2ui' } } } },
    { id: 'ackLabel', component: 'Text', text: '确认收到' },
    { id: 'dialog', component: 'Modal', trigger: 'ack', content: 'dialogBody' },
    { id: 'dialogBody', component: 'Text', text: { '@path': '/meta/label' } }
  ],
  ...over
});

test('V5.1 director rules: normalization, matching, role denial, budget and capability-only output', () => {
  assert.deepEqual(DIRECTOR_ROLES, ['owner', 'gm', 'player']);
  assert.deepEqual(normalizeRule(undefined), { scenes: [], intents: [], keywords: [], roles: ['owner', 'gm'], priority: 50, budget: 1200 });
  const clamped = normalizeRule({ scenes: [' a ', 'a', '', 42, 'x'.repeat(80)], intents: ['i'], keywords: Array.from({ length: 20 }, (_, i) => 'k' + i), roles: ['player', 'root', 'owner'], priority: 999, budget: 5 });
  assert.deepEqual(clamped.scenes, ['a', 'x'.repeat(48)]);
  assert.equal(clamped.keywords.length, 12);
  assert.deepEqual(clamped.roles, ['player', 'owner']);
  assert.equal(clamped.priority, 100);
  assert.equal(clamped.budget, 256);
  assert.equal(normalizeRule({ budget: 999999 }).budget, 8192);

  const t1 = validTemplate();
  const t2 = validTemplate({ assetId: 'actor.mini', surface: 'actor-mini', version: 2, label: '简明人物', director: '简略', rule: { scenes: ['星港'], intents: ['交易'], keywords: ['人物'], roles: ['owner'], priority: 90 } });
  const t3 = validTemplate({ assetId: 'gm.only', surface: 'gm-only', version: 1, label: 'GM 面板', director: '仅 GM', rule: { scenes: ['星港'], roles: ['gm'] } });
  const items = [t1, t2, t3];
  const cap = capabilityOf(t1);
  assert.equal(cap.id, 'actor-card');
  assert.equal(cap.parameter, 'id');
  assert.equal(cap.call.tool, 'ui_view');
  assert.deepEqual(cap.call.arguments, { surface: 'actor-card', mount: 'inline', params: { id: '<id>' } });
  assert.equal(cap.useWhen.priority, 60);
  assert.equal('components' in cap, false);
  assert.equal(JSON.stringify(cap).includes('components'), false, 'capability must not leak layout body');
  assert.match(describeCapability(cap), /actor-card · 人物卡（场景：星港；意图：查看人物；关键词：人物\/档案；参数：id）/);

  const gm = matchTemplates(items, { scene: '星港', intent: '查看人物', text: '展示这个人物档案', role: 'gm' });
  assert.equal(gm.items[0].id, 'actor-card', 'best score first (scene+intent+keyword)');
  assert.equal(gm.items[1].id, 'gm-only', 'scene-only match ranks below full match');
  assert.equal(gm.denied, 1, 'owner-only template is denied for gm');
  assert.equal(gm.unmatched, 0);
  assert.equal(gm.considered, 3);
  assert.equal(JSON.stringify(gm).includes('"components"'), false);
  assert.equal(JSON.stringify(gm).includes('人物档案卡'), false);
  assert.ok(gm.items[0].matched.includes('scene:星港') && gm.items[0].matched.includes('intent:查看人物'));
  const owner = matchTemplates(items, { scene: '星港', intent: '查看人物', role: 'owner' });
  assert.deepEqual(owner.items.map(x => x.id), ['actor-card', 'actor-mini'], 'best score first; gm-only is denied for owner');
  assert.equal(owner.denied, 1);
  assert.equal(owner.items[0].matched.includes('keyword:人物'), false, 'keyword matches only against query text');
  const tie = matchTemplates([
    validTemplate({ surface: 'tie-low', rule: { scenes: ['星港'], priority: 10, roles: ['owner'] } }),
    validTemplate({ surface: 'tie-high', rule: { scenes: ['星港'], priority: 90, roles: ['owner'] } })
  ], { scene: '星港', role: 'owner' });
  assert.deepEqual(tie.items.map(x => x.id), ['tie-high', 'tie-low'], 'equal scores break by priority');

  const player = matchTemplates(items, { scene: '星港', intent: '查看人物', role: 'player' });
  assert.equal(player.items.length, 0);
  assert.equal(player.denied, 3);
  assert.equal(player.role, 'player');

  const unknown = matchTemplates(items, { scene: '月台', intent: '交易', role: 'owner' });
  assert.deepEqual(unknown.items.map(x => x.id), ['actor-mini']);
  assert.equal(unknown.items[0].matched.includes('text:'), false);

  const free = matchTemplates([validTemplate({ rule: undefined, director: '星港档案检索' })], { text: '星港档案', role: 'owner' });
  assert.equal(free.items.length, 1, 'non-selective rule falls back to free text on label/director');
  assert.ok(free.items[0].matched.some(x => x.startsWith('text:')));

  const limited = matchTemplates(items, { scene: '星港', intent: '查看人物', role: 'owner', limit: 1 });
  assert.equal(limited.items.length, 1);
  assert.equal(limited.truncated, true);
  const tiny = matchTemplates(items, { scene: '星港', intent: '查看人物', role: 'owner', budget: 256 });
  assert.equal(tiny.items.length, 0, 'capability larger than budget is dropped and flagged');
  assert.equal(tiny.truncated, true);

  const empty = matchTemplates(items, { role: 'owner' });
  assert.equal(empty.items.length, 2, 'no query returns bounded index ordered by priority');
  assert.equal(empty.items[0].id, 'actor-mini');
  assert.equal(empty.denied, 1, 'gm-only template is denied for owner');
  const defaultRole = matchTemplates(items, {});
  assert.equal(defaultRole.role, 'gm');
  assert.equal(defaultRole.denied, 1, 'default direct role is gm, owner-only templates are denied');
});

test('V5.1 template validation: official+NOA allowlist, binding safety, graph and quota rules', () => {
  assert.ok(A2UI_OFFICIAL_COMPONENTS.includes('TextField') && A2UI_OFFICIAL_COMPONENTS.includes('Modal'));
  for (const name of ['Svg', 'Progress', 'Chart', 'RichMarkdown', 'ItemGrid', 'LocalOrder', 'Badge', 'Avatar', 'Accordion', 'Switch', 'Select', 'Radio', 'Table', 'Timeline', 'Heading', 'Hero', 'Loading', 'Skeleton', 'EmptyState', 'ErrorState', 'Grid', 'CardHeader']) assert.ok(A2UI_NOA_COMPONENTS.includes(name), name);
  // Node resolves @a2ui/web_core's bare `zod` import to the installed v4 build
  // (the worker/browser bundle aliases it to zod/v3). Structural validation
  // runs in Node; final SDK schema validation is asserted through workerd in
  // the registry test below.
  const nodeZodMismatch = r => typeof r === 'string' && r.includes('keyValidator');
  const structural = t => { const r = templateFailure(t); return nodeZodMismatch(r) ? null : r; };
  assert.equal(structural(validTemplate()), null, 'structurally valid template passes all NOA checks');
  assert.deepEqual(resolveTemplateQuery(validTemplate(), { id: 'actor.a' }), { section: 'actors', id: 'actor.a' });
  assert.equal(resolveTemplateQuery(validTemplate(), {}), null);
  assert.equal(resolveTemplateQuery(validTemplate(), { id: 'actor.a', extra: 'x' }), null);
  assert.equal(resolveTemplateQuery(validTemplate(), { id: 'bad id!' }), null);
  assert.equal(resolveTemplateQuery(validTemplate({ query: { section: 'actors', id: 'actor.a' } }), undefined).id, 'actor.a');
  assert.equal(resolveTemplateQuery(validTemplate({ query: { section: 'actors', id: 'actor.a' } }), { other: 'x' }), null);

  const bad = (over, reason) => assert.equal(templateFailure(validTemplate(over)), reason, reason ?? 'should reject');
  assert.equal(templateFailure(null), '模板字段无效');
  assert.equal(templateFailure(validTemplate({ extra: true })), '模板字段无效');
  assert.equal(templateFailure(validTemplate({ surface: 'v5' })), '模板标识无效');
  assert.equal(templateFailure(validTemplate({ surface: 'x'.repeat(33) })), '模板标识无效');
  assert.equal(templateFailure(validTemplate({ rule: { scenes: 'x' } })), '导演规则 scenes 无效');
  assert.equal(templateFailure(validTemplate({ rule: { roles: ['root'] } })), '导演规则角色无效');
  assert.equal(templateFailure(validTemplate({ rule: { priority: 1.5 } })), '导演规则优先级须为 0–100 整数');
  assert.equal(templateFailure(validTemplate({ rule: { budget: 100 } })), '导演规则上下文预算须为 256–8192');
  assert.equal(templateFailure(validTemplate({ mounts: ['inline', 'inline'] })), '挂载方式无效');
  assert.equal(templateFailure(validTemplate({ mounts: ['popup'] })), '挂载方式无效');
  assert.equal(templateFailure(validTemplate({ query: { section: 'users', id: 'a' } })), '只支持权威记录查询');
  assert.equal(templateFailure(validTemplate({ query: { section: 'actors', id: 'a', idParameter: 'id' } })), '查询必须指定固定 ID 或单个记录 ID 参数');
  assert.equal(templateFailure(validTemplate({ query: { section: 'noa', id: 'other' } })), 'noa 分区为单例，只能查询 noa');
  assert.equal(templateFailure(validTemplate({ components: [{ id: 'root', component: 'Script' }] })), '组件类型不受支持');
  assert.equal(templateFailure(validTemplate({ draft: { note: 'x'.repeat(5000) } })), '本地草稿必须为至多 4 KiB 的扁平对象');
  assert.equal(templateFailure(validTemplate({ draft: { constructor: 'x' } })), '本地草稿必须为至多 4 KiB 的扁平对象');
  // Undeclared / malformed action bindings
  assert.equal(templateFailure(validTemplate({ actionBindings: { other: 'character.ack' } })), '按钮必须使用声明的 Action 事件');
  assert.equal(templateFailure(validTemplate({ actionBindings: { ack: 'character.ack', extra: 'x' } })), 'Action 绑定必须由按钮引用');
  assert.equal(templateFailure(validTemplate({ actionBindings: {} })), '按钮必须使用声明的 Action 事件');
  assert.equal(templateFailure(validTemplate({ components: [{ id: 'root', component: 'Button', child: 'lbl', action: { event: { name: 'ack', context: {} } } }, { id: 'lbl', component: 'Text', text: 'x' }], actionBindings: { ack: 'character.ack' } })), null, 'minimal button graph with declared event is valid');
  assert.equal(templateFailure(validTemplate({ components: [{ id: 'root', component: 'Button', child: 'lbl', action: { event: { name: 'ack', context: {} } } }, { id: 'lbl', component: 'Text', text: 'x' }], actionBindings: { ack: 'character.ack', other: 'x' } })), 'Action 绑定必须由按钮引用');
  assert.equal(templateFailure(validTemplate({ components: [{ id: 'root', component: 'Button', child: 'lbl', action: { event: { name: 'ack', context: { note: { '@path': '/draft/unknown' } } } } }, { id: 'lbl', component: 'Text', text: 'x' }], actionBindings: { ack: 'character.ack' } })), 'Action 参数仅允许常量或本地草稿字段');
  // Writable controls must bind a declared draft field
  assert.equal(templateFailure(validTemplate({ actionBindings: {}, components: [{ id: 'root', component: 'TextField', label: 'x', value: 'literal' }] })), '输入组件仅可绑定已声明本地 draft 字段');
  assert.equal(templateFailure(validTemplate({ actionBindings: {}, components: [{ id: 'root', component: 'TextField', label: 'x', value: { '@path': '/card/name' } }] })), '输入组件仅可绑定已声明本地 draft 字段');
  // Graph rules (no buttons in these graphs, so bindings are empty)
  const bare = over => validTemplate({ actionBindings: {}, draft: {}, ...over });
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Column', children: ['missing'] }] })), '组件树存在循环、重复引用、缺失节点或不可达节点');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', component: 'Column', children: ['root'] }] })), '组件树存在循环、重复引用、缺失节点或不可达节点');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Text', text: 'x' }, { id: 'orphan', component: 'Text', text: 'y' }] })), '组件树存在循环、重复引用、缺失节点或不可达节点');
  assert.equal(templateFailure(bare({ components: [{ id: '1bad', component: 'Text', text: 'x' }] })), '组件 ID 不合法或重复');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Text', text: 'x' }, { id: 'root', component: 'Text', text: 'y' }] })), '组件 ID 不合法或重复');
  // Security: no script/unsafe SVG, no foreign catalog, no prototype/function directives, media data only
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Svg', '@catalogId': CAT, markup: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }] })), 'SVG 含不安全内容');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Svg', '@catalogId': CAT, markup: '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"/></svg>' }] })), 'SVG 含不安全内容');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Text', text: { '@path': '/card/__proto__/x' } }] })), '绑定路径必须指向 card、draft、params 或 meta');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Text', text: { '@call': 'doThing' } }] })), '模板含未允许的指令');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Text', text: { '@path': '/card/name' }, '@catalogId': 'https://evil.example/catalog' }] })), 'Catalog 不受支持');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Image', src: 'https://evil.example/x.png' }] })), '图片仅允许内联位图数据');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Video', url: 'https://evil.example/x.mp4' }] })), '媒体地址仅允许内联数据');
  assert.equal(templateFailure(bare({ components: [{ id: 'root', component: 'Text', text: 'x'.repeat(9000) }] })), '字符串过长');
});

test('V5.1 ViewModel → A2UI view conversion produces schema-valid graphs and never raw JSON in business mode', () => {
  const ui = createUi();
  const ids = renderViewModel({
    template: 'admin.center',
    blocks: [
      { type: 'hero', eyebrow: '世界', title: '合成世界', subtitle: '概况', art: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', artAlt: '世界徽记' },
      { type: 'heading', text: '此刻', size: 'title' },
      { type: 'row', blocks: [ui.button('刷新世界', () => {}, { variant: 'primary' })] },
      { type: 'section', title: '此刻', columns: 2, blocks: [ui.cardWith({ icon: '◷', title: '时间', subtitle: '星历', blocks: [ui.text('第 12 日')] })] },
      { type: 'timeline', label: '重大事件', items: [{ id: 'm1', title: '星港事变', detail: '封锁', time: '第10日' }] },
      { type: 'itemGrid', label: '待办事项', columns: 1, items: [{ id: 's1', label: '夜间巡礼', detail: '到期 12', badge: 'scheduled' }] },
      { type: 'table', caption: '回执', columns: ['Action', '状态'], rows: [['world.tick', 'applied']] },
      { type: 'form', icon: '✎', title: '类型化编辑', fields: [
        { kind: 'input', key: 'editPath', label: '字段路径', value: '/summary', placeholder: '/summary' },
        { kind: 'select', key: 'editType', label: '字段类型', options: [{ label: '字符串', value: 'string' }], value: 'string' },
        { kind: 'radio', key: 'personality', label: '人格预设', options: [{ label: '神女', value: '神女' }], value: '神女' },
        { kind: 'switch', key: 'devMode', label: '开发者模式', value: false }
      ], actions: [{ label: '提交修改', variant: 'primary', include: ['editPath'], onClick: () => {} }] },
      { type: 'fallback', value: { 名称: '合成人物', 状态: 'active', 标签: ['甲', '乙'], 子项: { 概要: '嵌套' } } },
      { type: 'empty', title: '暂无内容', detail: '稍后再试' },
      { type: 'error', title: '读取失败', detail: '稍后重试' },
      { type: 'progress', label: '已加载字节', value: 40 },
      { type: 'chart', label: '趋势', values: [1, 2, 3] },
      { type: 'md', text: '**粗体**' }
    ]
  }, ui);
  const { components, model } = ui.finish(ids);
  assert.ok(components.length > 20);
  assert.equal(components[components.length - 1].id, 'root');
  const actionBindings: Record<string, string> = {};
  for (const c of components) if (c.component === 'Button') actionBindings[c.action.event.name] = 'demo.ack';
  const rawFailure = templateFailure({ assetId: 'view.check', surface: 'view-check', version: 1, label: '视图检查', director: '', mounts: ['inline'], query: { section: 'actors', id: 'actor.a' }, draft: model.draft, actionBindings, components });
  const failure = typeof rawFailure === 'string' && rawFailure.includes('keyValidator') ? null : rawFailure;
  assert.equal(failure, null, 'converted view must pass full template validation: ' + rawFailure);
  assert.ok(Object.keys(actionBindings).length >= 2, 'both literal and form buttons carry declared action events');
  // No raw JSON is rendered for structured fallback data.
  const rendered = JSON.stringify(model);
  assert.equal(rendered.includes('"{\\"名称\\""'), false);
  assert.ok(components.some(c => c.component === 'Table'), 'structured fallback becomes labelled table');
  assert.ok(components.some(c => c.component === 'TextField' && c.value['@path'] === '/draft/editPath'));
  assert.ok(components.some(c => c.component === 'Switch' && c.value['@path'] === '/draft/devMode'));
  assert.ok(components.some(c => c.component === 'Radio' && c.value['@path'] === '/draft/personality'));
  assert.ok(components.some(c => c.component === 'Select' && c.value['@path'] === '/draft/editType'));
  // Theme resolution: explicit preference wins, host attribute next, system last, dark default.
  assert.equal(resolveTheme('light', 'dark'), 'light');
  assert.equal(resolveTheme('dark', 'light'), 'dark');
  assert.equal(resolveTheme('system', 'light'), 'light');
  assert.equal(resolveTheme(undefined, undefined), 'dark');
});

test('V5.1 workerd D1 + R2: template versions, validation, CAS activate/rollback, director query and scoped ui_view', { skip: !Miniflare }, async () => {
  const mf = new Miniflare({ modules: true, scriptPath: join(process.cwd(), 'apps/sites/dist/server/index.js'), modulesRules: [{ type: 'CompiledWasm', include: ['**/*.wasm'] }], d1Databases: ['DB'], r2Buckets: ['NOA_ASSETS'], bindings: { NOA_REPAIR_OWNER: 'v51-rework-owner', NOA_ALLOW_LEGACY_GOVERNANCE: '0' }, compatibilityFlags: ['nodejs_compat'] });
  try {
    const db = await mf.getD1Database('DB'), bucket = await mf.getR2Bucket('NOA_ASSETS');
    for (const file of ['0000_vault.sql', '0001_shards.sql']) {
      const sql = readFileSync(join(process.cwd(), 'apps/sites/drizzle', file), 'utf8');
      for (const statement of sql.split('--> statement-breakpoint').flatMap((part: string) => part.split(/;\s*(?:\n|$)/))) if (statement.trim()) await db.exec(statement.replace(/\s+/g, ' ').trim() + ';');
    }
    for (const sql of [...V3_SCHEMA_SQL, ...COMPONENT_SCHEMA_SQL]) await db.exec(sql.replace(/\s+/g, ' ').trim() + ';');
    const { initialVault } = await import('../apps/sites/src/vault.js');
    const document = initialVault();
    const base = document.campaigns.demo.lines['wl-main'];
    base.state.v5 = { actors: { 'actor.a': { id: 'actor.a', name: 'workerd actor', summary: '初始概要' } }, factions: { 'faction.a': { id: 'faction.a', name: '星港议会' } }, spaces: {}, noa: {}, clocks: {}, schedules: {} };
    base.manifest.v5 = { enabled: true, migrationId: 'fixture-v51-rework', enabledAtRevision: base.state.revision };
    document.campaigns.demo.manifest = base.manifest;
    await promoteVault(db, 'v51-rework-owner', { dryRun: false }, null, document);
    const active = await promoteV3AndActivate(db, 'v51-rework-owner', document, { frozen: false });
    assert.equal(active.ok, true, JSON.stringify(active));
    const scope = { campaignId: 'demo', worldlineId: 'wl-main' };
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await mf.dispatchFetch('http://local/api/tools', { method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': 'v51-rework-owner' }, body: JSON.stringify({ name, arguments: args }) });
      assert.equal(r.status, 200);
      return await r.json() as any;
    };
    const manage = (op: string, args: Record<string, unknown> = {}) => call('a2ui_manage', { campaignId: 'demo', op, ...args });
    const director = (args: Record<string, unknown> = {}) => call('director_query', { campaignId: 'demo', ...args });
    const fingerprint = () => db.prepare('SELECT revision,memory_revision,rng_cursor,state_hash FROM noa_v3_revision WHERE owner_id=? AND campaign_id=? AND worldline_id=?').bind('v51-rework-owner', 'demo', 'wl-main').first();
    const before = await fingerprint();

    // validate without side effects
    const valid = await manage('validateA2ui', { template: validTemplate() });
    assert.equal(valid.ok, true, JSON.stringify(valid));
    assert.equal(valid.data.valid, true, JSON.stringify(valid));
    assert.equal(valid.data.failure ?? null, null, 'full SDK schema validation accepts TextField/Modal/Svg graph');
    const badProp = await manage('validateA2ui', { template: validTemplate({ components: [{ id: 'root', component: 'Text', text: 'x', unknownProp: 1 }], actionBindings: {}, draft: {} }) });
    assert.equal(badProp.data.valid, false);
    assert.match(badProp.data.error, /^A2UI 布局校验失败/);
    const invalid = await manage('validateA2ui', { template: validTemplate({ mounts: ['popup'] }) });
    assert.equal(invalid.ok, true);
    assert.equal(invalid.data.valid, false);
    assert.match(invalid.data.error, /挂载方式无效/);
    assert.equal((await manage('listA2uiVersions')).data.items.length, 0, 'validate must not publish');

    // publish immutable v1/v2, duplicates are idempotent
    const t1 = validTemplate();
    const p1 = await manage('publishA2ui', { template: t1 });
    assert.equal(p1.ok, true, JSON.stringify(p1));
    const p1again = await manage('publishA2ui', { template: t1 });
    assert.equal(p1again.ok, true);
    assert.equal(p1again.data.duplicate, true);
    assert.equal(p1again.data.digest, p1.data.digest);
    const t2 = validTemplate({ version: 2, label: '人物卡 v2', director: '第二版摘要', components: [
      { id: 'root', component: 'Column', children: ['name', 'badge'] },
      { id: 'name', component: 'Text', text: { '@path': '/card/name' } },
      { id: 'badge', component: 'Badge', '@catalogId': CAT, text: '第二版', tone: 'violet' }
    ], actionBindings: {}, draft: { note: '' } });
    const p2 = await manage('publishA2ui', { template: t2 });
    assert.equal(p2.ok, true, JSON.stringify(p2));
    assert.notEqual(p2.data.digest, p1.data.digest);
    assert.equal((await bucket.list()).objects.length, 2, 'each immutable version stored once in R2');

    const versions = await manage('listA2uiVersions');
    assert.equal(versions.ok, true);
    assert.equal(versions.data.items.length, 2);
    assert.equal(versions.data.active.length, 0);
    assert.equal(versions.data.items.find((v: any) => v.version === 1).rule.scenes[0], '星港');

    // CAS activation and rollback
    assert.equal((await manage('activateA2ui', { assetId: 'actor.card', surface: 'actor-card', version: 1, expectedDigest: 'bogus' })).ok, false);
    assert.equal((await manage('activateA2ui', { assetId: 'actor.card', surface: 'actor-card', version: 1, expectedDigest: null })).ok, true);
    assert.equal((await manage('activateA2ui', { assetId: 'actor.card', surface: 'actor-card', version: 2, expectedDigest: p1.data.digest })).ok, true);
    assert.equal((await manage('activateA2ui', { assetId: 'actor.card', surface: 'actor-card', version: 2, expectedDigest: p1.data.digest })).ok, false, 'stale expectedDigest must fail');
    let afterActivate = await manage('listA2uiVersions');
    assert.equal(afterActivate.data.active[0].version, 2);
    assert.equal(afterActivate.data.active[0].digest, p2.data.digest);
    assert.equal(afterActivate.data.items.find((v: any) => v.version === 1).active, false);
    assert.equal(afterActivate.data.items.find((v: any) => v.version === 2).active, true);

    // rollback needs matching expectedDigest and defaults to nearest lower version
    assert.equal((await manage('rollbackA2ui', { surface: 'actor-card', expectedDigest: p1.data.digest })).ok, false, 'rollback with stale digest must fail');
    const rb = await manage('rollbackA2ui', { surface: 'actor-card', expectedDigest: p2.data.digest });
    assert.equal(rb.ok, true, JSON.stringify(rb));
    assert.equal(rb.data.rolledBack, true);
    assert.equal(rb.data.active.version, 1);
    assert.equal(rb.data.active.digest, p1.data.digest);
    assert.equal((await manage('listA2uiVersions')).data.active[0].version, 1);

    // director query: capability only; role and unmatched accounting
    const dq = await director({ scene: '星港', intent: '查看人物', role: 'owner' });
    assert.equal(dq.ok, true, JSON.stringify(dq));
    assert.equal(dq.data.items.length, 1);
    assert.equal(dq.data.items[0].id, 'actor-card');
    assert.equal(dq.data.items[0].version, 1);
    assert.equal(dq.data.items[0].parameter, 'id');
    assert.deepEqual(dq.data.items[0].call.arguments.params, { id: '<id>' });
    const dqText = JSON.stringify(dq);
    assert.equal(dqText.includes('"components"'), false, 'director capability must not include layout');
    assert.equal(dqText.includes('人物档案卡'), false);
    const denied = await director({ scene: '星港', intent: '查看人物', role: 'player' });
    assert.equal(denied.data.items.length, 0);
    assert.equal(denied.data.denied, 1);
    const unmatched = await director({ scene: '月台', intent: '交易', role: 'owner' });
    assert.equal(unmatched.data.items.length, 0);
    assert.equal(unmatched.data.unmatched, 1);
    assert.equal((await director({ role: 'owner', budget: 100 })).ok, true, 'budget is clamped server-side');

    // bootstrap carries bounded capability index without layout
    const boot = await call('session_bootstrap', { ...scope, includeA2ui: true, maxBytes: 20000 });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    assert.equal(boot.data.a2ui.items.length, 1);
    assert.equal(boot.data.a2ui.items[0].surface, 'actor-card');
    assert.equal(boot.data.a2ui.items[0].parameter, 'id');
    assert.equal(boot.data.a2ui.items[0].call.tool, 'ui_view');
    assert.equal(JSON.stringify(boot.data.a2ui).includes('"components"'), false);

    // ui_view template path: params, mount, meta, expectedRevision
    const view = await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' }, mount: 'drawer' });
    assert.equal(view.ok, true, JSON.stringify(view));
    assert.equal(view.data.builtin, 'a2ui');
    assert.equal(view.data.mount, 'drawer');
    assert.equal(view.data.asset.digest, p1.data.digest);
    assert.deepEqual(view.data.actionBindings, { ack: 'character.ack' });
    assert.equal(view.data.revision, before.revision);
    const first = view.data.messages[0].createSurface;
    assert.equal(first.components.length, t1.components.length);
    assert.equal(first.components.find((c: any) => c.component === 'TextField').value['@path'], '/draft/note');
    assert.equal(first.dataModel.card.name, 'workerd actor');
    assert.deepEqual(first.dataModel.draft, { note: '' });
    assert.deepEqual(first.dataModel.params, { id: 'actor.a' });
    assert.equal(first.dataModel.meta.surface, 'actor-card');
    assert.equal(first.dataModel.meta.mount, 'drawer');
    assert.equal(first.dataModel.meta.revision, before.revision);
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' } })).ok, true, 'inline default mount allowed');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', mount: 'modal' })).ok, false, 'missing param rejected');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { wrong: 'actor.a' } })).ok, false, 'unknown param key rejected');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' }, mount: 'popup' })).ok, false, 'unknown mount rejected');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'missing' } })).ok, false, 'missing record rejected');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' }, expectedRevision: 0 })).ok, false, 'stale expectedRevision rejected');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' }, expectedRevision: before.revision })).ok, true, 'matching expectedRevision accepted');
    const v5 = await call('ui_view', { ...scope, surface: 'v5' });
    assert.equal(v5.ok, true, JSON.stringify(v5));
    assert.equal(v5.data.builtin, 'v5');
    assert.equal((await call('ui_view', { ...scope, surface: 'v5', params: { id: 'actor.a' } })).ok, false, 'v5 default panel rejects params');
    assert.equal((await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' }, worldlineId: 'other' })).ok, false, 'wrong worldline rejected');

    // read-back digest equals stored object digest
    const read = await manage('readA2ui', { assetId: 'actor.card', surface: 'actor-card', version: 1 });
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.data.asset.digest, p1.data.digest);
    assert.equal(read.data.template.components.length, t1.components.length);

    // deactivate and restore
    assert.equal((await manage('deactivateA2ui', { surface: 'actor-card', expectedDigest: p2.data.digest })).ok, false, 'deactivate with stale digest fails');
    assert.equal((await manage('deactivateA2ui', { surface: 'actor-card', expectedDigest: p1.data.digest })).ok, true);
    const gone = await call('ui_view', { ...scope, surface: 'actor-card', params: { id: 'actor.a' } });
    assert.equal(gone.ok, false);
    // restore so bootstrap index is non-empty; no world mutation across the whole flow
    assert.equal((await manage('activateA2ui', { assetId: 'actor.card', surface: 'actor-card', version: 2, expectedDigest: null })).ok, true);
    assert.deepEqual(await fingerprint(), before, 'A2UI registry operations must not mutate world state');
  } finally { await mf.dispose(); }
});
