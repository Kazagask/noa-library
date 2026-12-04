# INFRA-003 独立复核补充项：collection item key 游标边界修复报告

## 1. 基线与范围

- 修复基线：`adf939e860b89c5392eb5cc8f0b81f1618ad66af`（源码候选）。
- 工作起点 HEAD：`867381c22f67a6f015ef5e1f8081d3ff8e8587b9`（独立报告/门禁证据）。
- 分支：`feature/noa-infra-001`。
- 修复前 worktree：仅存在既有无关 untracked 文件，全部保留未触碰：
  - `docs/noa-adapt-002-rpg-03b-root-cause.md`
  - `reports/noa-infra-003-independent-final-repair-review.md`
  - `reports/phase-d-rpg-03b-rca/`
  - `scripts/phase-d-rpg-03b-rca.mjs`
- 修复前定向测试基线：18/18 通过，0 skipped。
- 本轮只补齐 P1-2 的 collection item key 遗漏路径，未重新设计 P0-A/B/C，未改排序、CAS、Authority、Manifest、Finalize、Machine API、CLI 或认证协议。

## 2. 问题与修复结论

### 2.1 统一长度边界

`component_key` 与 collection `item_key` 现在共用 **256 UTF-8 字节**上限，导出为 `MAX_ITEM_KEY_BYTES = MAX_COMPONENT_KEY_BYTES`。

依据：

- V3 中两类字段都是标识符而非 payload，实际键均为短标识符。
- R1550 恢复产物实测：component key 最大 54 字节、item key 最大 43 字节，无超长键；256 字节留有充足余量。
- 两类键都会进入 D1 keyset 分页游标（`after` / `collectionAfter`），必须共享同一代码级边界，避免 cursor 随异常数据增长。

### 2.2 正常业务写入入口

`apps/sites/src/state-core.js`：

- 新增 `validateItemKey()` / `assertItemKey()`，错误码为 `item_key_invalid` / `item_key_too_long`。
- `putItem()` 在生成 SQL 语句前校验 item key。
- `applyEffects()` 在暂存任何语句前校验 `upsertCollectionItem` 与 `deleteCollectionItem` 的 `itemKey`；超长时返回 `fail`，head 版本与已有数据不变。
- `writeStateDiffToComponents()` 在构建任何 statement 前 preflight 所有 component key 与 item key；超长时抛出 `item_key_too_long`，不会进入 `db.batch()`，因此不产生部分写入。

### 2.3 分页读取 fail-closed

`readStateCollectionPage()`：

- 对传入的 `afterKey` 执行 item key 校验，超长游标直接抛错。
- 对每一行返回的 `item_key` 执行校验，历史超长键直接抛错。
- 不截断、不改写、不跳过历史数据；旧数据保持原样。

`streamStatePage()` 的 `emitStateField()` 在写入 `progress.collectionAfter` 前再次校验 item key，使持久化游标长度有直接代码级上限。

### 2.4 Recovery 批量导入路径

`apps/sites/src/recovery-batch.js` 的 `normalizeBatch()` 现在对白名单表中的所有 `item_key` 与 `component_key` 列执行与业务写入相同的校验：

- 超长 item key：`item_key_too_long`。
- 超长 component key：`component_key_too_long`。
- 非字符串键：`item_key_invalid` / `component_key_invalid`。

校验发生在哈希规范化与 `recoveryPush()` 的 `db.batch()` 之前；被拒绝的批次不会写入业务表，也不会推进恢复会话的 `applied_batches` / `applied_rows`。CLI 与 Worker 共用 `normalizeBatch()`，因此两侧行为一致。现有 R1550 产物中所有键均低于上限，哈希与导入语义不变。

## 3. 测试证据

新增 3 个定向测试，均位于 `tests/noa-infra-003.test.ts`：

1. **collection item_key 长度边界覆盖写入与分页读取**
   - 256 字节合法、257 字节拒绝、非字符串拒绝。
   - `applyEffects` 的超长 `upsertCollectionItem` / `deleteCollectionItem` 被拒绝，head 不推进，无部分写入。
   - `writeStateDiffToComponents` 的超长 map key 被拒绝，collection item 与 shape component 均无写入。
   - 手工插入的历史超长 item key 被 `readStateCollectionPage` fail-closed 检测，原始 key 未被截断或改写。
2. **Recovery 批量导入拒绝超长 item_key/component_key 且无部分写入**
   - `normalizeBatch` 拒绝超长 item key 与 component key。
   - 用合法清单建立会话后提交被篡改的超长批次，返回 `item_key_too_long`；业务表为空，会话计数仍为 0。
3. **最大合法 item_key 跨页并由独立进程续传**
   - 构造 81 个 collection item，其中一个是恰好 256 字节的合法 key，保证跨页。
   - 独立 Node.js 子进程执行 2 次 `recoveryVerify` 后退出，父进程确认仍处于 `pending`，再重新打开同一 D1 文件续传至完成。
   - 子进程与父进程每次均检查 `collectionAfter` 字节长度不超过 256。
   - 最终 `business:state` 哈希与直接调用 `stateFromComponents` / `stableStringify` 的结果一致，检查项为 0 失败。

## 4. 验证结果

- 定向测试：21/21 通过，0 failed，0 skipped。
- 全量测试：204/204 通过，0 failed，0 skipped。
- `build`：通过。
- `boundary`：通过。
- `typecheck`：通过。
- `commitMatch`：通过，`reports/local-gate.json` 绑定源码提交 `3b668cecac7fa6dea60e4f66211f196adbb38f99`。
- `smoke=false` 保留，原因仍是既有 Phase D / NOA-ADAPT-002 契约漂移；本轮未修改 smoke 或适配层。
- `worktreeClean=false` 保留，原因仅为上述既有无关 untracked 文件；未清理或覆盖。

## 5. 已修复 / 仍有限制 / 未执行

### 已修复并通过测试

- collection item key 与 component key 共用 256 UTF-8 字节边界。
- 所有正常业务写入入口与 Recovery 批量导入入口均执行校验。
- 分页读取对历史超长 item key fail-closed，不截断、不改写。
- `collectionAfter` 持久化长度具有代码级上限。
- 最大合法 key 跨页、跨独立进程恢复后哈希一致。

### 仍存在的限制

- 长度上限由应用代码强制，未修改 SQLite schema，也未迁移或清理历史数据。
- 历史超长键会被读取路径拒绝；如需恢复这类历史数据，必须先经过单独确认的兼容性方案，本轮未静默处理。
- 空字符串 item key 的既有语义未改变，本轮未扩大为键内容规范重构。
- `smoke=false` / `worktreeClean=false` 为既有证据，本轮未为了门禁变绿而修改。

### 未执行的 Hosted / Sites 验证

- 未部署 Sites，未操作 D1 正式环境。
- 未执行 Hosted QA，也未宣称任何托管验证通过。
- 未重新导入、未重新初始化、未迁移任何正式存档。
- 未操作 SAVE-481、DEMO 或旧 V2。
- 未执行 recovery finalize，未解冻，未修改 Authority Pointer。
- 未修改 Machine API、认证协议、Manifest 或 Finalize 语义。

## 6. 交付

- 源码/测试/文档提交：`3b668cecac7fa6dea60e4f66211f196adbb38f99`
- 独立报告/门禁证据提交：见推送后的分支 HEAD。
- 报告：`reports/noa-infra-003-item-key-boundary-report.md`
- 门禁证据：`reports/local-gate.json`

完成后停止，等待独立复核。
