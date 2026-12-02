# NOA-ADAPT-003A — Persona Lifecycle & Contract Hardening Report

Local engineering increment only. No deployment, hosted configuration change, Recovery, Unfreeze or switchover was performed.

## 1. Decision summary

- Locked deployable candidate SHA: `47320c73aa07edb6712de3dbefdfd1e5c61a495c`.
- Full local gate: **GO WITH LIMITATIONS**; `reports/local-gate.json` has `ok=true`, 8/8 checks true, 219/219 tests, 0 failures, 0 skipped, 38/38 smoke.
- Hosted deployment remains **HOLD**. Nothing in this report is hosted QA evidence.

## 2. Root cause and correction

ADAPT-003 treated Persona as a response-budget problem and moved the current campaign binding into a reference. NOA correctly reclassified Persona as bounded GM runtime configuration.

Corrections:

1. `SITE_READ_BUDGETS.persona` and the Node `READ_BUDGETS.persona` are now `16000` B. All other tool budgets are unchanged.
2. `persona_load()` now returns the complete current effective profile in one response: `identity`, `protocol`, `boundaries`, `bond`, `preferences`, `summary`. These keys are protected from optional trimming.
3. Explicit `campaignId` returns the complete current binding in a separate `persona_binding` domain, without merging it into the global core. `part:'binding'` is an explicit standalone read path.
4. Persona profile and binding documents have hard caps of `16000` B each (`PERSONA_DOCUMENT_LIMITS`). Oversize documents fail with `persona_document_too_large`, including `domain`, `bytes`, `limit`, and a remedy. No fact is silently deleted, and no LLM summary/rewrite is triggered.
5. Insufficient `maxBytes` fails with `budget_too_small`, including `requestedMaxBytes`, effective `maxBytes`, `capped`, and `minimumBytes`.
6. Independent revision, CAS guard, fingerprint, idempotency replay, frozen-authority rejection, and `persistentAcrossWorldlines: true` are preserved.

## 3. Persona History pagination hardening

- History remains in `noa_v3_collection_item` scopes `ledger`, `episodes`, `artifacts`; reads use `item_key > cursor ORDER BY item_key LIMIT limit+1`, with no `COUNT(*)` and no full scans.
- All non-null continuations are `h1.*` and are bound to persona ID plus collection kind.
- Final response bytes are validated after cursor and budget metadata are set.
- `read` is protected on Persona history pages. If a generic payload drops `read`, `history.bounded` is withdrawn and `readOmitted: true` is emitted.
- Metadata-only trimming leaves `items` intact; partial trimming updates `nextCursor`, `hasMore`, and `read.returned`.
- A first record that cannot fit fails with `reason: 'single_item_too_large'`; an unresumable empty page is never returned.
- Non-Persona tools keep the existing response-envelope reserve tolerance, so the RPG-03B recall response contracts did not regress.

## 4. Fixture governance and historical exposure

The public fixture `tests/fixtures/r1550-persona.json` now contains only synthetic data. It preserves the structure and exact boundary sizes: profile `2750` B, binding `5793` B. It contains no real persona prose, player interaction, private asset filename/hash, source path, bond description, or inventory text.

Historical exposure range:

- The real private fixture was introduced in commit `80dfd87` (`fix(mcp): restore bounded persona core and single registry schema`) and was included in the SSH-synced remote branch at `27da82d`.
- Exposure scope is therefore the public Git history of `feature/noa-infra-001` from `80dfd87` onward, including any clone, fork, CI checkout, or build artifact derived from those commits.
- The exposed content included the real Persona profile text, campaign-specific identity/voice/relationship/preferences/imported profile, player-facing speech examples, bond descriptions, item ledger entries, an asset filename and SHA-256, and source paths.
- Git history was **not** rewritten and no force push was performed. The new synthetic fixture supersedes the public working-tree copy but does not erase historical commits.
- Real R1550 data remains available only through the ignored local path `deploy/data/private/r1550-persona.json`. The suite runs a real-scale regression from that path when it exists and still passes without skipping when it does not.

## 5. Verification evidence

| Check | Result |
| --- | --- |
| Full gate | `ok=true`; tests, skipped, worktreeClean, commitMatch, smoke, build, boundary, typecheck all true |
| Tests | 219/219 pass, 0 fail, 0 skipped |
| ADAPT-003A lifecycle suite | 10/10 pass |
| ADAPT-003 regression suite | 5/5 pass |
| Persona/budget existing suites | 24/24 pass |
| RPG-03B remediation suite | 14/14 pass |
| Smoke | 38/38 pass |
| Source manifest | 168 files, root SHA-256 `6a327a2c68f2fa6027a7d9421d000101879f83e569ab7f3344bb047fa76b49c0` |
| Built worker | `apps/sites/dist/server/index.js`, SHA-256 `74a4b79f487f4f95dfe31d1eb783f77a38e96d873daee9980f0eda183db379b4` |
| Gate timeout | `NOA_GATE_TIMEOUT_MS=900000`, auditable override; default remains 600000 |

Accepted regression coverage:

1. R1550-scale synthetic/binding pair loads completely in one call.
2. Explicit SAVE-481-equivalent binding is fully reachable, including imported profile, bonds, inventory and memory.
3. No `part` call is needed to assemble the effective profile.
4. History growth from 100 to 1000 items per collection leaves the default response byte-identical.
5. Insufficient persona budget and oversize documents fail explicitly.
6. Pagination, permission, revision, CAS and idempotency semantics remain intact.
7. ADAPT-003 registry, archive revision and duplicate-key fixes have no regression.

## 6. Limits for NOA verdict

- This is a local gate result only; no hosted Worker, Service Access, MCP connector, D1 binding, or Sites deployment was exercised.
- Machine API hosted acceptance and INFRA-003 Recovery Hosted QA remain separate open items.
- The historical fixture exposure cannot be closed without an explicit NOA decision on Git history or repository rotation.
