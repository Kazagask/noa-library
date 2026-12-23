# NOA Library（阿卡夏图书馆）· V5.1 CUTOVER-001

NOA Library 的 Sites Worker 适配版（release `5.1-cutover-001`）。V5 是唯一在线权威状态模型，A2UI 是唯一业务组件描述与渲染协议。上游快照见 UPSTREAM；构建只使用已确认的人格骨架及合成 DEMO，真实档案不经由源码仓导入。

## 构建与部署

- 构建命令：`node scripts/build.mjs`（在 `apps/sites` 下）。产物 `dist/server/index.js`（sitesWorker）、`dist/server/index.node.js`（仅本地 Node 脚本用）与 `dist/server/RELEASE_SYNC.wasm` 需同目录一起部署；`dist/` 不入库。
- D1 绑定名 `DB`，R2 绑定名 `NOA_ASSETS`（A2UI 模板存储 `a2ui/<owner>/<campaign>/<digest>.json`，缺失时模板操作返回 `asset_unavailable`）。
- 身份环境变量：`NOA_AUTH_OWNER`（优先）或 `NOA_REPAIR_OWNER`；所有者判定 `owner === env.NOA_REPAIR_OWNER || owner === env.NOA_AUTH_OWNER`。`NOA_RECOVERY_OWNER` / `NOA_RECOVERY_MODE` 隔离恢复模式已退役，不再读取。
- `node scripts/smoke.mjs` 通过 SQLite 适配对象检查 Worker 路由和 SQL；`node packages/local/cli.ts test:smoke` 走本机 Worker 入口（`NOA_ASSETS` 由本地 SQLite 表 `noa_local_r2` 模拟）。
- 保持 Sites 访问策略为仅所有者。Sites 身份头用于隔离档案。

## 最终 MCP Tool List（13 工具，顺序稳定）

`session_bootstrap`、`worldline_manage`、`state_read`、`memory_recall`、`memory_record`、`action_manage`、`action_query`、`action_execute`、`event_receipt`、`a2ui_manage`、`director_query`、`ui_view`、`persona_manage`。

- 已退役工具（`state_commit`、`event_commit`、`runtime_init`、`runtime_execute`、`campaign_list/create/import`、`archive_export/import`、`persona_load/update`、`vault_stats`、`session_recover`、`save_checkpoint/restore`、`recovery_*`、`memory_traverse/revise/summarize/layers`、`extension_refresh`、`todo_status`、`ui_manage` 等）不在 `tools/list` 中，调用返回 `unknown_tool`。旧工具别名、旧 op 与旧参数由严格 Schema 或分发层拒绝（`invalid_arguments` / `operation_retired`）。
- `ui_view._meta.ui.resourceUri` 绑定唯一 MCP App 资源 `ui://noa/a2ui/v1.html`；旧 HTML 资产/渲染器与旧资源 URI 已退役（旧 URI 读取返回 `-32602`）。
- 旧路由 `/api/production-maintenance`、`/api/diagnostics`、`/api/migrate-save-481`、`/api/repair-authority`、`/api/persona-migrate`、`/api/maintenance` 统一返回 HTTP 410 `route_retired`。

## V5 权威与读取

- 唯一权威分区：`actors`、`factions`、`spaces`、`noa`、`clocks`、`schedules`。`state_read` 只读这些分区的 `list/card/fields/value` 视图；旧分片名返回 `unsupported_section`。非 V5 旧世界线（如 DEMO legacy）仍可用旧只读分区读取，但对 V5 工具返回 `v5_required`；权威指针非 `v3` 时返回 `v3_governance_not_adapted`。
- `memory_recall` 按世界线、角色认知与时间检索，返回来源回执引用；`memory_record` 写入实体/关系/情景记忆，V5 世界线仅接受与 V5 治理兼容的记忆类型。
- `event_receipt` 按事件 ID/幂等键/回执 ID 定位或分页读取真实事务回执；`session_bootstrap` 的 `resume=true` 返回由已提交回执派生的近期活动与可用 Action/UI 索引。
- `persona_manage load` 读取全局人格档案与独立记忆分片；`persona_manage update` 以独立 persona revision CAS 更新（需 `personaId`、`expectedRevision`、`patch`、`idempotencyKey`），与档案状态 revision 互不影响。

## 合法写入约定

- V5 世界线的状态写入只走 `action_execute`（Headless Action 或带 `uiBinding` 的 A2UI 交互）与受治理的生命周期工具；`state_commit` / `event_commit` 已退出公开面。确定性内核入口为 `storage-v3.js` 的 `commitEventV3`，接受 `operations`（`set/unset/create/append/delete/advance/resolve`）、`episodes`、`expectedRevision`、`idempotencyKey`、`eventId`、`actor`。
- 事务语义：单批原子提交（任一操作失败整批不落库），`expectedRevision` CAS 冲突返回 `revision_conflict`，同幂等键重放返回原回执并标记 `receipt.duplicate=true`，键相同参数不同返回 `idempotency_conflict`；保留 RNG 确定性（种子 + 世界线游标）与权限校验；批次上限 64 操作、单值 ≤64KiB。
- Action 定义由 `action_manage` 管理：`saveAction`（保存即启用，创建 `expectedRevision=0`、编辑为目录 revision）、`enableAction`/`disableAction`/`deleteAction`、`listActions`/`readAction`。V5 目标绑定需 `config.rule.v5.adapter === 'noa-v5-operations/v1'`；未适配的 V5 动作执行返回 `v5_action_adaptation_required` 且零写入。无 Action Undo/Redo。
- 世界线/模板/设定文档由 `worldline_manage` 管理（`saveTemplate`、`saveSettingDocument`、`delete*`、`restart`、`createCampaign`、`listCampaigns` 等，写操作带 `expectedRevision` 与 `idempotencyKey`）；旧 `publishTemplate`/`publishConfig` 等 op 已退役并返回 `invalid_arguments`。

## A2UI 模板治理

- `a2ui_manage`：`publishA2ui` 发布不可变版本到 R2 并以摘要寻址；`activateA2ui`/`deactivateA2ui` 按 `expectedDigest` CAS 切换激活指针（新激活为 `null`）；`rollbackA2ui` 回退历史版本；`listA2ui`/`listA2uiVersions`/`readA2ui`/`validateA2ui` 只读。
- `ui_view`：`surface=v5` 返回内置面板；指定激活模板 surface 返回布局与作用域消息，支持 `mount=inline/page/drawer/modal`（不支持时 `invalid_arguments`）；`receiptId` 读取已提交 Action 的只读投影。模板停用/版本漂移返回 `ui_binding_not_found` / `revision_conflict`，不会自动激活、重放事务或改写 `expectedRevision`。
- `director_query` 按 scene/intent/text/role/budget 匹配激活模板的导演规则，仅返回模板 ID、调用参数与使用条件，不加载模板正文。
- 模板校验失败返回 `{valid:false}`；R2 对象被篡改或缺失返回 `ui_asset_digest_mismatch` / `asset_unavailable`。

## 管理接口（不在 Agent 工具列表）

`POST /api/admin`（需所有者身份头，否则 401/403）按 `ADMIN_API_MATRIX` 分派：允许 `export_catalog`、`export_actions`、`backup`、`export`；`overview`、`persona`、`restore_backup`、`activate`、`fork`、`restore_checkpoint`、`import` 等返回 409 `operation_retired`。归档备份格式 `noa-archive-v3`，分页 48000 字节。权威冻结时写操作与 `backup` 返回 409 `authority_frozen`。

## 已知限制

- 不再提供 V5 以前存档的无损迁移协议、旧 HTML 资产渲染与旧运维恢复工具；这些能力已退出公开面。
- `export` 管理载荷内部保留 `source: 'v3-authority'` 字面量（存储层命名），`export_catalog` 与 `backup` 对外标注 `source: 'v5-authority'`。
