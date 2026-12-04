// Safe repeat-run proof for the hardened Phase D evidence harness.
// Runs the harness twice, then proves: run 1 evidence is unchanged, the original
// 15-file batch is unchanged, the external R1550 backup is unchanged, and all
// sentinel directories outside the two new run dirs are untouched.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const ROOT = process.cwd();
const HARNESS = join(ROOT, 'scripts', 'phase-d-second-batch.mjs');
const ORIGINAL_EVIDENCE = join(ROOT, 'reports', 'phase-d-evidence');
const PROOF_ROOT = join(ROOT, 'reports', 'phase-d-harness-hardening');
const EXPECTED_BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';

// Immutable original batch recorded in docs/noa-adapt-002-phase-d-evidence-index.md.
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
function snapshotPath(path) {
  const stat = lstatSync(path);
  return {
    path,
    type: stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : 'file',
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    sha256: stat.isFile() ? shaFile(path) : null
  };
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
function runHarness(backupPath, childTemp) {
  const result = spawnSync(process.execPath, [HARNESS, `--backup=${backupPath}`], {
    cwd: ROOT,
    env: { ...process.env, TMPDIR: childTemp, TEMP: childTemp, TMP: childTemp },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  assert.equal(result.status, 0, `harness failed (${result.status}):\n${stdout}\n${stderr}`);
  const evidenceDir = resolve(stdout.match(/^EVIDENCE_DIR\s+(.+)$/m)?.[1]?.trim() ?? '');
  const qaRoot = resolve(stdout.match(/^QA_ROOT\s+(.+)$/m)?.[1]?.trim() ?? '');
  assert(evidenceDir.startsWith(join(ROOT, 'reports', 'phase-d-evidence-runs')), `unexpected evidence dir: ${evidenceDir}`);
  assert(qaRoot.startsWith(childTemp), `QA root was not created under the redirected temp root: ${qaRoot}`);
  return {
    evidenceDir,
    qaRoot,
    stdoutTail: stdout.trim().split(/\r?\n/).slice(-20).join('\n'),
    stderrTail: stderr.trim().split(/\r?\n/).slice(-20).join('\n')
  };
}
async function main() {
  const backupPath = parseArgs(process.argv.slice(2));
  const backupSha256 = shaFile(backupPath);
  const originalBefore = hashMap(ORIGINAL_EVIDENCE);
  assert.deepEqual(Object.keys(originalBefore).sort(), Object.keys(ORIGINAL_EVIDENCE_SHA256).sort());
  assert.deepEqual(originalBefore, ORIGINAL_EVIDENCE_SHA256, 'original 15-file batch is already modified');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const testRoot = mkdtempSync(join(tmpdir(), 'noa-phase-d-repeat-proof-'));
  const proofPath = join(PROOF_ROOT, `repeat-run-proof-${stamp}.json`);
  let sentinelPaths = [];
  try {
    mkdirSync(PROOF_ROOT, { recursive: true });
    const childTemp = join(testRoot, 'tmp');
    mkdirSync(childTemp);

    // If the harness still used the old fixed temp root, this directory would be deleted.
    const fixedLikeRoot = join(childTemp, 'noa-phase-d-qa-isolated');
    mkdirSync(fixedLikeRoot);
    const fixedCanary = join(fixedLikeRoot, 'canary.json');
    writeFileSync(fixedCanary, JSON.stringify({ canary: 'fixed-qa-root', stamp }) + '\n', { flag: 'wx' });

    const unrelatedTempDir = join(childTemp, 'unrelated-temp-dir');
    mkdirSync(unrelatedTempDir);
    const unrelatedCanary = join(unrelatedTempDir, 'canary.json');
    writeFileSync(unrelatedCanary, JSON.stringify({ canary: 'unrelated-temp', stamp }) + '\n', { flag: 'wx' });

    const repoSentinelDir = join(PROOF_ROOT, `sentinel-${stamp}`);
    mkdirSync(repoSentinelDir);
    const repoCanary = join(repoSentinelDir, 'canary.json');
    writeFileSync(repoCanary, JSON.stringify({ canary: 'unrelated-repo', stamp }) + '\n', { flag: 'wx' });

    sentinelPaths = [fixedLikeRoot, fixedCanary, unrelatedTempDir, unrelatedCanary, repoSentinelDir, repoCanary];
    const sentinelsBefore = sentinelPaths.map(snapshotPath);

    const run1 = runHarness(backupPath, childTemp);
    const run1Map = hashMap(run1.evidenceDir);
    const expectedNewNames = [
      ...Object.keys(ORIGINAL_EVIDENCE_SHA256),
      'run-manifest.json',
      'receipt-source-validation.json',
      'qa-fixture-receipts.json'
    ];
    assert.deepEqual(Object.keys(run1Map).sort(), expectedNewNames.sort());
    const run1Summary = JSON.parse(readFileSync(join(run1.evidenceDir, 'phase-d-summary.json'), 'utf8'));
    assert.deepEqual(run1Summary.stats, { 'SYNTHETIC PASS': 6, FAIL: 1, BLOCKED: 4 });
    assert.equal(run1Summary.qaRootRemoved, true);
    const run1Mapping = JSON.parse(readFileSync(join(run1.evidenceDir, 'phase-d-source-mapping.json'), 'utf8'));
    assert.equal(run1Mapping.mapping.receiptScopesAdded, 1559, 'receipt historicalSourceScope fix not present');
    const run1ReceiptValidation = JSON.parse(readFileSync(join(run1.evidenceDir, 'receipt-source-validation.json'), 'utf8'));
    assert.equal(run1ReceiptValidation.summary.verified, 1559);
    assert.equal(run1ReceiptValidation.summary.errors, 0);
    assert.equal(run1ReceiptValidation.summary.unverified, 0);
    assert.equal(run1ReceiptValidation.summary.verdict, 'PASS');
    const run1Fixture = JSON.parse(readFileSync(join(run1.evidenceDir, 'qa-fixture-receipts.json'), 'utf8'));
    assert.equal(run1Fixture.receiptCount, 1559);
    assert.equal(Object.keys(run1Fixture.receipts).length, 1559);
    assert(Object.values(run1Fixture.receipts).every(value =>
      value?.historicalSourceScope?.campaignId === 'SAVE-481' &&
      value?.historicalSourceScope?.worldlineId === 'wl-main'), 'derived fixture receipt scope missing');

    const run2 = runHarness(backupPath, childTemp);
    const run2Map = hashMap(run2.evidenceDir);
    assert.deepEqual(Object.keys(run2Map).sort(), expectedNewNames.sort());
    assert.notEqual(run2.evidenceDir, run1.evidenceDir, 'second run reused the first evidence dir');
    const run2Summary = JSON.parse(readFileSync(join(run2.evidenceDir, 'phase-d-summary.json'), 'utf8'));
    assert.deepEqual(run2Summary.stats, { 'SYNTHETIC PASS': 6, FAIL: 1, BLOCKED: 4 });
    assert.equal(run2Summary.qaRootRemoved, true);

    const run1MapAfter = hashMap(run1.evidenceDir);
    assert.deepEqual(run1MapAfter, run1Map, 'second run modified first-run evidence');
    assert.deepEqual(hashMap(ORIGINAL_EVIDENCE), ORIGINAL_EVIDENCE_SHA256, 'original 15-file evidence was modified');
    assert.equal(shaFile(backupPath), backupSha256, 'external R1550 backup was modified');
    const sentinelsAfter = sentinelPaths.map(snapshotPath);
    assert.deepEqual(sentinelsAfter, sentinelsBefore, 'unrelated directory was touched');
    assert.equal(existsSync(run1.qaRoot), false, 'first QA temp root survived cleanup');
    assert.equal(existsSync(run2.qaRoot), false, 'second QA temp root survived cleanup');

    const report = {
      generatedAt: new Date().toISOString(),
      verdict: 'PASS',
      harness: HARNESS,
      harnessSha256: shaFile(HARNESS),
      backup: { path: backupPath, sha256: backupSha256, expectedSha256: EXPECTED_BACKUP_SHA256 },
      originalEvidence: {
        dir: ORIGINAL_EVIDENCE,
        fileCount: Object.keys(ORIGINAL_EVIDENCE_SHA256).length,
        digest: mapDigest(ORIGINAL_EVIDENCE_SHA256),
        unchanged: true
      },
      redirectedTempRoot: childTemp,
      runs: [run1, run2].map(run => ({
        evidenceDir: run.evidenceDir,
        qaRoot: run.qaRoot,
        qaRootRemoved: !existsSync(run.qaRoot),
        fileCount: Object.keys(hashMap(run.evidenceDir)).length,
        digest: mapDigest(hashMap(run.evidenceDir)),
        stats: JSON.parse(readFileSync(join(run.evidenceDir, 'phase-d-summary.json'), 'utf8')).stats,
        stdoutTail: run.stdoutTail,
        stderrTail: run.stderrTail
      })),
      assertions: [
        ['second run used a different evidence dir', 'PASS'],
        ['second run did not delete or modify first-run evidence', 'PASS'],
        ['original 15 evidence files unchanged', 'PASS'],
        ['external R1550 backup unchanged and hash verified', 'PASS'],
        ['old fixed temp root canary survived', 'PASS'],
        ['unrelated temp/repo sentinel dirs untouched', 'PASS'],
        ['both QA temp roots removed from redirected temp root', 'PASS'],
        ['receipt historicalSourceScope derived per record on 1559 receipts', 'PASS'],
        ['RPG-03B verdict remains FAIL; no case verdict was repaired', 'PASS']
      ],
      sentinelPaths,
      sentinelsBefore,
      sentinelsAfter
    };
    writeFileSync(proofPath, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    console.log('REPEAT-PROOF PASS', proofPath);
    console.log('RUN1_EVIDENCE', run1.evidenceDir);
    console.log('RUN2_EVIDENCE', run2.evidenceDir);
  } finally {
    const abs = resolve(testRoot);
    assert(basename(abs).startsWith('noa-phase-d-repeat-proof-'));
    assert(dirname(abs) === resolve(tmpdir()));
    rmSync(abs, { recursive: true, force: false });
  }
}

main().catch(error => {
  console.error('REPEAT-PROOF-FAIL', error?.stack ?? String(error));
  process.exitCode = 1;
});
