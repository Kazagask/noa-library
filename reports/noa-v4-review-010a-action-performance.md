# NOA-V4-REVIEW-010A Action 性能优化报告

## 结论

本地端到端测量通过。优化作用于 `action_execute` 的权威路径本身，而不是前端轮询/刷新。

- 轻量 Action Worker 端 P95：`6.25ms → 5.63ms`，远低于 `200ms` 目标。
- 结算等效负载 Worker 端 P95：`5.26ms → 5.19ms`，远低于 `500ms` 目标。
- 单次 `action_execute` 读取调用：`17 → 13`；SQL prepare：`34/35 → 30/31`。
- `noa_authority_pointer` 读取：`3 → 1`；`noa_v3_index` 读取：`4 → 2`。事务内语句结构不变。
- 权威事务仍为每 Action 一次 `db.batch`；CAS、幂等、RNG 游标、Campaign/Worldline 隔离和回执绑定保持不变。
- 冷启动仍由一次性 QuickJS WASM 模块加载主导（约 18–19ms），不把它误报为业务 Action 耗时优化。

生产继续 HOLD。Sites 应独立部署到 INFRA-001；真人 ChatGPT 宿主点击与 GODS 业务验收不在本次本地基准内。

## 基线与范围

- 功能基线：`e61ce490bb860f5283d7009e14e9ae7177dd1943`。
- 优化提交：`f80c84e42f05b258158a83ec4ced000329654c0c`。
- 分支：`feature/noa-v4-isolation`。
- 基准脚本：`scripts/noa-v4-review-010a-action-perf.mjs`。
- 原始结果：`reports/noa-v4-review-010a-baseline.json`、`reports/noa-v4-review-010a-optimized.json`。
- 环境：Node `v22.22.2`，`D1Sqlite(node:sqlite)`，真实 `worker.fetch` MCP JSON-RPC `tools/call`。

工作负载使用隔离的 `PERF010A / wl-perf` Campaign 和合成 Program：

- 轻量：0 RNG draw、1 effect、读取 `extension.perf.count`。
- 结算等效：16 RNG draws、31 effects、160 个 dense state components + 31 个 perf 组件；用于模拟完整结算的权威读写压力。
- 未读取或修改 GODS 业务资产，未操作当前试玩存档，未复活已退役的 `gods.match.resolve/v1` 原生规则。

## 归因结果

### 端到端（24 次热路径采样）

| 指标 | 轻量 before | 轻量 after | 结算等效 before | 结算等效 after |
|---|---:|---:|---:|---:|
| P50 | 3.74ms | 4.01ms | 4.57ms | 4.66ms |
| P95 | 6.25ms | 5.63ms | 5.26ms | 5.19ms |
| 平均响应大小 | 8359 B | 8361 B | 27782 B | 27784 B |
| SQL prepare / 次 | 34.0 | 30.0 | 35.0 | 31.0 |
| 只读 SQL / 次 | 17.0 | 13.0 | 17.0 | 13.0 |
| 事务 / 次 | 1 | 1 | 1 | 1 |
| 事务内语句 / 次 | 17 | 17 | 18 | 18 |

P50 在轻量场景出现约 0.27ms 波动；P95 下降。样本量 24 在本地 `node:sqlite` 上足够暴露结构变化，但不能替代 Cloudflare D1 的真实网络与隔离环境测量。

### 冷启动（首次调用，单次）

| 指标 | before | after |
|---|---:|---:|
| 端到端 | 33.91ms | 36.49ms |
| `quickjsLoad` | 17.63ms | 19.35ms |
| `runtimeContext` | 2.43ms | 2.35ms |
| `hostBindings` | 4.52ms | 4.62ms |
| `programEvalAndExecution` | 2.52ms | 2.55ms |
| `d1Commit` | 2.26ms | 2.69ms |

冷启动差异来自一次性 QuickJS 模块初始化抖动；业务路径和事务语句没有结构性增长。QuickJS module 在进程内已缓存，之后为热路径。

### 热路径分段均值

| 分段 | 轻量 before → after | 结算等效 before → after |
|---|---:|---:|
| authorityCheck | 0.028 → 0.008ms | 0.022 → 0.007ms |
| idempotencyCheck | 0.036 → 0.045ms | 0.028 → 0.047ms |
| configLoad | 0.078 → 0.078ms | 0.071 → 0.074ms |
| dependentReads（并发读整体） | n/a → 0.612ms | n/a → 0.579ms |
| programTotal | 0.606 → 0.618ms | 1.315 → 1.214ms |
| programEvalAndExecution | 0.209 → 0.206ms | 0.992 → 0.887ms |
| effectsApply | 0.151 → 0.153ms | 0.196 → 0.200ms |
| projectionAndResponseBuild | 0.131 → 0.128ms | 0.215 → 0.206ms |
| stateDiffStage | 0.515 → 0.531ms | 0.506 → 0.616ms |
| d1Commit | 1.418 → 1.355ms | 1.218 → 1.241ms |

`dependentReads` 是新增的整体分段；before 的对应工作分散在 `uiAssetLoad`、`programLoad`、`revisionRead`、`stateRebuild` 四个串行分段中。因本地 SQLite 调用基本同步，并发收益受限；在真实 D1 上这些独立读取可以重叠等待。

## 已实施的优化

1. **合并权威读取**：Worker 对 `action_execute` 只读取一次 `noa_authority_pointer`，同一快照同时用于 V3 判断、冻结判断和存储层 fence；原子提交仍执行 SQL 级 authority fence，不缓存 fence 结果。
2. **有界不可变引用缓存**：Program 和 UI 资产按 `owner|campaign|version|digest` 维度进入 64 项 LRU。缓存只保存已通过身份/surface/digest 校验的结果；重发同版本不同摘要不会命中。
3. **独立读取并发**：配置解析完成后，UI asset、Program、revision 和 state 重建并发发起；错误按原有顺序判定，避免改变错误优先级。
4. **复用权威投影**：`v4ProjectState` 的结果同时作为 Program 输入快照和回执 delta 的 before 侧，去掉一次完全相同的 state 投影克隆。
5. **增量确定性 RNG**：从起始 cursor 推进一次 mulberry32，每个 draw 前进一步；不再对每个 draw 从 seed 重放。RNG 值序列、cursor 和预算语义不变。
4/5 项直接减少权威路径工作；当前实现没有放宽任何授权、schema 或隔离边界。

## 未采用的变更

- 未放宽 MCP schema 或服务端参数校验。
- 未重构 Bridge，也未把 `ui_view` 的 `surface` 传给 `action_execute`。
- 未修改 V3 内核、Action SDK、VM 隔离模型或 QuickJS 沙箱边界。
- 未为了基准复制 GODS 规则或新增业务 Action 资产。
- 未在生产设置 profile hook；只有隔离 harness 才会向 `env.NOA_ACTION_PROFILE` 传入 sink。

## 回归与交接

Gate 结果：PASS，346 pass / 0 fail / 0 skipped；tests、smoke、build、boundary、typecheck 全部通过。详见 `reports/noa-v4-review-010a-gate.log`。确定性构建哈希未变：Worker `d419e9ae…`，WASM `105c3bed…`。

Sites 交接：在 INFRA-001 隔离环境部署该分支 HEAD，保留 v30 回滚路径；NOA/用户从真人 Action 提交处继续验收。未合并 main、未生产部署、未迁移，生产继续 HOLD。
