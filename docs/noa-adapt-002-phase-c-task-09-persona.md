# NOA-ADAPT-002 · Phase C Task 9 — GM Persona Lifecycle & Bounded Memory

Scope: local engineering only. No deployment, Hosted QA, formal INFRA-001/V2 writes, V3 unfreeze, migration, reimport, or switchover was performed.

> NOA-ADAPT-003A supersedes the bounded-core-only loading contract below. `persona_load()` now returns the complete current effective profile in one response, and an explicit `campaignId` returns the complete campaign binding in a separate authority domain. See `docs/noa-adapt-003a-persona-lifecycle.md`.

## 1. Files and key code positions

| File | Change |
| --- | --- |
| `apps/sites/src/storage-v3.js` | Persona domain helpers (`PERSONA_MANDATORY_PARTS`, `PERSONA_PART_ALIASES`), index-range collection helpers (`personaCollectionPage` / `personaCollectionExact`), legacy inline detection, artifact reference projection, bounded `personaLoadV3`, and `personaUpdateV3`. |
| `apps/sites/src/state-core.js` | `readCollection` numeric-order compatibility path remains for non-Persona collections; Persona history now uses dedicated primary-key range SQL in `storage-v3.js`. |
| `apps/sites/src/worker.js` | Imports `personaUpdateV3` (line 15), refuses it outside V3 authority (104–106), exempts global Persona from Campaign/Worldline write-scope checks (153), and dispatches `persona_load` / `persona_update` (161–162). |
| `apps/sites/src/authority-matrix.js` | Adds `persona_update` as a Sites-only V3 write with `personaRevision`, required idempotency and frozen-authority protection (line 19). |
| `packages/core/mcp-registry.ts` | Extends `persona_load` with `personaId`, opaque `cursor`, `artifactId`, `itemKey`, `op`, `includeContent`; declares `persona.update` / `persona_update` with `personaId`, `expectedRevision`, `patch`, `idempotencyKey`. |
| `tests/noa-adapt-002-phase-c-task9-persona.test.ts` | Five adversarial local tests covering bounded core, exact pages, independent revision/CAS/idempotency, checkpoint isolation, and tool/freeze exposure. |
| `tests/noa-adapt-002-persona-bounded-amendments.test.ts` | Growth 100/1000/10000, artifact bounded exact/page reads, legacy inline fixture, GM07 synthetic capability fixture. |

## 2. Requirement mapping

- Persona authority is a global domain read from `persona`, not from `persona:<campaign>`; campaign documents are exposed only as bindings and are never merged into the global Persona core.
- `persona_load` returns a bounded mandatory core (`identity`, `protocol`, `boundaries`, `bond`) plus optional fields and existence-only refs (`nonEmpty`, no `COUNT(*)` total). Ledger/episode/artifact history is reachable only through exact `part` pages with `limit`, opaque `cursor`, `nextCursor`, `hasMore`, and `source`.
- Unknown `part` fails with `unsupported_section`; impossible budgets fail with `budget_too_small`; ledger/memory mutation through generic patch is rejected.
- `persona_update` owns an independent revision namespace, requires `expectedRevision` and `idempotencyKey`, verifies request fingerprints, uses a single-use activation CAS guard, writes the Persona doc and receipt in one `db.batch`, and returns the original result on replay.
- Mandatory Core deletion, Persona ID change, and `persistentAcrossWorldlines=false` are rejected. Frozen authority rejects Persona writes at both Worker and storage layers.
- Worldline checkpoint restore leaves global Persona revision/content unchanged.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task9-persona.test.ts` | 5/5 passed |
| `node --test tests/noa-adapt-002-persona-bounded-amendments.test.ts` | 4/4 passed |
| `node scripts/phase-c-acceptance.mjs --out=reports/phase-c-local-acceptance.json` | 18 PASS, 0 FAIL, 9 BLOCKED |
| `npm test` | 169/169 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 153 files, root SHA-256 `524e0a373c5279dbfc3de08344c9f346593763020c1ad3ae0cbc38bb6e48b2a8` |

Scale case: 100/1,000/10,000 ledger+episode+artifact items were seeded into a local isolated SQLite database. Core `persona_load` returned 3,407 bytes with `read.sqlRows=3` at every size and `refs.*.total=null`; ledger pages returned 20 items with `read.sqlRows=21`, artifact pages returned 9 references with `read.sqlRows=10`, both using opaque `h1.*` cursors. No Hosted D1, production archive, formal V3, old V2 or DEMO data was used.

## 4. Permission, scope, idempotency, concurrency, exception paths

- `persona_update` is exposed only through the V3 Sites tool path; a non-V3 database fails with `v3_governance_not_adapted`.
- The Worker does not require Campaign/Worldline for Persona writes because Persona is global; the adapter instead validates `personaId`, `expectedRevision`, and idempotency.
- Replay with the same key and fingerprint returns `duplicate: true`; stale `expectedRevision` returns `revision_conflict`; key reuse with a different fingerprint would return `idempotency_conflict`; concurrent head mutation returns `concurrent_write`; frozen authority returns `authority_frozen`.
- Checkpoint/restore isolation is proven by changing Persona after checkpoint creation and confirming the restored worldline keeps the newer Persona revision.

## 5. Compatibility risks and residual issues

- `persona_load` core response shape is intentionally narrower than the historical full document. Callers needing ledger/episodes/artifacts must follow `refs` and page with `part`. Non-empty inline history from old documents is marked `legacy-inline` and page reads return `legacy_inline_history`; see `docs/noa-adapt-002-persona-history-migration-contract.md`.
- Legacy persona documents without a numeric `revision` fall back to `version` or `1`; such documents still pass CAS using the derived value.
- Hosted D1 row-read accounting, latency percentiles, Ground Truth comparison, ChatGPT GM transcripts, and real Hosted QA remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 9 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
