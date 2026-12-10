#!/usr/bin/env node
/** Verify (or refresh with --update) the pinned RELEASE_SYNC WASM asset. */
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const packageRoot = dirname(require.resolve('@jitl/quickjs-wasmfile-release-sync/package.json'));
const source = resolve(packageRoot, 'dist/emscripten-module.wasm');
const target = resolve(here, '../src/RELEASE_SYNC.wasm');
const update = process.argv.includes('--update');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

if (update || !existsSync(target)) copyFileSync(source, target);
const actual = readFileSync(target);
const expected = readFileSync(source);
if (sha256(actual) !== sha256(expected))
  throw new Error('RELEASE_SYNC.wasm does not match the pinned quickjs-emscripten 0.32.0 package; rerun with --update');

console.log(JSON.stringify({ ok: true, target, bytes: actual.length, sha256: sha256(actual), sourceVersion: '0.32.0' }));
