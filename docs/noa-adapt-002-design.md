# NOA-ADAPT-002 Architecture Design (Phase A)

Companion documents: `docs/noa-adapt-002-requirements.md`, `docs/noa-adapt-002-adr.md`, `docs/noa-adapt-002-phase-a.md`. This is a design baseline, not an authorization to write to INFRA-001.

## 1. Design principles

1. Authority facts are external and read on demand; no full-world materialization for ordinary GM reads.
2. Deterministic writes have one atomic boundary, full scope, expected revision, idempotency, fingerprint, source, and auditable receipt.
3. Cognition is filtered at query time, not post-hoc; a `truncated` flag is never an excuse for returning oversized results.
4. Persona is a first-class domain independent of campaign/worldline, with its own revision and bounded core context.
5. Generic capability comes from existing schema/manifest/template metadata; world-specific semantics stay in world templates.
6. Every new interface is measurable: UTF-8 data bytes, D1 rows, CPU, latency, truncation, error code.

## 2. Target call chain

```
MCP Registry (single source of names/schemas/scope)
  -> normalizeToolName / validate arguments (strict, no silent extras)
  -> authentication (owner, machine/GM authorization)
  -> authority matrix (default deny; frozen + recovery state machine)
  -> scope resolver (owner/persona/campaign/worldline/family)
  -> State Access Adapter (Discover/Resolve/Read/Recall)
       -> readComponent / readDoc / readIndex / readCollection (bounded SQL)
       -> visibility filter (knownBy, viewer, time, status, belief/fact)
       -> projection (paths/fields, cursor, limit)
  -> response budget (final UTF-8 JSON data bytes, continuation reference)
  -> serialization + observability
```

The adapter is a layer over existing V3 primitives, not a new storage engine. `packages/server/read-budget.ts` remains the budget reference implementation; its logic must be reachable from the production Sites/V3 path.

## 3. Component reuse map

| Need | Reuse | Current evidence |
| --- | --- | --- |
| Exact component read | `state-core.js:65-82` `readComponent`/`readComponents` | PK lookup + bounded `LIMIT` |
| Collection listing | `state-core.js:126-133` `readCollection` | cursor + limit |
| Document read | `storage-v3.js:142-158` `readDoc`/`readIndex` | PK `(owner,family,slot)` |
| Scope discovery | `noa_v3_doc_family`, `noa_v3_component_index`, `noa_v3_revision` | existing metadata |
| Cognitive visibility | `packages/edge/domain.ts:52-71`, `packages/server/sqlite-store.ts:235-243` | already implements knownBy/time/status/epistemic checks |
| Memory ordering | `noa_v3_memory_order`, `memory.tier`/`memory.known`/`memory.edge` | existing indexes |
| Graph adjacency | `noa_v3_adjacency` | existing table; needs visibility predicates |
| Atomic writes | `noa_v3_head` + `noa_v3_cas_guard` + D1 `batch` | existing CAS pattern |
| Receipts / idempotency | `noa_v3_tx`, `events.js:37-45` fingerprint | V2 has full semantics; port to V3 writers |
| RNG | `storage-v3.js:472-478,551-552` | one-shot consumption |
| Budget | `packages/server/read-budget.ts:3-107` | UTF-8 bytes + `nextCursor` + typed overflow |
| Recovery safety | `recovery-batch.js` bounded segments + `CHECK(success=1)` | proven by INFRA-003/004 |
| Archive streaming | `archive-stream.js:20-81` | incremental digest, 48 KB chunks |
| Persona domain | `packages/library/persona.ts:9-10,62-120`; `personas/noa/*` | namespace, import idempotency, parts |

## 4. State Access Adapter (logical Discover/Resolve/Read/Recall)

- **Discover**: read scope metadata (families, component types, collection names, declared view templates). No world data scanning.
- **Resolve**: exact component/doc key first; then scoped alias/name/relationship index; return `resolvedEntities` with source and scope. No global LIKE as the only path.
- **Read**: select the narrowest primitive. Field projection happens on the returned component/doc, not on a reconstructed world. Unknown family/section/field → typed error. Batch reads enforce object-count and byte caps before execution.
- **Recall**: tier index → deterministic candidate set → visibility filter → source-ref continuation. LIKE remains a bounded compatibility fallback and must be labeled as such.

Business views (realm/resources, skills, equipment, summons, research, quests, relations, custom components) are **declarative metadata** in world templates. The adapter exposes generic queries against `componentType`/`family`/`key` and never branches on world concepts.

## 5. Scope and keys

- Scope tuple: `ownerId, personaId?, campaignId, worldlineId, documentFamily, entityId/componentKey`.
- V3 idempotency key becomes `[campaignId, worldlineId, idempotencyKey]` (or a namespaced single key that encodes campaign) for `noa_v3_tx`, checkpoint, restore, runtime, memory, todo, archive import.
- Receipt lookups bind campaign and worldline; `session_recover` recent receipts bind campaign.
- Document-index JOINs bind `c.family` (scope-encoded) and `i.component_type`.
- Graph queries bind full scope plus `knownBy`, viewer, `validFrom/validUntil`, `status=active`, belief/holder; old rows are superseded on revise, not left queryable.

## 6. Budget design

- `maxBytes` is a UTF-8 byte budget on `data` only; MCP envelope reserve is recorded separately.
- Budgets are enforced twice: an **early query bound** (row/object limits derived from budget) and a **final serialized check** (`Buffer.byteLength(stableStringify(data),'utf8')` or equivalent TextEncoder path).
- Oversize response: drop only optional members in a declared order, add `truncated`, `omitted`, `nextCursor`/precise continuation, `dataBytes`; if Mandatory Core or authoritative state cannot fit → `budget_too_small`.
- Defaults from R3.2 are server caps; callers may only shrink them. No silent widening.

## 7. Authority, freeze and recovery control plane

- Promote `authority-matrix.js` from documentation to runtime policy: default deny for any tool not explicitly allowed for the current authority/frozen state; tool-name sets become derived assertions, not the primary gate.
- Freeze covers all authoritative writes and materializing exports, including persona writes, checkpoint, restore, archive import/export side effects, and index rebuild.
- Recovery control plane keeps its existing early-return path, fixed owner, isolated mode, machine key, operation whitelist and audit (`worker.js:85-90,216-225`; `recovery-batch.js:895-908`). It is a separate state machine, not a GM business tool.
- Restore semantics: State Restore = monotonic revisions, scoped checkpoint, atomic batch, CAS on head; Fork = explicit refusal until P2; Disaster Recovery = full DB + Manifest only in an independent QA environment.

## 8. Persona model

- Logical domains: Persona Domain (global facts), World Domain, Persona-World Binding (campaign-specific persona doc, entry authorization, avatar, role mapping, world-layer capability).
- Stages: Identity / Protocol / Preference / Bond / Inventory / Episode / Artifact / Summary. L0 = Mandatory Core + Optional Context; L1 = active bonds/ledger; L2 = recallable episodes/graph/summaries; L3 = cold archives. Implemented with existing docs/components/metadata, no new table.
- Persona revision independent of state/memory revision; CAS + idempotency namespace `owner/persona/personaId/idempotencyKey`; freeze protection; no implicit GM self-modification through narrative.
- Persona Response = bounded core view plus references; history growth must not change default read cost. GM06/GM10 measure bytes, rows_read, CPU, bodies read, P50/P95.

## 9. Observability

Each tool call records: tool name, trace ID, authority, full scope, revision(s), data bytes + envelope bytes, D1 rows_read/written, Worker CPU, P50/P95, truncated/omitted, cache hit, error code. Secrets and sensitive state bodies are never logged. The V3 production path currently lacks rows_read/CPU instrumentation; this is part of Task 7.

## 10. Schema/index impact

Minimum P0/B/C work uses existing tables and composed keys (see §5 and `docs/noa-adapt-002-phase-a.md` §7). Candidate additions — `campaign_id` on `noa_v3_tx`, V3 alias/entity-event indexes, persona L0 metadata — each require an ADR and must be bounded, resumable, idempotent, verifiable, and non-destructive to history. No Manifest modification, no re-import, no historical deletion.

## 11. Out of scope

V2→V3 re-migration, authority cutover, storage-core rewrite, new persona DB, unbounded prompts, vector DB, Worker-internal LLM agent, general distributed transactions, full time-travel, doupo/NOA-specific kernel branches.
