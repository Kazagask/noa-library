# INFRA-003 P0 缺口定点修复报告

- 仓库：`Kazagask/noa-library`
- 分支：`feature/noa-infra-001`
- 修复基线：`0729cf88d005cb61d95f73d62ee1b0aa23f8564c`
- 本次源码/测试/文档提交：`adf939e860b89c5392eb5cc8f0b81f1618ad66af`
- 记录时 HEAD：`3d997d85dea7d954cd10610b639e308a7b3baada`
- 裁决：**GO WITH LIMITATIONS（仅限本地工程修复）**

## 修复前记录

- 修复前 HEAD 为 `3d997d85dea7d954cd10610b639e308a7b3baada`，分支 `feature/noa-infra-001`。
- 修复前 worktree 仅含四个既有无关 untracked 项：`docs/noa-adapt-002-rpg-03b-root-cause.md`、`reports/noa-infra-003-independent-final-repair-review.md`、`reports/phase-d-rpg-03b-rca/`、`scripts/phase-d-rpg-03b-rca.mjs`。本轮未触碰、未清理、未覆盖。
- 修复前定向基线：`node --test tests/noa-infra-003.test.ts`，15/15 通过，0 skipped。
- 原始 `smoke=false` 与 `worktreeClean=false` 证据未被用于“变绿”目的修改。

## 已修复并通过测试

### P0-1：排序 pass 清理与 cursor 推进崩溃一致性

- 旧 pass 的 `DELETE` 不再先行执行；`saveVerify()` 现在接受可选 cleanup 描述，并把该 `DELETE` 与 CAS 游标 UPDATE/INSERT、guard、unguard 放进同一个 `db.batch()`。
- 因此：
  - batch 前崩溃：旧 pass 与旧 cursor 同时存在；
  - CAS 失败：整批回滚，旧 pass 仍在，旧 cursor 不变；
  - batch 成功后崩溃：旧 pass 已删除且 cursor 已推进到新 pass。
- 新 pass 行在 batch 之前写入，但它们只是可重入的中间产物；恢复时 `INSERT OR REPLACE` 会重写，且 cursor 不会指向已删除的旧 pass。
- 并发 CAS 语义保留：`noa_recovery_cas_guard` 仍在同一批中校验 expected-state。

针对性证据：

- 新测试使用 60 个事件（含 `\uE000` 与 `\u{10000}` ID）、`pageSize=8`，触发 8 个 collect run 与多轮 merge pass。
- 三个独立 Node.js 子进程场景分别模拟：
  1. `before`：完成 collect 后、pass 转换前退出；
  2. `rolledback`：在转换批内注入游标污染，使 CAS 失败，然后退出；
  3. `after`：完成 pass 转换后退出。
- 父进程每次重新打开同一 SQLite 文件并继续校验：
  - `before` / `rolledback`：cursor 仍为 pass 0，旧 pass 行仍存在；
  - `after`：cursor 为 pass 1，旧 pass 行数为 0；
  - 三个场景最终 `history:events` 哈希完全相同，且等于预期值。
- “DELETE 后但 cursor 推进前”在原子批次中不可作为独立持久状态存在；测试以 CAS 失败后的整批回滚等价覆盖该风险点。

### P1-1：state key 排序统一到 stableStringify 语义

- `stableStringify` 使用 JavaScript `Object.keys().sort()`（UTF-16 code unit 顺序）；SQLite `ORDER BY component_key` 使用 BINARY/UTF-8。两者对 `\uE000` 与 `\u{10000}` 等字符顺序不同。
- `streamStatePage` 现在把 component keys 与五个 collection fields 以固定宽度 UTF-16 code unit 十六进制 sort key 写入 D1 暂存表 `noa_recovery_verify_sort`，再按 sort key 键集分页发出。BINARY 比较十六进制字符串等价于 JS code unit 数值比较。
- 游标只含计数与一个长度受限的 `after` 键；不再保存完整 key 数组。state 完成后清理对应暂存行；abort/finalize 仍按 owner/session 全量清理。
- 历史数组（`history:*`）的 INFRA-002 证据契约是 `localeCompare`，不是对象键排序；本轮明确保持该契约不变，避免改动 Manifest 证据或 finalize 语义。

针对性证据：

- 新测试包含 `\uE000`、`\u{10000}`、`\u{10001}` 与 140+ 个 `k####` 键，跨多个分页。
- `recoveryVerify` 得到的 `business:state` 哈希与 `stateFromComponents()` → `stableStringify()` 直接计算完全一致。
- 游标无 `keys` 数组且长度小于 4000 字节；state 暂存行完成后为 0。
- P0-1 子进程场景也在事件 ID 中包含 `\uE000` 与 `\u{10000}`，覆盖跨 pass 恢复且最终哈希一致。

### P1-2：component_key 明确长度边界

- 上限设为 **256 UTF-8 字节**。依据：V3 实际键均为短标识符（`rng`、`actors@shape`、entity/component id），256 字节远大于现有键形，足以容纳长实体 ID，同时给持久游标一个代码级上限。
- `state-core.js` 导出 `MAX_COMPONENT_KEY_BYTES = 256` 与 `validateComponentKey()`。
- `applyEffects` 在暂存任何 SQL 前校验 `upsertComponent` / `deleteComponent` / `index` 的 component key，拒绝非字符串与超长键，返回 `component_key_too_long` / `component_key_invalid`。
- `readStateComponentPage` / `readStateComponent` 对 `afterKey`、键和行内历史键执行同一校验：超长历史键 fail-closed，不截断、不改写。
- 数据库 schema 未加 CHECK 约束以避免迁移历史数据；边界由业务写入与恢复读取共同强制。

针对性证据：

- 256 字节键写入成功；257 字节键返回 `component_key_too_long`。
- 错误路径中先放置一个合法 effect、再放置超长 effect：整批失败，head version 不变，合法 effect 未留下部分写入。
- 直接插入的超长历史键被分页读取拒绝，原始 key 保持不变。

## 既有问题分类：空字符串 component key

- `state-core` 的 `readStateComponentPage` 使用 `component_key > ''`，因此空字符串键会被跳过。这是 `0729cf8` 之前已存在的缺陷，不是本轮回归。
- 当前合法 V3 数据使用的都是非空键（`rng`、`@shape`、entity/component ids），本轮 Unicode 排序与长度边界均不依赖空键；P0-1 与 P1-2 不受影响。
- 本轮未修改该行为，未计入新增回归。若需修复，应单独评估：数据库是否允许空键、历史数据是否存在空键、读取/写入/索引语义及兼容性影响；未经确认不做扩大修改。

## 验证汇总

- 修复前定向测试：15/15 通过。
- 修复后定向测试：18/18 通过，0 skipped。
- 全量测试：201/201 通过，0 failed，0 skipped。
- `build=true`、`boundary=true`、`typecheck=true`、`commitMatch=true`。
- 门禁证据：`reports/local-gate.json`，commit `adf939e860b89c5392eb5cc8f0b81f1618ad66af`。
- `smoke=false` 保留，原因仍是既有 Phase D / NOA-ADAPT-002 契约漂移；本轮未修改 smoke 或适配层。
- `worktreeClean=false` 保留，原因仅为上述既有无关 untracked 文件。

## 仍存在的限制

- 空字符串 component key 的既有分页缺陷未修复，见上节。
- `history:*` 继续使用 `localeCompare`，这与 INFRA-002 证据生成方式一致；本轮没有把对象键排序规则套用到历史数组。
- 256 字节上限由应用代码强制，未在 SQLite schema 增加 CHECK；历史超长键只能被读取时拒绝，不会被自动修正。
- 本报告不构成 Phase E、Phase F 或 NOA 整体验收通过结论。

## 未执行的 Hosted / Sites 验证

- 未部署 Sites，未操作正式 D1 或 Hosted QA。
- 未重新导入、未执行正式 recovery finalize、未解冻、未修改 Authority Pointer。
- 未操作 SAVE-481、DEMO 或旧 V2 实例。
- 未修改 Machine API、认证协议、CLI、Recovery Manifest、Finalize 或冻结语义。
- 未修改既有 Phase D / NOA-ADAPT-002 原始证据。

## 变更文件

- `apps/sites/src/recovery-batch.js`
- `apps/sites/src/state-core.js`
- `tests/noa-infra-003.test.ts`
- `docs/noa-infra-003-min-batch-recovery.md`
- `reports/local-gate.json`
- `reports/noa-infra-003-p0-gap-closure-report.md`
