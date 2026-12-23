import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sites = resolveSites(here);
function resolveSites(scriptsDir) { return dirname(scriptsDir); }
const dist = join(sites, 'dist/server');
const wasmName = 'RELEASE_SYNC.wasm';
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');

execFileSync(process.execPath, [join(here, 'prepare-quickjs-wasm.mjs')], { cwd: sites, stdio: 'inherit' });
// Recompile the NOA UI Kit Tailwind entry so the inlined CSS can never be stale.
execFileSync(process.execPath, [join(here, 'build-css.mjs')], { cwd: sites, stdio: 'inherit' });
mkdirSync(dist, { recursive: true });

const uiSdk = await build({
  absWorkingDir: sites,
  stdin: {contents: 'export { App } from "noa-apps-ui"', resolveDir: sites},
  bundle: true, write: false, format: 'iife', globalName: 'NoaMcpAppSdk',
  platform: 'browser', target: 'es2022', minify: true
});
const a2ui = await build({
  absWorkingDir: sites,
  entryPoints: ['src/a2ui-host.jsx'],
  bundle: true, write: false, format: 'iife', globalName: 'NoaA2uiHost',
  platform: 'browser', target: 'es2022', minify: true,
  // Published core 0.19.0 binder inspects Zod 3 typeName and unionErrors.
  // Scope the compatibility entry point to this browser bundle only.
  plugins:[{name:'a2ui-zod-compat',setup(b){b.onResolve({filter:/^zod$/},()=>({path:join(sites,'node_modules/zod/v3/index.js')}));}}],
  define: {'process.env.NODE_ENV': '"production"'}
});
const coreZodCompatibility = {name:'a2ui-core-zod-compat',setup(b){
  b.onResolve({filter:/^zod$/},args=>args.importer.replace(/\\/g,'/').includes('/@a2ui/')?{path:join(sites,'node_modules/zod/v3/index.js')}:undefined);
}};
const define = {
  NOA_BUNDLED_APP_SDK: JSON.stringify(uiSdk.outputFiles[0].text),
  NOA_BUNDLED_A2UI: JSON.stringify(a2ui.outputFiles[0].text)
};

// Sites artifact: keep the REVIEW-004B static WebAssembly import intact.
const externalWasm = {
  name: 'external-static-wasm',
  setup(plugin) {
    plugin.onResolve({ filter: /\.wasm$/ }, args => ({ path: args.path, external: true }));
  }
};
await build({
  // Use checkout-relative paths so esbuild's source comments are stable.
  // Absolute entry/out paths previously changed the Worker hash by checkout.
  absWorkingDir: sites,
  entryPoints: ['src/worker-sites-entry.js'],
  outfile: 'dist/server/index.js',
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
  define, external: ['node:crypto'], plugins: [externalWasm,coreZodCompatibility]
});
copyFileSync(join(sites, 'src', wasmName), join(dist, wasmName));

// Node/local artifact: no hosted WASM import; package loader is allowed here.
await build({
  absWorkingDir: sites,
  entryPoints: ['src/worker.js'],
  outfile: 'dist/server/index.node.js',
  bundle: true, format: 'esm', platform: 'node', target: 'es2022',
  // Local bundle's package loader otherwise resolves emscripten-module.wasm
  // relative to dist/server. Use the same pinned WASM already copied there;
  // do not change the hosted artifact's static import.
  banner:{js:'import {readFileSync as noaReadWasm} from "node:fs"; globalThis.__NOA_QUICKJS_WASM_MODULE__ ??= new WebAssembly.Module(noaReadWasm(new URL("./RELEASE_SYNC.wasm", import.meta.url)));'},
  define, external: ['node:crypto'], plugins:[coreZodCompatibility]
});

const sitesBundle = readFileSync(join(dist, 'index.js'), 'utf8');
if (!sitesBundle.includes('from "./RELEASE_SYNC.wasm"') || sitesBundle.includes('new WebAssembly.Module'))
  throw new Error('Sites bundle must keep the static WASM import and contain no runtime WASM compilation');
// V5.1: the independent A2UI MCP App host must be part of the real artifact.
if (!sitesBundle.includes('ui://noa/a2ui/v1.html') || !sitesBundle.includes('noa-a2ui-mcp-host'))
  throw new Error('Sites bundle must contain the independent A2UI MCP App host resource');
// V5.1 UI polish: the shared NOA UI Kit stylesheet (design tokens + Tailwind
// utilities) must be inlined into the artifact for both Web and MCP surfaces.
if (!sitesBundle.includes('--noa-bg-0') || !sitesBundle.includes('noa-theme-light') || !sitesBundle.includes('.noa-overlay'))
  throw new Error('Sites bundle must inline the compiled NOA UI Kit stylesheet');

console.log(JSON.stringify({
  ok: true,
  sitesWorker: join(dist, 'index.js'),
  sitesWorkerSha256: sha256(join(dist, 'index.js')),
  wasm: join(dist, wasmName),
  wasmSha256: sha256(join(dist, wasmName)),
  nodeWorker: join(dist, 'index.node.js'),
  nodeWorkerSha256: sha256(join(dist, 'index.node.js'))
}));
