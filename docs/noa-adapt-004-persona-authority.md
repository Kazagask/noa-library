# NOA-ADAPT-004 — Persona Authority & Cross-Campaign Continuity

Local engineering contract only. No hosted database migration, Sites deployment, unfreeze or switchover is performed by this work.

## 1. Authority model

| Domain | Storage | Effective role |
| --- | --- | --- |
| Global Persona | `noa_v3_doc(family='persona', slot='')` | Sole authority for cross-world identity, protocol, boundaries, affinity display, narrative identity, commemorative flags, appearance and persona memory; stores only bounded refs/fingerprints for bonds and items |
| Campaign Binding | `noa_v3_doc(family='persona:<campaignId>', slot='')` | Historical migration evidence plus campaign-only context: world access, embodiment, campaign relations and authorized world-layer state |
| Persona History | `noa_v3_collection_item` under `campaign_id='persona'`, `worldline_id='noa'` | Sole authority for `ledger` item bodies and ADAPT-004 `bonds` bodies; also holds bounded `episodes` and `artifacts` records |

After migration the binding document is not deleted and its declared V2 hash remains unchanged. Cross-world persona fields still physically present in that historical document are excluded from `persona_binding` views and never merged into `core`. The global document no longer contains an inline `parts.inventory` array; `summary.personalItemSummary` is only a count/fingerprint/ref derived from the `ledger` collection, never a second fact source.

## 2. Version fields

- `revision`: global Persona CAS/authority revision, advanced by the existing global rule (`expectedGlobalRevision + 1`).
- `schemaVersion`: data-structure version set to `2` by the maintenance migration.
- `version`: compatibility field mapped to `schemaVersion` after migration; `versionSemantics='compat-schema-version'` is returned by reads and bootstrap.
- Campaign Binding `revision` and `version` are emitted only under `campaignBinding` / `persona_binding`; they are never copied to the global revision.

`session_bootstrap` and `persona_load` share `resolveEffectivePersona()`. Both emit the same global `revision`, `schemaVersion`, compatibility `version` and `versionBasis='compat-schema-version'`. Bootstrap also emits `source:'persona'`, `readRef`, and a separate `campaignBinding` object with its own revision/version/readRef. The default `persona_load` envelope keeps these fields under the legacy 4 KB budget; campaign Binding revision/version never overwrite the global fields.

## 3. Effective read rules

- `persona_load()` always resolves the global Persona first; it does not depend on an active Campaign to recover the formal persona.
- `persona_load({campaignId})` returns the same global Persona and adds a separate `persona_binding` domain.
- `part:'identity'|'protocol'|'boundaries'|'bond'|'preferences'|'summary'|'inventory'|'episodes'|'artifacts'` are global reads and require no Campaign context.
- `part:'binding'` is a standalone Campaign Binding read.
- `part:'bonds'` uses the new stable-ID `bonds` collection with `h1.*` cursors and `LIMIT + 1`.
- Default history probes remain `ledger`, `episodes`, `artifacts`; bonds are not probed by default, so default response size does not grow with bond history.

## 4. Stable identifiers

- Bonds: `bond-<first 16 hex of stable identity hash>` where the identity is only `source_save_id` when present, otherwise the bond `name`. Mutable full-record fields such as `numeric_effect`, `description`, grade or status never participate in the ID. The ID is persisted in the global `confirmedBonds`/`bondRefs` and in the `bonds` collection row; full bond facts live only in the collection.
- Inventory: existing stable business `id` (for SAVE-481, `NOA_BLUEBERRY_NECTAR_01`). Full item bodies live only in the `ledger` collection.
- Artifact: existing immutable `sha256` of the original profile asset.

Repeated migration returns the existing receipt only while that receipt is still effective. After rollback the same idempotency key is rejected with `migration_not_effective`; a new maintenance key is required. A different migration content under the same key is rejected as `idempotency_conflict`.

## 5. Maintenance migration route

The migration is not an MCP tool and does not change the ordinary `persona_update` whitelist. It uses a dedicated `NOA_PERSONA_MIGRATION_SECRET` and the Sites-authenticated repair identity for authorization, plus the isolated-recovery gate for environment safety. It never falls back to the older `NOA_REPAIR_SECRET`. The data owner is always the server-fixed `NOA_RECOVERY_OWNER`; `NOA_REPAIR_OWNER` authenticates the caller and is never used as the D1 data owner.

Route: `POST /api/persona-migrate`

Required headers:

- `content-type: application/json`
- `x-noa-persona-migration-secret: <NOA_PERSONA_MIGRATION_SECRET>`
- `oai-authenticated-user-id: <NOA_REPAIR_OWNER>` if a Sites identity header is present

Environment requirements:

- `NOA_PERSONA_MIGRATION_SECRET` configured; `x-noa-repair-secret` / `NOA_REPAIR_SECRET` is never accepted by this route
- `NOA_REPAIR_OWNER` configured as the Sites-authenticated caller identity
- `NOA_RECOVERY_MODE=isolated`
- `NOA_RECOVERY_OWNER` configured; the route rejects missing recovery owner or non-isolated mode

Request-body `owner`, `ownerId` and `dataOwner` fields are removed before the engine call and cannot select or override the data owner. The protected Service Access calling convention is unchanged: a gateway-authenticated caller without a Sites identity header is still admitted only with the valid dedicated migration secret and isolated recovery configuration. Old and new credentials are not interchangeable between `/api/persona-migrate` and the legacy repair routes.

Body ops:

| op | Purpose |
| --- | --- |
| `dry-run` | Validate current source, produce a stable plan token (migrationId, plannedAt, source fingerprint, target hash, key classification and planFingerprint) without writing |
| `apply` | Require the confirmed plan token, revalidate source and classification, stage → verify → CAS publish global doc + only newly inserted indexed rows + status + receipt → cleanup staging |
| `status` | Read migration status document |
| `rollback` | Capture head CAS baseline first, verify actual document/state/collection fingerprints, then restore previous document and delete only recorded inserted keys |

Dry-run and apply require `campaignId`, `expectedSourceVersion`, `expectedSourceHash`, `expectedSourceFingerprint`, `expectedGlobalRevision` and `idempotencyKey`. Apply additionally requires the `plan` returned by dry-run; a changed plan, timestamp, source fingerprint, target hash, inserted/reused classification or collection fingerprint is rejected as `plan_drift` and requires a fresh confirmed dry-run. Staging documents and staging collection rows are isolated by `migrationId` so separate migrations cannot overwrite or clean each other's data.

The trusted `expectedSourceFingerprint` is computed from the current authoritative `persona:SAVE-481` document in the target environment, using `personaSourceFingerprint(binding, campaignId)` or an independent reproduction of its canonical input. Backups and private fixtures are cross-checks only. A fingerprint from a demo fixture or `campaignId='demo'` must never be substituted for the real SAVE-481 source. After dry-run, the maintainer must confirm the returned `plan` token and submit it verbatim to `apply`; any drift requires a fresh confirmed dry-run.

The route is default-denied outside the isolated maintenance context. Normal MCP reads and `persona_update` never trigger migration.

## 6. Write boundary

Ordinary `persona_update` still accepts only `parts` with `identity|voice|boundaries|relationship|preferences|summary`. ADAPT-004 additionally rejects protected nested facts including `confirmedBonds`, `bondRefs`, `affinityDisplay`, `commemorativeFlags`, narrative authority, formal description/dialogue, narrative identity, personal item summary, artifact refs, inventory and provenance. These facts change only through the explicit maintenance migration/rollback path.

SAVE-465 and all `world_access` data remain Campaign-scoped and ended authorization is never reactivated.

## 7. Budgets

Persona remains 16,000 B and Bootstrap remains 5,000 B. Pagination remains `h1.*` + index range + `LIMIT + 1`; no `COUNT(*)`, no full-history load, and no legacy inline fallback. After migration `part:'inventory'` is the authoritative paged read for item quantities. The large-history regression proves default response bytes and `read.sqlRows` do not grow with 1,000 synthetic records in each indexed collection.

## 8. Fixture and evidence governance

Public fixture stays synthetic. Real R1550 persona evidence is read only from the ignored local path `deploy/data/private/r1550-persona.json` when present. Original Binding V2 hash `274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315` is preserved as evidence; the migrated global document gets a new independent hash. The unresolved V1 hash discrepancy remains a documented historical evidence gap.
