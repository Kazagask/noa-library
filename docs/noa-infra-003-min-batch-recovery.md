# NOA-INFRA-003 · 最小批量恢复接口交付手册

## 目标与边界

把 NOA-INFRA-002 已生成的 R1550 纯净恢复产物，通过 **真实 D1 `DB.batch()`** 载入独立隔离 V3 实例。未重新设计归档格式、V3 内核或迁移逻辑；未访问旧线上实例；未增加在线迁移需求。

Worker 不提供任意 SQL 执行接口。CLI 在本地把 INFRA-002 的 `data-*.sql` 转换为结构化表记录批次，Worker 仅接受固定表/字段白名单内的参数化记录。

## Sites 调用者身份确认

Sites 脚本通过 MCP 请求头 `oai-authenticated-user-id` 传递**网关已认证的真实 MCP 身份**。Worker 要求：

- `oai-authenticated-user-id === NOA_REPAIR_OWNER`
- `NOA_RECOVERY_MODE === 'isolated'`
- `NOA_RECOVERY_OWNER` 已设置

数据 owner 固定来自 `NOA_RECOVERY_OWNER`（`save481-recovery`），调用方不能通过参数指定。隔离实例中，通过认证后所有 V3 业务工具也映射到该数据 owner；审计 actor 仍保留真实调用者身份。

错误身份、缺少隔离标记、非隔离环境均拒绝，代码分别为 `forbidden` / `recovery_not_allowed`。

## 环境变量（隔离恢复实例）

| 变量 | 值 | 说明 |
| --- | --- | --- |
| `NOA_REPAIR_OWNER` | Sites 网关认证的真实 MCP owner | 调用者身份；恢复工具与业务工具均要求匹配 |
| `NOA_RECOVERY_OWNER` | `save481-recovery` | 固定数据 owner；由源归档无 owner 绑定决定 |
| `NOA_RECOVERY_MODE` | `isolated` | 仅该值允许恢复接口执行 |
| `NOA_ALLOW_LEGACY_GOVERNANCE` | `0` | 保持 V2 治理写入禁用 |
| `NOA_MACHINE_SECRET` | 独立部署秘密 | Machine API 第二层校验，仅 Worker Runtime 注入 |
| `SITES_SERVICE_TOKEN` | Sites Service Access token | 客户端发送，由 Sites 网关消费校验；Worker 不读取该请求头、不做二次校验 |

## Machine API（最终化专用）

`POST /api/maintenance` 是独立于 MCP OAuth 链的机器接口，固定映射 `NOA_RECOVERY_OWNER`，**不读取、不信任、不伪造** `oai-authenticated-user-id`。客户端仍发送双凭据；网关消费 Service Access Token 后不会把认证头转发给 Worker，Worker 只校验机器密钥。请求头：

```text
OAI-Sites-Authorization: Bearer <SITES_SERVICE_TOKEN>
X-NOA-Machine-Key: <NOA_MACHINE_SECRET>
```

请求体：

```json
{ "op": "recovery_status", "args": { "sessionId": "rec-..." } }
```

仅允许 `recovery_status`、`recovery_verify`、`recovery_finalize`、`recovery_repair_demo` 和 `recovery_unfreeze`。解冻使用空 `args`，复用隔离 owner、finalized、generation 和 smoke 检查。如 Sites 注入用户身份，身份必须与配置的修复 owner 一致。通用工具转发、游戏写入、任意 SQL、`recovery_abort` 与删除归档均拒绝（403）。每次调用写入 `noa_recovery_audit`，审计 actor 固定为 `machine:noa-infra-003`，与数据 owner 分离。

## 导入产物

来自 `deploy/data/r1550-recovery/recovery/`（`.gitignore` 已排除，不提交 GitHub）：

- `recovery-manifest.json`：批次清单、逐批 SHA-256、源清单 SHA-256、业务证据。
- `recovery-batches.jsonl`：397 行，每行一个结构化批次。
- 源产物仍为 `deploy/data/r1550-recovery/manifest.json` 与 `sql/*.sql`。

关键值：

| 项目 | 值 |
| --- | --- |
| INFRA-002 源清单 SHA-256 | `1eadb73aba0aea708172d74d45378484bd2da0045d86291d89528821c36bb35c` |
| 结构化清单对象 SHA-256 | `62a789646453a20b4e12fc0fa26b92934c26226c827e737c61c8590033372d8e` |
| 结构化清单文件 SHA-256 | `02edf902f3da525d5e084f029b78496bc8fe4bb875f65427182a212746326305` |
| 源 SQL 批次 → 结构化批次 | 110 → 397 |
| 导入记录数 | 15,182（排除由 finalize 发布的 authority pointer 1 行） |
| 单批上限 | 40 行 / 900,000 语句估算 bytes / 44 条语句（含 2 条会话元数据） |
| 请求体上限 | 1,950,000 bytes |
| 单值上限 | 1,000,000 bytes |
| 字段数上限 | 16 列/语句 |

## Sites 执行步骤

1. 创建**全新独立** D1 实例，绑定为 `DB`，只应用 INFRA-002 包中的 `sql/000_schema.sql`。恢复接口会自动补建会话表。
2. 部署包含本提交 Worker 的隔离实例，配置上表环境变量。
3. 在本地恢复包目录运行：

```bash
# 可选：重新从 INFRA-002 SQL 产物生成结构化批次
npm run recover:r1550:prepare

# 自动 begin → push（可断点续传）→ finalize
npm run recover:r1550:import -- \
  --endpoint https://<isolated-worker>/mcp \
  --owner <Sites 网关认证的真实 MCP owner>
```

4. 397 批导入完成后，**不要**直接 finalize。改用 Machine API 自动执行 `status → 分段 verify 循环 → finalize`：

```bash
export SITES_URL=https://<isolated-worker>
export SITES_SERVICE_TOKEN=<Sites Service Access token>
export NOA_MACHINE_SECRET=<Worker runtime secret>
npm run recover:r1550:verify -- --session rec-... --page-size 250
```

凭据只从环境变量读取，不进入 Git、命令行参数、日志或报告。CLI 有 30 秒单请求超时、4 次有限重试与 429/5xx 退避；401/403 立即终止。校验中断后重跑同一命令即可从持久游标续传。`--max-pages N` 只跑 N 次校验页并返回 `PARTIAL`，不发布权威指针，可用于跨进程恢复演练。每次调用都写入 `samples`（分段、实际读取行数、预算），报告同时给出 `maxRowsRead`；这不是只报单次峰值。

5. 独立状态核查（可选）：

```bash
npm run recover:r1550:status -- --endpoint ... --owner ...
npm run recover:r1550:abort -- --endpoint ... --owner ...   # finalize 前
```

导入脚本输出 `import-report.json`，Machine API 验证输出 `verify-report.json`（均位于 `deploy/data/r1550-recovery/recovery/`）。`--session` 可显式指定会话；默认由清单对象哈希派生，天然支持断点续传。

## 协议行为

| 动作 | 行为 |
| --- | --- |
| `recovery_begin` | 校验清单哈希与 owner；若目标库已有该 owner 数据则 `recovery_target_conflict`；相同清单重复 begin 返回同一会话。 |
| `recovery_push` | 校验 batchId/ordinal/行数/逐批 SHA-256；重复提交返回 `duplicate=true`；内容变化返回 `recovery_sha256_mismatch` / `recovery_batch_conflict`。 |
| `recovery_status` | 返回已应用批次、行数、会话状态、38 段校验进度与当前权威指针。 |
| `recovery_verify` | 分页执行有界完整性校验；游标写入 `noa_recovery_verify`，每次调用通过 `noa_recovery_cas_guard` 做 expected-state CAS；单次最多物化 256 行（响应返回 `rowsRead` / `rowBudget` 供核对），CLI 默认请求 250 行以预留 count/schema 探测；支持中断续传；陈旧游标返回 `recovery_verify_conflict`；一旦开始校验即禁止继续 push。所有读取路径（含 checkpoint chunk、文档分片、组件/集合分页、排序索引页）共用同一个预算代理，`raw` 也计数，`batch`/`exec` 读取被禁止；超预算是不可恢复成“已完成失败证据”的 `recovery_verify_row_budget`，调用不写游标、可原样重试。 |
| `recovery_finalize` | 仅在全部批次应用且 38 段校验全部通过后执行；汇总 443 项原始验收检查，通过后原子写入 `noa_authority_pointer(target=v3, frozen=1)`；重复调用返回实际权威状态。 |
| `recovery_abort` | finalize 前可中止，按 owner 清理全部白名单表与会话记录；finalize 后禁止 abort。 |

### 有界游标与排序

`stateFromComponents` 改为按 `component_key` / `item_key` 键集分页重建，不再使用 `LIMIT 100000`。`domain:campaigns` 与 `business:state` 以 SHA-256 流增量序列化，不再持久化 `tasks`、`docOrders` 或完整状态对象。state 校验先把 component/collection 键按固定宽度 UTF-16 code unit 十六进制写入 D1 暂存表 `noa_recovery_verify_sort`，再按该 sort key 键集分页发出；这与 `stableStringify` 的 `Object.keys().sort()` 语义一致，不受 SQLite BINARY/UTF-8 与 JavaScript UTF-16 顺序差异影响。历史数组（`history:*`）的既有证据使用 `localeCompare`，契约保持不变，不与对象键排序混用。state 游标只保留计数、长度受限的 `after` / `collectionAfter` 键和流状态，不再保存完整 `keys` 数组。

`history:*` 与 `WITHOUT ROWID` 表哈希使用同一暂存表做外部归并排序：按页收集有序 run、逐对归并、再按序流式哈希；游标只保存阶段/计数/流状态，over-budget 或冲突时不推进。旧 pass 的删除与 CAS 游标推进放入同一个 `db.batch()`：CAS 失败或进程崩溃时，旧 pass 与旧游标必然同时保留或同时消失；新 pass 的多余行可重入覆盖，不会成为游标唯一数据源。初始清理与旧格式游标清理等待写入完成后才继续；暂存行在 state 完成、abort 或 finalize 时清理。

component key 与 collection item key 共用 256 UTF-8 字节上限：V3 实际键均为短标识符（R1550 最大 component key 54 字节、item key 43 字节），256 字节足够容纳实体/组件 ID、map key 与 `@shape` 后缀，同时为 `after` / `collectionAfter` 持久游标提供代码级边界。`applyEffects`（含 `upsertCollectionItem` / `deleteCollectionItem`）、`writeStateDiffToComponents`、`putItem` 和 Recovery 批量导入的 `normalizeBatch` 均在写入前校验；分页读取对超长历史键 fail-closed，绝不静默截断或改写历史数据。

`zzz_activate.sql` 不在本链路执行。解除冻结仍属于独立的托管验收后所有者动作。

## 完整性证据

finalize 汇总以下 INFRA-002 证据；这些证据由 `recovery_verify` 的 38 个有界分段重算，不构造完整归档文档，不在 finalize 时重新导入数据。全部在本地 workerd D1 与独立 Node 进程 Machine API 测试中通过：

- revision `1550`、RNG cursor `657`、seed `1581654255`
- events `2234`、receipts `1559`、checkpoints `9`、entities `20`、relations `48`、episodes `618`、rng `657`、campaigns `2`、worldlines `2`
- business `897aeeb4…cdf64`、state `52e1def2…86b5`、working `68bea2b6…e654`
- events `8dcade82…3492`、receipts `030beb0d…79cb`、checkpoints `30be8108…8999`
- persona `912263ac…ec608`、graph `b8b8f879…4758a`
- 全部业务表逐表行数与 SHA-256 一致（authority pointer/smoke 与 CAS guard 除外，由 finalize 单独管理）

## INFRA-004 残留修复

托管验收中唯一失败项 `table:noa_vault` 来自标准 `initialVault()` 自动初始化产物（完整表行 SHA-256 `c6b6271f00f0c35d6228d62061008d6023622b3db12f6a563f24a80a90358442`，owner `save481-recovery`，version 0）。修复不改变原 Manifest、不重新导入 397 批、不重跑全部 38 段校验：

- 目标 owner 存在 `applying` 会话期间，普通业务接口统一返回 `recovery_in_progress`，不回落至 V2 `transactVault`/`openVault` 初始化路径；恢复工具不受影响。
- `POST /api/maintenance` 的 `recovery_repair_demo`（CLI：`node scripts/noa-infra-003.mjs repair-demo --session rec-62a789646453a20b`）在同一 D1 原子 batch 与 CAS 护栏内确认会话仍为 applying、权威指针为空、原 Manifest 哈希不变且预期 `noa_vault` 为 0 行、397 批/15182 行已导入、目标 owner 恰好一条标准 DEMO 记录及其失败校验证据，然后仅删除该记录与当前会话 `table:noa_vault` 分段证据。其他分段、owner、恢复数据与原 Manifest 保持不变；重复执行返回 `duplicate=true`。
- `recovery_finalize` 在发布权威指针的同一个原子事务中，对预期 `noa_vault` 为 0 行的 Manifest 再次检查目标 owner 的 `noa_vault` 仍为 0 行，否则返回 `recovery_vault_dirty` 并整体回滚。

修复后仅需重新校验 `table:noa_vault` 单分段，再执行 finalize。

## 本地验证

`tests/noa-infra-003.test.ts`：白名单拒绝、幂等/冲突/断点/abort、隔离环境与身份映射不可绕过；Machine API 双层认证与权限边界；独立 Node.js 进程通过 Machine API 获得 HTTP 200 并推进真实 R1550 校验至 finalize；真实关闭并重开 D1 文件后的游标续传、expected-state CAS 陈旧写入拒绝、CLI 401/403 单次终止且不泄漏凭据；Miniflare/workerd D1 中完成 397 批导入、38 段/443 项有界校验（逐次断言 `rowsRead <= rowBudget`）、finalize 冻结、`state_read`/`session_bootstrap`/`memory_recall` 冒烟、冻结写入拒绝、解冻后业务写入与回执验证。冻结态 `archive_export` 仅允许只读下载；当前恢复产物未物化归档，断言 fail-closed 的 `archive_not_materialized`。

原有 100 项回归测试继续通过。
