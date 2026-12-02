# NOA-ADAPT-003A — Persona Lifecycle & Contract Hardening

Local engineering contract only. No deployment, hosted configuration change, Recovery, Unfreeze or switchover is performed by this work.

## 1. Data classes

| Class | Storage | Load contract | Growth policy |
| --- | --- | --- | --- |
| Global Persona profile | `noa_v3_doc` / `persona` | `persona_load()` returns the complete current effective profile in one response | Hard-capped; grow through structured update and consolidation, never by silent read truncation |
| Campaign Binding | `noa_v3_doc` / `persona:<campaignId>` | `persona_load({campaignId})` returns the full binding in a separate `persona_binding` domain; `part:'binding'` is an explicit standalone path | Hard-capped; never merged into global Persona authority |
| Persona History | `noa_v3_collection_item` scopes `ledger`, `episodes`, `artifacts` | `part:'inventory'|'episodes'|'artifacts'` with `limit`, opaque `h1.*` cursor, `LIMIT + 1`, index-range reads | May grow long-term; default persona response does not grow with history size |

## 2. Budgets and hard limits

- `SITE_READ_BUDGETS.persona = 16000` bytes. Callers may lower `maxBytes`; they cannot raise the server cap.
- `READ_BUDGETS.persona = 16000` in the Node read-budget adapter. Other tool budgets are unchanged.
- `PERSONA_DOCUMENT_LIMITS = { profile: 16000, binding: 16000 }` bytes of canonical JSON document body.
- A document above its limit fails with `persona_document_too_large`, including `domain`, `bytes`, `limit`, and a `remedy`. No fact is silently deleted and no automatic LLM summarization or rewrite is triggered.
- The global profile includes `identity`, `protocol`, `boundaries`, `bond`, `preferences`, and `summary`. All are protected from optional-key trimming.
- If a caller-provided `maxBytes` cannot hold the complete profile/binding, `persona_load` returns `budget_too_small` with `requestedMaxBytes`, effective `maxBytes`, `capped`, and `minimumBytes`.

## 3. Pagination contract

- History pagination uses `item_key > cursor ORDER BY item_key LIMIT limit+1`; no `COUNT(*)`, no full-table scan.
- Every non-null continuation is `h1.*`; cursors are bound to persona ID and collection kind, and cross-kind/cross-persona cursors fail as `stale_cursor`.
- `finalizeBudget` validates the final serialized envelope after cursor and budget fields are set.
- `read` is protected on Persona history pages; if a generic payload drops `read`, any `history.bounded` claim is withdrawn and `readOmitted: true` is emitted.
- A page in which the first record cannot fit fails explicitly with `reason: 'single_item_too_large'`; an unresumable empty page is never returned.

## 4. Lifecycle semantics

- Global Persona keeps its independent revision, CAS guard, request fingerprint, idempotency namespace, and `persistentAcrossWorldlines: true`.
- Campaign Binding authority remains separate; the default response does not merge binding fields into the global core.
- `part` remains available for exact reads but is not a required cold-start step.

## 5. Fixture governance

- `tests/fixtures/r1550-persona.json` is now a structurally and byte-size equivalent synthetic fixture (`2750` B profile, `5793` B binding). It contains no real player interaction, private profile text, asset filename/hash, or source path.
- Real R1550 data remains available only through the ignored local path `deploy/data/private/r1550-persona.json` for private real-scale regression. The test suite uses it only when present; no test is skipped when it is absent.
- Historical exposure is documented in `reports/noa-adapt-003a-persona-lifecycle-report.md`. Git history was not rewritten and no force push was performed.
