# NOA-ADAPT-002 Implementation Task Breakdown (Phase A)

Dependencies are strict: no authoritative write test starts until the QA environment decision is resolved (ADR-009). Items marked `BLOCKED` cannot be executed in the current workspace.

## Phase A — Baseline & Contract (complete, report only)
| ID | Deliverable | Status |
| --- | --- | --- |
| A1 | Source vs `ecc3c82` diff | complete — zero drift |
| A2 | Read-only recovery baseline re-verification | complete locally; hosted NOT VERIFIED |
| A3 | Nine-task status map | complete — `docs/noa-adapt-002-phase-a.md` §3 |
| A4 | Capabilities / gaps / defects | complete — §4 |
| A5 | Requirements / Design / ADR / breakdown | complete — this document set |
| A6 | Independent QA plan | complete — blocked on provisioning |
| A7 | Schema / index impact | complete — no minimum P0/B schema change |
| A8 | Blockers | complete — phase-a §9 |

## Phase B — Authority Safety (P0)
| ID | Work | Depends on | Acceptance |
| --- | --- | --- | --- |
| B1 | Scope tuple in all V3 reads/writes/JOINs; fix memory-recall JOIN (`storage-v3.js:906-910`) | A, ADR-005 | P10/P11 fixtures |
| B2 | Receipt + `session_recover` + `eventReceipt` campaign scope; composed idempotency keys | B1 | P10/P11; W01–W05 |
| B3 | Graph visibility filter (`knownBy`/viewer/time/status/belief); superseded rows removed from active queries | B1, ADR-005 | P08/P09 |
| B4 | Viewer resolution from formal protocol; `viewer=gm` self-elevation denied in V3 | B3 | P07/P08 |
| B5 | Fingerprint + expectedRevision + idem checks for 6 writers; stale revision rejection | A, ADR-006 | W01–W05, W08 |
| B6 | Generic default-deny authority matrix; freeze coverage incl. archive/persona/checkpoint/restore/index writes | B5, ADR-006 | W11; matrix test |
| B7 | Checkpoint atomic batch + CAS; restore scope binding + head CAS; explicit fork refusal | B5, B6 | W09/W10 |
| B8 | Persona authority model: domain/binding/revision/CAS/idempotency/freeze; no narrative self-modification | B5, B6, ADR-007 | GM03–GM05, GM08, GM13, GM14 |
| B9 | Archive materialization/download split; bounded manifest generation | B6, adjudication | P15; W12 |
| B10 | Archive / disaster-recovery coverage of persona + bindings | B8, B9 | GM15 |

## Phase C — Bounded Information Access (P0)
| ID | Work | Depends on | Acceptance |
| --- | --- | --- | --- |
| C1 | Registry/handler parity tests; declare consumed params; reject unknown sections | B, ADR-001/002 | P01/P02 |
| C2 | Typed error vocabulary and alias table across Node + Sites paths | C1 | P02 |
| C3 | State Access Adapter over existing primitives; remove full-state fallback for GM reads | C1, ADR-003 | P05; G01 |
| C4 | Generic view metadata from world templates; non-doupo synthetic fixture | C3 | §8.4 fixture |
| C5 | Budget caps + early query bounds + final UTF-8 measurement + continuation | C3, ADR-004 | P03/P04; 1000–8000 B, 1x/5x/10x |
| C6 | Persona bounded core / exact subcomponent reads / ledger / collection paging | B8, C3, C5, ADR-007 | P06; GM01/GM02/GM06/GM10/GM11/GM12 |
| C7 | Cross-domain Current State / Knowledge / Historical Fact / Narrative Memory separation | C3, C4 | G01–G09 |
| C8 | Bootstrap/tool descriptions updated (discover, precise read, paging, budget, absence vs denial) | C1–C7 | real GM client bootstrap |

## Phase D — Recall & Historical Access (P1, Golden QA blocking)
| ID | Work | Depends on | Acceptance |
| --- | --- | --- | --- |
| D1 | Establish Ground Truth for G01–G09 in an independent QA copy (no invented data) | QA env | G01–G09 |
| D2 | Scoped alias/name/ID/entity-event resolution with source and scope | B1, C3, ADR-008 | G02–G07, G09 |
| D3 | Deterministic recall cursors + stable ordering + coverage/more marker | D2, C5 | P12/P13/P14 |
| D4 | `sourceRef`/`resolvedEntities`/hit reason/cognitive permission; exact continuation | D2, D3 | P14 |
| D5 | Bounded alias/entity-event indexes only if D1–D4 insufficient; resumable/idempotent | D4, adjudication | G05/G08 |
| D6 | Persona history recall and precise evidence access | C6, D2–D4 | GM07 |

## Phase E — Hosted QA (P0, BLOCKED)
| ID | Work | Depends on | Acceptance |
| --- | --- | --- | --- |
| E1 | Provision independent QA D1/endpoint/auth/persona; verify restored copy | user authorization | environment attestation |
| E2 | Real D1 + Worker + MCP protocol/growth/concurrency/failure-injection runs | C, D, E1 | P01–P15, W01–W12 |
| E3 | Checkpoint/Restore/Archive/Disaster Recovery on QA only | B7, B9, B10, E1 | W09/W10, GM15 |
| E4 | Golden QA G01–G09 with Ground Truth, calls, bytes, revisions, verdicts | D1, E2 | all PASS or documented incident |
| E5 | Persona QA GM01–GM16 incl. 100/1000/10000 growth, no full-history scan | D6, E2 | GM01–GM16 |
| E6 | Real ChatGPT GM client multi-turn validation | E2–E5 | client transcript |
| E7 | Observability: rows_read, CPU, P50/P95, trace, bytes, error codes | C5, E1 | performance report |

## Phase F — Independent Review (P0)
| ID | Deliverable | Acceptance |
| --- | --- | --- |
| F1 | Evidence package (implementation, tests, Hosted QA, Golden QA, Persona QA, perf, baseline protection) | reviewer sign-off |
| F2 | Rollback and formal cutover plan | user approval |
| F3 | Verdict per task + final NO-GO / GO Candidate — Awaiting Independent Acceptance | no self-approved GO |

## Current blockers
1. QA environment provisioning and deployment authorization (ADR-009, Phase E).
2. Hosted live baseline read with authorized credentials; local snapshots disagree and are not Hosted QA evidence.
3. Canonical persona import source (`imports/persona/SAVE-481-persona.json`, formal blobs) unavailable locally.
4. Adjudication on `noa_v3_tx.campaign_id`, archive/freeze semantics, restore CAS, and any destructive schema change.
