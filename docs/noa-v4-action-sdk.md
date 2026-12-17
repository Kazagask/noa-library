# NOA V4 Action / UI SDK 使用契约

面向实际编写游戏机制的 NOA。目标：把确定性计算交给宿主内核，你只写**一个纯函数**和**一个 HTML 片段**，不需要重新部署 Worker。

本 SDK 是现有抽象无法覆盖业务时的逃生舱。简单数值判定、普通状态推进仍然使用 `state_commit` / `runtime_execute` / `event_commit`，不要为了“看起来统一”把所有逻辑改写成 Program。

## 1. 你可用的 MCP 入口

| 工具 | 作用 |
|---|---|
| `action_manage` | 统一发布/激活/停用/读取 Program、Config、UI Asset；`readProgram`/`readConfig` 返回版本与当前激活指针；owner-only |
| `action_execute` | 在一次 V3 原子事务中执行一个 Action；owner-only |
| `ui_view` | 按回执读取 UI 资产、绑定投影和声明式操作意图；只读、owner-only |
| `session_bootstrap` | `resume:true` 一次读到续局所需全部权威引用 |
| `event_receipt` | `lookup` 精确查询；`cursor`/`limit` 稳定分页读回执 |

完整工具清单与迁移关系见 `docs/noa-v4-mcp-tools.md`。`ui_manage` 已合并进 `action_manage`，不要再调用。

## 2. 最小数值 Program（示例一）

Program 是不可变、版本化的 JavaScript 源码。发布时宿主计算 `digest = sha256(source)`，同版本内容不可变。

```js
globalThis.noaAction = {
  run(ctx) {
    const roll = ctx.rng.draw();                 // 只能从宿主取随机数
    const total = ctx.params.a + ctx.params.b + roll;
    ctx.emit({ op: 'set', path: 'extension.sdk.score.total', value: total });
    return {
      outcome: total >= 100 ? 'GREAT' : 'OK',
      projection: { total, roll }
    };
  }
};
```

```json
{
  "schema": "noa-v4-action-program/v1",
  "programId": "sdk.numeric", "version": 1, "language": "javascript",
  "source": "<上面的源码字符串>", "digest": "<sha256(source)>"
}
```

调用顺序（全部是 MCP 工具调用，无需部署）：

1. `action_manage` / `publishProgram` → 发布不可变源码。
2. `action_manage` / `activateProgram`（可选，Config 使用锁定版本，指针只用于发现）。
3. `action_manage` / `publishConfig` → 声明参数、stateScope、limits、可选的 UI 引用、Program 版本+摘要。
4. `action_manage` / `activateConfig` → 切换当前生效版本。
5. `action_execute` → `{campaignId, worldlineId, actionId, expectedRevision, idempotencyKey, params}`。
6. 仅带 UI 的配置使用 `ui_view` 读取绑定的 UI 快照。

### 无界面 Action（Headless）

纯业务配置直接省略整个 `ui` 字段，无需发布或激活 HTML Asset。传入 `null`、空对象或无效资产引用仍会被拒绝。执行后 GPT 可以用 `projection.data`、`outcome` 和 `revision` 渲染交互内容，以 `receipt.id` 独立核对事务。返回值不含 `uiView`，不会替换任何已挂载面板的最近回执。切换展示模式请发布新的 Config 版本。

Config 示例：

```json
{
  "schema": "noa-v4-action-config/v1",
  "actionId": "sdk.numeric", "version": 1, "campaignId": "GODS",
  "rule": {
    "kind": "noa-v4-action-program/v1",
    "program": { "programId": "sdk.numeric", "version": 1, "digest": "<sha256(source)>" },
    "params": { "a": "integer", "b": "integer" },
    "stateScope": { "reads": [], "writes": ["extension.sdk.score.total"] },
    "limits": { "rngBudget": 1, "maxEffects": 4 }
  },
  "ui": {
    "surface": "sdk.panel", "assetId": "sdk.panel",
    "assetVersion": 1, "assetDigest": "<sha256(asset)>"
  }
}
```

## 3. 文本/状态处理 Program（示例二）

不消耗 RNG，读取已有状态并写入两个新路径，说明 Program 也可以是纯状态变换。

```js
globalThis.noaAction = {
  run(ctx) {
    const label = `${ctx.params.who}:${ctx.state['extension.sdk.score.total'] ?? 0}`;
    ctx.emit({ op: 'set', path: 'extension.sdk.label.text', value: label });
    ctx.emit({ op: 'set', path: 'extension.sdk.label.updatedBy', value: ctx.params.who });
    return { outcome: 'LABELED', projection: { label } };
  }
};
```

对应 `stateScope.reads: ["extension.sdk.score.total"]`，`writes` 两个新路径，`rngBudget: 0`。

## 4. Program 运行环境

| 能力 | 契约 |
|---|---|
| `ctx.params` | 按 Config 声明校验类型；缺字段/类型错误直接拒绝 |
| `ctx.state` | 只包含 `stateScope.reads` 的世界线状态副本，不是全量状态 |
| `ctx.rng.draw()` | 宿主权威 RNG，1–100；总次数受 `rngBudget` 限制 |
| `ctx.now` | 宿主冻结的 ISO 时间字符串，不是函数 |
| `ctx.emit({op,path,value})` | `op` 为 `set`/`delete`，路径必须在 `stateScope.writes` 内 |

禁止：`Date`、`Math.random`、`fetch`、`eval`、`Function`、`WebAssembly`、`console`；不得访问 D1/KV/R2、网络、环境变量或宿主全局对象。每次执行创建独立 QuickJS runtime/context，无共享可变状态；确定性由宿主注入能力保证。

限制：`params` ≤32 字段；`reads`/`writes` 各 ≤32 安全点分路径；禁止前缀 `rng`、`revision`、`memoryRevision`、`updatedAt`、`docId`、`worldlineId`、`campaignId`、`worldId`、`ownerId`、`_`；`rngBudget` 0–16、`maxEffects` 0–64、`maxCycles` 1,000–1,000,000、`maxOutputBytes` 1,024–65,536；源码 ≤64 KiB。输出只接受 `outcome`、`receipt`、`projection`、`event`、`result`，不能覆盖宿主字段。

## 5. 动态 HTML UI

UI 资产是无脚本 HTML 片段 + 绑定 + 声明式操作意图：

```json
{
  "schema": "noa-v4-ui-asset/v1",
  "assetId": "sdk.panel", "version": 1, "surface": "sdk.panel",
  "format": "html-fragment",
  "html": "<section data-noa-surface=\"sdk.panel\"><span data-noa-bind=\"projection.total\">0</span><button data-noa-action=\"settle\">结算</button></section>",
  "bindings": [{ "id": "total", "path": "projection.total", "label": "总分" }],
  "actions": [{ "id": "settle", "actionId": "sdk.numeric", "label": "再算一次", "params": { "a": 1, "b": 2 } }]
}
```

- 发布：`action_manage / publishAsset`。更新 = 发布新版本 + `activateAsset`，旧版本不可变。
- 停用：`action_manage / deactivateAsset`（只删除 surface 指针，资产版本仍可按回执读取）。
- 读取当前有效 UI：`action_manage / readAsset` + `{surface, active:true}`。
- 读取某次执行的 UI：`ui_view` + `{campaignId, worldlineId, surface, receiptId?}`。返回 `asset.html`、`bindings`、`viewData` 与 `asset.actions`。
- 动态绑定：`bindings[].path` 从 `ui_view` 的 `viewData`（含 `receipt` / `action` / `match` / `program` / `data`）取值；宿主只替换 `data-noa-bind` 节点的文本，不执行资产内脚本。`actions[].params` 由宿主传给 `action_execute.params`。
- 合法操作：Program 可在 `projection` 中输出 `availableActions: ['<asset.actions[].id>', ...]`；`ui_view` 经 `viewData.data.availableActions` 回传，宿主只按该列表过滤按钮。未输出时保持兼容并显示全部声明操作；空数组表示当前无可执行操作。业务合法性由 Program 裁决，宿主不判断规则。
- 错误展示：`action_execute` 失败返回 `{ok:false, code, message}`；原生宿主展示 `message`，失败后不伪造成功刷新。SDK-03 已验证失败不写状态、事务或 RNG。
- 历史回执始终绑定发布时的 `assetId + version + digest`；后续更新不会静默替换旧回执的 UI。

**交互路径的真实边界**：UI Asset 中的 HTML 是惰性的，`<script>`、inline 事件和 `javascript:` 会被拒绝。`actions` 只是声明式意图。已验收的原生 MCP App 资源 `ui://noa/host/v2.html` 通过官方 Bridge 在用户点击后调用 `action_execute`（带 `expectedRevision` 和幂等键），成功后才按回执调用 `ui_view` 刷新；宿主只做白名单 HTML 渲染、绑定替换、意图过滤和错误展示。不要假设任意 HTML/JS 可以直接调用 MCP。

UI 不拥有权威状态、不写 D1、不消耗 RNG、不绕过权限与事务；`ui_view` 失败不会影响已提交事务。

## 6. 更新、回退与失败处理

- 查看现状：`action_manage / readConfig {actionId}` 或 `readProgram {programId}` 返回不可变记录与 `active` 指针（版本+摘要）；不传 `version` 时读取当前激活版本，传 `version` 可读取任意历史版本。`listConfigs/listPrograms/listAssets` 列出本 Campaign 的版本。
- 更新算法：发布新 Program 版本 → 发布引用新版本的新 Config → `activateConfig`。旧回执仍绑定旧 `programDigest/configDigest/uiAssetDigest`。
- 回退：`activateConfig` 回旧 Config 版本即可；前提是该 Config 引用的 Program/UI 版本仍存在（它们是不可变的，不会被删除）。回退只移动指针，不删除任何版本。
- 失败：参数校验、引用摘要不一致、revision 冲突、越权、Effects 越界、VM 超时/异常都不落库；同 `idempotencyKey` 重放返回原回执。
- 查询历史：`event_receipt` 精确 `lookup`（事件 ID / 幂等键 / 回执 ID）或 `{cursor, limit}` 分页；`ui_view` 按回执读取快照。

## 7. 字段归属与隔离

| 类别 | 归属 | 示例 | 规则 |
|---|---|---|---|
| Campaign 级 | `ownerId + campaignId` | UI Asset、Program、Config、激活指针、设定文档、模板 | 跨 Campaign 引用失败关闭；`surface` 在 Campaign 内命名 |
| Worldline 级 | `ownerId + campaignId + worldlineId` | 权威 state、RNG cursor、revision、memory、事件、回执、`v4.action.last` | CAS 与 RNG 只在此作用域；重开世界线不读取源世界线 |
| 全局知识/资源 | owner 或 Persona 全局域 | Persona 档案、跨世界线关系 | 不复制到每条世界线，按引用读取 |
| 临时会话级 | 调用进程，不入库 | 本次请求参数、当前视角、游标 | 不持久化，不作为权威来源 |
| 可重算派生 | 投影层 | `ui_view` bindings、分层记忆、extension 投影 | 由权威状态+回执快照重算；不参与 CAS |

一个业务事实只能有一个权威来源；禁止在 `noa_v3_index` 或回执中保存平行状态副本。

## 8. 快速续局

一次调用：

```json
{ "name": "session_bootstrap", "arguments": { "campaignId": "GODS", "worldlineId": "wl-main", "resume": true } }
```

返回 `resume`：scope（campaign/worldline/revision/memoryRevision/rngCursor）、scene/phase、waitingOn、openItems、available.actions/uis/readRefs、lastCommitted、recent、effectiveRules。所有字段来自权威状态与现有索引，不依赖聊天历史；详情按 `readRefs` 再读。重启或切换世界线后不会继承旧线的流程状态。

## 9. 当前能力与限制

- 生产构建复用静态 WASM import：`worker-sites-entry.js` 导入锁定 `RELEASE_SYNC.wasm`，宿主提供预编译 `WebAssembly.Module`，运行时不编译 WASM。
- 不提供 DSL、工作流引擎、插件生命周期、IoC、通用 UI 框架或低代码平台。
- 内置 GODS 结算路径已退役，内核只剩一条通用 Program 执行路径；GODS 规则属于 NOA 的业务资产，以 Program/Config/UI 形式承载，不再随 Worker 部署。历史版本记录仍可按回执读取，但不能作为旧执行路径被调用。
- HTML 渲染与交互由宿主/NOA 验收。宿主只做原生 HTML 片段渲染、绑定值替换、基于 `availableActions` 的按钮过滤与错误文本展示；不提供前端框架、组件系统或 JS 运行时。`actions` 是声明式业务意图，必须受信任调用方显式发起 `action_execute` 才会产生权威事务。
- 生产门禁继续 HOLD；真实业务验收由 NOA 在托管环境完成。
