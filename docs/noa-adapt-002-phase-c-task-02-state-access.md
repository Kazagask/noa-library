# Phase C · Task 2 — State Access Adapter

Status: local implementation complete; Hosted QA NOT VERIFIED.
Scope: Task 2 only. No deployment, no INFRA-001/V2/DEMO writes, no Hosted QA.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R2.1 Discover/Resolve/Read are logical capabilities | `state_read` section `discover` returns scope revision, built-in sections, component types, collections and document families from metadata/count queries. No world body is selected. |
| R2.2 no full-state materialization before section selection | `stateReadV3` delegates every named section to `apps/sites/src/state-access.js`. `stateFromComponents` is only called for the explicit unqualified state envelope. |
| R2.3 exact reads use existing primitives | `readStateSection` uses `readComponent` for clock/party/settlementLedger, `readCollection` for inventory/quests/resources/flags, and document reads for working/manifest sections. Generic component sections use `readComponents` with `LIMIT`. |
| R2.4 generic business views | Generic `componentType` sections are returned as bounded `items` with `entityId/key/value/revision`; no world-specific branch in the adapter. |
| R2.5 separation | Current state comes from component/collection primitives; manifest/working documents remain separate; no historical narrative is promoted into authority. |
| Scope/cognition | Every adapter query binds `owner_id`, `campaign_id`, `worldline_id`; no cross-worldline read path was added. |

## 2. Files changed

- `apps/sites/src/state-access.js` — new adapter with discovery, exact component, collection paging, working/manifest reads, generic component sections.
- `apps/sites/src/storage-v3.js` — `stateReadV3` delegates named sections; full state only for the explicit envelope; section metadata preserved.
- `tests/noa-adapt-002-phase-c-task2-state-access.test.ts` — focused adapter suite.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task2-state-access.test.ts` | 5/5 passed |
| `npm test` | 133/133 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 141 files, root SHA-256 `b7ac2072bc4ff24a48b71db2d96f4107dc4eaab5874e2ba77e193f171db394a5` |

The focused suite deliberately corrupts `inventory@shape` and then reads `section:'clock'`; the clock read succeeds while an unqualified full-state read rejects, proving the section path no longer reconstructs unrelated shards.

## 4. Permissions / scope / errors

- All adapter queries bind full owner/campaign/worldline scope.
- Unknown or absent sections return `unsupported_section`; no full-state fallback.
- Collection reads use `limit + 1` and return `nextCursor`; no offset scan.
- `paths` project only the selected section body; unknown paths return `invalid_arguments`.
- `clock` keeps the legacy closed envelope for client compatibility; other sections expose `meta.source` and `meta.rowsRead`.
- No write, idempotency, revision, freeze or recovery semantics changed.

## 5. Residual risks

- The unqualified full-state read still materializes state for compatibility; it is explicit, not the default for section reads.
- Working-document sections still read the whole working document; it is a single bounded document, not the full world.
- Hosted D1 query plans, real component distributions, G01/G05 and P05 remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 2 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
