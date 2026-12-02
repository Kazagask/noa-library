# NOA-ADAPT-004 — Persona Authority & Cross-Campaign Continuity

Local engineering contract only. No hosted database migration, Sites deployment, unfreeze or switchover is performed by this work.

## 1. Authority model

| Domain | Storage | Effective role |
| --- | --- | --- |
| Global Persona | `noa_v3_doc(family='persona', slot='')` | Sole authority for cross-world identity, protocol, boundaries, bonds, affinity display, personal item summary, narrative identity, commemorative flags, appearance and persona memory |
| Campaign Binding | `noa_v3_doc(family='persona:<campaignId>', slot='')` | Historical migration evidence plus campaign-only context: world access, embodiment, campaign relations and authorized world-layer state |
| Persona History | `noa_v3_collection_item` under `campaign_id='persona'`, `worldline_id='noa'` | Bounded indexed records for `ledger`, `episodes`, `artifacts`, and ADAPT-004 `bonds` |

After migration the binding document is not deleted and its declared V2 hash remains unchanged. Cross-world persona fields still physically present in that historical document are excluded from `persona_binding` views and never merged into `core`.

## 2. Version fields

- `revision`: global Persona CAS/authority revision, advanced by the existing global rule (`expectedGlobalRevision + 1`).
- `schemaVersion`: data-structure version set to `2` by the maintenance migration.
- `version`: compatibility field mapped to `schemaVersion` after migration; `versionSemantics='compat-schema-version'` is returned by reads and bootstrap.
- Campaign Binding `revision` and `version` are emitted only under `campaignBinding` / `persona_binding`; they are never copied to the global revision.

`session_bootstrap` and `persona_load` share `resolveEffectivePersona()`. Bootstrap emits a compact persona object with `personaId`, global `revision`, `schemaVersion`, `version`, `versionBasis`, `source:'persona'`, `readRef`, and a separate `campaignBinding` object with its own revision/version/readRef. The default `persona_load` envelope keeps `id`, `personaId`, `domain`, `revision` and `schemaVersion` under the legacy 4 KB budget; the compatibility `version` remains authoritative in the stored global document and in bootstrap.

## 3. Effective read rules

- `persona_load()` always resolves the global Persona first; it does not depend on an active Campaign to recover the formal persona.
- `persona_load({campaignId})` returns the same global Persona and adds a separate `persona_binding` domain.
- `part:'identity'|'protocol'|'boundaries'|'bond'|'preferences'|'summary'|'inventory'|'episodes'|'artifacts'` are global reads and require no Campaign context.
- `part:'binding'` is a standalone Campaign Binding read.
- `part:'bonds'` uses the new stable-ID `bonds` collection with `h1.*` cursors and `LIMIT + 1`.
- Default history probes remain `ledger`, `episodes`, `artifacts`; bonds are not probed by default, so default response size does not grow with bond history.

## 4. Stable identifiers

- Bonds: `bond-<first 16 hex of stable content hash>`. Array position, mutable name and display text are never used as the unique identity. The ID is generated once and persisted in the global `confirmedBonds`, `bondRefs` and the `bonds` collection row.
- Inventory: existing stable business `id` (for SAVE-481, `NOA_BLUEBERRY_NECTAR_01`).
- Artifact: existing immutable `sha256` of the original profile asset.

Repeated migration with the same source fingerprint and idempotency key returns the existing receipt without inserting duplicate rows. A different migration content under the same key is rejected.

## 5. Maintenance migration route

The migration is not an MCP tool and does not change the ordinary `persona_update` whitelist. It uses the existing repair secret/owner and isolated-recovery gate.

Route: `POST /api/persona-migrate`

Required headers:

- `content-type: application/json`
- `x-noa-repair-secret: <NOA_REPAIR_SECRET>`
- `oai-authenticated-user-id: <NOA_REPAIR_OWNER>` if a Sites identity header is present

Environment requirements:

- `NOA_REPAIR_SECRET` and `NOA_REPAIR_OWNER` configured
- `NOA_RECOVERY_MODE=isolated`

Body ops:

| op | Purpose |
| --- | --- |
| `dry-run` | Validate current source revision/hash and report target document, stable keys, bytes and hashes without writing |
| `apply` | Stage → verify → CAS publish global doc + indexed rows + status + receipt → cleanup staging |
| `status` | Read migration status document |
| `rollback` | Validate applied revision/hash and exact target keys, then restore previous document and delete only recorded keys |

Common fields: `campaignId`, `expectedSourceVersion`, `expectedSourceHash`, `expectedGlobalRevision`, `idempotencyKey`. `expectedSourceFingerprint` may additionally pin the exact current source content fingerprint.

The route is default-denied outside the isolated maintenance context. Normal MCP reads and `persona_update` never trigger migration.

## 6. Write boundary

Ordinary `persona_update` still accepts only `parts` with `identity|voice|boundaries|relationship|preferences|summary`. ADAPT-004 additionally rejects protected nested facts including `confirmedBonds`, `bondRefs`, `affinityDisplay`, `commemorativeFlags`, narrative authority, formal description/dialogue, narrative identity, personal item summary, artifact refs, inventory and provenance. These facts change only through the explicit maintenance migration/rollback path.

SAVE-465 and all `world_access` data remain Campaign-scoped and ended authorization is never reactivated.

## 7. Budgets

Persona remains 16,000 B and Bootstrap remains 5,000 B. Pagination remains `h1.*` + index range + `LIMIT + 1`; no `COUNT(*)`, no full-history load, and no legacy inline fallback. The large-history regression proves default response bytes and `read.sqlRows` do not grow with 1,000 synthetic records in each indexed collection.

## 8. Fixture and evidence governance

Public fixture stays synthetic. Real R1550 persona evidence is read only from the ignored local path `deploy/data/private/r1550-persona.json` when present. Original Binding V2 hash `274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315` is preserved as evidence; the migrated global document gets a new independent hash. The unresolved V1 hash discrepancy remains a documented historical evidence gap.
