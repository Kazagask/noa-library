# NOA-ADAPT-004 — Independent Review Remediation

状态：**本地整改完成，交回 NOA 复核**。本轮仅执行原 ADAPT-004 合同内缺陷整改、正常 Git 交付准备与证据归档；未创建新 Task，未扩大工程范围。

## 1. 锁定基线

- 独立审查基线（实现）：`8d60e2f1f9ee1d3eefc2d46fd6866aa9d3f63928`
- 独立审查基线（证据）：`32b5398bf00a2e9496972fffe314f53a44ba3c24`
- 裁决：HOLD；Git 交付、候选可访问性与 234/234 本地 Gate 证据已确认。
- 最终整改候选：`cc655031cd16a7a7a1b8e3f247b760b22990c19d`
- 中间整改提交：`a7485c063f77592eb7eb73ede5c382c11516fa4e`
  - 该提交的完整 Gate 首次运行发现 1 项 4 KB 预算回归，已在最终候选中以诊断字符串压缩修复，未 squash、未 amend。

## 2. Blocking Fixes

### P0-01 物品读取与唯一权威

- 移除迁移后全局 Persona 文档中的完整 `parts.inventory` 内联数组；`storage-v3.js` 不再将该人格识别为 `legacy-inline`。
- `summary.personalItemSummary` 收敛为 `{mode, collection, authority, count, fingerprint, sourceRef}` 受控摘要；不保存物品名称、数量、初始数量或消耗数量。
- `noa_v3_collection_item(collection_id='ledger')` 是物品事实唯一权威来源；`persona_load({part:'inventory'})` 通过索引范围分页返回实际物品。
- 新增真实业务接口测试：经 `persona_load` 验证 `history.mode='collection'`、`history.bounded=true`、分页成功、8/10/2 数量保持，且无 Campaign 或无关 Campaign 下均可读取。

### P0-02 回滚误删复用记录

- 迁移计划明确分类 `insertedKeys` 与 `reusedKeys`。
- 同值既有记录只校验不重写；不进入 `insertedKeys`；发布阶段不 UPSERT；回滚阶段不删除。
- 目标键冲突按实际 body 与 digest 双重校验，冲突即 `migration_target_conflict`。
- 新增既有同值记录、目标冲突、复用行保持与精确回滚测试。

### P0-03 回滚并发保护

- 回滚在全部业务检查之前读取并锁定 `noa_v3_head.version` 作为 CAS 基准；最终发布绑定同一基准。
- 回滚校验实际全局文档内容指纹、状态文档指纹、迁移前文档指纹及 scoped Collection 指纹，不再只比较声明哈希。
- 新增并发故障注入：业务校验后、CAS 发布前插入合法 `persona_update`；回滚必须 `concurrent_write` 失败，且后续 Persona/Collection 数据完整保留。

## 3. Contract Closure

| # | 合同项 | 闭环 |
| --- | --- | --- |
| 1 | Dry-run/apply 稳定计划绑定 | dry-run 输出 `planId`、`plannedAt`、源指纹、目标哈希、key 分类与 `planFingerprint`；apply 必须携带并逐项绑定，漂移返回 `plan_drift` |
| 2 | apply 强制源校验 | 强制显式 `expectedSourceVersion`、`expectedSourceHash`、`expectedSourceFingerprint`、`expectedGlobalRevision`；发布前重复校验源版本、声明哈希、实际内容指纹和全局 revision |
| 3 | 羁绊稳定业务 ID | ID 仅由 `source_save_id` 或 `name` 派生；不再使用可变全文哈希；完整羁绊事实只在 `bonds` Collection |
| 4 | Collection 唯一权威 | 物品和羁绊的完整事实只存 Collection；全局文档只保留引用、计数与指纹摘要 |
| 5 | rollback 后 apply 重放 | 历史 applied 回执仅在当前文档/状态/指纹仍生效时可重放；回滚后返回 `migration_not_effective`，需新幂等键 |
| 6 | Staging 隔离 | staging collection 改为 `persona-staging:<migrationId>`；不同迁移不能互相覆盖或清理 |
| 7 | 版本语义一致 | 默认 `persona_load` 与 `session_bootstrap` 均输出同一全局 `revision`、`schemaVersion`、兼容 `version` 与 `versionBasis='compat-schema-version'` |

## 4. 缺陷与测试对应矩阵

| 缺陷/合同项 | 测试 | 结果 |
| --- | --- | --- |
| P0-01 | `ADAPT-004 P0-01: migrated inventory is collection-authoritative through persona_load` | PASS |
| P0-01 | `ADAPT-004 P01/P02/P06/P07/P12`（无 inline inventory、有界摘要、collection 行数） | PASS |
| P0-02 | `ADAPT-004 P0-02: reused collection rows are not rewritten, reported as inserted, or deleted on rollback` | PASS |
| P0-02 | `ADAPT-004 P0-02: conflicting target rows fail before staging publication` | PASS |
| P0-03 | `ADAPT-004 P0-03: rollback CAS baseline is captured before checks and survives injected concurrent writes` | PASS |
| 合同 1/5/6 | `ADAPT-004 contract closure: plan drift, replay after rollback, staging isolation and stable bond IDs` | PASS |
| 合同 3 | `ADAPT-004 contract closure: bond IDs derive from business identity, not mutable full records` | PASS |
| 合同 2/7 | `ADAPT-004 P13`、`ADAPT-004 P05` | PASS |
| 原 P01—P20 | `tests/noa-adapt-004-persona-authority.test.ts` | PASS |
| ADAPT-003A 回归 | `tests/noa-adapt-003a-persona-lifecycle.test.ts` | 10/10 PASS |
| 4 KB Persona 预算回归 | `tests/noa-adapt-002-persona-bounded-amendments.test.ts` | 4/4 PASS |
| Task 9 / ADAPT-003 回归 | `noa-adapt-002-phase-c-task9-persona`、`noa-adapt-003-hosted-mcp-persona` | 5/5 + 5/5 PASS |

私有证据测试现使用 Node Test 显式 `skip` 原因；缺少 fixture 时报告为 skipped，不再以直接 return 冒充通过。本次工作区存在 ignored 私有 fixture，因此该测试实际执行并通过。

## 5. 门禁证据

首次完整门禁候选 `a7485c0`：`ok=false`，240 项中 1 项失败，原因为默认 Persona 显式输出兼容 `version`/`versionBasis` 后，旧 4 KB 预算回归最小字节数为 4050。未改变验收条件；通过压缩诊断说明字符串（不改变字段语义）降至预算内。

最终完整门禁：

```bash
NOA_GATE_TIMEOUT_MS=900000 NOA_GATE_COMMIT=cc655031cd16a7a7a1b8e3f247b760b22990c19d node scripts/test-gate.mjs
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
  "tests": { "pass": 240, "fail": 0, "skipped": 0 },
  "commit": "cc655031cd16a7a7a1b8e3f247b760b22990c19d"
}
```

完整原始证据：`reports/local-gate.json`。

## 6. 交付路径

- Phase A 完整报告：`reports/noa-adapt-004-phase-a-persona-authority-audit.md`
- Phase A NOA 裁决：`reports/noa-adapt-004-phase-a-noa-review-decision.md`
- Phase B 完整报告：`reports/noa-adapt-004-phase-b-persona-authority-report.md`
- 本整改报告：`reports/noa-adapt-004-independent-review-remediation.md`
- P01—P20 与新增缺陷测试：`tests/noa-adapt-004-persona-authority.test.ts`
- Dry-run 证据：`reports/noa-adapt-004-dry-run.json`
- 迁移 Runbook 与回滚：`reports/noa-adapt-004-phase-b-persona-authority-report.md` 第 6/7 节
- 工程合同：`docs/noa-adapt-004-persona-authority.md`

## 7. Final Micro Fix（发布阻断项闭环）

### 7.1 单一发布阻断项

- `persona-migration.js` 的 `publish()` CAS 异常分支统一返回 `{ error: fail('concurrent_write', '迁移发布 CAS 冲突') }`，与 `publish()` 其他失败路径一致。外层 `personaMigrateV3()` 的 `if (published.error) return published.error;` 现能正确 fail-closed，不再把 CAS 冲突包装成成功响应。
- 未新增功能或重构；其余发布、回执、回滚、Resolver 与权限逻辑保持不变。

### 7.2 缺陷与测试对应矩阵

| 缺陷/验收点 | 测试或证据 | 结果 |
| --- | --- | --- |
| publish 错误契约统一 | `ADAPT-004 final micro fix: final publish CAS conflict fails closed and retry is safe` | PASS |
| CAS 冲突返回 `ok=false`、`code=concurrent_write`、无成功回执 | 同上：断言 `blocked.data === undefined`、失败幂等键无 `noa_v3_tx` 行、无 `persona:migration:status` | PASS |
| 无半迁移权威数据 | 同上：全局 Persona 未进入正式迁移状态，`bonds/ledger/artifacts` 权威 Collection 均为 0 行，head 仅由注入的合法写入推进 | PASS |
| 后续合法事务不受影响 | 同上：CAS 失败后连续两次合法 `persona_update` 均成功，读取反映最新合法 revision | PASS |
| 保持安全重试能力 | 同上：重新 dry-run、使用新幂等键与原样 plan 成功 apply；非重复回执，正式状态与 Collection 行数正确 | PASS |
| 原 P01—P20 与新增缺陷测试 | `tests/noa-adapt-004-persona-authority.test.ts` 22/22 | PASS |
| ADAPT-003A / 4 KB 预算 / Task 9 / ADAPT-003 回归 | 10/10 + 4/4 + 5/5 + 5/5 | PASS |
| Runbook 可信源指纹与 plan 原样提交 | `reports/noa-adapt-004-phase-b-persona-authority-report.md` 第 5/6 节、`docs/noa-adapt-004-persona-authority.md` 第 5 节 | 已记录 |

### 7.3 Runbook 更新

- 明确 `expectedSourceFingerprint` 必须由目标隔离环境当前权威 `persona:SAVE-481` Binding 原文计算，使用 `personaSourceFingerprint(binding, 'SAVE-481')` 或同一规范算法独立重算。
- 核验要求同时包含 version=2、声明哈希 `274354c9…f315`、现场 revision，以及 dry-run 返回的 `source.fingerprint` / `plan.sourceFingerprint` 一致。
- 明确备份与私有证据仅作交叉验证；禁止使用 demo fixture 或 `campaignId='demo'` 的源指纹替代真实 SAVE-481 指纹。
- 明确 dry-run `plan` 必须经维护负责人逐项确认，`apply` 必须原样提交同一 plan 对象、同一幂等键与同一组 `expected*` 值；漂移返回 `plan_drift` 后必须重新 dry-run 并重新确认。

### 7.4 最终门禁

Final Micro Fix 候选：`1d6bee5b32693dd78efbee1e825fdb11e1862b3f`

```bash
NOA_GATE_TIMEOUT_MS=900000 NOA_GATE_COMMIT=1d6bee5b32693dd78efbee1e825fdb11e1862b3f node scripts/test-gate.mjs
```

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
  "tests": { "pass": 241, "fail": 0, "skipped": 0 },
  "commit": "1d6bee5b32693dd78efbee1e825fdb11e1862b3f"
}
```

完整原始证据：`reports/local-gate.json`。本报告的证据提交为归档该门禁结果与报告变更的独立提交。

## 8. 边界

本轮未托管迁移、未部署、未解冻、未切流、未重新导入、未修改 MCP Schema 发布链路。业务锚点 State 1550 / Memory 876 / RNG 657 保持不变。交付后由 NOA 独立源码复核。
