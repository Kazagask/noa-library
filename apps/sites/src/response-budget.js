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
  persona: 16000,
  batch: 8000,
  recall: 4000,
  traverse: 4000,
  // V4 action receipts carry program/config/UI digests and RNG draws, so the
  // legacy 2000-byte cap made exact lookup unusable. Still bounded at 8000.
  receipt: 8000,
  layers: 2000
});

export const BUDGET_ENVELOPE_RESERVE = 128;
/** Persona profile/binding are runtime configuration, not append-only history. */
export const PERSONA_DOCUMENT_LIMITS = Object.freeze({ profile: 16000, binding: 16000 });
const OPTIONAL_KEYS = ['a2ui', 'resume', 'memory', 'activeTodos', 'recentReceipts', 'recent', 'history', 'working', 'manifest', 'scene', 'resources', 'party', 'queries', 'gmRules', 'workingSummary', 'optional', 'binding', 'note', 'sourceRefs', 'read'];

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
  includeBudget = false, omitted = [], rowsRead = null,
  protectedKeys = [], cursorAt = null, failOnEmptyPage = false, onListTrim = null,
  minimumBytes = null, alwaysReportRequest = false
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
  const protectedSet = new Set(protectedKeys);
  let value = base;
  let truncated = false;
  const dropped = [...omitted];

  const fit = () => byteLengthJson(value) <= target;
  if (!fit()) {
    for (const key of OPTIONAL_KEYS) {
      if (!(key in value) || protectedSet.has(key)) continue;
      const next = { ...value };
      if (key === 'read') {
        // Never leave a "bounded" claim without its read evidence.
        delete next.read;
        if (next.history && typeof next.history === 'object') {
          next.history = { ...next.history, bounded: false, readOmitted: true };
        }
        next.readOmitted = true;
      } else {
        delete next[key];
      }
      value = next;
      dropped.push(key);
      truncated = true;
      if (fit()) break;
    }
  }
  if (!fit() && listKey && Array.isArray(value[listKey])) {
    const list = value[listKey];
    const originalCursor = value.nextCursor ?? null;
    const originalHasMore = value.hasMore === true || originalCursor !== null;
    const makeCursor = size => {
      if (typeof cursorAt === 'function') return cursorAt(size);
      return size < list.length ? cursorBase + size : originalCursor;
    };
    const makeCandidate = size => {
      const candidate = { ...value, [listKey]: list.slice(0, size) };
      if (size < list.length) {
        candidate.nextCursor = size > 0 || typeof cursorAt !== 'function' ? makeCursor(size) : originalCursor;
        candidate.hasMore = originalHasMore || size < list.length;
      }
      if (candidate.read && typeof candidate.read === 'object') candidate.read = { ...candidate.read };
      if (typeof onListTrim === 'function') onListTrim(candidate, size);
      return candidate;
    };
    let size = list.length;
    while (size > 0) {
      const candidate = makeCandidate(size);
      if (byteLengthJson(candidate) <= target) { value = candidate; break; }
      size--;
    }
    if (size === 0 && list.length > 0 && failOnEmptyPage) {
      return fail('budget_too_small', '单条记录无法装入 maxBytes，不返回不可继续的空页', {
        ...budgetDiagnostic, minimumBytes: byteLengthJson(makeCandidate(1)),
        reason: 'single_item_too_large', totalItems: list.length,
        omitted: [...new Set(dropped)]
      });
    }
    if (size === 0) value = makeCandidate(0);
    if (size < list.length) truncated = true;
  }
  if (!fit()) {
    const minimum = mandatory ?? { ok: false, message: 'result cannot fit' };
    const requiredBytes = minimumBytes ?? byteLengthJson(minimum);
    return fail('budget_too_small', '最小合法结果无法装入 maxBytes', {
      ...budgetDiagnostic, minimumBytes: requiredBytes,
      remainingBytes: byteLengthJson(value),
      omitted: [...new Set(dropped)]
    });
  }
  // Validate the final serialized envelope after budget/cursor metadata is set.
  // Persona is strict; other tools keep the legacy reserve tolerance so their
  // existing response contracts do not change under this Persona-only fix.
  const envelopeLimit = cap + (tool === 'persona' ? 0 : BUDGET_ENVELOPE_RESERVE);
  const budgetBase = {
    tool, maxBytes: cap, truncated, omitted: [...new Set(dropped)],
    ...(requestedMaxBytes === null || !(alwaysReportRequest || capped || tool === 'persona') ? {} : { requestedMaxBytes, capped }),
    ...(rowsRead === null ? {} : { rowsRead, rowsReadBasis: 'adapter-materialized-rows (not database scan cost)' })
  };
  const withBudget = bytes => ({ ...value, budget: { ...budgetBase, bytes } });
  if (includeBudget || truncated) {
    let bytes = byteLengthJson(value);
    let envelope = withBudget(bytes);
    for (let i = 0; i < 5; i++) {
      const actual = byteLengthJson(envelope);
      if (actual === bytes) break;
      bytes = actual;
      envelope = withBudget(bytes);
    }
    const actual = byteLengthJson(envelope);
    if (actual > envelopeLimit) {
      return fail('budget_too_small', '最终响应信封超出 maxBytes', {
        ...budgetDiagnostic, minimumBytes: actual, omitted: [...new Set(dropped)]
      });
    }
    value = envelope;
  } else {
    const actual = byteLengthJson(value);
    if (actual > envelopeLimit) {
      return fail('budget_too_small', '最终响应超出 maxBytes', {
        ...budgetDiagnostic, minimumBytes: actual
      });
    }
  }
  return ok(value);
}

export function byteLengthOf(value) {
  return byteLengthJson(value);
}
