import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts', 'qa-isolation-plan.mjs');

function run(extra: Record<string, string> = {}) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    NOA_QA_MCP_URL: 'https://127.0.0.1:9/never-contact',
    NOA_QA_ALLOWED_HOSTS: '127.0.0.1',
    NOA_QA_OWNER: 'QA-ADAPT-OWNER',
    NOA_QA_CAMPAIGN: 'QA-ADAPT-002',
    NOA_QA_WORLDLINE: 'wl-qa',
    NOA_QA_ISOLATION_TOKEN: 'QA-ISOLATED-LOCAL-TEST',
    NOA_QA_ENVIRONMENT_LABEL: 'QA-ADAPT-002-local',
    ...extra
  };
  const result = spawnSync(process.execPath, [SCRIPT, '--plan'], { env, encoding: 'utf8' });
  let report: any = null;
  try { report = JSON.parse(result.stdout); } catch {}
  return { status: result.status, report, stdout: result.stdout, stderr: result.stderr };
}

test('Task 7: plan validates an isolated QA target without network access', () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.report.ok, true, JSON.stringify(result.report));
  assert.equal(result.report.mode, 'plan');
  assert.equal(result.report.network, 'not-contacted');
  assert.equal(result.report.target.host, '127.0.0.1');
  assert.equal(result.report.hostedExecution.startsWith('BLOCKED'), true);
  assert.ok(result.report.requiredResources.independentD1);
  assert.ok(result.report.checks.every((check: any) => check.ok === true));
});

test('Task 7: non-allowlisted host, production owner and QA scope violations are refused', () => {
  const host = run({ NOA_QA_ALLOWED_HOSTS: 'qa.example.invalid' });
  assert.equal(host.status, 2, host.stdout);
  assert.equal(host.report.ok, false);
  assert.ok(host.report.failures.includes('MCP host is allowlisted'));

  const owner = run({ NOA_QA_OWNER: 'save481-recovery' });
  assert.equal(owner.status, 2, owner.stdout);
  assert.ok(owner.report.failures.includes('NOA_QA_OWNER uses the QA namespace'));

  const campaign = run({ NOA_QA_CAMPAIGN: 'SAVE-481' });
  assert.equal(campaign.status, 2, campaign.stdout);
  assert.ok(campaign.report.failures.includes('NOA_QA_CAMPAIGN uses the QA namespace'));

  const worldline = run({ NOA_QA_WORLDLINE: 'wl-main' });
  assert.equal(worldline.status, 2, worldline.stdout);
  assert.ok(worldline.report.failures.includes('NOA_QA_WORLDLINE is wl-qa'));

  const label = run({ NOA_QA_ENVIRONMENT_LABEL: 'prod' });
  assert.equal(label.status, 2, label.stdout);
  assert.ok(label.report.failures.includes('NOA_QA_ENVIRONMENT_LABEL is QA-ADAPT-002'));

  const token = run({ NOA_QA_ISOLATION_TOKEN: 'not-isolated' });
  assert.equal(token.status, 2, token.stdout);
  assert.ok(token.report.failures.includes('NOA_QA_ISOLATION_TOKEN has the isolated prefix'));
});

test('Task 7: real replay refuses to start without the isolation attestation', () => {
  const replay = join(process.cwd(), 'scripts', 'sites-qa-replay.mjs');
  const result = spawnSync(process.execPath, [replay], {
    env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8'
  });
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /QA 隔离环境未通过离线证明/);
});

test('Task 7: configured production owner/campaign are rejected even with QA-like names', () => {
  const result = run({
    NOA_QA_PRODUCTION_OWNER: 'QA-ADAPT-OWNER',
    NOA_QA_PRODUCTION_CAMPAIGN: 'QA-ADAPT-002'
  });
  assert.equal(result.status, 2, result.stdout);
  assert.ok(result.report.failures.includes('QA owner is not the production owner'));
  assert.ok(result.report.failures.includes('QA campaign is not the production campaign'));
});
