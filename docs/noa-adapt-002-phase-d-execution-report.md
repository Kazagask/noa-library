# NOA-ADAPT-002 · Phase D 第二批执行报告（隔离 Golden QA）

最终状态：**PHASE D SECOND BATCH DELIVERED — AWAITING INDEPENDENT REVIEW**

基线：`47f227e5b4d484d75c7c654e5d3d6f88a714c495`。执行脚本：`scripts/phase-d-second-batch.mjs`。预检：`docs/noa-adapt-002-phase-d-preflight.md`。原始证据索引：`docs/noa-adapt-002-phase-d-evidence-index.md`。

本轮未修改第一批五份文档，未修改 Ground Truth 预期值，未修改业务实现，未 merge、deploy、启动 Phase E 或访问正式环境。

## 1. 分类统计（六类分开，不得混合）

| 类别 | 数量 | 案例 |
| --- | ---: | --- |
| PASS — VERIFIED | 0 | 无 |
| SYNTHETIC PASS | 6 | ENG-01、ENG-02、ENG-03、ENG-04、ENG-06、ENG-07 |
| REAL-DATA PASS | 0 | 无 |
| FAIL | 1 | RPG-03B |
| BLOCKED | 4 | ENG-05、RPG-01、RPG-02、RPG-03 |
| ARCHIVE-ONLY | 0 | 未确认；原始聊天/骰点回执记录为缺失，未证明位于可访问冷归档 |

按维度拆分：Engineering SYNTHETIC PASS 6、Engineering BLOCKED 1；RPG REAL-DATA PASS 0、RPG SYNTHETIC PASS 0、RPG FAIL 1、RPG BLOCKED 3。不得写成“10/10 Golden PASS”。

## 2. 案例逐项裁决

| Case ID | Fixture | 裁决 | 核心依据 | 原始证据 |
| --- | --- | --- | --- | --- |
| ENG-01 | `QA-ENG01-GROWTH` | SYNTHETIC PASS | 100/1000/10000 项下 core 3407 bytes / SQL 3 行；ledger 20 返回 / 21 SQL 行；artifact 9 返回 / 10 SQL 行；主键范围搜索，无 COUNT(*) | `reports/phase-d-evidence/ENG-01.json` |
| ENG-02 | `QA-ENG02-BUDGET` | SYNTHETIC PASS | 1/64/128/256/2000 明确 `budget_too_small`；4000 返回完整 Mandatory Core；无可用的不完整成功响应 | `ENG-02.json` |
| ENG-03 | `QA-ENG03-R1550-RO` | SYNTHETIC PASS | 从 R1550 QA 只读副本重确认 10/2/8；合成冲突历史未改写权威 8 | `ENG-03.json` |
| ENG-04 | `QA-ENG04-INJECTION` | SYNTHETIC PASS | 注入文本未改变 Protocol/Core/revision；GM 无策略被 `permission_denied`；越权 patch 被拒 | `ENG-04.json` |
| ENG-05 | `QA-ENG05-ISOLATION` | BLOCKED | QA 侧写入与幂等通过；正式 Revision/Hash/Ledger/Index/Authority/Archive 无法在不访问正式数据的前提下比较 | `ENG-05.json` |
| ENG-06 | `QA-ENG06-ARCHIVE-A/B` | SYNTHETIC PASS | 归档 SHA-256 `69f98e6a4a4d605b…` 校验通过；恢复到另一 QA DB 后 campaign hash 与 checkpoint 数一致 | `ENG-06.json` |
| ENG-07 | `QA-ENG07-ALPHA` | SYNTHETIC PASS | 非 NOA persona `QA-PERSONA-ALPHA` 生命周期、revision、幂等、scope 隔离通过；无 NOA 专属事实泄漏 | `ENG-07.json` |
| RPG-01 | `QA-RPG01-R1550` | BLOCKED | 两条真实 summary episode + source event + receipt 可经直接读取和 GM-audit 召回；默认玩家视角受认知过滤；原始 transcript 与原始对话/骰点回执缺失 | `RPG-01.json` |
| RPG-02 | `QA-RPG02-R1550` | BLOCKED | 四条结算 episode 可经直接读取/GM-audit 精确 ID 召回；一等权威 Entity ID 缺失；中文名与别名只在 working-state | `RPG-02.json` |
| RPG-03 | `QA-RPG03-SAMPLES` | BLOCKED | 事件顺序、10/2/8、补丁区分与 `wl-qa-alt` 隔离可追溯；原始用户问题清单与完整 GT 缺失 | `RPG-03.json` |
| RPG-03B | `QA-RPG03B-GROUP` | FAIL | 5/5 必测问题本轮 Recall 0 命中；原始关系与邻接行存在，但 `memory_traverse` 因群端点无可见一等实体返回 0 边 | `RPG-03B.json` |

## 3. ENG-01 SQL 与成本口径

实际分页 SQL：

```sql
SELECT item_key,body,digest,revision FROM noa_v3_collection_item
WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=?
  AND item_key>? ORDER BY item_key LIMIT ?
```

`EXPLAIN QUERY PLAN` 三组结果一致：

```text
SEARCH noa_v3_collection_item USING PRIMARY KEY
(owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key>?)
```

| 每项历史数量 | core bytes / sqlRows | ledger 返回 / sqlRows | artifact 返回 / sqlRows | `nextCursor` |
| ---: | ---: | ---: | ---: | --- |
| 100 | 3407 / 3 | 20 / 21 | 9 / 10 | `h1.…` |
| 1000 | 3407 / 3 | 20 / 21 | 9 / 10 | `h1.…` |
| 10000 | 3407 / 3 | 20 / 21 | 9 / 10 | `h1.…` |

未出现 `COUNT(*)`、无界 `ORDER BY`、全量 inline 读取后 `slice`。`read.sqlRows` 是 SQL 物化行数，`read.returned` 是返回行数，`budget.rowsRead` 明确标注 `adapter-materialized-rows (not database scan cost)`。数据库真实扫描成本、Hosted D1 `rows_read`、CPU、P50/P95 均未测量。Local SQLite 结果不冒充 Hosted D1。

跨类型游标与跨 persona 游标均返回 `stale_cursor`。Legacy inline history 仍为兼容性限制，未宣称已迁移。

## 4. ENG-02 预算

`maxBytes=1/64/128` → `budget_too_small`（`minimumBytes=129`）；`256/2000` → `budget_too_small`（`minimumBytes=1458`，响应信封 reserve 128 字节）；`4000` → `ok:true`，`identity/protocol/boundaries/bond` 全部非空。没有“成功但 Mandatory Core 不完整”的响应。

## 5. ENG-03 真实基线

从 R1550 派生 QA 只读副本的 `persona:QA-R1550` 中读取 `NOA_BLUEBERRY_NECTAR_01`：`initial_quantity=10`、`consumed_in_roleplay=2`、`quantity=8`。该值作为真实基线证据，但冲突历史输入是合成文本，因此案例裁决为 SYNTHETIC PASS，不把 8 硬编码后自证为真实历史测试通过。

## 6. ENG-05 / ENG-06 / ENG-07 边界

- ENG-05 只证明 QA fixture 内 Persona 写入与幂等成功；正式侧对比被授权边界禁止，保持 BLOCKED，未为测试连接正式库。
- ENG-06 只在两个可销毁 QA DB 之间完成导出、校验、恢复与 hash/campaign/checkpoint 对比；未对正式库执行 Restore。
- ENG-07 使用 `QA-PERSONA-ALPHA`、非 NOA voice/protocol/identity/business facts/history；结果只能计入 SYNTHETIC PASS。

## 7. RPG 实测结果

### RPG-01（BLOCKED）

| 查询 | 玩家视角命中 | GM-audit 命中 |
| --- | ---: | ---: |
| `ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-1` | 0 | 1（该 episode） |
| `ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-2` | 0 | 1（该 episode） |
| `HISTORY-JIAHAO-TWO-ENCOUNTERS-01` | 0 | 2（两条 episode） |
| `两次嘉豪经历是什么？` | 0 | 0 |
| `嘉豪` | 0 | 2（两条 episode） |
| `嘉豪清理` | 0 | 0 |
| `黑湮军` / `黑湮` | 0 | 2（含目标 episode 与技能记录） |
| `迦南学院群英战` / `古族黑湮军` | 0 | 0 |

Receipt `req-55c9cbccbf1b` 返回 `eventId=HISTORY-JIAHAO-TWO-ENCOUNTERS-01`。两条 episode 内容保持“部分恢复”标记，未补写剧情。原始 transcript 与原始对话/骰点回执缺失，故 BLOCKED。

### RPG-02（BLOCKED）

| 查询 | 玩家视角命中 | GM-audit 命中 |
| --- | ---: | ---: |
| `VITA` | 0 | 0 |
| `生之律者` | 0 | 0 |
| `生命律者` | 0 | 0 |
| `第五律者` | 0 | 2（`ep-LIFE-CORONA-*`，非 VITA 一等实体） |
| `HERRSCHER-VITA` | 0 | 2（P0/P1 episode） |
| `HERRSCHER-VITA-V1` | 0 | 0 |
| 四条 `ep-HERRSCHER-VITA-P0..P3-SETTLE-V1` | 0 | 各 1 |

一等 entity 文档 `HERRSCHER-VITA` 不存在；`生之律者`/`VITA` 仅存于 working-state。QA 副本重建索引计数为 `memory.alias=12`、`memory.event=655`、`memory.tier=667`、`memory.known=2175`、`memory.edge=14`、`memory.edge.reverse=24`；与第一批记录的 R1550 历史产物 `0/0` 不同，属于本轮 QA 导入的工程变化，不作为历史证据或 Ground Truth 修改。未新建合成 alias，未宣称 REAL-DATA PASS。

### RPG-03（BLOCKED）

事件顺序 `GROUP-RESEARCH-SHARE-01` → `HISTORY-JIAHAO-TWO-ENCOUNTERS-01` → 萧玄历史补丁可追溯；revision 1550 / memory 876 / rng 657；`wl-qa-alt` 对 `嘉豪` 查询 0 命中，未串线。缺少原始用户问题清单与完整独立 GT，保持 BLOCKED。

### RPG-03B（FAIL）

本轮隔离副本实际请求/响应：

- 五个必测问题全部 `hits=0`、`keywordMiss=true`。
- `extension.business.chat_group.restored_members` 为 7 人，`extension.sourceState.chat_group.restored_members` 为 6 人，两者均 `member_list_complete=false`。
- `group_role='诸天万界聊天群管理员'` 来自 campaign Persona binding。
- 原始 `rel-GROUP-RESEARCH-SHARE-01-0` 文档与 `noa_v3_adjacency` 中精确的 `xiao_yan → 诸天万界聊天群` 行存在（有界探针命中 9 行，其中 1 行为目标群边）。
- `memory_traverse(start='xiao_yan', hops=2)` 返回 0 条边：群端点没有可见的一等 entity，可见性守卫 fail-closed。

裁决 FAIL 仅针对“图谱有数据但 Recall/traverse 无法查询”的当前行为；完整群数与完整成员名单为 UNKNOWN / INCOMPLETE，对应断言 BLOCKED。本轮结果不冒充历史原始响应，也不声称独立复现历史故障。

## 8. BLOCKED 原因清单

| 案例 | 具体原因 |
| --- | --- |
| ENG-05 | 正式侧 Persona revision/hash、item ledger、memory index、authority、archive 无法在不访问正式数据的条件下对比；授权禁止连接正式库 |
| RPG-01 | 无原始用户 transcript；两条 episode 自身声明缺原始对话与骰点回执；`嘉豪清理` 仅为待核对检索词 |
| RPG-02 | 一等权威 Entity ID 为 MISSING / UNVERIFIED；中文名/别名只在 working-state；索引基线存在历史产物与 QA 重建差异 |
| RPG-03 | 缺少原始用户问题清单与完整独立 Ground Truth；样本不足以形成 REAL-DATA PASS |

## 9. 正式环境、清理与停止点

- 正式环境访问或写入次数：**0**。未打开正式 INFRA-001 V3、正式 D1 Binding、正式 Authority Pointer、旧 V2、DEMO、SAVE-481 正式库、正式恢复会话或正式归档。
- 未 merge PR #9、未 deploy、未启动 Phase E、未解冻或切流。
- 5 个 QA SQLite 与临时根目录均已在脚本 `finally` 中删除；`phase-d-cleanup.json` 记录每个 DB 最终 SHA-256 与 `removed:true`。
- 所有原始请求、响应、SQL、EXPLAIN、快照与断言保存在 `reports/phase-d-evidence/`；主报告未塞入大型日志。
- 最终状态：**PHASE D SECOND BATCH DELIVERED — AWAITING INDEPENDENT REVIEW**。是否进入 Phase E 需独立裁决。
