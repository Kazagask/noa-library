# NOA V4 首刀实现收敛与独立评审送审报告

状态：**实现自检、完整回归与 Gate 已完成；送 Seraphine 独立源码复核、NOA 独立业务验收。生产发布 HOLD。**
分支：`feature/noa-v4-isolation`
生产基线：`origin/main@6b4549f8137535a5ae75a16329fb2f0163f33c38`
Gate 锁定提交：`b5deea2c09b548d36f4206cebd8646a0884c147a`

## 1. 送审提交序列

| 提交 | 内容 |
|---|---|
| `a10ff96` | GODS Action 首刀（Manage / Execute / UI 投影、原子执行器）与史诗篇 Worldline Restart |
| `68d28b2` | 独立最小 UI Manage 切片；未混入前一切片 |
| `b5deea2` | 追加 Action 并发执行测试；仅测试增量 |

最终证据归档提交在 Gate 完成后单独生成，不改业务源码。

## 2. 实现边界自检

结论：**没有发现超出真实业务需求的抽象，本轮不为减少代码量而重构。**

- 未建设大型 Action SDK、通用规则 DSL、工作流引擎、插件生命周期或复杂继承体系。
- 仅登记一个真实规则 `gods.match.resolve/v1`；执行器解释有界配置，不接受脚本、回调、URL 或任意 patch。
- 管理面只有 `action_manage` / `ui_manage`，执行面只有 `action_execute`，只读投影为 `ui_view`。
- 复用 V3 的 authority fence、scope CAS、head 推进、`deterministicRoll`、`noa_v3_tx`/`noa_v3_event`/`noa_v3_rng` 与幂等回执。
- 未新增 D1 表、列或迁移；配置和资产都在既有 `noa_v3_index`。
- IoC 逃生舱、Timeline、External Resolution 保持原设计方向，未提前实现。

## 3. 动态 HTML UI Manage 状态

核对结论：**实现前为部分实现；本轮已补成独立已实现切片。**

实现前：`action_manage` 已有 `publishAsset` / `activateAsset` / `listAssets`，`ui_view` 能投影已提交资产，但没有独立 GM UI Manage 入口，也没有专门的读取、更新、跨会话复用测试。

本轮新增：

- 入口：`ui_manage`，owner/admin-only，操作为 `publishAsset` / `activateAsset` / `listAssets` / `readAsset`。
- 存储：
  - `v4.ui.asset` / `campaignId:assetId:version` → 不可变 HTML 片段资产与绑定清单。
  - `v4.ui.active` / `campaignId:surface` → 当前激活指针。
- 读取：`readAsset` 支持按版本读取，或 `{ active:true, surface }` 读取当前激活资产；数据来自 D1，不依赖进程内状态。
- 更新：同版本内容不可变；更新通过发布新版本并切换激活指针完成。
- 约束：仅 `html-fragment`，无脚本、无内联事件、无 `javascript:`；绑定路径必须可安全解析；错误 surface 返回 `scope_mismatch`。
- 测试：`tests/noa-v4-ui-manage.test.ts` 3/3 PASS，见 `reports/noa-v4-ui-manage.log` 与 `reports/noa-v4-ui-manage-regressions.log`。

## 4. Action 首刀业务闭环自检

| 验收点 | 实现/证据 | 结论 |
|---|---|---|
| 定义、更新、执行职责边界 | `action_manage` 管定义/资产，`action_execute` 只执行，`ui_view` 只读；V4-01/UIM-01 | PASS |
| 定义版本一致性 | `resolveActiveActionConfig()` 同时校验激活指针版本与摘要；回执写入 `configVersion/configDigest`；V4-04 | PASS |
| 状态/事务/RNG/回执原子提交 | 单 D1 batch 含 authority fence、scope CAS、RNG、event、tx、revision、组件差异与 UI last-ref；V4-02 逐表计数 | PASS |
| 失败/重复/并发/版本冲突 | V4-03 幂等重放、V4-05 旧 revision/非 owner/不可变配置、V4-06 同键并发只结算一次 | PASS |
| Campaign / Worldline 隔离 | `requireExplicitScope`、`scopedTxKey`、event/receipt 四段作用域过滤；V4-05、W-02、INCIDENT-001 | PASS |
| V3 与 INCIDENT-001 不退化 | 完整 Gate 含 `tests/noa-incident-001-concurrency.test.ts` INC-01～26 | PASS |
| 减少 GM 负担 | 一次 `action_execute` 完成检定、得分、回合历史、事件、回执和 UI 投影；v2 配置/资产换版不改代码，V4-04 | PASS |

Memory 首刀 Action 未涉及，因此没有借 V4 写入 Memory；该路径仍由 V3 原工具负责。

## 5. 史诗篇 Worldline Restart 自检

严格沿用既有字段归属表，未改变共享/隔离语义：

- **世界设定**：`v4.worldline.library` 中 `documentId + version + digest` 不可变引用；`secrets` 只对 `viewer=gm` 投影。
- **开局模板**：`v4.worldline.template` 中 `templateId + version + digest + approvedBy/approvedAt` 锁定；只从模板初始化，不读旧线。
- **运行数据**：状态、决策、事件、事务、回执、幂等、检查点、时钟、RNG 与世界线级 memory 均按 `ownerId + campaignId + worldlineId` 隔离；`worldId` 只作设定标识。
- 单批 restart 同时验证权威、head、模板摘要、目标不存在和引用完整，并写入初态、独立 RNG、创建事件与回执。
- 旧 `flags.worldBible` 只作为兼容读取，解析到目标线绑定版本；不复制整个 `flags`。
- W-01/W-02/W-03 覆盖设定继承、秘密可见性、双线相同业务 ID 独立提交、跨线回执/检查点/游标拒绝、并发创建、重试、提交前失败与丢响应、源线不变。

**字段归属歧义：未发现。** 唯一需要明确的是 UI 资产属于 Campaign 级版本配置，世界线级绑定仍由 `v4.action.last` 与 `ui_view` 负责；这与字段表一致，不是新语义。

## 6. 完整 Gate 与回归

Gate 锁定提交：`b5deea2c09b548d36f4206cebd8646a0884c147a`

| 项目 | 结果 |
|---|---|
| `tests` | 309 PASS / 0 FAIL / 0 SKIP |
| `commitMatch` | true |
| `worktreeClean` | true |
| smoke | true |
| build | true |
| boundary | true |
| typecheck | true |
| 源码清单 | 182 文件，根 SHA-256 `b439aa521cfeb348fc485aeeae2612f6620040cd28e4b26be1121b4ad732d9d8` |

Gate 报告：`reports/local-gate.json`；Gate 日志：`reports/noa-v4-independent-review-gate.log`。

专项与回归摘要：

- `tests/noa-v4-action-first-cut.test.ts`：6/6 PASS（含并发补充）
- `tests/noa-v4-worldline-restart.test.ts`：3/3 PASS
- `tests/noa-v4-ui-manage.test.ts`：3/3 PASS
- `tests/noa-incident-001-concurrency.test.ts`：INC-01～26 保留并由 Gate 覆盖
- `reports/noa-v4-worldline-restart-regressions.log`：51/51 PASS
- `reports/noa-v4-ui-manage-regressions.log`：27/27 PASS

历史报告中的分批计数是当时快照；当前树以本次 Gate `local-gate.json` 为准。

可复现命令：

```bash
cd /d/code/noa-library
NOA_GATE_COMMIT=b5deea2c09b548d36f4206cebd8646a0884c147a npm run test:gate
node --test tests/noa-v4-action-first-cut.test.ts tests/noa-v4-worldline-restart.test.ts tests/noa-v4-ui-manage.test.ts
node --test tests/noa-incident-001-concurrency.test.ts
```

Gate 内部执行：`node --test tests/*.test.ts`、`node packages/local/cli.ts test:smoke`、`node scripts/build-check.mjs`、`node scripts/boundary-check.mjs`、`node scripts/typecheck.mjs`。

## 7. 差异规模（不含本送审报告与 Gate 证据归档）

相对 `origin/main@6b4549f`：

| 类别 | 规模 |
|---|---|
| 生产源码 | 5 文件，+928 / -6；仅 `storage-v3.js`、`worker.js`、`tools.js`、`authority-matrix.js`、`mcp-registry.ts` |
| 测试 | 3 文件，+787；Action、UI Manage、Worldline Restart 专项 |
| 文档 | 3 文件，+295；三份 V4 方案/自检报告 |
| 验证日志 | 13 文件，+4,880 |

无 schema、drizzle、migration 变更。

## 8. 已实现 / 未实现 / 主动延后

已实现：

- `action_manage`：版本化 Action 配置发布、激活、列举；不可变摘要校验。
- `action_execute`：单个 GODS Action 的原子执行、幂等、版本绑定、UI 投影引用。
- `ui_view`：只读资产与绑定投影。
- `ui_manage`：GM 动态 HTML UI 提交、更新、读取、跨会话复用。
- `worldlineManageV3` / `worldlineSettingViewV3` / `worldlineRestartV3`：设定文档、模板、只读投影与单批 restart。

未实现或主动延后：

- 玩家权限投影与玩家可见 UI 验收。
- `fork`、`new_game_plus`、批量迁移、模板平台、自动切换。
- Timeline、External Resolution、通用 DSL、IoC 逃生舱实现。
- 通用前端框架、组件市场、大型 UI SDK、Library 接管渲染。
- 生产部署、正式 MCP/D1 接入、数据库迁移、正式存档修改。

未覆盖项：IRIS-V4 真实宿主渲染与业务验收仍需 NOA/Sites 执行；本地 Gate 不替代宿主验收。

## 9. 送审申请

- 独立源码复核：Seraphine。
- 独立业务验收：NOA。
- 生产发布门禁：HOLD；未经复核、验收和 Sites 正式发布流程，不得部署或迁移。
