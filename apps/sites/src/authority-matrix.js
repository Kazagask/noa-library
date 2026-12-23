/**
 * NOA-V5.1-CUTOVER-001 authority and admin route matrix.
 *
 * V5 is the only online authority: all 13 MCP tools are adapted to V5 storage
 * and there is no legacy V2 fallback path. The independent admin API keeps only
 * owner-authenticated export/backup readers; every other admin operation and
 * every legacy maintenance route is explicitly retired.
 */
export const AUTHORITY_MATRIX = {
  session_bootstrap: { access: 'read', backend: 'v5-bootstrap', status: 'adapted', scope: 'read', idempotency: 'none' },
  worldline_manage: { access: 'write', backend: 'v5-world', status: 'adapted', scope: 'admin', revision: 'expectedRevision', idempotency: 'required' },
  state_read: { access: 'read', backend: 'v5-state', status: 'adapted', scope: 'read', idempotency: 'none' },
  memory_recall: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', idempotency: 'none' },
  memory_record: { access: 'write', backend: 'v3-memory', status: 'adapted', scope: 'write', revision: 'memoryRevision', idempotency: 'required' },
  action_manage: { access: 'write', backend: 'v5-action', status: 'adapted', scope: 'admin', revision: 'expectedRevision', idempotency: 'version-key' },
  action_query: { access: 'read', backend: 'v4-action-query', status: 'adapted', scope: 'admin', idempotency: 'none' },
  action_execute: { access: 'write', backend: 'v5-action', status: 'adapted', scope: 'admin', revision: 'expectedRevision', idempotency: 'required' },
  event_receipt: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', idempotency: 'none' },
  a2ui_manage: { access: 'write', backend: 'v5-a2ui', status: 'adapted', scope: 'admin', revision: 'expectedDigest', idempotency: 'version-key' },
  director_query: { access: 'read', backend: 'v5-a2ui', status: 'adapted', scope: 'admin', idempotency: 'none' },
  ui_view: { access: 'read', backend: 'v5-a2ui', status: 'adapted', scope: 'admin', revision: 'bound', idempotency: 'none' },
  persona_manage: { access: 'write', backend: 'v3-persona', status: 'adapted', scope: 'write', revision: 'personaRevision', idempotency: 'required' }
};

export const ADMIN_API_MATRIX = {
  '/api/admin': {
    access: 'read', status: 'adapted',
    actions: {
      export_catalog: { access: 'read', status: 'adapted' },
      export_actions: { access: 'read', status: 'adapted' },
      backup: { access: 'read', status: 'adapted' },
      export: { access: 'read', status: 'adapted' },
      storage_status: { access: 'read', status: 'adapted' },
      archive_verify: { access: 'read', status: 'adapted' },
      overview: { access: 'read', status: 'reject', reason: '旧 V2 概览已退役' },
      persona: { access: 'write', status: 'reject' },
      restore_backup: { access: 'write', status: 'reject' },
      activate: { access: 'write', status: 'reject' },
      fork: { access: 'write', status: 'reject' },
      restore_checkpoint: { access: 'write', status: 'reject' },
      import: { access: 'write', status: 'reject' }
    }
  }
};

/** Retired independent routes: they respond 410 route_retired and never dispatch. */
export const RETIRED_ROUTES = Object.freeze([
  '/api/production-maintenance', '/api/diagnostics', '/api/migrate-save-481',
  '/api/repair-authority', '/api/persona-migrate', '/api/maintenance'
]);

/** Unknown admin actions are rejected; no implicit write path is allowed. */
export function adminActionRule(action) {
  return ADMIN_API_MATRIX['/api/admin'].actions[action]
    ?? { access: 'write', status: 'reject' };
}
