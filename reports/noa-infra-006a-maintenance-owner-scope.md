# NOA-INFRA-006A — Maintenance Owner Scope Fix

状态：**本地整改与门禁完成，交回 NOA 复核**。本轮仅执行 `/api/persona-migrate` 的认证身份与数据 owner 分离整改、针对性测试与证据归档；未部署、未托管迁移、未解冻、未切流、未重新导入。

> NOA-INFRA-006B 后续将 `/api/persona-migrate` 的凭据改为独立 `NOA_PERSONA_MIGRATION_SECRET` / `x-noa-persona-migration-secret`，且禁止回退至 `NOA_REPAIR_SECRET`。本报告关于认证身份与数据 owner 分离的结论继续有效；第 3 节所列旧请求头已被 006B 取代。

## 1. 锁定基线与裁决

- 锁定基线：`1d6bee5b32693dd78efbee1e825fdb11e1862b3f`
- NOA 裁决：Deployment PASS / Migration HOLD
- 最终实现候选：`c5321f794eab346869b5ad9930c0ff6333993ea1`
- 证据提交：归档本报告、最终 Gate 与生成证据的独立提交。

## 2. 根因与整改

`executeTool` 已正确区分：

- `NOA_REPAIR_OWNER`：经 Sites 验证的维护管理身份；
- `NOA_RECOVERY_OWNER`：隔离环境实际 D1 数据 owner。

原 `/api/persona-migrate` 在完成维护认证后，将 `NOA_REPAIR_OWNER` 传给 `personaMigrateV3` 作为数据 owner。本地旧测试仅使用同一 owner，未覆盖双 owner 部署场景。

唯一业务整改位于 `apps/sites/src/worker.js`：

- 保留 `x-noa-repair-secret`、Sites `oai-authenticated-user-id`（若存在）与 `NOA_REPAIR_OWNER` 的原有认证语义。
- 强制 `NOA_RECOVERY_MODE=isolated` 且 `NOA_RECOVERY_OWNER` 已配置；否则返回 403 `persona_migration_not_allowed`。
- 使用服务端固定的 `NOA_RECOVERY_OWNER` 调用 `personaMigrateV3`。
- 从请求体移除 `owner`、`ownerId`、`dataOwner`，调用方无法指定或覆盖数据 owner。
- 未修改 MCP 身份映射、其他维护路由、`persona-migration.js` 迁移内核、冻结/激活链或 MCP Schema。
- 受保护的 Service Access 调用方式未降低要求：网关认证后无 Sites 身份头时，仍必须持有合法维护 Secret 且环境满足隔离配置。

## 3. 真实 SAVE-481 源指纹

Sites 已验证真实 SAVE-481 源指纹：

```text
6ce30711d9850bc48a14ed70bb566b030efbd3bec4625a85e8a49cebd451d6a5
```

该值仅作为真实迁移授权证据记录。本轮未读取、修改、重算或重新导入真实 SAVE-481 源数据，也未重新执行恢复工程。本地双 owner 测试使用公开合成 fixture 及其独立计算指纹，campaignId 为 `SAVE-481-SYNTHETIC`，不替代上述真实源指纹。

## 4. 缺陷与测试对应矩阵

| 验收点 | 测试 | 结果 |
| --- | --- | --- |
| 管理身份与数据 owner 不同 | `INFRA-006A dual owner: authenticated repair identity maps to fixed recovery data owner` | PASS |
| 合法管理身份 MCP 读取与 `recovery_status` | 同上：以 `REPAIR_OWNER` 调用 `persona_load` 与 `recovery_status`，实际读取 `RECOVERY_OWNER` 数据 | PASS |
| dry-run 使用固定恢复 owner | 同上：dry-run 返回 200，且三个 owner 的 docs/items/head/tx 快照不变 | PASS |
| apply 使用固定恢复 owner | 同上：仅 `RECOVERY_OWNER` 出现 applied 状态、正式人格与权威 Collection 行 | PASS |
| rollback 使用固定恢复 owner | 同上：仅 `RECOVERY_OWNER` 恢复迁移前文档并写入 rolled_back 状态 | PASS |
| 请求参数不能覆盖数据 owner | apply/rollback 请求体携带 owner/ownerId/dataOwner 覆盖值，仍只作用于恢复 owner | PASS |
| 错误身份 | 403 `forbidden` | PASS |
| 错误 Secret / 缺失 Secret | 403 | PASS |
| 缺失恢复 owner | 403 `persona_migration_not_allowed` | PASS |
| 非 isolated 环境 | 403 `persona_migration_not_allowed` | PASS |
| Service Access 调用方式 | 无 Sites 身份头、合法 Secret 时 dry-run 200 且无写入 | PASS |
| 认证 owner 与其他 owner 数据不变 | repair/other owner 快照在 dry-run/apply/rollback 前后完全一致 | PASS |
| 其他维护路由不获得 V3 写入能力 | `/api/repair-authority` 409 `v3_governance_not_adapted`；`/api/migrate-save-481` 403；`/api/maintenance` 403 | PASS |
| 原 ADAPT-004 与冻结约束 | `tests/noa-adapt-004-persona-authority.test.ts` 22/22 | PASS |
| ADAPT-003A / 预算 / Task 9 / ADAPT-003 / INFRA-003 | 10/10 + 4/4 + 5/5 + 5/5 + 21/21 | PASS |

## 5. 最终门禁

最终完整门禁：

```bash
NOA_GATE_TIMEOUT_MS=900000 NOA_GATE_COMMIT=c5321f794eab346869b5ad9930c0ff6333993ea1 node scripts/test-gate.mjs
```

结果：

```json
{
  "ok": true,
  "checks": {
    "tests": true,
    "skipped": true,
    "worktreeClean": true,
    "commitMatch": true,
    "smoke": true,
    "build": true,
    "boundary": true,
    "typecheck": true
  },
  "tests": { "pass": 244, "fail": 0, "skipped": 0 },
  "commit": "c5321f794eab346869b5ad9930c0ff6333993ea1"
}
```

原始门禁证据：`reports/local-gate.json`。source manifest root SHA-256：`423977e4e1fa09a38f316766362ac150f26115450b99c5e97fbc9e945674541b`。

## 6. 交付路径

- 本报告：`reports/noa-infra-006a-maintenance-owner-scope.md`
- 实现修复：`apps/sites/src/worker.js`
- 双 owner 集成测试：`tests/noa-infra-006a-maintenance-owner-scope.test.ts`
- ADAPT-004 测试环境修正：`tests/noa-adapt-004-persona-authority.test.ts`
- 工程合同：`docs/noa-adapt-004-persona-authority.md`
- 迁移 Runbook：`reports/noa-adapt-004-phase-b-persona-authority-report.md` 第 6 节
- Gate 证据：`reports/local-gate.json`

## 7. 边界

本轮未部署、未托管迁移、未解冻、未切流、未重新导入、未修改 MCP Schema 发布链路、未重新执行恢复工程、未修改真实 SAVE-481 源数据、未推送远端。整改完成后交由 NOA 复核。
