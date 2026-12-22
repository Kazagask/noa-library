# NOA-V5-AKASHA-001 · Slice B 实施与隔离验收报告

日期：2026-12-22（GMT+8）。基线：`main` = `0991b4c0eb5a2b915331f3ba86c7027debcb7f4a`。
分支：`feature/noa-v5-akasha-001`，工作树 `D:/CODE/noa-library-v5`。
上游 Slice A：源码 `51aaed4`，证据 `d3fed62559b266fb16653a72ef146d8af603aaa8`，已按作者裁决 push 到远端。

**范围声明**：仅实现 Slice B（V5 局部事务写 + 多维时间调度）。未合入 `main`、未部署生产、未改正式剧情/存档、未推进任何真实世界线时间；测试与验收只使用临时 SQLite 与隔离夹具。Slice A 的只读协议与验收结果保持不变，未返工。

---

## 1. 作者裁决落实情况

| 裁决 | 状态 |
|---|---|
| 批准 Slice A，正常 push 当前 HEAD `d3fed62...` | 已完成：`1b41354..d3fed62 feature/noa-v5-akasha-001 -> origin` |
| 不合入 main、不发布正式环境 | 遵守；远端分支仍停在 feature 线 |
| 继续实施 Slice B | 本轮完成，见下 |
| 设计补充纳入后续范围，不返工 Slice A | 已写入 `NOA-V5-AKASHA-001-Slice-C-Plan.md`；Slice A 代码未改动 |

## 2. 实施内容

| 文件 | 变更 |
|---|---|
| `apps/sites/src/v5-records.js`（新增） | V5 记录校验、JSON Pointer、create/set/unset/append/delete、引用与环校验、受保护字段、advance/resolve；无数据库访问、无框架 |
| `apps/sites/src/events.js` | `commitEvent` 接受 `v5Operations`：在已分离的 state 副本上应用操作，最终状态引用校验通过后纳入同一事务；响应新增 `v5.changed/scheduleProgress`，事件正文记录操作审计 |
| `apps/sites/src/storage-v3.js` | `commitEventV3` 前端接入 V5 模式 gating 与 operations；拒绝 V5 世界线 legacy `statePatch`、拒绝非 V5 世界线 `operations`、两者互斥；响应 `previousRevision`；`actionExecuteV3` 对 V5 世界线 fence；`restoreCheckpointV3` V5 模式护栏；`bootstrapV5Worldline` 新增 `waitingOn` 派生投影 |
| `apps/sites/src/worker.js` | `state_commit` 透传 `operations`，要求 `changes`/`operations` 至少其一 |
| `apps/sites/src/tools.js`、`packages/core/mcp-registry.ts` | 两个 commit 工具的 schema 增加 `operations`；`state_commit` 不再强制 `changes`；工具数仍 **38** |
| `tests/noa-v5-akasha-write.test.ts`（新增） | 12 项 WRITE-01～04 / TIME-01 / 边界 / 注册表测试 |
| `scripts/noa-v5-slice-b-acceptance.mjs`（新增） | 真实 Worker MCP JSON-RPC 隔离验收，输出 `reports/noa-v5-slice-b-acceptance.json` |
| `docs/noa-v5-akasha-001-slice-b.md`（新增） | 写协议、操作表、错误语义、调度、事务护栏 |

### 关键实现语义

- 单一写入面：V5 世界线只接受 `state_commit/event_commit.operations`；legacy `changes/statePatch` 返回 `v5_operations_required`，未适配 Program 返回 `v5_action_adaptation_required`。未启用 V5 的世界线完全保持旧行为。
- 原子性：全部操作对 `structuredClone` 后的状态顺序求值，最终状态做核心引用检查，通过后与事件、回执、revision、`state_hash`、状态差异写在同一个 `db.batch`；任一失败零写入、零 RNG、零 revision。
- CAS/幂等：沿用 `priorTx`、scope CAS、authority fence、head/revision 与 fingerprint；同键同载荷回执 `duplicate:true`，同键异载荷 `idempotency_conflict`，旧 revision `revision_conflict`。`operations` 顺序参与 fingerprint。
- 引用：Actor 的亲缘/位置/势力归属、Faction 的从属/领袖/领地、Space 的层级/时钟、Schedule 的时钟/ownerRef 均校验；拒绝悬空、自引用、祖先环、跨线 ID、歧义 ownerRef，删记录存在入站引用时 `referenced_record`。
- 调度：按 `(dueAt, UTF-8 字节序 id)` 稳定排序；`advance` 停在最早到期、同刻全部转 `pending`；已 pending/逾期时不再移动时钟；`resolve` 仅处理 pending，周期下期以本次 `dueAt + recurrence` 计算，逾期补期必须显式 `nextDueAt`。不自动决定业务结果、不读墙钟、无定时器、不双写 `working.pendingEvents`。
- `conditions` 保持普通状态字段，无效果引擎。

## 3. 验收结果

| 检查 | 结果 |
|---|---|
| `node --test tests/noa-v5-akasha-write.test.ts` | **12/12 PASS** |
| `node --test tests/noa-v5-akasha-read.test.ts`（Slice A 回归） | **13/13 PASS** |
| 隔离验收 `NOA_V5_SOURCE_COMMIT=<source> node scripts/noa-v5-slice-b-acceptance.mjs` | **13/13 PASS, 0 FAIL** |
| 全量套件 `node --test --test-concurrency=4 tests/*.test.ts` | **389/389 PASS，0 fail，0 skipped**，1,461,434 ms（24m22s） |
| `node scripts/boundary-check.mjs` | `{"ok":true,"checked":4}` |
| `npm run typecheck` | `{"ok":true,"localErrors":0,"baselineErrors":6}`（与基线一致） |
| `git -c core.whitespace=cr-at-eol diff --check` | 通过 |

隔离验收项：`isolated_promote`、`WRITE-01_field_local_set`、`WRITE-02_cross_card_atomic`、`WRITE-03_idempotency_cas_zero_partial`、`WRITE-04_references_and_protection`、`TIME-01_earliest_due_and_stable_pending`、`TIME-01_pending_blocks_advance`、`TIME-01_resolve_recurrence_and_resume`、`TIME-01_recurring_next_period`、`EVENT-COMMIT_operations_with_memory`、`BOUNDARY_legacy_patch_rejected_and_waiting_projection`、`READ_zero_side_effects`、`REGISTRY_38_tools_and_operations_schema`。

验收细节：跨卡片 3 操作单 revision、同批事件含 3 条 operations；失败批次前后 revision/计数/V5 行哈希完全一致；`advance` 在 `dueAt=300` 停住并返回 7/13 tick 拆分，同刻两项稳定序；resolve 后继续推进到 310，周期项下期 340；`event_commit` 记忆与卡片同一 revision，`memoryRevision` 仅由记忆行推进；读取前后零副作用。

## 4. 作者设计补充的处理

世界大卡渐进式展开、World Bible/Template/Worldline/World State 的面向对象职责、世界设定与运行状态权威边界、迁移覆盖清单与导出缺口、默认 HTML UI 等，均**纳入 Slice C 最小实施计划**（`NOA-V5-AKASHA-001-Slice-C-Plan.md`），不要求返工已验收的 Slice A。Slice B 未新增 ECS、图谱权威、情报系统、原生业务 Action/Undo、生命周期引擎或对象存储迁移。

## 5. 未包含 / 下一步

- Slice C：World 大卡读面、迁移导出与一次性切换、活跃 Action 适配、默认移动端 UI、完整 RESUME/UI/MIG/PERF 验收。
- 未创建 PR、未合入 main、未部署生产；等待作者对 Slice C 的下一步授权。

## 6. 提交记录

- Slice B 源码与文档：`4fa4a9e3087263dd2f10b32f380436ea7aa302ac`
- Slice B 隔离验收证据：`reports/noa-v5-slice-b-acceptance.json`（同分支后续证据提交，报告内 `sourceCommit` 绑定上述源码提交）
- 远端：`feature/noa-v5-akasha-001`（未合入 main）
