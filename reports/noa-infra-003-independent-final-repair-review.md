# INFRA-003 Independent Final Repair Review

Review date: 2026-11-30  
Review mode: read-only independent review  
Reviewed branch: `feature/noa-infra-001`  
Reviewer actions: Git inspection, static source review, report/artifact hash checks. No recovery import, finalize, migration, unfreeze, deployment, reset, rebase, or force push was executed. This review only adds this report file.

## Final verdict

**NO-GO**

The code-level repair is substantially implemented and the isolated local evidence is strong, but strict engineering sign-off is blocked by:

1. **Baseline inconsistency**: the stated commit order is reversed. `ecc3c823` is a descendant of `cd22fce`, not its ancestor.
2. **Literal 256-row bound not satisfied**: only paged segments are capped at 256 verification units; the `batch` segment can rehash up to 10,240 stored rows per call, and `domain:campaigns` / `business:state` are single-shot and read more than 256 business rows.
3. **Interruption/resume and concurrency not proven**: cursor persistence exists in code, but no test kills a process mid-verification and resumes; `noa_recovery_verify` writes have no compare-and-swap guard.
4. **No real hosted QA evidence**: all proof is local, isolated D1 / Miniflare / Node HTTP server. Real Sites gateway behavior for P0-A/B/C is not proven.
5. **Machine API contract drift**: `cd22fce` checks the gateway header inside the Worker, while the later `2d13ba1` commit removed that check because the real gateway consumes the header. The requested final pushed commit and the stated real platform contract are therefore not the same source state.

This verdict does **not** approve Phase E, Phase F, or overall NOA acceptance.

---

## 1. Baseline, scope, and freeze boundary

### 1.1 Commit graph finding

Specified commits:

| Role | Commit |
| --- | --- |
| Source repair | `5f39c0808b42f219fa00a4a70b73d89cc24370bf` |
| Tested commit | `49bd5060813076406aee927e97531d28b8b8a17e` |
| Final pushed commit | `cd22fcec32cc5fad757fbc6c8377a552f84f64f8` |
| “Previous accepted freeze commit” | `ecc3c823116ddd61632dda6a117820bbadb9a3f7` |

Observed ancestry:

```text
cd22fcec32cc5f... -> 2d13ba1 -> ecc3c823116dd...
```

Evidence:

- `git merge-base --is-ancestor ecc3c823 cd22fce` exits `1`.
- `git merge-base --is-ancestor cd22fce ecc3c823` exits `0`.
- `git rev-list --count ecc3c823..cd22fce` is `0`.
- `git rev-list --count cd22fce..ecc3c823` is `2`.

Therefore the requested comparison `ecc3c823..cd22fce` is a reverse diff, not a forward review of a repair applied on top of the accepted freeze.

The two commits after `cd22fce` are material:

| Commit | Material effect |
| --- | --- |
| `2d13ba1` | Removes Worker-side service-token header validation; documents that the Sites gateway consumes the Service Access token; adds `redirect: 'error'` in CLI fetches. |
| `ecc3c82` | Adds `recovery_repair_demo`, expands Machine API allowed ops from 3 to 4, blocks ordinary business writes during an applying recovery session, adds INFRA-004 tests, and changes the source manifest. |

Conclusion: **there is no single commit state that simultaneously matches “final pushed = cd22fce”, “previous accepted freeze = ecc3c823”, and “Machine API only has three ops with Worker-side double auth.”** This is a baseline blocker.

### 1.2 Actual repair scope

The actual repair diff is `7d970e0..cd22fce`, because `7d970e0` is the parent of `5f39c08`.

Changed files:

```text
apps/sites/src/archive-stream.js
apps/sites/src/authority-matrix.js
apps/sites/src/recovery-batch.js
apps/sites/src/storage-v3.js
apps/sites/src/worker.js
docs/noa-infra-003-min-batch-recovery.md
package.json
packages/core/mcp-registry.ts
reports/local-gate.json
reports/performance.json
reports/source-manifest.json
reports/v21-scale.json
scripts/noa-infra-003.mjs
scripts/test-gate.mjs
tests/noa-infra-003.test.ts
```

Assessment:

- In-scope: `recovery-batch.js`, `worker.js`, `mcp-registry.ts`, `authority-matrix.js`, `noa-infra-003.mjs`, tests, docs, and generated gate/source reports.
- Supporting: `archive-stream.js` only exports `Sha256Stream` and adds serializable state; `storage-v3.js` only adds `export { readDoc, wfamily }`; `test-gate.mjs` raises command timeout from 180s to 600s.
- No authority manifest, R1550 SQL shard, clean SQLite artifact, or original evidence file was modified in tracked Git history.

### 1.3 Authority manifest, original evidence, and freeze state

Findings:

- `deploy/data/` is gitignored, so Git history alone cannot prove immutability of the delivered R1550 artifacts.
- Current `deploy/data/r1550-recovery/SHA256SUMS.txt` verifies **116/116** listed INFRA-002 artifacts successfully.
- `deploy/data/r1550-recovery/manifest.json` object SHA-256 is `1eadb73aba0aea708172d74d45378484bd2da0045d86291d89528821c36bb35c`, matching `sourceManifestSha256` inside `recovery-manifest.json`.
- Current `recovery-manifest.json` object SHA-256 is `62a789646453a20b4e12fc0fa26b92934c26226c827e737c61c8590033372d8e`, matching `verify-report.json`.
- `recovery-manifest.json` carries 397 batches / 15,182 rows, 32 table hashes, revision 1550, RNG cursor 657, and seed 1581654255.
- `clean.sqlite`, `loaded.sqlite`, and the generated authority report all contain generation `b61885ba-02f6-4f0e-aa54-79570d544411` with `target=v3, frozen=1`. `clean.sqlite` and `loaded.sqlite` show the frozen pointer; `runtime.sqlite` and `smoke.sqlite` show `frozen=0` after isolated unfreeze/smoke, as expected.

Freeze boundary:

- `storage-v3.js` freeze/unfreeze logic is unchanged in `7d970e0..cd22fce`.
- `recoveryFinalize()` is the only new authority-pointer writer, and it writes `frozen=1`.
- No Machine API operation can unfreeze, delete archive data, write game events, execute arbitrary SQL, or forward generic tools.
- `recoveryAbort()` rejects finalized sessions.

**Conclusion on freeze boundary:** preserved in code at `cd22fce`, and preserved in the later `ecc3c823` state with additional guards. This does not cure the baseline mismatch.

### 1.4 Gate evidence

At `cd22fce`, `reports/local-gate.json` records:

```json
{
  "commit": "49bd5060813076406aee927e97531d28b8b8a17e",
  "testedTree": "b2162c04e204063cd3cead314456db7bca7367f2",
  "tests": { "pass": 108, "fail": 0, "skipped": 0 },
  "checks": {
    "tests": true, "skipped": true, "worktreeClean": true,
    "commitMatch": true, "smoke": true, "build": true,
    "boundary": true, "typecheck": true
  }
}
```

`git rev-parse 49bd506^{tree}` equals `b2162c04...`, so the gate report is valid for the tested source commit. `cd22fce` only adds generated report commits.

At `ecc3c823`, however, the gate report still names tested commit `49bd506` while the source tree has changed to `d63a260758d5150a905dc2c7d904a10f82feef0c` and `reports/source-manifest.json` root hash changed to `e07bbf90...`. **The later “accepted freeze” commit does not carry fresh gate evidence matching its own source tree.**

---

## 2. P0-A: segmented bounded verification

### 2.1 Segment inventory

`verificationPlan(manifest)` at `cd22fce` builds:

- 10 fixed segments:
  `batch`, `counts`, `domain:persona`, `domain:campaigns`, `history:events`, `history:receipts`, `history:checkpoints`, `business:working`, `business:state`, `graph:head`.
- 28 table segments derived from `manifest.evidence.tableHashes` minus 4 skipped authority/guard tables:
  `noa_authority_pointer`, `noa_authority_smoke`, `noa_cas_guard`, `noa_v3_cas_guard`.

Total: **38 segments**, matching `verify-report.json` and the workerd test assertion.

The 443 checks break down as:

| Segment group | Checks |
| --- | ---: |
| `batch` | 397 |
| `counts` | 7 |
| domain/persona/campaigns | 2 |
| history events/receipts/checkpoints | 3 |
| business working/state/rng | 4 |
| graph/head | 2 |
| table hashes | 28 |
| Total | **443** |

This preserves the prior INFRA-003 finalize evidence set and adds explicit batch-payload rehashing. The earlier INFRA-002 `verifyDomains()` helper had extra `domain:active` and `domain:campaignPersonas` checks, but those were not part of the INFRA-003 recovery manifest evidence and were not in the prior INFRA-003 `verifyEvidence()` path.

### 2.2 Pagination and cursor persistence

Code evidence:

- `recoveryVerify()` clamps `pageSize` to `1..256`.
- `noa_recovery_verify` persists `status`, `cursor`, `data`, `checks`, and `updated_at` per `(owner_id, session_id, segment)`.
- `batch`, `history:events`, `history:receipts`, `history:checkpoints`, and `table:*` segments read/save cursor state.
- `state.stream`, `state.order`, and `state.hashIndex`-equivalent data are serialized so streaming SHA-256 can resume.
- `recoveryPush()` rejects new pushes once any verification row exists.
- `recoveryFinalize()` requires `verification.complete` and zero failed checks before writing `frozen=1`.

Finding on 256-row bound:

- History and table segments process at most 256 rows/entries per call.
- The `batch` segment processes **256 batch manifests per call**, not 256 stored rows. With the current manifest, the largest batch has 40 rows, so one call can rehash up to `256 * 40 = 10,240` stored records.
- `domain:campaigns` is single-shot: it reads all revisions and, for each worldline, all entity/episode/relation docs. Current recovered data has 20 entities + 618 episodes + 48 relations = **686 doc rows**, plus docs/state, in one call.
- `business:state` calls `stateFromComponents()`, which reads components and collection items with a limit of 100,000; current data has 28 components and 44 collection items.
- `counts` and `graph:head` are single-shot O(1) queries.

**Result:** the literal requirement “每次调用最多处理 256 行” is **not proven and not globally true**. It is true for a subset of paged segments only. This is a strict-acceptance blocker.

### 2.3 Hash algorithm and ordering

Code evidence:

- `Sha256Stream.state()` serializes `{h, buf, total}`; restored streaming hashing matches direct `sha256()` over `stableStringify(array)`.
- `verifyOrderPage()` reproduces `sha256(sortById(document.*))` using the same `localeCompare` ID sort as the original INFRA-002 evidence.
- `verifyTableHashPage()`:
  - rowid-capable tables use `ORDER BY rowid`, matching original `tableHashes()`;
  - WITHOUT ROWID tables build a hash-sorted order using `sha256(row)` and then fetch by primary key, matching the original fallback sort.
- Event IDs use body `id ?? eventId`, consistent with earlier event-manifest correction.
- Isolated tests and `verify-report.json` show 38/38 segments and 443 checks passing against revision 1550 / RNG cursor 657.

**Result:** hash and ordering consistency is code-proven and isolated-test-proven for the current R1550 artifact.

### 2.4 Missing, duplicate, interruption, retry, and concurrency

- Missing batch payload produces a failed check, not a skipped pass.
- Invalid stored payload produces a failed check.
- Failed checks are persisted and aggregated by `verificationChecks()`; finalize rejects any `!ok`.
- A page interrupted before `saveVerify()` is retried from the previous cursor; structurally resumable.
- Re-running a completed segment returns `duplicate=true` and does not mutate completion state.
- No test actually kills the CLI or Worker mid-verification and restarts it; docs claim “分段校验中断续传” but the pinned tests only loop sequentially and a timeout-kill exists solely as a test harness guard.
- `saveVerify()` is `INSERT OR REPLACE` with no expected-cursor CAS. Two concurrent calls on the same pending segment can process the same page or a stale writer can rewind progress. This does not directly prove a finalize bypass, but it can produce inconsistent verification state and duplicated work.

**Result:** missing/duplicate behavior is code-proven; real interruption/resume is structurally supported but **not test-proven**; concurrency safety is **not proven**.

---

## 3. P0-B: Machine API

At `cd22fce`, `POST /api/maintenance`:

- Reads `oai-sites-authorization` and `x-noa-machine-key`.
- Requires gateway header to match `^Bearer\s+\S+$`.
- If `env.SITES_SERVICE_TOKEN` is configured, requires exact `Bearer <token>` match.
- Requires `x-noa-machine-key === env.NOA_MACHINE_SECRET`.
- Requires `NOA_RECOVERY_MODE === 'isolated'` and `NOA_RECOVERY_OWNER`.
- Allows only:
  - `recovery_status`
  - `recovery_verify`
  - `recovery_finalize`
- Calls `recoveryMachineTool(env.DB, env.NOA_RECOVERY_OWNER, 'machine:noa-infra-003', ...)`.
- Does not use `oai-authenticated-user-id` to choose the data owner.
- Kernel-level `MACHINE_OPS` duplicates the same three-op whitelist.
- Each operation writes `noa_recovery_audit` with `owner_id=dataOwner` and `actor=machine:noa-infra-003`.

Isolated tests at `cd22fce` prove:

- missing gateway header → 403;
- wrong gateway token → 403;
- missing machine key → 403;
- wrong machine key → 403;
- forbidden op `recovery_abort` → 403 with `machine_op_not_allowed`;
- request with no `oai-authenticated-user-id` → HTTP 200;
- forged `oai-authenticated-user-id: other-user` does not change the data owner;
- audit actor is always `machine:noa-infra-003`.

Boundary finding:

- The later `2d13ba1` commit removed Worker-side service-token checking because the real Sites gateway consumes the header and does not forward it. Under the stated real platform contract, deploying `cd22fce` can return 403 even with valid gateway auth if the header is stripped.
- No real hosted HTTP 200 evidence exists in the repository for this route.

**Conclusion:** owner/audit separation and operation whitelist are code-proven and isolated-test-proven. Real hosted double-auth behavior is **not proven**, and the requested final pushed commit conflicts with the later platform-aligned source state.

---

## 4. P0-C: CLI

At `cd22fce`, `scripts/noa-infra-003.mjs`:

- Reads `SITES_URL`, `SITES_SERVICE_TOKEN`, and `NOA_MACHINE_SECRET` only from environment variables.
- Does not accept credentials as CLI flags.
- Sends credentials only in request headers.
- Error paths print status codes, operation codes, and error names; no credential values.
- Reports (`machine-status-report.json`, `verify-report.json`, `machine-finalize-report.json`) contain session/manifest/authority data, not credentials.
- `callMaintenance()` uses:
  - 30s `AbortSignal.timeout`;
  - 4 maximum attempts;
  - 250/500/1000ms exponential backoff;
  - `retry-after` honoring for 429;
  - immediate `fail()` on 401/403.
- `verify` loop:
  - checks status first;
  - short-circuits if already finalized;
  - calls `recovery_verify` until `complete`;
  - caps at 5,000 pages;
  - calls `recovery_finalize` once complete;
  - validates `target=v3` and `frozen=1`.
- Resume is derived from server-side persisted cursors; rerunning the same command continues from the next pending segment.
- Repeated `machine-finalize` is harmless because `recoveryFinalize()` returns actual authority state for a finalized session.

Findings:

- No isolated test drives the CLI child process with wrong credentials, so 401/403 termination is code-proven but not behavior-proven through the CLI.
- No isolated test interrupts the CLI mid-loop and restarts it; resume is not behavior-proven.
- `retry-after` is accepted as a positive finite number without an upper bound; a hostile or misconfigured gateway can force a very long wait.
- Documentation overstates test coverage for interruption/resume.

---

## 5. Evidence classification

### 5.1 Proven by code evidence

- Actual repair scope is limited to recovery verification, Machine API, CLI, tests, docs, and generated reports.
- Freeze/unfreeze logic in `storage-v3.js` was not changed.
- `recoveryFinalize()` publishes only `target=v3, frozen=1` and requires all 38 verification segments plus zero failed checks.
- 38-segment plan and 443-check accounting match the manifest.
- Verification state is persisted in `noa_recovery_verify` with cursor/data/checks.
- Machine API has a fixed data owner, separate audit actor, and a three-op whitelist at `cd22fce`.
- Machine API does not forge or consume `oai-authenticated-user-id`.
- CLI reads credentials from environment only and never writes them to reports.
- CLI has finite retries, timeout, 401/403 stop, and status-gated finalize.

### 5.2 Proven by isolated tests

- Full gate at `49bd506`: 108 tests pass, 0 fail, 0 skip; smoke/build/boundary/typecheck/commitMatch all true.
- Real R1550 artifacts: 397 batches / 15,182 rows pushed.
- 38 verification segments complete; 443 checks pass.
- Final authority pointer is `v3`, `frozen=1`, generation `b61885ba-02f6-4f0e-aa54-79570d544411`.
- Finalize replay returns the same authority state.
- Frozen writes are rejected; after explicit isolated unfreeze, business writes and receipts work.
- Machine API positive/negative auth tests and forbidden-op rejection pass at the Worker application layer.
- An independent Node.js child process obtains HTTP 200 from a local HTTP server wrapping the Worker and advances verification to finalize.
- Miniflare/workerd D1 end-to-end test uses the real R1550 artifact and includes business smoke reads.
- INFRA-002 artifact checksum file verifies 116/116 entries.

### 5.3 Proven by real hosted environment

**None for INFRA-003 P0-A/B/C.**

No repository evidence shows:

- real Sites Service Access gateway forwarding/consumption behavior for `/api/maintenance`;
- real hosted Worker D1 batch-size or statement-size execution;
- real hosted segmented verification;
- real hosted `recovery_finalize`;
- real hosted authority-state recheck.

The earlier Service Access PoC supplied in the task context is not a P0-A/B/C hosted QA report and cannot be used here to claim Hosted QA passed.

### 5.4 Not verified

- Literal global ≤256 raw rows per verification call.
- Actual mid-process interruption and restart/resume.
- Concurrent verify calls and stale `noa_recovery_verify` writes.
- CLI child-process 401/403 stop behavior.
- Real hosted double-auth contract at `cd22fce`.
- Fresh full gate evidence for `ecc3c823`.
- Whether `cd22fce` or `ecc3c823` is the actual source intended for Sites deployment.
- No new production instance or formal hosted recovery/finalize was performed by this review.

---

## 6. Blocking and non-blocking findings

| ID | Severity | Finding |
| --- | --- | --- |
| F1 | Blocker | Baseline ancestry is reversed; `ecc3c823` is after `cd22fce` and changes P0-B semantics. |
| F2 | Blocker | Global 256-row-per-call bound is not satisfied: `batch` can handle 10,240 raw rows; `domain:campaigns` reads ~686 doc rows in one call. |
| F3 | Blocker | Interruption/resume is structurally implemented but not behavior-tested. |
| F4 | Major | Verification cursor writes lack CAS; concurrent/stale writes can rewind progress and corrupt audit view. |
| F5 | Blocker for hosted claim | No real hosted QA evidence for P0-A/B/C; real gateway contract mismatch between `cd22fce` and `2d13ba1`. |
| F6 | Major | `ecc3c823` gate report still points to tested commit `49bd506` although source tree changed. |
| F7 | Minor | Documentation claims interruption/resume coverage not present in pinned tests. |
| F8 | Minor | CLI `retry-after` has no upper bound. |

---

## 7. Final decision

**NO-GO.**

The V3 Authority Freeze boundary itself is preserved in code and isolated tests: no manifest/evidence rewrite, no unfreeze exposure, no arbitrary SQL, no generic tool forwarding, and finalize publishes only `frozen=1` after the 38-segment verification set passes.

However, the requested strict engineering acceptance cannot be signed off because the baseline is internally inconsistent, the literal bounded-row requirement is not met globally, interruption/resume and concurrency are not adequately proven, and no real hosted QA evidence exists.

Even if the engineering blockers were later closed, this report would not authorize Phase E, Phase F, or overall NOA acceptance.
