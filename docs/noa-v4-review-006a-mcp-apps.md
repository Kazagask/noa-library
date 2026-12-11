# NOA-V4-REVIEW-006A｜官方 MCP Apps UI 接入（最小可行性）

基线：`feature/noa-v4-isolation@04946fe`（最小 MCP Apps 契约证据提交）。生产继续 HOLD，不合并 main，不部署生产，不迁移正式数据。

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
| 兼容别名 | 曾尝试 `_meta["ui/resourceUri"]` / `_meta["openai/outputTemplate"]`；为排除旧模板路由变量，Sites 修复后仅保留官方 `_meta.ui.resourceUri` |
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
   - `ui_view` 增加 `_meta.ui.resourceUri`、`openai/widgetAccessible`、`ui.visibility=["model","app"]`；旧兼容别名已在 Sites 修复提交 `009ba2e` 中移除。
   - `action_execute` 只增加 widget 可访问声明与 visibility，不绑定 UI 资源，避免执行后重挂载。
4. `apps/sites/package.json` / `package-lock.json`
   - 固定依赖 `@modelcontextprotocol/ext-apps@2.0.4`。
5. `tests/noa-v4-mcp-apps.test.ts`
   - L3 契约测试：资源列表、资源内容、结构化工具结果、工具元数据、工具数量不变。

未新增业务 MCP 工具，`tools/list` 仍为 37；未开放管理权限；未绕过 owner 身份、CAS、幂等、RNG 或状态隔离；未把任何英雄池 / BP 规则写入 Worker。

## 3. 本地验证结果

```text
node --test tests/noa-v4-mcp-apps.test.ts
tests 3
pass 3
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

说明：早期构建产物注释包含 checkout 绝对路径，曾导致不同检出目录的 bundle hash 不逐字节相同；构建脚本已改为 checkout 相对路径，当前候选在本地与干净检出哈希一致。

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

## 7. 静态资源对照实验（REVIEW-006A 增补）

Sites 已观察到：Worker 返回合法 JSON-RPC `result`，但同一次授权资源读取在连接器侧报 `-32603 Failed to read resource`。该现象无法区分平台转发、资源解析或 ChatGPT 元数据校验问题，因此增加最小静态对照，不扩大通用 Host。

### 7.1 变量矩阵

| 编号 | 新资源 URI | HTML | `_meta.ui` | 用途 |
|---|---|---|---|---|
| 原资源 | `ui://noa/host/v1.html` | 原 Bridge HTML | 原元数据 | 保留基线，不改动 |
| A | `ui://noa/experiment/static/v1.html` | 仅 `Hello NOA`，无 JS/CDN/Bridge/外链/业务数据 | 与原资源完全相同 | 验证纯静态资源是否可读 |
| B | `ui://noa/experiment/static-domain/v1.html` | 与 A 逐字节相同 | 仅增加官方 `domain` 字段，其他字段与 A 相同 | 验证 app domain 元数据是否触发失败 |
| C | `ui://noa/experiment/control/v1.html` | 与原资源逐字节相同 | 与原资源完全相同 | 新 URI 缓存对照：区分内容因素与历史 URI 缓存 |

B 的 `domain` 来自 Worker 环境变量 `NOA_MCP_APP_DOMAIN`，必须由 Sites 配置为插件注册中的**真实 app domain**。未配置、非 HTTPS origin、带 path/query/hash、localhost 或 `*.web-sandbox.oaiusercontent.com` 时不注册 B，避免虚构域名或生成 sandbox origin。测试中的 `https://noa-app.example.test` 只是自动化 fixture，不进入部署实验。

### 7.2 官方契约对照

OpenAI 官方 `chatgpt-ui` 示例将 app domain 放在资源内容项的 `_meta.ui.domain`：

```json
{
  "_meta": {
    "ui": {
      "prefersBorder": true,
      "domain": "https://example.com",
      "csp": {
        "connectDomains": ["https://api.example.com"],
        "resourceDomains": ["https://static.example.com"]
      }
    }
  }
}
```

本实验 B 只增加 `_meta.ui.domain`；`mimeType` 仍为 `text/html;profile=mcp-app`，`resources/list` / `resources/read` 响应结构和资源名以外的字段保持不变。默认工具元数据仍指向原 URI；第 8 节新增 `NOA_MCP_APP_RESOURCE_URI` 仅用于按轮次切换 `ui_view` 绑定。

### 7.3 执行顺序与停止条件

1. Sites 在 INFRA-001 部署当前 feature 候选，配置 `NOA_MCP_APP_DOMAIN=<真实 app domain>`。
2. 通过真实授权 connector 依次 `resources/read` A、B、C；先只读资源，不挂载 Web。
3. 若 A 仍失败：说明静态 HTML 也不是充分条件，停止 Bridge 实现，保留证据准备平台缺陷报告。
4. 若 A 成功、B 失败：差异收敛到 `_meta.ui.domain` 或真实 app domain 注册匹配。
5. 若 A/B 都失败但 C 成功：差异收敛到 HTML 内容；按官方 SDK → 自包含 JS bundle → Bridge 初始化 → 只读按钮逐步恢复。
6. 若 C 也失败：差异收敛到 URI 缓存或连接器转发层；优先检查是否读取了历史资源。
7. 只有连接器成功交付资源后，才验证 Web 挂载；静态资源本身不要求 Bridge。

详细记录模板见 `reports/noa-v4-review-006a-static-resource-experiment.md`。

### 7.4 本地回归

```text
node --test tests/noa-v4-mcp-apps.test.ts
tests 4
pass 4
fail 0

npm test
tests 334
pass 334
fail 0
skipped 0
```

新增断言覆盖：A/B HTML 无脚本与外链、A/B 仅元数据不同、C 复用原 HTML、B 未配置真实 app domain 时不注册、生成的 sandbox origin 被拒绝、`ui_view` 通过 `NOA_MCP_APP_RESOURCE_URI` 指向实验 URI、未知 URI 与 B 缺失 domain 时回落原资源。工具数仍为 37，权威内核与业务工具未改动。

统一 Gate：

```text
ok true
checks.tests / skipped / worktreeClean / commitMatch / smoke / build / boundary / typecheck 全部 true
commit 52cd8e6473b16919895a1aa39055255aa8aca49f
tests 334 pass / 0 fail / 0 skipped / 686797 ms
worktreeDirty false
```

干净检出 `npm ci` 与构建通过；最终隔离部署候选产物：

```text
dist/server/index.js sha256: dc95475dac0229b954746dd3cf84e72b7771ce97a8ed78263216e81949395198
dist/server/RELEASE_SYNC.wasm sha256: 105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232
reports/source-manifest.json rootSha256: 693ae71d52688921ac3c52b5713e13552209004086b9e463ed0049885acd8c3b
```

## 8. 线上静态对照结果：仍 BLOCKED

Sites 已将 `d546261` 部署到 INFRA-001 原隔离站，在线基线 v21 → v23，部署回执 `appgdep_6b1c1afbb7cc8191a33f3ab4aa85a4d0`。`NOA_MCP_APP_DOMAIN` 已设为隔离站真实 origin，原插件与 D1 绑定保留。

| 对照组 | 授权连接器结果 | Worker 请求 |
|---|---|---|
| A 纯静态 HTML | `-32002 Unknown resource` | 未观测到 |
| B 同一 HTML + domain | `-32002 Unknown resource` | 未观测到 |
| C 原 HTML + 新 URI | `-32002 Unknown resource` | 未观测到 |

发布后自动发现观测到 `tools/list` 和对原 URI 的 `resources/read`，未观测到 `resources/list`。三组新 URI 只在 `resources/list` 声明，`ui_view` 仍只绑定原 URI，因此没有进入连接器资源注册与路由。本轮未取得 A/B/C 响应体或关联 ID，也未进入 Web 挂载；HTML、domain、Bridge、缓存四项均未被有效隔离。

下一轮最小整改已落地：W 侧新增 `NOA_MCP_APP_RESOURCE_URI`；Sites 修复提交 `009ba2e` 进一步把 `ui_view` 收敛为仅使用官方 `_meta.ui.resourceUri`，移除 `ui/resourceUri` 与 `openai/outputTemplate` 两个旧别名，以排除旧模板路由变量。未知值或 B 缺失真实 app domain 时仍回落原 URI。Sites 每轮只改该环境变量并重新发布，先确认 Worker 收到对应 `resources/read`，再判断资源内容。

哈希差异已复现：实际上传 `ce74e62e…46fc` 来自 checkout 相对路径构建；W 先前报告 `99d58fcc…` 来自绝对路径入口构建，源码相同但 esbuild 写入的路径注释不同。构建脚本已改为相对路径。W 资源路由整改基线产出 `2563890863…080271`；并入 Sites 提交 `009ba2e` 后，本地与干净检出均产出 `dc95475dac0229b954746dd3cf84e72b7771ce97a8ed78263216e81949395198`。WASM 哈希不变。外部工单未提交。

详细证据与下一轮记录字段见 `reports/noa-v4-review-006a-static-resource-experiment.md`。

## 9. Sites 修复提交 009ba2e 并入（canonical binding）

Sites 在独立分支 `fix/noa-v4-mcp-app-resource-routing` 提交 `009ba2ebd658b7b867d751930b42f741a40f16ec`，该提交直接基于 W 的证据提交 `1d54a8a`，已快进并入 `feature/noa-v4-isolation`。

- `ui_view` 只通过官方 `_meta.ui.resourceUri` 绑定资源；移除 `_meta["ui/resourceUri"]` 与 `_meta["openai/outputTemplate"]`，排除旧模板路由这一变量。
- 最小 UI 的只读刷新改为从 `viewData.receipt` 恢复 `campaignId` / `worldlineId`，从 `asset.surface` 恢复 `surface`；宿主只传工具结果时也能恢复剧本与世界线并发起只读刷新。
- 新增 MAPP-05 覆盖“宿主只传工具结果”的刷新 scope 恢复；MAPP-02 / MAPP-04 断言旧别名不再出现，并验证切换 URI 后 `resources/read` 返回对应 URI 与 MIME。
- 未新增业务工具，工具数仍为 37；未改权威内核、未部署生产、未合并 main。ChatGPT Web 的 `-32603` 是否消失仍待 INFRA-001 复验，本轮不宣称线上 PASS。

W 侧合并后本地验证：

```text
node --test tests/noa-v4-mcp-apps.test.ts
tests 5
pass 5
fail 0

npm test
tests 335
pass 335
fail 0
skipped 0
```

干净检出 `npm ci` + 构建通过；当前候选产物：

```text
dist/server/index.js sha256: dc95475dac0229b954746dd3cf84e72b7771ce97a8ed78263216e81949395198
dist/server/RELEASE_SYNC.wasm sha256: 105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232
Gate 基线 2a006db 的 reports/source-manifest.json rootSha256: 4f4db509cbd15c5e9b0a4a8c23682ae95e55b7149602c520491f66282cd4c367
```

统一 Gate：

```text
ok true
checks.tests / skipped / worktreeClean / commitMatch / smoke / build / boundary / typecheck 全部 true
commit 2a006db3383bcfd8bdb2e5e59541068666a444b1
tests 335 pass / 0 fail / 0 skipped / 728932 ms
worktreeDirty false
```
