# NOA V4 MCP 工具清单与迁移关系（REVIEW-005）

本文记录收敛后的实际 `tools/list` 契约。权威来源仍是 `packages/core/mcp-registry.ts`、`apps/sites/src/tools.js` 与 `apps/sites/src/authority-matrix.js`；三者必须保持一致，`tests/v223.test.ts` 会强制校验名称、权限和 annotations。

## 收敛结果

V4 发布候选暴露 **37 个 MCP 工具**（REVIEW-005 为 41 个，REVIEW-004C 为 42 个）；V4.1-QUERY-001 增加只读查询入口 `action_query` 后为 **38 个**。工具数量不是目标，重复或不可用的入口才是。

### 已删除 / 合并

| 旧入口 | 现状 | 迁移方式 |
|---|---|---|
| `ui_manage`（publishAsset / activateAsset / listAssets / readAsset） | 删除 | 全部改用 `action_manage`，op 名称不变；`readAsset` 已并入同一 schema，`active:true` 语义不变 |
| 独立的 UI 停用能力（不存在） | 新增 | `action_manage` / `deactivateAsset`：只删除 `v4.ui.active` 指针，不删除不可变资产版本 |
| `vault_compact` / `vault_migrate` / `qa_create` / `campaign_import` | REVIEW-006 退役 | 从 `tools/list`、schema 与 MCP 路由移除；调用返回 `unknown_tool`。V2 迁移实现仅保留给独立密钥保护的 `/api/migrate-save-481` 维护路由，不再暴露为 GM 工具 |

`ui_view` 保留：它是按回执读取历史投影的只读入口，与管理入口职责不同，不是重复工具。

### 能力扩展（不新增工具）

| 工具 | 扩展 | 用途 |
|---|---|---|
| `session_bootstrap` | `resume:true`；V5 世界线摘要 | 一次读取返回 campaign/worldline/revision、场景、阶段、等待事项、可用 Action/UI 引用、最近回执提交状态、未完成事项、生效规则与详细读取引用；V5 启用世界线改由 V5 分区直接有界读取 clock/noa 入口/pendingSchedules，Bootstrap 不重建完整 state，关键定位字段受 `protectedKeys` 保护 |
| `state_read`（V5 Slice A） | `view`/`id`/`path`/`where`/`expectedRevision` | V5 启用世界线支持 `actors/factions/spaces/noa/clocks/schedules` 的 `list`/`card`/`fields`/`value` 只读视图：JSON Pointer 字段发现、UTF-8 长值分片、有界列表/筛选/游标、世界线 revision 与读后一致性复核；legacy 业务分片在该世界线返回 `unsupported_section`；不新增工具 |
| `event_receipt` | 可选 `lookup`，新增 `cursor`/`limit` | 精确查询与近期回执稳定分页共用同一工具；rowid 倒序 + 数值游标，跨页不重排 |
| `action_manage` | `readAsset`/`deactivateAsset`/`readConfig`/`readProgram` op，Asset `actions` 声明式意图 | UI 与规则全生命周期统一入口；`readConfig/readProgram` 返回版本与 `active` 指针，便于查看与回退；意图元数据由 `ui_view` 返回 |
| `ui_view` / `action_execute` | 原生 MCP App 宿主经官方 Bridge 调用，工具数不变 | `ui://noa/host/v2.html` 渲染白名单 HTML、绑定权威投影、按 `availableActions` 过滤按钮；`action_execute` 失败展示 `message` 且不刷新权威视图 |
| `action_query`（V4.1 新增） | 只读查询 Action 入口 | 解析已激活 `noa-v4-read-query/v1` 配置，按路径/组件/集合/文档源做参数化投影、筛选、聚合与分页；无事务、无 RNG、无 Revision；admin scope、read access |

## 保留的工具分组

- 权威读写：`session_bootstrap`、`session_recover`、`state_read`、`state_commit`、`event_commit`、`event_receipt`
- 人格（全局域）：`persona_load`、`persona_update`
- 记忆与待办：`memory_recall`、`memory_traverse`、`memory_record`、`memory_revise`、`memory_summarize`、`memory_layers`、`todo_status`
- 运行时与检查点：`runtime_execute`、`runtime_init`、`save_checkpoint`、`save_restore`
- Campaign / 归档：`campaign_list`、`campaign_create`、`archive_export`、`archive_import`
- 世界线：`worldline_manage`（设定文档、模板、重开、设定读取已归并）
- V4 资源与执行：`action_manage`、`action_execute`、`action_query`、`ui_view`
- 派生维护：`extension_refresh`
- 隔离恢复：`recovery_begin/push/status/verify/finalize/unfreeze/repairDemo/abort`（8 个 op 必须保留独立审计语义；仅在 INFRA-001 隔离 D1 可用）
- 历史统计：`vault_stats`（只读部署/分片/迁移状态）。V2 写入型维护工具已退役。

`tools/list` 中不存在仅声明而无 Sites 实现的 `worldline.fork`、`asset.*`、`library.search`、`session.close`、`memory.consolidate`、`ops.metrics`；它们属于旧 `tool-protocol.ts` 文档层，不构成托管 MCP 契约。

## 兼容性与调用方

- 仓库内 persona 文件不直接声明 MCP 工具名；启动流程见 `BOOTSTRAP.md` 与 `AGENTS.md`。
- `manifest.yaml` 列出的 `session.close` 等为历史协议清单，托管实现以本文件和 `tools/list` 为准。
- 所有工具 Schema 由注册表生成，`additionalProperties:false`；参数校验与 tools/list 完全一致。
- 权限：V4 管理/执行/UI 工具为 owner-only；`session_bootstrap resume:true` 同样要求所有者/GM 视角，非 owner 直接失败关闭。

## MCP Apps UI 声明（REVIEW-006A 最小可行性）

工具数量仍为 37，未新增业务入口。为官方 MCP Apps / ChatGPT UI 增加的是元数据与资源：

- `resources/list` / `resources/read` 注册 `ui://noa/host/v1.html`，MIME 为 `text/html;profile=mcp-app`。
- `initialize` / `server/discover` 声明 `resources` capability。
- `ui_view` 增加 `_meta.ui.resourceUri`、`_meta["ui/resourceUri"]`、`_meta["openai/outputTemplate"]`，以及 `_meta["openai/widgetAccessible"]=true` 与 `_meta.ui.visibility=["model","app"]`。
- `action_execute` 只增加 `_meta["openai/widgetAccessible"]=true` 与 `_meta.ui.visibility=["model","app"]`，不绑定 UI 资源，避免每次执行后重挂载。
- `tools/call` 结果新增 `structuredContent`，文本 `content` 保持不变；现有 GM 调用语义不受影响。

这是一次性宿主接通，不是新的业务工具、RPC 或 GODS 专用 UI 框架。详见 `docs/noa-v4-review-006a-mcp-apps.md`。
