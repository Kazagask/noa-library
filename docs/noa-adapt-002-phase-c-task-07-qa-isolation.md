# Phase C · Task 7 — QA Isolation Engineering Preparation

Status: engineering preparation complete; real Hosted QA **BLOCKED / NOT VERIFIED**.
Scope: Task 7 only. No network calls, no deployment, no Hosted QA, no INFRA-001/V2/DEMO writes.

## 1. Requirement mapping

| Requirement | Implementation |
| --- | --- |
| R7.1 independent environment | New `scripts/qa-isolation-plan.mjs` requires an explicit environment label `QA-ADAPT-002`, QA-prefixed owner/campaign, `wl-qa`, a `QA-ISOLATED-` token and an explicit host allowlist. It refuses if the configured production owner/campaign equals the QA target. |
| R7.2 three layers | The plan states Local / Hosted QA / real GM client layers separately; Hosted execution remains `BLOCKED — separate authorization required`. |
| R7.3 observability | The plan lists the required logging fields (tool, trace, authority, scope, revision, bytes, rows, CPU, P50/P95, truncation, error) as required resources; no production state body is read. |
| R7.4 call/latency targets | The plan carries the target matrix as required evidence fields; it does not claim measured Hosted values. |

## 2. Files changed

- `scripts/qa-isolation-plan.mjs` — offline `--plan` / `--check` attestation and refusal.
- `scripts/sites-qa-replay.mjs` — real replay now runs the offline attestation first and exits before any network call if it fails.
- `tests/noa-adapt-002-phase-c-task7-qa-isolation.test.ts` — focused refusal/plan suite.

## 3. Tests and actual results

| Command | Result |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task7-qa-isolation.test.ts` | 4/4 passed |
| `npm test` | 153/153 passed |
| `npm run typecheck` | ok; 0 local errors, 6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok; 4/4 |
| `node scripts/build-check.mjs` | ok; 148 files, root SHA-256 `8d5d292898697b20025a256f5358c4255be9599327c970d79fe56323e5726971` |

The valid plan uses an unreachable `127.0.0.1:9` URL and still succeeds, proving the plan path makes no network call. Replay without the attestation exits 2 before contacting any endpoint.

## 4. Isolation evidence

The validator refuses:
- non-allowlisted hosts;
- non-QA owner or campaign names;
- `wl-main` / non-QA worldline;
- non-`QA-ADAPT-002` environment labels;
- non-`QA-ISOLATED-` tokens;
- QA targets equal to explicitly configured production owner/campaign.

No Hosted endpoint, D1, recovery session, authority pointer or formal archive was contacted or modified.

## 5. Residual risks / blockers

- Required real resources: independent D1, Worker endpoint, auth/owner, authority pointer, persona/ledger copy, verified restore copy, separate idempotency namespace.
- Real Hosted QA, observability measurements, P50/P95 and GM client transcript remain **BLOCKED / NOT VERIFIED** pending separate authorization.

## 6. Commit

Task 7 is committed separately on `feature/noa-infra-001`; the final SHA is reported in the Phase C handoff.
