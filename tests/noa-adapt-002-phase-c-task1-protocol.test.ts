import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../apps/sites/src/shared-hash.ts';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { initialVault } from '../apps/sites/src/vault.js';
import { promoteVault } from '../apps/sites/src/storage-v2.js';
import { promoteV3AndActivate, stateReadV3 } from '../apps/sites/src/storage-v3.js';
import worker from '../apps/sites/src/worker.js';
import { MCP_REGISTRY, registryFor, validateRegistryArgs } from '../packages/core/mcp-registry.ts';
import { MCP_TOOLS, handleJsonRpc } from '../packages/server/mcp-tools.ts';
import { ERROR_ALIASES, canonicalErrorCode, errorAliasTable } from '../packages/core/error-vocabulary.ts';

const SITES = join(process.cwd(), 'apps', 'sites');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'noa-phase-c-task1-'));
  const db = new D1Sqlite(join(dir, 'task1.sqlite'));
  applyMigrations(db, SITES);
  const owner = 'phase-c-task1';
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
  const list = async () => {
    const req = new Request('https://sites.local/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'oai-authenticated-user-id': owner },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/list' })
    });
    return (await (await worker.fetch(req, env, {})).json()).result.tools;
  };
  return { dir, db, owner, call, list, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('Task 1: registry rejects unknown parameters and declares fields/asOf aliases', () => {
  const unknown = validateRegistryArgs('state_read', { campaignId: 'demo', worldlineId: 'wl-main', bogus: true });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'invalid_arguments');
  assert.match(JSON.stringify(unknown.details), /bogus/);

  assert.equal(validateRegistryArgs('state_read', { campaignId: 'demo', worldlineId: 'wl-main', fields: ['clock'] }).ok, true);
  assert.equal(validateRegistryArgs('state_read', { campaignId: 'demo', worldlineId: 'wl-main', paths: ['clock'] }).ok, true);
  assert.equal(validateRegistryArgs('memory_traverse', { campaignId: 'demo', worldlineId: 'wl-main', start: 'x', asOf: '2026-01-01T00:00:00.000Z' }).ok, true);

  // archive_import 的哈希覆盖 {format, revision, document}；revision 必须属于声明参数，
  // 否则 export → import 往返在严格 schema 下无法保持原归档哈希。
  const archiveArgs = { campaignId: 'demo', worldlineId: 'wl-main', format: 'noa-archive-v3', revision: 7, sha256: 'abc', document: { active: {} }, idempotencyKey: 'SMOKE-IMPORT' };
  assert.equal(validateRegistryArgs('archive_import', archiveArgs).ok, true);
  assert.equal(validateRegistryArgs('archive_import', { ...archiveArgs, bogus: true }).ok, false);
  assert.equal(validateRegistryArgs('persona_load', { campaignId: 'demo' }).ok, true);
  assert.equal(validateRegistryArgs('persona_load', { campaignId: 'demo', worldlineId: 'wl-main' }).ok, false);

  const sites = registryFor('sites');
  assert.ok(sites.length >= 20);
  assert.ok(MCP_REGISTRY.every(tool => tool.canonical && tool.aliases.length && tool.scope && tool.backends.length));
});

test('Task 1: tools/list schema is strict and registry-backed', async () => {
  const s = await setup();
  try {
    const listed = await s.list();
    assert.ok(Array.isArray(listed) && listed.length > 0);
    assert.ok(listed.every((tool: any) => tool.inputSchema?.additionalProperties === false), 'every Sites tool schema must reject unknown properties');
    const stateRead = listed.find((tool: any) => tool.name === 'state_read');
    assert.ok(stateRead);
    assert.ok('fields' in stateRead.inputSchema.properties);
    assert.ok('paths' in stateRead.inputSchema.properties);
    const names = new Set(listed.map((tool: any) => tool.name));
    for (const tool of registryFor('sites')) {
      for (const name of tool.aliases) assert.ok(names.has(name), `registry alias ${name} missing from tools/list`);
    }
  } finally { s.close(); }
});

test('Task 1: unknown section and unknown parameter fail explicitly without a full-state fallback', async () => {
  const s = await setup();
  try {
    const unknownParam = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', bogus: true });
    assert.equal(unknownParam.ok, false);
    assert.equal(unknownParam.code, 'invalid_arguments');

    const unknownSection = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', section: 'not-a-section' });
    assert.equal(unknownSection.ok, false, JSON.stringify(unknownSection));
    assert.equal(unknownSection.code, 'unsupported_section');
    assert.equal(unknownSection.data, undefined);

    const direct = await stateReadV3(s.db, s.owner, { campaignId: 'demo', worldlineId: 'wl-main', section: 'not-a-section' });
    assert.equal(direct.ok, false);
    assert.equal(direct.code, 'unsupported_section');
  } finally { s.close(); }
});

test('Task 1: fields and paths project exactly; unknown fields fail', async () => {
  const s = await setup();
  try {
    const fields = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', fields: ['clock'] });
    assert.equal(fields.ok, true, JSON.stringify(fields));
    assert.deepEqual(Object.keys(fields.data.state), ['clock']);

    const paths = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', paths: ['clock'] });
    assert.equal(paths.ok, true, JSON.stringify(paths));
    assert.deepEqual(Object.keys(paths.data.state), ['clock']);

    const missing = await s.call('state_read', { campaignId: 'demo', worldlineId: 'wl-main', paths: ['not_a_field'] });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'invalid_arguments');
    assert.ok(Array.isArray(missing.details?.missing));
  } finally { s.close(); }
});

test('Task 1: Node MCP transport uses the same strict schema', async () => {
  assert.ok(MCP_TOOLS.every(tool => tool.inputSchema?.additionalProperties === false));
  const unknown = await handleJsonRpc({} as any, {
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'session_bootstrap', arguments: { campaignId: 'demo', worldlineId: 'wl-main', bogus: true } }
  });
  const payload = JSON.parse((unknown as any).result.content[0].text);
  assert.equal(payload.ok, false);
  assert.equal(payload.code, 'invalid_arguments');
  assert.equal((unknown as any).result.isError, true);
});

test('Task 1: canonical error vocabulary and aliases are deterministic', () => {
  assert.equal(canonicalErrorCode('response_too_large'), 'budget_too_small');
  assert.equal(canonicalErrorCode('state_budget_exceeded'), 'budget_too_small');
  assert.equal(canonicalErrorCode('gm_forbidden'), 'permission_denied');
  assert.equal(canonicalErrorCode('invalid_arguments'), 'invalid_arguments');
  const table = errorAliasTable();
  assert.equal(new Set(table.map(row => row.alias)).size, table.length, 'alias table must not duplicate entries');
  assert.equal(ERROR_ALIASES.section_not_found, 'unsupported_section');
});
