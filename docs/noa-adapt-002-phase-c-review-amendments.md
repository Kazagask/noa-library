# NOA-ADAPT-002 · Phase C Independent Review Amendments 返修报告

Scope: NOA 裁决 `PASS WITH AMENDMENTS` 后的最小返修。仅修复 A1–A3、补齐 GM01–GM16 矩阵、追加 Phase C summary 修订说明并执行全量回归。未新增 Task、未部署、未合并、未进入 Hosted QA 写入，未触碰正式 INFRA-001、正式 V3、旧 V2、DEMO 或正式存档。

## 0. 返修前基线

| 检查 | 结果 |
| --- | --- |
| 分支 | `feature/noa-infra-001` |
| 本地 HEAD | `c2ac760ccfa467ebcafbb1678e92f309581fb87b` |
| `origin/feature/noa-infra-001` | `c2ac760ccfa467ebcafbb1678e92f309581fb87b` |
| PR #9 head（GitHub API 核对） | `c2ac760ccfa467ebcafbb1678e92f309581fb87b` |
| 工作区 | clean |

未执行 reset、覆盖或强制同步。

## 1. A1 — Persona ID 与权威对象绑定

修改位置：`apps/sites/src/storage-v3.js:1568`（`personaLoadV3`）、`:1662`（`personaUpdateV3`）；`packages/core/mcp-registry.ts:21`。

- `personaLoadV3` 先读取权威 `persona` 文档；若调用方传入 `personaId`，必须与 `persona.id` 完全一致，否则返回稳定错误 `scope_mismatch`（`details.actual` 为权威 ID）。
- `personaId` 之后统一取权威文档 ID；collection scope、idempotency namespace、receipt 均不再由任意请求 ID 决定。
- `personaUpdateV3` 将 `personaId` 作为必填参数；权威 ID 不一致时返回 `scope_mismatch`，在任何 tx 查询、receipt 或 collection 写入之前终止。
- MCP schema 将 `personaId` 加入 `persona.update` / `persona_update` 的 `required` 列表。
- 未引入多 Persona 命名空间伪装；仍为单 Persona 权威模型。

新增测试覆盖：正确 ID 读取/更新、错误 ID 读取（core 与 part）、错误 ID 写入、错误 ID 后 Persona doc/revision/head/tx/receipt/collection 快照完全不变。

## 2. A2 — Mandatory Core 非空与 schema 校验

修改位置：`apps/sites/src/storage-v3.js:1482` 起（校验 schema 与 helper）、`:1526`（`validatePersonaCore`）、`:1691`（写入前校验）。

- `identity`、`voice`（`protocol` 别名）、`boundaries`、`relationship` 必须有明确字段 schema。
- 拒绝 `null`、空对象、字符串、数组、错误类型；别名与规范字段同时出现时拒绝冲突。
- 校验发生在 `expectedRevision` 通过后、`db.batch` 之前；失败不写 Persona 文档、revision、head、tx、receipt 或 collection。
- 可选字段 `preferences` / `summary` 也必须符合基本类型约束。

新增测试：四个 Mandatory Core 字段各用 `null`、`{}`、`'bad'`、`[]` 共 16 个非法组合；全部返回 `invalid_arguments`，并逐项验证无写入副作用。

## 3. A3 — Persona Patch 边界

修改位置：`apps/sites/src/storage-v3.js:1508`（`validatePersonaPatch`）、`:1690` 起（只写 `parts` 与受控元数据）。

- 顶层允许更新字段集合明确为 `['parts']`。
- `id`、`domain`、`revision`、`version`、`persistentAcrossWorldlines`、`status`、`ledger`、`memory` 及任何未声明字段一律 `invalid_arguments`。
- 写入时不再展开 `...input.patch`；仅合并规范化后的 `parts`，受保护字段全部来自权威 Persona 文档。
- `protocol` 写入被规范化为 canonical `voice`，避免读取视图与权威文档分叉。

新增测试：9 个受保护/未声明 patch 均被拒绝且无副作用；合法 `protocol` 别名写入 canonical `voice`；tools/list 暴露的 `persona_update` schema 必填 `personaId`。

## 4. B — GM01–GM16 验收矩阵

矩阵文件：`docs/noa-adapt-002-phase-c-gm-matrix.md`。核对结果：16 行齐全，裁决分布 `PASS=1`、`PARTIAL=12`、`BLOCKED=3`。

- GM02 直接读取 `backups/R1550/noa-library-backup.json` 的 `document.campaignPersonas.SAVE-481.parts.importedProfile.inventory[0]`，实际 `quantity=8`、`initial_quantity=10`、`consumed_in_roleplay=2`，与预期 8 差异为 0。
- GM06/GM10 本地 100/1000/10000 增长测量：core `budget.bytes=1888/1889/1890`、`rowsRead=2`；ledger page `budget.bytes=1466/1467/1468`、`rowsRead=21`、每页 20 项、`nextCursor=20`。CPU、P50/P95 与 Hosted D1 rows_read 均标记 `NOT VERIFIED`。
- synthetic 数据仅作为增长压力输入，不作为 Ground Truth；无独立 Hosted 证据的 GM07/GM15/GM16 标记 `BLOCKED`。

## 5. C — 文档一致性

`docs/noa-adapt-002-phase-c-summary.md` 追加第 11 节修订说明（不覆盖原报告）：

- Task 9 implementation commit：`041acafca902e38eecfb3ccc24e2ff4a5320ddd5`
- Phase C final documentation commit：`c2ac760ccfa467ebcafbb1678e92f309581fb87b`
- PR #9 在 NOA 本次复核时的远端 HEAD：`c2ac760ccfa467ebcafbb1678e92f309581fb87b`
- 本次返修后的 PR #9 HEAD：以推送后实际远端核对为准，并在交付回复中给出

## 6. D — 返修后回归验证

| 命令 | 实际结果 |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task9-persona.test.ts` | 5/5 passed |
| `node --test tests/noa-adapt-002-phase-c-review-amendments.test.ts` | 5/5 passed |
| `npm test` | 165/165 passed，0 fail |
| `npm run typecheck` | ok；0 local errors，6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok；4/4 |
| `node scripts/build-check.mjs` | ok；152 files，root SHA-256 `af78a70588eda13ea116dd3bf8526eb574090c7aa126b843eead1a438ba68f99` |
| `node scripts/phase-c-acceptance.mjs --out=reports/phase-c-local-acceptance.json` | total 27，pass 18，fail 0，blocked 9（G01–G09） |
| GM 矩阵核对 | rows=16，GM01–GM16 齐全；PASS=1，PARTIAL=12，BLOCKED=3 |

测试生成的 `reports/performance.json` 与 `reports/v21-scale.json` 已还原；`reports/phase-c-local-acceptance.json` 与 `reports/source-manifest.json` 为本次返修后的真实产物。

## 7. E — 权限边界与遗留项

- 推送前已核对当前 HEAD、工作区与远端；推送后将再次核对 PR #9 HEAD。
- 未执行 merge、deploy、Hosted QA 写入、正式 V3 解冻/迁移/重建/重导入或切流。
- Hosted D1 性能、真实 ChatGPT GM 客户端 transcript、G01–G09、GM07/GM15/GM16 仍为 BLOCKED / NOT VERIFIED。
- 本地自动化未发现新增 P0 安全问题；这不构成 Hosted 验收结论。

## 8. Commit

本次返修作为独立提交推送；最终 commit SHA 与 PR #9 HEAD 在交付回复中给出。
