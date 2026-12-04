# NOA-ADAPT-002 · Phase C 独立复核交付报告

本报告汇总 Phase C 本地实现、自动化证据与明确阻塞项。所有结果均来自本地隔离 SQLite / workerd D1 测试环境；不包含 Hosted D1、正式 Sites、正式 INFRA-001、旧 V2、DEMO、正式存档或生产切流验收。

## 1. 基线与最终一致性

| 检查 | 基线开始 | 最终状态 |
| --- | --- | --- |
| 指定仓库 | `Kazagask/noa-library` | 同左 |
| 指定分支 | `feature/noa-infra-001` | 同左 |
| 指定基线 HEAD | `8f887c4cd25bfaa604dbe7755639b30e0462fd45` | 已作为 Phase C 父提交 |
| 工作区 | clean | clean（每 Task 独立提交后） |
| `origin/feature/noa-infra-001` | `8f887c4...` | `041acafca902e38eecfb3ccc24e2ff4a5320ddd5` |
| PR #9 head | `8f887c4...` | `041acafca902e38eecfb3ccc24e2ff4a5320ddd5` |
| 未审查远端提交 | 无 | 无；本地/远端 ahead-behind `0 0` |

开始前四项基线条件全部通过；未执行 reset、覆盖或强制同步。

## 2. Phase C 提交清单

| Task | Commit | Subject |
| --- | --- | --- |
| 1 MCP Protocol Consistency | `523cd8cc829ddefdeccfbf2314ebdce4ee31e11e` | `feat: enforce strict MCP protocol contracts` |
| 2 State Access Adapter | `cdd331f3233ac3bcb6cbadf954bed199adf6249f` | `feat: add bounded state access adapter` |
| 3 Unified Response Budget | `ebfb69af6bb3a01d6a3c4657c569e4b6e7b78004` | `feat: enforce UTF-8 response budgets on GM reads` |
| 4 Scope / Cognition Guard | `b7ac6e594d9e79f791800bb25bf4d8d446dbc66a` | `fix: fail closed on implicit read scope and hidden endpoints` |
| 5 Memory Access Adapter | `985411227fc01cd706256e9e22c055a35c41c074` | `feat: add deterministic memory recall provenance` |
| 6 Transaction Safety | `907e8fbaad8949ef835075c44258f4975faf9bdf` | `fix: close transaction and freeze bypass gaps` |
| 7 QA Isolation 工程准备 | `f42ac1e2db579fe3edefca571fc2477a2dc721b0` | `chore: add offline QA isolation attestation` |
| 8 Release Acceptance 自动化 | `f4d6abcdeec6698df54334b699168a182931858e` | `test: add phase C local acceptance evidence harness` |
| 9 GM Persona Lifecycle & Bounded Memory | `041acafca902e38eecfb3ccc24e2ff4a5320ddd5` | `feat: isolate persona lifecycle and bounded memory` |

实现最终 HEAD：`041acafca902e38eecfb3ccc24e2ff4a5320ddd5`。本报告作为独立文档追加提交，最终 HEAD 在交付回复中给出。

## 3. Task 1–9 验收矩阵

| Task | 核心结果 | 聚焦测试 | 提交时全量测试 | 原始证据 |
| --- | --- | --- | --- | --- |
| 1 MCP Protocol Consistency | Registry/handler/tools-list 三方一致；未知参数、未知 section 与非法字段显式失败；统一错误码 | 6/6 | 128/128 | `docs/noa-adapt-002-phase-c-task-01-protocol.md` |
| 2 State Access Adapter | 分片精确读取；不重建无关状态；集合分页与 meta 可复核 | 5/5 | 133/133 | `docs/noa-adapt-002-phase-c-task-02-state-access.md` |
| 3 Unified Response Budget | UTF-8 序列化实测字节；服务端硬上限；`budget_too_small`；显式 continuation | 5/5 | 138/138 | `docs/noa-adapt-002-phase-c-task-03-response-budget.md` |
| 4 Scope / Cognition Guard | 完整显式 scope；隐藏关系端点与过期关系过滤；GM 自提权拒绝 | 4/4 | 142/142 | `docs/noa-adapt-002-phase-c-task-04-scope-cognition.md` |
| 5 Memory Access Adapter | 稳定 opaque cursor；`resolvedEntities` / `sourceRefs` / coverage；别名与事件索引 | 4/4 | 146/146 | `docs/noa-adapt-002-phase-c-task-05-memory-access.md` |
| 6 Transaction Safety | 全写入路径冻结检查；CAS/幂等/原子批次；激活凭证单次使用 | 3/3 | 149/149 | `docs/noa-adapt-002-phase-c-task-06-transaction-safety.md` |
| 7 QA Isolation | 离线环境 attestation/allowlist；真实 replay 未通过 attestation 即拒绝启动 | 4/4 | 153/153 | `docs/noa-adapt-002-phase-c-task-07-qa-isolation.md` |
| 8 Release Acceptance | 可重复 JSON 证据；本地 18 PASS / 9 BLOCKED；Golden 不伪装为 PASS | 2/2 | 155/155 | `docs/noa-adapt-002-phase-c-task-08-release-acceptance.md` |
| 9 Persona Lifecycle | 全局 Persona 域、有界 core、精确分页、独立 revision/CAS/幂等、checkpoint 隔离 | 5/5 | 160/160 | `docs/noa-adapt-002-phase-c-task-09-persona.md` |

阶段最终全量测试：`npm test` 160/160 通过。P0 安全问题：本地自动化发现 0 项；Hosted QA 未执行，不能据此声称 Hosted P0 为零。

## 4. 完整测试证据

| 命令 | 最终实际结果 |
| --- | --- |
| `node --test tests/noa-adapt-002-phase-c-task9-persona.test.ts` | 5/5 passed |
| `node scripts/phase-c-acceptance.mjs --out=reports/phase-c-local-acceptance.json` | total 27, pass 18, fail 0, blocked 9 |
| `npm test` | 160/160 passed |
| `npm run typecheck` | ok；0 local errors，6 pre-existing baseline errors |
| `node scripts/boundary-check.mjs` | ok；4/4 |
| `node scripts/build-check.mjs` | ok；151 files，root SHA-256 `25e0878f2fb82a2dcf50b90fb2bf8cd9c27ae375b1db48d62352d4d7930e7ed9` |

`reports/phase-c-local-acceptance.json` 为可审计本地证据快照；`reports/source-manifest.json` 随实现提交更新。测试生成的 `reports/performance.json` 与 `reports/v21-scale.json` 时序噪声已还原，未覆盖历史证据。

## 5. 数据隔离与权限边界证据

- Protocol：注册表拒绝未知参数；`state_read` 拒绝未知 section，不再回退到全量 state。
- Owner / Campaign / Worldline：读取必须完整显式 scope；仅有 campaign 不猜测 worldline；同 ID 的实体/记忆在不同 campaign 中保持隔离；归档完整性标识改为 scope-qualified。
- Viewer / Cognition：默认不返回 L3；关系统端点和过期关系按 `knownBy`、`validFrom/validUntil`、状态与 `asOf` 过滤；`viewer=gm` 不能自提权。
- Write：全部 V3 写入显式 scope、CAS、幂等指纹与冻结检查；`persona_update` 使用独立 Persona 域 contract，不受 Campaign/Worldline 写入参数约束但受冻结约束。
- QA：真实 replay 脚本必须先通过离线 isolation attestation；非 allowlist host、生产 owner、非 `wl-qa` scope 均拒绝。本地测试未连接正式 D1、正式 Worker 或生产身份。

## 6. Persona bounded-memory 压测结果

- 在隔离本地 SQLite 中注入 10,000 条 Persona ledger 记录。
- `persona_load` 核心响应在 `maxBytes=4000` 下保持 ≤ 4,000 UTF-8 bytes，返回 `refs.ledger.count = 10000`，不携带完整历史。
- `part=inventory` 每次返回 20 条，`nextCursor` 稳定；第二次分页从第 21 条开始。修复了 `readCollection` 对数字游标使用字符串比较导致提前停止的问题。
- 世界线 checkpoint/restore 后，Persona revision 与内容仍保持更新后的独立权威状态。
- 该结果是本地实现证明，不是 Hosted D1 的延迟或 rows_read 基准。

## 7. Golden QA 执行报告

Golden G01–G09 全部为 `BLOCKED`，原因一致：独立 QA 环境与 Ground Truth 在本工作区不可用，且 Hosted QA 写入未获授权。未执行、未伪造、未把本地 SQLite 结果描述为 Hosted D1 验收结果。本地自动化的 18 个 PASS 覆盖 P01–P15、W01、W09、W11；9 个 BLOCKED 为 G01–G09。

## 8. 未解决问题与风险清单

1. Hosted D1 查询计划、`rows_read`、CPU、P50/P95 延迟均未验证。
2. G01–G09 需要独立 Ground Truth、QA 环境与授权后才能执行。
3. ChatGPT GM 客户端真实 transcript、生产 token 与真实 D1 行为未验证。
4. 既有数据的 alias/event 索引未在 Phase C 中执行回填；旧记录需通过迁移或修订进入新索引，有界 LIKE 兼容路径仍保留且有明确标注。
5. 无 section 的兼容性 full-state read 仍会组装完整状态；它是显式兼容路径，不是分片默认路径。
6. `state_read` authority 数据仍是 owner-authenticated 权威读取，未提供 viewer-specific 投影。
7. 归档 materialization 在分片写入后失败时可能留下未引用 chunk；可见 header 与 integrity 是原子发布的。
8. Persona 旧文档若无数字 revision，会从 `version` 或 `1` 派生 CAS 基线；迁移前数据仍需在 Hosted QA 中确认。

## 9. Hosted QA 所需资源与独立环境清单

- 独立 Hosted D1 数据库与独立 Worker endpoint，禁止复用正式 owner / campaign / worldline。
- 独立 auth 身份与 machine key；attestation 中 owner、host、campaign、Qa worldline 必须在 allowlist 内且不等于生产值。
- 独立 authority pointer、Persona 权威文档、ledger/episodes 副本与已验证的 restore 副本。
- 独立 idempotency namespace，避免与正式 receipt / tx key 冲突。
- G01–G09 Ground Truth 测试数据与期望输出；可审计结果落盘目录。
- rows_read / CPU / P50 / P95 观测能力，以及 ChatGPT GM 客户端 transcript 采集授权。
- 独立 QA campaign/worldline（例如 `wl-qa`）与专用 QA seed；不得触碰 DEMO 或正式存档。

## 10. 裁决边界

Phase C 本地实现与自动化证据已完成；这不授权 Phase D、Hosted QA 写入、正式部署、V3 解冻、迁移、重建、重新导入或生产切流。上述操作必须由 NOA 独立审查后另行裁决。

当前状态：**LOCAL COMPLETE — Awaiting NOA Independent Acceptance**；Hosted QA：**BLOCKED / NOT VERIFIED**。

## 11. Review amendment note（2026-11-29，PASS WITH AMENDMENTS 后续）

本节为追加修订说明，不覆盖上方原始 Phase C 报告与历史验收证据。

| 项目 | 明确值 |
| --- | --- |
| Task 9 implementation commit | `041acafca902e38eecfb3ccc24e2ff4a5320ddd5` |
| Phase C final documentation commit（NOA 本次复核时远端 HEAD） | `c2ac760ccfa467ebcafbb1678e92f309581fb87b` |
| PR #9 在 NOA 本次复核时的远端 HEAD | `c2ac760ccfa467ebcafbb1678e92f309581fb87b`（已通过 GitHub API 实际核对） |
| 本次返修后的 PR #9 HEAD | 以返修提交推送后的实际远端核对结果为准，并在交付回复中给出 |

A1–A3、GM01–GM16 与全量回归结果见 `docs/noa-adapt-002-phase-c-review-amendments.md` 和 `docs/noa-adapt-002-phase-c-gm-matrix.md`。

## 12. Task 9 Final Bounded-Memory Amendments（本轮）

本轮在 `89a77570da8ec7cc52417a1d7d03dab90a66e79e` 基础上只处理四项 P1：去除 `COUNT(*)`、去除 inline history 全量读取后分页、补齐 artifact 有界读取、GM07 能力/内容真值分离。A1–A3 未回退。

- 新增 `docs/noa-adapt-002-persona-history-migration-contract.md`，明确独立 collection 的 scope/key/游标/精确 total counter 语义；未执行正式或 Hosted 迁移。
- 默认 `persona_load` 只做三次 `LIMIT 1` 探针；100/1000/10000 项下 core `budget.bytes=3407`、`read.sqlRows=3` 完全不变。
- artifact 支持 `part='artifacts'` 分页与 `part='artifact', artifactId=...` 精确读取；只返回资产引用，不展开大资产内容；未知操作显式失败。
- GM07 拆为 GM07-CAP（synthetic 能力验证，本地 PASS）与 GM07-GT（内容真值 BLOCKED）；GM01–GM16 全部保留。
- 本轮提交 SHA 与 PR #9 HEAD 以最终推送后核对结果为准。

本轮验证：Task 9 聚焦 5/5、新增边界与增长 4/4、全量 169/169、typecheck 0 local errors / 6 baseline、boundary 4/4、build 153 files（SHA-256 `524e0a373c5279dbfc3de08344c9f346593763020c1ad3ae0cbc38bb6e48b2a8`）、本地 acceptance 18 PASS / 0 FAIL / 9 BLOCKED、GM 矩阵 17 行且 GM01–GM16 齐全。Hosted QA、G01–G09、CPU/P50/P95 与 Hosted D1 rows_read 仍为 BLOCKED / NOT VERIFIED。
