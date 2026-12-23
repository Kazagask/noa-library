import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, memoryWriteV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { SITE_READ_BUDGETS, resolveMaxBytes, finalizeBudget, byteLengthOf } from '../apps/sites/src/response-budget.js';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task3-'));
  const db = new D1Sqlite(join(dir, 'task3.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task3';
  const doc = initialVault();
  await promoteVault(db, owner, { dryRun: false }, null, doc);
  await promoteV3AndActivate(db, owner, doc);
  const env = { DB: db, NOA_REPAIR_OWNER: owner, NOA_ALLOW_LEGACY_GOVERNANCE: '0' };
  let id = 0;
  const call = async (name: string, args: Record<string, any> = {}) => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
    });
    const res = await worker.fetch(req, env, {});
    const json: any = await res.json();
    return json.result?.content ? JSON.parse(json.result.content[0].text) : json;
  };
  return { dir, db, owner, call, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('Task 3: server caps and caller shrink semantics', () => {
  assert.equal(SITE_READ_BUDGETS.bootstrap, 5000);
  assert.equal(SITE_READ_BUDGETS.recover, 2000);
  assert.equal(SITE_READ_BUDGETS.state, 4000);
  assert.equal(SITE_READ_BUDGETS.persona, 16000);
  assert.equal(SITE_READ_BUDGETS.batch, 8000);
  assert.equal(SITE_READ_BUDGETS.recall, 4000);
  assert.equal(resolveMaxBytes('state', 1000), 1000);
  assert.equal(resolveMaxBytes('state', 999999), 4000);
  assert.equal(resolveMaxBytes('bootstrap', 0), 5000);
});

test('Task 3: finalization measures UTF-8 bytes and pages list data', () => {
  const hits = Array.from({ length: 80 }, (_, i) => ({ id: `hit-${i}`, text: `中文🙂${'x'.repeat(80)}` }));
  for (const maxBytes of [1000, 2000, 4000, 8000]) {
    const result = finalizeBudget({ hits, nextCursor: null, layer: 'L1+L2' }, {
      tool: maxBytes === 8000 ? 'batch' : 'recall', maxBytes, listKey: 'hits', cursorBase: 0, includeBudget: true,
      mandatory: { hits: [], layer: 'L1+L2' }
    });
    assert.equal(result.ok, true, `${maxBytes}: ${JSON.stringify(result)}`);
    assert.ok(byteLengthOf(result.data) <= maxBytes, `${maxBytes}: ${byteLengthOf(result.data)}`);
    assert.equal(result.data.budget.maxBytes, maxBytes);
    assert.equal(result.data.budget.truncated, true);
    assert.ok(result.data.nextCursor > 0 && result.data.nextCursor < hits.length);
  }
});

test('Task 3: sub-envelope and impossible mandatory results fail with budget_too_small', () => {
  const tiny = finalizeBudget({ value: 'x' }, { tool: 'state', maxBytes: 64 });
  assert.equal(tiny.ok, false);
  assert.equal(tiny.code, 'budget_too_small');

  const impossible = finalizeBudget({ state: { body: 'y'.repeat(500) } }, {
    tool: 'state', maxBytes: 200, includeBudget: true,
    mandatory: { state: { body: 'y'.repeat(500) } }
  });
  assert.equal(impossible.ok, false);
  assert.equal(impossible.code, 'budget_too_small');
  assert.ok(impossible.details.minimumBytes > 200);
});

test('Task 3: bootstrap honors maxBytes and reports actual bytes', async () => {
  const s = await setup();
  try {
    const boot = await s.call('session_bootstrap', { campaignId: 'demo', worldlineId: 'wl-main', maxBytes: 1000 });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    assert.ok(byteLengthOf(boot.data) <= 1000, `${byteLengthOf(boot.data)}`);
    assert.equal(boot.data.budget.maxBytes, 1000);
    assert.equal(typeof boot.data.budget.bytes, 'number');
    const clamped = await s.call('session_bootstrap', { campaignId: 'demo', worldlineId: 'wl-main', maxBytes: 1000 });
    assert.equal(clamped.data.budget.maxBytes, 1000);
  } finally { s.close(); }
});

test('Task 3: state and receipt reads expose bounded UTF-8 payloads', async () => {
  const s = await setup();
  try {
    const state = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', fields: ['clock'], maxBytes: 400 });
    assert.equal(state.ok, true, JSON.stringify(state));
    assert.ok(byteLengthOf(state.data) <= 400, `${byteLengthOf(state.data)}`);
    assert.equal(state.data.budget.maxBytes, 400);

    const record = await memoryWriteV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', kind: 'entity', data: { id: 'budget-probe', knownBy: ['*'] }, idempotencyKey: 'BUDGET-PROBE' });
    assert.equal(record.ok, true, JSON.stringify(record));
    const receipt = await s.call('event_receipt', { campaignId: 'demo', worldlineId: 'wl-main', lookup: 'BUDGET-PROBE', maxBytes: 1000 });
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    assert.ok(byteLengthOf(receipt.data) <= 1000, `${byteLengthOf(receipt.data)}`);
    assert.equal(receipt.data.budget.maxBytes, 1000);
  } finally { s.close(); }
});
