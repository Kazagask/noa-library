# Phase C · Task 1 — MCP Protocol Consistency

Status: local implementation complete; Hosted QA NOT VERIFIED.
Scope: Task 1 only. No deployment, no INFRA-001/V2/DEMO writes, no Hosted QA, no Phase D.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R1.1 registry/handler parity | `packages/core/mcp-registry.ts` remains the single declaration; Sites `tools/list` is generated from it. New parity test checks every Sites registry alias appears in `tools/list`, every `tools/list` schema is `additionalProperties:false`, and registry schemas reject undeclared arguments. |
| R1.2 declared params are consumed | Added missing consumed fields: `fields` (compatibility alias for `paths`) and `limit` on `state.read`; `asOf` on `memory.traverse` and `memory.recall`; `limit` on `session.bootstrap`; `parentId` on `save.checkpoint`; `title`/`at`/`turn`/`knownBy` on `memory.summarize`; `campaignId`/`part`/`cursor`/`limit` on `persona.load`. `fields` is a documented compatibility alias; supplying both `paths` and `fields` is rejected. |
| R1.3 unknown section / invalid path fails | V3 `stateReadV3` validates `section` against the explicit state-section catalog and returns `unsupported_section`; it no longer falls through to full state. Projection rejects unknown paths with `invalid_arguments` and `details.missing`. |
| R1.4 stable error vocabulary | New `packages/core/error-vocabulary.ts` defines canonical codes and a one-entry-per-alias table (`response_too_large`/`state_budget_exceeded` → `budget_too_small`, `gm_forbidden`/`forbidden` → `permission_denied`, `section_not_found`/`invalid_section` → `unsupported_section`, `explicit_scope_required` → `invalid_arguments`). |
| Node + Sites consistency | Node `handleJsonRpc` now validates the generated `MCP_TOOLS` schema before dispatch; registered Node tools also declare `additionalProperties:false`. |

## 2. Files changed

- `packages/core/mcp-registry.ts` — strict registry validation; consumed schema fields.
- `packages/core/error-vocabulary.ts` — new canonical code/alias module.
- `packages/server/mcp-tools.ts` — strict Node transport validation and schema.
- `apps/sites/src/storage-v3.js` — unknown-section rejection, `paths`/`fields` projection, array paging primitives.
- `tests/noa-adapt-002-phase-c-task1-protocol.test.ts` — new focused suite.

## 3. Tests and actual results

Commands run from the repository root on 2026-11-29:

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task1-protocol.test.ts` | 6/6 passed |
| `npm test` | 128/128 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 139 files, root SHA-256 `cbd1f1858681fe14f6bddc13520141348a2b3a8742303934d3ac04544a6e5914` |

Failure observed during development: `fields:['clock']` initially projected the envelope instead of `state`; fixed by projecting the selected `state` member. Final focused and full runs are green.

## 4. Security / boundary evidence

- Unknown parameters are rejected before dispatch on both Sites and Node paths.
- Unknown V3 sections return `unsupported_section` and no full state body.
- `paths` + `fields` together are rejected; unknown paths return `invalid_arguments`.
- No write path, idempotency key, revision, freeze or scope semantics were relaxed.
- No INFRA-001, legacy V2, DEMO, recovery session, formal archive or Hosted environment was touched.

## 5. Compatibility and residual risks

- `fields` remains accepted as a compatibility alias; `paths` is the preferred name. Clients sending both must pick one.
- The V3 state-section catalog is explicit; generic business sections will be served by the Task 2 state adapter, not by a full-state fallback.
- Node transport now rejects undeclared arguments; callers relying on silently ignored extras will receive `invalid_arguments`.
- Hosted D1/Worker behavior, real ChatGPT client behavior, and P01/P02 on an independent QA environment remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 1 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
