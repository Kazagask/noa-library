# NOA V5.1 — stage 2 functional smoke (no migration)

Scope: development branch feature/noa-v5.1-a2ui-first, initial remote parent 25572174a09e59dd2f7368fc679787562ee84130. No hosted deployment, production changes, migration, or retirement of old HTML. All written test records and object data are synthetic and disposable.

## Functional changes

- Registered template query can select a fixed record ID or a single required string record ID parameter, declared as query.idParameter. ui_view accepts params, mount and expectedRevision. The owner, campaign, worldline and section are not supplied by template parameters. Four mount modes share a single A2UI renderer and registry, with independently mounted data models and draft lifetimes (up to four simultaneous inline/page instances).
- Optional owner/GM-only session_bootstrap includeA2ui=true returns a bounded derived director index (up to eight signatures, readRef for the full registry). No change to the default bootstrap payload; the index can be dropped by response-budget handling and never grants permission. Actual provider prefix-cache measurement remains for the independent agent client.
- Explicit local draft (4 KiB) and official input controls; only writable draft paths, no direct authority binding. Added ItemGrid and LocalOrder (desktop drag, touch-accessible up/down buttons). LocalOrder does not write world state.
- Optional actionBindings map links declared A2UI Button events to existing Action IDs. The shared host confirms, passes scope, observed revision, idempotency key, event source and active layout digest to existing action_execute. The worker verifies the current immutable layout, event/action whitelist, exact parameter keys and literal values, and adds an active-pointer CAS guard to the same authoritative Action transaction. Existing action schema, action revision, RNG, state CAS and idempotency remain unchanged. A receipt is displayed and the same scoped template is refreshed from authoritative state. Unconfirmed writes are locked with a lookup key instead of blindly retried. This is not a new Action engine or Undo implementation.
- Graph validation disallows cycles, unresolved or duplicate component references, unreachable nodes, functions, scripts, arbitrary server tool calls and unsafe bindings. Registration remains bounded.
- Fixed hosted Worker startup: the server used to import the full SDK Basic Catalog, evaluating Lit HTMLElement in workerd. The server now constructs a DOM-free catalog from the pinned package's generated schema definitions, with the full renderer restricted to browser code. Local bundled Worker also loads the same pinned RELEASE_SYNC.wasm from its own directory; hosted Worker still uses static WASM import.
- NOA configuration uses the existing independent Persona CAS and preserves personality/model/skin dimensions. No model execution, chat, Skill execution or image bytes are synthesized. Actual skin/portrait assets remain deferred by the no-migration directive.

## Reproducible acceptance

1. node apps/sites/scripts/build.mjs
2. PLAYWRIGHT_PATH=<installed Playwright entry> CHROMIUM_EXECUTABLE=<Chromium> node --test tests/noa-v5-akasha-read.test.ts tests/noa-v5-akasha-write.test.ts tests/noa-v5-akasha-world.test.ts tests/noa-v5-akasha-action.test.ts tests/sites-admin-export.test.ts tests/miniflare-d1.test.ts tests/noa-v4-action-first-cut.test.ts
3. cd apps/sites; PLAYWRIGHT_PATH=<installed Playwright entry> CHROMIUM_EXECUTABLE=<Chromium> node scripts/a2ui-browser-acceptance.mjs

The local real-HTTP 390px Chromium smoke uses the actual bundled Node Worker, disposable SQLite and filesystem object adapter. Covers auth denial, four tabs, archive read, template publish/activate, inline/page/drawer/modal, independent drafts, worldline switch, real Persona write/read, deactivation, no world revision/memory/RNG/hash difference throughout the read-only scenario, then explicitly authorized synthetic Action confirmation, receipt and independent authoritative readback. Source-level test also verifies wrong event, wrong constant, wrong digest, duplicate submission and disabled layout.

Miniflare exercises the hosted Worker build in workerd with real local D1 and R2 API bindings: publish, R2 listing, activation, parameterized scoped read, director, missing object, deactivation and zero world-state mutation. This is a local Cloudflare runtime emulator, not hosted R2 or INFRA-001. Synthetic renderer test covers safe/unsafe SVG, Markdown + Progress, ItemGrid and accessible local ordering. No Safari/ChatGPT sandbox live UAT; no production migration/release authorization implied.

## Remaining before complete 5.1 release

Hosted binding/INFRA-001 real acceptance, media/legacy HTML migration and history snapshot policy, full admin replacement, real private assets/NOA appearance, actual Skill/model routing and independent chat (EXODUS), exhaustive component/gesture coverage and native iPhone Safari evaluation. No new Undo engine; existing unsupported operations stay unavailable.

Observed result: 66/66 selected regression cases passed, plus separate renderer browser script PASS.
