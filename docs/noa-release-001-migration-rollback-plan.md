# NOA-RELEASE-001 — 迁移要求与回滚方案

本文件定义 Sites 正式部署与数据迁移的**要求**，W 在本轮不执行其中任何操作。

## 1. 前置条件

1. 目标必须是既有隔离 Site / 隔离 D1；确认 Site 标识、Worker URL、D1 binding `DB` 与隔离性证据。凭据由平台注入，不写入 Git、日志或命令行参数。
2. 发布源码锁定 `26d066b60ff165797bdb2159a85dd1623a4329b8`；构建产物 SHA-256 `f4995eebc511f7632a0eebdf9d876b84b61fc7fb9b3cc348a515dc333d135d83`。部署前核对实际 HEAD/产物，不一致立即停止。
3. `publish_on_push` 保持 NO-GO；不得配置自动部署钩子。
4. 第 4 节证据缺口由 Sites/NOA 明确接受或补齐；未裁决前不得执行正式切流。

## 2. 迁移要求

- 保留旧正式 V2 原库，不删除、不覆盖、不改写。
- 若目标 D1 已按既有隔离实例建立，只更新 Worker 产物并确认迁移脚本已应用；不新建 Site/D1，不重新导入 SAVE-481，除非获得独立书面授权。
- 若必须新建隔离 D1：按 `apps/sites/drizzle/0000_vault.sql`、`0001_shards.sql` 及源码导出的 V3/组件表 SQL 顺序应用；脚本为增量式，跟踪 SQL 中无 `DROP`/`TRUNCATE`/`DELETE FROM`/`ALTER TABLE`。
- 环境变量（由平台注入）：`DB`、`NOA_REPAIR_OWNER`、`NOA_RECOVERY_OWNER=save481-recovery`、`NOA_RECOVERY_MODE=isolated`、`NOA_ALLOW_LEGACY_GOVERNANCE=0`、`NOA_MACHINE_SECRET`、`NOA_PERSONA_MIGRATION_SECRET`。`SITES_SERVICE_TOKEN` 由网关消费，Worker 不二次校验；旧 repair secret 不得作为 persona 迁移凭据。
- MCP 身份来自网关注入的 `oai-authenticated-user-id`；`tools/list` 预期 36 项，包含 `recovery_unfreeze`。
- 冻结语义保持不变：权威 `v3/frozen=1` 时普通业务写入返回 `authority_frozen`；归档/恢复/checkpoint 可继续使用。

## 3. 回滚方案

1. **停止入口**：暂停 Sites 指向 V3 的流量，保留 V2 原库与 V3 数据，不做破坏性删除。
2. **权威回切**：在 `frozen=1` 条件下使用 `rollbackToV2`，仅将 `noa_authority_pointer` 切回 `v2`；V3 数据保留用于复核。该路径已在代码层实现，但托管回滚演练证据缺失（见发布裁决第 4 节），正式切流前应由 Sites/NOA 补做演练。
3. **数据恢复**：如需从离线产物恢复，使用 INFRA-002 的 R1550 产物与 `reports/r1365-migration-verification.json` 的校验口径；不得用 UAT 游戏状态或测试夹具覆盖正式数据。
4. **验证项**：V2 可写、V3 数据仍在、DEMO/SAVE-481 与 Authority Pointer 未被误改、`noa_recovery_audit` 未出现非授权操作。
5. **禁止项**：不删除 V3 表、不重置 RNG、不改历史 Persona、不改写历史 NO-GO/验收报告。

## 4. 证据缺口对回滚的影响

`docs/v224-final-go-no-go.md` 与 `docs/v224-capacity-audit.md` 记录的托管长周期、故障注入、3MB+ checkpoint、归档重组与回滚演练仍未有当前发布源的原始回执。这些缺口不影响 W 的源码收口，但构成 Sites 正式切流前的风险确认项。
