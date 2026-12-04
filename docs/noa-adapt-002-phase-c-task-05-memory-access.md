# Phase C · Task 5 — Memory Access Adapter

Status: local implementation complete; Hosted QA NOT VERIFIED.
Scope: Task 5 only. No deployment, no INFRA-001/V2/DEMO writes, no Hosted QA.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R5.1 keyword miss is not absence | `memory_recall` returns `coverage.keywordMiss` and a note stating that a keyword miss is not proof that historical fact is absent. |
| R5.2 exact ID / name / alias / event resolution | Exact IDs resolve through scoped `readDoc`; names and aliases use new `memory.alias` component indexes; `sourceEventId` uses new `memory.event` indexes. Duplicate aliases include the memory id in the index key and never overwrite one another. |
| R5.3 provenance and continuation | Every hit has `sourceRef` (tool, scope, kind, id, family, `sourceEventId`, revision), `eventRef`, `match`/`hitReason`, and `resolvedEntities`; `sourceRefs` mirrors the returned page. |
| R5.4 reuse indexes, bounded LIKE fallback | Tier/known/edge/adjacency indexes remain the primary path. `body LIKE` is retained only as a bounded, labelled `bounded-LIKE` compatibility path. |
| R5.5 stable cursor | Recall returns an opaque `recall-v1` cursor bound to campaign, worldline, query hash and `memoryRevision`. Reusing it after a memory write returns `stale_cursor`; malformed tokens return `invalid_cursor`. Numeric legacy cursors remain accepted for compatibility and are labelled `legacy-offset`. |

## 2. Files changed

- `apps/sites/src/storage-v3.js` — alias/event index maintenance in migration, record and revise; deterministic recall resolution, provenance, coverage and cursor.
- `packages/core/mcp-registry.ts` — `memory_recall.cursor` accepts integer or opaque string.
- `tests/noa-adapt-002-phase-c-task5-memory.test.ts` — focused suite.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task5-memory.test.ts` | 4/4 passed |
| `npm test` | 146/146 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 145 files, root SHA-256 `3f992c4079523309aecea13927db009e738ee94c8c4c684ae9e2fc35fdd73e43` |

The focused suite covers alias and event resolution, provenance/sourceRefs, deterministic page continuation, stale cursor after a write, keyword-miss coverage, and labelled bounded LIKE fallback.

## 4. Permissions / scope / idempotency

- All resolution queries bind owner/campaign/worldline; no global alias table.
- Hidden endpoints are still filtered by Task 4 cognition checks before a hit is emitted.
- Recall is read-only; no idempotency key or revision is consumed.
- Index maintenance is part of the existing atomic memory-write/revise batch; superseded rows lose alias/event indexes in the same transaction.
- Cursor state is read-only and contains no secret or state body.

## 5. Residual risks

- Existing pre-migration rows receive alias/event indexes only when migrated or revised; this task does not backfill production data.
- The bounded LIKE compatibility path remains for text not represented in aliases/attributes indexes; it is explicitly labelled.
- Ground Truth G02–G07/G09 and real D1 query plans remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 5 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
