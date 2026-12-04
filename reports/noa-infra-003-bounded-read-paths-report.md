# INFRA-003 bounded read-path repair report

Commit: `b320a7cbabfa773e5474892726149e4fae335290` (`b320a7c`)
Base: `dfe2e83` / `4e328f9`
Scope: bounded local repair only. No re-import, no hosted QA, no production finalize, no unfreeze, no Phase E/F acceptance claim.

## Confirmed problems and resolution

| Reported problem | Resolution |
| --- | --- |
| Checkpoint chunk reads bypass the budget proxy | All verification reads now go through one `withRowBudget()` handle. `all`, `first` and `raw` are counted; `batch`/`exec` reads are rejected. `readCheckpointDelta` receives the budgeted handle on the checkpoint path. A 300-chunk checkpoint now returns `recovery_verify_row_budget` instead of silently expanding outside the budget; a 2-chunk checkpoint verifies with `rowsRead >= chunkRows + 3`. |
| Business state over-budget errors are swallowed and the segment is marked complete | `domain:persona`, `business:working` and `business:state` rethrow `VerifyRowBudgetError` through `rethrowBudget()`. A synthetic 300-row state component page returns `ok:false / recovery_verify_row_budget` and writes no `noa_recovery_verify` row. |
| Full index and task arrays are unbounded in memory and cursor state | `stateFromComponents` uses keyset component/collection pages instead of `LIMIT 100000`. `domain:campaigns` and `business:state` stream `stableStringify` output with SHA-256 state, no `tasks`/`docOrders`/full state object. Events, receipts, checkpoints and WITHOUT ROWID tables use a D1 scratch table (`noa_recovery_verify_sort`) with bounded run collection, pairwise merge, and bounded ordered hashing using the original `localeCompare` comparator. Cursor state for every segment is <10 KB in the R1550 run. |
| Test evidence needs convergence | Replaced D1 reopen with two independent Node CLI processes separated by an HTTP server restart and D1 file reopen; replaced stale-write injection with two concurrent `recoveryVerify` calls held at a real `db.batch` barrier and resolved by expected-state CAS; CLI records every call's `segment`/`rowsRead`/`rowBudget` in `samples`, not just a single peak. |

## Local evidence

- Targeted suite: `node --test tests/noa-infra-003.test.ts` — 13/13 pass.
- Full suite: 196 pass, 0 fail, 0 skipped.
- Gate (`NOA_GATE_COMMIT=<full hash>`): `tests=true`, `skipped=true`, `build=true`, `boundary=true`, `typecheck=true`, `commitMatch=true`; `smoke=false` (pre-existing Phase D / NOA-ADAPT-002 contract drift: `persona_load`, archive metadata, `state_read` budget). `worktreeClean=false` only because unrelated untracked RPG-03B/Phase-D review files remain in the tree; none were touched.
- Real R1550 local Machine API run: 38/38 segments, 443 checks, 1281 verify calls covering all 38 segments, `rowBudget=256`, `maxRowsRead=252`, 155,648 total materialized rows across all calls, every `sample.rowsRead <= sample.rowBudget`. Final authority: `target=v3`, `frozen=1`, generation `b61885ba-02f6-4f0e-aa54-79570d544411` — unchanged from the accepted baseline.
- Cross-process test: process #1 `--max-pages 3` returns `PARTIAL` with no authority pointer; server and D1 handle are then restarted; process #2 completes verification and finalize.
- Concurrency test: two simultaneous verify calls produce exactly one CAS winner and one `recovery_verify_conflict`; cursor advances once.
- Cursor audit: no persisted `tasks`, `docOrders`, `docJobs`, `campaignOrder` or `campaigns` arrays in any of the 38 segment rows; persisted `order`/`keys` arrays, where present, are bounded.

## Verdict

**GO WITH LIMITATIONS** for this bounded local engineering repair. P0-A is not overturned: the freeze boundary, generation, artifact hashes and authority pointer remain unchanged. Hosted QA, formal Phase E/F acceptance, deployment and any production recovery/finalize remain unverified and are explicitly out of scope.
