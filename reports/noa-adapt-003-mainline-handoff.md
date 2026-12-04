# NOA-ADAPT-003 · Hosted MCP Contract & Persona Budget — 交回 NOA 裁决

阶段裁决：**Local Gate GO / Hosted Deployment HOLD**（沿用 NOA 上一阶段裁决；本轮未改变 Hosted 状态）。

## 1. 交付 SHA

| 角色 | SHA | 说明 |
| --- | --- | --- |
| 本轮锁定候选 / 质量门禁实测 | `49835f7a2a78d3082683c853508ecc53146d32fa` | `commit = localCommit = declaredCommit`，`commitMatch=true`，worktree 干净 |
| 源码与回归修复 | `80dfd871cb301ebd1b552d9e375bc626559d0a6e` | persona 有界核心、schema 权威化、archive revision、重复键清理、真实规模夹具与 5 条测试 |
| Smoke 信封修正 | `f533285c244663d7486bcdb4498419318b6da3f5` | 避免诊断字段把 400 B 小响应撑到 411 B |
| 门禁工具修正 | `49835f7a2a78d3082683c853508ecc53146d32fa` | 仅增加可审计的 `NOA_GATE_TIMEOUT_MS`，默认仍为 600000ms，判定条件未变 |
| 原 Hosted 部署基线 | `37d666018b1ddbd93ccc58dde47a7072eb4aa5c0` | INFRA-004 已部署至隔离 Site v7；本轮修复尚未部署 |

## 2. 完成项与结论

### P0 — 真实 Persona v2 加载

- 以 `deploy/data/r1550-recovery/loaded.sqlite` 的真实 R1550 数据复现：persona 2,750 B、binding 5,793 B；修复前返回与 Hosted 完全一致的 `budget_too_small / maxBytes=4000 / minimumBytes=1458 / tool=persona`。
- 根因不是核心人格超限，而是完整的 campaign binding 被不可裁剪地内联进默认响应；`binding` 不在可丢弃顶层键中，且该响应没有可分页列表。
- 修复后：`persona_load({campaignId:'SAVE-481', maxBytes:16000})` 成功；测量 data 3,447 B，完整 JSON 3,657 B，均在 4 KB cap 内；core 四字段完整。
- `budget` 明确显示 `maxBytes=4000, requestedMaxBytes=16000, capped=true, truncated=false, omitted=[]`。
- 有界读取保留：默认只做 3 个 history collection 的 `LIMIT 1` 探针，无 `COUNT(*)`；ledger/episodes/artifacts 通过 `part + limit + h1.*` 游标分页；`refs` 显式覆盖 bond/preferences/summary/items/history/binding。

### P1 — MCP 工具契约漂移

- 发现真实服务端缺陷：`tools.js` 对 registry 工具注入 `common`，使 `persona_load` 在 `tools/list` 中广告 `worldlineId`，而 `validateRegistryArgs` 明确拒绝。已修复为 registry schema 直接生成 tools/list。
- Node `packages/server/mcp-tools.ts` 同样注入 `COMMON`，已修复。权威定义统一为 `packages/core/mcp-registry.ts`。
- 修复后 Worker 实测：`persona_load` 无 `worldlineId`，含 `part/personaId/itemKey/cursor`；`memory_recall.cursor.type=["integer","string"]`；`archive_import.revision` 进入 required。
- 连接器差异未定性为缓存：`worldlineId` 与部署基线的旧服务端广告一致，属于已修复的服务端问题；缓存/映射假设单独归档于 `reports/noa-adapt-003-connector-cache-hypothesis.md`，需 Sites/NOA 抓包验证。

### 附加检查

- `archive_import` 缺 `revision`：原实现会用 `null` 重算哈希，导致与真实归档哈希冲突或幂等键绑定到错误哈希；已把 `revision` 加入 required，入口即返回 `invalid_arguments`。
- 构建 5 条重复对象键警告：均来自 `memoryWriteV3()` 的 entity/relation/episode 行构造；JS 后写覆盖先写，末尾 `worldlineId`/`id` 是权威值，语义正确。删除被覆盖的早期冗余键后重建警告数 0；新增 spoof 测试证明 `data.worldlineId='wl-evil'` 不能覆盖授权 `wl-main`。
- 多关键词 Recall 未命中：`query` 是单个不透明字面量，整串走 exact-id/alias/event/objectType/`LIKE '%整串%'`；实测 `诺娅` 2 hits、`诺娅 蓝莓` 0 hits 且 `keywordMiss=true`。这是检索语义，不是事实缺失；按要求未调整算法。

## 3. 质量门禁

`reports/local-gate.json`：`ok=true`，8/8 检查 true。

| 检查 | 结果 |
| --- | --- |
| tests | true — 209/209，0 fail，0 skipped |
| smoke | true — 38/38 |
| build / boundary / typecheck | true / true / true |
| worktreeClean / commitMatch | true / true |
| commandsTimeoutMs | 900000（显式覆盖） |

本轮新增 5 条真实规模回归测试（204 → 209）。`node --test tests/*.test.ts` 在本机并行负载下耗时 676,441 ms，超过原硬编码 600,000 ms 超时；`scripts/test-gate.mjs` 增加 `NOA_GATE_TIMEOUT_MS` 可审计覆盖，默认值与判定条件不变。单文件复核：`tests/noa-infra-003.test.ts` 21/21 通过，其中 Miniflare E2E 362.6s；完整套件无失败、无跳过。

构建产物：`apps/sites/dist/server/index.js` sha256 `74a4b79f487f4f95dfe31d1eb783f77a38e96d873daee9980f0eda183db379b4`。源码清单 167 文件，根哈希 `6a7fb238be516af70857b4ae9df11b14453951785b9fd6d10db916edf165e01f`。

## 4. 边界与后续

- 未部署、未修改 Sites 配置、未修改远端环境、未执行 Recovery、未解冻、未切流。
- 未优化 Machine API，未重开外部控制平面探索。
- 候选 `49835f7` 的托管 tools/list、真实 Persona 调用与连接器缓存状态均未经本会话验证；Hosted Deployment 仍为 HOLD。
- 请 NOA 对源码与证据做独立复核，并决定是否在隔离 Site v7 部署本轮候选后再执行托管契约复验。
