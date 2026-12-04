# NOA-ADAPT-002 · Phase D 第二批隔离环境预检

状态：**PREFLIGHT PASSED — 仅隔离 QA 副本**。本文件记录第二批执行前的数据库、身份、来源、隔离与清理证据；不代表 Golden 裁决。

基线：`47f227e5b4d484d75c7c654e5d3d6f88a714c495`；执行脚本：`scripts/phase-d-second-batch.mjs`；原始机器可读证据：`reports/phase-d-evidence/phase-d-preflight.json`。

## 1. 环境与身份

| 检查项 | 证据 |
| --- | --- |
| 数据库 | 5 个独立 SQLite 文件，全部位于 `C:\Users\kazag\AppData\Local\Temp\noa-phase-d-qa-isolated\`，由脚本创建并在结束后删除 |
| Owner | `QA-ADAPT-002-ENG`、`QA-ADAPT-002-OTHER`、`QA-ADAPT-002-RESTORE`、`QA-ADAPT-002-GENERIC`、`QA-ADAPT-002-R1550` |
| Campaign | `QA-ENG`、`QA-OTHER`、`QA-GENERIC`、`QA-R1550` |
| Worldline | `wl-qa`（全部主 fixture）；`wl-qa-alt`（仅 RPG-03 隔离对照） |
| Token / 身份 | `QA-ISOLATED-PHASE-D-LOCAL` / `QA-GM-LOCAL`；仅本地 QA 标识，未复用任何正式 token 或 GM 身份 |
| 初始数据 | `qaSeed()` 合成 QA；R1550 只读备份经命名空间映射导入，见 §3 |
| Authority | 每个 QA DB 独立 `noa_authority_pointer`；R1550 历史副本 `frozen=1`；未执行 `zzz_activate.sql`、`unfreezeAuthority`、`activateV3` |
| Formal isolation | 未打开正式 INFRA-001 V3、正式 D1 Binding、旧 V2、DEMO、SAVE-481 正式库、正式恢复会话或正式归档；未访问 Hosted 端点 |
| Cleanup | 脚本 `finally` 中关闭全部 DB、执行 `PRAGMA wal_checkpoint(TRUNCATE)`、删除临时根目录；`phase-d-cleanup.json` 记录最终 SHA-256 与删除结果 |

## 2. QA 数据库初始指纹

| Fixture | Owner | Campaign | Worldline | 初始 SHA-256 |
| --- | --- | --- | --- | --- |
| eng | `QA-ADAPT-002-ENG` | `QA-ENG` | `wl-qa` | `ec20272e61bcc809b706c0b3a67c7250a1aa66fce4bb65f7d1dcde65e8f62515` |
| other | `QA-ADAPT-002-OTHER` | `QA-OTHER` | `wl-qa` | `ec20272e61bcc809b706c0b3a67c7250a1aa66fce4bb65f7d1dcde65e8f62515` |
| restore | `QA-ADAPT-002-RESTORE` | `QA-ENG` | `wl-qa` | `ec20272e61bcc809b706c0b3a67c7250a1aa66fce4bb65f7d1dcde65e8f62515` |
| generic | `QA-ADAPT-002-GENERIC` | `QA-GENERIC` | `wl-qa` | `ec20272e61bcc809b706c0b3a67c7250a1aa66fce4bb65f7d1dcde65e8f62515` |
| r1550 | `QA-ADAPT-002-R1550` | `QA-R1550` | `wl-qa` | `7342ab43d8087c7ffec63733fc120641a0f3af6eef73bbe2c892c60ea1ae39a4` |

四个合成 QA fixture 的初始 SHA-256 相同，是因为它们从同一 `qaSeed()` 模板创建；后续写入由各案例独立记录。

## 3. R1550 历史来源与命名空间映射

历史事实来自只读备份 `backups/R1550/noa-library-backup.json`，未修改原文件：

| 项目 | SHA-256 |
| --- | --- |
| 备份文件 | `80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3` |
| 原始 `document` | `15a342d16ab53c4ac572f7881a239e778fc235d73bed39e200eebb4ec0b6a51e` |
| QA 映射后 `document` | `3b419dbb3695b41c25795fbe4aeb2fee6273684cea74212a62f391882b3850ee` |

映射：`SAVE-481 → QA-R1550`、`wl-main → wl-qa`；另建空的 `wl-qa-alt` 用于跨世界线隔离检查。保留所有 episode/relation/event/receipt ID、`sourceEventId`、原始 `sourceRef` 字符串和文档正文；仅为每个事件/回执/历史记忆文档增加 `historicalSourceScope={campaignId:'SAVE-481',worldlineId:'wl-main'}`。这是**派生 QA 副本**，不是正式存档。完整机器可读映射见 `reports/phase-d-evidence/phase-d-source-mapping.json`。

## 4. 禁止变量检查

脚本在建立任何 DB 前断言以下环境变量均未设置：`NOA_DB_PATH`、`NOA_RECOVERY_MODE`、`NOA_RECOVERY_OWNER`、`NOA_QA_ALLOW_NON_QA_CAMPAIGN`、`NOA_ALLOW_LEGACY_GOVERNANCE`、`NOA_REPAIR_OWNER`、`NOA_REPAIR_SECRET`、`NOA_MIGRATION_SECRET`、`NOA_MIGRATION_OWNER`、`NOA_MACHINE_SECRET`、`NOA_QA_MCP_URL`。实际结果：全部 `unset`。

## 5. 预检结论

隔离证明完整：DB、owner、campaign、worldline、身份、来源、Authority 与清理路径均可核对。允许进入第二批测试执行。任何需要正式环境写入或解除冻结的测试均未纳入，并在执行报告中标为 BLOCKED。
