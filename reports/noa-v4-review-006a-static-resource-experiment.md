# REVIEW-006A 静态 MCP App 资源对照实验记录

实验提交：`d54626102cf4ca0945b7453a75676a930075e432`。
部署环境：INFRA-001 原隔离站，在线基线由 v21 升至 v23。
部署回执：`appgdep_6b1c1afbb7cc8191a33f3ab4aa85a4d0`。
`NOA_MCP_APP_DOMAIN` 已设为隔离站真实 origin；原插件与 D1 绑定保留。
生产继续 HOLD，未合并 main，未修改正式环境。

## 1. 本轮实际结果（由 Sites 提供）

| 对照组 | 授权连接器结果 | 对应 Worker 请求 |
|---|---|---|
| A · 纯静态 HTML | `-32002 Unknown resource` | 未观测到 |
| B · 同一 HTML + domain | `-32002 Unknown resource` | 未观测到 |
| C · 原 Bridge HTML + 新 URI | `-32002 Unknown resource` | 未观测到 |

发布后自动发现行为：

- 观测到 `tools/list`。
- 观测到对原 URI `ui://noa/host/v1.html` 的 `resources/read`。
- 未观测到 `resources/list`。
- 本地候选产物的 `resources/list` 包含 A/B/C，但 `ui_view` 仍只绑定原 URI。
- 未取得 A/B/C 的线上响应体或关联 ID。
- 未进入 Web 挂载，因此 HTML、domain、Bridge、缓存四项均未被有效隔离。

结论：**本轮静态对照仍 BLOCKED**。三组新 URI 在连接器侧即被判为未知，请求没有到达 Worker，不能据此判断资源内容或元数据是否有问题。

## 2. 失败点收敛

平台当前实际注册路径可归纳为：

```text
tools/list 中 ui_view._meta.ui.resourceUri / openai/outputTemplate
  -> 连接器资源注册
  -> resources.read(<原 URI>)
```

本轮只把 A/B/C 放进 `resources/list`，没有让任何工具的 UI 元数据指向它们；而平台没有调用 `resources/list`，因此新 URI 不进入授权连接器的资源路由。

这不是 HTML、domain、Bridge 或缓存的失败证据；待查问题是：仅在 `resources/list` 声明的 URI，如何进入授权连接器的资源注册与路由。

## 3. 官方契约对照

OpenAI 官方 `chatgpt-ui` 示例中，app domain 位于资源内容项：

```text
contents[0]._meta.ui.domain
```

同层允许字段包括：

```text
contents[0]._meta.ui.prefersBorder
contents[0]._meta.ui.csp.connectDomains
contents[0]._meta.ui.csp.resourceDomains
```

工具侧 UI 绑定字段包括：

```text
tools/list[]._meta.ui.resourceUri
tools/list[]._meta["ui/resourceUri"]
tools/list[]._meta["openai/outputTemplate"]
```

本实验 MIME 固定为 `text/html;profile=mcp-app`，JSON-RPC 结构不改动。B 只改变 `_meta.ui.domain`；A/B HTML 逐字节相同；C 只用于验证新 URI 是否绕过历史缓存。

## 4. 实验矩阵

| 组 | URI | HTML | 元数据变量 | 本轮状态 |
|---|---|---|---|---|
| 原资源 | `ui://noa/host/v1.html` | 原 Bridge HTML | 原元数据 | 被自动发现并读取；此前 connector `-32603` |
| A 静态 | `ui://noa/experiment/static/v1.html` | `Hello NOA`，无 JS/CDN/Bridge/外链/业务数据 | 无变化 | `-32002`；Worker 未收到请求 |
| B domain | `ui://noa/experiment/static-domain/v1.html` | 与 A 相同 | 仅新增 `_meta.ui.domain` | `-32002`；Worker 未收到请求 |
| C 对照 | `ui://noa/experiment/control/v1.html` | 与原资源相同 | 无变化 | `-32002`；Worker 未收到请求 |

B 的 domain 由 Worker 环境变量 `NOA_MCP_APP_DOMAIN` 提供。Sites 必须填写插件注册中的真实 app domain；未配置、非 HTTPS origin、带 path/query/hash、localhost 或 `*.web-sandbox.oaiusercontent.com` 时 B 不会注册。

## 5. 下一轮最小整改

不新增业务工具、不扩充通用 Host、不改权威内核：

1. 新增环境变量 `NOA_MCP_APP_RESOURCE_URI`，只允许取值：
   - `ui://noa/host/v1.html`
   - `ui://noa/experiment/static/v1.html`
   - `ui://noa/experiment/static-domain/v1.html`
   - `ui://noa/experiment/control/v1.html`
2. W 侧实现先把该值写入三个字段；Sites 修复提交 `009ba2e` 后仅写入官方 `_meta.ui.resourceUri`，旧别名 `ui/resourceUri` 与 `openai/outputTemplate` 已移除。
3. 未设置、未知 URI 或 B 未配置真实 app domain 时，回落原 URI，fail closed。
4. Sites 每轮只改这一个环境变量并重新发布，使平台通过已验证的工具元数据路径发现 A/B/C。
5. 先确认 Worker 侧收到对应 `resources/read`，再判断 HTML、domain、Bridge 或缓存。

## 6. Worker 哈希差异说明

- W 用 `apps/sites/scripts/build.mjs` 的绝对路径入口构建，得到 `99d58fcc44c7bea01bca6257768eb17573408298a4ef9792093066e1050b2369`。
- Sites 实际上传 Worker 哈希以 `ce74e62e…46fc` 开头。
- 复现结果：`ce74e62e50040fe5fe5aa9e880215197ac1949277ab43a9a6bc377fb13c346fc`，由 `absWorkingDir=<checkout>/apps/sites` + checkout 相对 `entryPoints/outfile` 构建得到。两者源码相同，差异来自 esbuild 写入产物的相对/绝对路径注释。
- 已将构建脚本改为 checkout 相对路径；上一源码基线本地与干净检出均产出 `ce74e62e…46fc`，与 Sites 实际上传一致。
- 新增 `NOA_MCP_APP_RESOURCE_URI` 整改后源码变化，该基线产出 `256389086337fbecdde6293c69b22256fd18722affd43ff6393e48f557080271`；并入 Sites 提交 `009ba2e` 后，当前候选本地与干净检出均产出 `dc95475dac0229b954746dd3cf84e72b7771ce97a8ed78263216e81949395198`。WASM 哈希保持 `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`。
- 外部工单：未提交。

## 7. 后续证据记录字段

下一轮每组必须记录真实授权读取。未知字段写 `NOT_CAPTURED`，不得填写推测值。

### 7.1 请求侧

```yaml
experiment: A_static | B_domain | C_control | original
environment: INFRA-001 v23
deploymentCommit: NOT_CAPTURED
workerUrl: NOT_CAPTURED
connectorName: NOT_CAPTURED
authenticatedPrincipal: NOT_CAPTURED
requestId: NOT_CAPTURED
correlationId: NOT_CAPTURED
timestampUtc: NOT_CAPTURED
method: resources/read
params:
  uri: NOT_CAPTURED
headersRedacted:
  authorization: REDACTED
  openai-auth: REDACTED
```

### 7.2 Worker 侧响应

```yaml
httpStatus: NOT_CAPTURED
jsonRpcId: NOT_CAPTURED
resultUri: NOT_CAPTURED
resultMimeType: NOT_CAPTURED
resultTextBytes: NOT_CAPTURED
resultMetaUi: NOT_CAPTURED
workerLogCorrelationId: NOT_CAPTURED
```

### 7.3 Connector 侧结果

```yaml
connectorResult: SUCCESS | -32603 Failed to read resource | -32002 Unknown resource | OTHER
connectorErrorCode: NOT_CAPTURED
connectorErrorMessage: NOT_CAPTURED
connectorCorrelationId: NOT_CAPTURED
webMountResult: NOT_ATTEMPTED | SUCCESS | FAILED
webMountError: NOT_CAPTURED
iosResult: NOT_ATTEMPTED | SUCCESS | FAILED
```

## 8. 判定树

1. 工具元数据绑定后仍 `-32002` 且 Worker 无请求：平台资源注册只接受原 URI 或需要额外注册动作，准备平台缺陷报告。
2. A 到达 Worker但仍失败：静态 HTML 也不是充分条件，停止 Bridge，准备平台缺陷报告。
3. A 成功、B 失败：差异收敛到 `_meta.ui.domain` 或 app domain 注册匹配。
4. A/B 成功、C 失败：差异收敛到 HTML 内容；按官方 SDK → 自包含 JS bundle → Bridge 初始化 → 只读刷新按钮逐步恢复。
5. A/B/C 均成功、原资源失败：差异收敛到历史 URI 缓存或旧资源内容。

## 9. 当前结论

本轮没有取得 A/B/C 的线上响应体或关联 ID，也没有进入 Web 挂载，因此不宣称任何内容或元数据 PASS/FAIL。下一轮先通过 `ui_view` 元数据让新 URI 进入平台已验证的资源注册路径。

Sites 已在独立分支 `fix/noa-v4-mcp-app-resource-routing` 提交 `009ba2e`，把 `ui_view` 收敛为仅使用官方 `_meta.ui.resourceUri`，并修复宿主只传工具结果时刷新 scope 的恢复；该提交已快进并入候选分支。下一次 INFRA-001 复验须以合并后的候选为基线，每轮只切换 `NOA_MCP_APP_RESOURCE_URI`，不再同时携带旧别名。
