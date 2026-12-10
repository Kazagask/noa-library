# NOA V4 Action SDK（最小可用契约）

本 SDK 不新增 MCP 工具。`action_manage` 负责发布/激活程序与配置，`action_execute` 负责执行，`ui_view` 负责读取历史投影。宿主统一负责权限、世界线隔离、权威 RNG、原子事务、幂等和回执。

## 程序契约

Action Program 是不可变、版本化的 JavaScript 源码，发布时绑定摘要：

```json
{
  "schema": "noa-v4-action-program/v1",
  "programId": "sdk.numeric",
  "version": 1,
  "language": "javascript",
  "source": "...",
  "digest": "<sha256(source)>"
}
```

源码必须定义 `globalThis.noaAction.run(ctx)`，并返回纯 JSON 对象：

```js
globalThis.noaAction = {
  run(ctx) {
    const roll = ctx.rng.draw();
    const total = ctx.params.a + ctx.params.b + roll;
    ctx.emit({ op: 'set', path: 'extension.sdk.score.total', value: total });
    return { outcome: 'SDK_OK', projection: { total, roll } };
  }
};
```

可用 Host 能力只有：

* `ctx.params`：配置声明的参数，缺字段或类型不符时拒绝执行。
* `ctx.state`：仅包含配置 `stateScope.reads` 声明的当前世界线状态副本。
* `ctx.rng.draw()`：从世界线权威 RNG 取 1–100 自然数；次数受 `rngBudget` 限制。
* `ctx.now`：Host 冻结的执行时间字符串（非函数，避免程序读取运行时钟）。
* `ctx.emit({ op, path, value })`：`op` 为 `set` 或 `delete`，路径必须在 `stateScope.writes` 内。

程序内 `Date`、`Math.random`、`fetch`、`eval`、`Function`、`WebAssembly` 和 `console` 已被移除或禁用。程序不得访问 D1/KV/R2、网络、环境变量或宿主的全局对象。沙箱提供隔离与资源边界，确定性由 Host 注入能力保证，而不是由沙箱本身保证。

## 配置契约

```json
{
  "schema": "noa-v4-action-config/v1",
  "actionId": "sdk.numeric",
  "version": 1,
  "campaignId": "GODS",
  "rule": {
    "kind": "noa-v4-action-program/v1",
    "program": { "programId": "sdk.numeric", "version": 1, "digest": "<sha256(source)>" },
    "params": { "a": "integer", "b": "integer" },
    "stateScope": {
      "reads": [],
      "writes": ["extension.sdk.score.total"]
    },
    "limits": { "rngBudget": 1, "maxEffects": 4 }
  },
  "ui": {
    "surface": "sdk.panel",
    "assetId": "sdk.panel",
    "assetVersion": 1,
    "assetDigest": "<sha256(asset)>"
  }
}
```

限制：

* `params` 类型为 `string`、`number`、`integer`、`boolean`，最多 32 个字段。
* `stateScope.reads` / `writes` 各最多 32 个安全点分路径。
* 禁止读写 `rng`、`revision`、`memoryRevision`、`updatedAt`、`docId`、`worldlineId`、`campaignId`、`worldId`、`ownerId` 及 `_` 前缀字段。
* `rngBudget` 0–16，`maxEffects` 0–64，`maxCycles` 1,000–1,000,000，`maxOutputBytes` 1,024–65,536。
* 程序输出仅接受 `outcome`、`receipt`、`projection`、`event`、`result`；宿主字段不可被覆盖。

## 最小操作序列

1. `action_manage` / `publishAsset`：发布动态 HTML UI 资产。
2. `action_manage` / `publishProgram`：发布不可变 Program 版本。
3. `action_manage` / `activateProgram`：设置 Program 当前指针（可选，Config 始终使用锁定版本）。
4. `action_manage` / `publishConfig`：发布引用精确 Program 版本的 Action 配置。
5. `action_manage` / `activateConfig`：激活该配置。
6. `action_execute`：传入 `campaignId`、`worldlineId`、`actionId`、`expectedRevision`、`idempotencyKey`、`params`。
7. `ui_view`：按 `receiptId` 或最新绑定读取历史 UI 投影；历史投影永不混入当前状态。

更新算法时发布新 Program 版本与新 Config 版本，再激活新 Config。旧回执仍绑定旧 `programDigest` / `configDigest` / `uiAssetDigest`。

## 执行边界

每次执行创建独立 QuickJS runtime 与 context，不共享可变业务状态。宿主线程只接收一次性有界状态输入，并校验 Effects 后写入当前 `ownerId + campaignId + worldlineId`。

提交内容仍在同一 V3 原子批次内：authority fence、scope CAS、RNG cursor、状态差异、event、receipt、tx、UI 绑定。失败、超时、越权、非法输出均不落库；同键重放返回原回执。

生产构建复用 REVIEW-004B 已在线验证的静态 WASM import：`apps/sites/src/worker-sites-entry.js` 直接导入锁定的 `RELEASE_SYNC.wasm`，由 Sites 构建器生成 `WebAssembly.Module` 并写入 `globalThis.__NOA_QUICKJS_WASM_MODULE__`；QuickJS 只实例化该模块，运行时不编译 WASM。`apps/sites/scripts/prepare-quickjs-wasm.mjs` 校验该资产与 `quickjs-emscripten@0.32.0` 发布包逐字节一致，构建产物为 `dist/server/index.js` 与同目录 `RELEASE_SYNC.wasm`。本地 Node 测试仍可使用包内加载器。

## 当前限制

* 程序是同步纯函数式计算，不支持 import、异步、模块系统或 RPC。
* 不提供通用 DSL、工作流引擎、插件生命周期或 IoC。
* 不自动迁移 GODS 内置结算内核；它仅作为参考实现保留。
* 真实 HTML 宿主的渲染与脚本安全仍由 NOA/Sites 独立验收。
* 本轮生产门禁继续 HOLD，独立业务验收由 NOA 承担。
