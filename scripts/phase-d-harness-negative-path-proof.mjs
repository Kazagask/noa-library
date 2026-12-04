// Negative-path proof for the hardened Phase D evidence harness.
// All scenarios use disposable temp paths and the external R1550 backup; no formal
// environment is contacted. Existing evidence/proof files are never overwritten.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
  rmSync, statSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { __phaseDHarnessTest } from './phase-d-second-batch.mjs';

const ROOT = process.cwd();
const HARNESS = join(ROOT, 'scripts', 'phase-d-second-batch.mjs');
const PROOF_ROOT = join(ROOT, 'reports', 'phase-d-harness-hardening');
const { assertOwnedQaRoot, EXPECTED_BACKUP_SHA256, EVIDENCE_ROOT, QA_TEMP_PREFIX, FORBIDDEN_ENV } = __phaseDHarnessTest;

function shaFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function parseArgs(argv) {
  let backupArg = null;
  for (const arg of argv) {
    if (arg.startsWith('--backup=')) backupArg = arg.slice('--backup='.length);
    else throw new Error(`unsupported argument: ${arg}`);
  }
  assert(backupArg, 'pass --backup=<R1550 backup path>');
  const backupPath = resolve(ROOT, backupArg);
  assert(existsSync(backupPath) && statSync(backupPath).isFile(), `backup missing: ${backupPath}`);
  assert.equal(shaFile(backupPath), EXPECTED_BACKUP_SHA256, 'R1550 backup SHA-256 mismatch');
  return backupPath;
}
function snapshotPath(path) {
  if (!existsSync(path)) return { path, exists: false };
  const stat = lstatSync(path);
  return {
    path, exists: true,
    type: stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : 'file',
    size: stat.size, mtimeMs: stat.mtimeMs,
    sha256: stat.isFile() ? shaFile(path) : null,
    linkTarget: stat.isSymbolicLink() ? readlinkSync(path) : null
  };
}
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
function matchLine(stdout, label) {
  const match = stdout.match(new RegExp(`^${label}\\s+(.+)$`, 'm'));
  return match ? resolve(match[1].trim()) : null;
}
function safeRemoveQaRoot(root, allowedParent) {
  if (!root || !existsSync(root)) return { path: root, removed: true };
  const abs = resolve(root);
  assert(dirname(abs) === resolve(allowedParent), `refusing to remove proof QA root outside expected temp: ${abs}`);
  assert(basename(abs).startsWith(QA_TEMP_PREFIX), `refusing to remove unowned proof QA root: ${abs}`);
  const stat = lstatSync(abs);
  assert(stat.isDirectory() && !stat.isSymbolicLink(), `refusing to remove non-directory proof QA root: ${abs}`);
  for (const name of ['outside-symlink-probe']) {
    const link = join(abs, name);
    if (existsSync(link) && lstatSync(link).isSymbolicLink()) rmSync(link, { recursive: false, force: false });
  }
  rmSync(abs, { recursive: true, force: false });
  return { path: abs, removed: !existsSync(abs) };
}

async function main() {
  const backupPath = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = join(PROOF_ROOT, `negative-path-proof-${stamp}`);
  mkdirSync(PROOF_ROOT, { recursive: true });
  mkdirSync(outDir, { recursive: false });

  const testRoot = mkdtempSync(join(tmpdir(), 'noa-phase-d-negative-proof-'));
  const childTemp = join(testRoot, 'tmp');
  mkdirSync(childTemp);
  const fixedLikeRoot = join(childTemp, 'noa-phase-d-qa-isolated');
  mkdirSync(fixedLikeRoot);
  const fixedCanary = join(fixedLikeRoot, 'canary.json');
  writeFileSync(fixedCanary, JSON.stringify({ canary: 'fixed-path', stamp }) + '\n', { flag: 'wx' });
  const outsideSentinelDir = join(childTemp, 'outside-sentinel');
  mkdirSync(outsideSentinelDir);
  const outsideCanary = join(outsideSentinelDir, 'canary.json');
  writeFileSync(outsideCanary, JSON.stringify({ canary: 'outside-symlink-target', stamp }) + '\n', { flag: 'wx' });
  const unrelatedDir = join(childTemp, 'unrelated-dir');
  mkdirSync(unrelatedDir);
  const unrelatedCanary = join(unrelatedDir, 'canary.json');
  writeFileSync(unrelatedCanary, JSON.stringify({ canary: 'unrelated', stamp }) + '\n', { flag: 'wx' });
  const badBackup = join(childTemp, 'bad-backup.json');
  writeFileSync(badBackup, 'not the R1550 backup\n', { flag: 'wx' });
  const outOfBoundsRoot = join(unrelatedDir, `${QA_TEMP_PREFIX}out-of-bounds`);
  mkdirSync(outOfBoundsRoot);
  const sentinelPaths = [fixedLikeRoot, fixedCanary, outsideSentinelDir, outsideCanary, unrelatedDir, unrelatedCanary];
  const sentinelsBefore = sentinelPaths.map(snapshotPath);
  const scenarios = [];
  const residualRoots = [];
  const issues = [];

  function check(scenario, name, condition, detail = null) {
    scenario.checks.push({ name, status: condition ? 'PASS' : 'FAIL', detail });
    if (!condition) issues.push(`${scenario.id}:${name}${detail ? ` (${detail})` : ''}`);
  }
  function runScenario(id, args, env = {}) {
    const scenarioDir = join(outDir, id);
    mkdirSync(scenarioDir, { recursive: false });
    const command = [process.execPath, HARNESS, ...args];
    const childEnv = { ...process.env, TMPDIR: childTemp, TEMP: childTemp, TMP: childTemp, ...env };
    const started = Date.now();
    const result = spawnSync(command[0], command.slice(1), {
      cwd: ROOT, env: childEnv, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
    });
    const stdout = result.stdout ?? '';
    const stderr = result.stderr ?? '';
    writeFileSync(join(scenarioDir, 'stdout.txt'), stdout, { flag: 'wx' });
    writeFileSync(join(scenarioDir, 'stderr.txt'), stderr, { flag: 'wx' });
    const evidenceDir = matchLine(stdout, 'EVIDENCE_DIR');
    const qaRoot = matchLine(stdout, 'QA_ROOT');
    if (qaRoot && existsSync(qaRoot)) residualRoots.push(qaRoot);
    const scenario = {
      id, command, exitCode: result.status, durationMs: Date.now() - started,
      stdoutFile: join(scenarioDir, 'stdout.txt'), stderrFile: join(scenarioDir, 'stderr.txt'),
      evidenceDir: evidenceDir && evidenceDir.startsWith(ROOT) ? evidenceDir : null,
      qaRoot: qaRoot && qaRoot.startsWith(childTemp) ? qaRoot : null,
      checks: []
    };
    scenarios.push(scenario);
    return { scenario, stdout, stderr };
  }
  function assertCleanupJson(scenario, expectations) {
    const path = join(scenario.evidenceDir, 'phase-d-cleanup.json');
    check(scenario, 'cleanup evidence readable', existsSync(path));
    if (!existsSync(path)) return null;
    const cleanup = readJson(path);
    for (const [name, condition] of Object.entries(expectations)) {
      check(scenario, name, condition(cleanup), JSON.stringify(cleanup).slice(0, 600));
    }
    return cleanup;
  }

  {
    const { scenario, stdout, stderr } = runScenario('missing-backup', []);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'explicit backup error', `${stdout}\n${stderr}`.includes('R1550 backup is an external prerequisite'), `${stdout}\n${stderr}`.slice(-300));
    check(scenario, 'no evidence dir created', scenario.evidenceDir === null);
  }
  {
    const missing = join(childTemp, 'no-such-backup.json');
    const { scenario, stdout, stderr } = runScenario('missing-file', [`--backup=${missing}`]);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'missing file error', `${stdout}\n${stderr}`.includes('R1550 backup missing or not a file'), `${stdout}\n${stderr}`.slice(-300));
    check(scenario, 'no evidence dir created', scenario.evidenceDir === null);
  }
  {
    const { scenario, stdout, stderr } = runScenario('hash-mismatch', [`--backup=${badBackup}`]);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'hash mismatch error', `${stdout}\n${stderr}`.includes('R1550 backup SHA-256 mismatch'), `${stdout}\n${stderr}`.slice(-300));
    check(scenario, 'no evidence dir created', scenario.evidenceDir === null);
  }
  {
    const { scenario, stdout, stderr } = runScenario('forbidden-env', [`--backup=${backupPath}`], { NOA_DB_PATH: join(childTemp, 'forbidden-db') });
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'forbidden env rejected', `${stdout}\n${stderr}`.includes('forbidden env var must be unset'), `${stdout}\n${stderr}`.slice(-300));
    check(scenario, 'qa root was created', Boolean(scenario.qaRoot));
    check(scenario, 'qa root removed', scenario.qaRoot && !existsSync(scenario.qaRoot));
    assertCleanupJson(scenario, {
      'cleanup marked aborted': cleanup => cleanup.aborted === true,
      'cleanup has no cleanup error': cleanup => cleanup.cleanupError === null,
      'qa root removal recorded': cleanup => cleanup.cleanup.some(entry => entry.path === scenario.qaRoot && entry.removed === true)
    });
  }
  {
    const existingDir = join(EVIDENCE_ROOT, `negative-proof-existing-${stamp}`);
    mkdirSync(existingDir, { recursive: false });
    const canary = join(existingDir, 'canary.json');
    writeFileSync(canary, JSON.stringify({ canary: 'existing-evidence-dir', stamp }) + '\n', { flag: 'wx' });
    const before = snapshotPath(canary);
    const { scenario, stdout, stderr } = runScenario('existing-evidence-dir', [`--backup=${backupPath}`, `--evidence-dir=${existingDir}`]);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'overwrite refused', `${stdout}\n${stderr}`.includes('refusing to overwrite existing evidence dir'), `${stdout}\n${stderr}`.slice(-300));
    check(scenario, 'existing canary unchanged', JSON.stringify(snapshotPath(canary)) === JSON.stringify(before));
  }
  {
    const scenario = { id: 'temp-out-of-bounds', command: ['assertOwnedQaRoot(out-of-bounds)'], checks: [] };
    scenarios.push(scenario);
    let error = null;
    try { assertOwnedQaRoot(outOfBoundsRoot); } catch (caught) { error = caught; }
    check(scenario, 'outside-temp root rejected', Boolean(error && String(error.message).includes('outside OS temp')), String(error?.message ?? error));
    check(scenario, 'outside-temp root untouched', existsSync(outOfBoundsRoot));
  }
  {
    const scenario = { id: 'symlink-cleanup-refusal', command: [process.execPath, HARNESS, `--symlink-cleanup-probe=${outsideSentinelDir}`], checks: [] };
    scenarios.push(scenario);
    const scenarioDir = join(outDir, scenario.id);
    mkdirSync(scenarioDir, { recursive: false });
    const command = [process.execPath, HARNESS, `--backup=${backupPath}`, `--symlink-cleanup-probe=${outsideSentinelDir}`];
    scenario.command = command;
    const childEnv = { ...process.env, TMPDIR: childTemp, TEMP: childTemp, TMP: childTemp };
    const result = spawnSync(command[0], command.slice(1), {
      cwd: ROOT, env: childEnv, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024
    });
    const stdout = result.stdout ?? '';
    const stderr = result.stderr ?? '';
    writeFileSync(join(scenarioDir, 'stdout.txt'), stdout, { flag: 'wx' });
    writeFileSync(join(scenarioDir, 'stderr.txt'), stderr, { flag: 'wx' });
    scenario.stdoutFile = join(scenarioDir, 'stdout.txt');
    scenario.stderrFile = join(scenarioDir, 'stderr.txt');
    scenario.exitCode = result.status;
    const evidenceDir = matchLine(stdout, 'EVIDENCE_DIR');
    const qaRoot = matchLine(stdout, 'QA_ROOT');
    scenario.evidenceDir = evidenceDir && evidenceDir.startsWith(ROOT) ? evidenceDir : null;
    scenario.qaRoot = qaRoot && qaRoot.startsWith(childTemp) ? qaRoot : null;
    if (scenario.qaRoot && existsSync(scenario.qaRoot)) residualRoots.push(scenario.qaRoot);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'symlink probe installed', stdout.includes('SYMLINK_PROBE'));
    check(scenario, 'symlink refusal reported', stdout.includes('symbolic links') || stderr.includes('symbolic links'), (stdout + stderr).slice(-600));
    check(scenario, 'qa root retained for inspection', Boolean(scenario.qaRoot && existsSync(scenario.qaRoot)));
    const cleanup = assertCleanupJson(scenario, {
      'cleanup records failure': value => value.cleanupError && value.cleanupError.includes('symbolic links'),
      'residual files exposed': value => value.cleanup.some(entry => Array.isArray(entry.residualFiles) && entry.residualFiles.some(file => file.type === 'symlink')),
      'root not falsely reported removed': value => value.cleanup.some(entry => entry.path === scenario.qaRoot && entry.removed === false)
    });
    check(scenario, 'outside sentinel unchanged', JSON.stringify(snapshotPath(outsideCanary)) === JSON.stringify(sentinelsBefore[3]));
    scenario.residualFiles = cleanup?.cleanup?.find(entry => Array.isArray(entry.residualFiles))?.residualFiles ?? null;
    scenario.outsideSentinelSnapshot = snapshotPath(outsideSentinelDir);
  }
  {
    const { scenario, stdout, stderr } = runScenario('initialization-failure', [`--backup=${backupPath}`, '--init-failure-probe']);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'init failure reported', `${stdout}\n${stderr}`.includes('injected initialization failure probe'), `${stdout}\n${stderr}`.slice(-400));
    check(scenario, 'qa root removed', scenario.qaRoot && !existsSync(scenario.qaRoot));
    assertCleanupJson(scenario, {
      'cleanup marked aborted': value => value.aborted === true,
      'registered DB logged': value => value.cleanup.some(entry => entry.path && entry.path.endsWith('qa.sqlite')),
      'qa root removal recorded': value => value.cleanup.some(entry => entry.path === scenario.qaRoot && entry.removed === true)
    });
  }
  {
    const { scenario, stdout, stderr } = runScenario('cleanup-failure', [`--backup=${backupPath}`, '--cleanup-failure-probe']);
    check(scenario, 'safe failure exit', scenario.exitCode === 1, `exit=${scenario.exitCode}`);
    check(scenario, 'cleanup failure reported', `${stdout}\n${stderr}`.includes('injected cleanup failure probe'), `${stdout}\n${stderr}`.slice(-400));
    check(scenario, 'qa root retained for inspection', Boolean(scenario.qaRoot && existsSync(scenario.qaRoot)));
    const evidenceReadable = scenario.evidenceDir && existsSync(join(scenario.evidenceDir, 'run-manifest.json')) &&
      existsSync(join(scenario.evidenceDir, 'phase-d-cleanup.json'));
    check(scenario, 'completed evidence remains readable', Boolean(evidenceReadable));
    const cleanup = assertCleanupJson(scenario, {
      'cleanup error exposed': value => Boolean(value.cleanupError && value.cleanupError.includes('injected cleanup failure probe')),
      'residual files exposed': value => value.cleanup.some(entry => Array.isArray(entry.residualFiles) && entry.residualFiles.some(file => String(file.path).endsWith('qa.sqlite'))),
      'root not falsely reported removed': value => value.cleanup.some(entry => entry.path === scenario.qaRoot && entry.removed === false)
    });
    scenario.residualFiles = cleanup?.cleanup?.find(entry => Array.isArray(entry.residualFiles))?.residualFiles ?? null;
    scenario.sqliteSideFiles = (scenario.residualFiles ?? []).map(file => file.path).filter(path => /qa\.sqlite(-wal|-shm)?$/.test(path));
    check(scenario, 'sqlite main/wal/shm included in residual inventory', scenario.sqliteSideFiles.some(path => path.endsWith('qa.sqlite')));
  }

  const sentinelsAfter = sentinelPaths.map(snapshotPath);
  const sentinelsUnchanged = JSON.stringify(sentinelsAfter) === JSON.stringify(sentinelsBefore);
  if (!sentinelsUnchanged) issues.push('sentinels:changed');

  for (const root of [...new Set(residualRoots)]) {
    try { safeRemoveQaRoot(root, childTemp); } catch (error) {
      issues.push(`proof cleanup failed: ${root}: ${error?.message ?? error}`);
      console.error('PROOF_RESIDUAL_CLEANUP_FAILED', root, error?.message ?? error);
    }
  }
  const sentinelsAfterProofCleanup = sentinelPaths.map(snapshotPath);
  const sentinelsUnchangedAfterProofCleanup =
    JSON.stringify(sentinelsAfterProofCleanup) === JSON.stringify(sentinelsBefore);
  if (!sentinelsUnchangedAfterProofCleanup) issues.push('sentinels:changed_after_proof_cleanup');

  const proof = {
    generatedAt: new Date().toISOString(),
    verdict: issues.length === 0 ? 'PASS' : 'FAIL',
    backup: { path: backupPath, sha256: shaFile(backupPath), expectedSha256: EXPECTED_BACKUP_SHA256 },
    harness: HARNESS,
    harnessSha256: shaFile(HARNESS),
    redirectedTempRoot: childTemp,
    forbiddenEnvKeys: FORBIDDEN_ENV,
    scenarios,
    sentinelPaths,
    sentinelsBefore,
    sentinelsAfter,
    sentinelsAfterProofCleanup,
    sentinelsUnchanged,
    sentinelsUnchangedAfterProofCleanup,
    issueCount: issues.length,
    issues
  };
  const proofPath = join(outDir, 'negative-path-proof.json');
  writeFileSync(proofPath, JSON.stringify(proof, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });

  const absTestRoot = resolve(testRoot);
  assert(basename(absTestRoot).startsWith('noa-phase-d-negative-proof-'));
  assert(dirname(absTestRoot) === resolve(tmpdir()));
  rmSync(absTestRoot, { recursive: true, force: false });

  console.log(`NEGATIVE-PATH-PROOF ${proof.verdict} ${proofPath}`);
  if (issues.length > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error('NEGATIVE-PATH-PROOF-FAIL', error?.stack ?? String(error));
  process.exitCode = 1;
});
