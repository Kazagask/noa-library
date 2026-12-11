# NOA V4 发布候选交付报告（REVIEW-005）

基线：`feature/noa-v4-isolation@da0a215`（REVIEW-004C 托管复验 PASS）。发布候选实现提交：`0d9842c`。生产继续 HOLD，未合并 main、未部署、未改正式数据库。

## 功能完成情况

- **A 动态 HTML UI SDK**：UI 生命周期统一到 `action_manage`（publishAsset / activateAsset / **deactivateAsset** / listAssets / **readAsset**）；UI 资产支持 `actions` 声明式操作意图（无脚本、无 inline handler），由 `ui_view` 返回宿主渲染；旧回执按 `assetId+version+digest` 固定历史版本。A4 五项验收由 `UI-01`、`UIM-01..05` 覆盖。未引入前端框架或低代码平台。
- **B 快速续局**：扩展 `session_bootstrap(resume:true)`，一次读取返回 scope/revision/scene/phase/waitingOn/openItems/available actions+UI+readRefs/lastCommitted/recent/effectiveRules；全部来自权威状态与既有索引。`RESUME-01` 对比旧五读调用与数据规模，`W-04` 验证重启/世界线切换不继承旧流程状态。
- **C MCP 工具收敛**：`ui_manage` 合并进 `action_manage`（42→41）；`event_receipt` 支持 `lookup` 精确查询与 `cursor/limit` 稳定分页；`session_bootstrap` 支持 `resume` 参数。工具 Schema、权限矩阵、调用方与文档同步更新。迁移关系见 `docs/noa-v4-mcp-tools.md`。
- **D 源码/测试治理**：删除重复 UI 管理实现与废弃的 `v4IndexLike` 哈希 LIKE 助手，清理未使用 import；未删除任何有效安全测试，未重写 V3 权威/事务内核。
- **E SDK 文档**：重写 `docs/noa-v4-action-sdk.md` 为 NOA 使用手册（数值+文本两个示例、Program/Config/UI/失败回退/字段归属/续局/运行环境边界）。

## 变更文件

- 运行时：`apps/sites/src/storage-v3.js`、`worker.js`、`tools.js`、`authority-matrix.js`、`response-budget.js`、`packages/core/mcp-registry.ts`
- 测试：`tests/noa-v4-action-first-cut.test.ts`、`tests/noa-v4-ui-manage.test.ts`、`tests/noa-v4-worldline-restart.test.ts`
- 文档：`docs/noa-v4-action-sdk.md`、`docs/noa-v4-mcp-tools.md`、本文件；`reports/source-manifest.json` 重生成

## 规模对比（治理前 → 后）

| 项 | 前 | 后 | 说明 |
|---|---|---|---|
| 源码文件 / 行数 | 120 / 23,303 | 120 / 23,418 | 新增续局摘要与 UI 意图，删除重复实现后净增 |
| 测试文件 / 行数 | 52 / 13,149 | 52 / 13,332 | 新增 6 个验收用例，未删安全测试 |
| 测试声明数 | 375 | 381 | 同口径统计 |
| 文档数 / 行数 | 95 / 5,093 | 96 / 5,200 | 新增 MCP 工具清单与本报告 |
| Worker bundle | 1,191,420 B | 1,199,023 B | 静态 WASM import 保持 |
| Node bundle | 1,197,031 B | 1,204,634 B | 同上 |
| RELEASE_SYNC.wasm | 503,134 B | 503,134 B | 未变，sha256 `105c3bed…2232` |

## 回归结果

- 全量测试：350 pass / 0 fail / 0 skipped。
- 统一 Gate：见 `reports/noa-v4-review-005-gate.log`，tests/build/smoke/boundary/typecheck/worktreeClean/commitMatch 全部为 true。
- 干净检出 `npm ci` + 构建：通过（与 004C 约束一致）。

## 已知限制与风险

- HTML 片段是惰性的：`actions` 只是意图元数据，ChatGPT 客户端不能从 HTML/JS 直接调用 MCP；必须由受信任调用方显式发起 `action_execute`。
- 首期只有两类独立 Action（数值 Program + 文本/状态 Program）进入验收；GODS 内置结算内核仅作参考实现，未扩充业务规则。
- 大体积 action 回执超过旧 receipt 读取预算，已将 receipt 只读上限由 2,000 B 提至 8,000 B（仍有界），并用分页读取控制单页规模。
- 生产 HOLD；Sites 托管复验与 NOA 真实业务验收仍待执行。

## 交给 Sites 的最小托管验收

1. `npm ci` → `node apps/sites/scripts/build.mjs`，确认 `dist/server/index.js` 保留静态 `.wasm` import 且同目录复制 `RELEASE_SYNC.wasm`。
2. `tools/list`：确认 41 个工具、`action_manage.op` 含 `readAsset`/`deactivateAsset`、无 `ui_manage`、`session_bootstrap` 含 `resume`、`event_receipt` 含 `cursor/limit`。
3. 走一次 `publishAsset → publishProgram → publishConfig → activateConfig → action_execute → ui_view`，再用 `action_manage/deactivateAsset` 停用 surface。
4. 用 `session_bootstrap(resume:true)` 复验一次续局读取，并切换世界线确认不继承旧流程状态。
5. 保持 INFRA-001 v18 隔离环境；不触碰生产。
