# NOA-INCIDENT-001｜跨 Campaign 并发写入故障 · 根因与本地修复报告

- 优先级：P0
- 授权范围：排查、隔离复现、本地修复验证；**不含生产部署**
- 工作分支：`incident/noa-incident-001`（从正式基线 `5c03401` 建立，**未从 `main`、未合并、未推送远端**）
- 正式源码基线：`fix/noa-r1550-direct-v3@5c034011ec641b497367c809af5162f1dde652c7`；此前 NOA 裁决确认 Sites 部署 `4c1b1aa2…` 与该树一致。本轮无真实 MCP/生产 D1 访问，代码审计基于该已锁定基线，不声称取得新的线上运行时遥测。
- 本地修复提交：`96f7614 fix(incident): scope V3 write CAS to authority domain instead of owner head`、`be9ec95 fix(incident): scope event id uniqueness to campaign and archive RCA`
- 证据：`reports/noa-incident-001-pre-fix-concurrency.log`、`reports/noa-incident-001-post-fix-concurrency.log`、`reports/noa-incident-001-full-test.log`、`tests/noa-incident-001-concurrency.test.ts`

---

## 1. 根因及源码位置

### 1.1 结论

正式 V3 的全部普通业务写入使用 **同一个 owner 级 `noa_v3_head.version` 作为唯一 CAS 令牌**。任何 Campaign、任何世界线、以及全局 Persona 的写入都会推进该全局版本，并使所有其他正在进行的写入的 CAS 失败，统一映射为 `concurrent_write`。这是**非必要竞争**：失败请求的目标世界线 revision 与 Persona revision 本身并未改变。

- 故障现象可完整解释：`runtime_execute` 的 `expectedRevision` 校验针对本世界线，是正确的；但提交时还要对 owner 全局 head 做 CAS。GODS 等 Campaign 持续写入可不断推进 head，使 FADING-STARS 的单次检定反复在 CAS 处失败；失败批次回滚，因此 State Revision、RNG Cursor 不推进，也没有 `noa_v3_tx` 回执，`session_recover` 看不到待处理事务。
- `GODS` 与故障的**因果机制已由隔离复现建立**；但生产流量日志未取到，不能声称已证明“本次线上故障确实由 GODS 写入触发”。该归因仍需 NOA 侧线上写入时间线 corroboration。
- 这不是“跨 Campaign 共享 GM Persona”的缺陷。GM Persona 的全局权威、独立 revision、跨会话持久化均保留；修复只去除与它无关的世界线 CAS 竞争。

### 1.2 基线源码位置（`5c03401`）

| 位置 | 事实 |
| --- | --- |
| `apps/sites/src/storage-v3.js:22` | `noa_v3_head (owner_id PRIMARY KEY, generation, version, migration)`：版本是 owner 级单行，不是 Campaign/世界线级。 |
| `storage-v3.js:938-939` | `commitEventV3`：`INSERT INTO noa_v3_cas_guard SELECT EXISTS(head.version=?)` + `UPDATE head SET version=? WHERE version=?`；`event_commit` 与 `state_commit` 均走此路径。 |
| `storage-v3.js:1400-1401` | `runtimeExecuteV3`：同样的 head CAS；映射点 `:1411` → `concurrent_write`。 |
| `storage-v3.js:2668-2669` | `memoryWriteV3`（`memory_record` / `memory_summarize`）：同样的 head CAS；映射点 `:2688`。 |
| `storage-v3.js:2459-2460` | `personaUpdateV3`：**Persona 自身已有独立 revision 校验（`:2432-2433`）**，但提交仍绑定全局 head CAS；映射点 `:2466` 会把 Persona 竞争也报成 `concurrent_write`。 |
| `storage-v3.js:1302-1303` / `:2760-2761` / `:2820-2821` / `:2858-2859` | 恢复、记忆修订、RNG 初始化、待办写入共享同一全局 CAS。 |
| `storage-v3.js:132-152` | `priorTx` / `assertSameFingerprint`：幂等检查在任何 head 读取之前完成；失败不留回执，重试会重新读取版本，**不存在缓存旧内部版本继续提交**。 |
| `storage-v3.js:1011,1223,1313,1411,2466,2688` | `concurrent_write` 只由 `CHECK constraint failed: success=1` 映射；其他数据库错误按原码透传，**未发现把真实 DB 错误笼统伪装成并发冲突**。V2 的 `storage-v2.js:127` / `vault.js:84` 有重试耗尽映射，但正式 V3 主路径不走它。 |
| `apps/sites/src/worker.js:173,186,188,190` | `persona_update` / `event_commit` / `session_recover` / `runtime_execute` 统一分发到上述 V3 适配器。 |
| `storage-v3.js:881`（基线） | 相邻发现：`event_exists` 预检只按 `event_id + worldline_id` 查 `noa_v3_tx`，未带 campaignId。不同 Campaign 使用相同可读 eventId 会造成持久 `event_exists`，属另一处非必要跨域耦合（INC-13）。 |
| `apps/sites/src/state-core.js:123-177` | `applyEffects` 仍使用全局 head CAS，但它是组件 API，未被本次 MCP 工具分发路径调用；保留不动。 |
| `apps/sites/src/persona-migration.js:483-484,608-609` | 迁移/回滚维护事务仍使用全局 head CAS；**修复刻意保留**，迁移围栏不降级。 |

### 1.3 重点排查逐项答复

| 排查项 | 结论 |
| --- | --- |
| Owner 级 Storage Revision 是否被所有 Campaign 共享 | 是。`noa_v3_head.version` 每个 owner 一行，所有 Campaign/世界线共用。修复保留该全局计数器，但不再用它作为普通写入的 CAS 条件。 |
| 不同 Campaign 是否争用同一 CAS / 事务锁 / 权威指针 | CAS：是（head.version）；事务锁：同一 `noa_v3_cas_guard` 表与 D1 写事务；权威指针：普通写入只读 `noa_authority_pointer`，不争用写锁。修复消除 CAS 层面的非必要竞争。 |
| `runtime_execute` 是否依赖无关全局版本 | 是，提交 CAS 依赖 head.version；世界线 `expectedRevision` 校验本身正确。 |
| 不同写入路径是否互相干扰 | 是，event/state/memory/RNG/persona/restore 均经 head CAS；INC-03~11 逐一复现。 |
| 幂等重试是否重读版本 | 是。失败不留回执，重试先走 `priorTx`，再重读 head/revision；成功后原键重放返回 stored result，不再 CAS。 |
| 失败后是否有残留锁 / 缓存不一致 | 否。guard 行与写入同批提交/回滚；INC-07 断言残留为 0。 |
| `concurrent_write` 是否掩盖真实 DB 错误 | 否。V3 仅把 `CHECK constraint failed: success=1` 映射为它；其他错误按原码透传。相邻问题 `event_exists` 已单列并修复。 |

### 1.4 已排除项

- **残留锁**：`noa_v3_cas_guard` 无独立锁表，INSERT/DELETE 与写入同在一个 D1 batch；失败即整体回滚。INC-07 断言失败后 guard 行数为 0。
- **事务失败后缓存版本不一致**：适配器每次请求重新读取 head/revision；无进程内版本缓存。
- **幂等键跨 Campaign 污染**：`scopedTxKey = <campaign>:<worldline>:<key>`；`priorTx` 对旧键做作用域验证，未发现串用。
- **RNG 被普通状态写入改写**：`runtime_execute` 只推进本世界线 `rng.cursor`；修复未触碰 RNG 初始化/回退保护（INC-06、INC-12 验证）。

---

## 2. 最小可复现用例

`tests/noa-incident-001-concurrency.test.ts` 使用**真实生产 D1/SQLite 适配器** `apps/sites/test/d1-sqlite.mjs`（`DatabaseSync` + `BEGIN IMMEDIATE`，非 Mock/内存假实现），在临时目录中播种 `GODS` 与 `FADING-STARS`（均 revision 137 / memory 108 / rng cursor 26，复刻故障现场值），经 `worker.fetch` 调用 MCP 工具。

关键手法 `staleHeadGate()`：在请求 B 读取 head 后、提交 batch 前暂停，让 A 完整提交；复现 D1 两请求“先读同一版本、后提交”的真实交错，而不改变业务代码语义。

最小片段（对应 INC-03）：

```ts
gate.arm();
const pendingGods = call('runtime_execute', roll('GODS', 'cross-gods-roll'));
await gate.wait();                                  // B 已持有旧 head.version
const fading = await call('runtime_execute', roll('FADING-STARS', 'cross-fading-roll'));
gate.release();
const gods = await pendingGods;
// 修复前：gods.ok=false, code='concurrent_write'；修复后：两者均成功
```

---

## 3. 受影响范围与数据完整性评估

- **范围**：同一 owner 下所有 V3 业务写入路径（event_commit/state_commit、memory_record/summarize/revise、runtime_execute/init、todo_status、save_checkpoint/restore、persona_update）。跨 Campaign、同 Campaign 不同世界线、世界线与 Persona 之间均存在非必要 CAS 竞争。
- **数据完整性**：
  - CAS 失败发生在单个 D1 batch 内，整批回滚；未观察到半写状态、残留 guard 行或残留幂等记录（INC-07）。
  - 失败请求不产生 `noa_v3_tx` 回执，不推进 revision/rng_cursor；客户端沿用原幂等键重放不会重复执行（INC-12）。
  - 同一权威域内的真实并发仍正确冲突：同世界线冲突返回 `revision_conflict`（INC-02），同 Persona 冲突返回独立 `revision_conflict`（INC-10），均不丢失更新。
  - **无证据表明既有正式数据被污染或丢失**；故障表现为写入被拒而非写入错误内容。仍需 NOA 侧用线上备份/快照做最终核对。

---

## 4. 修复前后并发测试结果

| 场景 | 修复前（`5c03401`） | 修复后（`be9ec95`） |
| --- | --- | --- |
| INC-01 单 Campaign 串行写入 | PASS | PASS |
| INC-02 同 Campaign 并发：冲突不丢更新 | PASS（revision_conflict） | PASS（revision_conflict） |
| INC-03 不同 Campaign 并发互不阻塞 | **FAIL**：`concurrent_write` | PASS |
| INC-04 同 Campaign 不同世界线隔离 | **FAIL**：`concurrent_write` | PASS |
| INC-05 A 持续写入，B 单次 RNG 不饥饿 | **FAIL**：B 三次均失败 | PASS |
| INC-06 混合状态/记忆/RNG 无跨域污染 | **FAIL** | PASS（且 head 每次提交仍 +1） |
| INC-07 高并发后串行恢复、无残留锁 | **FAIL** | PASS（guard 行数 0） |
| INC-08 多 Campaign 并发读取同一 Persona | PASS | PASS |
| INC-09 Persona 更新与 RNG 检定并行 | **FAIL**：`concurrent_write` | PASS |
| INC-10 多 Campaign 同更新 Persona 无丢失 | **FAIL**：误报 `concurrent_write` | PASS（独立 `revision_conflict`，重试后两次变更均在） |
| INC-11 世界线恢复与 Persona 更新并行 | **FAIL**：`concurrent_write` | PASS（人格未被历史快照覆盖） |
| INC-12 失败后原幂等键重试只执行一次 | PASS | PASS |
| INC-13 跨 Campaign 复用同一 eventId 不互相阻塞 | **FAIL**：`event_exists` | PASS（同 Campaign 仍拒绝重复 eventId） |
| **专项合计** | **4/13** | **13/13** |

完整回归与工程 Gate 结果见本报告末尾的“Gate 证据”小节（随最后证据提交刷新）。`reports/noa-incident-001-full-test.log` 保存了修复初版的全量 270/270 PASS 记录。

---

## 5. 最小修复方案与回归测试

### 5.1 方案（`apps/sites/src/storage-v3.js`，仅此一个业务文件）

1. 新增三个内部助手：
   - `scopeCasStatement()`：在**同一 D1 batch** 内断言 `(revision, memory_revision, rng_cursor)` 三元组仍等于请求读取时的值，且 head 仍存在。
   - `personaCasStatement()`：断言全局 `persona` 文档的独立 revision 仍等于请求读取时的值。
   - `advanceHeadStatement()`：`UPDATE noa_v3_head SET version = version + 1`，**无版本谓词**，保证全局 Storage Revision 仍每次提交递增一次。
2. 将 `commitEventV3`、`checkpointV3`、`restoreCheckpointV3`、`runtimeExecuteV3`、`personaUpdateV3`、`memoryWriteV3`、`memoryReviseV3`、`runtimeInitV3`、`todoStatusV3` 的 CAS 由 head 版本改为对应权威域版本。
3. Persona 的 CAS 失败改为返回 `revision_conflict`（含 actual），不再误报为 `concurrent_write`；`memoryReviseV3` / `runtimeInitV3` / `todoStatusV3` 补齐 CHECK 映射。
4. `commitEventV3` 的 `event_exists` 预检补上 `receipt.campaignId` 作用域：旧逻辑只按 `event_id + worldline_id` 查 `noa_v3_tx`，不同 Campaign 共用人类可读 eventId（如 `EV-SHARED-001`）会被永久拒绝；对无 campaignId 的迁移遗留行保持保守匹配，避免放宽同 Campaign 去重。
5. 已知语义边界：两个不同作用域的并发批次可能都以读取时的 `head.version + 1` 作为各自文档的**信息性版本标签**；该字段不参与任何 CAS、权限或恢复判定，`head.version` 本身由 SQL 表达式在每批中精确递增（INC-06 已断言）。
6. **保留**：
   - GM Persona 全局权威、独立 revision、跨会话持久化和 `noa_v3_tx` 幂等命名空间；
   - owner 全局 `noa_v3_head.version` 的单调性（INC-06 断言每次提交 +1）；
   - 迁移/回滚/权限维护的全局 head CAS 围栏；
   - 所有 schema、表、索引、事务表和 CAS 约束；无迁移、无新表、无降级一致性。

### 5.2 为什么这不是“关闭 CAS”

- 失败条件仍然存在，只是从“owner 任意写入”收紧为“**本权威域**在读取后被改动”。
- 同世界线/同 Persona 的并发仍被拒绝，且冲突类型更准确。
- 全局 head 仍递增，迁移与冻结围栏仍以 head 版本为依据。

### 5.3 回归测试

- 新增 `tests/noa-incident-001-concurrency.test.ts`：13 个场景，覆盖用户列出的全部 7 个并发场景与 4 个共享 Persona 场景，另加幂等重试与共享 eventId 场景。
- 全量 `node --test tests/*.test.ts`：**272/272 PASS**，0 跳过（Gate 内执行）。
- typecheck：`{"ok":true,"localErrors":0,"baselineErrors":6}`。

---

## 6. 正式环境恢复方案（需 NOA 另行批准，W 不执行）

1. **保持现状**：在批准前继续暂停非必要生产写入；不重置 RNG、不删除 tx/回执、不关闭 CAS、不建替代实例。
2. **部署前核对**（只读）：取 `noa_v3_head.version`、FADING-STARS/wl-main 的 `revision=137 / memory_revision=108 / rng_cursor=26`、`noa_v3_rng` 失败键是否存在、`noa_v3_tx` 原幂等键是否存在、Persona revision、frozen 标记。
3. **部署与隔离验证**：先部署到本地/隔离 QA 环境，跑本报告 13 个场景与 Gate；确认无 `concurrent_write` 误报后，再由 NOA 决定正式部署。
4. **恢复写入**：按 Campaign 逐个恢复，先 FADING-STARS 单次 runtime_execute，再逐步放开 GODS 等 Campaign；监控 `concurrent_write` 比例、`noa_v3_cas_guard` 残留行数和 head 递增速率。
5. **既有幂等键处理**：
   - 先用 `event_receipt` 以**原幂等键**查询；若已有回执，直接读取结果，不重放。
   - 若无回执（本次故障表现），从 `session_bootstrap` **重新读取** `expectedRevision`，再以**原幂等键**提交原载荷；不得复用故障期间缓存的旧 revision。
   - 重放后再次用原键查询：应返回 `duplicate=true`，且 revision/rng_cursor 不再二次推进。
6. **RNG 连续性验证**：
   - 故障前后均不得 `runtime_init` 或改写 seed/cursor；
   - FADING-STARS 单次成功检定后期望 cursor `26 → 27`、revision `137 → 138`，骰值由固定 seed+cursor 确定性产生；
   - 若发现已有 `noa_v3_rng` 行或回执，则只做幂等回放，不重新检定。
7. **Persona 验证**：部署前后 `persona_load` 比较 revision 与核心分片，确认跨 Campaign 更新未被任何世界线恢复覆盖；如发现 revision 落后，走既有授权迁移/回滚流程，不用普通 `persona_update` 回写历史。

---

## 7. 交给 NOA 独立评审 / GO-NO-GO 的未决项

- 生产 GODS 写入日志与本次 FADING-STARS 失败时间线的因果关联尚未取得。
- 报告生成时未做生产部署、未接触正式 D1/MCP、未合并 main、未推送远端；最终推送状态见 §8.6。
- 修复分支基于正式部署基线 `5c03401`；若 NOA 选择把它与未部署的 `hotfix/campaign-create` 合并，需要另行评审合并顺序与回归范围。

---

### Gate 证据

- `NOA_GATE_COMMIT=be9ec956324fa4f7a837eb2b598d296eeabf6acb NOA_GATE_TIMEOUT_MS=1800000 npm run test:gate`：**ok=true**，GATE_EXIT=0。
- 测试 **272/272 PASS**，0 失败、0 跳过；smoke/build/boundary/typecheck 全部 true；`worktreeDirty=false`，`commitMatch=true`。
- `reports/local-gate.json`：commit `be9ec956…`，`reports/source-manifest.json`：178 文件，根哈希 `ffadc0a5131fce09724d3be5b461ef7e407b553146cca92eb62222b4fa1f9248`。
- 本地 Worker 包（仅验证产物，未部署）：`apps/sites/dist/server/index.js` 656,486 字节，SHA-256 `fe23a27cfd0eaa17cfd1d032a5efb0f4a7dfd188daf870a792bfb0623f1343a4`。
- 日志：`reports/noa-incident-001-gate.log`；此前修复初版的 270/270 全量记录在 `reports/noa-incident-001-full-test.log`。
- 注意：第一次 Gate 因把 `--commit` 写成短 SHA 导致 `commitMatch=false`（其余检查全通过），已用完整 SHA 重跑并替换为上面的有效证据。

---

## 8. NOA-INCIDENT-001A｜独立评审 HOLD 整改

裁决要求：根因、域级 CAS 方向与交付一致性通过，但不批准当时版本生产部署。以下整改均在现有 `incident/noa-incident-001` 分支完成，源码提交 `77b55d860d12c0d5ec1c6547326494e088680f92`。

### 8.1 Authority 原子围栏

- `writableAuthority()` 现在读取并返回 `(target, frozen, v3_generation, updated_at)` 快照；新增 `authorityFenceStatement()` 在**同一 D1 batch** 内断言 `target='v3'`、`frozen=0`、generation 与 updated_at 仍等于请求读取时的值。
- 九条普通业务写入路径（event/state commit、checkpoint publish/restore、runtime_execute/init、persona_update、memory record/revise、todo_status）全部把该围栏作为 batch 第一条断言，与既有域级 CAS、head 单调递增并列。
- CHECK 失败时通过 `authorityChanged()` 区分权威状态竞态与作用域竞态：权威变化返回 `authority_state_conflict`，否则维持原 `revision_conflict` / `concurrent_write` 语义。
- **未恢复** owner-global `head.version` 作为普通业务 CAS；head 仅继续作为全局 Storage Revision 与迁移/冻结围栏。初始化、解冻、回滚、Persona 迁移维护路径均未改动。
- INC-14/15/16 分别以冻结、generation 变化、target 切换的确定性交错验证：请求在预检后、提交前发生权威变化时整批拒绝，revision/RNG cursor 不推进，无回执、无 guard 残留。

### 8.2 Event ID 完整隔离

- `eventReceiptV3()` 四个候选查询（event_id、scoped key、legacy key、receipt_id）全部在 SQL 层加入 `json_extract(body,'$.receipt.campaignId')=?`，不再先 `LIMIT 1` 再在 JS 中过滤 Campaign；保留解码后的二次作用域校验。
- INC-13 扩展为：GODS 与 FADING-STARS 使用同一 `EV-SHARED-001` 后，双方都能用原 eventId 查到各自回执，且 `idempotencyKey` 分别正确；同 Campaign 重复 eventId 仍返回 `event_exists`。

### 8.3 Persona ABA 验证

- `persona-migration.js` 回滚确实恢复 `previousDoc` 及旧 revision，因此独立评审要求验证与在途 `persona_update` 的交错。
- 验证结果：**未发现需要额外代码改动的缺陷**。回滚仍保留全局 head CAS；`persona_update` 既使用 Persona 独立 revision CAS，又推进 head，并在本轮新增 Authority 原子围栏。三者组合足以覆盖：
  - INC-20：更新读取后、迁移 apply 提交前暂停；apply 成功后更新以 `revision_conflict` 拒绝，迁移结果不被覆盖。
  - INC-21：更新读取后、rollback 提交前暂停；rollback 成功后更新以 `revision_conflict` 拒绝，旧 revision 不被在途更新污染。
  - INC-22：rollback 读取后暂停；在途 update 成功后 rollback 以 `rollback_conflict`/`concurrent_write` 拒绝，成功更新不被历史快照覆盖。
- 三个用例均断言无业务回执残留与 guard 行残留；全局 Persona 权威、独立 revision、跨 Campaign 持久化语义未改变。

### 8.4 Checkpoint 原子性与作用域

- `checkpointV3()` 增加 owner+id 维度的预检与 batch 内 guard：若 checkpoint ID 已属于其他 Campaign/世界线，返回 `scope_mismatch`，不再用 `INSERT OR REPLACE` 覆盖异地作用域。
- 同 Campaign/世界线、同 ID 的并发发布幂等：最终 checkpoint/meta/tx 各仅 1 行；后续同键重放返回 `duplicate=true`。
- INC-17/18/19 覆盖跨作用域同 ID 拒绝、同作用域同 ID 幂等，以及冻结权威下 checkpoint 拒绝后无任何部分写入。

### 8.5 补充 Gate 证据

- 源码/Gate 锁定提交：`77b55d860d12c0d5ec1c6547326494e088680f92`。
- `NOA_GATE_COMMIT=77b55d860d12c0d5ec1c6547326494e088680f92 NOA_GATE_TIMEOUT_MS=1800000 npm run test:gate`：**ok=true**，GATE_EXIT=0。
- 测试 **281/281 PASS**，0 失败、0 跳过；smoke/build/boundary/typecheck 全部 true；`worktreeDirty=false`，`commitMatch=true`。
- 专项回归 **22/22 PASS**（原 INC-01～13 全部保留，新增 INC-14～22）：`reports/noa-incident-001a-post-fix-concurrency.log`。
- `reports/local-gate.json`：commit `77b55d8…`；`reports/source-manifest.json`：178 文件，根哈希 `b5d4949ced7d952e1ab500108fdfd25e5c26e36285e2d33efcecfc7da2562f07`。
- 本地 Worker 包（仅验证产物，未部署）：`apps/sites/dist/server/index.js` 660,251 字节，SHA-256 `2351cb1c6a73d6b5258fbb9ea658b3658218f0a7bf88b40effaa002dcd842a0d`。
- 日志：`reports/noa-incident-001a-gate.log`。

### 8.6 远端 handoff

- 整改提交与全部证据推送至 `incident/noa-incident-001`，交由 NOA 独立评审。
- 本轮不合并 main、不部署生产、不操作正式 D1、不执行正式存档恢复；待 NOA 独立 GO 后再进入 Sites 发布与正式业务恢复。
- 本次事故修复与 V4 Action 架构开发分开交付。

---

## 9. NOA-INCIDENT-001B｜收口整改

独立复核通过 Authority 原子围栏、Event ID 完整隔离、Checkpoint 跨域隔离及 Gate 一致性；本轮只处理两项剩余验收缺口，源码提交 `d184fe4341ec0dd0485d55ed92bbe11b22c9897e`。原有 INC-01～22 全部保留，新增 INC-23～25。

### 9.1 Checkpoint 真正的并发幂等

- 根因：`checkpointV3()` 的 `priorTx()` 预检发生在读取 head 之前；两个同作用域请求都可能在预检通过后、任一提交前通过。原实现对 checkpoint/meta/tx 使用 `INSERT OR REPLACE`，后提交者在 batch 内只校验作用域与 revision 三元组，**没有校验该 ID 是否已被并发请求发布**，因此可以整行覆盖先提交者的 checkpoint、meta、chunk 与回执。
- 修复：在同一 D1 batch 内新增发布唯一性 guard——`(noa_v3_checkpoint, noa_v3_checkpoint_meta, noa_v3_tx)` 中该 owner+id / 幂等键均须不存在；三条写语句由 `INSERT OR REPLACE` 改为 `INSERT`，使覆盖在物理上不可能。
- guard 失败时重新读取 `priorTx()`：同指纹请求返回**原始结果 + `duplicate=true`**；不同指纹返回 `idempotency_conflict`，不产生任何部分写入。跨作用域仍优先返回 `scope_mismatch`。
- INC-23：同作用域、同 ID、同 fingerprint 的确定性交错——后完成者返回先完成者的 `checkpointId/stateHash/memoryHash/label/at` 且 `duplicate=true`；完整快照比对证明 checkpoint 行、meta、chunk、回执与指纹均未被二次发布覆盖，tx 仍仅 1 行，guard 无残留。
- INC-24：同作用域、同 ID、**不同 label（不同 fingerprint）**的确定性交错——后完成者返回 `idempotency_conflict`；完整快照比对证明已提交的 checkpoint/meta/chunk/回执逐字段不变；后续原指纹重放返回 `duplicate=true`，异指纹重放仍被拒绝。
- 变异验证：把源码临时恢复为整改前版本后，INC-23/24/25 三项全部失败（`reports/noa-incident-001b-mutation.log`），证明新增断言确实覆盖本次缺口。

### 9.2 Persona 完整 ABA

- 根因：`personaCasStatement()` 仅断言 Persona 对外 `revision`。迁移 apply 把 revision 从 N 推进到 M，rollback 恢复 `previousDoc` 并把 revision 还原为 N；在 apply 前暂停的 `persona_update(expectedRevision=N)` 恢复后仍满足 CAS，可用旧并发令牌提交。
- 修复：复用既有 `noa_v3_doc.version`（每次权威 Persona 写入都由 `putDocStatement()` 单调推进，apply/rollback 均如此）作为**独立的存储并发令牌**，在同一 batch 内同时断言 `(revision=N 且 version=V)`。`persona_update` 读取 Persona 文档时一并捕获 V。无 schema 变更、无迁移、无 owner-global head CAS；对外 Persona revision 与全局权威语义不变。
- INC-25：暂停 `revision=N` 的 `persona_update` → 完整执行 migration apply → 完整执行 rollback（revision 回到 N，存储 version 由 `v0` 递增到 `v2`）→ 恢复在途更新。断言：存储令牌确实单向推进、对外 revision 回到 N、在途更新被 `revision_conflict` 拒绝、人格风格保持基线、无回执、无 guard 残留。

### 9.3 Gate 证据

- 最终 Gate 锁定提交：`eacd12ca12a07ab789fb6e10b4ed3a3acd4597b7`（业务源码在 `d184fe4341ec0dd0485d55ed92bbe11b22c9897e` 已锁定，其后仅调整一处既有测试的 SQL 文本匹配器，见下）。
- `NOA_GATE_COMMIT=eacd12ca12a07ab789fb6e10b4ed3a3acd4597b7 NOA_GATE_TIMEOUT_MS=1800000 npm run test:gate`：**ok=true**，GATE_EXIT=0。
- 测试 **284/284 PASS**，0 失败、0 跳过；smoke/build/boundary/typecheck 全部 true；`worktreeDirty=false`，`commitMatch=true`。
- 专项回归 **25/25 PASS**（原 INC-01～22 全部保留，新增 INC-23～25）：`reports/noa-incident-001b-post-fix-concurrency.log`；变异对照 `reports/noa-incident-001b-mutation.log`。
- `reports/local-gate.json`：`commit=eacd12c…`；`reports/source-manifest.json`：178 文件，根哈希 `3091802c5f01ee2f3b0a961c4e8d1b918219577151433a0b5b1bfd93720726d8`。
- 本地 Worker 包（仅验证产物，未部署）：`apps/sites/dist/server/index.js` 661,890 字节，SHA-256 `a8cccddd23de102a930cfdb4a644d56756673f2874f8112e2a11b52d0b31fe5e`。
- 日志：`reports/noa-incident-001b-gate.log`。
- 过程说明：首次以 `d184fe4` 运行 Gate 时 283/284，唯一失败为既有测试 `P0-3: checkpoint CAS rejects interleaved writes and publishes atomically`——该测试的 batch 交错钩子硬编码匹配 `INSERT OR REPLACE INTO noa_v3_checkpoint`，本次把该语句改为普通 `INSERT` 后钩子不再触发。仅将该匹配器改为同时接受两种 SQL 文本，测试语义（交错写入必须被 CAS 原子拒绝）未变；随后以完整提交哈希重跑 Gate 全绿。未修改业务源码以适配测试。

### 9.4 约束确认

- 只处理 Checkpoint 真幂等与 Persona 完整 ABA 两项；未引入 V4 Action，未改 schema，未新增迁移。
- 未恢复 owner-global `head.version` 作为普通业务 CAS；Persona 对外 revision 与全局权威语义不变。
- 未合并 main、未部署生产、未操作正式 D1、未执行正式存档恢复；提交 NOA 独立复核后再决定 GO。

---

## 10. NOA-INCIDENT-001C｜快照读取窗口闭环与生产发布裁决提交

独立复核关闭 Checkpoint 整改、通过 Persona 双令牌 CAS 与 INC-25 变异验证，仅指出 `personaUpdateV3` 分两次读取 Persona 正文与 `noa_v3_doc.version`。本轮只闭合该窗口，源码提交 `bb10988762c74e6756643e90cb6ff0b7ea80347d`。

### 10.1 单次行快照

- 新增 `readDocSnapshot()`：一次 `SELECT body,digest,version FROM noa_v3_doc WHERE owner_id=? AND family=? AND slot=?` 同时取得正文、摘要与存储版本；`readDoc()` 改为委托该辅助函数，对全部既有调用方的返回值不变。
- 完整性校验完全保留：内联正文仍校验 `hashText(body)===digest`；分片正文仍读取 `noa_v3_doc_chunk`、校验分片存在性与 `hashText(joined)===digest`；`mergeTodoOverrides()` 仍按原逻辑执行。
- `personaUpdateV3()` 改用 `snapshot.value` / `snapshot.version`，删除原来独立的 `SELECT version` 读取。双令牌 CAS 的语义不变：同批断言对外 revision 与 `noa_v3_doc.version`。无 schema 变更、无迁移、无 owner-global CAS、未改迁移语义。

### 10.2 INC-26 确定性交错

- 在 Persona 正文/摘要/版本快照读取后暂停请求，随后完整执行 `persona_migration` apply 与 rollback，使对外 revision 回到 N、存储 version 由 `v0` 单调推进到 `v2`，再恢复请求。
- 断言：请求不能以"旧正文 + 刷新后的令牌"提交——返回 `revision_conflict`，人格风格与 revision 保持基线，无业务回执，无 guard 残留。
- 变异对照：将源码临时恢复为本轮整改前版本（正文与版本分两次读）后，INC-26 **失败且实际错误地提交了** `旧正文风格`（revision 变为 2）；恢复修复后通过。证据见 `reports/noa-incident-001c-mutation.log`。
- 专项回归 **26/26 PASS**（原 INC-01～25 全部保留）：`reports/noa-incident-001c-post-fix-concurrency.log`。

### 10.3 Gate 证据

- Gate 锁定提交：`bb10988762c74e6756643e90cb6ff0b7ea80347d`。
- `NOA_GATE_COMMIT=bb10988762c74e6756643e90cb6ff0b7ea80347d NOA_GATE_TIMEOUT_MS=1800000 npm run test:gate`：**ok=true**，GATE_EXIT=0。
- 测试 **285/285 PASS**，0 失败、0 跳过；smoke/build/boundary/typecheck 全部 true；`worktreeDirty=false`、`commitMatch=true`。
- `reports/local-gate.json`：`commit=bb10988…`；`reports/source-manifest.json`：178 文件，根哈希 `ea03805bbab0769a7cb9a641e81f7a917585f6b66b63359a39f8a769d73687a0`。
- 本地 Worker 包（仅验证产物，未部署）：`apps/sites/dist/server/index.js` 661,892 字节，SHA-256 `080828d0d7f055517cabd8b8214c70b6495dd1af3d6e4a1363649d15d483e7dc`。
- 日志：`reports/noa-incident-001c-gate.log`；专项 `reports/noa-incident-001c-post-fix-concurrency.log`；变异 `reports/noa-incident-001c-mutation.log`。

### 10.4 生产发布裁决提交

**工程结论：证据链闭合，建议 NOA 裁决 GO，但正式部署与业务恢复仍由 NOA/Sites 执行，W 不实施。**

- 发布内容：`incident/noa-incident-001@bb10988762c74e6756643e90cb6ff0b7ea80347d`，包含域级 CAS、Authority 原子围栏、Event ID 完整隔离、Checkpoint 真幂等与跨域隔离、Persona 双令牌 CAS 及单次行快照。无 schema 变更、无迁移、无 V4 Action、无 owner-global 业务 CAS 回退。
- 发布对象必须与上述清单根哈希 `ea03805b…` 与 Worker SHA `080828d0…` 一致；哈希不符则不得发布。
- GO 前置条件：NOA 完成独立业务验收；Sites 按既有发布流程在隔离环境先行验证；冻结/迁移维护路径不得与普通写入并发交错。
- 正式恢复方法沿用第 6 节：按原幂等键查回执，确认无重复执行后重读 `expectedRevision` 重试；逐 Campaign 校验 State/RNG cursor（`26→27`）与 `137→138` 的连续性；Persona 以独立 revision 与本次锁定的存储 version 双令牌核对；不重置、不跳过、不重新初始化 RNG，不删除事务/幂等/回执记录。
- 本轮未合并 main、未部署生产、未操作正式 D1/MCP、未执行正式存档恢复。裁决 GO 后再进入 Sites 发布与正式业务恢复；事故修复与 V4 Action 架构开发继续分开交付。
