# NOA-V4-REVIEW-009A — Interactive UI probe: usage and handoff

Baseline: `feature/noa-v4-isolation` @ `610f98a` plus this probe. Production remains HOLD.

## 1. What was added (and what was not)

| Added | Purpose |
| --- | --- |
| `ui://noa/host/v3.html` | Opt-in probe host. Official MCP Apps `App` SDK Bridge; renders a dynamically published asset and exposes one narrow `noa` object. |
| `html-interactive/v1` UI asset format | Self-contained HTML5 document with inline CSS/JS, published through `action_manage`. |
| `apps/sites/probe/probe-program.js` | Independent probe Program. No GODS rules, no RNG draw. |
| `apps/sites/probe/interactive-ui-v{1,2}.html` | V1/V2 probe assets with Chinese search, role filter, slider, candidate click, local state and submit/read actions. |
| `apps/sites/probe/probe-bundle.mjs` | Digested Program/Asset/Config builder used by tests and by Sites/NOA publication. |
| Tests `MAPP-08`..`MAPP-11` | Resource contract, real Program→Asset→receipt pipeline and V1→V2 hot update, unsafe-asset rejection, bridge scope enforcement. |
| `scripts/noa-v4-review-009a-browser-probe.mjs` | Local real-Chrome engine evidence (not an authenticated host test). |

Not added: full UI SDK, new MCP tools, GODS-specific UI or rules in the Worker, nested iframe/dynamic URI
dependencies, V3 kernel changes, Action SDK refactor, production deployment.

## 2. Asset contract (`html-interactive/v1`)

```js
{
  schema: 'noa-v4-ui-asset/v1',
  assetId: 'probe.interactive.panel',
  version: 1,                       // immutable; publish 2 for changes
  surface: 'probe.interactive',
  format: 'html-interactive/v1',
  html: '<!doctype html><html>…<style>…</style><script>…</script>…</html>',
  bindings: []                      // required array; may be empty
}
```

Constraints enforced at publication: full HTML5 document, ≤ 20 000 chars; no external script `src`,
`<link>`/`<iframe>`/`<object>`/`<embed>`/`<base>`, external `src`/`href` URLs, `javascript:` URIs, inline
`on*=` attributes, `fetch`/XHR/WebSocket/EventSource/dynamic imports, `eval`/`new Function`,
`document.write`/navigation, or meta refresh. The old `html-fragment` format and its 20-button host are
unchanged and remain the default.

## 3. Bridge contract (asset-visible)

Asset scripts run in the host's sandboxed view with SDK object, generic `callServerTool`, network
primitives and `window`/`globalThis` shadowed. Only a **frozen façade** is available; the host control
object (scope/authorization state, view application, listener clearing) stays in the host closure and
is never passed to asset code.

```js
noa.read()                 // ui_view, locked campaign/worldline/surface; never writes
noa.submit(actionId, params)
                           // action_execute with host-supplied expectedRevision and
                           // fresh idempotencyKey, then receipt-bound ui_view refresh
noa.data()                 // JSON snapshot of the latest projection; mutations never reach host state
noa.revision(), noa.allowedActions(), noa.scope(), noa.historical()
noa.onUpdate(listener)     // same-version authoritative projection notification; returns unsubscribe
```

- `actionId` must be listed in the authoritative projection's `viewData.data.availableActionIds`.
- Params may only contain string/number/boolean values (≤16 keys). Scope/revision/idempotency keys are
  rejected. Campaign, worldline and surface come only from tool input; assets cannot override them.
- `noa.data()`/`read()`/`submit()` return detached snapshots. `availableActions()`, `scope()` and the
  façade itself cannot be mutated by the asset; there is no `setScope`/`applyView` in asset scope.
- Local interactions (search, slider, selection) change only DOM state. They never call the Bridge.
- After a successful Action the asset version/digest is unchanged, but `onUpdate` listeners are notified
  with the fresh authoritative projection so the same asset can refresh its own UI without a remount.
- A failed/unknown submission clears `revision`; business actions are blocked until `noa.read()` restores
  authority. There is no automatic replay of a possibly committed Action.
- Historical receipts are read-only: submit is refused, and the read-only refresh re-reads **the same
  receipt**. Applying a projection from a different receipt is rejected, so a historical page cannot mix
  in current authoritative state.
- Final legality, effects, CAS, RNG and receipts remain with the Action Program and V3 kernel.

### Trust boundary (REVIEW-009B)

This is a probe for **trusted, locked, NOA-authored assets only**. Same-page JavaScript shadowing, the
`document` Proxy and regex filtering are presentation guardrails, **not a security sandbox**: they do not
contain arbitrary untrusted code. Do not publish user-supplied or third-party scripts into
`html-interactive/v1`. Full isolation for untrusted assets is intentionally deferred until the real host
capability evidence exists and phase 2 is approved. The server still enforces the real authority boundary
(scope, action allowlist, CAS, RNG, receipts) regardless of what asset JavaScript attempts.

## 4. Publishing / updating a probe asset (NOA)

Use `action_manage` on the independent campaign `PROBE009A` (`wl-main`), never `GODS-UAT-001`:

1. `publishProgram` + `activateProgram` using `probeBundle().program`.
2. `publishAsset` + `activateAsset` for V1; `publishConfig` + `activateConfig` for `configV1`.
3. `action_execute` with `actionId: 'probe.note'`, explicit `expectedRevision`, `idempotencyKey`, and
   params `{ note, tag, budget }`. This produces the real receipt and binds `ui_view` to asset V1.
4. Call `ui_view` with the scope and surface `probe.interactive` to obtain the mounted asset.
5. To update the UI, publish/activate V2 asset and `configV2`, then execute one more Action. `ui_view`
   for the new receipt mounts V2 logic; the V1 receipt still returns the V1 asset. No Worker change.

Local reproduction: `node --test tests/noa-v4-mcp-apps.test.ts` and
`node scripts/noa-v4-review-009a-browser-probe.mjs`.

## 5. Compatibility

- Default `ui_view` resource remains `ui://noa/host/v1.html` (v30 baseline). The interactive host is
  selected only by `NOA_MCP_APP_RESOURCE_URI=ui://noa/host/v3.html`.
- The `ui://noa/host/v2.html` dynamic host stays registered; existing `html-fragment` assets and the
  REVIEW-007A id-only `availableActions` filter and read-only recovery path are untouched.
- The opt-in v3 host is dual-format: when `ui_view` returns `html-fragment`, it renders through the same
  inert whitelisted DOM path (no asset JS evaluation, id-only action filter, read-only recovery). Selecting
  v3 for the probe therefore cannot break GODS-UAT-001 static-panel access on the same deploy.
- No new MCP tool; tool count and schemas are unchanged. Historical receipts remain bound to their exact
  asset version and digest.

## 6. INFRA-001 deployment and rollback (Sites)

1. Keep the current v30 successful deployment and its rollback package untouched. Record its Worker hash
   and active `NOA_MCP_APP_RESOURCE_URI` before deployment.
2. Deploy this commit's Worker build to the isolated INFRA-001 instance only. Set
   `NOA_MCP_APP_RESOURCE_URI=ui://noa/host/v3.html` for the probe plugin registration. Do not change any
   production binding.
3. Confirm `resources/list` includes `ui://noa/host/v3.html` and `tools/list` shows `ui_view._meta.ui.resourceUri`
   pointing to it. Confirm `ui.csp` still has `connectDomains: []` and only the existing esm.sh resource domain.
4. Rollback: redeploy the recorded v30 Worker build and restore its previous env value. Assets are
   immutable versioned records; rollback needs no state rewrite, no migration and no GODS data change.

## 7. Remaining platform handoff (NOA + user)

The following cannot be verified from W's environment and must be observed in the authenticated host:

1. Inline `<script>`/`<style>` survive host rendering; the probe panel mounts.
2. Chinese search, role filter, slider, candidate click and local state work by real user clicks.
3. Submit produces a real receipt and the panel refreshes from that receipt.
4. Publishing V2 and re-entering the plugin shows V2 layout/logic without a Worker redeploy.
5. Attempts to reach unauthorised tool ids or other worldlines are refused; no state/RNG change from local UI.
6. Same-version consecutive operations refresh the panel in place via `onUpdate`; a V1 historical view never
   shows V2 (current) projection data.
7. Host CSP/permission behaviour matches the declared metadata.

Only after these pass should REVIEW-009 phase 2 (full interactive UI SDK) be approved.
