# NOA-ADAPT-004 Phase B — Persona Authority & Cross-Campaign Continuity

状态：**本地实现与测试完成，待 NOA 独立源码复核**。本轮未部署、未迁移托管数据库、未解冻、未切流、未修改 MCP Schema 发布链路、未重新导入 SAVE-481。

> 独立复核 HOLD 后的缺陷整改见 `reports/noa-adapt-004-independent-review-remediation.md`；最终整改候选为 `cc655031cd16a7a7a1b8e3f247b760b22990c19d`。后续 Final Micro Fix 候选为 `1d6bee5b32693dd78efbee1e825fdb11e1862b3f`；完整门禁证据见本报告第 9 节与 `reports/local-gate.json`。本节保留原 Phase B 历史记录。

## 1. 基线

- Phase A 报告与 NOA 裁决提交：`524f14bed4dcaa169ddaa7ecd0cdf329e1b7226c`
- 部署源码基线：`47320c73aa07edb6712de3dbefdfd1e5c61a495c`
- Phase B 候选提交：`8d60e2f1f9ee1d3eefc2d46fd6866aa9d3f63928`
- 远端 HEAD 在 Phase B 实现期间未改动；本轮无推送。

## 2. 变更范围

| 文件 | 变更 |
| --- | --- |
| `apps/sites/src/persona-migration.js` | 新增维护迁移模块：dry-run、staging、发布前重校、CAS 原子发布、回执、幂等、精确回滚、status |
| `apps/sites/src/storage-v3.js` | 新增共享 `resolveEffectivePersona()`；bootstrap 与 persona_load 共用；`part='bonds'`；迁移后 Binding 证据视图过滤；普通 patch 拒绝受保护事实字段 |
| `apps/sites/src/worker.js` | 新增隔离维护路由 `/api/persona-migrate`，复用 repair secret/owner 与 isolated gate |
| `apps/sites/src/authority-matrix.js` | 登记 `/api/persona-migrate`；MCP 工具面不变 |
| `tests/noa-adapt-004-persona-authority.test.ts` | P01—P20 本地验收、故障注入与私有证据回归 |
| `docs/noa-adapt-004-persona-authority.md` | 权威模型、Resolver、版本语义、维护迁移与回滚契约 |
| `reports/noa-adapt-004-dry-run.json` | 真实私有证据 dry-run 结构化输出 |
| `reports/noa-adapt-004-phase-b-persona-authority-report.md` | 本交付报告 |

未改：战斗、研究、事件、RNG、通用 V3 存储内核、世界状态/记忆/检查点、owner 派生、冻结/激活链、Sites 连接器配置、MCP Schema、真实托管数据。

## 3. 迁移前后差异

Dry run 使用本地 ignored 私有证据 `deploy/data/private/r1550-persona.json` 交叉验证；原始声明哈希为 `274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315`。完整结构化输出见 `reports/noa-adapt-004-dry-run.json`。

| 项目 | 迁移前 | 迁移后（dry-run 预测 / 本地 apply 实测） |
| --- | --- | --- |
| 全局 Persona ID | `noa` | `noa`，无第二人格 |
| 全局状态 | V1 最小人格 / 待迁移 | `正式人格；独立于 Campaign 与 Worldline 持久化` |
| revision | 1 | 2（全局权威规则推进） |
| schemaVersion | 无 | 2 |
| version | 1 | 2，兼容字段语义 `compat-schema-version` |
| 全局文档哈希 | 声明 `0362dd…`，现行算法重算 `5938e568…` | 新结构独立哈希 `d766c21587ee07e7e47454847c27510ac0d9539dd3cf9affe8cbc4141b57a572` |
| 全局文档字节 | 2,750 B | 7,171 B（低于 16,000 B 硬上限） |
| Binding V2 | 原文档含正式人格字段 | 原文档与哈希不变；读视图退出跨世界人格字段 |
| Collection | 无 persona 历史行 | 2 bonds + 1 ledger + 1 artifacts，稳定业务 ID |
| 业务锚点 | 1550 / 876 / 657 / 1559 | 不变；独立维护事务 head version 单独推进 |

蓝莓蜜丸保持 8/10/2，两项羁绊完整保留，好感度显示、叙事身份与原始画像 SHA-256/来源引用均保留。`REUNION-01` 作为非数值跨世界纪念标记进入全局；其他 Campaign 奖励语义标记留在 provenance。`group_role` 仅作叙事身份描述，不构成权限授权。SAVE-465 保持已结束的 Campaign 授权。

## 4. 验收矩阵

| ID | 结果 | 证据 |
| --- | --- | --- |
| P01 | PASS | P01/P02/P06/P07/P12 测试：全局正式人格字段、状态、ID |
| P02 | PASS | 源声明哈希校验 + dry-run JSON + 私有证据测试 |
| P03 | PASS | 无参 `persona_load` 返回全局正式人格，不依赖 Campaign |
| P04 | PASS | 显式 Campaign 返回同一全局 Persona + 独立 Binding 域 |
| P05 | PASS | Bootstrap 与 Resolver 字段一致性测试 |
| P06 | PASS | 两项羁绊逐字段保留 + bonds collection 行数 |
| P07 | PASS | 物品 8/10/2 与原始字段保留 |
| P08 | PASS | 新 Campaign / 无 Binding 仍加载全局人格 |
| P09 | PASS | 新 worldline revision 不改变全局人格 |
| P10 | PASS | checkpoint save/restore 后全局 revision 与内容保持 |
| P11 | PASS | world_access 不进入全局、普通 patch 拒绝受保护字段、SAVE-465 保持 Campaign |
| P12 | PASS | 同幂等键重放返回既有回执，Collection 行数不增 |
| P13 | PASS | 错误 revision / hash / version 均失败关闭 |
| P14 | PASS | 发布阶段模拟崩溃后无半迁移，重试成功；回滚精确删除并拒绝后续写入 |
| P15 | PASS | Persona 16 KB、Bootstrap 5 KB、文档硬上限和 `budget_too_small` 测试 |
| P16 | PASS | 1,000 条/集合合成历史下默认 bytes 与 `read.sqlRows=3` 不变；`h1.*` + `LIMIT+1`，无 `COUNT(*)` |
| P17 | PASS | owner 隔离读取测试 |
| P18 | PASS | ADAPT-003A 10/10 回归通过 |
| P19 | PASS | 冻结后普通 `persona_update` 返回 `authority_frozen`，读取仍可用 |
| P20 | PASS | 迁移前后 1550/876/657 锚点不变 |

## 5. Dry Run 执行说明

在隔离维护环境配置 `NOA_PERSONA_MIGRATION_SECRET`、`NOA_REPAIR_OWNER`、`NOA_RECOVERY_OWNER`、`NOA_RECOVERY_MODE=isolated`，调用：

```
POST /api/persona-migrate
x-noa-persona-migration-secret: <NOA_PERSONA_MIGRATION_SECRET>
oai-authenticated-user-id: <NOA_REPAIR_OWNER>
```

```json
{
  "op": "dry-run",
  "campaignId": "SAVE-481",
  "expectedSourceVersion": 2,
  "expectedSourceHash": "274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315",
  "expectedSourceFingerprint": "<由当前权威 SAVE-481 Binding 计算，见下>",
  "expectedGlobalRevision": <当前全局 revision>,
  "idempotencyKey": "<维护动作唯一键>"
}
```

Dry run 不写任何表，返回当前源 revision/fingerprint、目标 revision/schemaVersion/version/status/hash/bytes、稳定键与摘要。若当前权威 Binding 与备份发生冲突，失败并列出源指纹，不静默覆盖。

`expectedSourceFingerprint` 的可信获取方式：在目标隔离环境中只读读取当前权威 `persona:SAVE-481` Binding 原文，使用迁移模块导出的 `personaSourceFingerprint(binding, 'SAVE-481')` 计算；或按同一规范独立重算 `sha256(stableStringify({campaignId, revision, declaredHash, contentHash(去除 hash 字段的 Binding)}))`。核验时必须同时满足：`version=2`、声明哈希为 `274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315`、现场 revision 已记录、计算值与 dry-run 返回的 `source.fingerprint` 及 `plan.sourceFingerprint` 完全一致。备份、私有证据、合成 fixture 只能交叉验证；**禁止使用 `campaignId='demo'` 的指纹或任何 demo 源指纹替代真实 SAVE-481 指纹**。

## 6. 隔离部署与维护迁移 Runbook

1. 确认部署源码 SHA 与本报告候选 SHA 一致；确认 `NOA_PERSONA_MIGRATION_SECRET` 已配置，`NOA_RECOVERY_MODE=isolated`、`NOA_RECOVERY_OWNER` 已配置且为实际 D1 数据 owner。`NOA_REPAIR_OWNER` 仅用于 Sites 管理身份认证，不得作为迁移数据 owner；请求体中的 owner 字段不参与数据 owner 选择。迁移凭据独立于 `NOA_REPAIR_SECRET`，旧 Repair Secret 不可调用本路由。
2. 只读记录全局 Persona revision/schemaVersion/hash、Binding 声明哈希、业务锚点 1550/876/657 与 Storage 1559。
3. 只读取得当前权威 SAVE-481 Binding，按第 5 节计算并复核 `expectedSourceFingerprint`；再执行 dry-run，核对目标字节、稳定键、源声明哈希、源内容指纹与全局 revision。
4. 由维护负责人逐项确认 dry-run 返回的 `plan` token：`planId`、`plannedAt`、`sourceFingerprint`、`declaredSourceHash`、`expectedGlobalRevision`、`targetHash`、`targetRevision`、`targetSchemaVersion`、`targetVersion`、`insertedKeys`、`reusedKeys`、`planFingerprint`。执行 `apply` 时必须使用同一 `idempotencyKey`、同一组 `expected*` 值，并将该 `plan` 对象原样提交，不得删改字段或业务值，也不得复用其他 campaign 的 plan。漂移返回 `plan_drift` 时必须重新 dry-run 并重新确认。Stage 对普通读取不可见；发布前再次校验源 revision 与内容指纹。
5. 执行 `status`，核对 `status='applied'`、appliedRevision、newHash、planFingerprint 与 insertedKeys。
6. 执行 P01—P20 中可在隔离环境运行的读取/业务回归。不得解冻正式环境。
7. 记录独立维护事务造成的 `noa_v3_head.version` 变化；不得推进世界 state/memory/RNG。

## 7. 回滚方案

使用相同 `campaignId`、源校验值与幂等键，设置 `op:'rollback'` 与当前迁移后 revision。回滚前校验：

- 当前全局 revision 等于回执 `appliedRevision`；
- 当前全局 hash 等于回执 `newHash`；
- status 文档为 `applied`；
- 每个 insertedKey 的 collection 行存在且 digest 相同。

任一项不匹配返回 `rollback_conflict`，不自动回滚。通过校验后，单一 CAS 批次恢复 `previousDoc`，按 insertedKeys 精确删除新增行，写入 `rolled_back` 状态与 rollback 回执。禁止按 `collection_id` 批量删除；迁移后若发生后续人格写入，必须人工复核。

## 8. 已知限制

- 原始独立导入源文件仍缺失；使用私有证据与 R1550/R1365 备份交叉验证，未重新导入 SAVE-481。
- `affinity` 空对象与 `pending[]` 语义仍按 NOA 裁决记录保持待裁决，不提升、不删除、不补全。
- ChatGPT/MCP Schema 发现与缓存、托管 `rows_read`/CPU/P50/P95 不在本任务范围；本地 Schema 通过不等于端到端验收。
- Staging 清理失败时权威事务仍正确，响应标记 `cleanup:'pending'`，需按 migrationId 手动清理 staging。
- 本轮未执行托管迁移，所有真实数据验证均在本地 ignored 私有证据与只读副本上进行。

## 9. 门禁证据

最终完整门禁（Final Micro Fix 候选）：

```bash
NOA_GATE_TIMEOUT_MS=900000 NOA_GATE_COMMIT=1d6bee5b32693dd78efbee1e825fdb11e1862b3f node scripts/test-gate.mjs
```

结果：`ok=true`，8/8 检查通过，241/241 tests、0 failed、0 skipped，smoke=true、build=true、boundary=true、typecheck=true、worktreeDirty=false，commitMatch=true。原始输出写入 `reports/local-gate.json`。历史门禁 `8d60e2f`（234/234）与 `cc65503`（240/240）保留为既有交付证据，不作为最终候选门禁。

本轮判定：本地工程 PASS，托管部署仍 HOLD；不部署、不解冻、不切流。
