import { fail, ok } from '../../../packages/core/shared.ts';

/**
 * Sites response budget (NOA-ADAPT-002 Task 3).
 *
 * The measured value is the UTF-8 byte length of the serialized `data` payload.
 * Callers can only shrink the server cap. The budget metadata itself is not
 * part of the measured payload; a small reserve keeps the final envelope inside
 * the requested cap.
 */
export const SITE_READ_BUDGETS = Object.freeze({
  bootstrap: 5000,
  recover: 2000,
  state: 4000,
  persona: 4000,
  batch: 8000,
  recall: 4000,
  traverse: 4000,
  receipt: 2000,
  layers: 2000
});

export const BUDGET_ENVELOPE_RESERVE = 128;
const OPTIONAL_KEYS = ['memory', 'activeTodos', 'recentReceipts', 'recent', 'history', 'working', 'manifest', 'scene', 'resources', 'party', 'queries', 'gmRules', 'workingSummary', 'optional', 'binding', 'note', 'sourceRefs', 'read'];

const byteLengthJson = value => new TextEncoder().encode(JSON.stringify(value)).length;

export function resolveMaxBytes(tool, requested) {
  const cap = SITE_READ_BUDGETS[tool] ?? SITE_READ_BUDGETS.state;
  const value = Number(requested);
  return Number.isFinite(value) && value > 0 ? Math.min(cap, Math.floor(value)) : cap;
}

/** Keep SQL row counts proportional to the byte budget before materialization. */
export function earlyLimit(maxBytes, requested, fallback = 25, rowBytes = 160) {
  const requestedLimit = Number(requested);
  const byBudget = Math.max(1, Math.floor(Math.max(1, maxBytes - BUDGET_ENVELOPE_RESERVE) / rowBytes));
  return Math.max(1, Math.min(100, Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(Math.floor(requestedLimit), byBudget) : Math.min(fallback, byBudget)));
}

/**
 * Fit a result to the byte budget.
 *
 * - `listKey`: page this array to the largest prefix that fits.
 * - `cursorBase`: offset used to produce a numeric continuation.
 * - `mandatory`: minimum object that must fit; otherwise budget_too_small.
 * - `includeBudget`: set true when the caller explicitly requested maxBytes or
 *   when truncation occurred, preserving legacy default envelopes.
 */
export function finalizeBudget(data, {
  tool = 'read', maxBytes, listKey = null, cursorBase = 0, mandatory = null,
  includeBudget = false, omitted = [], rowsRead = null
} = {}) {
  const cap = resolveMaxBytes(tool, maxBytes);
  const requestedValue = Number(maxBytes);
  const requestedMaxBytes = Number.isFinite(requestedValue) && requestedValue > 0 ? Math.floor(requestedValue) : null;
  const capped = requestedMaxBytes !== null && requestedMaxBytes > cap;
  const budgetDiagnostic = { maxBytes: cap, requestedMaxBytes, capped, tool };
  if (cap <= BUDGET_ENVELOPE_RESERVE) {
    return fail('budget_too_small', 'maxBytes 小于最小响应信封预算', {
      ...budgetDiagnostic, minimumBytes: BUDGET_ENVELOPE_RESERVE + 1
    });
  }
  const target = cap - BUDGET_ENVELOPE_RESERVE;
  const base = data && typeof data === 'object' ? data : { value: data };
  let value = base;
  let truncated = false;
  const dropped = [...omitted];

  const fit = () => byteLengthJson(value) <= target;
  if (!fit()) {
    for (const key of OPTIONAL_KEYS) {
      if (!(key in value)) continue;
      const next = { ...value };
      delete next[key];
      value = next;
      dropped.push(key);
      truncated = true;
      if (fit()) break;
    }
  }
  if (!fit() && listKey && Array.isArray(value[listKey])) {
    const list = value[listKey];
    let size = list.length;
    while (size > 0) {
      const candidate = { ...value, [listKey]: list.slice(0, size) };
      if (byteLengthJson(candidate) <= target) { value = candidate; break; }
      size--;
    }
    if (size === 0) value = { ...value, [listKey]: [] };
    if (size < list.length) {
      truncated = true;
      value.nextCursor = cursorBase + size < (cursorBase + list.length) ? cursorBase + size : null;
    }
  }
  if (!fit()) {
    const minimum = mandatory ?? { ok: false, message: 'result cannot fit' };
    const minimumBytes = byteLengthJson(minimum);
    return fail('budget_too_small', '最小合法结果无法装入 maxBytes', {
      ...budgetDiagnostic, minimumBytes,
      remainingBytes: byteLengthJson(value),
      omitted: [...new Set(dropped)]
    });
  }
  const bytes = byteLengthJson(value);
  if (includeBudget || truncated) {
    value = {
      ...value,
      budget: {
        tool, maxBytes: cap, bytes, truncated, omitted: [...new Set(dropped)],
        ...(capped ? { requestedMaxBytes, capped: true } : {}),
        ...(rowsRead === null ? {} : { rowsRead, rowsReadBasis: 'adapter-materialized-rows (not database scan cost)' })
      }
    };
  }
  return ok(value);
}

export function byteLengthOf(value) {
  return byteLengthJson(value);
}
