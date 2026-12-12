# NOA-V4-REVIEW-009 / 009A — Interactive UI SDK feasibility and platform probe

## Baseline checked

- Source branch `feature/noa-v4-isolation`, HEAD `610f98a`, clean, remote HEAD matches.
- Candidate baseline `62e0529` + REVIEW-007A `9cd263b` / `610f98a` are the locked source line.
- REVIEW-008 INFRA-001 v30 deployment and NOA-V4-UAT-001 GODS acceptance are **user handoff facts**, not
  independently verifiable from this checkout: no v30 endpoint, deployment receipt, or plugin registration
  access is present in the session. No claim of independent deployment verification is made.

## First-party platform contract (verified)

Source: `modelcontextprotocol/ext-apps`, `specification/2026-01-26/apps.mdx` (Stable, SEP-1865), read
directly from the official repository. OpenAI `developers.openai.com/plugins/build/chatgpt-ui` and
`app-quickstart` returned `Forbidden` from this environment, so no OpenAI-specific sentence is quoted.

Facts relevant to REVIEW-009:

1. UI resources are predeclared `ui://` resources with `text/html;profile=mcp-app`; content is a valid
   HTML5 document returned by `resources/read`. Hosts discover them via tool `_meta.ui.resourceUri`.
2. Hosts render UI in a **sandboxed iframe**; UI↔host communication is JSON-RPC over `postMessage`.
3. Restrictive default CSP (when `ui.csp` is omitted):
   `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'`.
   **Inline `<script>` and `<style>` are therefore part of the guaranteed baseline.**
4. External static resources require `ui.csp.resourceDomains`; network calls require `connectDomains`;
   nested iframes require `frameDomains`, otherwise `frame-src 'none'`. Hosts MUST NOT allow undeclared
   domains and MAY further restrict. No capability for arbitrary external script loading is guaranteed.
5. Views may call `tools/call` through the host; tools with `_meta.ui.visibility: ["app"]` are callable
   only from the same server and are hidden from the model. Hosts MAY block messages and MUST enforce
   tool visibility.
6. Template/data separation is explicit: a static `ui://` resource plus dynamic `structuredContent`
   from the tool result. Resources MAY be prefetched/cached — asset updates should be verified on a
   fresh tool result, not assumed instant.
7. Life-cycle messages `ui/notifications/tool-input` / `tool-result` and the official `App` SDK
   (`callServerTool`, handlers) are the supported bridge path.

## Local real-browser probe (verified here)

A self-contained HTML5 page using only inline CSS + inline JS under the spec default CSP meta policy
(`connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'`) was run in installed Chrome
(headless, real engine). Result: `input`/`select`/`range` DOM listeners fired, Chinese-name search
filtered a candidate list, slider value was read, and local UI state rendered to DOM
(`state:火|ALL|75|1`). This validates browser-engine behavior, **not** ChatGPT host behavior.

## Real-platform evidence available / missing

Already reported by NOA under UAT-001 (user handoff, not independently re-run here):
native MCP App mount, multiple real BP actions through the Action SDK, V1→V2 UI asset hot update without
Worker redeploy, authoritative state unchanged before/after update, RNG cursor 0.

Still missing for a full REVIEW-009 phase-1 PASS:
- Authenticated ChatGPT Web/iOS session with the v30 isolated plugin.
- Real click test for new interactive controls (search input, role dropdown, slider, local state) inside
  the sandboxed view, plus a check that the host does not strip inline scripts/styles.
- Explicit observation of CSP/permissions on the real host and of asset hot-update visibility after a
  new `ui_view` tool result.
- INFRA-001 v30 endpoint / deployment receipt needed to run real GODS business acceptance.

Environment blockers: browser remote debugging is not enabled (CDP check failed), so no authenticated
host can be driven; no INFRA-001 credentials/URL are present in the session.

## Conservative implementation decision (if authorised to proceed)

Do not rely on nested iframes, dynamic resource URIs, external script/CDN loading inside the asset, or
`fetch`/`connect-src`. Use the spec-guaranteed path only:

- one stable `ui://` host resource (versioned, e.g. `ui://noa/host/v3.html`);
- a new self-contained interactive asset format carrying a full HTML5 document with inline CSS/JS;
- a fixed, minimal bridge exposing only read projection / authorized action submit / authoritative
  refresh / receipt status; scope, revision, idempotency and tool allowlist stay host-side;
- retain `html-fragment` exactly as today for backward compatibility;
- asset HTML is delivered in `ui_view` `structuredContent`, so historical receipts stay bound to the
  exact asset version and no Worker redeploy is needed for asset updates.

This decision does **not** assume any host capability beyond the Stable spec plus what UAT-001 already
observed on the real platform. ChatGPT-specific confirmation remains an external handoff until platform
access is available; no online PASS will be claimed from this session.

## REVIEW-009A decision: PASS WITH CONDITIONS

The user accepted the conservative contract above and changed the division of labour: W delivers the
probe/source/tests and a Sites handoff; Sites deploys it to INFRA-001; NOA and the user perform the
authenticated ChatGPT host click test. W is no longer required to obtain Sites credentials or a logged-in
browser session. Only feasibility work was authorised; the full UI SDK and phase 2 remain unapproved.

Delivered under `610f98a`:

- `ui://noa/host/v3.html` — opt-in host using the official App SDK Bridge, with a fixed narrow `noa`
  bridge (`read`, `submit`, `data`) and no generic `callServerTool` in asset scope.
- `html-interactive/v1` — a second, opt-in UI asset format for self-contained HTML5 + inline CSS/JS.
  External scripts, network access, nested frames, inline event attributes and dynamic code generation
  are rejected at publication time. `html-fragment` is unchanged.
- Probe business assets in `apps/sites/probe/`: one Program, V1 and V2 UI assets, and two Configs.
  V1→V2 is a business-asset publication/activation, not a Worker redeploy.
- Tests MAPP-08..11 and a real-Chrome engine probe (`scripts/noa-v4-review-009a-browser-probe.mjs`).

Verified here: all six probe targets at contract/local-engine level (dynamic asset load, input/search/
click/slider, no authoritative write from local state, real receipt through the constrained bridge,
V1→V2 asset hot update, and bridge/server denial of unauthorised action ids and scope overrides).

Still conditional: authenticated ChatGPT Web/iOS rendering and clicks, host CSP observation, and real GODS
business acceptance. These are explicitly a NOA/user handoff; no online PASS is claimed from this session.

See `docs/noa-v4-review-009a-ui-probe.md` for usage, compatibility, deployment and rollback.

## REVIEW-009B amendments (PASS WITH AMENDMENTS)

Source baseline `4029eb6`, evidence HEAD `9ef3a71`. Five minimum amendments applied without touching the
V3 kernel, Action SDK, MCP tool set or Worker GODS logic:

1. **Bridge split** — `createProbeBridge()` is now host-internal; asset code receives only a frozen
   `createAssetBridge()` façade (`read`, `submit`, `data`, `revision`, `allowedActions`, `scope`,
   `historical`, `onUpdate`). `setScope`, `applyView`, `clearUpdateListeners` and `latest` are absent from
   asset scope. All returned data/authorization values are JSON snapshots, so asset mutations cannot alter
   host state (MAPP-12).
2. **Trust boundary made explicit** — same-page JS shadowing, `document` Proxy and regex filtering are
   documented and displayed in the host as **not a security sandbox**. The probe runs only trusted, locked
   NOA-authored assets; untrusted-script isolation is out of scope and deferred to phase 2 (MAPP-14).
3. **Fragment compatibility** — v3 remains opt-in and the v2 host stays registered. The v3 host detects
   `html-fragment` and renders it through the existing inert whitelist DOM path with id-only action
   filtering and read-only recovery, so a v30/GODS-UAT-001 static panel keeps working on the same deploy
   (MAPP-14/15).
4. **Same-version projection notification** — `noa.onUpdate(listener)` fires on every authoritative view,
   including after a successful Action when the asset version/digest has not changed. Probe V1/V2 assets
   subscribe and re-render from a fresh snapshot instead of relying on a version bump or remount (MAPP-13).
5. **Historical receipt isolation** — historical `noa.read()` re-reads the original receipt, submit stays
   refused, and applying a projection bound to another receipt is rejected. Historical pages cannot mix in
   current authoritative state (MAPP-13).

Verification: MAPP 15/15; real-Chrome engine probe V1/V2 PASS; full regression and gate archived in
`reports/noa-v4-review-009b-gate.log`. Real authenticated ChatGPT host clicks and GODS business acceptance
remain the NOA/user handoff; no online PASS is claimed.
