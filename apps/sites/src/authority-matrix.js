/**
 * V2.2.3 权威读写矩阵。V3 激活后：adapted 写 V3，read 读 V3，reject 明确失败。
 * 所有 MCP 工具与管理 API 必须在此表登记；测试会检查 tools/list 全覆盖。
 */
export const AUTHORITY_MATRIX = {
  vault_stats: { access: 'read', backend: 'v3-stats', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  vault_compact: { access: 'write', backend: 'v2', status: 'reject', scope: 'admin', revision: 'v2-version', idempotency: 'none' },
  vault_migrate: { access: 'write', backend: 'v2', status: 'reject', scope: 'admin', revision: 'v2-version', idempotency: 'none' },
  qa_create: { access: 'write', backend: 'v2', status: 'reject', scope: 'admin', revision: 'v2-version', idempotency: 'none' },
  archive_export: { access: 'read', backend: 'v3-archive', status: 'adapted', scope: 'read', revision: 'bound', idempotency: 'none' },
  archive_import: { access: 'write', backend: 'v3-archive', status: 'adapted', scope: 'admin', revision: 'new', idempotency: 'required' },
  runtime_init: { access: 'write', backend: 'v3-adapter', status: 'adapted', scope: 'write', revision: 'v2-version', idempotency: 'required' },
  campaign_list: { access: 'read', backend: 'v3', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  campaign_create: { access: 'write', backend: 'v3-campaign', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'required' },
  campaign_import: { access: 'write', backend: 'v2', status: 'reject', scope: 'admin', revision: 'v2-version', idempotency: 'none' },
  event_commit: { access: 'write', backend: 'v3-event', status: 'adapted', scope: 'write', revision: 'expectedRevision', idempotency: 'required' },
  event_receipt: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  session_bootstrap: { access: 'read', backend: 'v3', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  persona_load: { access: 'read', backend: 'v3-persona', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  persona_update: { access: 'write', backend: 'v3-persona', status: 'adapted', scope: 'write', revision: 'personaRevision', idempotency: 'required' },
  state_read: { access: 'read', backend: 'v3-components', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  state_commit: { access: 'write', backend: 'v3-event', status: 'adapted', scope: 'write', revision: 'expectedRevision', idempotency: 'required' },
  memory_recall: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  memory_traverse: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  extension_refresh: { access: 'write', backend: 'v3-extension', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'none' },
  memory_record: { access: 'write', backend: 'v3-adapter', status: 'adapted', scope: 'write', revision: 'memoryRevision', idempotency: 'required' },
  memory_revise: { access: 'write', backend: 'v3-adapter', status: 'adapted', scope: 'write', revision: 'memoryRevision', idempotency: 'required' },
  runtime_execute: { access: 'write', backend: 'v3-rng', status: 'adapted', scope: 'write', revision: 'expectedRevision', idempotency: 'required' },
  save_checkpoint: { access: 'write', backend: 'v3-checkpoint', status: 'adapted', scope: 'write', revision: 'current', idempotency: 'required' },
  session_recover: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  save_restore: { access: 'write', backend: 'v3-checkpoint', status: 'adapted', scope: 'admin', revision: 'monotonic', idempotency: 'required' },
  memory_summarize: { access: 'write', backend: 'v3-adapter', status: 'adapted', scope: 'write', revision: 'memoryRevision', idempotency: 'required' },
  memory_layers: { access: 'read', backend: 'v3-index', status: 'adapted', scope: 'read', revision: 'none', idempotency: 'none' },
  todo_status: { access: 'write', backend: 'v3-adapter', status: 'adapted', scope: 'write', revision: 'memoryRevision', idempotency: 'required' },
  recovery_begin: { access: 'write', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'required' },
  recovery_push: { access: 'write', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'sha256', idempotency: 'required' },
  recovery_status: { access: 'read', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'none' },
  recovery_verify: { access: 'read', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'cursor', idempotency: 'required' },
  recovery_finalize: { access: 'write', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'evidence', idempotency: 'required' },
  recovery_unfreeze: { access: 'write', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'generation', idempotency: 'duplicate-ok' },
  recovery_repair_demo: { access: 'write', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'required' },
  recovery_abort: { access: 'write', backend: 'v3-recovery', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'required' },
  action_manage: { access: 'write', backend: 'v4-action-config', status: 'adapted', scope: 'admin', revision: 'none', idempotency: 'version-key' },
  action_execute: { access: 'write', backend: 'v4-action', status: 'adapted', scope: 'admin', revision: 'expectedRevision', idempotency: 'required' },
  ui_view: { access: 'read', backend: 'v4-action', status: 'adapted', scope: 'admin', revision: 'bound', idempotency: 'none' },
  ui_manage: { access: 'write', backend: 'v4-ui-asset', status: 'adapted', scope: 'admin', revision: 'version-key', idempotency: 'version-key' },
  worldline_manage: { access: 'write', backend: 'v4-worldline', status: 'adapted', scope: 'admin', revision: 'template-digest', idempotency: 'required' }
};

export const ADMIN_API_MATRIX = {
  '/api/admin': {
    access: 'write', status: 'adapted',
    actions: {
      overview: { access: 'read', status: 'adapted' },
      backup: { access: 'read', status: 'adapted' },
      export: { access: 'read', status: 'adapted' },
      persona: { access: 'write', status: 'reject' },
      restore_backup: { access: 'write', status: 'reject' },
      activate: { access: 'write', status: 'reject' },
      fork: { access: 'write', status: 'reject' },
      restore_checkpoint: { access: 'write', status: 'reject' },
      import: { access: 'write', status: 'reject' }
    }
  },
  '/api/migrate-save-481': { access: 'write', status: 'reject', reason: 'campaign import 未适配 V3' },
  '/api/repair-authority': { access: 'write', status: 'reject', reason: 'repair apply 未适配 V3' },
  '/api/persona-migrate': { access: 'write', status: 'adapted', reason: '隔离维护：Persona 权威迁移，独立授权路径' },
  '/api/maintenance': { access: 'write', status: 'adapted', reason: '隔离恢复机器接口，仅状态/校验/最终化' }
};

/** Unknown admin actions are rejected; no implicit V2 write path is allowed. */
export function adminActionRule(action) {
  return ADMIN_API_MATRIX['/api/admin'].actions[action]
    ?? { access: 'write', status: 'reject' };
}
