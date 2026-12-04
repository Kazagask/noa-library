// Post-commit validation for Phase D receipt-source remediation.
// Writes all evidence under .git/ so the tracked worktree remains clean.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REMOTE = 'git@github.com:Kazagask/noa-library.git';
const BRANCH = 'feature/noa-infra-001';
const REPO = 'Kazagask/noa-library';
const PR_NUMBER = 9;
const PRIOR_COMMIT = '7f1f93125d6276c0ea593f7ddc7785558244fddf';
const ORIGINAL_BATCH_BASELINE = '673c107be4191b737c3c71d60847b1858b7e36d6';
const PR_BASE_BRANCH = 'feature/v2.2.4-storage-reliability';
const BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const EXPECTED_ORIGINAL_EVIDENCE = Object.freeze({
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

function parseArgs(argv) {
  let expectedHead = null;
  for (const arg of argv) {
    if (arg.startsWith('--expected-head=')) expectedHead = arg.slice('--expected-head='.length);
    else throw new Error(`unsupported argument: ${arg}`);
  }
  assert(/^[0-9a-f]{40}$/.test(expectedHead ?? ''), 'required: --expected-head=<40-hex sha>');
  return expectedHead;
}
function shaFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function mapDigest(map) {
  return createHash('sha256').update(JSON.stringify(map)).digest('hex');
}
function tail(text, lines = 40) {
  return String(text).trim().split(/\r?\n/).slice(-lines).join('\n');
}
function run(name, command, outDir) {
  const result = spawnSync(command[0], command.slice(1), {
    cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024
  });
  const stdoutFile = join(outDir, `${name}.stdout.txt`);
  const stderrFile = join(outDir, `${name}.stderr.txt`);
  writeFileSync(stdoutFile, result.stdout ?? '', 'utf8');
  writeFileSync(stderrFile, result.stderr ?? '', 'utf8');
  return {
    name, command, cwd: REPO_ROOT, exitCode: result.status,
    spawnError: result.error ? String(result.error.message ?? result.error) : null,
    stdout: result.stdout ?? '', stderr: result.stderr ?? '',
    stdoutFile, stderrFile
  };
}
function check(label, ok, detail) {
  return { label, status: ok ? 'PASS' : 'FAIL', detail: detail ?? null };
}
function apiGet(name, url, outDir) {
  const result = run(name, ['curl', '-sS', '-H', 'Accept: application/vnd.github+json', url], outDir);
  let data = null;
  let parseError = null;
  try { data = JSON.parse(result.stdout); } catch (error) { parseError = String(error?.message ?? error); }
  return { result, data, parseError };
}

const expectedHead = parseArgs(process.argv.slice(2));
const repoRootResult = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
assert.equal(repoRootResult.status, 0, 'not inside a git repository');
const REPO_ROOT = repoRootResult.stdout.trim();
const GIT_DIR = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: REPO_ROOT, encoding: 'utf8' }).stdout.trim();
const proofRoot = resolve(REPO_ROOT, GIT_DIR);
mkdirSync(proofRoot, { recursive: true });
const outDir = mkdtempSync(join(proofRoot, 'phase-d-post-commit-validation-'));
const rawDir = join(outDir, 'raw');
mkdirSync(rawDir, { recursive: true });

const checks = [];
const commands = [];

const headCmd = run('git-rev-parse-head', ['git', 'rev-parse', 'HEAD'], rawDir);
commands.push(headCmd);
const head = headCmd.stdout.trim();
checks.push(check('R-03 git rev-parse HEAD == final commit', head === expectedHead, `head=${head} expected=${expectedHead}`));

const remoteCmd = run('git-ls-remote', ['git', 'ls-remote', REMOTE, `refs/heads/${BRANCH}`], rawDir);
commands.push(remoteCmd);
const remoteHead = remoteCmd.stdout.trim().split(/\s+/)[0] ?? null;
checks.push(check('R-03 git ls-remote == final commit', remoteCmd.exitCode === 0 && remoteHead === expectedHead,
  `remote=${remoteHead} expected=${expectedHead}`));

const pr = apiGet('github-pr', `https://api.github.com/repos/${REPO}/pulls/${PR_NUMBER}`, rawDir);
commands.push(pr.result);
const prData = pr.data;
checks.push(check('R-03 PR #9 open/unmerged/head matches',
  pr.result.exitCode === 0 && !pr.parseError && prData?.state === 'open' && prData?.merged === false &&
  prData?.head?.ref === BRANCH && prData?.head?.sha === expectedHead && prData?.base?.ref === PR_BASE_BRANCH,
  pr.parseError ?? JSON.stringify({
    state: prData?.state, merged: prData?.merged, head: prData?.head?.sha, base: prData?.base?.ref
  })));

const statusCmd = run('git-status-porcelain', ['git', 'status', '--porcelain'], rawDir);
commands.push(statusCmd);
checks.push(check('R-03 worktree clean', statusCmd.exitCode === 0 && statusCmd.stdout.trim() === '',
  statusCmd.stdout.trim() || 'clean'));

const evidenceDir = join(REPO_ROOT, 'reports', 'phase-d-evidence');
const evidenceNames = Object.keys(EXPECTED_ORIGINAL_EVIDENCE).sort();
const evidenceHash = {};
for (const name of evidenceNames) evidenceHash[name] = shaFile(join(evidenceDir, name));
const allDirEntries = readdirSync(evidenceDir).sort();
checks.push(check('R-03 original 15 evidence exact',
  JSON.stringify(evidenceHash) === JSON.stringify(EXPECTED_ORIGINAL_EVIDENCE) &&
  JSON.stringify(allDirEntries) === JSON.stringify(evidenceNames),
  `count=${evidenceNames.length} digest=${mapDigest(evidenceHash)}`));

const evidenceDiff = run('git-diff-original-evidence', ['git', 'diff', '--exit-code',
  ORIGINAL_BATCH_BASELINE, expectedHead, '--', 'reports/phase-d-evidence'], rawDir);
commands.push(evidenceDiff);
checks.push(check('R-03 original evidence unchanged in git history', evidenceDiff.exitCode === 0,
  `exit=${evidenceDiff.exitCode}`));

const diffSincePrior = run('git-diff-name-only-prior', ['git', 'diff', '--name-only', PRIOR_COMMIT, expectedHead], rawDir);
commands.push(diffSincePrior);
const changedSincePrior = diffSincePrior.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const businessChanged = changedSincePrior.filter(path => /^(apps|packages|schemas|runtime|config)\//.test(path));
const gtChanged = changedSincePrior.includes('docs/noa-adapt-002-golden-ground-truth.md');
const originalEvidenceChanged = changedSincePrior.some(path => path.startsWith('reports/phase-d-evidence/'));
checks.push(check('R-03 no business implementation changes', businessChanged.length === 0, JSON.stringify(businessChanged)));
checks.push(check('R-03 Golden Ground Truth unchanged', !gtChanged, String(gtChanged)));
checks.push(check('R-03 original evidence untouched in remediation commit', !originalEvidenceChanged, String(originalEvidenceChanged)));

const backupHash = shaFile(join(REPO_ROOT, 'backups', 'R1550', 'noa-library-backup.json'));
checks.push(check('R-03 external R1550 backup hash unchanged', backupHash === BACKUP_SHA256, backupHash));

const checkRuns = apiGet('github-check-runs',
  `https://api.github.com/repos/${REPO}/commits/${expectedHead}/check-runs`, rawDir);
commands.push(checkRuns.result);
const combined = apiGet('github-combined-status',
  `https://api.github.com/repos/${REPO}/commits/${expectedHead}/status`, rawDir);
commands.push(combined.result);
const checkRunCount = Number(checkRuns.data?.total_count ?? -1);
const statusCount = Array.isArray(combined.data?.statuses) ? combined.data.statuses.length : -1;
const ciConfigured = checkRunCount > 0 || statusCount > 0;
const conclusions = (checkRuns.data?.check_runs ?? [])
  .map(item => item.conclusion ?? null)
  .filter(value => value !== null);
const ciStatus = ciConfigured
  ? { status: conclusions.length === 0 ? 'UNVERIFIED' : 'PASS',
      configured: true,
      label: conclusions.length === 0 ? 'CONFIGURED BUT NO CONCLUSION / UNVERIFIED' : 'CONFIGURED',
      checkRunCount, statusCount, combinedState: combined.data?.state ?? null,
      conclusions }
  : { status: 'UNVERIFIED', configured: false, label: 'NOT CONFIGURED / UNVERIFIED',
      checkRunCount, statusCount, combinedState: combined.data?.state ?? null,
      reason: 'GitHub API reports zero check runs and zero commit statuses; no CI result can be claimed as PASS.' };
if (ciConfigured) {
  const failing = (checkRuns.data?.check_runs ?? []).filter(item => item.conclusion && item.conclusion !== 'success');
  if (failing.length > 0) {
    ciStatus.status = 'FAIL';
    ciStatus.label = 'FAIL';
  }
  ciStatus.failing = failing.map(item => ({ name: item.name, conclusion: item.conclusion }));
}

const filesCmd = run('git-show-commit-files', ['git', 'show', '--pretty=format:', '--name-only', expectedHead], rawDir);
commands.push(filesCmd);
const commitFiles = filesCmd.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
writeFileSync(join(outDir, 'commit-files.txt'), commitFiles.join('\n') + '\n', 'utf8');

const lsTreeCmd = run('git-ls-tree-l', ['git', 'ls-tree', '-r', '-l', expectedHead], rawDir);
commands.push(lsTreeCmd);
const sizes = new Map();
for (const line of lsTreeCmd.stdout.split(/\r?\n/).filter(Boolean)) {
  const [meta, path] = line.split('\t');
  const parts = meta.trim().split(/\s+/);
  if (parts.length >= 4) sizes.set(path, Number(parts[3]));
}
const emptyFiles = commitFiles.filter(path => sizes.get(path) === 0);
const categories = {
  scripts: commitFiles.filter(path => path.startsWith('scripts/')),
  docs: commitFiles.filter(path => path.startsWith('docs/')),
  evidence: commitFiles.filter(path => path.startsWith('reports/phase-d-evidence-runs/')),
  proof: commitFiles.filter(path => path.startsWith('reports/phase-d-harness-hardening/'))
};
categories.other = commitFiles.filter(path =>
  !Object.entries(categories).some(([name, list]) => name !== 'other' && list.includes(path)));
const categoryCounts = Object.fromEntries(Object.entries(categories).map(([name, list]) => [name, list.length]));
checks.push(check('R-04 all commit files belong to task categories',
  categories.other.length === 0, JSON.stringify(categories.other)));
checks.push(check('R-04 commit file count', commitFiles.length > 0, `count=${commitFiles.length}`));

const proofTreeCmd = run('git-ls-tree-proof', ['git', 'ls-tree', '-r', expectedHead,
  'reports/phase-d-harness-hardening'], rawDir);
commands.push(proofTreeCmd);
const proofGroups = new Map();
for (const line of proofTreeCmd.stdout.split(/\r?\n/).filter(Boolean)) {
  const [meta, path] = line.split('\t');
  const hash = meta.trim().split(/\s+/)[2];
  if (!proofGroups.has(hash)) proofGroups.set(hash, []);
  proofGroups.get(hash).push(path);
}
const duplicateGroups = [...proofGroups.entries()].filter(([, paths]) => paths.length > 1)
  .map(([blob, paths]) => ({ blob, count: paths.length, examples: paths.slice(0, 5) }))
  .sort((a, b) => b.count - a.count);
const duplicateExtraFiles = duplicateGroups.reduce((sum, group) => sum + group.count - 1, 0);
const emptyProofStdout = emptyFiles.filter(path => path.startsWith('reports/phase-d-harness-hardening/'));

const inventory = {
  commit: expectedHead,
  totalFiles: commitFiles.length,
  counts: categoryCounts,
  countsSum: Object.values(categoryCounts).reduce((a, b) => a + b, 0),
  emptyFileCount: emptyFiles.length,
  emptyFiles: emptyFiles,
  emptyFilePurposes: {
    proofEmptyStdout: emptyProofStdout.length,
    reason: 'Negative-path proof scenarios write diagnostics to stderr and keep the raw stdout artifact as an empty byte-for-byte audit record.'
  },
  duplicateProofArtifacts: {
    proofFileCount: categories.proof.length,
    uniqueProofBlobs: proofGroups.size,
    duplicateGroups: duplicateGroups.length,
    duplicateExtraFiles,
    duplicateGroupsDetail: duplicateGroups,
    retentionReason: 'Historical failed/iterated proof runs and their raw command outputs were preserved as audit evidence; no cleanup was authorized.'
  },
  allFilesBelongToTask: categories.other.length === 0
};

const statuses = Object.fromEntries(checks.map(item => [item.label, item.status]));
const failed = checks.filter(item => item.status === 'FAIL');
const summary = {
  generatedAt: new Date().toISOString(),
  finalStatus: failed.length === 0
    ? 'REVIEW REMEDIATION COMPLETE — AWAITING INDEPENDENT REVIEW'
    : 'REVIEW REMEDIATION INCOMPLETE',
  expectedHead,
  head,
  remoteHead,
  pr: {
    number: PR_NUMBER, state: prData?.state ?? null, merged: prData?.merged ?? null,
    headSha: prData?.head?.sha ?? null, headRef: prData?.head?.ref ?? null,
    baseRef: prData?.base?.ref ?? null, url: prData?.html_url ?? null
  },
  worktreeClean: statusCmd.stdout.trim() === '',
  originalEvidence: {
    count: evidenceNames.length, digest: mapDigest(evidenceHash),
    sha256: evidenceHash, unchanged: checks.find(item => item.label.includes('original 15 evidence'))?.status === 'PASS'
  },
  businessImplementationModified: businessChanged.length > 0,
  goldenGroundTruthModified: gtChanged,
  backupSha256: backupHash,
  ci: ciStatus,
  r04Inventory: inventory,
  checks,
  statuses,
  failedCount: failed.length,
  commands: commands.map(({ name, command, cwd, exitCode, spawnError, stdoutFile, stderrFile }) =>
    ({ name, command, cwd, exitCode, spawnError, stdoutFile, stderrFile })),
  evidenceDir: outDir
};
writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
if (pr.data) writeFileSync(join(outDir, 'github-pr.json'), JSON.stringify(pr.data, null, 2) + '\n', 'utf8');
if (checkRuns.data) writeFileSync(join(outDir, 'github-check-runs.json'), JSON.stringify(checkRuns.data, null, 2) + '\n', 'utf8');
if (combined.data) writeFileSync(join(outDir, 'github-combined-status.json'), JSON.stringify(combined.data, null, 2) + '\n', 'utf8');
writeFileSync(join(outDir, 'report.md'), `# Phase D Post-Commit Validation\n\n- expected HEAD: \`${expectedHead}\`\n- actual HEAD: \`${head}\`\n- remote HEAD: \`${remoteHead}\`\n- PR #9: ${prData?.state ?? 'UNKNOWN'}, merged=${prData?.merged ?? 'UNKNOWN'}, head=${prData?.head?.sha ?? 'UNKNOWN'}\n- worktree: ${statusCmd.stdout.trim() === '' ? 'clean' : 'DIRTY'}\n- original evidence: ${evidenceNames.length} files, digest \`${mapDigest(evidenceHash)}\`\n- business implementation modified: ${businessChanged.length > 0}\n- CI: ${ciStatus.label ?? ciStatus.status}\n- failed checks: ${failed.length}\n\n## Checks\n\n${checks.map(item => `- ${item.status} — ${item.label}${item.detail ? ` — \`${item.detail}\`` : ''}`).join('\n')}\n\n## R-04 Inventory\n\n- total files: ${inventory.totalFiles}\n- scripts: ${categoryCounts.scripts}, docs: ${categoryCounts.docs}, evidence: ${categoryCounts.evidence}, proof: ${categoryCounts.proof}, other: ${categoryCounts.other}\n- empty files: ${inventory.emptyFileCount} (${emptyProofStdout.length} raw empty stdout artifacts)\n- duplicate proof blobs: ${duplicateGroups.length} groups, ${duplicateExtraFiles} extra files; retained for audit trail\n- full list: \`commit-files.txt\`\n`, 'utf8');

console.log(`POST-COMMIT-VALIDATION ${failed.length === 0 ? 'PASS' : 'FAIL'} ${outDir}`);
console.log(`CI ${ciStatus.label ?? ciStatus.status}`);
if (failed.length > 0) process.exitCode = 1;
