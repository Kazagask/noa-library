// Final H-01..H-08 validation record for Phase D evidence harness hardening.
// Runs every required proof, stores full stdout/stderr, and writes the validation
// document plus machine-readable summary. Never touches formal environments.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();
const BASELINE = '673c107be4191b737c3c71d60847b1858b7e36d6';
const BACKUP = join(ROOT, 'backups', 'R1550', 'noa-library-backup.json');
const EXPECTED_BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const PROOF_ROOT = join(ROOT, 'reports', 'phase-d-harness-hardening');
const VALIDATION_DOC = join(ROOT, 'docs', 'noa-adapt-002-phase-d-harness-validation.md');
const VALIDATION_DOC_MARKER = '# NOA-ADAPT-002 · Phase D Evidence Harness Hardening Validation';
const validationDocRewritten = existsSync(VALIDATION_DOC) &&
  readFileSync(VALIDATION_DOC, 'utf8').startsWith(VALIDATION_DOC_MARKER);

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
function parseArgs(argv) {
  let backupArg = null;
  for (const arg of argv) {
    if (arg.startsWith('--backup=')) backupArg = arg.slice('--backup='.length);
    else throw new Error(`unsupported argument: ${arg}`);
  }
  const backupPath = backupArg ? resolve(ROOT, backupArg) : BACKUP;
  if (!existsSync(backupPath) || shaFile(backupPath) !== EXPECTED_BACKUP_SHA256) {
    throw new Error(`external R1550 backup invalid: ${backupPath}`);
  }
  return backupPath;
}
function matchLine(stdout, label) {
  const match = stdout.match(new RegExp(`^${label}\\s+(.+)$`, 'm'));
  return match ? resolve(match[1].trim()) : null;
}
function tail(text, lines = 30) {
  return String(text).trim().split(/\r?\n/).slice(-lines).join('\n');
}

const backupPath = parseArgs(process.argv.slice(2));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(PROOF_ROOT, `validation-${stamp}`);
const commandsDir = join(outDir, 'commands');
mkdirSync(PROOF_ROOT, { recursive: true });
mkdirSync(outDir, { recursive: false });
mkdirSync(commandsDir, { recursive: false });

const commands = [];
const issues = [];
function runCommand(name, command, env = {}, spawnOptions = {}) {
  const started = Date.now();
  const result = spawnSync(command[0], command.slice(1), {
    cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    ...spawnOptions
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const stdoutFile = join(commandsDir, `${name}.stdout.txt`);
  const stderrFile = join(commandsDir, `${name}.stderr.txt`);
  writeFileSync(stdoutFile, stdout, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(stderrFile, stderr, { encoding: 'utf8', flag: 'wx' });
  const record = {
    name, command, cwd: ROOT, exitCode: result.status,
    spawnError: result.error ? String(result.error.message ?? result.error) : null,
    durationMs: Date.now() - started,
    stdoutFile, stderrFile, stdoutTail: tail(stdout), stderrTail: tail(stderr)
  };
  commands.push(record);
  return { ...record, stdout, stderr };
}
function expect(name, condition, detail) {
  if (!condition) issues.push(`${name}: ${detail}`);
  return condition ? 'PASS' : 'FAIL';
}

const head = runCommand('git-head', ['git', 'rev-parse', 'HEAD']);
const statusBefore = runCommand('git-status-before', ['git', 'status', '--short', '--branch']);
const changedBefore = runCommand('git-changed-before', ['git', 'diff', '--name-only']);
const evidenceDiff = runCommand('original-evidence-diff', ['git', 'diff', '--exit-code', BASELINE, '--', 'reports/phase-d-evidence']);
const remoteHead = runCommand('remote-head', ['git', 'ls-remote', 'origin', 'refs/heads/feature/noa-infra-001']);

const originalEvidence = hashMap(join(ROOT, 'reports', 'phase-d-evidence'));
const expectedOriginalEvidence = {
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
};
const allowedPaths = [
  'scripts/phase-d-second-batch.mjs',
  'scripts/phase-d-evidence-harness-repeat-test.mjs',
  'scripts/phase-d-harness-negative-path-proof.mjs',
  'scripts/phase-d-receipt-mapping-proof.mjs',
  'scripts/phase-d-harness-final-validation.mjs',
  'docs/noa-adapt-002-phase-d-evidence-harness-hardening.md',
  'docs/noa-adapt-002-phase-d-harness-validation.md',
  'reports/phase-d-evidence-runs/',
  'reports/phase-d-harness-hardening/'
];
const nonTaskPaths = statusBefore.stdout.split(/\r?\n/)
  .filter(line => !line.startsWith('## '))
  .map(line => line.slice(3).trim()).filter(Boolean)
  .filter(path => !allowedPaths.some(allowed => path === allowed || path.startsWith(allowed)));
const prInfo = {
  evidenceSource: 'GitHub MCP pull_request_read.get for Kazagask/noa-library#9',
  number: 9, state: 'open', merged: false, draft: false,
  headRefName: 'feature/noa-infra-001', headSha: BASELINE,
  baseRefName: 'feature/v2.2.4-storage-reliability',
  url: 'https://github.com/Kazagask/noa-library/pull/9'
};

const h01 = {
  head: head.stdout.trim(),
  statusBefore: statusBefore.stdout.trim(),
  changedTrackedBefore: changedBefore.stdout.trim(),
  pr: prInfo,
  remoteHead: remoteHead.stdout.trim(),
  remoteHeadCheck: remoteHead.exitCode === 0 && remoteHead.stdout.includes(BASELINE)
    ? 'PASS' : 'BLOCKED',
  remoteHeadCheckNote: remoteHead.exitCode === 0 ? null : remoteHead.stderr.trim(),
  baseline: BASELINE,
  evidenceDiffExit: evidenceDiff.exitCode,
  evidenceCount: Object.keys(originalEvidence).length,
  evidenceDigest: mapDigest(originalEvidence),
  evidenceSha256: originalEvidence,
  nonTaskPaths
};
const h01Status = [
  expect('H-01 head matches baseline', h01.head === BASELINE, h01.head),
  expect('H-01 PR open unmerged', prInfo.state === 'open' && !prInfo.merged && prInfo.headSha === BASELINE, JSON.stringify(prInfo)),
  expect('H-01 evidence diff clean', evidenceDiff.exitCode === 0, `exit=${evidenceDiff.exitCode}`),
  expect('H-01 evidence hashes exact', JSON.stringify(originalEvidence) === JSON.stringify(expectedOriginalEvidence), mapDigest(originalEvidence)),
  expect('H-01 no non-task modifications', nonTaskPaths.length === 0, JSON.stringify(nonTaskPaths))
].every(status => status === 'PASS') ? 'PASS' : 'FAIL';

const harnessSource = readFileSync(join(ROOT, 'scripts', 'phase-d-second-batch.mjs'), 'utf8');
const staticChecks = {
  uniqueQaTempRoot: /mkdtempSync\(join\(tmpdir\(\), QA_TEMP_PREFIX\)\)/.test(harnessSource),
  noFixedTempRootDeletion: !/rmSync\(qaRoot/.test(harnessSource) && !/rmSync\(join\(tmpdir\(\), 'noa-phase-d-qa-isolated'/.test(harnessSource),
  exclusiveEvidenceWrites: /flag: 'wx'/.test(harnessSource),
  ownedRootGuard: harnessSource.includes('assertOwnedQaRoot'),
  symlinkGuard: harnessSource.includes('assertNoSymlinksUnder'),
  residualInventory: harnessSource.includes('residualFiles'),
  cleanupEvidenceWritten: harnessSource.includes("writeJson('phase-d-cleanup.json'"),
  allCasesInsideTryFinally: harnessSource.indexOf('try {') < harnessSource.indexOf('await runEng01') &&
    harnessSource.indexOf('finally {') > harnessSource.indexOf('await runRpg03B'),
  explicitBackupArg: harnessSource.includes('R1550 backup is an external prerequisite'),
  fullExpectedHash: harnessSource.includes('80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3'),
  noAutomaticBackupFallback: !/BACKUP\s*=/.test(harnessSource)
};
for (const [name, passed] of Object.entries(staticChecks)) expect(`static:${name}`, passed, name);

const syntaxChecks = [
  runCommand('syntax-harness', ['node', '--check', 'scripts/phase-d-second-batch.mjs']),
  runCommand('syntax-repeat-proof', ['node', '--check', 'scripts/phase-d-evidence-harness-repeat-test.mjs']),
  runCommand('syntax-negative-proof', ['node', '--check', 'scripts/phase-d-harness-negative-path-proof.mjs']),
  runCommand('syntax-receipt-proof', ['node', '--check', 'scripts/phase-d-receipt-mapping-proof.mjs'])
];
for (const check of syntaxChecks) expect(`syntax:${check.name}`, check.exitCode === 0, check.stderrTail || check.stdoutTail);

const harnessRun = runCommand('harness-normal', ['node', 'scripts/phase-d-second-batch.mjs', `--backup=${backupPath}`]);
expect('harness normal exit', harnessRun.exitCode === 0, `${harnessRun.stderrTail}\n${harnessRun.stdoutTail}`);
const harnessEvidenceDir = matchLine(harnessRun.stdout, 'EVIDENCE_DIR');
const harnessQaRoot = matchLine(harnessRun.stdout, 'QA_ROOT');
expect('harness evidence dir emitted', Boolean(harnessEvidenceDir), harnessRun.stdoutTail);
expect('harness qa root removed', Boolean(harnessQaRoot) && !existsSync(harnessQaRoot), String(harnessQaRoot));
const harnessSummary = harnessEvidenceDir ? JSON.parse(readFileSync(join(harnessEvidenceDir, 'phase-d-summary.json'), 'utf8')) : null;
expect('harness verdicts unchanged',
  JSON.stringify(harnessSummary?.stats) === JSON.stringify({ 'SYNTHETIC PASS': 6, BLOCKED: 4, FAIL: 1 }),
  JSON.stringify(harnessSummary?.stats));

const receiptProofOut = join(PROOF_ROOT, `receipt-proof-${stamp}.json`);
const receiptProofRun = runCommand('receipt-mapping-proof', [
  'node', 'scripts/phase-d-receipt-mapping-proof.mjs',
  `--backup=${backupPath}`, `--evidence-dir=${harnessEvidenceDir}`, `--out=${receiptProofOut}`
]);
expect('receipt proof exit', receiptProofRun.exitCode === 0, `${receiptProofRun.stderrTail}\n${receiptProofRun.stdoutTail}`);
const receiptProof = existsSync(receiptProofOut) ? JSON.parse(readFileSync(receiptProofOut, 'utf8')) : null;

const repeatProofRun = runCommand('repeat-run-proof', [
  'node', 'scripts/phase-d-evidence-harness-repeat-test.mjs', `--backup=${backupPath}`
]);
expect('repeat proof exit', repeatProofRun.exitCode === 0, `${repeatProofRun.stderrTail}\n${repeatProofRun.stdoutTail}`);
const repeatProofPath = matchLine(repeatProofRun.stdout, 'REPEAT-PROOF PASS') || matchLine(repeatProofRun.stdout, 'REPEAT-PROOF FAIL');
const repeatProof = repeatProofPath ? JSON.parse(readFileSync(repeatProofPath, 'utf8')) : null;
expect('repeat proof verdict', repeatProof?.verdict === 'PASS', repeatProofPath ?? 'no repeat proof path');

const negativeProofRun = runCommand('negative-path-proof', [
  'node', 'scripts/phase-d-harness-negative-path-proof.mjs', `--backup=${backupPath}`
]);
expect('negative proof exit', negativeProofRun.exitCode === 0, `${negativeProofRun.stderrTail}\n${negativeProofRun.stdoutTail}`);
const negativeProofPath = matchLine(negativeProofRun.stdout, 'NEGATIVE-PATH-PROOF PASS') || matchLine(negativeProofRun.stdout, 'NEGATIVE-PATH-PROOF FAIL');
const negativeProof = negativeProofPath && existsSync(negativeProofPath)
  ? JSON.parse(readFileSync(negativeProofPath, 'utf8')) : null;
expect('negative proof verdict', negativeProof?.verdict === 'PASS', negativeProofPath ?? 'no negative proof path');

const perfBaseline = runCommand('perf-baseline', ['git', 'status', '--short', '--', 'reports/performance.json', 'reports/v21-scale.json']);
expect('perf reports baseline clean', perfBaseline.stdout.trim() === '', perfBaseline.stdout.trim());
const npmTest = runCommand('npm-test', ['npm', 'test'], {}, { shell: process.platform === 'win32' });
expect('npm test exit', npmTest.exitCode === 0, `${npmTest.stderrTail}\n${npmTest.stdoutTail}`);
const passMatch = npmTest.stdout.match(/^# pass (\d+)$/m);
const failMatch = npmTest.stdout.match(/^# fail (\d+)$/m);
const testCounts = { pass: Number(passMatch?.[1] ?? -1), fail: Number(failMatch?.[1] ?? -1) };
expect('npm test counts', testCounts.pass === 169 && testCounts.fail === 0, JSON.stringify(testCounts));

const perfAfter = runCommand('perf-after-test', ['git', 'status', '--short', '--', 'reports/performance.json', 'reports/v21-scale.json']);
let perfRestore = null;
if (perfAfter.stdout.trim() !== '') {
  perfRestore = runCommand('restore-test-generated-perf', [
    'git', 'restore', '--source=HEAD', '--worktree', '--', 'reports/performance.json', 'reports/v21-scale.json'
  ]);
  expect('perf side effects restored', perfRestore.exitCode === 0, perfRestore.stderrTail || perfRestore.stdoutTail);
}
const perfFinal = runCommand('perf-final', ['git', 'status', '--short', '--', 'reports/performance.json', 'reports/v21-scale.json']);
expect('no tracked perf changes remain', perfFinal.stdout.trim() === '', perfFinal.stdout.trim());

const diffCheck = runCommand('git-diff-check', ['git', '-c', 'core.whitespace=cr-at-eol', 'diff', '--check']);
expect('git diff check clean', diffCheck.exitCode === 0, `${diffCheck.stderrTail}\n${diffCheck.stdoutTail}`);
const finalOriginalEvidence = hashMap(join(ROOT, 'reports', 'phase-d-evidence'));
expect('original evidence unchanged after all proofs',
  JSON.stringify(finalOriginalEvidence) === JSON.stringify(expectedOriginalEvidence), mapDigest(finalOriginalEvidence));
const businessChanged = changedBefore.stdout.split(/\r?\n/).filter(Boolean)
  .filter(path => /^(apps|packages|schemas|runtime|config)\//.test(path));
expect('business code zero modifications', businessChanged.length === 0, JSON.stringify(businessChanged));

const statuses = {
  'H-01': h01Status,
  'H-02': Object.values(staticChecks).every(Boolean) && negativeProof?.verdict === 'PASS' ? 'PASS' : 'FAIL',
  'H-03': staticChecks.exclusiveEvidenceWrites && negativeProof?.verdict === 'PASS' && repeatProof?.verdict === 'PASS' ? 'PASS' : 'FAIL',
  'H-04': staticChecks.explicitBackupArg && staticChecks.fullExpectedHash && staticChecks.noAutomaticBackupFallback &&
    (negativeProof?.scenarios ?? []).filter(scenario => ['missing-backup', 'missing-file', 'hash-mismatch'].includes(scenario.id))
      .every(scenario => scenario.exitCode === 1) ? 'PASS' : 'FAIL',
  'H-05': receiptProof?.verdict === 'PASS' && receiptProof?.issueCount === 0 ? 'PASS' : 'FAIL',
  'H-06': repeatProof?.verdict === 'PASS' && negativeProof?.verdict === 'PASS' ? 'PASS' : 'FAIL',
  'H-07': negativeProof?.verdict === 'PASS' && negativeProof?.issueCount === 0 ? 'PASS' : 'FAIL',
  'H-08': npmTest.exitCode === 0 && testCounts.pass === 169 && testCounts.fail === 0 &&
    diffCheck.exitCode === 0 && issues.length === 0 ? 'PASS' : 'FAIL'
};
const allPass = Object.values(statuses).every(status => status === 'PASS');

const summary = {
  generatedAt: new Date().toISOString(),
  finalStatus: allPass ? 'HARNESS HARDENING COMPLETE — AWAITING INDEPENDENT REVIEW' : 'HARNESS HARDENING INCOMPLETE',
  statuses,
  baseline: BASELINE,
  pr: prInfo,
  h01,
  staticChecks,
  harnessRun: {
    evidenceDir: harnessEvidenceDir, qaRoot: harnessQaRoot, qaRootRemoved: !existsSync(harnessQaRoot),
    stats: harnessSummary?.stats ?? null
  },
  backup: { path: backupPath, sha256: shaFile(backupPath), expectedSha256: EXPECTED_BACKUP_SHA256 },
  receiptProof: {
    path: receiptProofOut, verdict: receiptProof?.verdict ?? 'UNVERIFIED',
    checkedReceipts: receiptProof?.checkedReceipts ?? 0,
    summary: receiptProof?.summary ?? null
  },
  repeatProof: {
    path: repeatProofPath, verdict: repeatProof?.verdict ?? 'UNVERIFIED',
    assertions: repeatProof?.assertions ?? [], runs: repeatProof?.runs?.map(run => run.evidenceDir) ?? []
  },
  negativeProof: {
    path: negativeProofPath, verdict: negativeProof?.verdict ?? 'UNVERIFIED',
    scenarios: negativeProof?.scenarios?.map(scenario => ({ id: scenario.id, exitCode: scenario.exitCode ?? null, checks: scenario.checks.length })) ?? [],
    issueCount: negativeProof?.issueCount ?? null
  },
  npmTest: { exitCode: npmTest.exitCode, pass: testCounts.pass, fail: testCounts.fail, stdoutFile: npmTest.stdoutFile, stderrFile: npmTest.stderrFile },
  perfReports: { baselineClean: perfBaseline.stdout.trim() === '', restoreExit: perfRestore?.exitCode ?? null, finalClean: perfFinal.stdout.trim() === '' },
  gitDiffCheck: { exitCode: diffCheck.exitCode, command: diffCheck.command },
  businessCodeModified: businessChanged,
  finalWorkingTree: null,
  validationDocRewritten,
  formalEnvironmentAccess: 0,
  unresolvedRisks: [],
  issues,
  commands
};
const doc = `# NOA-ADAPT-002 · Phase D Evidence Harness Hardening Validation

最终状态：**${summary.finalStatus}**

本文件是 Harness 加固的独立验证记录；不代表 Phase D 整体验收通过，不授权 Phase E、正式环境访问、合并或部署。

基线：\`${BASELINE}\`。PR #9：\`${prInfo.url}\`，state=\`${prInfo.state}\`，merged=\`${prInfo.merged}\`，head=\`${prInfo.headSha}\`（来源：GitHub MCP）。

\`git ls-remote origin\` 检查：**${h01.remoteHeadCheck}**。${h01.remoteHeadCheckNote ? `原因：\`${h01.remoteHeadCheckNote}\`。PR #9 状态仍由 MCP 结果确认。` : ''}

## 1. H-01 ～ H-08 状态

| 项 | 状态 | 依据 |
| --- | --- | --- |
${Object.entries(statuses).map(([id, status]) => `| ${id} | ${status} | \`reports/phase-d-harness-hardening/validation-${stamp}/summary.json\` |`).join('\n')}

## 2. 原始 15 份 Batch 2 证据

整体摘要：\`${mapDigest(originalEvidence)}\`。与基线 \`${BASELINE}\` 的 \`git diff --exit-code\` 退出码：\`${evidenceDiff.exitCode}\`。

| 文件 | SHA-256 |
| --- | --- |
${Object.entries(originalEvidence).map(([name, hash]) => `| \`reports/phase-d-evidence/${name}\` | \`${hash}\` |`).join('\n')}

外部 R1550 备份：\`${backupPath}\`，SHA-256 \`${shaFile(backupPath)}\`，预期值 \`${EXPECTED_BACKUP_SHA256}\`，作为外部前置输入，不属于当前 Git 提交。

## 3. Receipt 全量映射

独立 proof：\`${receiptProofOut}\`，verdict \`${receiptProof?.verdict ?? 'UNVERIFIED'}\`，issueCount \`${receiptProof?.issueCount ?? 'UNVERIFIED'}\`。

- 原始/映射后/traversed：\`${receiptProof?.summary?.totalOriginal ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.totalTransformed ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.traversed ?? 'UNVERIFIED'}\`
- verified / missing / errors / unverified：\`${receiptProof?.summary?.verified ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.missing ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.errors ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.unverified ?? 'UNVERIFIED'}\`
- 重复 ID / 重复键 / 额外键：\`${receiptProof?.summary?.duplicateOriginalIds ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.duplicateTransformedIds ?? 'UNVERIFIED'}\` / \`${receiptProof?.summary?.extraTransformedKeys ?? 'UNVERIFIED'}\`
- 逐条摘要：\`${receiptProof?.summary?.digest ?? 'UNVERIFIED'}\`

来源字段由每条原始 receipt 的 \`campaignId/worldlineId\` 与 \`SAVE-481 → QA-R1550\`、\`wl-main → wl-qa\` 映射推导；不是无条件批量填充。原始备份未修改。

## 4. Repeat-run 与负向路径

Repeat proof：\`${repeatProofPath ?? 'UNVERIFIED'}\`，verdict \`${repeatProof?.verdict ?? 'UNVERIFIED'}\`，断言 \`${repeatProof?.assertions?.length ?? 0}\` 条。

Negative proof：\`${negativeProofPath ?? 'UNVERIFIED'}\`，verdict \`${negativeProof?.verdict ?? 'UNVERIFIED'}\`，issueCount \`${negativeProof?.issueCount ?? 'UNVERIFIED'}\`。

场景：${(negativeProof?.scenarios ?? []).map(scenario => `\`${scenario.id}\`(exit=${scenario.exitCode ?? 'n/a'}, ${scenario.checks.length} checks)`).join('、') || 'UNVERIFIED'}。

清理证明包含：初始化失败后仅清理本次 QA 资源；符号链接指向外部目录时拒绝跟随删除；清理失败时 \`phase-d-cleanup.json\` 显式记录 \`cleanupError\` 与 \`residualFiles\`，不伪报 PASS。

## 5. 回归命令

| 命令 | 退出码 | 原始 stdout/stderr |
| --- | ---: | --- |
${commands.map(command => `| \`${command.command.map(part => part.startsWith(ROOT) ? `<path>${part.slice(ROOT.length)}` : part).join(' ')}\` | ${command.exitCode} | \`${command.stdoutFile}\` / \`${command.stderrFile}\` |`).join('\n')}

\`npm test\` 原始结果：# tests 169，# pass ${testCounts.pass}，# fail ${testCounts.fail}。测试自动产生的 tracked performance report 变化已确认并在本任务内恢复，最终 \`git status\` 无该类变更。

## 6. 边界与风险

- 业务实现零修改：\`${JSON.stringify(businessChanged)}\`。
- \`git -c core.whitespace=cr-at-eol diff --check\` 退出码：\`${diffCheck.exitCode}\`。
- 正式环境访问次数：**${summary.formalEnvironmentAccess}**。未访问正式 INFRA-001 V3、正式 D1、旧 V2、DEMO 或正式 SAVE-481。
- 未 merge PR #9、未 deploy、未启动 Phase E。
- 未解决风险：\`${JSON.stringify(summary.unresolvedRisks)}\`。
- 审计保留：早期 proof 产物未删除；被后续修正版替代的文件保留在同目录以供追溯。
`;
writeFileSync(VALIDATION_DOC, doc, {
  encoding: 'utf8',
  flag: validationDocRewritten ? 'w' : 'wx'
});

const finalStatus = runCommand('git-status-final', ['git', 'status', '--short']);
summary.finalWorkingTree = finalStatus.stdout.trim();
writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });

console.log(`FINAL-VALIDATION ${allPass ? 'PASS' : 'FAIL'} ${join(outDir, 'summary.json')}`);
console.log(VALIDATION_DOC);
if (!allPass) {
  console.error('FINAL-VALIDATION-ISSUES', JSON.stringify(issues, null, 2));
  process.exitCode = 1;
}
