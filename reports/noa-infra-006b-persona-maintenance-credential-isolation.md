# NOA-INFRA-006B — Persona Maintenance Credential Isolation

状态：**本地整改、针对性测试与完整 Gate 完成；已按授权正常 Git fast-forward 交付，交 Sites 执行下一阶段真实功能验收**。

## 1. 锁定基线与精确提交

- 锁定部署基线：`c5321f794eab346869b5ad9930c0ff6333993ea1`
- 最终实现候选：`4075ba0b6d1611bff30875deb12185b03958ce7b`
- 独立证据提交：本提交（`docs: publish NOA-INFRA-006B credential isolation evidence`）
- 源码清单根哈希：`88f4e6161a9daa5e2862d0d0fdabb50a42dd39c3236bda7875672fbdf1ed1808`

## 2. 唯一业务整改

仅修改 `apps/sites/src/worker.js` 中 `/api/persona-migrate` 的认证凭据：

- 使用独立环境变量 `NOA_PERSONA_MIGRATION_SECRET`。
- 请求头改为 `x-noa-persona-migration-secret`。
- 明确禁止回退至 `x-noa-repair-secret` / `NOA_REPAIR_SECRET`。
- 继续保留 `NOA_REPAIR_OWNER` 作为 Sites 认证身份，且 `NOA_RECOVERY_OWNER` 仍是唯一数据 owner。
- 继续强制 `NOA_RECOVERY_MODE=isolated` 且 `NOA_RECOVERY_OWNER` 已配置。
- 继续移除请求体 `owner` / `ownerId` / `dataOwner`，调用方不能覆盖数据 owner。
- Service Access 约定不变：无 Sites 身份头但持有有效独立迁移凭据的网关调用仍可用于 dry-run。
- 未修改迁移内核 `persona-migration.js`、旧 `/api/repair-authority` 与 `/api/migrate-save-481` 路由、MCP Schema、冻结/激活链或其他业务逻辑。

## 3. 双 owner 验收环境

测试环境满足：

- 认证身份 `REPAIR_OWNER`：**无 `noa_v3_head`、无 `noa_authority_pointer`**。
- 数据 owner `RECOVERY_OWNER`：**有 V3 Head 且权威指针 `target=v3`**。
- `OTHER_OWNER` 保有独立 V3 哨兵数据，用于确认非目标数据不受影响。

新增/更新测试：`tests/noa-infra-006a-maintenance-owner-scope.test.ts`

覆盖点：

1. 合法管理身份仍可读取 `persona_load` 与 `recovery_status`。
2. 独立凭据下 dry-run / apply / rollback 均对固定恢复 owner 正常执行。
3. 旧 `x-noa-repair-secret` 不能调用 `/api/persona-migrate`。
4. 新 `x-noa-persona-migration-secret` 不能调用 `/api/repair-authority`、`/api/migrate-save-481` 或 `/api/maintenance`。
5. `NOA_REPAIR_SECRET` 未配置时，旧 Repair 路由 `apply` 与 `verify` 均返回 403 `forbidden`。
6. 错误身份、错误凭据、缺失凭据、缺失恢复 owner、非 isolated 环境均拒绝。
7. Service Access 无身份头但持有效独立凭据时 dry-run 成功且无写入。
8. 请求体 owner 字段不能覆盖数据 owner。
9. 认证 owner 与其他 owner 数据完全不变；dry-run 无权威数据写入。
10. 其他维护路由不因新增凭据获得额外 V3 写入能力。

## 4. 测试结果

针对性测试：

- `tests/noa-infra-006a-maintenance-owner-scope.test.ts`：4/4
- `tests/noa-adapt-004-persona-authority.test.ts`：22/22

既有回归：

- ADAPT-003A persona lifecycle：10/10
- ADAPT-002 bounded amendments：4/4
- Task 9 persona：5/5
- ADAPT-003 hosted MCP persona：5/5
- INFRA-003：21/21

最终完整门禁仅执行一次：

```bash
NOA_GATE_TIMEOUT_MS=900000 NOA_GATE_COMMIT=4075ba0b6d1611bff30875deb12185b03958ce7b node scripts/test-gate.mjs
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
  "tests": { "pass": 245, "fail": 0, "skipped": 0 },
  "commit": "4075ba0b6d1611bff30875deb12185b03958ce7b",
  "worktreeDirty": false
}
```

## 5. 部署配置要求

Sites 在隔离维护环境必须配置：

```text
NOA_PERSONA_MIGRATION_SECRET=<独立维护凭据>
NOA_REPAIR_OWNER=<Sites 验证的管理身份>
NOA_RECOVERY_OWNER=<隔离 D1 实际数据 owner>
NOA_RECOVERY_MODE=isolated
```

调用头：

```text
content-type: application/json
x-noa-persona-migration-secret: <NOA_PERSONA_MIGRATION_SECRET>
oai-authenticated-user-id: <NOA_REPAIR_OWNER>   # 有 Sites 身份头时
```

约束：

- `NOA_PERSONA_MIGRATION_SECRET` 必须通过 secret manager 独立配置，不得复用 `NOA_REPAIR_SECRET`、`NOA_MIGRATION_SECRET` 或 `NOA_MACHINE_SECRET`。
- `NOA_REPAIR_SECRET` 只服务旧 Repair 路由；该变量缺失时旧路由 apply/verify 必须拒绝，但不妨碍 Persona 迁移。
- 真实 SAVE-481 源指纹沿用 Sites 已验证值：
  `6ce30711d9850bc48a14ed70bb566b030efbd3bec4625a85e8a49cebd451d6a5`。
- 不得修改源数据，不得使用 demo 指纹替代真实 SAVE-481 指纹。
- 不得解冻、切流或重新导入。

## 6. Runbook / 文档更新

- `docs/noa-adapt-004-persona-authority.md` 第 5 节：独立凭据、请求头、环境变量与 route-scoped 凭据说明。
- `reports/noa-adapt-004-phase-b-persona-authority-report.md` 第 5/6 节：Dry-run 与隔离部署 Runbook 已改用新凭据。
- `apps/sites/UPSTREAM.md`：部署环境变量清单新增 `NOA_PERSONA_MIGRATION_SECRET` / `NOA_RECOVERY_OWNER` / `NOA_RECOVERY_MODE`，并声明迁移路由只接受独立凭据。
- `reports/noa-infra-006a-maintenance-owner-scope.md`：保留历史 owner 分离结论，并加注旧凭据请求头已被 006B 取代。

## 7. 非阻断性问题

无新增阻断或非阻断代码问题。唯一待处理项是历史报告 `reports/noa-infra-006a-maintenance-owner-scope.md` 第 3 节仍保留旧请求头的历史描述，已在本报告与该历史报告顶部加注取代关系；如后续需要统一历史文案，留待真实功能验收后处理。

## 8. 边界

未部署、未托管迁移、未重新导入、未解冻、未切流、未修改 MCP Schema 发布链路；业务锚点 State 1550 / Memory 876 / RNG 657 保持不变。
