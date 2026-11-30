// Independent proof of the Phase D R1550 receipt source mapping.
// Recomputes every receipt check from the original external backup and compares
// it with the per-record validation emitted by the hardened evidence harness.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = process.cwd();
const EXPECTED_BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';

function shaFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
function hash(value) {
  // The harness hashes via shared.sha256(stableStringify(value)); shared.sha256
  // itself stable-stringifies its argument, so reproduce that exact canonical form.
  return createHash('sha256').update(stable(stable(value))).digest('hex');
}
function identity(value, key) {
  const receipt = value?.receipt ?? value;
  const parts = String(key).split(':');
  return {
    id: String(receipt?.id ?? parts.slice(2).join(':')),
    campaignId: String(receipt?.campaignId ?? parts[0] ?? ''),
    worldlineId: String(receipt?.worldlineId ?? parts[1] ?? '')
  };
}
function collectFieldValues(value, field, out = [], seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return out;
  if (seen.has(value)) return out;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (key === field) out.push(stable(child));
    else if (child && typeof child === 'object') collectFieldValues(child, field, out, seen);
  }
  return out;
}
function expectedKey(key, from, to) {
  const prefix = `${from.campaignId}:${from.worldlineId}:`;
  return key.startsWith(prefix)
    ? key.replace(prefix, `${to.campaignId}:${to.worldlineId}:`)
    : key;
}
function parseArgs(argv) {
  let backupArg = null;
  let evidenceArg = null;
  let outArg = null;
  for (const arg of argv) {
    if (arg.startsWith('--backup=')) backupArg = arg.slice('--backup='.length);
    else if (arg.startsWith('--evidence-dir=')) evidenceArg = arg.slice('--evidence-dir='.length);
    else if (arg.startsWith('--out=')) outArg = arg.slice('--out='.length);
    else throw new Error(`unsupported argument: ${arg}`);
  }
  assert(backupArg && evidenceArg && outArg, 'required: --backup=<path> --evidence-dir=<dir> --out=<file>');
  const backupPath = resolve(ROOT, backupArg);
  const evidenceDir = resolve(ROOT, evidenceArg);
  const out = resolve(ROOT, outArg);
  assert(existsSync(backupPath) && statSync(backupPath).isFile(), `backup missing: ${backupPath}`);
  assert.equal(shaFile(backupPath), EXPECTED_BACKUP_SHA256, 'R1550 backup SHA-256 mismatch');
  assert(existsSync(join(evidenceDir, 'receipt-source-validation.json')), 'receipt validation file missing');
  assert(!existsSync(out), `refusing to overwrite proof output: ${out}`);
  return { backupPath, evidenceDir, out };
}

function main() {
  const { backupPath, evidenceDir, out } = parseArgs(process.argv.slice(2));
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
  const mappingDoc = JSON.parse(readFileSync(join(evidenceDir, 'phase-d-source-mapping.json'), 'utf8'));
  const validation = JSON.parse(readFileSync(join(evidenceDir, 'receipt-source-validation.json'), 'utf8'));
  const campaignParts = String(mappingDoc.mapping.campaign).split('->').map(value => value.trim());
  const worldlineParts = String(mappingDoc.mapping.worldline).split('->').map(value => value.trim());
  const from = { campaignId: campaignParts[0], worldlineId: worldlineParts[0] };
  const to = { campaignId: campaignParts[1], worldlineId: worldlineParts[1] };
  assert.equal(from.campaignId, 'SAVE-481');
  assert.equal(from.worldlineId, 'wl-main');
  assert.equal(to.campaignId, 'QA-R1550');
  assert.equal(to.worldlineId, 'wl-qa');

  const originalReceipts = backup.document.receipts ?? {};
  const originalKeys = Object.keys(originalReceipts);
  const rowsByKey = new Map();
  const duplicateProofRows = [];
  for (const row of validation.results ?? []) {
    if (rowsByKey.has(row.originalKey)) duplicateProofRows.push(row.originalKey);
    else rowsByKey.set(row.originalKey, row);
  }
  const issues = [];
  for (const originalKey of originalKeys) {
    const originalValue = originalReceipts[originalKey];
    const original = identity(originalValue, originalKey);
    const expectedTransformedKey = expectedKey(originalKey, from, to);
    const expectedScope = (original.campaignId === from.campaignId && original.worldlineId === from.worldlineId)
      ? from : null;
    const refs = collectFieldValues(originalValue, 'sourceRef').sort();
    const eventIds = collectFieldValues(originalValue, 'sourceEventId').sort();
    const digest = hash(originalValue);
    const row = rowsByKey.get(originalKey);
    if (!row) { issues.push(`${originalKey}:missing_result`); continue; }
    const checks = [
      ['expectedTransformedKey', row.expectedTransformedKey, expectedTransformedKey],
      ['originalId', row.originalId, original.id],
      ['originalScope', row.originalScope, { campaignId: original.campaignId, worldlineId: original.worldlineId }],
      ['expectedSourceScope', row.expectedSourceScope, expectedScope],
      ['actualSourceScope', row.actualSourceScope, from],
      ['originalContentSha256', row.originalContentSha256, digest],
      ['reversedContentSha256', row.reversedContentSha256, digest],
      ['sourceRefValues', row.sourceRefValues, refs],
      ['sourceEventIdValues', row.sourceEventIdValues, eventIds],
      ['keyMappedCorrectly', row.keyMappedCorrectly, true],
      ['idUnchanged', row.idUnchanged, true],
      ['contentUnchangedAfterScopeReversal', row.contentUnchangedAfterScopeReversal, true],
      ['sourceRefValuesUnchanged', row.sourceRefValuesUnchanged, true],
      ['sourceEventIdValuesUnchanged', row.sourceEventIdValuesUnchanged, true],
      ['sourceScopeCorrect', row.sourceScopeCorrect, true],
      ['missing', row.missing, false],
      ['verified', row.verified, true]
    ];
    for (const [field, actual, expected] of checks) {
      if (stable(actual) !== stable(expected)) issues.push(`${originalKey}:${field}`);
    }
    if (Array.isArray(row.issues) && row.issues.length > 0) issues.push(`${originalKey}:issues=${row.issues.join('|')}`);
  }
  for (const key of rowsByKey.keys()) {
    if (!originalKeys.includes(key)) issues.push(`${key}:unexpected_result`);
  }
  for (const key of duplicateProofRows) issues.push(`${key}:duplicate_result`);

  const recomputedDigest = hash(validation.results ?? []);
  if (recomputedDigest !== validation.summary?.digest) issues.push('summary_digest_mismatch');
  const expectedSummary = {
    totalOriginal: originalKeys.length,
    totalTransformed: originalKeys.length,
    traversed: originalKeys.length,
    verified: originalKeys.length,
    missing: 0, errors: 0, unverified: 0,
    duplicateOriginalIds: 0, duplicateTransformedIds: 0,
    duplicateTransformedKeys: 0, extraTransformedKeys: 0,
    digest: recomputedDigest
  };
  for (const [field, expected] of Object.entries(expectedSummary)) {
    if (stable(validation.summary?.[field]) !== stable(expected)) issues.push(`summary.${field}`);
  }

  const proof = {
    generatedAt: new Date().toISOString(),
    verdict: issues.length === 0 ? 'PASS' : 'FAIL',
    backup: { path: backupPath, sha256: shaFile(backupPath), expectedSha256: EXPECTED_BACKUP_SHA256 },
    evidenceDir,
    mapping: { from, to },
    summary: validation.summary,
    recomputedSummaryDigest: recomputedDigest,
    checkedReceipts: originalKeys.length,
    issueCount: issues.length,
    issues,
    note: 'Source scope is derived from each original receipt campaignId/worldlineId and the SAVE-481 -> QA-R1550 / wl-main -> wl-qa mapping, not filled unconditionally.'
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(proof, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  console.log(`RECEIPT-PROOF ${proof.verdict} ${out}`);
  if (issues.length > 0) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error('RECEIPT-PROOF-FAIL', error?.stack ?? String(error));
  process.exitCode = 1;
}
