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
mkdirSync(dist, { recursive: true });

const uiSdk = await build({
  absWorkingDir: sites,
  stdin: {contents: 'export { App } from "@modelcontextprotocol/ext-apps"', resolveDir: sites},
  bundle: true, write: false, format: 'iife', globalName: 'NoaMcpAppSdk',
  platform: 'browser', target: 'es2022', minify: true
});
const define = { NOA_BUNDLED_APP_SDK: JSON.stringify(uiSdk.outputFiles[0].text) };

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
  define, external: ['node:crypto'], plugins: [externalWasm]
});
copyFileSync(join(sites, 'src', wasmName), join(dist, wasmName));

// Node/local artifact: no hosted WASM import; package loader is allowed here.
await build({
  absWorkingDir: sites,
  entryPoints: ['src/worker.js'],
  outfile: 'dist/server/index.node.js',
  bundle: true, format: 'esm', platform: 'node', target: 'es2022',
  define, external: ['node:crypto']
});

const sitesBundle = readFileSync(join(dist, 'index.js'), 'utf8');
if (!sitesBundle.includes('from "./RELEASE_SYNC.wasm"') || sitesBundle.includes('new WebAssembly.Module'))
  throw new Error('Sites bundle must keep the static WASM import and contain no runtime WASM compilation');

console.log(JSON.stringify({
  ok: true,
  sitesWorker: join(dist, 'index.js'),
  sitesWorkerSha256: sha256(join(dist, 'index.js')),
  wasm: join(dist, wasmName),
  wasmSha256: sha256(join(dist, wasmName)),
  nodeWorker: join(dist, 'index.node.js'),
  nodeWorkerSha256: sha256(join(dist, 'index.node.js'))
}));
