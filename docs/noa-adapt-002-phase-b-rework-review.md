# NOA-ADAPT-002 Phase B — Rework Record (Independent Review Response)

Reviewed commit: `b6fad1a3d44b325a9d941589c911a3c05086e6e4` (PARTIAL).
Scope: Phase B minimum rework only (P0-1..P0-4, P1). No Phase C work, no INFRA-001 writes, no V2 production operations, no Hosted QA claims, no unfreeze, no re-import, no cutover. Original Phase A/B reports and historical recovery artifacts are unchanged.

## 1. P0-1 — Management API default-deny

- `apps/sites/src/authority-matrix.js`: `/api/admin` is now registered in `ADMIN_API_MATRIX` with an explicit action matrix. `overview`, `backup`, `export` are the only whitelisted pure reads. `persona`, `restore_backup`, `activate`, `fork`, `restore_checkpoint`, `import`, and unknown actions are `status:'reject'`. `adminActionRule()` defaults unknown actions to reject.
- `apps/sites/src/worker.js`: the real `/api/admin` route resolves the rule from that matrix before calling `transactVault`. Under V3, all unadapted writes are rejected; frozen authority rejects all writes with `authority_frozen`; only whitelisted reads proceed.
- Regression: `tests/noa-adapt-002-phase-b-rework.test.ts` uses real `worker.fetch('/api/admin')` requests, asserts 409 for every write action, verifies V2 and V3 head versions do not move, verifies the three reads remain available, and verifies frozen-state rejection.

## 2. P0-2 — Legacy idempotency fail-closed

- `apps/sites/src/storage-v3.js`: `priorTx()` only falls back to a legacy `[worldlineId, key]` row when the stored receipt contains both `campaignId` and `worldlineId` and both equal the requested scope. Unprovable legacy rows are treated as absent, never replayed.
- `assertSameFingerprint()` now requires a non-empty stored fingerprint equal to the reconstructed request fingerprint; missing or unverifiable fingerprints return `idempotency_conflict`.
- `eventReceiptV3()` requires explicit `campaignId`, `worldlineId`, and `lookup`. The ambiguous `UNION ... LIMIT 1` was removed; each candidate is fetched by a scoped query and validated against the stored receipt scope before return.
- Regression: `tests/noa-adapt-002-phase-b-rework.test.ts` covers matching legacy replay, missing campaignId, missing worldlineId, wrong campaign, missing fingerprint, different fingerprint, same-key/cross-campaign isolation, and scoped `event_receipt` lookups including `invalid_arguments` and `receipt_not_found`.

## 3. P0-3 — Real checkpoint CAS

- `apps/sites/src/storage-v3.js`: `checkpointV3()` captures `noa_v3_head.version` and the target scope's `revision`/`memory_revision` before reading the snapshot. The single atomic publish batch asserts both are unchanged via a `noa_v3_cas_guard` CHECK guard; a failure maps to `concurrent_write` and publishes no checkpoint, meta, chunk, or receipt row.
- Parent checkpoints lacking scope metadata now fail closed in both `checkpointV3()` and `restoreCheckpointV3()`.
- Regression: `tests/noa-adapt-002-phase-b-rework.test.ts` interleaves an `event_commit` after the snapshot read by wrapping `db.batch`, then asserts the stale checkpoint is rejected and no partial rows exist; it also tests missing parent metadata and a 3.1 MB snapshot that produces bounded chunks in exactly one publish batch.

## 4. P0-4 — Cognition guard

- `apps/sites/src/storage-v3.js`: `memoryTraverseV3()` now treats `viewer=gm` as privileged only when the caller is the authenticated owner; gm-only relations require explicit `viewer=gm` plus authorization. Default `person.player` visibility is enforced for the start entity and for both ends of every relation via recorded entity docs (`knownByAllows` from `packages/edge/domain.ts`). Missing entity evidence fails closed, so a public relation cannot disclose a hidden entity.
- Regression: `tests/noa-adapt-002-phase-b-rework.test.ts` covers player/default viewer isolation, hidden endpoint non-discovery, hidden start, unauthorized `viewer=gm`, and authorized GM visibility.

## 5. P1 — Scope and revision contract

- `apps/sites/src/storage-v3.js`: all V3 write adapters require explicit `campaignId`/`worldlineId`; `runtime_execute` now requires `expectedRevision` and rejects a stale value; `memory_revise` checks `expectedRevision=0` against the actual revision instead of treating it as an auto sentinel.
- `packages/core/mcp-registry.ts` and `apps/sites/src/tools.js`: write tool schemas/required lists now match the handlers, including full scope and `expectedRevision` where enforced.
- `apps/sites/src/worker.js`: generic V3 dispatch rejects write tools lacking explicit scope with `invalid_arguments`.
- Regression: `tests/noa-adapt-002-phase-b-rework.test.ts` verifies registry/handler consistency through `tools/list`, and tests missing scope, missing `expectedRevision`, and stale `expectedRevision`. `tests/v223.test.ts` was updated to assert `expectedRevision=0` is a real conflict.

## 6. Test evidence (local only)

- New adversarial suite: `tests/noa-adapt-002-phase-b-rework.test.ts`, 5/5 passed.
- Focused Phase B + v222 + v22 + sites-d1 + v223 regressions: 29/29 passed after two expected-contract updates.
- Full local suite: **122/122 passed**.
- `npm run typecheck`: ok, 0 local errors (6 pre-existing baseline errors).
- `node scripts/boundary-check.mjs`: 4/4 ok.
- `node scripts/build-check.mjs`: ok, 137 files.
- Generated timing reports restored before commit; only source-driven `reports/source-manifest.json` is updated.

## 7. Baseline and stage protection

No command in this rework wrote to `deploy/data/r1550-recovery/**`, INFRA-001, or the legacy V2 instance. No import, unfreeze, schema migration, hosted call, or cutover was performed. Phase C and GM01–GM16 remain NOT STARTED / NOT VERIFIED. Hosted QA remains BLOCKED pending separate deployment authorization.

## 8. Verdict

Phase B rework: complete for the listed P0/P1 items, pending independent NOA re-review. Overall status remains **NO-GO — Awaiting Independent Acceptance**. This is not production authorization.
