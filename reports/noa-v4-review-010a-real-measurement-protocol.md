# NOA-V4-REVIEW-010A 性能专项纠偏：真实 INFRA-001 测量协议

状态：**PERFORMANCE NOT PROVEN 已接受**。源码候选版本冻结，本阶段不再继续优化内核。所有结论以真实 INFRA-001、真人 GODS 操作为准；本地合成负载与门禁结果不再作为性能收益证据。

---

## 1. 冻结范围与版本锚点

| 角色 | 源码提交 | 证据提交 | 用途 |
|---|---|---|---|
| Before（010A 前） | `e61ce490bb860f5283d7009e14e9ae7177dd1943` | `4057cbb015a8001b30cd31fb01b5c9fe07b7bb03` | REVIEW-009C 后、未做 010A 热路径优化的基线 |
| After（候选） | `f80c84e42f05b258158a83ec4ced000329654c0c` | `9caf4f7fb38320cd2957608c471baf70b2919cad` | 010A 热路径优化候选，保留不回退 |

- 本地 `feature/noa-v4-isolation` HEAD 仍为 `9caf4f7fb38320cd2957608c471baf70b2919cad`，未新增源码提交。
- 本次 `git ls-remote` 因 `schannel: server closed abruptly` 失败；这不改变本地候选版本，也不代表远端已变更。上次成功推送后远端 HEAD 已核实为上述提交。
- 工作树中仅有门禁运行生成的本地报告漂移：`reports/local-gate.json`、`reports/performance.json`、`reports/source-manifest.json`、`reports/v21-scale.json`。未提交、不纳入候选。
- 不合并 main、不部署生产、不迁移存档、不改 GODS 业务资产、不改 V3 内核 / Action SDK / UI Bridge / schema。

---

## 2. 本阶段不做的事

1. 不再根据本地 `node:sqlite` 合成负载继续调内核。
2. 不用 SQL 次数、prepare 次数、门禁通过数、Worker/WASM 哈希代替性能收益。
3. 不在未定位真人主要瓶颈前实施新的针对性优化。
4. 不修改真实试玩存档；测量必须使用隔离 worldline 或可回滚快照。
5. 不新增通用性能框架、不重构架构、不扩大测试基础设施。

---

## 3. 必须由 Sites / NOA 提供的前置输入

### 3.1 Sites

- 两个 INFRA-001 隔离部署，配置、D1 区域、Worker 版本、资源绑定完全一致，仅功能源码不同：
  - `INFRA-001-BEFORE` → `e61ce49`（证据 `4057cbb`）
  - `INFRA-001-AFTER` → `f80c84e`（证据 `9caf4f7`）
- 每个部署的：URL、部署 ID、实际 commit、Worker 哈希、WASM 哈希、`NOA_MCP_APP_RESOURCE_URI`、D1 实例标识、日志/trace 导出方式。
- 确认 `NOA_ACTION_PROFILE` 仅在隔离环境启用，并给出 profile sink 的读取/导出格式。
- 若需要 Worker 内部分段 before/after：**当前 profile hook 只存在于候选 `f80c84e`，基线 `e61ce49` 没有。** 需二选一：
  - A. Sites 部署一个“仅回移 timing hook、不含 010A 优化”的 baseline-instrumented 构建，并单独记录 commit；或
  - B. 接受 before/after 只能比较 E2E、平台/网络与 Worker 粗粒度耗时，不能比较 Worker 内部细分。
- 回滚路径保持 v30 可用。

### 3.2 NOA

- 当前合法的 GODS Action 清单，不得使用已退役的 `gods.match.resolve/v1`：
  - BP Action：`actionId`、合法 `params`、对应 `surface`、配置版本/摘要。
  - 完整比赛结算 Action：`actionId`、合法 `params`、对应 `surface`、配置版本/摘要。
  - 连续操作序列：可执行顺序、每步 `params`、幂等键生成规则。
- 隔离用 Campaign / Worldline ID、起始 revision、RNG seed/cursor 预期、允许的 actorId。
- 真人操作者、操作脚本（固定点击路径）、随机化 A/B 顺序安排。
- 禁止直接操作当前试玩存档。

### 3.3 用户 / 真人宿主

- 在真实 ChatGPT 宿主中点击，不使用内部脚本替代真人点击。
- 允许导出浏览器 Performance trace / 网络时间线，或按第 4 节记录 `performance.now()` 标记。
- 每个样本记录操作者、会话标识（脱敏）、是否冷启动、是否失败重试。

---

## 4. 真实负载定义

| 编号 | 负载 | 定义 | 采样要求 |
|---|---|---|---|
| W1 | GODS BP | 单个真实 BP Action，从按钮点击到 UI 恢复可操作 | Hot ≥ 200；Cold ≥ 20 |
| W2 | 比赛结算 | 当前真实 GODS 完整结算 Program，一次权威结算 | Hot ≥ 200；Cold ≥ 20 |
| W3 | 连续 Action | 同一 worldline 连续 20 个合法 Action；每步独立 idempotencyKey 与 expectedRevision | ≥ 20 条序列/变体，即 ≥ 400 个 Action 样本 |

- Hot：同一 isolate 已完成 ≥5 次预热 Action 后测量；预热使用独立 worldline，不与测量样本共用状态。
- Cold：新 isolate / 部署后首次 `action_execute`，包含 QuickJS WASM 实例化；每次冷样本使用新 isolate 或已确认的冷启动条件。
- Cold 若因隔离环境成本无法达到 20 次，最低 10 次，并明确标注：不报告冷启动 P99，不外推稳定性。
- A/B 顺序随机化或 A/B/B/A 交替，避免操作者学习效应污染对照。
- 每个 workload 的每变体每阶段都必须记录样本数 `n`；`n < 100` 时不得报告 P99。

---

## 4.1 时间轴：从点击到 UI 可操作

所有时间点使用同一时钟口径。优先使用浏览器 `performance.now()` / trace 时间戳；Worker 内部使用现有 opt-in profile。

| 标记 | 含义 | 责任方 |
|---|---|---|
| `t0_click` | 用户在真实宿主点击 Action 按钮（`pointerdown` 或宿主点击事件） | NOA / 用户 |
| `t1_bridge_submit` | 资产 JS 调用 `noa.submit()` / Bridge submit 入口 | NOA 资产 |
| `t2_platform_handoff` | `callServerTool` 请求交给平台，Bridge 交出请求 | Sites / 宿主 |
| `t3_platform_send` | 平台实际发出请求（浏览器 Network / 宿主 trace 可见时） | Sites / 宿主 |
| `t4_worker_enter` | MCP `tools/call action_execute` 到达 Worker | Sites |
| `t5_worker_exit` | Worker 完成响应序列化 | Sites |
| `t6_host_response` | 平台响应回到宿主 / Bridge | Sites / 宿主 |
| `t7_projection` | `noa.onUpdate` 收到权威投影 | Sites / NOA |
| `t8_ui_actionable` | DOM 更新完成，按钮重新可点击、无 pending 态 | NOA 资产 / 用户 |

派生区间：

- `E2E = t8 - t0`（主验收指标）
- `user_to_bridge = t1 - t0`
- `bridge_to_platform = t3 - t1`
  - 若平台不暴露 send 时间，则记 `null`，不得用 Worker 入口时间倒推。
- `platform_to_worker = t4 - t3`
- `worker_total = t5 - t4`
- `worker_to_host = t6 - t5`
- `host_to_ui = t8 - t6`
- `worker_total` 再按第 4.2 节拆分。

无法取得的标记必须写 `null` 和原因；不得插值、不得用本地耗时补齐。

### 4.2 Worker 内部分段（现有 opt-in profile）

候选 `f80c84e` 已有 profile sink，标签如下；基线如需同粒度，按 §3.1 处理：

- `validation`
- `authorityCheck`
- `idempotencyCheck`
- `configLoad`
- `dependentReads`，其下包含 `uiAssetLoad`、`programLoad`、`revisionRead`、`stateRebuild`
- `programTotal`，其下包含 `quickjsLoad`、`runtimeContext`、`hostBindings`、`programEvalAndExecution`、`vmOutputValidation`、`vmTeardown`
- `programOutputGuard`
- `effectsApply`
- `projectionAndResponseBuild`
- `stateDiffStage`
- `d1Commit`
- `responseFinalize`

冷启动单独标注 `firstActionInIsolate=true`；热路径要求同一 isolate 预热至少 5 次后再采样，预热必须与被测 worldline 分离。

---

## 5. 真实业务负载与采样规则

| 编号 | 负载 | 采样方式 | 最低样本量（每个版本、每种冷/热） |
|---|---|---|---:|
| W1 | 真实 GODS BP Action，从真人 UI 点击触发 | 单步 E2E | 热 ≥200，冷 ≥20 |
| W2 | 真实 GODS 比赛结算 Action，从真人 UI 点击触发 | 单步 E2E | 热 ≥200，冷 ≥20 |
| W3 | 连续 Action 操作 | 同一 worldline 上 20 步序列 | ≥20 序列/版本，即 ≥400 Action |

补充规则：

- 顺序随机化 `BEFORE / AFTER / AFTER / BEFORE`，抵消操作者学习效应。
- 每个单步样本使用独立 worldline 或快照恢复，使 `expectedRevision`、RNG cursor、配置版本一致。
- W3 两个版本从相同起始快照开始，记录每步和整序列总耗时。
- 若冷启动样本不足 100，不报告 P99，只报告 n、min、max、mean、P50、P95 并注明冷样本不足。
- 热路径 n<100 时不出 P99；目标 n≥200。

---

## 6. 证据格式

每次点击写一条 JSONL，文件建议放在 `reports/infra001-perf/<run_id>.jsonl`。字段：

```json
{
  "runId": "INFRA001-20261213-A",
  "variant": "before|after|before-instrumented",
  "sourceCommit": "full sha",
  "evidenceCommit": "full sha",
  "deploymentId": "...",
  "environment": "INFRA-001",
  "workload": "W1|W2|W3",
  "phase": "cold|hot",
  "sampleIndex": 1,
  "sequenceIndex": null,
  "operatorId": "pseudonym",
  "actionId": "...",
  "idempotencyKeyHash": "sha256",
  "campaignId": "...",
  "worldlineId": "...",
  "expectedRevision": 0,
  "actualRevision": 1,
  "rngCursorBefore": 0,
  "rngCursorAfter": 0,
  "responseBytes": 0,
  "success": true,
  "errorCode": null,
  "duplicate": false,
  "timestampsMs": {
    "t0UserClick": 0,
    "t1BridgeSubmit": 0,
    "t2PlatformHandoff": 0,
    "t3PlatformSend": null,
    "t4McpToolEntry": 0,
    "t5WorkerDone": 0,
    "t6HostResponse": 0,
    "t7ProjectionUpdate": 0,
    "t8UiActionable": 0
  },
  "intervalsMs": {
    "userToBridge": 0,
    "bridgeToPlatform": 0,
    "platformSend": null,
    "transportToWorker": 0,
    "workerTotal": 0,
    "workerToHost": 0,
    "hostToProjection": 0,
    "projectionToActionable": 0,
    "endToEnd": 0
  },
  "workerProfileMs": {},
  "dbCalls": null,
  "traceRef": "devtools trace / log id"
}
```

`null` 表示该观测点在当前平台不可得，必须保留字段并说明原因，不得用估算值填充。

汇总必须按 `workload × variant × phase` 输出：

- `n`、`successRate`、`errorCodes`
- E2E 与每个可用 interval 的 `P50 / P95 / P99 / mean / min / max`
- `responseBytes`、`dbCalls`
- 占比表：每个 interval 占 E2E 的比例
- 一致性校验：CAS 冲突数、幂等重放数、RNG cursor 增量、最终 revision、最终 state hash / asset digest

---

## 7. 决策规则

主指标：**E2E `t0UserClick → t8UiActionable` 的 P50 与 P95**。

候选只有在以下条件全部满足时才算“真人操作实际变快”：

1. W1、W2 的 E2E P50 与 P95 均无上升。
2. 至少一个主负载（W1 或 W2）E2E P50 或 P95 改善 ≥10%；其余负载 P95 上升不超过 5%。
3. W3 整序列 E2E P50/P95 不劣化，单步 P95 上升不超过 5%。
4. 成功率不下降，无新增错误码。
5. 权威一致性无退化：相同命令流最终 revision、RNG cursor、state hash、receipt/asset digest 与基线一致；CAS 与幂等行为符合原语义。
6. 若占比最高的实际瓶颈在平台传输、Bridge/宿主或 UI 刷新，则本阶段不调整内核；即使 Worker 微基准更好，也不宣称性能达标。

阈值 `10% / 5%` 为默认预注册规则；Sites/NOA 若另有书面阈值，以书面确认为准，但必须在采样开始前确定，不得事后调整。

---

## 8. 当前阻塞项与下一步

阻塞，等待外部输入：

- [ ] Sites 提供 `INFRA-001-BEFORE` / `INFRA-001-AFTER` 两个隔离部署与 trace 导出。
- [ ] Sites / NOA 确认是否允许 baseline-instrumented 构建以获得 Worker 内部分段对照。
- [ ] NOA 提供当前合法 GODS BP / 比赛结算 Action ID、params、隔离 campaign/worldline 与起始快照。
- [ ] NOA 安排真人操作与顺序随机化。
- [ ] 上述数据到齐后，先做瓶颈占比分析，再决定是否实施任何针对性优化。

在这些输入到位前，W 侧只保留候选版本与本协议，不修改源码、不新增优化提交。
