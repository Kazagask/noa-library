# NOA-ADAPT-002 Requirements

Status: Phase A baseline. Evidence: `docs/noa-adapt-002-phase-a.md`. Requirement IDs are stable for tracing to design, ADRs, tests, and acceptance reports.

## R1 — Protocol compatibility (Task 1, P0)
- R1.1 Registry declaration, schema validation, handler consumption, and response shape must agree for every tool in `packages/core/mcp-registry.ts`.
- R1.2 Read tools must honor `campaignId`, `worldlineId`, `viewer`, `section`/`domain`, `paths`/`fields`, `limit`, `cursor`, `maxBytes`, `sourceRef` where applicable; write tools must honor `expectedRevision`, `idempotencyKey`, `sourceRef`, `transactionScope`.
- R1.3 Unknown `section`, invalid path, or invalid scope must produce a typed error; never a full-state read.
- R1.4 Error vocabulary must expose stable machine codes: `invalid_arguments`, `unsupported_section`, `unsupported_operation`, `scope_mismatch`, `permission_denied`, `revision_conflict`, `idempotency_conflict`, `legacy_idempotency_unverifiable`, `invalid_cursor`, `stale_cursor`, `budget_too_small`, `authority_frozen`, `recovery_in_progress`. Existing equivalents may be aliased but must be documented once.
- Acceptance: P01, P02; registry/handler parity automation.

## R2 — GM information access (Task 2, P0)
- R2.1 Discover / Resolve / Read / Recall are logical capabilities; no new MCP tool is required unless justified by an ADR.
- R2.2 Default reads must not call `stateFromComponents`, `openV2`, or `repo.read` before section/object selection.
- R2.3 Exact reads must use `readComponent`/`readDoc`/`readIndex`; collections must use cursor pagination; multi-component reads must be bounded by object count and bytes.
- R2.4 Generic business views must be expressed via existing schema/manifest/template metadata; no `doupo`/`SAVE-481`/NOA-specific branch in the kernel or adapter.
- R2.5 Current State / Current Knowledge / Historical Fact / Narrative Memory must remain distinct; historical text must not overwrite current authority.
- Acceptance: G01–G09, P05, and non-doupo synthetic template fixture.

## R3 — Bounded context & response budget (Task 3, P0)
- R3.1 UTF-8 JSON `data` bytes of the final serialized result must be measured, not estimated from characters or tokens.
- R3.2 Initial targets: bootstrap 5000 B, recover 2000 B, ordinary state 4000 B, persona 4000 B, batch 8000 B, recall 4000 B. Deviations require measured evidence and an ADR; no silent expansion.
- R3.3 Oversize must return `truncated`, `omitted`, `nextCursor`/precise continuation, and actual data bytes with structurally valid JSON; minimum legal result not fitting → `budget_too_small`.
- R3.4 No full-read-then-truncate, full-deserialize-then-page, or full-scan-then-limit. Bound D1 rows_read/rows_written, CPU, query/deserialization size, response bytes, P50/P95.
- Acceptance: 1000/2000/4000/8000 B, sub-minimum budget, 1x/5x/10x growth, mixed CJK/Emoji/long/nested fixtures.

## R4 — Scope, cognition & authority isolation (Task 4, P0)
- R4.1 Every read, write, JOIN, index backfill, idempotency check and reference resolution must use full scope: owner/persona/campaign/worldline/family/entity.
- R4.2 Fix: document-index JOIN family/scope; receipt scope; `session_recover` recent receipt scope; idempotency campaign isolation; graph adjacency cognitive/time filters; restore revision worldline binding.
- R4.3 Default viewer follows the formal protocol; `viewer=gm` must not self-elevate; GM narrative access does not grant player-character knowledge.
- R4.4 Graph queries must apply `knownBy`, viewer, validity window, superseded/revoked status, belief-vs-fact, and campaign/worldline scope; bound nodes/edges/depth and underlying reads.
- Acceptance: P07–P11, adversarial fixtures with identical IDs across campaigns/worldlines/families and distinct viewers.

## R5 — Memory access, recall & provenance (Task 5, P1; Golden QA blocking)
- R5.1 Keyword miss must not be reported as absence of historical fact.
- R5.2 Resolve exact ID, canonical name, alias, role title, entity/event, document/episode/receipt via scoped, sourced data; no SAVE-481 alias hardcoding.
- R5.3 Recall results include `resolvedEntities`, `sourceRefs`, temporal/event order, hit reason, cognitive permission, query coverage, and more-results marker; exact continuation to original evidence.
- R5.4 Reuse memory order/component/adjacency/document indexes; add deterministic alias/entity-event indexes only with bounded, resumable, idempotent, verifiable builds; LIKE remains a bounded compatibility path only.
- R5.5 Stable cursor bound to scope, condition, ordering, and revision/snapshot; no offset over unordered rows.
- Acceptance: P12–P14, G02–G07, G09, with independently established Ground Truth.

## R6 — Transaction safety, freeze & restore (Task 6, P0)
- R6.1 Preserve event fingerprint, owner-head CAS, atomic D1 batch, RNG cursor validation/consumption, receipts.
- R6.2 Every authoritative write declares full scope, expected revision, idempotency key, request fingerprint, source, atomic boundary, retry semantics. Same key + same fingerprint returns the original result; same key + different fingerprint is rejected; stale revision is rejected.
- R6.3 Ordinary narrative cannot directly change authoritative resources, combat results, skills/items, life/death, cognitive permission, persona identity/ledger.
- R6.4 Frozen authority uses a generic default-deny matrix covering all authority writes and materializing exports; read-only calls have no implicit writes; recovery control plane uses its own authorization and state machine.
- R6.5 State Restore, Worldline Fork, Disaster Recovery are distinct; unsupported fork must be explicitly refused; partial restore must be refused; checkpoint is scoped, revision-bound, integrity-checked, safely retryable, invisible until complete, and never overwrites Persona Domain.
- R6.6 Archive materialization/download split or explicit authorization; no full event/transaction body parse for paged results; bounded manifest build.
- Acceptance: W01–W12; no writes to INFRA-001.

## R7 — Independent QA & observability (Task 7, P0)
- R7.1 Independent D1, endpoint, auth, authority pointer, persona, environment label, verified copy; no production persona as writable QA persona; no QA→production sedimentation.
- R7.2 Three layers: Local, Hosted QA, real ChatGPT GM client; local tests cannot substitute.
- R7.3 Log tool name, trace ID, authority, scope, revision, response bytes, D1 rows, CPU, P50/P95, truncation, error code — without secrets or sensitive state bodies.
- R7.4 Initial targets: bootstrap ≤3 calls, current state 1 call, history ≤2, complex ≤4; server P95 ≤300/1000/2000 ms by scenario; separate server/network/model time.
- Acceptance: Hosted QA report + real GM client transcript. BLOCKED until environment exists.

## R8 — Golden QA & release acceptance (Task 8, P0)
- R8.1 G01–G09 each with Ground Truth, actual calls/results, authority or historical evidence, revision, call count, response bytes, PASS/PARTIAL/FAIL/BLOCKED.
- R8.2 P01–P15 protocol regressions and W01–W12 write regressions on independent QA only.
- R8.3 At least one non-doupo synthetic template with custom properties/components/relations/research/tasks/time system/persona and cross-scope isolation.
- R8.4 Release gate: all 12 conditions in Task 8.5; final status is NO-GO or GO Candidate — Awaiting Independent Acceptance; WorkBuddy cannot self-approve production cutover.

## R9 — GM persona lifecycle (Task 9, P0/P1)
- R9.1 Persona Domain, World Domain, Persona-World Binding are logically distinct; campaign/worldline switch, character death, and worldline checkpoint restore do not reset global persona; persona does not inherit world permissions.
- R9.2 Identity / Protocol / Preference / Bond / Inventory / Episode / Artifact / Summary are distinct; history and summaries never overwrite authority, ledger, or permissions.
- R9.3 L0/L1/L2/L3 logical layers; Mandatory Core cannot be silently trimmed; `budget_too_small` with minimum required bytes when it does not fit.
- R9.4 `persona_load` exact subcomponent reads, bonds, ledger, recall, collection paging, asset references; maxBytes honored; history growth does not increase default read/scan size.
- R9.5 Persona changes use independent persona revision, CAS, idempotency namespace `owner/persona/personaId/idempotencyKey`, fingerprint, source, authorization, freeze protection; cross-domain resource transfer refused until atomic/reversible.
- R9.6 GM01–GM16, with GM02 (`quantity=8`) verified from `backups/R1550/**` before use; GM06/GM10 record bytes, rows_read, CPU, history bodies read, P50/P95; no full-history-read-then-truncate.
- R9.7 P1 capabilities required by GM01–GM16 cannot be deferred.

## Release verdict rule
PASS / PARTIAL / FAIL / BLOCKED / NOT VERIFIED per task; final status only NO-GO or GO Candidate — Awaiting Independent Acceptance.
