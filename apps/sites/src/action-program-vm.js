import { mulberry32, isObject } from '../../../packages/core/shared.ts';

const DEFAULT_VM_LIMITS = Object.freeze({
  memoryBytes: 4 * 1024 * 1024,
  stackBytes: 256 * 1024,
  maxCycles: 200_000,
  maxEffects: 32,
  maxOutputBytes: 32 * 1024,
  maxSingleValueBytes: 16 * 1024
});

// Opt-in benchmark hooks. Normal action_execute calls pass no profile object,
// so the hot path does not pay for performance instrumentation.
const profileClock = () => globalThis.performance?.now?.() ?? Date.now();
function markProfile(profile, label, started) {
  if (!profile) return started;
  const at = profileClock();
  profile[label] = (profile[label] ?? 0) + at - started;
  return at;
}

let quickjsPromise;

const nodeHost = () => typeof process !== 'undefined' && Boolean(process.versions?.node)
  && typeof globalThis.WorkerGlobalScope === 'undefined';

async function loadQuickJS() {
  if (quickjsPromise) return quickjsPromise;
  quickjsPromise = (async () => {
    const quickjs = await import('quickjs-emscripten');
    const { getQuickJS, newQuickJSWASMModule, newVariant, RELEASE_SYNC } = quickjs;
    const injected = globalThis.__NOA_QUICKJS_WASM_MODULE__;
    if (injected !== undefined) {
      if (!injected || typeof injected !== 'object') throw new Error('invalid_host_wasm_module');
      // Sites statically imports the pinned .wasm and hands us the compiled
      // WebAssembly.Module; quickjs-emscripten only instantiates it.
      return newQuickJSWASMModule(newVariant(RELEASE_SYNC, { wasmModule: injected }));
    }
    // Local Node execution may use the package loader. Hosted Workers must
    // provide the statically imported module instead of compiling bytes.
    if (nodeHost()) return getQuickJS();
    throw new Error('quickjs_wasm_module_missing');
  })().catch(error => {
    quickjsPromise = undefined;
    throw error;
  });
  return quickjsPromise;
}

// A single deterministic generator advances once per draw. The old helper
// replayed mulberry32 from seed for every draw, making RNG cost grow with the
// cursor. Advancing to the starting cursor once preserves the exact sequence.
function drawGenerator(seed, startCursor) {
  const next = mulberry32(seed);
  for (let i = 0; i < startCursor; i++) next();
  return () => Math.floor(next() * 100) + 1;
}

const jsonHandle = (context, value) => context.unwrapResult(
  context.evalCode(`JSON.parse(${JSON.stringify(JSON.stringify(value ?? null))})`)
);

function evalProgram(context, code) {
  const raw = context.evalCode(code);
  if (raw.error) {
    const dumped = context.dump(raw.error);
    raw.error.dispose();
    const message = isObject(dumped) && typeof dumped.message === 'string' ? dumped.message : String(dumped);
    throw new Error(message);
  }
  const value = context.dump(raw.value);
  raw.value.dispose();
  return value;
}

/**
 * Execute one versioned Action Program in a fresh deterministic QuickJS runtime.
 * The program receives only a bounded JSON view, host-owned RNG and an emit
 * function. It never sees the database, network, environment or host globals.
 */
export async function runActionProgram({ source, params, stateView, rngSeed, rngCursor, rngBudget, now, limits = {}, profile = null }) {
  const effective = { ...DEFAULT_VM_LIMITS, ...limits };
  let mark = profile ? profileClock() : 0;
  const vm = await loadQuickJS();
  mark = markProfile(profile, 'quickjsLoad', mark);
  const runtime = vm.newRuntime();
  runtime.setMemoryLimit(effective.memoryBytes);
  runtime.setMaxStackSize(effective.stackBytes);
  let cycles = 0;
  runtime.setInterruptHandler(() => ++cycles > effective.maxCycles);
  const context = runtime.newContext();
  mark = markProfile(profile, 'runtimeContext', mark);
  const draws = [];
  const nextDrawValue = drawGenerator(rngSeed, rngCursor);
  const effects = [];
  let ctx;
  let rng;
  let emit;
  let draw;
  try {
    ctx = jsonHandle(context, { params, state: stateView, now });
    rng = context.newObject();
    emit = context.newFunction('emit', handle => {
      const effect = context.dump(handle);
      if (!isObject(effect)) throw new Error('effect_must_be_object');
      effects.push(effect);
      return context.undefined;
    });
    draw = context.newFunction('draw', () => {
      if (draws.length >= rngBudget) throw new Error('rng_budget_exceeded');
      const cursor = rngCursor + draws.length;
      const value = nextDrawValue();
      draws.push({ cursor, value });
      return context.newNumber(value);
    });
    context.setProp(rng, 'draw', draw);
    context.setProp(ctx, 'rng', rng);
    context.setProp(ctx, 'emit', emit);
    context.setProp(context.global, 'ctx', ctx);
    mark = markProfile(profile, 'hostBindings', mark);

    const prelude = [
      'try { delete globalThis.Date; } catch (e) {}',
      'try { delete globalThis.fetch; } catch (e) {}',
      'try { delete globalThis.WebAssembly; } catch (e) {}',
      'try { globalThis.Math.random = undefined; } catch (e) {}',
      'try { delete globalThis.eval; } catch (e) {}',
      'try { delete globalThis.Function; } catch (e) {}',
      'globalThis.console = undefined;'
    ].join('\n');
    const code = [
      prelude,
      source,
      "if (!globalThis.noaAction || typeof globalThis.noaAction.run !== 'function') throw new Error('program_entry_missing');",
      'globalThis.noaAction.run(ctx)'
    ].join('\n');
    const output = evalProgram(context, code);
    mark = markProfile(profile, 'programEvalAndExecution', mark);
    const outputBytes = JSON.stringify(output ?? null).length;
    if (outputBytes > effective.maxOutputBytes) throw new Error('program_output_too_large');
    if (!isObject(output)) throw new Error('program_output_must_be_object');
    if (effects.length > effective.maxEffects) throw new Error('effect_limit_exceeded');
    for (const effect of effects) {
      if (JSON.stringify(effect ?? null).length > effective.maxSingleValueBytes) throw new Error('effect_value_too_large');
    }
    mark = markProfile(profile, 'vmOutputValidation', mark);
    return { output, effects, draws, nextCursor: rngCursor + draws.length, cycles };
  } finally {
    const disposeStart = profile ? profileClock() : 0;
    draw?.dispose();
    emit?.dispose();
    rng?.dispose();
    ctx?.dispose();
    context.dispose();
    runtime.dispose();
    markProfile(profile, 'vmTeardown', disposeStart);
  }
}
