# V5.1 A2UI foundation (development, not release)

Base main: 145bb0f7156bb2d991c2036069e9d6072bf6bd82.

## Implemented
- Official React renderer and v1.0 wire format; browser bundle pins @a2ui/react 0.17.2, web_core 0.19.0. The published core's binder uses Zod 3 internals, so the build resolves A2UI's Zod imports to the v3 compatibility entry point without changing MCP's Zod 4.
- Existing V5 built-in world UI consumes shared React/A2UI renderer; separate web routes /world, /noa, /library, /admin. /play reserved and hidden. Existing admin root remains during migration.
- Registry uses same V4 UI index records and active pointers, with new a2ui/v1 format and private content-addressed R2 JSON layout. Worker binding name NOA_ASSETS; no hosted binding provisioned by this changeset. Action management ops publishA2ui/readA2ui/listA2ui/activateA2ui/deactivateA2ui. Activation CAS requires expectedDigest (null for new). ui_view reads current scoped V5 record, independent from action receipts. Registry currently restricted to read-only templates with fixed record IDs; dynamic parameters and arbitrary business event bindings are pending.
- Director hints returned by listA2ui, not autonomous context injection. Custom Svg, Progress, Chart and RichMarkdown catalog entries. Markdown is explicit rather than interpreting authoritative Text as markup; sanitized Markdown converts to inert React elements without remote resource loading or live links. SVG parser only allows inert elements and attributes, local gradient reference; no innerHTML injection.
- NOA page reads Persona and saves separate personality/skin preferences via existing persona_update CAS. Actual asset references, rendering, model execution and chat remain pending.
- Existing HTML assets and endpoints remain for compatibility during this branch's migration. This branch must not be shipped as the complete V5.1 cut.

## Validation
Build: node apps/sites/scripts/build.mjs (run from repo or app cwd). Node regression: node --test tests/noa-v5-akasha-read.test.ts tests/noa-v5-akasha-write.test.ts tests/noa-v5-akasha-world.test.ts tests/sites-admin-export.test.ts. At initial run 38 passed, including new registry test with SQLite and in-memory R2 interface. Tests verify duplicates, conflicting versions, stale activation, corrupted objects, scoped authority and unchanged world revision, memory and RNG.
Browser: cd apps/sites; node scripts/a2ui-browser-acceptance.mjs (requires available Playwright and Chromium; optional PLAYWRIGHT_PATH / CHROMIUM_EXECUTABLE). Synthetic transport, 390px viewport; four tabs, scoped world switch, query interaction, NOA skin CAS preserving other preferences, Markdown + Progress in one surface, safe/unsafe SVG. Not Safari, not hosted MCP Apps, not production.

Remaining: real R2 binding and media asset migration, all legacy HTML retirement, complete Catalog including drag/drop/grid, safe dynamic template parameters and Action/Undo interop, director bootstrap exposure, historical snapshots, NOA appearance assets and real configuration workflow validation, full mobile backend migration and independent hosted acceptance. No production data or release touched.

Stage 2 supersedes the limited functionality described above: [functional smoke](./noa-v5.1-stage2-functional-smoke.md). Asset migration remains explicitly deferred.
