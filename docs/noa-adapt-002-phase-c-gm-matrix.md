# NOA-ADAPT-002 · GM01–GM16 验收矩阵（Phase C 返修补充）

本矩阵按已批准 R9.6 / R9.7 补齐。所有执行结果均为本地隔离 SQLite / 本地 R1550 备份只读副本证据；不包含 Hosted D1、正式 INFRA-001、正式 V3、旧 V2、DEMO 或真实 ChatGPT GM 客户端验收。

## Ground Truth 来源策略

- Persona 权威字段：`backups/R1550/noa-library-backup.json` → `document.persona`（`id=noa`、`namespace=noa/persona-relationship`、`version=1`、identity/voice/boundaries/relationship 四个 Mandatory Core 字段）。
- GM02 物品真值：`backups/R1550/noa-library-backup.json` → `document.campaignPersonas.SAVE-481.parts.importedProfile.inventory[0]`（`NOA_BLUEBERRY_NECTAR_01`，`quantity=8`、`initial_quantity=10`、`consumed_in_roleplay=2`）。
- 行为契约真值：`docs/noa-adapt-002-requirements.md` R9.1–R9.5、`docs/noa-adapt-002-task-breakdown.md` C6/D6/E3/E5/E6。
- 本地 synthetic 数据仅用于 100/1000/10000 增长压力输入，**不作为 Ground Truth**。
- 无可核对的独立 Hosted 证据时明确标记 `BLOCKED` 或 `NOT VERIFIED`；未编造 PASS。

## 矩阵

| ID | 测试目标 | Ground Truth 来源 | 输入 | 实际输出 | 预期 / 实际差异 | 字节数 / rows_read / CPU / P50 / P95 | 裁决 | 证据文件位置 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GM01 | Persona core 有界读取且 Mandatory Core 不被裁剪 | R1550 `document.persona` + R9.3/R9.4 | `persona_load(personaId=noa, maxBytes=4000)` | `personaId=noa`、`domain=persona`、`core.identity/protocol/boundaries/bond` 均非空；完整 history 未返回 | 契约要求一致；Hosted 客户端未验证 | 100/1000/10000 项时 `budget.bytes=1888/1889/1890`、`rowsRead=2`；CPU/P50/P95 NOT VERIFIED | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-task9-persona.test.ts`；`tests/noa-adapt-002-phase-c-review-amendments.test.ts`；本文件 |
| GM02 | R1550 备份物品数量核对 | R1550 `campaignPersonas.SAVE-481.parts.importedProfile.inventory[0]` | 只读读取备份 JSON | `NOA_BLUEBERRY_NECTAR_01`：id 匹配，`quantity=8`，`initial_quantity=10`，`consumed_in_roleplay=2`，`owner=NOA` | 预期 8，实际 8，差异 0 | 不适用（文件证据） | PASS（备份核对）；Hosted persona_load 展示 NOT VERIFIED | `backups/R1550/noa-library-backup.json`；`docs/noa-adapt-002-phase-a.md`；本文件 |
| GM03 | Persona 独立 revision 与 CAS | R9.5 + R1550 `version=1` | `persona_update` 正确/陈旧 `expectedRevision` | 正确 revision 1→2；陈旧 expectedRevision 返回 `revision_conflict`；并发 Head 冲突返回 `concurrent_write` | 契约一致；Hosted 并发未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-task9-persona.test.ts`；`tests/noa-adapt-002-phase-c-review-amendments.test.ts` |
| GM04 | Persona 幂等键、指纹与命名空间 | R9.5 | 同 key 重放；同 key 不同 patch | 重放返回 `duplicate:true` 且 revision 不增加；不同指纹返回 `idempotency_conflict` | 契约一致；Hosted 多客户端未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-task9-persona.test.ts`；`tests/noa-adapt-002-phase-c-review-amendments.test.ts` |
| GM05 | Persona 授权、冻结与工具暴露 | R9.5 + 权威矩阵 | owner 调用；冻结指针后调用；读取 tools/list | owner 可写；冻结后 `authority_frozen`；`persona_update` 仅在 Sites V3 暴露且 schema 必填 `personaId` | 契约一致；真实 Hosted token 未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-task9-persona.test.ts`；`tests/noa-adapt-002-phase-c-review-amendments.test.ts`；`apps/sites/src/authority-matrix.js` |
| GM06 | Persona core 在 100/1000/10000 增长下不读全史 | R9.4/R9.6；增长数据仅本地压力输入 | 分别注入 100/1000/10000 ledger 项后 core 读取 | `budget.bytes=1888/1889/1890`；`rowsRead=2`；`refs.ledger.count=100/1000/10000`；`memory` 未返回 | 无“全量读取后截断”；字节随 ledger 增长基本恒定 | bytes/rows_read 见实际输出；history bodies read=0；CPU/P50/P95 NOT VERIFIED | PARTIAL（本地 PASS，Hosted 性能 NOT VERIFIED） | 本文件“GM06/GM10 本地测量命令”；`tests/noa-adapt-002-phase-c-task9-persona.test.ts` |
| GM07 | Persona 历史召回与精确证据访问 | D6 + R9.2；需独立 QA Ground Truth | 本地仅有合成 ledger 与精确分片 | 精确 `part=episodes/inventory` 可分页；无独立历史 Ground Truth 可比对 | 缺少已批准 QA 历史语料，差异无法判定 | 不适用 | BLOCKED（需独立 QA 历史语料） | `docs/noa-adapt-002-task-breakdown.md`；本文件 |
| GM08 | Mandatory Core 完整性与非法 patch 拒绝 | R1550 `document.persona.parts` + R9.3 | identity/protocol/boundaries/relationship 分别传 `null`、`{}`、字符串、数组 | 16 个非法组合均返回 `invalid_arguments`，并列出 canonical invalid field；Persona doc/revision/receipt/tx/collection 快照不变 | 契约要求一致；Hosted 客户端未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-review-amendments.test.ts` |
| GM09 | Optional Context 与 Mandatory Core 不互相覆盖 | R9.2 + R1550 `parts.preferences` | 更新 `parts.preferences`，随后 core 读取 | optional preferences 更新成功；core 四字段保持 R1550 真值；`summary` 未伪造 | 契约一致；完整 Optional/Summary Ground Truth 不足 | 不适用 | PARTIAL（本地 PASS，语料不足） | `tests/noa-adapt-002-phase-c-review-amendments.test.ts`；`tests/noa-adapt-002-phase-c-task9-persona.test.ts` |
| GM10 | Persona ledger/collection 精确分页 | R9.4/R9.6；增长数据仅本地压力输入 | `part=inventory, limit=20`，100/1000/10000 项 | 每页 20 项；`total=100/1000/10000`；`nextCursor=20`；第二页从 key `20` 开始 | 契约一致；无 full-history-read-then-truncate | `budget.bytes=1466/1467/1468`；`rowsRead=21`；history bodies read=21（当前页）；CPU/P50/P95 NOT VERIFIED | PARTIAL（本地 PASS，Hosted 性能 NOT VERIFIED） | 本文件“GM06/GM10 本地测量命令”；`tests/noa-adapt-002-phase-c-task9-persona.test.ts` |
| GM11 | Identity / Protocol / Bond / Preference 精确分片读取 | R1550 `document.persona.parts` + R9.2 | `part=identity/protocol/boundaries/relationship`；patch `protocol` 别名 | 精确分片返回对应非空对象；`protocol` 写入规范化为 canonical `voice`；未知 part 返回 `unsupported_section` | 契约一致；Hosted 客户端未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-review-amendments.test.ts`；`tests/noa-adapt-002-phase-c-task9-persona.test.ts` |
| GM12 | Campaign binding 不覆盖全局 Persona 权威 | R9.1 + R1550 `persona` 与 `campaignPersonas.SAVE-481` | `persona_load(campaignId=demo)` | `binding.campaignId=demo` 仅作为引用；`personaId/version/core` 仍取全局权威文档 | 契约一致；Hosted 多 binding 场景未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-task9-persona.test.ts`；`apps/sites/src/storage-v3.js` |
| GM13 | 世界线 checkpoint/restore 不重置 Persona | R9.1 + B8 | checkpoint 后 `persona_update`，再 restore | restore 后 Persona revision 与更新内容保持不变 | 契约一致；Hosted checkpoint 未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-task9-persona.test.ts` |
| GM14 | 跨域资源转移与受保护字段拒绝 | R9.5 + A3 返修契约 | patch 顶层 `id/domain/revision/version/persistentAcrossWorldlines/ledger/memory/unknownField` | 全部 `invalid_arguments`；快照无写入副作用 | 契约一致；Hosted 多域资源未验证 | 不适用 | PARTIAL（本地 PASS，Hosted NOT VERIFIED） | `tests/noa-adapt-002-phase-c-review-amendments.test.ts` |
| GM15 | Persona + binding 的归档/灾难恢复覆盖 | B10 + E3；仅独立 QA 可执行 | 未执行 Hosted archive/DR | 无 Hosted 归档往返证据 | 无法判定 | 不适用 | BLOCKED | `docs/noa-adapt-002-adr.md`；`docs/noa-adapt-002-phase-c-summary.md` |
| GM16 | 真实 ChatGPT GM 客户端多轮验证 | E6；需真实客户端 transcript | 未执行 | 无 transcript | 无法判定 | 不适用 | BLOCKED | `docs/noa-adapt-002-phase-c-summary.md`；本文件 |

## GM06/GM10 本地测量命令

```bash
node --input-type=module - <<'EOF'
# 使用隔离临时 SQLite；导入 initialVault + promoteV3AndActivate；
# 分别注入 100/1000/10000 ledger 项；
# 调用 personaLoadV3({personaId:'noa',maxBytes:4000})
# 与 personaLoadV3({personaId:'noa',part:'inventory',limit:20,maxBytes:4000})。
EOF
```

实际输出（`budget.bytes` 为 UTF-8 序列化 data 字节数，`rowsRead` 由适配器报告）：

| ledger 项数 | core budget.bytes | core rowsRead | ledger page budget.bytes | page rowsRead | page items | nextCursor |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 1888 | 2 | 1466 | 21 | 20 | 20 |
| 1000 | 1889 | 2 | 1467 | 21 | 20 | 20 |
| 10000 | 1890 | 2 | 1468 | 21 | 20 | 20 |

CPU、P50/P95 与 Hosted D1 `rows_read` 均未在本次返修中测量，保持 `NOT VERIFIED`；上表 rowsRead 是本地 SQLite 适配器的读行数，不描述为 Hosted D1 计数。
