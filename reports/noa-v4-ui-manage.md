# NOA V4 最小 UI Manage 独立切片

状态：**已实现，隔离档验证通过；未部署、未接正式 MCP/D1、未迁移**。
分支：`feature/noa-v4-isolation`。
边界：独立增量提交，不改写已归档的 GODS Action 首刀与 Epic restart 实现。

## 1. 实现前状态核对

现有 `action_manage` 已包含 `publishAsset` / `activateAsset` / `listAssets`，`ui_view` 可读取已提交 Action 的资产与绑定投影。因此 UI 资产能力并非完全没有实现，但**没有独立的 GM UI Manage 入口**，也没有专门的“提交 / 更新 / 读取 / 跨会话复用”测试证据；资产操作与 Action 配置管理共用一个工具，职责边界不够清楚。

结论：实现前为**部分实现**。本切片把最小 UI Manage 提升为独立入口，不改变原 `action_manage` 行为。

## 2. 入口契约

新增 MCP 工具 `ui_manage`（admin / owner-only）：

```json
{
  "campaignId": "GODS",
  "op": "publishAsset | activateAsset | listAssets | readAsset"
}
```

- `publishAsset`：提交版本化 HTML 片段资产；带 `asset`。同版本内容不可变，重复同摘要返回原结果，异摘要返回 `asset_version_conflict`。
- `activateAsset`：把某个已发布版本设为 `surface` 的当前资产；带 `assetId`、`version`、`surface`。只做指针切换。
- `listAssets`：只读列出当前 Campaign 下的资产版本、摘要、assetId 与 surface。
- `readAsset`：读取指定版本，或用 `{ "active": true, "surface": "..." }` 读取当前激活资产；返回资产正文、摘要、绑定清单与激活指针。

`ui_view` 保持只读 Action 投影入口，仍用于把已提交回执绑定为 UI 数据；它不写权威状态或 RNG。

权限与分发：

- `packages/core/mcp-registry.ts`：`ui.manage` 定义单一 Schema，`tools/list` 与调用校验同源。
- `apps/sites/src/authority-matrix.js`：登记为 `access: write`、`scope: admin`，与其他 V4 owner-only 工具一致。
- `apps/sites/src/worker.js`：进入 V3 分支前拒绝非 owner；`ui_manage` 不需要 `worldlineId`，因为资产是 Campaign 级表现配置。
- `apps/sites/src/storage-v3.js`：新增 `uiManageV3`；写操作复用 `actionManageV3` 的既有原子发布/激活路径，读操作直接读取同一索引。

## 3. 存储设计

继续使用现有 `noa_v3_index`，不新增表、列或迁移：

| 用途 | kind | key | 值 |
|---|---|---|---|
| 不可变资产版本 | `v4.ui.asset` | `campaignId:assetId:version` | 完整资产 JSON（schema / assetId / version / surface / format / html / bindings / digest） |
| 当前激活指针 | `v4.ui.active` | `campaignId:surface` | `{ assetId, version, digest, at }` |

作用域为 `owner_id + campaignId`；`surface` 在 Campaign 内命名。Worldline 级绑定仍由 `v4.action.last`（`campaignId:worldlineId:surface`）与 `ui_view` 负责，不把 UI 资产本体复制到每条世界线。

资产仅接受 `html-fragment`：有界长度、无 `<script>`、无内联事件属性、无 `javascript:` URL；绑定路径必须是安全投影路径。更新方式是发布新版本并切换激活指针，旧版本保持不可变，可供已提交回执继续解析。

## 4. 测试证据

`tests/noa-v4-ui-manage.test.ts`：3/3 PASS（`reports/noa-v4-ui-manage.log`）。

- UIM-01：入口注册、Schema required/op enum、`readOnlyHint=false`、非 owner 被拒。
- UIM-02：GM 发布 v1 → 激活前读取拒绝 → 激活 → 新的请求会话读取当前资产 → 指定版本读取 → 索引中仅有 1 份资产和 1 个激活指针。证明资产来自 D1 而非进程内状态，可跨请求/会话复用。
- UIM-03：同摘要重复发布返回 `duplicate`；同版本异内容拒绝；脚本 HTML 拒绝；发布 v2 并切换后读到 v2；`listAssets` 返回版本 1、2；错误 surface 返回 `scope_mismatch`；不存在版本返回 `ui_asset_not_found`。

相关回归：`reports/noa-v4-ui-manage-regressions.log`，27/27 PASS（v223 权威矩阵/工具一致性 + Action 首刀 5 项 + Epic restart 3 项）。

## 5. 明确不做

- 不建通用前端框架、组件市场、大型 UI SDK 或插件生命周期。
- 不要求 Library 接管 UI 渲染；Library 仍只作为设定/资产权威来源之一。
- 不改 `ui_view` 的只读语义，不让 UI 直接写权威状态或 RNG。
- 不新增 MCP 之外的管理后台，不接正式 MCP/D1，不部署，不迁移，不改正式存档。
- 生产发布门禁保持 HOLD。
