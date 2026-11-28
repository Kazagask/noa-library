# NOA-ADAPT-002 Phase A — Baseline & Contract Report

- Task: NOA-ADAPT-002 (V3 Business Compatibility, GM Information Access & Persona Lifecycle)
- Audit baseline: `ecc3c823116ddd61632dda6a117820bbadb9a3f7` (`feature/noa-infra-001`)
- Report date: 2026-11-29
- Method: read-only source audit + read-only local artifact verification. No hosted endpoint was contacted; no recovery-instance write was performed; no data was re-imported.
- Phase A verdict: **BLOCKED for authoritative write testing and Hosted QA** (no independent QA environment/authorization). Local baseline and architecture facts are established; see §9.

## 1. Current source vs audit baseline

| Item | Result |
| --- | --- |
| `git rev-parse HEAD` | `ecc3c823116ddd61632dda6a117820bbadb9a3f7` — identical to audit baseline |
| `git status -sb` | clean, tracking `origin/feature/noa-infra-001` |
| `git diff ecc3c82..HEAD --stat` | empty (zero drift) |
| `git ls-remote --heads origin feature/noa-infra-001` | `ecc3c82…` — remote equals local |

No source drift exists between the audited commit and the implementation starting point.

## 2. Recovery baseline — re-executed read-only verification

Evidence re-read on 2026-11-29 from `deploy/data/r1550-recovery/**` and `backups/R1550/**`. These are **local artifact checks**, not new Hosted QA evidence.

| Baseline item | Local evidence | Result |
| --- | --- | --- |
| Authority target / frozen | `clean.sqlite:noa_authority_pointer` = `save481-recovery, v3, b61885ba-02f6-4f0e-aa54-79570d544411, frozen=1`; `verify-report.json.authority` matches | VERIFIED (local artifact) |
| State revision / memory revision / RNG cursor | `noa_v3_revision` row `SAVE-481/wl-main`: `1550 / 876 / 657`; manifest `evidence.revision=1550`, `rngCursor=657` | VERIFIED (local artifact) |
| Batches / rows | `recovery-batches.jsonl` = 397 lines; `machine-status-report.json` = `397/397`, `15182/15182`, sha `62a78964…72d8e` | VERIFIED (local artifact) |
| Manifest segments / checks | `verify-report.json`: `verification.done=38/38`, `checks=443`, `verdict=PASS`, `pages=167` | VERIFIED (local artifact snapshot) |
| Domain counts | `noa_v3_event=2234`, `noa_v3_tx=1559`, `noa_v3_checkpoint=9`; manifest `events=2234`, `receipts=1559`, `checkpoints=9` | VERIFIED |
| Domain hashes | manifest `stateSha256=52e1def2…6b5`, `personaSha256=912263ac…608`, `graphSha256=b8b8f879…58a` | Present in manifest; recomputation requires full hosted-state replay — NOT VERIFIED here |
| `noa_vault` | local `clean.sqlite:noa_vault` = 0 rows; manifest `evidence.tableHashes.noa_vault = {rows:0, sha256:4f53cda1…945}` | VERIFIED (local artifact) |
| Artifact integrity | `sha256sum -c SHA256SUMS.txt` — all entries OK (112 SQL shards + manifest + reports) | VERIFIED |
| Persona core / ledger (GM01/GM02 precondition) | `backups/R1550/noa-library-backup.json` → `document.campaignPersonas.SAVE-481.parts.importedProfile.inventory[0]`: `NOA_BLUEBERRY_NECTAR_01`, `quantity=8`, `initial_quantity=10`, `consumed_in_roleplay=2`, `owner=NOA`; `identity="GM·叙事层管理者"`, 2 bonds | VERIFIED in backup artifact; number 8 not written into code |
| Hosted live authority / session / revisions | No independent QA D1 or hosted MCP credentials available locally | **BLOCKED / NOT VERIFIED** |

Discrepancy to resolve before any hosted work: `machine-status-report.json` (02:17) records `state=applying`, `authority=null`, `verification=0/38`, while `verify-report.json` (03:56) records `38/38 PASS` and a published `v3/frozen=1` pointer. User-reported Hosted QA for INFRA-004 is `37/38`, `442/443`, with the sole failure `table:noa_vault`, and the INFRA-004 `repair-demo` operation has not been reported as executed. These are different snapshots; the hosted instance remains authoritative and must be re-read with authorized QA credentials. Do not treat the local `verify-report.json` as Hosted QA evidence.

## 3. Nine-task status map

Verdicts describe the current implementation state, not completion of NOA-ADAPT-002 acceptance.

| Task | Area | Verdict | Existing | Principal gaps / actual defects |
| --- | --- | --- | --- | --- |
| 1 | MCP Protocol Compatibility | PARTIAL | 25 canonical / 50 accepted tool names; registry validation; MCP tool result envelope | `paths`, `maxBytes` (7 tools), `viewer` on `memory_traverse`, `cursor` on V3 `state_read`, `expectedRevision` on entity/episode `memory_revise`, idempotency on 4 V3 writers are declared but ignored; V3 unknown `section` returns the full state (`storage-v3.js:878-883`); required error vocabulary `unsupported_section`, `scope_mismatch`, `permission_denied`, `stale_cursor`, `budget_too_small` not emitted; no `sourceRef`/`transactionScope` anywhere |
| 2 | GM Information Access / State Adapter | PARTIAL | Exact `readComponent`/`readComponents`/`readCollection`; bounded `session_recover`; streaming archive writer | `bootstrapV3` (`storage-v3.js:637-647`), `stateReadV3` (`:856-865`) and V2 `openV2` (`storage-v2.js:75-91`) fully materialize world state before section/field projection; no `domain` param; no generic view metadata layer; no `omitted` field |
| 3 | Bounded Context & Response Budget | PARTIAL | Real UTF-8 byte budgets in `packages/server/read-budget.ts`; `enforceMaxBytes` in `storage-v3.js:622-634` | Budgets applied only to `bootstrap` and `state_read` in the production V3 path; `persona_load`, `memory_recall`, `memory_traverse`, receipt/recovery reads ignore `maxBytes`; no `budget_too_small`; no `rows_read` metric; no 1000/2000/4000/8000 defaults; budgets applied after full materialization |
| 4 | Scope, Cognition & Authority Isolation | FAIL for hosted path | Correct visibility helpers in `packages/edge/domain.ts:52-71` and `sqlite-store.ts:235-243`; V2 `perspective()` | `memoryRecallV3` JOIN omits `c.family`/`component_type` (`storage-v3.js:906-910`); receipts and V3 idempotency keys omit `campaignId` (`:430,593,576-580,721`); `memoryTraverseV3` ignores `knownBy`/viewer/time/status (`:939-979`); `viewer=gm` self-elevation in V3 (`:651,898`); `restoreCheckpointV3` ignores checkpoint scope metadata (`:718,750-751`); stale knowledge rows after `memoryReviseV3` (`:1247-1292`) |
| 5 | Memory Access, Recall & Provenance | PARTIAL | Memory order index, component index, graph adjacency, document metadata, node-side alias/by-entity indexes; bounded `limit<=50` recall | V3 recall is LIKE + 320-char snippets with unscoped JOIN and unbounded fallback scan (`:894-936`); no V3 alias→entity or entity→event index; `sourceRef` absent; no deterministic cursor ORDER BY; no continuation to original evidence |
| 6 | Transaction Safety, Freeze & Restore | PARTIAL | Event fingerprint, owner-head CAS, D1 batch, RNG consumption, receipts, verify-formal baseline | `runtime_execute`, `memory_record`, `memory_revise`, `todo_status`, `checkpoint`, `restore` do not reject same-key/different-fingerprint; `runtime_init`/`archive_import` lack idempotency; `checkpointV3` writes non-atomically (`:703-712`); restore head update has no CAS (`:769`); `archive_import` can clear freeze via `frozen:false` (`:1166,420`); authority matrix is metadata only, dispatch uses blacklists (`worker.js:109,113,141`); `archive_export` is read-declared but writes on first materialization; no explicit V3 `worldline.fork` refusal |
| 7 | Independent QA Environment & Observability | BLOCKED | Local D1 simulator, local host/stdio/HTTP, gate, QA-prefixed in-instance namespace | No independent hosted D1/endpoint/auth/persona/authority pointer; `scripts/sites-qa-replay.mjs` refuses to run without external `NOA_QA_*`; no `rows_read`/CPU/P50/P95 instrumentation in the V3 production path |
| 8 | Golden QA & Release Acceptance | BLOCKED | 9 G01–G09 and 15 P01–P15 cases defined by the task | No independent QA data/Ground Truth, no Hosted QA, no real ChatGPT GM client run; nine Golden QA items and GM01–GM16 remain NOT VERIFIED |
| 9 | GM Persona Lifecycle & Bounded Memory | PARTIAL | Persona namespace `noa/persona-relationship`, `wl-noa-persistent`, campaign binding, tier index, import idempotency, GM02 ledger baseline verifiable | No L0 / Mandatory-Core-vs-Optional-Context model; no persona write MCP tool with CAS/fingerprint/idempotency; no bounded `persona_load` (maxBytes ignored); no explicit Persona Restore; no GM06/GM10 scale evidence; QA persona isolation not established |

## 4. Existing capabilities, missing capabilities, actual defects

### 4.1 Reusable existing capabilities
- Deterministic V3 storage primitives: `readComponent`, `readComponents` (bounded `LIMIT`), `readCollection` (cursor), `readDoc`, `readIndex` — `apps/sites/src/state-core.js:65-82,126-133`, `storage-v3.js:142-158`.
- Robust commit core: `commitEventV3` fingerprint + owner-head CAS + single D1 batch (`storage-v3.js:427-565`), one-shot RNG receipt consumption (`:472-478,551-552`), `noa_v3_tx` receipt table.
- Bounded verification: `recovery-batch.js` 38-segment deterministic plan, paged checks, D1 `CHECK(success=1)` CAS guards; INFRA-004 repair/finalize guards already in HEAD.
- Visibility helpers that can be reused verbatim: `packages/edge/domain.ts:52-71`, `packages/server/sqlite-store.ts:235-243`.
- UTF-8 byte-budget engine with `nextCursor`/`state_budget_exceeded`: `packages/server/read-budget.ts:3-107`.
- Streaming archive writer with incremental digest: `apps/sites/src/archive-stream.js:20-81`.
- Persona namespace/import idempotency and tier governance: `packages/library/persona.ts:9-10,62-120`, `packages/library/memory-tiers.ts:39-79`.

### 4.2 Highest-impact actual defects (file:line)
1. `stateReadV3` unknown `section` → full state + working + manifest: `storage-v3.js:878-883`.
2. V3 `memory_recall` JOIN missing family/scope/component type: `storage-v3.js:906-910`.
3. V3 idempotency keys omit campaign, receipts omit campaign: `storage-v3.js:430,593,576-580,721`.
4. V3 graph traverse has no `knownBy`/time/status filter and reads up to 5000 relations: `storage-v3.js:939-979`.
5. V3 `viewer:'gm'` / undefined viewer self-elevation: `storage-v3.js:651,898`; worker does not enforce `registryScope` (`worker.js:140-163`).
6. `restoreCheckpointV3` ignores checkpoint scope and selects an arbitrary worldline: `storage-v3.js:718,750-751`.
7. Freeze gate is a tool-name blacklist (`worker.js:141`), matrix not enforced; `archive_import` can unfreeze (`storage-v3.js:1166,420`).
8. Same-key/different-fingerprint not rejected in 6 writers (`storage-v3.js:819-826,1174-1211,1247-1292,1318-1338,678-679,722-723`).
9. V3 budgets applied only to two tools and only after full materialization; `budget_too_small` and `rows_read` absent.
10. V2 registry-injected tools with `execute=null` crash at `tools.js:269` (`session_recover`, `save_restore`, `memory_summarize`, `memory_layers`, `todo_status`).

## 5. V3 components planned for reuse (no new database)

Priority reuse, in dependency order: `noa_v3_component` / `state-core.js` primitives → `noa_v3_doc` + `noa_v3_doc_family` → `noa_v3_component_index` → `noa_v3_memory_order` → `noa_v3_adjacency` → `noa_v3_tx` receipts → `noa_v3_head` + `noa_v3_cas_guard` D1 batch guard → `noa_authority_pointer` → `read-budget.ts` → existing `authority-matrix.js` (promoted from metadata to enforcement source) → `recovery-batch.js` CAS pattern → `archive-stream.js`.

No vector DB, no Worker-internal LLM, no new physical persona database, no full storage rewrite, no historical deletion, no Manifest modification.

## 6. Independent QA environment plan (BLOCKED pending authorization)

Required topology, separate from INFRA-001:
- Independent D1 database + Worker endpoint with explicit environment label `QA-ADAPT-002`.
- Independent auth: `NOA_QA_*` tokens/owner (`QA-` namespace, `wl-qa` or dedicated QA worldlines), never the production persona as writable QA persona.
- Independent authority pointer, persona docs, memory ledger; independent recovery copy seeded from a verified backup (`backups/R1550/**` or an authorized restore snapshot), checksum-verified before seeding.
- No automatic QA→production persona sedimentation; no shared idempotency namespace with INFRA-001.
- Harness: `scripts/sites-qa-replay.mjs` (already refuses to run without `NOA_QA_MCP_URL`, `NOA_QA_OWNER`, `NOA_QA_CAMPAIGN`, `NOA_QA_WORLDLINE`, `NOA_QA_ISOLATION_TOKEN`).
- Gate order: local unit/contract → Hosted QA (D1 + Worker + MCP) → real ChatGPT GM client → independent review. Local tests cannot substitute for Hosted QA.

Status: no independent D1, endpoint, credentials, or deployment authorization is present in the workspace; `docs/v222-final-go-no-go.md:7,35,37-44`, `docs/v223-final-go-no-go.md:7,30,35`, and `docs/noa-infra-001-deploy.md:3,61-65` record the same restriction. This is an immediate execution blocker, not a condition to work around with the recovery instance.

## 7. Schema / index impact assessment

No schema change is required for Phase B/C minimum fixes if scope is carried in existing columns (`noa_v3_component_index.campaign_id/worldline_id`, `noa_v3_adjacency`, `noa_v3_doc.family`) and keys are composed as `[campaignId, worldlineId, idempotencyKey]`.

Potentially required, each needing an ADR before implementation:
- Add `campaign_id` to `noa_v3_tx` (or encode campaign in a namespaced idempotency key) to fix receipt/idem isolation. Destructive for existing rows if a column is added; prefer key namespacing + read-side scope checks first.
- Add V3 alias→entity and entity→event deterministic indexes (bounded, resumable, idempotent) only if the existing `memory.tier`/`memory.known`/`by-entity` equivalents prove insufficient after Task 5 Ground Truth.
- Explicit L0/Mandatory-Core marker in persona part metadata; can be expressed as document metadata, no new table.
- No changes to the original recovery Manifest, no re-import, no historical deletion.

## 8. Phased implementation plan and dependencies

| Phase | Scope | Depends on | Exit gate |
| --- | --- | --- | --- |
| A — Baseline & Contract (this report) | source diff, baseline re-check, status map, requirements/design/ADR/breakdown, QA plan | — | baseline read-only verified; QA blocker declared |
| B — Authority Safety | Task 4 scope/cognition, Task 6 freeze/CAS/idem/transaction, Task 9 persona authority isolation | A + QA environment decision | adversarial scope fixtures pass; matrix becomes default-deny; no unfreeze bypass |
| C — Bounded Information Access | Task 1 protocol, Task 2 adapter, Task 3 budgets, Task 9 bounded persona | B | registry/handler parity, no full-state fallback, UTF-8 budget on every GM read |
| D — Recall & Historical Access | Task 5 recall/provenance, graph precision, alias/event indexes, archive bounds | C | Ground Truth-backed recall with sourceRef and stable cursor |
| E — Hosted QA | real D1/MCP, scale 1x/5x/10x, concurrency/failure injection, checkpoint/restore/archive, G01–G09, P01–P15, W01–W12, GM01–GM16 | independent QA env + D | evidence package complete |
| F — Independent Review | auditor + real ChatGPT GM review, rollback/cutover plan | E | GO Candidate — Awaiting Independent Acceptance only |

## 9. Blockers and adjudication requests

1. **Independent QA environment missing (BLOCKED).** No hosted D1, endpoint, auth, or deployment authorization. Cannot execute Hosted QA, Golden QA, or authoritative write tests. Do not substitute INFRA-001.
2. **Hosted baseline live state NOT VERIFIED.** Local artifacts disagree across snapshots; need authorized read-only hosted status before any write-side test.
3. **Canonical SAVE-481 persona source unavailable (BLOCKED).** `imports/persona/SAVE-481-persona.json` and four formal blobs referenced by `formal.js:7-12` are not local; GM02 is verified only from backup artifacts.
4. **Adjudication needed before B/C:** freeze/unfreeze via `archive_import`, checkpoint atomicity change, restore CAS semantics, `campaign_id` in `noa_v3_tx`, and any schema addition. These are within Task 6/7 but touch authoritative safety boundaries.
5. No GO declaration is possible in this phase; the highest attainable status is **NO-GO (awaiting QA environment and independent acceptance)**.

## 10. Per-task verdict (Phase A)

| Task | Verdict |
| --- | --- |
| 1 MCP Protocol Compatibility | PARTIAL |
| 2 GM Information Access & State Adapter | PARTIAL |
| 3 Bounded Context & Response Budget | PARTIAL |
| 4 Scope, Cognition & Authority Isolation | FAIL |
| 5 Memory Access, Recall & Provenance | PARTIAL |
| 6 Transaction Safety, Freeze & Restore | PARTIAL |
| 7 Independent QA Environment & Observability | BLOCKED |
| 8 Golden QA & Release Acceptance | BLOCKED |
| 9 GM Persona Lifecycle & Bounded Memory | PARTIAL |

Overall: **NO-GO — QA environment and hosted verification blocked.** Detailed requirements, architecture, ADRs and task breakdown are in `docs/noa-adapt-002-requirements.md`, `docs/noa-adapt-002-design.md`, `docs/noa-adapt-002-adr.md`, and `docs/noa-adapt-002-task-breakdown.md`.
