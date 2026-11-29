# NOA-ADAPT-002 Phase B — P0-2 Minimal Rework Record

Base commit reviewed: `16035b448118dda039a1547d317b68e418914062`.
Scope: P0-2 only. No Phase C, no deployment, no Hosted QA, no INFRA-001 writes, no legacy V2 operations, no unfreeze, no re-import, no cutover, no formal-archive changes. Original Phase A/B reports and the previous rework report (`noa-adapt-002-phase-b-rework-review.md`) are unchanged.

## 1. Defect

The previous `priorTx()` returned `null` both for “no old record” and for “old record exists but its scope cannot be proven”. A legacy `[worldlineId, key]` row without `receipt.campaignId` or `receipt.worldlineId` was therefore silently treated as absent, allowing a new write under the same key. That violates the fail-closed requirement for legacy idempotency scope.

## 2. Revision

`apps/sites/src/storage-v3.js`:

- `priorTx()` is now explicitly tri-state:
  - `null`: no old record, or the legacy receipt has a complete but different scope. The current Campaign may use the key independently.
  - row: the legacy receipt has both scope fields and both equal the request scope. The caller still runs `assertSameFingerprint()` before replay.
  - `{ error: fail('legacy_idempotency_unverifiable', ...) }`: an old record exists but its receipt is undecodable or lacks `campaignId`/`worldlineId`. This is never treated as absent.
- Complete but different scope now covers both a different Campaign and a different worldline; scope matching still requires both fields to equal the request.
- The new stable machine code `legacy_idempotency_unverifiable` is added to `docs/noa-adapt-002-requirements.md` R1.4.

All eight `priorTx()` write adapters now guard the error before any state read, CAS guard, or `db.batch`:

1. `commitEventV3`
2. `checkpointV3`
3. `restoreCheckpointV3`
4. `runtimeExecuteV3`
5. `memoryWriteV3` (`memoryRecordV3`, `memorySummarizeV3`)
6. `memoryReviseV3`
7. `runtimeInitV3`
8. `todoStatusV3`

Each uses `if (prior?.error) return prior.error;` immediately after the probe. No caller can swallow the error and continue to write.

## 3. Regression changes

`tests/noa-adapt-002-phase-b-rework.test.ts`:

- `missingCampaign`: legacy row has `worldlineId` only. Now asserts `ok:false` and `code:'legacy_idempotency_unverifiable'`, and verifies neither the target entity `new-no-campaign` nor scoped receipt `demo:wl-main:LEGACY-NO-CAMPAIGN` was written.
- `missingWorldline`: legacy row has `campaignId` only. Now asserts the same typed failure and verifies neither `new-no-worldline` nor `demo:wl-main:LEGACY-NO-WL` was written.
- Preserved: matching-scope replay, complete-scope other-Campaign legacy row allowing independent use, missing fingerprint rejection, mismatched fingerprint rejection, cross-Campaign same-key isolation, and scoped `event_receipt` lookups.

## 4. Independent local test results

All commands were run locally from the repository root on 2026-11-29.

| Check | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-b-rework.test.ts` | 5/5 passed |
| `npm test` (full local suite) | 122/122 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 files checked |
| `node scripts/build-check.mjs` | ok; 137 source files, root SHA-256 `30617e1c683445f56c1394676b493b2ebd2c5cdbac8ac6ed41658c8ecfcb8f09` |

Generated timing reports from the test run were restored; only the source-driven `reports/source-manifest.json` is updated with the new source hashes.

## 5. Stage protection

No command wrote to `deploy/data/r1550-recovery/**`, INFRA-001, the legacy V2 instance, or formal archives. No import, unfreeze, schema migration, hosted call, or cutover was performed. Phase C and GM01–GM16 remain NOT STARTED / NOT VERIFIED. Hosted QA remains BLOCKED pending separate deployment authorization.

## 6. Verdict

P0-2 is closed locally and submitted for NOA re-review. P0-1, P0-3, P0-4, and P1 were not reworked in this revision. Overall status remains **NO-GO — Awaiting Independent Acceptance**. This is not production authorization.
