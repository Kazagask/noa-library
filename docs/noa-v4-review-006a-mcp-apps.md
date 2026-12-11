# NOA-V4-REVIEW-006A｜官方 MCP Apps UI 接入（最小可行性）

基线：`feature/noa-v4-isolation@7823612`。生产继续 HOLD，不合并 main，不部署生产，不迁移正式数据。

## 1. 官方契约依据

本轮直接查阅了用户给出的官方文档地址；本环境对这些页面返回 `403 Forbidden`，因此使用官方页面的搜索摘要与官方 npm 包源码交叉核对：

- <https://developers.openai.com/plugins/build/chatgpt-ui>
- <https://developers.openai.com/plugins/reference>
- <https://developers.openai.com/plugins/build/app-quickstart>
- 官方 SDK：`@modelcontextprotocol/ext-apps@2.0.4`，<https://www.npmjs.com/package/@modelcontextprotocol/ext-apps>

已核对的关键契约：

| 契约 | 官方值 / 行为 |
|---|---|
| 工具关联 UI | `tools/list` 工具项 `_meta.ui.resourceUri` 指向已注册的 `ui://` 资源 |
| 兼容别名 | ChatGPT 接受 `_meta["openai/outputTemplate"]` 作为 `resourceUri` 别名 |
| UI 资源 MIME | `text/html;profile=mcp-app`，官方常量 `RESOURCE_MIME_TYPE` |
| 资源发现 | `resources/list` 返回资源；`resources/read` 返回 HTML 内容 |
| 可见性 | `_meta.ui.visibility` 支持 `"model"` 与 `"app"`；只由 UI 调用的辅助工具标记 `["app"]`，通用工具标记 `["model","app"]` |
| ChatGPT widget 调用兼容声明 | 组件直接调用的工具需 `_meta["openai/widgetAccessible"] = true` |
| Bridge | UI 在宿主 iframe 内通过 `ui/*` JSON-RPC / postMessage 与宿主通信；`App.callServerTool()` 完成工具往返 |
| 官方 SDK | `@modelcontextprotocol/ext-apps` 提供 `App`、`PostMessageTransport`、`registerAppResource`、`RESOURCE_MIME_TYPE` |
| CSP | UI meta 放在 `resources/read` 的 content item `_meta.ui.csp`，不是注册参数 |

`This plugin tool is not enabled.` 与上述契约一致：UI Bridge 直接调用的辅助工具需要显式 widget 可访问声明；仅有 GM 对话侧工具列表并不足够。

## 2. 本轮实现范围

只做 Task 1 的最小可行性服务端与资源准备，不扩大到 Task 2 通用 Host 或 Task 3 BP 业务验收。

变更内容：

1. `apps/sites/src/mcp-apps.js`
   - 使用官方 `RESOURCE_MIME_TYPE` 常量。
   - 注册通用版本化资源 `ui://noa/host/v1.html`。
   - 提供 `resources/list` 与 `resources/read` 响应。
   - 资源 HTML 使用官方 `@modelcontextprotocol/ext-apps@2.0.4` 的 `App` 类，注册 `ontoolinput` / `ontoolresult` 后再 `connect()`。
   - 最小按钮通过 `app.callServerTool({ name: 'ui_view', arguments })` 发起真实只读 MCP 调用。
2. `apps/sites/src/worker.js`
   - `initialize` / `server/discover` 增加 `resources` capability。
   - 增加 `resources/list` / `resources/read` 路由；未知 `ui://` URI 返回 `-32602`。
   - `tools/call` 结果增加 `structuredContent`，原文本 `content` 保持不变。
3. `apps/sites/src/tools.js`
   - `ui_view` 增加 `_meta.ui.resourceUri`、兼容别名、`openai/widgetAccessible`、`ui.visibility=["model","app"]`。
   - `action_execute` 只增加 widget 可访问声明与 visibility，不绑定 UI 资源，避免执行后重挂载。
4. `apps/sites/package.json` / `package-lock.json`
   - 固定依赖 `@modelcontextprotocol/ext-apps@2.0.4`。
5. `tests/noa-v4-mcp-apps.test.ts`
   - L3 契约测试：资源列表、资源内容、结构化工具结果、工具元数据、工具数量不变。

未新增业务 MCP 工具，`tools/list` 仍为 37；未开放管理权限；未绕过 owner 身份、CAS、幂等、RNG 或状态隔离；未把任何英雄池 / BP 规则写入 Worker。

## 3. 本地验证结果

```text
node --test tests/noa-v4-mcp-apps.test.ts
tests 2
pass 2
fail 0
```

验证点：

- `initialize` 返回 `tools` 与 `resources` capability。
- `resources/list` 返回 `ui://noa/host/v1.html`，MIME 为 `text/html;profile=mcp-app`。
- `resources/read` 返回包含官方 SDK import 的 HTML，并声明 `connectDomains: []`、`resourceDomains: ["https://esm.sh"]`。
- 未知资源 URI 返回 `-32602`。
- `ui_view` 与 `action_execute` 的 widget 兼容声明正确，工具数仍为 37。
- `tools/call` 同时返回文本 `content` 与 `structuredContent`，不影响既有 GM 调用读取 `content[0].text`。

全量回归与 Gate：

```text
npm test
tests 332
pass 332
fail 0
skipped 0

test-gate
ok true
checks.tests / skipped / worktreeClean / commitMatch / smoke / build / boundary / typecheck 全部 true
commit 2aef29b6e8461b2733b4cb3adcf9221f58b5e8c6
tests 332 pass / 0 fail / 0 skipped / 745995 ms
```

干净检出 `npm ci` 与构建通过；最终隔离部署候选产物：

```text
dist/server/index.js sha256: d84f26d0f2c7efc57d29e55c02cc0ef334fa442f2a7e9dac3cdda0ccbe89998e
dist/server/RELEASE_SYNC.wasm sha256: 105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232
reports/source-manifest.json rootSha256: 5665f1c784c9a004f4c38b4194c30c724b66163a0aeb80820f81e87cc7222394
```

说明：构建产物注释包含 checkout 绝对路径，因此不同检出目录的 bundle hash 不逐字节相同；以上 hash 来自干净检出，作为 Sites 部署候选。

## 4. 真实客户端可行性：尚未通过，且不能冒充通过

以下检查无法在当前环境完成，因此本轮不宣称 Task 1 已通过：

| 验证项 | 当前状态 | 实际原因 |
|---|---|---|
| INFRA-001 v19 Sites 托管环境 | 未验证 | 本会话没有部署权限或隔离环境 API/SSH 入口，无法把新 Worker 产物部署到 v19 |
| 插件注册链路支持 `resources/list` / `resources/read` | 未验证 | 插件注册与 connector 配置不在仓库内，无法从代码库证明 ChatGPT 注册链路会转发资源方法 |
| `text/html;profile=mcp-app` 被 ChatGPT 接受 | 未验证 | 需真实 ChatGPT 客户端加载资源 |
| `_meta.ui.*` 与 `openai/widgetAccessible` 生效 | 未验证 | 需真实 ChatGPT Web 渲染 |
| MCP Apps Bridge `tools/call` | 未验证 | 需真实 iframe/postMessage 宿主 |
| 真实用户点击按钮 | 未验证 | 浏览器远程调试未连接，无法操作用户已登录的 ChatGPT；不能用 GM 调用冒充 |
| ChatGPT Web / iOS 渲染 | 未验证 | 需用户在真实客户端点击并观察服务端回执 |

因此本轮结论是：**服务端实现与本地契约已就绪，官方宿主可行性未被证明，Task 2/3 暂不实施。** 这符合“若 Sites 或插件注册链路不支持则停止扩大实现”的约束。

## 5. 需要 Sites / NOA 执行的最小复验

1. 由 Sites 将当前 feature 分支部署到 INFRA-001 v19 隔离环境（不部署生产）。
2. 在 ChatGPT Web 重新连接/刷新插件，使新的 `tools/list` 与资源声明生效。
3. 调用一次 `ui_view`（只读）：

   ```json
   {
     "campaignId": "GODS-BP-SDK-1211",
     "worldlineId": "wl-main",
     "surface": "gods.bp"
   }
   ```

   如该 Campaign 尚无已提交回执，可先用已有回执或直接查看 `ui_view` 返回的失败原因；最小只读 UI 只需证明 Bridge 可连通。
4. 观察是否渲染 MCP App UI，并确认按钮点击后服务端出现一次 `tools/call ui_view` 记录。
5. 记录浏览器控制台与服务端日志中的错误，尤其是：
   - `resources/list` / `resources/read` 是否被插件链路透传；
   - `https://esm.sh` 是否被 CSP `resourceDomains` 放行；
   - 是否仍出现 `This plugin tool is not enabled.`；
   - 工具调用是否返回真实服务端回执 ID。
6. Web 通过后再在 iOS 客户端重复。

通过后再进入 Task 2/3；若任一步失败，保留实际错误文本并停止，不继续实现通用 Host 或 BP 验收。

## 6. 下一阶段入口（仅在 Task 1 通过后）

- Task 2：通用 Host 渲染 NOA 资产、声明式 Action Intent、`action_execute` 成功后刷新。
- Task 3：GODS-BP-SDK-1211 / gods.bp.choose / gods.bp 的 R3→R4、Step 0→1、RNG Cursor 0 验收。

在宿主未证明能读取 `ui://` 资源并允许 Bridge `tools/call` 前，不实施 Task 2/3。
