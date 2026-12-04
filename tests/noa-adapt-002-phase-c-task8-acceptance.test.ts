import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts', 'phase-c-acceptance.mjs');

function run() {
  const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { ...process.env } });
  let report: any = null;
  try { report = JSON.parse(result.stdout); } catch {}
  return { status: result.status, report, stderr: result.stderr };
}

test('Task 8: local acceptance report is auditable and explicit about blocked Hosted QA', () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = result.report;
  assert.equal(report.schemaVersion, 'phase-c-acceptance-v1');
  assert.equal(report.environment.kind, 'local-synthetic');
  assert.equal(report.environment.hosted, false);
  assert.match(report.hostedStatus, /^BLOCKED/);
  assert.match(report.releaseStatus, /^NO-GO/);
  assert.equal(report.summary.fail, 0, JSON.stringify(report.cases.filter((row: any) => row.verdict === 'FAIL')));
  assert.ok(report.summary.pass >= 15);
  assert.equal(report.summary.blocked, 9);
  assert.equal(report.summary.total, report.cases.length);
  for (const row of report.cases) {
    assert.ok(row.id && row.area && row.description);
    assert.ok(['PASS', 'FAIL', 'BLOCKED'].includes(row.verdict));
    assert.ok(row.evidence && typeof row.evidence === 'object');
  }
  for (let i = 1; i <= 9; i++) {
    const id = `G${String(i).padStart(2, '0')}`;
    const row = report.cases.find((item: any) => item.id === id);
    assert.ok(row, `missing ${id}`);
    assert.equal(row.verdict, 'BLOCKED');
    assert.match(row.evidence.reason, /Ground Truth|QA environment/);
  }
});

test('Task 8: acceptance case IDs and verdicts are repeatable', () => {
  const first = run();
  const second = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, second.stderr);
  const shape = (report: any) => report.cases.map((row: any) => `${row.id}:${row.verdict}`).join('|');
  assert.equal(shape(first.report), shape(second.report));
});
