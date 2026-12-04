# Phase C · Task 8 — Release Acceptance Automation

Status: local automation preparation complete; Hosted/Golden QA **BLOCKED / NOT VERIFIED**.
Scope: Task 8 only. No deployment, no Hosted QA, no INFRA-001/V2/DEMO writes.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R8.1 auditable case structure | `scripts/phase-c-acceptance.mjs` emits `phase-c-acceptance-v1` with per-case id/area/description/verdict/evidence/duration, environment label, summary and explicit release status. |
| R8.2 protocol/write regressions | Local P01–P15 and W01/W09/W11 probes run against the real Worker + temporary D1; Golden G01–G09 are emitted as `BLOCKED` with a Ground Truth reason. |
| R8.3 synthetic non-doupo coverage | Uses `initialVault` and synthetic entities/relations across `demo` and `OTHER`; no doupo-specific branch. |
| R8.4 release gate | Report always states `NO-GO — Awaiting Independent Acceptance` and `BLOCKED — independent QA environment and authorization required`. It cannot self-approve Hosted or production. |

## 2. Files changed

- `scripts/phase-c-acceptance.mjs` — local acceptance harness.
- `package.json` — `accept:phase-c` script.
- `apps/sites/src/storage-v3.js` / `apps/sites/src/archive-stream.js` — archive integrity IDs are now scope-qualified (`campaign/worldline/id`) for entities, relations, episodes and events. The harness exposed that identical IDs across campaigns were collapsed by the old global ID set.
- `tests/noa-adapt-002-phase-c-task8-acceptance.test.ts` — harness structure/repeatability suite.
- `reports/phase-c-local-acceptance.json` — generated local evidence snapshot.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node scripts/phase-c-acceptance.mjs --out=reports/phase-c-local-acceptance.json` | 18 PASS, 0 FAIL, 9 BLOCKED |
| `node --test tests/noa-adapt-002-phase-c-task8-acceptance.test.ts` | 2/2 passed |
| `npm test` | 155/155 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 150 files, root SHA-256 `bef7b475f93bfc17b93f09fa86ca17f1ec5d85c429bc771e0e7d2e405ce7bac0` |

The two-run repeatability test compares case IDs and verdicts, not timestamps/durations. Golden cases remain BLOCKED; local results are not described as Hosted D1 acceptance.

## 4. Evidence / isolation

- P01/P02 protocol rejection; P03/P04 UTF-8 budgets; P05 exact clock; P06 persona bound; P07 GM self-elevation; P08 hidden endpoint; P09 expired relation; P10 cross-campaign isolation; P11 no implicit worldline; P12/P13/P14 recall cursor/provenance/keyword-miss; P15 archive header; W01 fingerprint conflict; W09 checkpoint replay; W11 frozen write.
- Archive integrity now distinguishes the same ID in different campaigns/worldlines, preventing false archive completeness failures.
- No production endpoint, authority pointer or formal archive was touched.

## 5. Residual risks

- Golden G01–G09 require independently established Ground Truth and a Hosted QA environment; they remain **BLOCKED**.
- P06 currently passes on the synthetic persona fixture; Task 9 will add the full bounded persona model and scale tests.
- Real D1 latency/rows_read, P50/P95 and ChatGPT GM client transcript remain **NOT VERIFIED**.

## 6. Commit

Task 8 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
