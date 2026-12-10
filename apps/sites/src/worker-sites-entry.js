// REVIEW-004B static WebAssembly import. Sites' bundler compiles this asset
// into a WebAssembly.Module before the Worker starts; no runtime compilation.
import wasmModule from './RELEASE_SYNC.wasm';

globalThis.__NOA_QUICKJS_WASM_MODULE__ = wasmModule;

export { default } from './worker.js';
