# NOA-V4-REVIEW-007｜业务集成与发布准备记录

基线：`feature/noa-v4-isolation@c278d6a`，NOA-UI-RECOVERY-003 原生组件集成验收通过，INFRA-001 v29 成功实现。生产继续 HOLD，不合并 main，不切流，不修改正式环境。

## 1. 源码交接

Sites 已将已验收实现推送到 GitHub 分支 `noa-ui-recovery-003`，远端 HEAD `b2b7ea5a31253bdc7928906eeaecf958beea6b7a`。该分支直接基于 W 的 `c278d6a`，包含四个提交：

| 提交 | 内容 |
|---|---|
| `8a0734b` | Use official MCP SDK v2 for modern Sites transport |
| `1ed0168` | Initialize static MCP controls with the bundled Apps SDK |
| `b6fdb30` | Use proven Quickstart widget SDK with fresh control URIs |
| `b2b7ea5` | Render authorized NOA UI assets in the native MCP host |

W 以 `--ff-only` 快进接收，未重新设计宿主。Sites 已确认四个提交的源码树与本地逐一一致；提交 SHA 因通过 GitHub 接口重新创建而变化。

关键实现：

- `apps/sites/src/worker.js`：新增 `@modelcontextprotocol/server@2.5.0` 的现代 MCP 路由；保留原 JSON-RPC 路由；`tools/list`、`resources/list`、`resources/read` 契约字节一致；`tools/call` 仍要求 Sites 已验证的 owner。
- `apps/sites/scripts/build.mjs`：把 `noa-apps-ui`（`npm:@modelcontextprotocol/ext-apps@1.7.5`）预打包为 `NOA_BUNDLED_APP_SDK` 注入宿主 HTML；托管产物不依赖运行时 CDN 拉取 Apps SDK。
- `apps/sites/src/mcp-apps.js`：注册 `ui://noa/host/v2.html` 动态宿主资源；静态对照 URI 升至 v2，避免历史缓存干扰。
- `apps/sites/src/mcp-dynamic-ui.js`：原生动态 UI 宿主，白名单 HTML 渲染、`data-noa-bind` 权威绑定、声明式动作按钮、刷新与错误展示。
- `apps/sites/package-lock.json`：`npm ci` 可干净安装新依赖。

## 2. W 侧 UI/SDK 完善（REVIEW-007）

在不改业务规则的前提下补充：

- `availableActions` 契约：NOA Program 在 `projection` 中输出合法 UI 操作 id 列表；`ui_view` 经 `viewData.data.availableActions` 回传；宿主只按该列表过滤 `asset.actions` 按钮。未输出时保持兼容并显示全部动作；空数组显示“当前没有可执行操作”。
- 操作参数传递：宿主把 `actions[].params` 原样传给 `action_execute.params`，并携带 `expectedRevision`、新幂等键；用户点击后经官方 Bridge 调用。
- 业务错误展示：`action_execute` 返回 `{ok:false, code, message}` 时，宿主展示 `message`，失败后不伪造成功刷新，按钮恢复可用状态。
- 权威边界：宿主不裁决业务结果、不写状态、不消耗 RNG、不改事务；UI Asset 仍是无脚本 HTML 片段 + 绑定 + 声明式意图。

新增 `MAPP-07`：验证动态宿主按权威投影过滤合法操作、传递操作参数、展示业务错误、失败不刷新、成功按回执刷新。`SDK-03` 继续验证 Program 失败不改变权威 revision、RNG cursor 或事务/回执。

## 3. GODS 完整业务验收边界

GODS 英雄池、BP 规则、位置分配、战术与竞技结算均由 NOA 作为 Program/Config/UI Asset 业务资产维护；W 不把这些规则写入 Worker，也不创建 GODS 专用 UI 框架。

NOA 侧完整 BP 面板可按以下契约接入：

1. Program 在 `projection.data` 输出当前阶段、候选英雄、禁选状态、位置与阵容，以及 `availableActions`。
2. UI Asset 用 `bindings` 把上述权威数据绑定到白名单 HTML 片段。
3. UI Asset 用 `actions` 声明选择、禁选、位置分配、确认等意图及静态参数；每个意图指向已发布的 Action。
4. 用户点击后宿主调用 `action_execute`，成功后按新回执调用 `ui_view` 刷新；业务失败显示服务端 `message`。
5. 会话恢复通过 `session_bootstrap(resume:true)` 与 `ui_view` 回执投影完成。

本文件不宣称 NOA 的完整 BP 面板已由 W 实现或验收；该项由 NOA 独立业务验收确认。

## 4. V4 目标复核

| 既定目标 | 当前状态 |
|---|---|
| 确定性业务内核减负 | 保持：仅一条通用 QuickJS Program 执行路径 |
| 快速续局 | 保持：`session_bootstrap(resume:true)` 单读续局 |
| Action SDK 管理与执行 | 保持：`action_manage` / `action_execute` / `ui_view`，工具数仍为 37 |
| 可复用动态 UI | 增强：原生宿主 + 权威绑定 + 合法操作过滤 + 错误展示 |
| 世界线隔离 | 保持：owner + campaign + worldline scope、CAS、幂等、RNG 权威 |
| MCP/代码/测试精简 | 保持：未新增业务工具，未扩大架构目标，未重复基础设施专项实验 |

未新增架构目标，未做无关重构，未重跑已通过的基础设施专项实验。

## 5. 验证与发布门禁

```text
node --test tests/noa-v4-mcp-apps.test.ts
tests 7
pass 7
fail 0

npm test
tests 337
pass 337
fail 0
skipped 0
duration_ms 715379
```

Sites v29 基线已验证 SDK v2 资源字节、工具契约与 owner 检查一致；W 合并后 MAPP-06 继续覆盖该不变量。MAPP-07 覆盖动态宿主合法操作过滤、参数传递与错误展示；SDK-03 覆盖失败不改状态/事务/RNG。

统一 Gate（基线 `682945045a4dcfedddcd8c73b90a910da0079319`）：

```text
ok true
checks.tests / skipped / worktreeClean / commitMatch / smoke / build / boundary / typecheck 全部 true
tests 337 pass / 0 fail / 0 skipped / 718489 ms
worktreeDirty false
```

干净检出 `npm ci` + 构建通过；本地与干净检出产物哈希一致：

```text
dist/server/index.js sha256: b956b6b06429517e216c0e351a27675ba31e881ff6ca5e7c41be39f7283930a2
dist/server/RELEASE_SYNC.wasm sha256: 105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232
Gate 基线 6829450 的 reports/source-manifest.json rootSha256: 024efc1b03972f6ab15905b342e6ce6361cc590c2e77dc0dbc951b8953da63cf
```

v25 回滚包与 v29 成功基线保留，生产继续 HOLD，未合并 main，未执行正式切流。

## 6. 发布结论

保留 v25 回滚包与 v29 成功基线。源码集成、W 侧 SDK/UI 完善、本地回归与门禁完成后，提交正式发布评审；生产继续 HOLD，未经批准不得切流。
