# NOA-ADAPT-002 · Phase C Task 9 — GM Persona Lifecycle & Bounded Memory

Scope: local engineering only. No deployment, Hosted QA, formal INFRA-001/V2 writes, V3 unfreeze, migration, reimport, or switchover was performed.

## 1. Files and key code positions

| File | Change |
| --- | --- |
| `apps/sites/src/storage-v3.js` | Persona domain helpers at `PERSONA_MANDATORY_PARTS` (line 1461), `PERSONA_PART_ALIASES` (1462), `personaCollectionScope` / `personaCollectionRows` (1480–1486), `personaArray` / `personaPartValue` (1488–1509), bounded `personaLoadV3` (1512–1600), and `personaUpdateV3` (1603–1661). |
| `apps/sites/src/state-core.js` | `readCollection` (line 127) now compares numeric cursors numerically; persona ledger pages no longer stop after the first 9/10 items. |
| `apps/sites/src/worker.js` | Imports `personaUpdateV3` (line 15), refuses it outside V3 authority (104–106), exempts global Persona from Campaign/Worldline write-scope checks (153), and dispatches `persona_load` / `persona_update` (161–162). |
| `apps/sites/src/authority-matrix.js` | Adds `persona_update` as a Sites-only V3 write with `personaRevision`, required idempotency and frozen-authority protection (line 19). |
| `packages/core/mcp-registry.ts` | Extends `persona_load` with `personaId` and opaque `cursor`; declares `persona.update` / `persona_update` with `personaId`, `expectedRevision`, `patch`, `idempotencyKey` (lines 20–21). |
| `tests/noa-adapt-002-phase-c-task9-persona.test.ts` | Five adversarial local tests covering bounded core, exact pages, independent revision/CAS/idempotency, checkpoint isolation, and tool/freeze exposure. |

## 2. Requirement mapping

- Persona authority is a global domain read from `persona`, not from `persona:<campaign>`; campaign documents are exposed only as bindings and are never merged into the global Persona core.
- `persona_load` returns a bounded mandatory core (`identity`, `protocol`, `boundaries`, `bond`) plus optional fields and count refs. Full ledger/episode history is reachable only through exact `part` pages with `limit`, `cursor`, `nextCursor`, `total`, and `source`.
- Unknown `part` fails with `unsupported_section`; impossible budgets fail with `budget_too_small`; ledger/memory mutation through generic patch is rejected.
- `persona_update` owns an independent revision namespace, requires `expectedRevision` and `idempotencyKey`, verifies request fingerprints, uses a single-use activation CAS guard, writes the Persona doc and receipt in one `db.batch`, and returns the original result on replay.
- Mandatory Core deletion, Persona ID change, and `persistentAcrossWorldlines=false` are rejected. Frozen authority rejects Persona writes at both Worker and storage layers.
- Worldline checkpoint restore leaves global Persona revision/content unchanged.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task9-persona.test.ts` | 5/5 passed |
| `node scripts/phase-c-acceptance.mjs --out=reports/phase-c-local-acceptance.json` | 18 PASS, 0 FAIL, 9 BLOCKED |
| `npm test` | 160/160 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 151 files, root SHA-256 `25e0878f2fb82a2dcf50b90fb2bf8cd9c27ae375b1db48d62352d4d7930e7ed9` |

Scale case: 10,000 ledger items were seeded into a local isolated SQLite database. Core `persona_load` returned ≤ 4,000 bytes, reported `refs.ledger.count = 10000`, and omitted full history. Ledger paging returned 20 items per page with a stable numeric cursor. No Hosted D1 or production data was used.

## 4. Permission, scope, idempotency, concurrency, exception paths

- `persona_update` is exposed only through the V3 Sites tool path; a non-V3 database fails with `v3_governance_not_adapted`.
- The Worker does not require Campaign/Worldline for Persona writes because Persona is global; the adapter instead validates `personaId`, `expectedRevision`, and idempotency.
- Replay with the same key and fingerprint returns `duplicate: true`; stale `expectedRevision` returns `revision_conflict`; key reuse with a different fingerprint would return `idempotency_conflict`; concurrent head mutation returns `concurrent_write`; frozen authority returns `authority_frozen`.
- Checkpoint/restore isolation is proven by changing Persona after checkpoint creation and confirming the restored worldline keeps the newer Persona revision.

## 5. Compatibility risks and residual issues

- `persona_load` core response shape is intentionally narrower than the historical full document. Callers needing ledger/episodes must follow `refs` and page with `part`.
- Legacy persona documents without a numeric `revision` fall back to `version` or `1`; such documents still pass CAS using the derived value.
- Hosted D1 row-read accounting, latency percentiles, Ground Truth comparison, ChatGPT GM transcripts, and real Hosted QA remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 9 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
