# INFRA-003 有边界 P0 修复报告

日期：2026-11-30  
范围：仅处理独立复核中可由本地代码与隔离测试关闭的 INFRA-003 P0 项。  
源码提交：`dfe2e833a3f8791ccb2615a5969d5e738a3c84a6`  
分支：`feature/noa-infra-001`

## 1. 本轮边界

### 已处理

1. `recovery_verify` 每次调用的实际行数上限。
2. 校验游标的 expected-state CAS 与陈旧写入拒绝。
3. 真实关闭/重开 D1 后的断点续传行为测试。
4. CLI 401/403 立即终止、凭据不泄漏与 `maxRowsRead` 报告。
5. 复核当前 Machine API 契约，并明确仍无法本地证明的托管项。

### 明确未处理

- 未部署、未创建新实例。
- 未在真实托管 D1 执行 recovery / finalize / migration。
- 未解冻 Authority，未修改正式 Campaign/Worldline。
- 未重新上传或重新导入 397 批数据。
- 未修改 Authority Manifest、原始证据或冻结语义。
- 未处理与本轮无关的 Phase D / NOA-ADAPT-002 smoke 契约漂移。

## 2. 修复内容

### P0-A1：每次 verify 调用最多 256 行

`apps/sites/src/recovery-batch.js`

- 新增 `VERIFY_MAX_ROWS_PER_CALL = 256`、`createRowBudget()` 与 `withRowBudget()`。
- 所有分段计算均通过带预算的 DB 代理执行；`.all()` 与 `.first()` 返回的行数计入预算，超过 256 立即返回 `recovery_verify_row_budget`。
- 响应新增 `rowsRead` 与 `rowBudget`，供调用方逐次核对。
- `batch` 段改为按**底层记录数**切片，不再按“批次条数”误算；单批最多 40 行，因此每页最多处理 250 批/250 行记录。
- `domain:campaigns` 从一次性读取 686+ 文档改为有状态分页：
  - `campaigns` 阶段分页读 revisions；
  - `docs` 阶段分页索引 entity/episode/relation；
  - `emit` 阶段逐任务流式重建 `stableStringify(documentV3().campaigns)`，不构造完整文档。
- `history:checkpoints` 每次只 hash 一个 checkpoint，避免单个 checkpoint 的 63 个 chunk 与其它行叠加超限。
- 表哈希段保留 count/schema 探测余量，CLI 默认请求 250 行。

结果：真实 R1550 全量校验 38 段、443 项检查通过；249 次分页调用中 `maxRowsRead = 252`，未超过 256。

### P0-A2：游标 CAS 与并发语义

`apps/sites/src/recovery-batch.js`

- `noa_recovery_verify` 从 `INSERT OR REPLACE` 改为 expected-state CAS：
  - 新行使用普通 `INSERT`，重复插入会失败；
  - 已有行使用 `UPDATE ... WHERE status/cursor/data/checks` 全部等于读取时快照；
  - 写入后由 `noa_recovery_cas_guard` CHECK 断言目标状态恰好存在一行。
- 陈旧写入返回 `recovery_verify_conflict`，不覆盖较新进度。
- 分段状态在传入 helper 前深拷贝，避免 helper 修改嵌套对象后污染 CAS 期望值。
- 新增测试用“读取后、保存前注入外部写入”的方式证明 CAS 拒绝陈旧游标。

### P0-C：CLI Machine API 边界

`scripts/noa-infra-003.mjs`

- `verify` 命令跟踪并报告 `rowBudget` 与 `maxRowsRead`；若服务端回传超限则立即失败。
- `page-size` 默认与上限改为 250，为服务端 count/schema 探测留余量。
- 401/403 仍单次终止，不重试；新增子进程测试断言：
  - HTTP 403 只发生 1 次请求；
  - 进程非零退出；
  - stderr stdout 均不包含 `SITES_SERVICE_TOKEN` 或 `NOA_MACHINE_SECRET`。

## 3. Machine API 当前契约复核

`apps/sites/src/worker.js` 当前 HEAD 状态确认：

- `/api/maintenance` 只校验 `X-NOA-Machine-Secret` 对应的 `NOA_MACHINE_SECRET`。
- `OAI-Sites-Authorization` 由 Sites 网关消费，Worker 不读取、不信任、不转发；误传错误值不影响合法机器密钥。
- 不读取或伪造 `oai-authenticated-user-id`。
- owner 固定为 `NOA_RECOVERY_OWNER`，审计 actor 固定为 `machine:noa-infra-003`。
- 当前允许集合为：
  - `recovery_status`
  - `recovery_verify`
  - `recovery_finalize`
  - `recovery_repair_demo`（INFRA-004 已接受的单次修复，非本轮新增）
- 通用工具转发、游戏写入、任意 SQL、`recovery_abort`、解冻、删除归档仍拒绝。

本轮没有改动 Machine API 源码；复核结论是当前 HEAD 与真实网关消费认证头契约一致。

## 4. 测试与证据

### 有边界定向测试

`node --test tests/noa-infra-003.test.ts`：

- 10/10 通过，0 skipped。
- 新增覆盖：
  - 真实 R1550：38 段、443 项检查、frozen=1 权威指针；
  - 每次 verify 调用 `rowsRead <= rowBudget`；
  - 真实关闭并重开 D1 文件后的游标续传；
  - CAS 陈旧写入拒绝；
  - CLI 403 单次终止且不泄漏凭据；
  - 独立 Node.js 进程经 Machine API 获取 HTTP 200 并推进至 finalize。

### 完整质量门禁

`NOA_GATE_COMMIT=dfe2e83 npm run test:gate`：

- 193 tests pass，0 fail，0 skipped。
- `tests`、`skipped`、`worktreeClean`、`commitMatch`、`build`、`boundary`、`typecheck` 均为 true。
- `smoke` 为 false，原因是当前 HEAD 已有的 Phase D / NOA-ADAPT-002 契约漂移：
  - `persona_load` 不再接受 `worldlineId`；
  - `archive_import` 要求显式 campaign/worldline；
  - `state_read` 默认 4000-byte 预算无法容纳 R1550 全量 state；
  - 归档导出路径相应改为只读下载语义。
- 这些均不属于 INFRA-003 P0 本轮边界，未修改 smoke 或相关业务源码以掩盖问题。

## 5. 证据分类

### 已由代码证据证明

- 256 行硬预算与超限 fail-closed。
- 38 段计划、443 项检查、finalize 完整验证门槛。
- verify 游标 expected-state CAS。
- Machine API 三操作边界与独立 audit actor。
- CLI 凭据仅来自环境变量，不进入参数、日志或报告。

### 已由隔离测试证明

- 真实 R1550 397 批 / 15,182 行导入后的分段校验通过。
- 249 次分页调用全部 `rowsRead <= 256`。
- 真实 D1 文件重开后续传成功。
- CAS 陈旧写入被拒绝。
- 独立 Node 进程经本地 HTTP Machine API 完成 status/verify/finalize。
- 冻结写入拒绝、解冻后业务写入与回执验证。

### 已由真实托管环境证明

- 无。本轮未部署、未访问真实 Sites、未执行 hosted QA。

### 尚未验证

- 真实 Sites 网关到 Machine API 的双层链路。
- 真实托管 D1 上的 256 行预算表现与 CAS 行为。
- 部署目标究竟是 `cd22fce`、`ecc3c82` 还是后续 HEAD。
- 与 Phase D / NOA-ADAPT-002 smoke 契约漂移的正式收口。

## 6. 裁决

本轮**有边界工程修复**：**GO WITH LIMITATIONS**。

可以认为独立复核中“本地可修复”的 INFRA-003 P0 项已关闭；但完整工程签核仍受以下外部限制：

1. 缺少真实托管 QA 证据。
2. 完整门禁的 smoke 检查因无关 Phase D 契约漂移未通过。
3. 基线/部署目标提交关系仍需 Sites 与 NOA 明确。

本裁决**不**代表 Phase E、Phase F 或 NOA 整体验收通过。
