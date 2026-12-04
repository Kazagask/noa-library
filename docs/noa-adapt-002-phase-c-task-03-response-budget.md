# Phase C · Task 3 — Unified Response Budget

Status: local implementation complete; Hosted QA NOT VERIFIED.
Scope: Task 3 only. No deployment, no INFRA-001/V2/DEMO writes, no Hosted QA.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R3.1 UTF-8 JSON bytes | `apps/sites/src/response-budget.js` measures serialized `data` with `TextEncoder`; no character/token estimates and no Node `Buffer` dependency. |
| R3.2 server caps | `SITE_READ_BUDGETS`: bootstrap 5000, recover 2000, state 4000, persona 4000, batch 8000, recall 4000, traverse 4000. `resolveMaxBytes` clamps caller input to the server cap; callers can only shrink. |
| R3.3 truncation/continuation/`budget_too_small` | `finalizeBudget` drops optional members in a declared order, pages list data with `nextCursor`, returns `budget.{maxBytes,bytes,truncated,omitted,rowsRead}`, and fails `budget_too_small` with `minimumBytes` when the mandatory result cannot fit. |
| R3.4 early bounds | `earlyLimit` derives row limits from the byte cap before queries; state collection reads, recall and traverse use it. No full-read-then-truncate for the new paths. |
| R3.5 compatibility | Budget metadata is only added when the caller supplied `maxBytes` or truncation occurred; legacy default envelopes stay closed where clients assert exact keys. |

Integrated reads: `session_bootstrap`, `state_read`, `memory_recall`, `memory_traverse`, `event_receipt`, `session_recover`, `memory_layers`.

## 2. Files changed

- `apps/sites/src/response-budget.js` — new budget engine.
- `apps/sites/src/storage-v3.js` — wiring for bootstrap/state/recall/traverse/receipt/recover/layers.
- `apps/sites/src/worker.js` — passes receipt options into the adapter.
- `tests/noa-adapt-002-phase-c-task3-budget.test.ts` — focused suite.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task3-budget.test.ts` | 5/5 passed |
| `npm test` | 138/138 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 143 files, root SHA-256 `aebd91cfdf77fb17ba0e3bc5087aab5d1ce76011208686628b584ce4b2628ff4` |

The focused suite measures 1000/2000/4000/8000-byte caps with mixed CJK/emoji rows, asserts `budget.bytes <= maxBytes`, verifies continuation, and checks `budget_too_small` for sub-envelope and impossible mandatory payloads.

## 4. Permissions / scope / safety

- Budget logic is read-only and does not alter scope, idempotency, revision, freeze or recovery state.
- `state_read` still binds full owner/campaign/worldline scope through the Task 2 adapter.
- `event_receipt` scope validation remains before budget finalization.
- No Hosted/D1 behavior is claimed.

## 5. Residual risks

- Traverse currently budgets edges by trimming the edge list; a graph-specific resumable cursor is a Task 5 follow-up.
- Persona load still uses its legacy envelope until Task 9 rewrites the bounded persona model.
- Real D1 rows_read/CPU and P50/P95 remain **BLOCKED / NOT VERIFIED** without an independent QA environment.

## 6. Commit

Task 3 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
