# NOA-ADAPT-003 · Hosted MCP Contract & Persona Budget — 根因与修复报告

范围：本地工程根因分析、最小必要修复、回归与质量门禁。未修改远端环境，未执行 Recovery / Unfreeze / 切流，未优化 Machine API，未重启外部 Sites 控制平面探索。

## 1. 输入事实与复现

用户提供的 Hosted 实测调用：

```
persona_load({ campaignId: "SAVE-481", maxBytes: 16000 })
=> code=budget_too_small, maxBytes=4000, minimumBytes=1458, tool=persona
```

使用仓库内真实 R1550 恢复库 `deploy/data/r1550-recovery/loaded.sqlite` 复现成功：

- owner `save481-recovery`
- `persona` 文档 2,750 UTF-8 bytes
- `persona:SAVE-481` binding 文档 5,793 UTF-8 bytes
- 修复前直接调用 `personaLoadV3(db, owner, { campaignId: 'SAVE-481', maxBytes: 16000 })` 返回与 Hosted 完全一致的 `code/maxBytes/minimumBytes/tool`。

该真实数据已固化为等价规模夹具 `tests/fixtures/r1550-persona.json`（persona 2,750 B、binding 5,793 B），回归测试不再仅依赖最小 DEMO 人格。

## 2. P0 根因链

| 层 | 位置 | 事实 |
| --- | --- | --- |
| 预算上限 | `apps/sites/src/response-budget.js` `SITE_READ_BUDGETS.persona=4000`、`resolveMaxBytes()` | 调用者只能缩小预算；16,000 被夹紧到 4,000，实际目标 `4000 - BUDGET_ENVELOPE_RESERVE(128) = 3872`。 |
| 最小结果 | `personaLoadV3()` 默认分支 `mandatory={personaId,domain,revision,core}` | 核心 identity/protocol/boundaries/bond 约 1,399 B，最小合法结果约 1,458 B，本身可装入 3,872 B。 |
| 裁剪失效 | `finalizeBudget()` `OPTIONAL_KEYS` | 默认响应把完整 `persona:SAVE-481` binding（5,793 B）作为顶层 `binding` 内联返回；`binding` 不在可丢弃键中，且该响应无 `listKey` 可分页裁剪。结果超过目标，但 mandatory 又能装入，于是报 `minimumBytes=1458`。 |
| 诊断缺口 | `finalizeBudget()` 错误 details | 只返回夹紧后的 `maxBytes=4000`，未返回原始 `requestedMaxBytes=16000`、`capped`、`omitted`、`remainingBytes`，容易被误读为用户传了 4,000。 |

结论：不是预算取消问题，也不是核心人格本身超限；是**可选绑定文档不可裁剪地塞入默认响应**，加上诊断字段不足。

## 3. 最小必要修复

1. `personaLoadV3()` 默认分支不再内联完整 campaign binding，改为有界引用：
   - `binding: { campaignId, tool, id, revision, note }`，不包含 `importedProfile` / `bonds` / `inventory` 大对象。
   - `refs` 显式给出 `identity/protocol/boundaries/bond/preferences/summary/ledger/episodes/artifacts/binding`，每项指明 `tool=persona_load` 与 `part`。
2. 保留有界读取：
   - 默认仍只做每个历史 collection 的 `LIMIT 1` 探针（`read.sqlRows=3`），无 `COUNT(*)`。
   - ledger/episodes/artifacts 通过 `part` + `limit` + 不透明 `h1.*` 游标分页；`part=artifact` 支持主键精确读取；跨域游标返回 `stale_cursor`。
   - 预算上限 4,000 未改变。
3. `finalizeBudget()` 的可丢弃顶层键补充 `optional/binding/history/read/note/sourceRefs`；`refs` 不可丢弃，保证扩展数据引用始终存在。
4. 错误与成功预算元数据补充 `requestedMaxBytes`、`capped`（成功）以及失败时的 `omitted`、`remainingBytes`。

修复后真实 R1550 调用：`ok=true`；测量 `data` 3,447 B，含预算元数据完整 JSON 3,657 B（均小于 4,000）；`budget={maxBytes:4000, requestedMaxBytes:16000, capped:true, bytes:3447, truncated:false, omitted:[]}`；core 四字段完整；扩展数据全部为 refs。

## 4. P1 MCP 工具契约漂移

### 4.1 服务端审计结论

- `apps/sites/src/worker.js` 的 `tools/list` 直接返回 `apps/sites/src/tools.js` 的 `tools`。
- `tools.js` 中确有静态 `definitions`（例如 `persona_load: [{}, []]`、`memory_recall.cursor=int`），但 `registryFor('sites')` 循环会覆盖所有 registry 工具的 schema/required；因此静态表不是最终权威来源。
- **发现真实服务端缺陷**：`tools` 导出时无条件注入 `...common`，导致 registry 未声明 `worldlineId` 的 `persona_load` 在 `tools/list` 中广告 `worldlineId`，而 `validateRegistryArgs('persona_load', {worldlineId})` 明确拒绝。`tools/list` 与 `tools/call` 校验不一致。
- Node 侧 `packages/server/mcp-tools.ts` 同样对 registry 工具注入 `COMMON`，但 `validateMcpToolArguments` 用同一份 `MCP_TOOLS` 校验，因此 Node 自洽却与 registry 不一致。
- 本地 stdio / HTTP host 都转发到同一 Worker `tools/list`，无第三套 schema。

### 4.2 修复

- `tools.js`：registry 工具直接广告 `reg.schema`，仅非 registry 的平台专属工具保留 `common` 注入。
- `mcp-tools.ts`：registry 工具直接广告 `t.schema`，非 registry 工具保留 `COMMON`。
- 权威定义统一为 `packages/core/mcp-registry.ts`。

修复后 Worker `tools/list` 实测：

| 工具 | 结果 |
| --- | --- |
| `persona_load` | 属性：`campaignId, personaId, part, cursor, limit, maxBytes, artifactId, itemKey, op, includeContent`；**无 `worldlineId`**；`cursor.type=["integer","string"]` |
| `memory_recall` | `cursor.type=["integer","string"]`（整数是允许子集）；属性含 `campaignId, worldlineId, viewer, query, limit, maxBytes, cursor, asOf, includeL3` |
| `archive_import` | `revision` 已在 properties 且进入 required |

### 4.3 连接器侧结论（未定性为缓存）

真实 ChatGPT 连接器仍显示 `cursor: integer`、`persona_load` 接受 `worldlineId`、未显示 `part/personaId/itemKey`。这些现象中：

- `worldlineId` 与**部署候选的旧服务端 tools/list** 一致，属于已修复的真实服务端广告缺陷，不能只归因于客户端缓存。
- `cursor: integer` 是新旧 schema 的允许子集，不能单独证明缓存。
- 缺失新 persona 参数与已修复后的服务端输出不一致，但这是否由连接器缓存造成，本会话**没有托管 tools/list 原始抓包可验证**。

已单独归档 `reports/noa-adapt-003-connector-cache-hypothesis.md`，交由 Sites/NOA 在下次托管 tools/list 抓包后裁决。本轮未声称缓存问题成立。

## 5. 附加检查

### 5.1 archive_import 缺少 revision

- 归档导出流写入 `"revision": N`，总哈希覆盖 `{format, revision, document}`。
- 修复前 registry 的 `revision` 已在 schema 但不在 `required`；`archiveImportV3()` 用 `archive.revision ?? null` 计算哈希，缺字段时会用 `null` 重算并与真实 sha256 冲突，或在幂等索引上绑定错误哈希。
- 修复：`revision` 加入 `required`，在 `tools/call` 入口即返回 `invalid_arguments`，不再进入导入层。回归测试覆盖 registry 校验与 Worker 调用两条路径。

### 5.2 构建中的 5 条重复对象键警告

`apps/sites/scripts/build.mjs`（esbuild）修复前输出 5 条 `duplicate-object-key`，全部位于 `apps/sites/src/storage-v3.js` 的 `memoryWriteV3()` 行 2366/2368/2370：

- entity: `worldlineId` 重复；
- relation: `worldlineId`、`id` 重复；
- episode: `worldlineId`、`id` 重复。

JS 对象字面量后写覆盖先写；`...data` 之后的显式 `worldlineId` 与 `id` 才是最终值，因此**实际语义正确且 protective**（防止 `data.worldlineId` 覆盖授权 scope）。最小清理只删除被覆盖的早期冗余键，保留末尾权威赋值；重建后警告数 0。新增测试用 `data.worldlineId='wl-evil'` 证明最终行的 `worldlineId` 仍为 `wl-main`。

### 5.3 多关键词 Recall 未命中

代码路径（未修改）：`memoryRecallV3()` 将 `args.query` 作为**单个不透明字面量**：

- exact-id 用整串查 doc；
- alias/event 索引用 `query:` 前缀范围；
- objectType keyword map 用整串映射；
- 兼容路径用 `body LIKE '%<整串>%'`。

没有分词、AND/OR 或语义展开。真实 R1550 库实测：

- query `诺娅` → 2 hits，`keywordMiss=false`
- query `诺娅 蓝莓` → 0 hits，`coverage.query="诺娅 蓝莓"`、`keywordMiss=true`、`compatibility="bounded-LIKE"`

这是检索语义设计（整串匹配）导致的未命中，**不是历史事实不存在，也不是数据损坏**。按要求不调整检索算法。

## 6. 测试与交付边界

- 新增 `tests/noa-adapt-003-hosted-mcp-persona.test.ts`：5/5 通过，覆盖真实规模 core、refs/分页、tools/list 权威 schema、archive revision、重复键语义。
- 完整门禁结果见 `reports/local-gate.json`。
- 本轮未部署、未改 Sites 配置、未修改远端环境、未执行 Recovery、未解冻、未切流。
- 托管侧是否加载最新 schema 仍需 Sites/NOA 独立验证；本报告的 Hosted 输入仅来自用户交付的实测记录。
