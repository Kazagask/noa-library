# Phase C · Task 4 — Scope / Cognition Guard

Status: local implementation complete; Hosted QA NOT VERIFIED.
Scope: Task 4 only. No deployment, no INFRA-001/V2/DEMO writes, no Hosted QA.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R4.1 full scope on reads | `resolveV3Scope` no longer selects the first worldline when an explicit campaign is supplied without a worldline. An explicit campaign requires an explicit worldline; an explicit worldline requires an explicit campaign. Omitting both still resolves the owner's active scope. |
| R4.2 scope/JOIN/receipt | Existing Phase B scoped receipt and idempotency contracts are preserved. Task 4 adds adversarial coverage for identical memory IDs across campaigns. |
| R4.3 viewer=gm cannot self-elevate | Worker still requires the authenticated owner for `allowGM`; Task 4 tests player vs authorized GM recall. |
| R4.4 graph/recall cognition | Recall now checks validity window, `active` status, `knownBy`, belief visibility and both relation endpoints before returning a relation hit. Hidden endpoints cannot be discovered through recall text. Invalid `asOf` returns `invalid_arguments`. |

## 2. Files changed

- `apps/sites/src/storage-v3.js` — strict read-scope resolution; recall cognition checks and endpoint visibility; bootstrap `asOf` validation and episode time filter; traverse `asOf` validation.
- `tests/noa-adapt-002-phase-c-task4-scope.test.ts` — focused adversarial suite.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task4-scope.test.ts` | 4/4 passed |
| Targeted Phase B/v221/v223 regressions | 33/33 passed |
| `npm test` | 142/142 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 144 files, root SHA-256 `e8443833d0a95f51c58ec4ff463d6b54b53e2df9635d90ab7219502a45eede85` |

## 4. Security / boundary evidence

- `state_read`/`memory_recall` with campaign-only scope fail with `scope_not_found`; no arbitrary worldline is selected.
- Same `id` in `demo` and `OTHER` returns only that campaign's content.
- A public relation pointing at a `person.other`-only entity is omitted for `person.player`; authorized GM sees it.
- `gm`-only knowledge is invisible to the default player and visible to authorized GM.
- Invalid `asOf` fails explicitly for recall and traverse.
- No write path, freeze state, recovery session or formal archive was touched.

## 5. Residual risks

- `state_read` authority data does not yet expose a viewer-specific projection; it remains an owner-authenticated authority read.
- The graph traversal still loads a bounded relation-document set for compatibility when adjacency is incomplete; Task 5 tightens recall/index behavior.
- Hosted D1 and real GM client P07–P11 remain **BLOCKED / NOT VERIFIED**.

## 6. Commit

Task 4 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
