/**
 * NOA-ADAPT-002 canonical error vocabulary.
 *
 * New code returns these codes directly. Historical aliases remain readable at
 * the boundary so older clients do not break, but every alias maps to one
 * canonical code and is documented here exactly once.
 */
export const ERROR_CODES = [
  'invalid_arguments',
  'unsupported_section',
  'unsupported_operation',
  'scope_mismatch',
  'permission_denied',
  'revision_conflict',
  'idempotency_conflict',
  'legacy_idempotency_unverifiable',
  'invalid_cursor',
  'stale_cursor',
  'legacy_inline_history',
  'persona_document_too_large',
  'persona_binding_not_found',
  'budget_too_small',
  'authority_frozen',
  'recovery_in_progress'
] as const;

export type CanonicalErrorCode = typeof ERROR_CODES[number];
export type ErrorCode = CanonicalErrorCode | string;

/** Historical code -> canonical code. Do not add a second alias for one code. */
export const ERROR_ALIASES: Record<string, CanonicalErrorCode> = {
  response_too_large: 'budget_too_small',
  state_budget_exceeded: 'budget_too_small',
  section_not_found: 'unsupported_section',
  invalid_section: 'unsupported_section',
  gm_forbidden: 'permission_denied',
  forbidden: 'permission_denied',
  explicit_scope_required: 'invalid_arguments'
};

export function canonicalErrorCode(code: ErrorCode): ErrorCode {
  return ERROR_ALIASES[code] ?? code;
}

/** Keep successful results untouched; normalize only typed failures. */
export function canonicalFailure<T>(result: T): T {
  if (!result || typeof result !== 'object' || (result as any).ok !== false) return result;
  const code = (result as any).code;
  if (typeof code !== 'string') return result;
  const canonical = canonicalErrorCode(code);
  return canonical === code ? result : { ...(result as any), code: canonical, aliasOf: code };
}

export function errorAliasTable(): Array<{ alias: string; canonical: CanonicalErrorCode }> {
  return Object.entries(ERROR_ALIASES).map(([alias, canonical]) => ({ alias, canonical }));
}
