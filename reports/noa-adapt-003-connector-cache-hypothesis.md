# NOA-ADAPT-003 · ChatGPT 连接器 schema 差异：待验证归档

状态：**HYPOTHESIS / PENDING HOSTED VERIFICATION**。本文件不把差异定性为客户端缓存问题。

## 1. 观察到的差异

用户报告的 ChatGPT 连接器当前暴露：

- `memory_recall.cursor` 为 `integer`
- `persona_load` 仍接受 `worldlineId`
- `persona_load` 未暴露 `part` / `personaId` / `itemKey`

## 2. 本地已证实的服务端事实

在修复前的仓库基线（部署候选 `37d6660`）中：

- `apps/sites/src/tools.js` 对 registry 工具无条件注入 `common`，因此 `persona_load` 的 `tools/list` **确实广告了 `worldlineId`**。
- 但 `validateRegistryArgs('persona_load', { worldlineId })` 明确拒绝该字段。
- 因此 `worldlineId` 差异至少有一部分来自真实服务端 `tools/list` 与 `tools/call` 校验不一致，不能仅归因于连接器缓存。

修复后本地实测（同一权威 registry 直接生成 tools/list 与校验）：

| 工具 | 广告 |
| --- | --- |
| `persona_load` | `campaignId, personaId, part, cursor, limit, maxBytes, artifactId, itemKey, op, includeContent`；无 `worldlineId`；`cursor.type=["integer","string"]` |
| `memory_recall` | `cursor.type=["integer","string"]`；整数是允许子集 |
| `archive_import` | `revision` 已列入 required |

## 3. 为什么仍不能判定为缓存

- 部署候选 `37d6660` 的托管 `tools/list` 原始响应未提供给本会话。
- 无法区分连接器展示的是旧服务端广告、缓存的旧 schema、还是连接器自身对 union type 的降维表达。
- `cursor: integer` 在旧/新契约下都是合法子集，单独不构成缓存证据。

## 4. 交由 Sites/NOA 的最小验证步骤（本会话不执行）

1. 在部署最新候选后，通过同一 ChatGPT 连接器调用 `tools/list`，保存原始 JSON。
2. 对比 `persona_load.inputSchema.properties` 是否含 `part/personaId/itemKey`、是否不再含 `worldlineId`。
3. 对比 `memory_recall.inputSchema.properties.cursor.type` 是否为 `["integer","string"]`。
4. 若服务端抓包正确而连接器仍显示旧 schema，则刷新/重建连接器注册后再复测。
5. 只有拿到两侧原始响应后，才能正式定性为连接器缓存或连接器 schema 映射限制。

## 5. 已完成的相关修复

- `apps/sites/src/tools.js`：registry 工具不再注入 `common`。
- `packages/server/mcp-tools.ts`：Node registry 工具不再注入 `COMMON`。
- `packages/core/mcp-registry.ts`：唯一权威 schema；`archive_import.revision` 进入 required。

## 6. 边界

本文件仅为交接归档，不构成托管验收结论，也不改变 Local Gate GO / Hosted Deployment HOLD 裁决。
