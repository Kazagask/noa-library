# Phase C · Task 6 — Transaction Safety

Status: local implementation complete; Hosted QA NOT VERIFIED.
Scope: Task 6 only. No deployment, no INFRA-001/V2/DEMO writes, no Hosted QA.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R6.1 CAS / atomic batch / receipts | Existing `noa_v3_head` + `noa_v3_cas_guard` batches remain. Activation now guards `consumed_at IS NULL` inside the activation batch, so two activations cannot both consume the same evidence. |
| R6.2 write contract | Existing fingerprint/idempotency/revision checks remain. Archive import now uses a deterministic receipt key and rejects the same key with a different archive hash. |
| R6.3 narrative cannot change authority | Storage-level guards remain; no narrative write path was added. |
| R6.4 freeze/default-deny | Every V3 write adapter now calls `writableAuthority` before reading state: `commitEventV3`, `checkpointV3`, `restoreCheckpointV3`, `runtimeExecuteV3`, `memoryWriteV3`, `memoryReviseV3`, `runtimeInitV3`, `todoStatusV3`. `archiveExportV3` refuses materialization while frozen. Direct adapter calls can no longer bypass the Worker freeze gate. |
| R6.5 restore/fork | Restore remains scoped, CAS-guarded and monotonic. Unsupported Sites `worldline_fork` is not registered and fails as an unknown tool instead of silently forking. |
| R6.6 archive split/bounded | Archive materialization chunks remain bounded. Header and integrity rows are now published in one atomic batch; a failure cannot leave a half-published archive header. |

## 2. Files changed

- `apps/sites/src/storage-v3.js` — storage-level freeze guards; activation CAS; archive-import idempotency receipt; atomic archive header/integrity publication.
- `tests/noa-adapt-002-phase-c-task6-transaction.test.ts` — focused transaction-safety suite.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task6-transaction.test.ts` | 3/3 passed |
| `npm test` | 149/149 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 146 files, root SHA-256 `7647207c19715b10ad761b4d2bd55172a171bc40b5fd654809a53e09f6473535` |

Focused evidence: eight direct write adapters return `authority_frozen` with no entity row added; archive import replays with `duplicate:true` and rejects a different archive under the same key; activation evidence is single-use.

## 4. Permissions / scope / concurrency

- Freeze checks are storage-level, not only Worker-level; they do not relax the existing owner/GM checks.
- Archive import receipt is inserted in the same activation batch as the authority pointer.
- Activation CAS uses a D1 `CHECK(success=1)` guard; failure maps to `concurrent_write`.
- No production data, INFRA-001 pointer, DEMO instance or formal archive was touched.

## 5. Residual risks

- Unsupported Sites fork remains unregistered rather than a dedicated typed tool; the client sees `unknown_tool`. This is explicit refusal but not a new API surface.
- Archive materialization failure after chunks are written may leave unreferenced chunks until a later cleanup; the visible header/integrity is atomic.
- W01–W12 on real D1 and failure-injection behavior remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 6 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
