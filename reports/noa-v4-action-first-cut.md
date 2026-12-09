# NOA V4 Action 首刀：接入、契约与 IRIS-V4 宿主验证

状态：**隔离实现完成，未部署、未迁移、未接管正式玩法**。
分支：`feature/noa-v4-isolation`（基于 `main@6b4549f`）。
本地专项测试：`tests/noa-v4-action-first-cut.test.ts`，5/5 PASS。
本地完整测试：`npm test`，297/297 PASS（`reports/noa-v4-action-first-cut-full-test.log` 与 `reports/noa-v4-action-first-cut-full-test-remainder.log` 合并计数）。

## 1. 怎么接现有代码

没有新建存储引擎、通用 SDK、规则解释器或前端框架。首刀只增加三个 MCP 入口，全部落在现有 V3 宿主与 D1/SQLite 适配器上。

| 位置 | 改动 |
|---|---|
| `packages/core/mcp-registry.ts` | 登记 `action.manage` / `action.execute` / `ui.view`，与 `tools/list` Schema 同源；三项均为 `admin` 作用域。 |
| `apps/sites/src/authority-matrix.js` | 三项在 V3 权威矩阵中登记；执行/管理为 `write`，UI 为 `read`，但均为 owner-only。 |
| `apps/sites/src/tools.js` | 在 `definitions` 中声明三个工具，Schema 由共享注册表覆盖，避免 `tools/list` 与 `tools/call` 漂移。 |
| `apps/sites/src/worker.js` | 在 V3 分支分发到 `actionManageV3` / `actionExecuteV3` / `uiViewV3`；非 owner 在进入 V3/旧路径前即被拒绝。 |
| `apps/sites/src/storage-v3.js` | 新增实现：版本化配置/资产发布与激活、原子 Action 执行器、只读 UI 投影。复用 `writableAuthority()`、`scopeCasStatement()`、`advanceHeadStatement()`、`writeStateDiffToComponents()`、`priorTx()` 等既有原语。 |

存储使用现有 `noa_v3_index`，不新增表或迁移：

- `v4.action.config` / `campaign:actionId:version` → 不可变规则配置 JSON。
- `v4.action.active` / `campaign:actionId` → 当前激活版本指针。
- `v4.ui.asset` / `campaign:assetId:version` → 不可变 HTML 片段资产。
- `v4.ui.active` / `campaign:surface` → 当前 UI 资产版本指针。
- `v4.action.last` / `campaign:worldline:surface` → 最近一次已提交 Action 的回执引用。

**P0 保留**：没有 `runtime_execute → event_commit` 两段提交；RNG 游标、状态差异、事件、事务回执、UI 绑定引用都在同一个 D1 batch 内，并带 authority fence + scope CAS。通用 patch、服务器代填 revision、测试 fork 生产化、玩家侧 GM 权限均未引入。

## 2. 给 NOA 的最小入口契约

### 2.1 Manage：`action_manage`（owner-only）

```json
{
  "campaignId": "GODS",
  "op": "publishConfig | activateConfig | publishAsset | activateAsset | listConfigs | listAssets"
}
```

NOA 管理玩法与表现，通过发布/激活两个动作完成，不改代码：

- `publishConfig` 带 `config`：版本化规则；同版本内容不可变，摘要返回给调用方。
- `activateConfig` 带 `actionId` + `version`：原子切换激活版本。
- `publishAsset` 带 `asset`：版本化、无脚本的 `html-fragment` 和绑定清单。
- `activateAsset` 带 `assetId` + `version` + `surface`：原子切换表现版本。
- `listConfigs` / `listAssets`：只读列出当前 Campaign 下的版本。

配置最小形状：

```json
{
  "schema": "noa-v4-action-config/v1",
  "actionId": "gods.match.resolve",
  "version": 1,
  "campaignId": "GODS",
  "rule": {
    "kind": "gods.match.resolve/v1",
    "skillKey": "GODS",
    "tagKey": "tag",
    "difficulty": 40,
    "bonusByTag": { "STAR": 5 },
    "winScore": 2,
    "lossScore": 1,
    "maxTurns": 10,
    "historyLimit": 5
  },
  "ui": { "surface": "gods.match", "assetId": "gods.match.panel", "assetVersion": 1 }
}
```

执行器只接受已登记 `rule.kind` 和有界参数；不接受回调、URL、脚本或任意 patch。`bonusByTag`、`difficulty`、胜/负得分等常改项由 NOA 在配置中管理。

### 2.2 Execute：`action_execute`（owner-only）

```json
{
  "campaignId": "GODS",
  "worldlineId": "wl-main",
  "actionId": "gods.match.resolve",
  "expectedRevision": 137,
  "idempotencyKey": "match-001",
  "params": { "matchId": "M1", "opponentId": "team-b" }
}
```

服务端行为：

1. 调用者身份从可信会话解析；首刀强制 owner/GM，不接收客户端声明的 actor。
2. 校验 authority、scope、revision、actionId、幂等键与 `params.matchId`。
3. 读取当前激活配置，不在请求里接收配置版本或规则代码。
4. 按配置读取 actor 技能/标签，复用 V3 `deterministicRoll` 与 seed/cursor。
5. 一次 batch 提交：状态差异、RNG 游标、事件、事务回执、最近投影引用。
6. 同键同输入返回原回执 `duplicate:true`；同键异输入 `idempotency_conflict`；旧 revision `revision_conflict`。

成功回执包含：`receipt`（`op=action_execute`、`appliedRevision`、`configVersion`、`configDigest`、`outcome`）、`roll`、`event`、`projection`。

### 2.3 UI：`ui_view`（owner-only 只读）

```json
{
  "campaignId": "GODS",
  "worldlineId": "wl-main",
  "surface": "gods.match",
  "receiptId": "v4receipt-..."
}
```

`receiptId` 可省略，此时读取已提交的最近绑定。返回：

```json
{
  "asset": { "assetId": "gods.match.panel", "version": 1, "surface": "gods.match", "format": "html-fragment", "html": "...", "digest": "..." },
  "bindings": [{ "id": "playerScore", "path": "match.score.player", "found": true, "value": 2 }],
  "projection": { "matchId": "M1", "score": { "player": 2, "opponent": 0 }, "turn": 1, "outcome": "WIN" },
  "viewData": { "receipt": {}, "action": {}, "match": {} },
  "receiptId": "v4receipt-...",
  "revision": 138
}
```

UI 不直接写权威状态；所有值来自已提交 Action 的投影。资产 HTML 带 `data-noa-bind="..."` 占位，绑定路径由资产清单声明，服务端解析并裁剪。

## 3. IRIS-V4 实际宿主验证计划

我无法从仓库访问 IRIS-V4 宿主；**下面的宿主验收必须由 NOA/Sites 在真实宿主执行**，本地 Node 测试只证明执行器和契约，不替代宿主验收。

1. **准备隔离档**：使用隔离 GODS 测试 Campaign/Worldline，不碰正式档。刷新 `tools/list`，确认三项工具与本文 Schema 一致。
2. **首版配置与资产**：`action_manage.publishConfig/activateConfig` 发布 v1 规则；`publishAsset/activateAsset` 发布 v1 HTML 资产。记录两个 digest。
3. **执行一次 Action**：用 `action_execute` 打一轮，记录 receipt、eventId、revision、RNG 值、asset 版本。
4. **宿主原生渲染**：在 IRIS-V4 实际宿主中用 `ui_view` 的返回渲染资产；确认：
   - 原生渲染，不是独立预览或截图替代；
   - `data-noa-bind` 的值来自投影，GM 不改 HTML；
   - 交互只发统一业务命令，不直接写 D1 或通用 patch；
   - UI 显示的 revision/asset 版本与 receipt 一致。
5. **换版验证**：发布并激活配置 v2（改 `difficulty`/`bonusByTag`/得分）和资产 v2（改 HTML 表现），不部署代码；再执行一次 Action 或刷新 `ui_view`，确认结算与表现按 v2 变化，资产 ID 不变、版本递增、绑定仍成立。
6. **失败与幂等**：重复同键请求返回原回执；旧 revision 被拒；非 owner 三项均拒绝；检查失败前后 State/RNG/receipt 无变化。
7. **证据**：保存宿主会话标识、tools/list 快照、两个版本的 config/asset digest、receipt/event ID、执行前后 revision/RNG、宿主截图或录屏、往返次数与耗时。任一项缺失记为“未验”，不得用本地通过替代。

## 4. 本轮边界

- 首刀只有 `gods.match.resolve/v1` 一个规则；未做通用规则 DSL、热更脚本、玩家权限投影、fork/restart/NG+、Timeline 或 External Resolution。
- 三项入口均为 owner/admin；玩家可见的只读投影与权限裁剪留到有真实宿主与玩家场景后再验。
- 未部署生产、未连接正式 MCP、未操作正式 D1、未迁移、未改正式存档；正式玩法接管与业务验收仍由 NOA 决定。
