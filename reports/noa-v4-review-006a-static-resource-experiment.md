# REVIEW-006A 静态 MCP App 资源对照实验记录

基线：`feature/noa-v4-isolation@04946fe`。
本文件只记录实验矩阵与证据字段；真实线上结果必须由 Sites 在 INFRA-001 授权 connector 中填写。生产继续 HOLD，未合并 main，未修改正式环境。

## 1. 已知线上现象（由 Sites 提供）

Worker 侧：`resources/read` 返回合法 JSON-RPC `result`。
Connector 侧：同一次授权资源读取返回 `-32603 Failed to read resource`。
当前不能确定失败发生在平台转发、资源解析还是 ChatGPT 特定元数据校验。

## 2. 官方契约对照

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

本实验 MIME 固定为 `text/html;profile=mcp-app`，JSON-RPC 结构不改动。B 只改变 `_meta.ui.domain`；A/B HTML 逐字节相同；C 只用于验证新 URI 是否绕过历史缓存。

## 3. 实验矩阵

| 组 | URI | HTML | 元数据变量 | 预期判断 |
|---|---|---|---|---|
| 原资源 | `ui://noa/host/v1.html` | 原 Bridge HTML | 原元数据 | 已观察到 connector `-32603` |
| A 静态 | `ui://noa/experiment/static/v1.html` | `Hello NOA`，无 JS/CDN/Bridge/外链/业务数据 | 无变化 | 判断纯静态资源能否交付 |
| B domain | `ui://noa/experiment/static-domain/v1.html` | 与 A 相同 | 仅新增 `_meta.ui.domain` | 判断 domain 元数据是否为失败因子 |
| C 对照 | `ui://noa/experiment/control/v1.html` | 与原资源相同 | 无变化 | 判断内容因素或历史 URI 缓存 |

B 的 domain 由 Worker 环境变量 `NOA_MCP_APP_DOMAIN` 提供。Sites 必须填写插件注册中的真实 app domain；未配置、非 HTTPS origin、带 path/query/hash、localhost 或 `*.web-sandbox.oaiusercontent.com` 时 B 不会注册。

## 4. 证据记录字段

每组至少记录一次真实授权读取。不要填写推测值；未知字段写 `NOT_CAPTURED`。

### 4.1 请求侧

```yaml
experiment: A_static | B_domain | C_control | original
environment: INFRA-001 v19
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

### 4.2 Worker 侧响应

```yaml
httpStatus: NOT_CAPTURED
jsonRpcId: NOT_CAPTURED
resultUri: NOT_CAPTURED
resultMimeType: NOT_CAPTURED
resultTextBytes: NOT_CAPTURED
resultMetaUi: NOT_CAPTURED
workerLogCorrelationId: NOT_CAPTURED
```

### 4.3 Connector 侧结果

```yaml
connectorResult: SUCCESS | -32603 Failed to read resource | OTHER
connectorErrorCode: NOT_CAPTURED
connectorErrorMessage: NOT_CAPTURED
connectorCorrelationId: NOT_CAPTURED
webMountResult: NOT_ATTEMPTED | SUCCESS | FAILED
webMountError: NOT_CAPTURED
iosResult: NOT_ATTEMPTED | SUCCESS | FAILED
```

## 5. 判定树

1. A 失败：纯静态资源也失败，不继续实现 Bridge；保留请求、响应、关联 ID 与官方契约对照，准备 OpenAI 平台缺陷报告。
2. A 成功、B 失败：差异收敛到 `_meta.ui.domain` 或 app domain 注册匹配。
3. A/B 成功、C 失败：差异收敛到 HTML 内容；按官方 SDK → 自包含 JS bundle → Bridge 初始化 → 只读刷新按钮逐步恢复。
4. A/B/C 均成功、原资源失败：差异收敛到历史 URI 缓存或旧资源内容。
5. C 也失败：优先检查 connector 是否实际转发 `resources/read` 到当前 Worker 版本。

## 6. 当前结论

本轮只完成服务端对照资源与本地契约回归，没有真实 connector 结果，因此不宣称任何线上 PASS/FAIL。任何后续 Bridge 或通用 Host 工作必须等待 A/B/C 的实际读取结论。
