# NOA-V5.1-REWORK-001 — Presentation layer rework (A2UI-first)

Status: **implemented and locally verified; NOT released, NOT accepted, hosted INFRA-001 deployment BLOCKED** (owner ChatGPT Sites credentials are not available to this session).

- Branch: `feature/noa-v5.1-a2ui-first`
- Source commit (gate-tested): `7e63399f6fc967109ecd1304d9515f51ca696773` (tree `146d3b983c4d68ea2d9140fbcbc1cb3c86602eb1`)
- Gate report: `reports/local-gate.json`
- Scope guard respected: no production release, no legacy asset migration, no formal story writes, no V5.2 work.

## 1. What changed

| Module | Role |
|---|---|
| `apps/sites/src/a2ui-theme.js` (new) | Single source of NOA design tokens: star-night violet × silver, mobile-first, light/dark/host themes via CSS variables, no bare browser controls, shared by standalone Web shell and MCP App frame. |
| `apps/sites/src/a2ui-view.js` (new) | Deterministic ViewModel → A2UI component-tree conversion (official basic components + NOA catalog extensions). Structured `fallback` renders labelled cards/tables in business language; raw JSON only via explicit `devJson` behind the admin developer-mode switch. Built-in templates `world.overview`, `noa.home`, `library.reader`, `admin.center`. |
| `apps/sites/src/a2ui-catalog.js` | NOA catalog v1 expanded to 22 extension components (`Badge`, `Avatar`, `Accordion`, `Switch`, `Select`, `Radio`, `Table`, `Timeline`, `Heading`, `Hero`, `Loading`, `Skeleton`, `EmptyState`, `ErrorState`, `Grid`, `CardHeader`, plus `Svg`, `Progress`, `Chart`, `RichMarkdown`, `ItemGrid`, `LocalOrder`) with dynamic string/number/list binding schemas. |
| `apps/sites/src/a2ui-host.jsx` | Host owns skeleton/navigation/lifecycle. Four top-level pages (世界 / 诺娅 / 图书馆 / 管理) with exactly four visible tabs; 跑团 tab is defined but hidden/disabled and has no route. Template runtime: `RegisteredSurface` executes only declared action bindings through the Action Gateway with in-page confirm, receipt display, idempotent lock and authoritative post-transaction refresh; preview mode never commits; independent drafts per mounted instance (inline/page share renderer with separate data models; drawer/modal use native `<dialog>`). |
| `apps/sites/src/a2ui-director.js` (new) | Per-copy director rules: bounded normalization (scenes/intents ≤8, keywords ≤12, roles default `owner,gm`, priority 0–100, budget 256–8192) and `matchTemplates` scoring (scene +30, intent +30, keyword +8, free-text tokens +2 capped at 6). Output is a call contract only: template ID, call params, mounts, usage conditions — never component layouts. |
| `apps/sites/src/a2ui-template.js` | Template field allow-list, component/graph checks, draft ≤4 KiB with `/draft/<name>` bindings only, action bindings ≤16 and referenced by a Button, SDK `MessageProcessor` schema validation (failures surface as `A2UI 布局校验失败：…`). |
| `apps/sites/src/storage-v3.js` | New `action_manage` ops: `listA2uiVersions`, `rollbackA2ui` (CAS to an earlier immutable version, active template never edited), `validateA2ui`, `directorQuery`. `ui_view` A2UI branch now fails `record_not_found` when the parameterized authoritative record is missing, and passes `params`/`meta` into the data model. `session_bootstrap includeA2ui=true` returns a bounded (8) capability index derived from `matchTemplates`. |
| `apps/sites/src/tools.js`, `packages/core/mcp-registry.ts` | Tool schemas/descriptions updated for the new ops and fields (tool count unchanged). |
| `apps/sites/scripts/build.mjs` | Windows fix: zod v3 alias for `@a2ui/*` importers normalizes `\` to `/`. |
| `apps/sites/scripts/a2ui-browser-acceptance.mjs` | Expanded local browser acceptance (synthetic transport) with full 375/390/402/430 matrices for the standalone Web shell and the MCP App renderer. |

Unchanged authority: Action Gateway + deterministic kernel remain the only business execution/state authority. No new dynamic-HTML path, no second transaction system, no ECS authority. Legacy `/` page and existing HTML asset endpoints remain for compatibility only (explicitly out of this cycle's migration scope).

## 2. Pages

- **世界**: hero with world title/status, revision/worldline line, current clock & scene, event timeline, todo ItemGrid, dynamic registered templates (input for `idParameter`, mount buttons 内嵌/页面/抽屉/弹窗), recent activity, world archive index.
- **诺娅**: hero portrait (synthetic SafeSvg art, no migrated assets), authoritative profile card, personality preset radio (separate CAS save), outfit radio with preview-then-save, pendant select, model/reasoning inputs, personal memory timeline, personal artifacts, Skill/chat clearly marked 待接入 (disabled, no fake buttons).
- **图书馆**: category buttons (人物/势力/空间/时间/世界书/权威档案), keyword filter, record list → card view with structured fallback, unloaded slices, fields browser, progressive value loading, typed edit form (string/number/boolean/json) with explicit confirm card and authoritative readback at the new revision.
- **管理**: seven modules — 世界管理, 资产管理 (digest verify via R2 read-back), A2UI 注册 (versions, activate/rollback/deactivate with confirm, mount validation, template workbench: validate / preview / publish immutable version), Action 管理 (read config, enable/disable with confirm), 导演规则 (match form returning call contracts + rule index), 数据管理, 系统诊断. Raw JSON only when developer mode is explicitly switched on.

## 3. Local verification (bound to `7e63399`)

`node scripts/test-gate.mjs` (with `PLAYWRIGHT_PATH`/`CHROMIUM_EXECUTABLE`, `NOA_GATE_TIMEOUT_MS=2400000`):

- checks: `tests, skipped, worktreeClean, commitMatch, smoke, build, boundary, typecheck` all `true`
- tests: **420 pass / 0 fail / 0 skipped**
- new `tests/noa-v5.1-rework.test.ts` 4/4: director rules & matching; template structural validation; ViewModel→A2UI conversion & theme resolution; workerd (Miniflare) D1+R2 flow: publish → R2 object → activate → parameterized scoped `ui_view` → director query → version inventory → CAS rollback → missing record `record_not_found` → deactivate → zero world mutation, plus SDK schema validation via `validateA2ui` (`unknownProp` rejected).
- `tests/miniflare-d1.test.ts` 2/2 — includes the V5.1 workerd D1+R2 smoke.
- `tests/noa-v5-akasha-world.test.ts` 10/10 — browser smoke against the bundled Node Worker over real HTTP, selectors aligned to the reworked UI, same assertions (auth 401, 4 nav buttons, publish/activate/render in 4 mounts with isolated drafts, worldline switch clears instances, persona slices saved independently, deactivate, unchanged revisions/hashes/RNG, then explicit Action write with receipt and readback).
- Build artifacts (unchanged across builds): `index.js` `1288037465266ecd71c24196972c4d9168aad4bb9f542e4803d6d428fa782604`; `index.node.js` `572c3d84d7dee17f23aeb072fdd45076e709f6f4ae1da754264057eb206b77b8`; `RELEASE_SYNC.wasm` `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`. Source manifest root: `3bff658b20d73c6a9d70ba2552638d90d8c048fe3bfecc880f9c852f06367085`.
- Browser acceptance `apps/sites/scripts/a2ui-browser-acceptance.mjs` (synthetic transport, not hosted): all four PASS lines; 24 screenshots in `reports/noa-v5.1-rework-001-screens/` (web-{375,390,402,430}-{world,noa,library,admin}.png and mcp-app-{375,390,402,430}-{world,gallery}.png), with horizontal-overflow and page-error assertions.

## 4. Hosted / INFRA-001 status — BLOCKED

No hosted deployment or hosted verification was possible from this session:

- Connected Cloudflare account (`user:54d6372b7bef1972e2b507ae6e6aa93e`, account `ac8dc8f0d0c6a0c029d6f59971baddca`) lists **0 Workers, 0 D1 databases, 0 R2 buckets** — the NOA ChatGPT Sites resources are not reachable through it.
- `https://noa-library.suedeebony512.chatgpt.site/api/health` and `/world` return **HTTP 401 "Sign in required"** (owner-gated Sites gateway); no owner session is available here.
- No `SITES_URL`, `SITES_SERVICE_TOKEN` or `NOA_MACHINE_SECRET` is present in the environment; `apps/sites/.openai/hosting.json` holds a placeholder project id.
- `workbuddy_sites_deploy` targets workbuddy.host sandboxes, not the ChatGPT Sites INFRA-001 project, and was deliberately not used as a substitute.

Consequently these P0 acceptance items remain **not verified on host**: Worker version/build artifact, hosted D1 identity/binding, hosted R2 private bucket + `NOA_ASSETS` binding, hosted MCP `tools/list` and op schemas, hosted A2UI register/query/activate/deactivate/version ops, hosted MCP App Resource path, hosted standalone Web load path. Local workerd/Miniflare with real D1+R2 APIs and the bundled Node Worker cover the same code paths only in emulation.

## 5. Known defects / unfinished

- Real iPhone Safari check pending author device testing.
- Author visual adjudication of the four pages and MCP App renders pending (screenshots produced; this agent could not view PNGs in this session).
- Hosted INFRA-001 deployment and hosted business acceptance blocked as above.
- Legacy asset/media migration and old HTML retirement are deferred by directive; `/` still serves the legacy page and `/play` remains reserved without a route.
- NOA page model execution, Skill catalog and chat are unconnected placeholders by design.
- Director matching is deterministic rule/keyword scoring only (no semantic model), and bootstrap exposes at most 8 capability entries — by design for this cycle.
- In plain Node, `@a2ui/web_core` resolves zod v4 and SDK schema parsing fails; unit tests therefore assert structural validation in Node and full SDK schema validation inside workerd (`validateA2ui`). The production bundle aliases zod v3 for `@a2ui/*` and is unaffected.
