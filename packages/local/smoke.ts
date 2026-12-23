/**
 * NOA-V5.1-CUTOVER-001 local smoke: independent stdio MCP client, no direct
 * handler calls. Exercises the final 13-tool V5-only surface end to end:
 * retired tools/ops, V5 campaign creation, template restart with deterministic
 * RNG seed, Headless V5 Action execution (CAS / idempotency / RNG cursor /
 * receipt), A2UI template governance over the local R2 bucket, four mounts,
 * director discovery, persona CAS, and receipt readback across a process
 * restart.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const EXPECTED_TOOLS = [
  'session_bootstrap', 'worldline_manage', 'state_read', 'memory_recall', 'memory_record',
  'action_manage', 'action_query', 'action_execute', 'event_receipt', 'a2ui_manage',
  'director_query', 'ui_view', 'persona_manage'
];
const LEGACY_SCHEMA_BYTES = 26807;
const MOUNTS = ['inline', 'page', 'drawer', 'modal'];

class MCPClient {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 0;
  private waiting = new Map<number, (value: any) => void>();
  private rl: any;
  constructor(env: NodeJS.ProcessEnv) {
    this.child = spawn(process.execPath, ['packages/local/stdio.ts'], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.rl = createInterface({ input: this.child.stdout });
    this.rl.on('line', (line: string) => { try { const message = JSON.parse(line); if (message.id && this.waiting.has(message.id)) { this.waiting.get(message.id)!(message); this.waiting.delete(message.id); } } catch {} });
    this.child.stderr.on('data', chunk => process.stderr.write(String(chunk)));
    this.child.on('exit', code => { for (const [id, resolve] of this.waiting) { this.waiting.delete(id); resolve({ error: { code: 'child_exit', message: `child exited ${code}` } }); } });
  }
  request(method: string, params: any = {}) {
    const id = ++this.nextId;
    return new Promise<any>((resolve, reject) => {
      this.waiting.set(id, resolve);
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      setTimeout(() => { if (this.waiting.has(id)) { this.waiting.delete(id); reject(new Error(`MCP timeout ${method}`)); } }, 30000).unref?.();
    });
  }
  async call(name: string, args: any = {}) {
    const message = await this.request('tools/call', { name, arguments: args });
    if (message.error) return { ok: false, code: 'jsonrpc_error', message: message.error.message };
    return JSON.parse(message.result.content[0].text);
  }
  close() { this.child.stdin.end(); this.child.kill(); }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

const INK_CONFIG = {
  rule: {
    kind: 'noa-v4-action-program/v1', params: { amount: 'integer' },
    stateScope: { reads: [], writes: ['x'] }, limits: { rngBudget: 1, maxEffects: 1 },
    v5: { adapter: 'noa-v5-operations/v1', effects: { x: { section: 'actors', id: 'player', path: '/ink' } } }
  }
};
const INK_SOURCE = "globalThis.noaAction={run:function(ctx){var r=ctx.rng.draw();ctx.emit({op:'set',path:'x',value:r+ctx.params.amount});return {outcome:'SETTLED',projection:{draw:r}};}};";

const SMOKE_TEMPLATE = {
  title: '烟雾开局',
  initial: {
    actors: { player: { name: '旅人' } },
    factions: {}, spaces: {},
    noa: { name: '神女' },
    clocks: { main: { id: 'main', name: '主时钟', now: 0, unit: 'day' } },
    schedules: {}
  }
};

function a2uiTemplate(over: Record<string, any> = {}) {
  return {
    assetId: 'smoke-card', surface: 'smoke-card', version: 1, label: '烟雾测试卡片',
    director: '记录落笔者时展示', rule: { scenes: ['星港'], intents: ['书写'], keywords: ['落笔'], roles: ['owner', 'gm'], priority: 50, budget: 2048 },
    mounts: [...MOUNTS],
    query: { section: 'actors', id: 'player' },
    actionBindings: { ink: 'smoke.ink' },
    draft: { amount: 5 },
    components: [
      { id: 'root', component: 'Column', children: ['title', 'name', 'inkBtn'] },
      { id: 'title', component: 'Text', text: '烟雾卡片' },
      { id: 'name', component: 'Text', text: { '@path': '/card/name' } },
      { id: 'inkLabel', component: 'Text', text: '落笔' },
      { id: 'inkBtn', component: 'Button', child: 'inkLabel', action: { event: { name: 'ink', context: { amount: { '@path': '/draft/amount' } } } } }
    ],
    ...over
  };
}

export async function runSmoke(opts: { dbPath: string }) {
  const checks: { name: string; ok: boolean; detail?: any }[] = [];
  const check = (name: string, ok: boolean, detail?: any) => checks.push({ name, ok, detail });
  const env = { NOA_DB_PATH: opts.dbPath };
  let client = new MCPClient(env);
  try {
    const init = await client.request('initialize', {});
    check('initialize', init.result?.serverInfo?.name === 'noa-library', init.result?.serverInfo);

    const list = await client.request('tools/list', {});
    const names = (list.result?.tools ?? []).map((tool: any) => tool.name);
    check('tools/list exact 13', same(names, EXPECTED_TOOLS), { count: names.length, names });
    const schemaBytes = Buffer.byteLength(JSON.stringify(list.result?.tools ?? []), 'utf8');
    check('tools/list schema budget', schemaBytes > 0 && schemaBytes < 16000, { schemaBytes, legacySchemaBytes: LEGACY_SCHEMA_BYTES });
    const listAgain = await client.request('tools/list', {});
    check('tools/list stable serialization', JSON.stringify(list.result?.tools) === JSON.stringify(listAgain.result?.tools), {});

    // Slice A: every retired tool name is rejected explicitly and never listed.
    for (const retired of ['state_commit', 'event_commit', 'archive_export', 'archive_import', 'campaign_list', 'persona_load', 'persona_update', 'memory_summarize', 'save_checkpoint', 'runtime_execute', 'vault_stats']) {
      const result = await client.call(retired, {});
      check(`retired tool ${retired}`, result.ok === false && result.code === 'unknown_tool', result);
    }
    const unknown = await client.call('not_a_tool', {});
    check('unknown tool rejected', unknown.ok === false && unknown.code === 'unknown_tool', unknown);
    const badParam = await client.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', bogus: true });
    check('unknown parameter rejected', badParam.ok === false && badParam.code === 'invalid_arguments', badParam);
    const badType = await client.call('state_read', { campaignId: 42 });
    check('bad parameter type rejected', badType.ok === false && badType.code === 'invalid_arguments', badType);
    const retiredOp = await client.call('worldline_manage', { campaignId: 'demo', op: 'publishTemplate' });
    check('retired worldline op rejected', retiredOp.ok === false && retiredOp.code === 'invalid_arguments', retiredOp);
    const retiredActionOp = await client.call('action_manage', { campaignId: 'demo', op: 'saveConfig' });
    check('retired action op rejected', retiredActionOp.ok === false && retiredActionOp.code === 'invalid_arguments', retiredActionOp);
    const retiredA2uiOp = await client.call('a2ui_manage', { campaignId: 'demo', op: 'publishUi' });
    check('retired a2ui op rejected', retiredA2uiOp.ok === false && retiredA2uiOp.code === 'invalid_arguments', retiredA2uiOp);
    check('no undo/redo public api', !names.some((name: string) => /undo|redo/i.test(name))
      && !JSON.stringify(list.result?.tools ?? []).match(/"name":"(undo|redo)"/i), {});

    // Seeded demo worldline still bootstraps read-only through the new surface.
    const boot = await client.call('session_bootstrap', { campaignId: 'demo', worldlineId: 'wl-main' });
    check('bootstrap demo', boot.ok === true && boot.data.revision > 0 && boot.data.persistenceProtocol?.write === 'action_execute', { revision: boot.data?.revision, protocol: boot.data?.persistenceProtocol });
    const demoActions = await client.call('action_manage', { campaignId: 'demo', op: 'listActions' });
    check('non-V5 demo campaign fenced', demoActions.ok === false && demoActions.code === 'v5_required', demoActions);

    // CUTOVER-001 Goddess review: non-V5 worldlines are read-only shards.
    // memory_record must not recreate legacy entities, relations or the derived
    // chat-group Extension on them.
    const demoLegacyMemory = await client.call('memory_record', { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'entity.qa-xiaoyan', name: '萧炎', knownBy: ['*'] }, idempotencyKey: 'SMOKE-MEM-DEMO-DENIED' });
    check('non-V5 memory_record fenced', demoLegacyMemory.ok === false && demoLegacyMemory.code === 'v5_required', demoLegacyMemory);

    // Slice B: V5 campaign created through worldline_manage (rng starts uninitialized).
    const createArgs = { op: 'createCampaign', campaignId: 'SMOKE', worldlineId: 'wl-main', title: '烟雾测试世界', worldId: 'smoke-world', idempotencyKey: 'SMOKE-CREATE-1' };
    const created = await client.call('worldline_manage', createArgs);
    check('createCampaign V5', created.ok === true && created.data.revision === 1 && created.data.rngInitialized === false, created);
    const createdReplay = await client.call('worldline_manage', createArgs);
    check('createCampaign idempotent', createdReplay.ok === true && createdReplay.data.duplicate === true && createdReplay.data.receipt?.id === created.data.receipt?.id, createdReplay);

    // Memory on the V5 worldline: legacy graph writes are retired, episodes
    // remain writable; verify recall content, visibility and cursor pagination.
    const v5EntityMemory = await client.call('memory_record', { campaignId: 'SMOKE', worldlineId: 'wl-main', kind: 'entity', data: { id: 'entity.qa-xiaoyan', name: '萧炎', knownBy: ['*'] }, idempotencyKey: 'SMOKE-MEM-V5-ENTITY-DENIED' });
    check('V5 legacy entity memory retired', v5EntityMemory.ok === false && v5EntityMemory.code === 'v5_legacy_retired', v5EntityMemory);
    const episodes = [
      { id: 'ep.qa-xiaoyan', title: '萧炎', summary: '九星斗圣', knownBy: ['*'] },
      { id: 'ep.qa-xiaoyan-shadow', title: '萧炎分身', summary: '九星斗圣', knownBy: ['*'] },
      { id: 'ep.qa-secret', title: '萧炎密档', summary: '九星斗圣', knownBy: ['gm'] }
    ];
    for (const data of episodes) {
      const result = await client.call('memory_record', { campaignId: 'SMOKE', worldlineId: 'wl-main', kind: 'episode', data, idempotencyKey: `SMOKE-MEM-${data.id}` });
      check(`memory_record ${data.id}`, result.ok === true, result);
    }
    const recallEntity = await client.call('memory_recall', { campaignId: 'SMOKE', worldlineId: 'wl-main', viewer: 'gm', query: '萧炎', limit: 10 });
    check('recall episode id/content', recallEntity.ok === true && recallEntity.data.hits.some((h: any) => h.id === 'ep.qa-xiaoyan' && h.title === '萧炎'), { ok: recallEntity.ok, hits: recallEntity.data?.hits?.map((h: any) => h.id) });
    // memory_recall 游标是不透明游标，不得假设数字 offset；用上一页返回的 nextCursor 续页。
    const pageOne = await client.call('memory_recall', { campaignId: 'SMOKE', worldlineId: 'wl-main', viewer: 'gm', query: '萧炎', limit: 1, cursor: 0 });
    const pageTwo = pageOne.ok && typeof pageOne.data.nextCursor === 'string'
      ? await client.call('memory_recall', { campaignId: 'SMOKE', worldlineId: 'wl-main', viewer: 'gm', query: '萧炎', limit: 1, cursor: pageOne.data.nextCursor })
      : pageOne;
    check('recall pagination', pageOne.ok === true && pageTwo.ok === true
      && pageOne.data.hits.length === 1 && pageTwo.data.hits.length === 1
      && pageOne.data.hits[0].id !== pageTwo.data.hits[0].id
      && typeof pageOne.data.nextCursor === 'string' && pageOne.data.nextCursor.length > 0,
    { pageOne: pageOne.data?.hits?.map((h: any) => h.id), pageTwo: pageTwo.data?.hits?.map((h: any) => h.id) });
    const hidden = await client.call('memory_recall', { campaignId: 'SMOKE', worldlineId: 'wl-main', viewer: 'person.other', query: '萧炎密档', limit: 10 });
    check('recall visibility', hidden.ok === true && hidden.data.hits.length === 0, hidden);
    const visible = await client.call('memory_recall', { campaignId: 'SMOKE', worldlineId: 'wl-main', viewer: 'gm', query: '萧炎密档', limit: 10 });
    check('recall GM visibility', visible.ok === true && visible.data.hits.some((h: any) => h.id === 'ep.qa-secret'), visible);
    const campaigns = await client.call('worldline_manage', { op: 'listCampaigns' });
    const smokeCampaign = campaigns.data?.campaigns?.find((c: any) => c.id === 'SMOKE');
    check('listCampaigns V5 marker', campaigns.ok === true && smokeCampaign?.v5ByWorldline?.['wl-main'] === true, smokeCampaign);

    const clocks = await client.call('state_read', { campaignId: 'SMOKE', worldlineId: 'wl-main', section: 'clocks', view: 'list' });
    check('state_read V5 clocks', clocks.ok === true && clocks.data.items.some((item: any) => item.id === 'main' && item.name === '主时钟'), clocks);
    const legacySection = await client.call('state_read', { campaignId: 'SMOKE', worldlineId: 'wl-main', section: 'flags' });
    check('legacy state section rejected on V5', legacySection.ok === false && legacySection.code === 'unsupported_section', legacySection);
    const noSection = await client.call('state_read', { campaignId: 'SMOKE', worldlineId: 'wl-main' });
    check('V5 state_read requires section', noSection.ok === false && noSection.code === 'unsupported_section', noSection);

    // Action management + V5 adapter fencing.
    const savedAction = await client.call('action_manage', { campaignId: 'SMOKE', op: 'saveAction', actionId: 'smoke.ink', expectedRevision: 0, config: INK_CONFIG, program: { language: 'javascript', source: INK_SOURCE } });
    check('action_manage saveAction', savedAction.ok === true && savedAction.data.revision === 1 && savedAction.data.enabled === true, savedAction);
    const staleAction = await client.call('action_manage', { campaignId: 'SMOKE', op: 'saveAction', actionId: 'smoke.ink', expectedRevision: 0, config: INK_CONFIG, program: { language: 'javascript', source: INK_SOURCE } });
    check('action_manage CAS conflict', staleAction.ok === false && staleAction.code === 'revision_conflict' && staleAction.details?.actual === 1, staleAction);
    const unadapted = await client.call('action_manage', {
      campaignId: 'SMOKE', op: 'saveAction', actionId: 'smoke.legacy', expectedRevision: 0,
      config: { rule: { kind: 'noa-v4-action-program/v1', params: {}, stateScope: { reads: [], writes: ['x'] }, limits: { rngBudget: 0, maxEffects: 1 } } },
      program: { language: 'javascript', source: "globalThis.noaAction={run:function(ctx){ctx.emit({op:'set',path:'x',value:1});return {outcome:'SETTLED'};}};" }
    });
    check('unadapted V5 action fenced', unadapted.ok === false && unadapted.code === 'v5_action_adaptation_required', unadapted);
    const actions = await client.call('action_manage', { campaignId: 'SMOKE', op: 'listActions' });
    check('action_manage listActions', actions.ok === true && actions.data.items.length === 1 && actions.data.items[0].actionId === 'smoke.ink' && actions.data.items[0].revision === 1 && actions.data.items[0].enabled === true, actions);
    const readAction = await client.call('action_manage', { campaignId: 'SMOKE', op: 'readAction', actionId: 'smoke.ink' });
    check('action_manage readAction', readAction.ok === true && readAction.data.active?.revision === 1 && readAction.data.record?.rule?.v5?.adapter === 'noa-v5-operations/v1', { ok: readAction.ok });
    const otherKind = await client.call('action_query', { campaignId: 'SMOKE', worldlineId: 'wl-main', actionId: 'smoke.ink', params: { amount: 5 } });
    check('action_query rejects non read-query action', otherKind.ok === false && otherKind.code === 'action_not_read_query', otherKind);

    // Execute before RNG initialization is refused (rng is authoritative, rng=null on createCampaign).
    const noRng = await client.call('action_execute', { campaignId: 'SMOKE', worldlineId: 'wl-main', actionId: 'smoke.ink', expectedRevision: 1, idempotencyKey: 'SMOKE-EXEC-NORNG', params: { amount: 5 } });
    check('rng uninitialized refused', noRng.ok === false && noRng.code === 'rng_unavailable', noRng);

    // Worldline template (V5 current definition) + restart with deterministic seed.
    const tplSaved = await client.call('worldline_manage', { campaignId: 'SMOKE', op: 'saveTemplate', templateId: 'smoke-opening', expectedRevision: 0, template: SMOKE_TEMPLATE });
    check('saveTemplate V5', tplSaved.ok === true && tplSaved.data.revision === 1 && typeof tplSaved.data.digest === 'string' && tplSaved.data.digest.length === 64, tplSaved);
    const tplStale = await client.call('worldline_manage', { campaignId: 'SMOKE', op: 'saveTemplate', templateId: 'smoke-opening', expectedRevision: 0, template: SMOKE_TEMPLATE });
    check('saveTemplate CAS conflict', tplStale.ok === false && tplStale.code === 'revision_conflict' && tplStale.details?.actual === 1, tplStale);
    const tplRead = await client.call('worldline_manage', { campaignId: 'SMOKE', op: 'readTemplate', templateId: 'smoke-opening' });
    check('readTemplate', tplRead.ok === true && tplRead.data.templateId === 'smoke-opening' && tplRead.data.revision === 1, { ok: tplRead.ok });
    const templateList = await client.call('worldline_manage', { campaignId: 'SMOKE', op: 'listTemplates' });
    check('listTemplates metadata only', templateList.ok === true && templateList.data.items.some((item: any) => item.templateId === 'smoke-opening' && item.initial === undefined), templateList.data?.items);

    const restartArgs = { campaignId: 'SMOKE', op: 'restart', worldlineId: 'wl-smoke', templateId: 'smoke-opening', expectedRevision: 1, idempotencyKey: 'SMOKE-RESTART-1', rngSeed: 12345 };
    const restarted = await client.call('worldline_manage', restartArgs);
    check('worldline restart seeded rng', restarted.ok === true && restarted.data.revision === 1 && restarted.data.rng?.algorithm === 'mulberry32' && restarted.data.rng?.seed === 12345 && restarted.data.rng?.cursor === 0 && restarted.data.receipt?.op === 'worldline_restart', { ok: restarted.ok, rng: restarted.data?.rng, revision: restarted.data?.revision });
    const restartedReplay = await client.call('worldline_manage', restartArgs);
    check('worldline restart idempotent', restartedReplay.ok === true && restartedReplay.data.duplicate === true && restartedReplay.data.receipt?.id === restarted.data.receipt?.id, { ok: restartedReplay.ok, duplicate: restartedReplay.data?.duplicate });
    const restartStale = await client.call('worldline_manage', { ...restartArgs, worldlineId: 'wl-stale', idempotencyKey: 'SMOKE-RESTART-STALE', expectedRevision: 2, rngSeed: 7 });
    check('worldline restart template CAS', restartStale.ok === false && restartStale.code === 'revision_conflict' && restartStale.details?.actual === 1, restartStale);
    const restartDup = await client.call('worldline_manage', { ...restartArgs, idempotencyKey: 'SMOKE-RESTART-OTHER' });
    check('worldline exists refused', restartDup.ok === false && restartDup.code === 'worldline_exists', restartDup);

    const actors = await client.call('state_read', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', section: 'actors', view: 'list' });
    check('state_read V5 actors', actors.ok === true && actors.data.items.some((item: any) => item.id === 'player' && item.name === '旅人'), actors);
    const actorCard = await client.call('state_read', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', section: 'actors', id: 'player', view: 'card' });
    check('state_read V5 card', actorCard.ok === true && actorCard.data.found === true && actorCard.data.card?.name === '旅人', { ok: actorCard.ok, card: actorCard.data?.card });
    const worldlines = await client.call('worldline_manage', { campaignId: 'SMOKE', op: 'listWorldlines' });
    check('listWorldlines', worldlines.ok === true && worldlines.data.items.some((item: any) => item.worldlineId === 'wl-smoke' && item.v5Enabled === true && item.revision === 1)
      && worldlines.data.items.some((item: any) => item.worldlineId === 'wl-main' && item.v5Enabled === true), worldlines);

    // Action enable/disable gate, then deterministic execution on the seeded worldline.
    const disabled = await client.call('action_manage', { campaignId: 'SMOKE', op: 'disableAction', actionId: 'smoke.ink', expectedRevision: 1 });
    check('disableAction', disabled.ok === true && disabled.data.enabled === false && disabled.data.revision === 2, disabled);
    const blockedDisabled = await client.call('action_execute', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', actionId: 'smoke.ink', expectedRevision: 1, idempotencyKey: 'SMOKE-EXEC-DISABLED', params: { amount: 5 } });
    check('disabled action refused', blockedDisabled.ok === false && blockedDisabled.code === 'action_config_not_active', blockedDisabled);
    const enabled = await client.call('action_manage', { campaignId: 'SMOKE', op: 'enableAction', actionId: 'smoke.ink', expectedRevision: 2 });
    check('enableAction', enabled.ok === true && enabled.data.enabled === true && enabled.data.revision === 3, enabled);

    const exec1Args = { campaignId: 'SMOKE', worldlineId: 'wl-smoke', actionId: 'smoke.ink', expectedRevision: 1, idempotencyKey: 'SMOKE-EXEC-1', params: { amount: 5 } };
    const exec1 = await client.call('action_execute', exec1Args);
    const draw1 = exec1.data?.projection?.draw;
    check('action_execute applied', exec1.ok === true && exec1.data.outcome === 'SETTLED' && exec1.data.revision === 2
      && Number.isSafeInteger(draw1) && draw1 >= 1 && draw1 <= 100
      && exec1.data.roll?.draws?.length === 1 && exec1.data.roll.draws[0].cursor === 0 && exec1.data.roll.draws[0].value === draw1
      && exec1.data.receipt?.op === 'action_execute' && exec1.data.receipt?.status === 'applied' && exec1.data.receipt?.appliedRevision === 2,
    { ok: exec1.ok, revision: exec1.data?.revision, draw: draw1, receipt: exec1.data?.receipt?.id });
    const ink1 = await client.call('state_read', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', section: 'actors', id: 'player', view: 'value', path: '/ink' });
    check('V5 effect committed', ink1.ok === true && ink1.data.found === true && ink1.data.value === draw1 + 5, { ok: ink1.ok, found: ink1.data?.found, type: ink1.data?.type });
    const bootAfter1 = await client.call('session_bootstrap', { campaignId: 'SMOKE', worldlineId: 'wl-smoke' });
    check('revision and rng cursor advanced once', bootAfter1.ok === true && bootAfter1.data.revision === 2 && bootAfter1.data.rngCursor === 1 && bootAfter1.data.state?.rng?.cursor === 1 && bootAfter1.data.state?.rng?.seed === 12345,
      { revision: bootAfter1.data?.revision, rngCursor: bootAfter1.data?.rngCursor, stateRng: bootAfter1.data?.state?.rng });

    const exec1Replay = await client.call('action_execute', exec1Args);
    check('action idempotent replay', exec1Replay.ok === true && exec1Replay.data.duplicate === true
      && exec1Replay.data.receipt?.id === exec1.data.receipt.id
      && exec1Replay.data.projection?.draw === draw1 && exec1Replay.data.revision === 2, { ok: exec1Replay.ok, duplicate: exec1Replay.data?.duplicate });
    const bootAfterReplay = await client.call('session_bootstrap', { campaignId: 'SMOKE', worldlineId: 'wl-smoke' });
    check('replay does not consume rng', bootAfterReplay.data?.rngCursor === 1 && bootAfterReplay.data?.revision === 2, { rngCursor: bootAfterReplay.data?.rngCursor, revision: bootAfterReplay.data?.revision });
    const execConflict = await client.call('action_execute', { ...exec1Args, params: { amount: 6 } });
    check('idempotency fingerprint conflict', execConflict.ok === false && execConflict.code === 'idempotency_conflict', execConflict);
    const execStale = await client.call('action_execute', { ...exec1Args, idempotencyKey: 'SMOKE-EXEC-STALE', expectedRevision: 1 });
    check('action_execute revision CAS', execStale.ok === false && execStale.code === 'revision_conflict' && execStale.details?.actual === 2, execStale);
    const exec2 = await client.call('action_execute', { ...exec1Args, idempotencyKey: 'SMOKE-EXEC-2', expectedRevision: 2, params: { amount: 1 } });
    const draw2 = exec2.data?.projection?.draw;
    check('second execution continues rng cursor', exec2.ok === true && exec2.data.revision === 3 && exec2.data.roll?.draws?.length === 1
      && exec2.data.roll.draws[0].cursor === 1 && Number.isSafeInteger(draw2) && draw2 !== draw1, { ok: exec2.ok, revision: exec2.data?.revision, draw: draw2, cursor: exec2.data?.roll?.draws?.[0]?.cursor });

    // Receipts readback: event id, idempotency key, receipt id, and recent list.
    const eventId = exec1.data?.event?.id;
    const receiptByEvent = await client.call('event_receipt', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', lookup: eventId });
    check('event_receipt by event id', receiptByEvent.ok === true && receiptByEvent.data.receipt?.id === exec1.data.receipt.id && receiptByEvent.data.receipt?.actionId === 'smoke.ink' && receiptByEvent.data.result?.event?.id === eventId, { ok: receiptByEvent.ok });
    const receiptByKey = await client.call('event_receipt', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', lookup: 'SMOKE-EXEC-1' });
    check('event_receipt by idempotency key', receiptByKey.ok === true && receiptByKey.data.receipt?.id === exec1.data.receipt.id, { ok: receiptByKey.ok });
    const receiptById = await client.call('event_receipt', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', lookup: exec1.data.receipt.id });
    check('event_receipt by receipt id', receiptById.ok === true && receiptById.data.receipt?.id === exec1.data.receipt.id, { ok: receiptById.ok });
    const recentReceipts = await client.call('event_receipt', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', limit: 10 });
    check('event_receipt recent list', recentReceipts.ok === true && recentReceipts.data.items.some((item: any) => item.id === exec1.data.receipt.id && item.op === 'action_execute' && item.actionId === 'smoke.ink' && item.appliedRevision === 2)
      && recentReceipts.data.items.some((item: any) => item.id === exec2.data.receipt.id && item.appliedRevision === 3), { count: recentReceipts.data?.items?.length });
    const wrongScope = await client.call('event_receipt', { campaignId: 'SMOKE', worldlineId: 'wl-main', lookup: exec1.data.receipt.id });
    check('receipts isolated per worldline', wrongScope.ok === false && wrongScope.code === 'receipt_not_found', wrongScope);

    // A2UI governance over the local R2 bucket.
    const tpl1 = a2uiTemplate();
    const validated = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'validateA2ui', template: tpl1 });
    check('validateA2ui valid', validated.ok === true && validated.data.valid === true, validated);
    const invalidTemplate = { ...tpl1, components: tpl1.components.filter((c: any) => c.id !== 'root') };
    const invalidValidated = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'validateA2ui', template: invalidTemplate });
    check('validateA2ui invalid', invalidValidated.ok === true && invalidValidated.data.valid === false && typeof invalidValidated.data.error === 'string', invalidValidated);
    const published = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'publishA2ui', template: tpl1 });
    const digest1 = published.data?.digest;
    check('publishA2ui v1', published.ok === true && typeof digest1 === 'string' && digest1.length === 64 && published.data.duplicate === false, published);
    const publishedAgain = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'publishA2ui', template: tpl1 });
    check('publishA2ui idempotent', publishedAgain.ok === true && publishedAgain.data.duplicate === true && publishedAgain.data.digest === digest1, publishedAgain);
    const publishedTamper = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'publishA2ui', template: { ...tpl1, label: '篡改同版本' } });
    check('publishA2ui immutable', publishedTamper.ok === false && publishedTamper.code === 'asset_version_conflict', publishedTamper);
    const a2uiList = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'listA2ui' });
    check('listA2ui empty before activation', a2uiList.ok === true && a2uiList.data.items.length === 0 && a2uiList.data.readOnly === true, a2uiList);
    const versions = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'listA2uiVersions' });
    check('listA2uiVersions', versions.ok === true && versions.data.items.length === 1 && versions.data.items[0].digest === digest1 && versions.data.items[0].active === false, { items: versions.data?.items?.map((x: any) => ({ v: x.version, active: x.active })) });
    const readA2ui = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'readA2ui', surface: 'smoke-card', assetId: 'smoke-card', version: 1 });
    check('readA2ui template from R2', readA2ui.ok === true && readA2ui.data.template?.label === '烟雾测试卡片' && typeof readA2ui.data.asset?.objectKey === 'string', { ok: readA2ui.ok });
    const activated = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'activateA2ui', surface: 'smoke-card', assetId: 'smoke-card', version: 1, expectedDigest: null });
    check('activateA2ui', activated.ok === true && activated.data.active?.digest === digest1 && activated.data.active?.version === 1, { ok: activated.ok, active: activated.data?.active?.digest });
    const activateStale = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'activateA2ui', surface: 'smoke-card', assetId: 'smoke-card', version: 1, expectedDigest: null });
    check('activateA2ui CAS', activateStale.ok === false && activateStale.code === 'revision_conflict' && activateStale.details?.actual === digest1, activateStale);
    const a2uiActive = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'listA2ui' });
    check('listA2ui active', a2uiActive.ok === true && a2uiActive.data.items.length === 1 && a2uiActive.data.items[0].surface === 'smoke-card' && a2uiActive.data.items[0].components === undefined, { count: a2uiActive.data?.items?.length });

    const directorOwner = await client.call('director_query', { campaignId: 'SMOKE', scene: '星港', intent: '书写', role: 'owner' });
    check('director_query matches', directorOwner.ok === true && directorOwner.data.items.length === 1 && directorOwner.data.items[0].id === 'smoke-card'
      && directorOwner.data.items[0].call?.tool === 'ui_view' && directorOwner.data.readRef?.tool === 'director_query'
      && directorOwner.data.items[0].components === undefined, { ok: directorOwner.ok, items: directorOwner.data?.items?.map((x: any) => x.id) });
    const directorPlayer = await client.call('director_query', { campaignId: 'SMOKE', scene: '星港', intent: '书写', role: 'player' });
    check('director_query role filter', directorPlayer.ok === true && directorPlayer.data.items.length === 0 && directorPlayer.data.denied === 1, { items: directorPlayer.data?.items?.length, denied: directorPlayer.data?.denied });

    const bootIndex = await client.call('session_bootstrap', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', includeA2ui: true, resume: true });
    const bootA2ui = bootIndex.data?.a2ui;
    check('bootstrap includeA2ui capability index', bootIndex.ok === true && bootA2ui?.items?.length >= 1 && bootA2ui.items.some((x: any) => x.surface === 'smoke-card')
      && bootA2ui.readRef?.tool === 'a2ui_manage' && !JSON.stringify(bootA2ui).includes('inkBtn') && !JSON.stringify(bootA2ui).includes('components'),
    { ok: bootIndex.ok, items: bootA2ui?.items?.map((x: any) => x.surface) });
    const resume = bootIndex.data?.resume;
    check('bootstrap resume derived from receipts', bootIndex.ok === true && resume?.scope?.campaignId === 'SMOKE' && resume?.scope?.worldlineId === 'wl-smoke' && resume?.scope?.revision === 3
      && Array.isArray(resume?.recent) && resume.recent.some((item: any) => item.receiptId === exec1.data.receipt.id && item.op === 'action_execute' && item.actionId === 'smoke.ink' && item.revision === 2)
      && resume?.lastCommitted?.receiptId === resume?.recent?.[0]?.receiptId
      && resume?.available?.readRefs?.receipt?.tool === 'event_receipt',
    { keys: resume ? Object.keys(resume) : null, recent: resume?.recent?.map((item: any) => item.receiptId) });

    for (const mount of MOUNTS) {
      const view = await client.call('ui_view', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', surface: 'smoke-card', mount });
      check(`ui_view mount ${mount}`, view.ok === true && view.data.builtin === 'a2ui' && view.data.mount === mount && view.data.surface === 'smoke-card'
        && view.data.asset?.digest === digest1 && view.data.actionBindings?.ink === 'smoke.ink' && Array.isArray(view.data.messages) && view.data.revision === 3,
      { ok: view.ok, mount: view.data?.mount, builtin: view.data?.builtin });
    }
    const builtinV5 = await client.call('ui_view', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', surface: 'v5' });
    check('ui_view builtin v5', builtinV5.ok === true && builtinV5.data.builtin === 'v5' && builtinV5.data.revision === 3, builtinV5);
    const missingSurface = await client.call('ui_view', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', surface: 'no-such-card' });
    check('ui_view missing binding', missingSurface.ok === false && missingSurface.code === 'ui_binding_not_found', missingSurface);
    const v5OnlyUi = await client.call('ui_view', { campaignId: 'demo', worldlineId: 'wl-main', surface: 'v5' });
    check('ui_view v5 requires V5 worldline', v5OnlyUi.ok === false && v5OnlyUi.code === 'v5_required', v5OnlyUi);

    // A2UI-bound Action execution: uiBinding guard checks active digest + component event.
    const boundArgs = { campaignId: 'SMOKE', worldlineId: 'wl-smoke', actionId: 'smoke.ink', expectedRevision: 3, idempotencyKey: 'SMOKE-EXEC-UI', params: { amount: 5 },
      uiBinding: { surface: 'smoke-card', digest: digest1, sourceComponentId: 'inkBtn', event: 'ink' } };
    const bound = await client.call('action_execute', boundArgs);
    check('action_execute with uiBinding', bound.ok === true && bound.data.revision === 4 && bound.data.receipt?.appliedRevision === 4 && bound.data.roll?.draws?.[0]?.cursor === 2, { ok: bound.ok, revision: bound.data?.revision });
    const boundBadComponent = await client.call('action_execute', { ...boundArgs, idempotencyKey: 'SMOKE-EXEC-UI-BAD', expectedRevision: 4, uiBinding: { ...boundArgs.uiBinding, sourceComponentId: 'name' } });
    check('uiBinding component guard', boundBadComponent.ok === false && boundBadComponent.code === 'permission_denied', boundBadComponent);

    // Publish v2, activate, rollback to v1, deactivate; stale card must not execute or auto-activate.
    const tpl2 = a2uiTemplate({ version: 2, label: '烟雾测试卡片 v2' });
    const published2 = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'publishA2ui', template: tpl2 });
    const digest2 = published2.data?.digest;
    check('publishA2ui v2', published2.ok === true && typeof digest2 === 'string' && digest2 !== digest1, { ok: published2.ok });
    const activated2 = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'activateA2ui', surface: 'smoke-card', assetId: 'smoke-card', version: 2, expectedDigest: digest1 });
    check('activateA2ui v2', activated2.ok === true && activated2.data.active?.version === 2 && activated2.data.active?.digest === digest2, { ok: activated2.ok });
    const rolledBack = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'rollbackA2ui', surface: 'smoke-card', expectedDigest: digest2 });
    check('rollbackA2ui to v1', rolledBack.ok === true && rolledBack.data.rolledBack === true && rolledBack.data.active?.version === 1 && rolledBack.data.active?.digest === digest1, { ok: rolledBack.ok, active: rolledBack.data?.active?.version });
    const rollbackStale = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'rollbackA2ui', surface: 'smoke-card', expectedDigest: digest2 });
    check('rollbackA2ui CAS', rollbackStale.ok === false && rollbackStale.code === 'revision_conflict' && rollbackStale.details?.actual === digest1, rollbackStale);
    const deactivated = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'deactivateA2ui', surface: 'smoke-card', expectedDigest: digest1 });
    check('deactivateA2ui', deactivated.ok === true && (deactivated.data.active === null || deactivated.data.active === undefined), { ok: deactivated.ok, active: deactivated.data?.active });
    const listAfterDeactivate = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'listA2ui' });
    check('deactivated template no longer active', listAfterDeactivate.ok === true && listAfterDeactivate.data.items.length === 0, { items: listAfterDeactivate.data?.items?.length });
    const viewAfterDeactivate = await client.call('ui_view', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', surface: 'smoke-card', mount: 'inline' });
    check('inactive A2UI view rejected', viewAfterDeactivate.ok === false && ['ui_binding_not_found', 'ui_asset_not_active'].includes(viewAfterDeactivate.code), viewAfterDeactivate);
    const directorAfter = await client.call('director_query', { campaignId: 'SMOKE', scene: '星港', intent: '书写', role: 'owner' });
    check('director_query empty after deactivate', directorAfter.ok === true && directorAfter.data.items.length === 0, { items: directorAfter.data?.items?.length });
    const staleUiExec = await client.call('action_execute', { ...boundArgs, idempotencyKey: 'SMOKE-EXEC-STALE-UI', expectedRevision: 4 });
    check('stale card action rejected, no replay', staleUiExec.ok === false && staleUiExec.code === 'revision_conflict' && String(staleUiExec.message).includes('A2UI'), staleUiExec);
    const bootAfterStale = await client.call('session_bootstrap', { campaignId: 'SMOKE', worldlineId: 'wl-smoke' });
    check('stale card left authority untouched', bootAfterStale.ok === true && bootAfterStale.data.revision === 4 && bootAfterStale.data.rngCursor === 3, { revision: bootAfterStale.data?.revision, rngCursor: bootAfterStale.data?.rngCursor });
    const a2uiAfterStale = await client.call('a2ui_manage', { campaignId: 'SMOKE', op: 'listA2ui' });
    check('stale card did not auto-activate', a2uiAfterStale.ok === true && a2uiAfterStale.data.items.length === 0, { items: a2uiAfterStale.data?.items?.length });

    // Persona: independent revision CAS + preferences slice isolation.
    const persona0 = await client.call('persona_manage', { op: 'load' });
    check('persona_manage load', persona0.ok === true && typeof persona0.data.personaId === 'string' && Number.isSafeInteger(persona0.data.revision) && persona0.data.domain === 'persona', { ok: persona0.ok, personaId: persona0.data?.personaId, revision: persona0.data?.revision });
    const priorPrefs = persona0.data?.core?.preferences && typeof persona0.data.core.preferences === 'object' && !Array.isArray(persona0.data.core.preferences) ? persona0.data.core.preferences : {};
    const priorHome = priorPrefs.noaHome && typeof priorPrefs.noaHome === 'object' ? priorPrefs.noaHome : {};
    const updateArgs = {
      op: 'update', personaId: persona0.data.personaId, expectedRevision: persona0.data.revision,
      patch: { parts: { preferences: { ...priorPrefs, noaHome: { ...priorHome, skin: 'silver', pendant: 'star' } } } },
      idempotencyKey: 'SMOKE-PERSONA-1'
    };
    const updated = await client.call('persona_manage', updateArgs);
    check('persona_manage update', updated.ok === true && updated.data.revision === persona0.data.revision + 1 && updated.data.personaId === persona0.data.personaId, updated);
    const updateReplay = await client.call('persona_manage', updateArgs);
    check('persona update idempotent', updateReplay.ok === true && updateReplay.data.duplicate === true && updateReplay.data.revision === updated.data.revision, { ok: updateReplay.ok, duplicate: updateReplay.data?.duplicate });
    const stalePersona = await client.call('persona_manage', {
      op: 'update', personaId: persona0.data.personaId, expectedRevision: persona0.data.revision,
      patch: { parts: { preferences: { noaHome: { skin: 'night' } } } }, idempotencyKey: 'SMOKE-PERSONA-STALE'
    });
    check('persona update CAS', stalePersona.ok === false && stalePersona.code === 'revision_conflict' && stalePersona.details?.actual === updated.data.revision, stalePersona);
    const persona1 = await client.call('persona_manage', { op: 'load' });
    const prefs1 = persona1.data?.core?.preferences ?? {};
    check('persona preferences isolated', persona1.ok === true && persona1.data.revision === updated.data.revision
      && prefs1.noaHome?.skin === 'silver' && prefs1.noaHome?.pendant === 'star'
      && Object.keys(priorPrefs).filter(key => key !== 'noaHome').every(key => JSON.stringify(prefs1[key]) === JSON.stringify(priorPrefs[key])),
    { revision: persona1.data?.revision, preferencesKeys: Object.keys(prefs1) });
    const worldlineAfterPersona = await client.call('session_bootstrap', { campaignId: 'SMOKE', worldlineId: 'wl-smoke' });
    check('persona update does not move worldline revision', worldlineAfterPersona.ok === true && worldlineAfterPersona.data.revision === 4 && worldlineAfterPersona.data.rngCursor === 3, { revision: worldlineAfterPersona.data?.revision });
    const identity = await client.call('persona_manage', { op: 'load', part: 'identity' });
    check('persona_manage load part identity', identity.ok === true && identity.data.part === 'identity' && identity.data.revision === updated.data.revision, { ok: identity.ok, part: identity.data?.part });

    // Persistence across process restart (same SQLite file / local R2 table).
    client.close(); await wait(150);
    client = new MCPClient(env);
    await client.request('initialize', {});
    const bootRestart = await client.call('session_bootstrap', { campaignId: 'SMOKE', worldlineId: 'wl-smoke' });
    check('restart persistence', bootRestart.ok === true && bootRestart.data.revision === 4 && bootRestart.data.rngCursor === 3 && bootRestart.data.state?.rng?.seed === 12345, { revision: bootRestart.data?.revision, rngCursor: bootRestart.data?.rngCursor });
    const receiptRestart = await client.call('event_receipt', { campaignId: 'SMOKE', worldlineId: 'wl-smoke', lookup: 'SMOKE-EXEC-1' });
    check('restart receipt lookup', receiptRestart.ok === true && receiptRestart.data.receipt?.id === exec1.data.receipt.id, { ok: receiptRestart.ok });
    client.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(opts.dbPath + suffix, { force: true });
  } catch (error: any) {
    check('transport', false, String(error?.stack ?? error));
  } finally { try { client.close(); } catch {} }
  return { ok: checks.every(c => c.ok), checks };
}
