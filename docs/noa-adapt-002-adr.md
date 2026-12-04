# NOA-ADAPT-002 Architecture Decision Records (Phase A)

Decisions are proposed in Phase A. Status `PROPOSED` means implementation requires the blocking QA/environment decision and, where noted, separate adjudication. Nothing here authorizes writing to INFRA-001.

## ADR-001 — Single source of truth for tool contracts
- Context: registry advertises params that V3 handlers ignore (`paths`, `maxBytes` on 7 tools, `viewer` on traverse, `expectedRevision` on entity/episode revise); Sites schema is stricter (`additionalProperties:false`) than registry validation (`true`).
- Decision: `packages/core/mcp-registry.ts` becomes the only declaration of names, aliases, schemas, scope and error semantics. Every declared param must have an executed path; consumed undeclared params become declared or rejected. Add automated registry/handler parity tests.
- Consequences: Removes silent projection/cursor/policy gaps; may require deprecating `fields` in favor of `paths` with an explicit compatibility window.
- Status: PROPOSED.

## ADR-002 — Typed error vocabulary with compatibility aliases
- Context: required codes such as `unsupported_section`, `scope_mismatch`, `permission_denied`, `budget_too_small` are absent; `response_too_large`/`state_budget_exceeded`/`gm_forbidden` are inconsistent between Node and Sites paths.
- Decision: Adopt the task's vocabulary as canonical; map existing codes as aliases in one documented table; never degrade an unknown section/path/scope into a full read.
- Consequences: Error-shape regression tests required; clients must be updated via Bootstrap/tool descriptions.
- Status: PROPOSED.

## ADR-003 — Adapter over existing V3 primitives, no new storage engine
- Context: `stateReadV3`, `bootstrapV3`, `openV2`, and `repo.read` materialize full state before projection.
- Decision: Introduce a logical Discover/Resolve/Read/Recall layer over `readComponent`, `readDoc`, `readIndex`, `readCollection` and existing indexes. Reject full-state fallback for ordinary GM reads.
- Consequences: Requires query-shape changes in hot paths; bounded reads become the default, with legacy full read available only to explicitly authorized maintenance operations.
- Status: PROPOSED.

## ADR-004 — Budgets measured on final UTF-8 JSON `data`
- Context: V2 compares UTF-8 bytes against `maxChars`; V3 budgets only two tools and only after full materialization; `budget_too_small` and `rows_read` are absent.
- Decision: Reuse `packages/server/read-budget.ts` semantics in the production Sites/V3 path: server caps (5000/2000/4000/4000/8000/4000 B), caller may only shrink, early query bounds plus final byte measurement, explicit `truncated`/`omitted`/`nextCursor`/`dataBytes`, `budget_too_small` when minimum legal data does not fit.
- Consequences: Requires instrumentation and tests for mixed CJK/Emoji/long/nested data and 1x/5x/10x growth; any budget increase needs measured evidence and a new ADR.
- Status: PROPOSED.

## ADR-005 — Full scope on every authoritative operation
- Context: V3 `noa_v3_tx` keys omit campaign, receipts/JOINs omit scope, `restoreCheckpointV3` selects an arbitrary worldline, graph traverse ignores cognitive filters.
- Decision: Scope tuple `[owner, persona?, campaign, worldline, family, entity]` applies to reads, writes, JOINs, backfills, idempotency and reference resolution. Prefer namespaced composed keys over adding columns; if `campaign_id` must be added to `noa_v3_tx`, require separate adjudication.
- Consequences: Old idempotency keys may need a compatibility mapping; cross-scope fixtures become mandatory regression tests.
- Status: PROPOSED — schema change requires adjudication.

## ADR-006 — Matrix-driven default-deny authority
- Context: `authority-matrix.js` is metadata only; runtime uses tool-name blacklists; `archive_import` can publish `frozen:false`; `archive_export` writes while declared read-only.
- Decision: Evaluate the matrix at dispatch for every tool with authority/frozen/recovery state. Unknown or unlisted tools are denied. Recovery control plane remains a separate authenticated state machine. Materializing archive export is split into an authorized materialization phase and a read-only download phase (or explicitly authorized as a write).
- Consequences: Broad regression coverage needed; legacy tools not in the matrix stop working until explicitly classified.
- Status: PROPOSED — archive/freeze semantics require adjudication.

## ADR-007 — Persona independence and bounded core
- Context: Persona namespace and campaign binding exist, but no L0/Mandatory Core model, no persona write tool with CAS, no bounded `persona_load`, and no explicit Persona Restore.
- Decision: Keep Persona Domain separate from World Domain; express L0–L3 and Mandatory Core via existing document/component metadata; persona revision and idempotency are independent; `persona_load` returns bounded core + references; Persona Restore is explicitly refused until implemented with full Manifest coverage.
- Consequences: No new persona database; GM06/GM10 scale evidence required; GM02 `quantity=8` stays a test assertion derived from backup Ground Truth, never a code default.
- Status: PROPOSED.

## ADR-008 — Recall determinism before advanced retrieval
- Context: V3 recall is LIKE + 320-char snippets with an unscoped JOIN and unordered fallback scan; no alias/entity-event index; `sourceRef` absent.
- Decision: First fix scope, deterministic cursors, provenance and exact continuation using existing indexes. Add bounded alias/entity-event indexes only if Ground Truth shows they are insufficient. No FTS/embedding/vector dependency by default.
- Consequences: Some historical queries may remain BLOCKED until Ground Truth is established; keyword miss is never reported as absence of fact.
- Status: PROPOSED.

## ADR-009 — Independent QA only; recovery instance is read-only for this task
- Context: No independent hosted D1/endpoint/auth is present; QA-prefixed in-instance namespaces are not independent.
- Decision: All Hosted QA, write tests, Golden QA, and GM-client validation run in a separately provisioned environment from a verified copy. INFRA-001 receives no writes, no re-import, no unfreeze, no persona changes.
- Consequences: Task 8 and GM01–GM16 are BLOCKED until provisioning and authorization; local tests cannot substitute.
- Status: BLOCKED — requires user/QA authorization.

## ADR-010 — Release authority
- Context: WorkBuddy implements and tests but cannot independently accept its own work.
- Decision: Final status may only be NO-GO or GO Candidate — Awaiting Independent Acceptance. Production cutover, authority switch, and unfreeze require explicit user approval and an independent reviewer.
- Consequences: No self-approved GO; rollback and cutover plans are deliverables, not executed actions.
- Status: ADOPTED.
