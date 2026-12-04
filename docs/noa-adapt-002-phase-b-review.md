# NOA-ADAPT-002 Phase B — Independent Review Materials

Scope: Phase B authority safety only (Task 4, Task 6 minimum, Task 9 authority isolation). Local development and local R1550/synthetic fixtures only. No INFRA-001 writes, no V2 production operations, no Hosted QA, no cutover.

## 1. Implemented changes

### B1/B2 — Full business scope
- `storage-v3.js`: `scopedTxKey(campaignId, worldlineId, key)` replaces worldline-only idempotency keys for event commit, runtime execute, memory write/revise, todo status, checkpoint, restore, runtime init. Legacy keys are accepted for replay **only** when the stored receipt's `campaignId` matches; mismatch returns `scope_mismatch` (fail closed).
- `eventReceiptV3` now accepts `campaignId`, binds event/receipt lookups to worldline and validates stored receipt scope.
- `recoveryV3` recent receipts are bounded to the scoped key prefix or a receipt whose `campaignId` matches; no cross-campaign mixing under a shared `wl-main`.
- `memoryRecallV3` document/index JOIN now binds `c.family` from `i.component_type` and an explicit `ORDER BY`; recall hits gain `sourceRef`.

### B3/B4 — Cognition and viewer
- `memoryTraverseV3` filters relations **before** traversal: `status=active`, validity window vs `asOf`, `knownBy`/viewer, `epistemic`/holder, campaign/worldline; hard caps 200 nodes / 500 edges with `truncated`.
- `viewer=gm` requires the authenticated owner (`worker.js` generic gate + handler policy). Default viewer is `person.player` for non-owner calls. GM narrative access no longer self-elevates.
- `memoryReviseV3` removes superseded relation rows from tier/known/edge/adjacency indexes in the same atomic batch.

### B5 — Writer safety
- Same key + different fingerprint is rejected with `idempotency_conflict` for memory record/revise/summarize, todo status, runtime execute, checkpoint, restore, runtime init; `event_commit` retains its existing fingerprint check with scoped keys.
- `memory_revise` checks a positive `expectedRevision` for entity/episode against `memory_revision` and relation against its own revision (`0` remains the legacy "auto" sentinel).
- V3 schema unchanged: scope is carried by composed keys, no destructive `campaign_id` column addition.

### B6 — Authority matrix, freeze, archive
- `worker.js` evaluates `AUTHORITY_MATRIX` generically under V3: unlisted or `status:'reject'` tools → `unsupported_operation`; `scope:'admin'` requires the authenticated owner; any `access:'write'` tool on a frozen authority → `authority_frozen`. Tool-name blacklists remain only as legacy-path guards.
- `archive_export` is split: first authorized call materializes chunks; `materialize:false` is read-only download and never creates an archive. Frozen instances deny materialization.
- `archiveImportV3` refuses to overwrite an active V3 authority (`authority_v3_active`) and, on allowed disaster-recovery import, publishes `frozen=1`. No implicit unfreeze.
- Archive manifest integrity now covers global persona and campaign persona bindings (`persona` category), not only world documents.

### B7 — Checkpoint / restore
- `checkpointV3` builds bounded chunks and publishes chunks, checkpoint row, meta and receipt in one D1 batch with a CAS guard; parent checkpoints must match campaign/worldline.
- `restoreCheckpointV3` derives scope from `noa_v3_checkpoint_meta` (no arbitrary worldline), rejects mismatched input with `scope_mismatch`, verifies parent scope, and publishes the head update with a CAS guard and fingerprinted receipt. Restore remains monotonic and never touches Persona Domain.

### B8 — Persona authority isolation
- V3 instances reject the legacy `/api/admin` `persona` write (`unsupported_operation`) and frozen instances reject it with `authority_frozen`. No V2 backdoor can overwrite the V3 persona. Full persona revision/CAS tool and GM01–GM16 remain Phase C/Task 9 work; those acceptance items are **NOT VERIFIED** in this phase.

## 2. Test evidence (local only)

New file `tests/noa-adapt-002-phase-b.test.ts` (5 tests): same-worldline cross-campaign idempotency/receipt isolation; `viewer=gm` self-elevation denial; expired/private/superseded relation exclusion; same-key/different-fingerprint rejection; checkpoint scope binding and replay, restore CAS, archive materialization/download split; frozen write denial, V2 persona write refusal, archive-import no-unfreeze.

- Focused Phase B + v223 authority suite: 23/24 initially, then **24/24** after correcting test fixtures.
- Full suite on final tree: **117/117 passed** (was 112/112 before Phase B).
- `npm run typecheck`: `ok`, 0 local errors (6 pre-existing baseline errors).
- `node scripts/boundary-check.mjs`: 4/4 ok.
- `node scripts/build-check.mjs`: ok, 136 files.

Existing `tests/v223.test.ts` traverse expectations were made time-explicit (`asOf=2026-11-25T14:00:00.000Z`) and now assert that the expired `place.library` relation is filtered. This tightens, rather than weakens, the prior assertion.

## 3. Baseline protection
No command in this phase wrote to `deploy/data/r1550-recovery/**`, INFRA-001, or the legacy V2 instance. No import, unfreeze, schema migration on the recovery instance, or hosted call was performed. All tests used fresh temporary SQLite databases. Generator-modified timing reports were restored before commit; the source manifest was regenerated only for source changes.

## 4. Verdicts

| Task / item | Phase B verdict |
| --- | --- |
| Task 4 Scope, Cognition & Authority Isolation | PARTIAL — core JOIN/receipt/idempotency/graph/viewer defects fixed locally; adversarial Hosted fixtures still pending |
| Task 6 Transaction Safety, Freeze & Restore | PARTIAL — fingerprint, matrix default-deny, checkpoint atomicity, restore CAS/scope, archive split/freeze fixed locally; write concurrency/failure injection awaits Hosted QA |
| Task 9 Persona authority isolation | PARTIAL — V3 persona write backdoor closed; full persona revision/idempotency tool and GM01–GM16 NOT VERIFIED |
| Phase C protocol/budget/bounded access | NOT STARTED (per instruction) |
| Phase E Hosted QA / Golden QA | BLOCKED (requires separate deployment authorization) |

Overall: **NO-GO — awaiting Phase C, independent QA environment and independent acceptance.** This is not production authorization.
