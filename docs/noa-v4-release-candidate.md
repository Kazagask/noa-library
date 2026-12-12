# NOA V4 发布候选最终交付报告（REVIEW-005 + REVIEW-006）

基线：`feature/noa-v4-isolation@50f7540`（REVIEW-005 发布候选，REVIEW-004C 托管复验 PASS）。
本轮：REVIEW-006 内核收敛、MCP 治理与测试分层。实现提交：`3b8cdec`（收敛）、`3ea3aa2`（read ops 校验修复）、`cf556c7`（V2 迁移仅保留内部维护路径）。生产继续 HOLD，未合并 main、未部署、未改正式数据库、未迁移业务数据。

REVIEW-006A 增量（官方 MCP Apps UI 最小可行性）已并入候选分支：提交 `4a766d3`、`2aef29b`，增加 `resources/list` / `resources/read`、`text/html;profile=mcp-app` 资源、`_meta.ui` / `openai/widgetAccessible` 声明与 `structuredContent`，工具数仍为 37。因线上 connector 对资源读取返回 `-32603 Failed to read resource`，又增加纯静态 HTML、真实 app domain 元数据与新 URI 缓存对照实验；INFRA-001 v23 实测三组新 URI 均在连接器侧返回 `-32002 Unknown resource`，Worker 未收到请求，平台未调用 `resources/list`，因此内容、domain、Bridge 与缓存仍未隔离。W 侧资源路由整改与 Sites 独立分支提交 `009ba2e` 已并入候选分支（文档与证据提交 `2a006db`）：`ui_view` 仅保留官方 `_meta.ui.resourceUri`，旧别名已移除，并修复宿主只传工具结果时的刷新 scope 恢复。本地契约与全量回归已通过，但真实 ChatGPT Web/iOS 点击复验尚未完成，Task 2/3 未实施；详见 `docs/noa-v4-review-006a-mcp-apps.md` 与 `reports/noa-v4-review-006a-static-resource-experiment.md`。

REVIEW-007 增量（业务集成与发布准备）已并入候选分支：接收 Sites 分支 `noa-ui-recovery-003@b2b7ea5` 的四个已验收提交，完整纳入 MCP SDK v2 现代传输、自包含 Quickstart Apps SDK 与原生动态 UI 宿主，未重新设计宿主。W 侧补充 `availableActions` 权威合法操作过滤、操作参数传递与业务错误友好展示；工具数仍为 37，权威内核未改。GODS 完整 BP 面板与规则仍由 NOA 作为业务资产完成，W 未把英雄池/BP/战术逻辑写入 Worker。详见 `reports/noa-v4-review-007-integration.md`。

## 1. 实际功能完成情况

- **确定性内核只剩一条执行路径**：`actionExecuteV3()` 统一为通用 QuickJS Action Program 执行器。已实际删除 `gods.match.resolve/v1` 专用规则类型、新版 GODS 专用引擎 `apps/sites/src/gods-engine.js`、旧版单次检定分支及其配置校验与状态投影代码。Program 沙箱、Host RNG、State Scope、Effects、revision/CAS、幂等、Event/Receipt、版本管理、Campaign/Worldline 隔离全部保留。
- **动态 HTML UI SDK**：UI 生命周期统一到 `action_manage`（publish/activate/deactivate/list/read Asset），`actions` 为无脚本声明式意图，由 `ui_view` 返回当前或回执绑定的不可变快照；旧回执始终绑定发布时的 `assetId+version+digest`。
- **快速续局**：`session_bootstrap(resume:true)` 一次读取返回 scope/scene/phase/waitingOn/openItems/available actions+UI+readRefs/lastCommitted/recent/effectiveRules；历史激活指针按 `version+digest` 从不可变版本记录补全 `actionId/programId/surface`，不再出现 `null` 标识。
- **MCP 工具 41 → 37**：退役 4 个在 V3 下无适配器、无真实调用方的 V2 迁移/QA 工具；`action_manage` 新增 `readConfig`/`readProgram`（含当前激活指针），便于查看现状、历史版本与回退。
- **SDK 文档面向 NOA**：`docs/noa-v4-action-sdk.md` 保留一个数值示例和一个文本/状态示例，覆盖发布/激活/更新/回退、读状态/RNG/Effects、UI 关联、执行历史、失败处理和环境边界；明确宿主只做惰性 HTML 渲染，不实现前端框架。

## 2. MCP 工具变更与迁移关系

完整清单见 `docs/noa-v4-mcp-tools.md`。

| 变更 | 迁移 |
|---|---|
| `vault_compact`、`vault_migrate`、`qa_create`、`campaign_import` 退役 | 从 `tools/list`、Schema、MCP 路由和权威矩阵移除；调用返回 `unknown_tool`。V2 导入实现仅保留给独立密钥保护的 `/api/migrate-save-481` 维护路由，不再是 GM 工具。 |
| `ui.manage` → `action.manage`（REVIEW-005） | op 同名，另含 `readAsset`/`deactivateAsset`；无永久新旧双入口。 |
| `action.manage` 新增 `readConfig`/`readProgram` | 不传 `version` 读当前激活版本，传 `version` 读历史版本；返回 `active` 指针，供回退前核对。 |
| `event.receipt` 精确 `lookup` + `cursor/limit` 分页（REVIEW-005） | 保持单一回执读取入口。 |

保留的 `recovery_*`（8 项）、`vault_stats`、`archive_*`、`save_restore` 属于基础设施/灾难恢复：它们有真实的隔离环境演练调用方和独立授权路径，不能仅靠工具描述隐藏，也不应通过删除削弱恢复能力。

## 3. SDK 使用入口与文档

- 操作：`action_manage` → `action_execute` → `ui_view`；续局 `session_bootstrap(resume:true)`；历史 `event_receipt`。
- 文档：`docs/noa-v4-action-sdk.md`（NOA 使用手册）、`docs/noa-v4-mcp-tools.md`（工具清单与迁移）、本文件（交付结论）。
- 测试入口：`npm test`（唯一完整回归）；`npm run test:l1|l2|l3|l4` 为分层快跑入口，分层定义见 `scripts/test-layer.mjs`。

## 4. 治理前后同口径对比

| 指标 | Before | After | 说明 |
|---|---|---|---|
| 生产源码有效行数（`apps/sites/src` + `packages`） | 16,402 | 15,732 | 删除 GODS 专用引擎与三条执行路径中的两条 |
| 生产源码文件数 | 86 | 85 | 删除 `gods-engine.js` |
| `storage-v3.js` 行数 | 4,519 | 4,485 | 删除内置规则执行/校验，新增历史指针兼容与 read ops |
| Worker bundle 大小 | 1,199,023 B | 1,147,159 B | 减少约 51.9 KB（GODS 引擎不再打包） |
| MCP 工具数量 | 41 | 37 | 退役 4 个 V2-only 工具 |
| Action 执行路径数量 | 3 | 1 | 仅通用 Program 执行器 |
| 测试文件数量 | 52 | 49 | 删除 2 个 GODS 专用路径测试 + 1 个验收框架元测试 |
| 测试有效行数 | 12,346 | 11,698 | 保留全部数据安全不变量 |
| 测试声明用例数 | 381 | 361 | 删除专用业务断言，新增历史兼容与 read ops 回归 |
| `RELEASE_SYNC.wasm` | 503,134 B | 503,134 B | 未变，静态 import 保持 |

## 5. 删除、合并与保留说明

- **实际删除**：`apps/sites/src/gods-engine.js`；`actionExecuteV3` 中 GODS 专用结算分支与旧版单次检定分支；`validateActionConfig` 中 GODS/旧规则校验；续局摘要中的 GODS `pendingDecisionId` 投影；`V4_ACTION_KINDS`/`V4_ACTION_LEGACY_KIND`、`v4IndexLike`、旧导入；4 个 MCP 工具的定义、路由、Schema 与权威矩阵条目。
- **合并**：UI 管理进 `action_manage`（REVIEW-005 已完成，本轮保持）；回执精确查询与分页共用 `event_receipt`。
- **保留的兼容实现**：历史 Config/Program/UI Asset 与 Event/Receipt/Checkpoint 记录不删除、可读取；历史激活指针在续局摘要中按 `version+digest` 补全标识。历史内置规则**不能被调用**，传入会返回 `unsupported_rule_kind`，不静默降级。V2 导入实现仅保留在独立维护路由。
- **测试分层**：L1 纯函数/协议/预算；L2 组件与原子事务/CAS/RNG/隔离/版本；L3 MCP 契约与端到端；L4 托管兼容、DR 演练、事故复现与规模探针。INCIDENT-001、owner 隔离、revision CAS、幂等、RNG 确定性、Action/UI 版本、快速续局等关键安全断言全部保留。

## 6. 回归结论

分层执行（同口径，Node 22 / Windows 本地 D1）：

| 层 | 文件数 | 用例 | 结果 | 耗时 |
|---|---|---|---|---|
| L1 单元 | 10 | 40 | 40 pass / 0 fail | 66.1 s |
| L2 组件集成 | 23 | 180 | 180 pass / 0 fail | 248.5 s |
| L3 MCP 契约/E2E | 10 | 66 | 66 pass / 0 fail | 156.8 s |
| L4 托管/DR/专项 | 6 | 44 | 44 pass / 0 fail | 427.9 s |
| 合计 | 49 | 330 | 330 pass / 0 fail | 899.3 s |

`npm test` 全量 330 pass / 0 fail / 0 skipped；typecheck、boundary-check、build-check 通过。统一 Gate 证据见 `reports/noa-v4-review-006-gate.log`。

## 7. 已知限制与剩余风险

- HTML 片段是惰性的：`actions` 只是意图元数据，ChatGPT 客户端不能从 HTML/JS 直接调用 MCP；必须由受信任调用方显式发起 `action_execute`。宿主不提供前端框架或 JS 交互运行时。
- 历史内置 GODS 规则记录仍可读取，但不再可执行；NOA 必须用 Program 重写相应业务，期间存在真实业务适配窗口。
- 大体积 Action 回执超过旧 receipt 读取预算，receipt 只读上限为 8,000 B，配合 `cursor/limit` 分页控制单页规模。
- V2-only 迁移能力从 MCP 移除后仅能通过独立密钥的维护路由调用；若托管方仍在用该路由，需要单独确认。
- 生产 HOLD；Sites 托管复验与 NOA 独立业务验收仍待执行。

## 8. 交给 Sites 的最小托管验收

1. `npm ci` → `node apps/sites/scripts/build.mjs`，确认 `dist/server/index.js` 保留静态 `.wasm` import 且同目录复制 `RELEASE_SYNC.wasm`。
2. `tools/list`：确认 37 个工具，无 `ui_manage`、`vault_compact`、`vault_migrate`、`qa_create`、`campaign_import`；`action_manage.op` 含 `readConfig`/`readProgram`/`readAsset`/`deactivateAsset`。
3. 走一次 `publishAsset → publishProgram → publishConfig → activateConfig → action_execute → ui_view`；再用 `readConfig` 核对激活版本，用 `deactivateAsset` 停用 surface。
4. 用 `session_bootstrap(resume:true)` 复验续局读取，并切换世界线确认不继承旧流程状态；如可用历史指针夹具，确认不再返回 `actionId:null`/`programId:null`。
5. 保持 INFRA-001 v19 隔离环境；不触碰生产。
