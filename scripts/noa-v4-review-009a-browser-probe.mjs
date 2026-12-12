/**
 * REVIEW-009A local browser feasibility probe.
 *
 * Runs the generated interactive host with a stub App in real Chrome to prove
 * that NOA-authored inline CSS/JS assets mount, handle input/click/slider DOM
 * events and keep local UI state. This is local engine evidence only; the
 * authenticated ChatGPT host click test remains a NOA/user handoff.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../apps/sites/src/shared-hash.ts';
import { interactiveMcpAppHtml } from '../apps/sites/src/mcp-interactive-ui.js';
import { probeBundle } from '../apps/sites/probe/probe-bundle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const bundle = probeBundle();
const temp = mkdtempSync(join(tmpdir(), 'noa-009a-browser-'));
const assertions = [];

function hostFor(asset) {
  const html = interactiveMcpAppHtml('const App = globalThis.__StubApp;');
  const view = {
    asset: { assetId: asset.assetId, version: asset.version, surface: asset.surface,
      format: asset.format, html: asset.html, digest: 'browser-digest' + asset.version },
    bindings: [],
    viewData: {
      receipt: { campaignId: 'PROBE009A', worldlineId: 'wl-main', appliedRevision: 7 + asset.version },
      data: { availableActionIds: ['probe.note'], count: asset.version, marker: 'v' + asset.version + '-interaction' }
    },
    receiptId: 'browser-receipt-' + asset.version,
    revision: 7 + asset.version
  };
  const stub = `<script>
window.__StubApp = class {
  async connect() {
    this.ontoolinput?.({ arguments: { campaignId: 'PROBE009A', worldlineId: 'wl-main', surface: 'probe.interactive' } });
    this.ontoolresult?.({ structuredContent: ${JSON.stringify(view).replace(/</g, '\\u003c')} });
  }
  async callServerTool(call) {
    if (call.name === 'ui_view') return { structuredContent: window.__VIEW };
    if (call.name === 'action_execute') return { structuredContent: { receipt: { id: 'browser-receipt', appliedRevision: 99 } } };
    throw new Error('unexpected tool ' + call.name);
  }
};
window.__VIEW = ${JSON.stringify(view).replace(/</g, '\\u003c')};
<\/script>`;
  const interaction = `<script>
setTimeout(function () {
  var q = document.getElementById('q');
  if (!q) return;
  q.value = '火'; q.dispatchEvent(new Event('input'));
  var role = document.getElementById('role'); role.value = 'MID'; role.dispatchEvent(new Event('change'));
  var budget = document.getElementById('budget'); budget.value = '75'; budget.dispatchEvent(new Event('input'));
  var cards = document.querySelectorAll('#candidates .card');
  if (cards[0]) cards[0].click();
  var marker = document.createElement('div');
  marker.id = 'probe-assert';
  marker.textContent = 'cards=' + cards.length + ' state=' + document.getElementById('local').textContent
    + ' receiptScope=' + JSON.stringify(window.__LAST_EXECUTE || null);
  document.body.append(marker);
}, 100);
<\/script>`;
  // file:// blocks ES-module CORS in Chrome; the probe uses the same script
  // body in a classic async wrapper so the local engine can execute it.
  const classic = html
    .replace('<script type="module">', '<script>(async function () {')
    .replace('</script>\n</body>', '})();\n</script>\n</body>');
  return classic
    .replace('<script>(async function () {', stub + '\n<script>(async function () {')
    .replace('</body>', interaction + '\n</body>');
}

function run(asset, expected) {
  const file = join(temp, 'probe-v' + asset.version + '.html');
  writeFileSync(file, hostFor(asset), 'utf8');
  const result = spawnSync(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(file).href
  ], { encoding: 'utf8', timeout: 60000 });
  const dom = result.stdout ?? '';
  writeFileSync(join(temp, 'dom-v' + asset.version + '.html'), dom);
  for (const pattern of expected) {
    if (!pattern.test(dom)) throw new Error('v' + asset.version + ' browser assertion failed: ' + pattern
      + ' | tail=' + dom.slice(-2500));
  }
  assertions.push({
    version: asset.version,
    domBytes: dom.length,
    checks: expected.map(String),
    state: dom.match(/id="probe-assert">([^<]*)/)?.[1] ?? null
  });
}

try {
  run(bundle.assetV1, [
    /交互式 UI 探针 · V1/,
    /本地状态：搜索=火 位置=MID 滑块=75/,
    /cards=1/,
    /选中=不知火舞/
  ]);
  run(bundle.assetV2, [
    /V2 · 网格候选/,
    /命中 1/,
    /V2 本地状态：搜索=火 位置=MID 滑块=75/,
    /cards=1/
  ]);
  const report = {
    ok: true,
    engine: 'local Chrome headless (not the authenticated ChatGPT host)',
    assertions,
    note: 'V1/V2 assets are published business assets delivered through ui_view structuredContent; no Worker source changed between runs.'
  };
  const text = JSON.stringify(report, null, 2) + '\n';
  writeFileSync(join(ROOT, 'reports', 'noa-v4-review-009a-browser-probe.log'), text);
  process.stdout.write(text);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
