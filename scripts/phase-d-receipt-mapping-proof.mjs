// Independent proof of the Phase D R1550 receipt source mapping.
// Source of truth: the original external R1550 backup and the actual mapped QA
// fixture receipt objects emitted by the harness. It does NOT use the harness
// receipt-source-validation.json as the object being verified.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = process.cwd();
const EXPECTED_BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const FROM = Object.freeze({ campaignId: 'SAVE-481', worldlineId: 'wl-main' });
const TO = Object.freeze({ campaignId: 'QA-R1550', worldlineId: 'wl-qa' });
const EXPECTED_RECEIPT_COUNT = 1559;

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
  // Reproduce shared.sha256(stableStringify(value)): stableStringify is applied twice.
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
function deriveSource(value, key) {
  // Independent derivation from the original receipt fields and/or original key.
  // Conflicting evidence, missing evidence, or a non-SAVE-481/wl-main source is UNVERIFIED.
  const receipt = value && typeof value === 'object' ? (value.receipt ?? value) : null;
  const candidates = [];
  if (receipt && typeof receipt.campaignId === 'string' && typeof receipt.worldlineId === 'string') {
    candidates.push({
      method: 'receipt.campaignId+receipt.worldlineId',
      scope: { campaignId: receipt.campaignId, worldlineId: receipt.worldlineId }
    });
  }
  const parts = String(key).split(':');
  if (parts.length >= 3) {
    candidates.push({ method: 'originalKey', scope: { campaignId: parts[0], worldlineId: parts[1] } });
  }
  const uniqueScopes = [];
  for (const candidate of candidates) {
    if (!uniqueScopes.some(item => stable(item.scope) === stable(candidate.scope))) uniqueScopes.push(candidate);
  }
  const proven = uniqueScopes.length > 0 && uniqueScopes.every(candidate =>
    candidate.scope.campaignId === FROM.campaignId && candidate.scope.worldlineId === FROM.worldlineId);
  return {
    proven,
    scope: proven ? { campaignId: FROM.campaignId, worldlineId: FROM.worldlineId } : null,
    method: proven ? [...new Set(candidates.map(candidate => candidate.method))].join('+') : null,
    candidates
  };
}
function mappedKey(key) {
  const prefix = `${FROM.campaignId}:${FROM.worldlineId}:`;
  return key.startsWith(prefix)
    ? key.replace(prefix, `${TO.campaignId}:${TO.worldlineId}:`)
    : key;
}
function rewriteScope(value, fromScope, toScope, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => rewriteScope(item, fromScope, toScope, seen));
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'historicalSourceScope' || key === 'sourceRef' || key === 'source') {
      out[key] = child;
      continue;
    }
    if (key === 'campaignId' && child === fromScope.campaignId) out[key] = toScope.campaignId;
    else if (key === 'worldlineId' && child === fromScope.worldlineId) out[key] = toScope.worldlineId;
    else out[key] = rewriteScope(child, fromScope, toScope, seen);
  }
  return out;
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
  assert(existsSync(join(evidenceDir, 'qa-fixture-receipts.json')), 'actual mapped fixture receipts file missing');
  assert(!existsSync(out), `refusing to overwrite proof output: ${out}`);
  return { backupPath, evidenceDir, out };
}

function main() {
  const { backupPath, evidenceDir, out } = parseArgs(process.argv.slice(2));
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
  const fixture = JSON.parse(readFileSync(join(evidenceDir, 'qa-fixture-receipts.json'), 'utf8'));

  assert.equal(fixture.fixtureCampaignId, TO.campaignId, 'fixture campaignId does not match expected QA mapping');
  assert.equal(fixture.fixtureWorldlineId, TO.worldlineId, 'fixture worldlineId does not match expected QA mapping');
  assert.equal(fixture.sourceSha256, EXPECTED_BACKUP_SHA256, 'fixture source hash mismatch');

  const originalReceipts = backup.document.receipts ?? {};
  const originalKeys = Object.keys(originalReceipts);
  const actualReceipts = fixture.receipts ?? {};
  const actualKeys = Object.keys(actualReceipts);
  assert.equal(originalKeys.length, EXPECTED_RECEIPT_COUNT, 'unexpected original receipt count');
  assert.equal(fixture.receiptCount, EXPECTED_RECEIPT_COUNT, 'unexpected fixture receipt count');
  assert.equal(actualKeys.length, EXPECTED_RECEIPT_COUNT, 'unexpected actual fixture receipt count');

  const originalIds = originalKeys.map(key => identity(originalReceipts[key], key).id);
  const expectedKeys = originalKeys.map(mappedKey);
  const expectedKeySet = new Set(expectedKeys);
  const duplicateOriginalIds = originalIds.length - new Set(originalIds).size;
  const duplicateExpectedKeys = expectedKeys.length - expectedKeySet.size;
  const missingKeys = expectedKeys.filter(key => !Object.hasOwn(actualReceipts, key));
  const extraKeys = actualKeys.filter(key => !expectedKeySet.has(key));

  const results = [];
  for (let index = 0; index < originalKeys.length; index += 1) {
    const originalKey = originalKeys[index];
    const expectedKey = expectedKeys[index];
    const originalValue = originalReceipts[originalKey];
    const original = identity(originalValue, originalKey);
    const source = deriveSource(originalValue, originalKey);
    const actualPresent = Object.hasOwn(actualReceipts, expectedKey);
    const actualValue = actualPresent ? actualReceipts[expectedKey] : null;
    const actual = actualPresent ? identity(actualValue, expectedKey) : null;
    const expectedObject = rewriteScope(
      source.proven
        ? { ...originalValue, historicalSourceScope: source.scope }
        : { ...originalValue },
      FROM, TO, new WeakSet()
    );
    const actualWithoutSource = actualPresent
      ? rewriteScope(
          Object.fromEntries(Object.entries(actualValue).filter(([key]) => key !== 'historicalSourceScope')),
          TO, FROM, new WeakSet()
        )
      : null;
    const originalRefs = collectFieldValues(originalValue, 'sourceRef').sort();
    const actualRefs = actualPresent ? collectFieldValues(actualWithoutSource, 'sourceRef').sort() : [];
    const originalEventIds = collectFieldValues(originalValue, 'sourceEventId').sort();
    const actualEventIds = actualPresent ? collectFieldValues(actualWithoutSource, 'sourceEventId').sort() : [];
    const originalContentHash = hash(originalValue);
    const reversedContentHash = actualPresent ? hash(actualWithoutSource) : null;
    const expectedObjectHash = hash(expectedObject);
    const actualObjectHash = actualPresent ? hash(actualValue) : null;
    const actualScope = actualPresent ? (actualValue.historicalSourceScope ?? null) : null;
    const checks = {
      originalId: actual?.id === original.id,
      mappedKey: actualPresent,
      originalScope: original.campaignId === FROM.campaignId && original.worldlineId === FROM.worldlineId,
      historicalSourceScope: source.proven
        ? stable(actualScope) === stable(source.scope)
        : actualScope === null,
      sourceRef: stable(originalRefs) === stable(actualRefs),
      sourceEventId: stable(originalEventIds) === stable(actualEventIds),
      contentHashAfterScopeReversal: reversedContentHash === originalContentHash,
      fullFixtureObject: actualObjectHash === expectedObjectHash,
      noDuplicateOriginalId: originalIds.filter(id => id === original.id).length === 1,
      noDuplicateExpectedKey: expectedKeys.filter(key => key === expectedKey).length === 1
    };
    const issues = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
    if (!source.proven) issues.unshift('unverifiedSource');
    const status = !source.proven ? 'UNVERIFIED' : issues.length === 0 ? 'VERIFIED' : 'FAIL';
    results.push({
      index,
      status,
      originalKey,
      mappedKey: expectedKey,
      originalId: original.id,
      actualId: actual?.id ?? null,
      originalScope: { campaignId: original.campaignId, worldlineId: original.worldlineId },
      sourceDerivation: source,
      expectedHistoricalSourceScope: source.scope,
      actualHistoricalSourceScope: actualScope,
      sourceRefValues: originalRefs,
      actualSourceRefValues: actualRefs,
      sourceEventIdValues: originalEventIds,
      actualSourceEventIdValues: actualEventIds,
      originalContentSha256: originalContentHash,
      reversedContentSha256: reversedContentHash,
      expectedFixtureObjectSha256: expectedObjectHash,
      actualFixtureObjectSha256: actualObjectHash,
      checks,
      issues
    });
  }

  const countIssues = issue => results.filter(row => row.issues.includes(issue)).length;
  const summary = {
    totalOriginal: originalKeys.length,
    totalFixtureReceipts: actualKeys.length,
    traversed: results.length,
    verified: results.filter(row => row.status === 'VERIFIED').length,
    unverifiedSource: results.filter(row => row.status === 'UNVERIFIED').length,
    failed: results.filter(row => row.status === 'FAIL').length,
    missing: missingKeys.length,
    duplicateOriginalIds,
    duplicateExpectedKeys,
    extraFixtureKeys: extraKeys.length,
    idMismatches: countIssues('originalId'),
    sourceScopeMismatches: countIssues('historicalSourceScope'),
    sourceRefMismatches: countIssues('sourceRef'),
    sourceEventIdMismatches: countIssues('sourceEventId'),
    contentMismatches: countIssues('contentHashAfterScopeReversal'),
    fullObjectMismatches: countIssues('fullFixtureObject'),
    digest: hash(results)
  };
  const allProvenAndConsistent = summary.traversed === EXPECTED_RECEIPT_COUNT &&
    summary.verified === EXPECTED_RECEIPT_COUNT &&
    summary.unverifiedSource === 0 && summary.failed === 0 &&
    summary.missing === 0 && summary.duplicateOriginalIds === 0 &&
    summary.duplicateExpectedKeys === 0 && summary.extraFixtureKeys === 0 &&
    Object.entries(summary).every(([name, value]) =>
      !name.endsWith('Mismatches') || value === 0);
  const verdict = summary.unverifiedSource > 0
    ? 'UNVERIFIED'
    : allProvenAndConsistent ? 'PASS' : 'FAIL';

  const proof = {
    generatedAt: new Date().toISOString(),
    verdict,
    sourceOfTruth: [
      'original external R1550 backup (raw JSON)',
      'actual mapped QA fixture receipts emitted by the harness'
    ],
    excludedInputs: ['receipt-source-validation.json (harness-generated validation is not the verified object)'],
    backup: { path: backupPath, sha256: shaFile(backupPath), expectedSha256: EXPECTED_BACKUP_SHA256 },
    evidenceDir,
    fixture: join(evidenceDir, 'qa-fixture-receipts.json'),
    mapping: { from: FROM, to: TO },
    summary,
    missingKeys,
    extraKeys,
    checkedReceipts: results.length,
    results,
    note: 'Source scope is independently re-derived per original receipt from receipt fields and original key. No scope is fabricated for unprovable records.'
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(proof, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  console.log(`RECEIPT-PROOF ${proof.verdict} ${out}`);
  if (verdict !== 'PASS') process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error('RECEIPT-PROOF-FAIL', error?.stack ?? String(error));
  process.exitCode = 1;
}
