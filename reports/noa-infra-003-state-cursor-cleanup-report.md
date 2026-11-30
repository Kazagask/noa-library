# INFRA-003 P0 收尾修复报告：state 游标与排序清理

- 基线：`b320a7c`（`72d727b` 为其证据提交）
- 源码/测试提交：`0729cf88d005cb61d95f73d62ee1b0aa23f8564c`
- 分支：`feature/noa-infra-001`
- 范围：仅 `apps/sites/src/recovery-batch.js`、`tests/noa-infra-003.test.ts`、`docs/noa-infra-003-min-batch-recovery.md`
- 裁决：**GO WITH LIMITATIONS（仅限本地工程修复）**

## 已验证

### 1. state cursor 不再随 component 数量线性增长

- `streamStatePage` 已移除 `progress.keys` 的完整数组构建与持久化；游标现保存：
  - `after`：最后一个已处理的 `component_key`
  - 最多 5 个 collection shape
  - collection 合并位置、成员计数、SHA-256 流状态、RNG 观测值
- component 键通过 `readStateComponentPage(..., afterKey)` 进行数据库 keyset 分页读取；每页最多 64 行，单次调用受既有 256 行总预算与 96 行 state 子预算约束。
- collection 字段按 `stableStringify` 的 `Object.keys().sort()` 顺序合并进同一成员流；`field@shape` 在流开始前单独读取，因此数组/对象集合语义与 `stateFromComponents` 一致。
- 新增测试插入 1200 个有序 component keys + `rng` + `actors@shape` + 3 个 actors 集合项，共 1201 个有序 component keys：
  - `recoveryVerify` 重算哈希与 `sha256(await stateFromComponents(...))` 完全一致；
  - `business:rng-cursor` / `business:rng-seed` 检查通过；
  - 每次调用游标均不含 `keys` / `tasks`，长度上限断言为 4000 字节；
  - 实测最大游标长度 553 字节，19 次分页调用完成。
- 真实 R1550 的 `domain:campaigns` / `business:state` 分段仍通过既有 38 段、443 项检查，SHA-256 未变化。

### 2. 排序暂存表清理等待完成

- `sortedIndexPage` 归并阶段删除旧 pass 的 `DELETE` 已改为 `await ...run()`，删除完成后才推进 `sort.pass` 并由 CAS 持久化下一阶段游标。
- 同类未等待写入也一并修正：
  - collect 阶段开始时的暂存表清空；
  - 旧 `sort-v1` 游标升级时的暂存表清空。
- 未发现其他未等待的数据库写操作：`insertEntry` 本身返回 Promise，所有调用点均已 `await`；finalize/abort/audit 写入原本已在 `db.batch()` 或 `await` 路径中。

### 3. 排序阶段中断、重启与旧 pass 清理证据

- 新增测试构造 300 个事件，以 `pageSize=8` 触发 38 个 collect run 与多轮 merge pass。
- 第一个**独立 Node 进程**执行 42 次 `recoveryVerify` 后退出；父进程重新打开同一 SQLite 文件、启动第二个进程上下文并续传。
- 续传时游标处于 `merge` 阶段；每次游标 `sort.pass` 递增时，都断言上一 pass 在 `noa_recovery_verify_sort` 中的行数为 0。
- 最终 `history:events` 校验通过，所有早于最终 pass 的暂存行均为 0。

### 4. 定向与门禁验证

- 定向测试：`node --test tests/noa-infra-003.test.ts`，15/15 通过，0 skipped。
- 全量测试：`198` 通过，`0` 失败，`0` skipped。
- `build`、`boundary`、`typecheck` 均通过；`commitMatch=true`。
- 门禁证据：`reports/local-gate.json`，`commit=0729cf88d005cb61d95f73d62ee1b0aa23f8564c`。

## 未验证

- 未进行 Hosted QA、部署或正式实例操作。
- 未对托管 D1 执行生产恢复、生产 finalize、解冻或 Authority Pointer 修改。
- 未操作 SAVE-481 / DEMO / 旧 V2 实例；测试只在临时本地 SQLite / workerd D1 隔离环境进行。
- Machine API 认证与权限设计未改动。

## 遗留限制

- 本地全量门禁的 `smoke=false` 是既有 Phase D / NOA-ADAPT-002 契约漂移：`imported persona` 仍传入 `worldlineId`，smoke transport 在归档步骤收到 undefined。本轮未修改 smoke 或适配层。
- 门禁 `worktreeClean=false` 仅因仓库中原有的无关未跟踪文件（`docs/noa-adapt-002-rpg-03b-root-cause.md`、`scripts/phase-d-rpg-03b-rca.mjs`、`reports/phase-d-rpg-03b-rca/`、独立复核报告），本轮未触碰。
- keyset 顺序沿用 SQLite `component_key` 的二进制排序；与 JS `Object.keys().sort()` 在本项目使用的 ASCII 组件键上完全一致。非 ASCII/代理对键的跨页排序语义未作为本轮目标验证。
- 本报告不构成 Phase E、Phase F 或 NOA 整体验收通过结论。

## 变更文件

- `apps/sites/src/recovery-batch.js`：state keyset 游标、collection 合并、旧格式游标升级、三处等待式清理。
- `tests/noa-infra-003.test.ts`：1201 component keys 哈希/游标上限测试；独立进程排序重启与旧 pass 清理测试。
- `docs/noa-infra-003-min-batch-recovery.md`：补充游标边界与等待式清理说明。
- `reports/local-gate.json`：门禁证据（本报告提交中更新）。
