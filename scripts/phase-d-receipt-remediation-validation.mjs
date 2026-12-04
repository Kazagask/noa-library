// Pre-commit validation for R-01/R-02 receipt remediation.
// R-03/R-04 final evidence is produced by phase-d-post-commit-validation.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();
const BASELINE = '7f1f93125d6276c0ea593f7ddc7785558244fddf';
const BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const PROOF_ROOT = join(ROOT, 'reports', 'phase-d-harness-hardening');
const VALIDATION_DOC = join(ROOT, 'docs', 'noa-adapt-002-phase-d-receipt-remediation.md');
const ORIGINAL_EVIDENCE_SHA256 = Object.freeze({
  'ENG-01.json': '20950961ea40002263a7641051fe64aa8c982bebed00e558d8cb0325a547c91b',
  'ENG-02.json': '6b928156cc8cef8750029155e192992689114f5386d998fc6b67d9380bc3ce68',
  'ENG-03.json': 'de073145e36eb866cabbef0ab25b176c31c68c9710ef6a50221f8ab5668c3796',
  'ENG-04.json': '89a838593aebe4e2191046fb246068ba818ea430156f1a1e5b6fca4b0b071b06',
  'ENG-05.json': 'cd6f112e749423158b7b42d72fcfe30785875cf06f7e274a393d15c83b142202',
  'ENG-06.json': 'b9f32f9ba4700383c5bd192f7d2339e20145d886052e3a47938e82e624598796',
  'ENG-07.json': '1e955c0352ced4ef3c6154cd12fdf7b4fb50b5f2e623606f61524468a49b27bb',
  'RPG-01.json': '104c912d5f2c0139432752f6d38234338e5c3177cef5c88a07bba69b0fb663c3',
  'RPG-02.json': 'b75342ec17c957eea5e68de498fc2350674e439159f479e0d485de15dcd3fde1',
  'RPG-03.json': 'cb04e0b7e516eacdb087ef52e3d0b6cb9df5c4b4c1d39371d55164a15ed4b598',
  'RPG-03B.json': 'c54df5fc3bf4adea69f27e9d998d75bd3d9891091fc83e82cec52076819ac2f1',
  'phase-d-cleanup.json': '89cd0848abfb2073963bda61f40ecc731ac2eb538454db19a76695d0d777a713',
  'phase-d-preflight.json': '6a8e6f36bb7bd439574dcc57678421121e52a3e5d5fdb1d4ac1f92ff7914ebb7',
  'phase-d-source-mapping.json': 'c2839fea1fbb32f55ffc98fcab516f3002fc1d3e076558c26d2cc545de7e2d68',
  'phase-d-summary.json': '1c44fbeba1cef55705ef2ba62b1ce616f9e85d274db41eeda32f7e597b3e2632'
});
const ALLOWED_PREFIXES = [
  'scripts/phase-d-',
  'docs/noa-adapt-002-phase-d-receipt-remediation.md',
  'reports/phase-d-evidence-runs/',
  'reports/phase-d-harness-hardening/'
];

function shaFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function hashMap(dir) {
  const out = {};
  for (const name of readdirSync(dir).sort()) out[name] = shaFile(join(dir, name));
  return out;
}
function mapDigest(map) {
  return createHash('sha256').update(JSON.stringify(map)).digest('hex');
}
function matchLine(stdout, label) {
  const value = stdout.match(new RegExp(`^${label}\\s+(.+)$`, 'm'))?.[1]?.trim();
  return value ? resolve(value) : null;
}
function tail(text, lines = 40) {
  return String(text).trim().split(/\r?\n/).slice(-lines).join('\n');
}
function parseArgs(argv) {
  let backupArg = null;
  for (const arg of argv) {
    if (arg.startsWith('--backup=')) backupArg = arg.slice('--backup='.length);
    else throw new Error(`unsupported argument: ${arg}`);
  }
  assert(backupArg, 'required: --backup=<path>');
  const backupPath = resolve(ROOT, backupArg);
  assert.equal(shaFile(backupPath), BACKUP_SHA256, 'external R1550 backup hash mismatch');
  return backupPath;
}

const backupPath = parseArgs(process.argv.slice(2));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(PROOF_ROOT, `remediation-validation-${stamp}`);
const rawDir = join(outDir, 'raw');
assert(!existsSync(outDir), `refusing to overwrite validation dir: ${outDir}`);
mkdirSync(outDir, { recursive: false });
mkdirSync(rawDir, { recursive: false });

const commands = [];
const issues = [];
function run(name, command, options = {}) {
  const result = spawnSync(command[0], command.slice(1), {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options
  });
  const stdoutFile = join(rawDir, `${name}.stdout.txt`);
  const stderrFile = join(rawDir, `${name}.stderr.txt`);
  writeFileSync(stdoutFile, result.stdout ?? '', 'utf8');
  writeFileSync(stderrFile, result.stderr ?? '', 'utf8');
  const record = {
    name, command, cwd: ROOT, exitCode: result.status,
    spawnError: result.error ? String(result.error.message ?? result.error) : null,
    stdout: result.stdout ?? '', stderr: result.stderr ?? '',
    stdoutFile, stderrFile, stdoutTail: tail(result.stdout ?? ''), stderrTail: tail(result.stderr ?? '')
  };
  commands.push(record);
  return record;
}
function expect(label, ok, detail) {
  issues.push({ item: label, status: ok ? 'PASS' : 'FAIL', detail: detail ?? null });
  return ok;
}

const perfBaseline = run('perf-baseline', ['git', 'status', '--short', '--', 'reports/performance.json', 'reports/v21-scale.json']);
expect('tracked performance reports clean at baseline', perfBaseline.stdout.trim() === '', perfBaseline.stdout.trim());
const originalBefore = hashMap(join(ROOT, 'reports', 'phase-d-evidence'));
expect('original evidence exact before proofs',
  JSON.stringify(originalBefore) === JSON.stringify(ORIGINAL_EVIDENCE_SHA256), mapDigest(originalBefore));

const syntaxChecks = [
  run('syntax-harness', ['node', '--check', 'scripts/phase-d-second-batch.mjs']),
  run('syntax-repeat-proof', ['node', '--check', 'scripts/phase-d-evidence-harness-repeat-test.mjs']),
  run('syntax-receipt-proof', ['node', '--check', 'scripts/phase-d-receipt-mapping-proof.mjs']),
  run('syntax-post-commit-proof', ['node', '--check', 'scripts/phase-d-post-commit-validation.mjs'])
];
for (const check of syntaxChecks) expect(`syntax:${check.name}`, check.exitCode === 0, check.stderrTail || check.stdoutTail);

const harnessRun = run('harness-normal', ['node', 'scripts/phase-d-second-batch.mjs', `--backup=${backupPath}`]);
expect('harness normal exit', harnessRun.exitCode === 0, `${harnessRun.stderrTail}\n${harnessRun.stdoutTail}`);
const harnessEvidenceDir = matchLine(harnessRun.stdout, 'EVIDENCE_DIR');
expect('harness evidence dir emitted', Boolean(harnessEvidenceDir), harnessRun.stdoutTail);
const harnessSummary = harnessEvidenceDir
  ? JSON.parse(readFileSync(join(harnessEvidenceDir, 'phase-d-summary.json'), 'utf8')) : null;
expect('case verdicts unchanged',
  JSON.stringify(harnessSummary?.stats) === JSON.stringify({ 'SYNTHETIC PASS': 6, BLOCKED: 4, FAIL: 1 }),
  JSON.stringify(harnessSummary?.stats));
const harnessValidation = harnessEvidenceDir
  ? JSON.parse(readFileSync(join(harnessEvidenceDir, 'receipt-source-validation.json'), 'utf8')) : null;
const harnessFixture = harnessEvidenceDir
  ? JSON.parse(readFileSync(join(harnessEvidenceDir, 'qa-fixture-receipts.json'), 'utf8')) : null;
expect('R-01 harness receipt verdict PASS', harnessValidation?.summary?.verdict === 'PASS',
  JSON.stringify(harnessValidation?.summary));
expect('R-01 all 1559 sources derived with fields+key',
  harnessValidation?.summary?.verified === 1559 && harnessValidation?.summary?.unverified === 0 &&
  harnessValidation?.results?.length === 1559 &&
  harnessValidation.results.every(row => row.sourceDerivation?.proven === true &&
    row.sourceDerivation.method === 'receipt.campaignId+receipt.worldlineId+originalKey'),
  `verified=${harnessValidation?.summary?.verified} unverified=${harnessValidation?.summary?.unverified}`);
expect('R-01 actual fixture has 1559 scoped receipt objects',
  harnessFixture?.receiptCount === 1559 && Object.keys(harnessFixture?.receipts ?? {}).length === 1559 &&
  Object.values(harnessFixture?.receipts ?? {}).every(value =>
    value?.historicalSourceScope?.campaignId === 'SAVE-481' &&
    value?.historicalSourceScope?.worldlineId === 'wl-main'),
  `fixtureCount=${harnessFixture?.receiptCount}`);

const receiptProofOut = join(outDir, 'receipt-independent-proof.json');
const receiptProofRun = run('receipt-independent-proof', [
  'node', 'scripts/phase-d-receipt-mapping-proof.mjs', `--backup=${backupPath}`,
  `--evidence-dir=${harnessEvidenceDir}`, `--out=${receiptProofOut}`
]);
expect('R-02 receipt proof exit', receiptProofRun.exitCode === 0, `${receiptProofRun.stderrTail}\n${receiptProofRun.stdoutTail}`);
const receiptProof = existsSync(receiptProofOut) ? JSON.parse(readFileSync(receiptProofOut, 'utf8')) : null;
expect('R-02 verdict PASS', receiptProof?.verdict === 'PASS', receiptProof?.verdict ?? 'missing');
expect('R-02 checked actual fixture, not harness validation JSON',
  Array.isArray(receiptProof?.sourceOfTruth) &&
  receiptProof.sourceOfTruth.some(item => item.includes('actual mapped QA fixture')) &&
  Array.isArray(receiptProof?.excludedInputs) &&
  receiptProof.excludedInputs.some(item => item.includes('receipt-source-validation.json')),
  JSON.stringify(receiptProof?.sourceOfTruth));
expect('R-02 all 1559 per-record checks pass',
  receiptProof?.checkedReceipts === 1559 && receiptProof?.summary?.verified === 1559 &&
  receiptProof?.summary?.unverifiedSource === 0 && receiptProof?.summary?.failed === 0 &&
  receiptProof?.summary?.missing === 0 && receiptProof?.summary?.duplicateOriginalIds === 0 &&
  receiptProof?.summary?.duplicateExpectedKeys === 0 && receiptProof?.summary?.extraFixtureKeys === 0 &&
  receiptProof?.summary?.idMismatches === 0 && receiptProof?.summary?.sourceScopeMismatches === 0 &&
  receiptProof?.summary?.sourceRefMismatches === 0 && receiptProof?.summary?.sourceEventIdMismatches === 0 &&
  receiptProof?.summary?.contentMismatches === 0 && receiptProof?.summary?.fullObjectMismatches === 0,
  JSON.stringify(receiptProof?.summary));

const repeatRun = run('repeat-run-proof', ['node', 'scripts/phase-d-evidence-harness-repeat-test.mjs', `--backup=${backupPath}`]);
expect('repeat proof exit', repeatRun.exitCode === 0, `${repeatRun.stderrTail}\n${repeatRun.stdoutTail}`);
const repeatPath = matchLine(repeatRun.stdout, 'REPEAT-PROOF PASS');
const repeatProof = repeatPath && existsSync(repeatPath) ? JSON.parse(readFileSync(repeatPath, 'utf8')) : null;
expect('repeat proof verdict PASS', repeatProof?.verdict === 'PASS', repeatPath ?? 'no proof path');

const negativeRun = run('negative-path-proof', ['node', 'scripts/phase-d-harness-negative-path-proof.mjs', `--backup=${backupPath}`]);
expect('negative proof exit', negativeRun.exitCode === 0, `${negativeRun.stderrTail}\n${negativeRun.stdoutTail}`);
const negativePath = matchLine(negativeRun.stdout, 'NEGATIVE-PATH-PROOF PASS');
const negativeProof = negativePath && existsSync(negativePath) ? JSON.parse(readFileSync(negativePath, 'utf8')) : null;
expect('negative proof verdict PASS', negativeProof?.verdict === 'PASS', negativePath ?? 'no proof path');

const npmTest = run('npm-test', ['npm', 'test'], { shell: process.platform === 'win32' });
expect('npm test exit', npmTest.exitCode === 0, `${npmTest.stderrTail}\n${npmTest.stdoutTail}`);
const passMatch = npmTest.stdout.match(/^# pass (\d+)$/m);
const failMatch = npmTest.stdout.match(/^# fail (\d+)$/m);
const testCounts = { total: Number(npmTest.stdout.match(/^# tests (\d+)$/m)?.[1] ?? -1), pass: Number(passMatch?.[1] ?? -1), fail: Number(failMatch?.[1] ?? -1) };
expect('npm test counts 169/169/0', testCounts.total === 169 && testCounts.pass === 169 && testCounts.fail === 0,
  JSON.stringify(testCounts));

const perfAfter = run('perf-after-test', ['git', 'status', '--short', '--', 'reports/performance.json', 'reports/v21-scale.json']);
let perfRestore = null;
if (perfAfter.stdout.trim() !== '') {
  perfRestore = run('restore-test-generated-perf', ['git', 'restore', '--source=HEAD', '--worktree', '--',
    'reports/performance.json', 'reports/v21-scale.json']);
  expect('perf side effects restored', perfRestore.exitCode === 0, perfRestore.stderrTail || perfRestore.stdoutTail);
}
const perfFinal = run('perf-final', ['git', 'status', '--short', '--', 'reports/performance.json', 'reports/v21-scale.json']);
expect('no tracked perf changes remain', perfFinal.stdout.trim() === '', perfFinal.stdout.trim());

const diffCheck = run('git-diff-check', ['git', '-c', 'core.whitespace=cr-at-eol', 'diff', '--check']);
expect('git diff check clean', diffCheck.exitCode === 0, `${diffCheck.stderrTail}\n${diffCheck.stdoutTail}`);
const scopeDiff = run('scope-diff', ['git', 'diff', '--name-only', BASELINE, '--',
  'apps', 'packages', 'schemas', 'runtime', 'config',
  'docs/noa-adapt-002-golden-ground-truth.md', 'reports/phase-d-evidence']);
expect('business/GT/original evidence zero changes', scopeDiff.stdout.trim() === '', scopeDiff.stdout.trim());
const statusRun = run('git-status', ['git', 'status', '--short']);
const changedPaths = statusRun.stdout.split(/\r?\n/).map(line => line.slice(3).trim()).filter(Boolean);
const nonTaskPaths = changedPaths.filter(path => !ALLOWED_PREFIXES.some(prefix => path.startsWith(prefix)));
expect('no non-task workspace changes', nonTaskPaths.length === 0, JSON.stringify(nonTaskPaths));
const originalAfter = hashMap(join(ROOT, 'reports', 'phase-d-evidence'));
expect('original evidence exact after proofs',
  JSON.stringify(originalAfter) === JSON.stringify(ORIGINAL_EVIDENCE_SHA256), mapDigest(originalAfter));

const failed = issues.filter(item => item.status === 'FAIL');
const statuses = {
  'R-01': failed.some(item => item.item.startsWith('R-01')) ? 'FAIL' : 'PASS',
  'R-02': failed.some(item => item.item.startsWith('R-02')) ? 'FAIL' : 'PASS',
  'R-03': 'PREPARED — POST-COMMIT EVIDENCE PENDING',
  'R-04': 'PREPARED — POST-COMMIT EVIDENCE PENDING',
  regression: failed.length === 0 ? 'PASS' : 'FAIL'
};
const summary = {
  generatedAt: new Date().toISOString(),
  baseline: BASELINE,
  finalStatus: failed.length === 0
    ? 'REVIEW REMEDIATION READY FOR COMMIT — POST-COMMIT EVIDENCE PENDING'
    : 'REVIEW REMEDIATION BLOCKED',
  statuses,
  backup: { path: backupPath, sha256: shaFile(backupPath), expectedSha256: BACKUP_SHA256 },
  harnessEvidenceDir,
  harnessValidationSummary: harnessValidation?.summary ?? null,
  harnessFixtureReceiptCount: harnessFixture?.receiptCount ?? null,
  receiptProof: {
    path: receiptProofOut, verdict: receiptProof?.verdict ?? 'UNVERIFIED',
    checkedReceipts: receiptProof?.checkedReceipts ?? 0, summary: receiptProof?.summary ?? null,
    sourceOfTruth: receiptProof?.sourceOfTruth ?? [], excludedInputs: receiptProof?.excludedInputs ?? []
  },
  repeatProof: { path: repeatPath, verdict: repeatProof?.verdict ?? 'UNVERIFIED' },
  negativeProof: { path: negativePath, verdict: negativeProof?.verdict ?? 'UNVERIFIED' },
  testCounts,
  originalEvidence: { count: 15, digest: mapDigest(originalAfter), sha256: originalAfter },
  changedPaths,
  nonTaskPaths,
  issues,
  failedCount: failed.length,
  commands,
  outDir
};
writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });

const doc = `# NOA-ADAPT-002 · Phase D Receipt Remediation Validation

状态：**${summary.finalStatus}**

本记录覆盖独立审查发现项 R-01、R-02 的修复验证，以及 R-03、R-04 的提交后验证准备。原始提交前验证报告 \`docs/noa-adapt-002-phase-d-harness-validation.md\` 保持不变。

## 结果

| 项 | 状态 | 证据 |
|---|---|---|
| R-01 逐条来源推导 | ${statuses['R-01']} | Harness \`receipt-source-validation.json\`：1559 traversed / 1559 verified / 0 unverified / verdict PASS；每条 method = \`receipt.campaignId+receipt.worldlineId+originalKey\` |
| R-02 独立映射验证 | ${statuses['R-02']} | \`receipt-independent-proof.json\`：1559 条逐条 VERIFIED；来源为原始备份 + 实际 QA Fixture receipt 对象；不使用 Harness validation JSON 作为被验证对象 |
| R-03 Post-commit validation | ${statuses['R-03']} | \`scripts/phase-d-post-commit-validation.mjs\` 语法检查通过；提交后写入 \`.git/phase-d-post-commit-validation-*/\` |
| R-04 交付规模核对 | ${statuses['R-04']} | 提交后由 post-commit 脚本输出完整文件清单、分类计数、空文件与重复 proof 产物统计 |
| 回归 | ${statuses.regression} | Harness、repeat proof、negative proof、npm test、diff check |

## 关键数值

- Harness receipt validation summary digest：\`${harnessValidation?.summary?.digest ?? 'UNKNOWN'}\`
- 独立 proof 摘要 digest：\`${receiptProof?.summary?.digest ?? 'UNKNOWN'}\`
- 独立 proof 来源：\`${(receiptProof?.sourceOfTruth ?? []).join('; ')}\`
- 独立 proof 明确排除：\`${(receiptProof?.excludedInputs ?? []).join('; ')}\`
- 原始 15 份证据整体 SHA-256 摘要：\`${mapDigest(originalAfter)}\`
- npm test：${testCounts.total} tests / ${testCounts.pass} pass / ${testCounts.fail} fail
- case verdicts：\`${JSON.stringify(harnessSummary?.stats ?? null)}\`

## 边界

未修改业务实现、Golden Ground Truth、RPG-03B FAIL、原始 15 份 Batch 2 证据或历史报告。未访问正式环境，未 merge、未 deploy、未启动 Phase E。
`;
const docFlag = existsSync(VALIDATION_DOC) ? 'w' : 'wx';
writeFileSync(VALIDATION_DOC, doc, { encoding: 'utf8', flag: docFlag });

console.log(`REMEDIATION-VALIDATION ${failed.length === 0 ? 'PASS' : 'FAIL'} ${outDir}`);
console.log(`DOC ${VALIDATION_DOC}`);
if (failed.length > 0) process.exitCode = 1;
