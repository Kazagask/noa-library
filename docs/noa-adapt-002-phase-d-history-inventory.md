# NOA-ADAPT-002 · Phase D 历史证据盘点（第一批 · 只读审计）

状态：**DRAFT — 待独立审阅**。本文件只记录只读审计结果，不包含最终 Golden 验收裁决，也没有执行任何 ENGINE/RPG 测试。

基线：`feature/noa-infra-001` @ `752df96e6f824785d48a0ac20ab27e83aeadb34c`；工作区干净；PR #9 HEAD 与远端一致。

授权边界：只读审计、历史证据溯源、Ground Truth 编制、独立 QA Fixture 设计。未执行 merge、deploy、正式迁移、正式写入、正式恢复、解冻、Hosted QA 或任何修改正式存档的操作。

## 1. 审计方法

- 读取仓库文档、测试、报告、备份与恢复产物；对大体积 JSON 使用只读解析，对 SQLite 使用只读连接，对 SQL 分片使用文本检索。
- 未启动 Hosted 环境，未启动生产或正式 D1 写入路径，未调用任何会写入的工具。
- “0 命中”只作为当前索引/查询路径的观察，不作为历史事实不存在的证明。
- 用户提供的问题原文与历史故障描述单独标注为“本轮用户指令”，不冒充仓库内独立 Ground Truth。

## 2. 数据源总表

| 数据源 | 存储位置 | 版本 / Scope | 原始 / 摘要 / 派生 | 可追溯原始事件 | 当前 API 可达性 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| PR #9 与 Phase A–C 文档 | `docs/noa-adapt-002-*.md`、`reports/*.json` | 工程交付基线 `752df96` | 派生工程断言与裁决记录 | 可追溯到提交/报告 | 仓库内可读 | PASS（工程证据） |
| NOA-ADAPT-001 原始需求与 Golden QA 记录 | 未找到；全树无 `NOA-ADAPT-001` / `ADAPT-001` 文档 | 不适用 | 缺失 | 不可追溯 | 不可达 | **MISSING / BLOCKED** |
| R1365 备份 | `backups/R1365/noa-library-backup.json`；`backups/R1365/verification.json` | release `2.0.0-storage.4`，schema 2，sourceVersion 99，storageVersion 1372；revision 1365；`SAVE-481/wl-main` | 只读生产导出的历史快照 | 是，events 1992 / receipts 1372 | 仓库文件可读；默认 API 不指向它 | 原始历史证据 |
| R1550 备份 | `backups/R1550/noa-library-backup.json` | release `2.0.0-storage.4`，schema 2，sourceVersion 99，storageVersion 1559；revision 1550；`SAVE-481/wl-main` | 只读生产导出的历史快照 | 是，events 2234 / receipts 1559 / checkpoints 9 | 仓库文件可读；默认 API 不指向它 | 原始历史证据（主要） |
| R1550 恢复库 clean / loaded | `deploy/data/r1550-recovery/clean.sqlite`、`loaded.sqlite` | owner `save481-recovery`；`SAVE-481/wl-main` revision 1550 / memory 876 / rng 657；authority `v3, frozen=1` | 由 R1550 导入后的派生 V3 实例 | 通过 batch/pages 可回溯 | 需 `NOA_DB_PATH` + 隔离 owner + GM 身份 | 派生副本，不是生产本身 |
| R1550 runtime / smoke 库 | `deploy/data/r1550-recovery/runtime.sqlite`、`smoke.sqlite` | event 2235 / tx 1560；collection 45 vs 44 | 导入后 smoke/runtime 派生状态 | 可回溯到导入流程 | 同上，但含 smoke 副作用 | 派生，不作为真实基线 |
| R1550 SQL 分片与批次 | `deploy/data/r1550-recovery/sql/data-*.sql`、`recovery/recovery-batches.jsonl` | 397 batches、15182/15182 rows 的导入证据 | 派生加载产物 | 可映射到备份行 | 文本可读 | 派生完整性证据 |
| `reports/final-acceptance.json` | 仓库报告 | release `2.2.4-storage-reliability`，backup revision 1365 | 派生验收报告 | 基于 R1365 | 仓库可读 | 不是 R1550 / Phase D Ground Truth |
| `reports/phase-c-local-acceptance.json` | 仓库报告 | G01–G09 全部 `BLOCKED` | 本地工程验收状态 | 仅指向测试代码 | 仓库可读 | 不含业务问题原文 |
| 正式 Persona 导入源 | `imports/persona/SAVE-481-persona.json`、`imports/doupo/SAVE-481-campaign-staged.json`、`imports/doupo/SAVE-481_structured.json`、`imports/doupo/deltas/SAVE-481-MEDUSA-07.json` | Phase A 已声明缺失 | 原始导入源 | 不可核对 | 不可达 | **MISSING / BLOCKED** |
| R1552 备份 | 未找到；`docs/noa-infra-001-delivery.md` 说明真实备份未上传 | 不适用 | 缺失 | 不可追溯 | 不可达 | **MISSING / BLOCKED** |
| Hosted D1 / 正式 authority pointer / QA endpoint | 未提供 | 正式 V3 冻结，Hosted 状态未复核 | 缺失授权访问 | 不可核对 | 不可达 | **BLOCKED** |

## 3. 真实跑团案例证据

### 3.1 RPG-01 · 两次嘉豪经历历史召回

| 项目 | 证据 |
| --- | --- |
| 原始业务问题 | 当前确认的用户业务问题：「两次嘉豪经历是什么？」（本轮用户指令，仓库中未找到独立原始提问记录）。「嘉豪清理」仅为待核对的历史检索词，不是已证实事件名称。 |
| 原始事件 | `backups/R1550/noa-library-backup.json` → `document.campaigns.SAVE-481.lines.wl-main.episodes[27]` / `[28]` |
| Episode ID | `ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-1`、`ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-2` |
| Source event | `HISTORY-JIAHAO-TWO-ENCOUNTERS-01`；`document.events[31]`，`counts.episodes=2`，`appliedRevision=13` |
| Receipt | `document.receipts['SAVE-481:wl-main:SAVE-481-HISTORY-JIAHAO-TWO-ENCOUNTERS-01']` → `req-55c9cbccbf1b` |
| 数据性质 | **历史检索摘要 / 部分恢复**；记录自身声明“尚未取得完整原始对话或检定回执”“尚缺原始完整日志与真实检定回执”，confidence 0.6 / 0.85。不是原始聊天记录或原始骰点回执。 |
| 事件一摘要证据 | 标题「嘉豪名场面001·选拔赛群英战（部分恢复）」；时间约 2026-11-24 21:46 与 22:19 UTC；含「我可是最强的」、选拔赛群英战、1v49、五条悟教学局、九轮战斗/49 名对手/按 49 名对手结算技能经验；不能确认地点、存档号、逐轮结果、最终胜负或嘉豪评分；是否为玩家所指第一次经历“暂待确认”。 |
| 事件二摘要证据 | 标题「嘉豪名场面002·黑湮军一对十二」；时间约 2026-11-25 14:01–14:16 UTC；SAVE-452 首轮古界黑湮军演武场，古青阳先手，萧炎未行动即败北，向死而生被误禁；旧对话摘要称后续修正触发，SAVE-459 击败 11 人、翎泉认输、十二人均败、嘉豪指数 100；仍缺原始完整日志与真实检定回执。 |
| 补丁标识 | `ep-XIAOXUAN-REMOTE-CONTACT-HISTORY-PATCH-V1` 存在于 R1550 `episodes[498]`，source event `XIAOXUAN-REMOTE-CONTACT-HISTORY-PATCH-V1`，receipt `req-d56a6c71f6ca`。内容是玩家追认的萧玄远程对话历史补丁，明确“非原始档案恢复”“本次未能检索原始内容”；**不能证明包含嘉豪事件**。 |
| 用户追加锚点 | 本轮用户指令给出「迦南学院群英战」「古族黑湮军」「黑湮军」「黑湮」。备份中字面量 `迦南学院群英战` = 0、`古族黑湮军` = 0；实际存在的是「选拔赛群英战」与「古界黑湮军」。 |
| 关键词计数 | R1550：`嘉豪` 82、`嘉豪清理` 0（待核对检索词，非事件名）、`HISTORY-JIAHAO-TWO-ENCOUNTERS-01` 71、`黑湮`/`黑湮军` 102、`清理` 18；`清理` 命中与该事件无关。 |
| 当前 API 可达性 | 两条 episode 已作为 `noa_v3_doc(family='episode:SAVE-481:wl-main')` 存在，精确 ID Recall 路径可达；但 `memory.alias`/`memory.event` 索引为 0，别名/事件锚点确定性路径不可用。 |
| 分类 | **原始摘要存在但证据不完整**；不是 REAL-DATA PASS。独立原始对话/骰点记录缺失 → 具体剧情细节不得补全。 |

### 3.2 RPG-02 · VITA 中文名称召回

| 项目 | 证据 |
| --- | --- |
| 原始业务问题与故障 | 本轮用户指令：VITA 能召回约 10 条有效记录；「生之律者」0 命中；「生命律者」0 命中；「第五律者」存在间接命中。仓库中无独立故障报告。 |
| 身份字段（working-state） | `HERRSCHER-VITA`：working-state record ID；`HERRSCHER-VITA-V1`：稳定引用；`生之律者`：working-state 中文名称；`VITA`：working-state alias；一等权威 Entity ID：**MISSING / UNVERIFIED**。working-state record ID 不得标为已确认权威 Entity ID。mark `生·生命本源`。 |
| 稳定引用出处 | `state.actors.xiao_yan.skills[24].current_parameters.fifthConstructRef='HERRSCHER-VITA-V1'`；`realmSync.id='HERRSCHER-REALM-SYNC-PATCH-V1'`，`appliedThroughStars=4`。 |
| Entity 记录 | R1550 `entity:SAVE-481:wl-main` 无 `HERRSCHER-VITA` / `VITA` / `LIFE-CORONA`；`noa_v3_entity` 表为 0。权威实体文档缺失。 |
| 结算 episodes | `ep-HERRSCHER-VITA-P0-SETTLE-V1`「VITA·生命核心定型」、`P1`「十六炎构装制造」、`P2`「万物归生·治疗验收」、`P3`「五象编队接口验收」，均有 sourceEventId 与 receipt。 |
| 中文别名 | `生之律者` 在 R1550 出现 12 次；`生命律者` 0 次；`第五律者` 80 次但多为延后/否定范围文本与 `pendingEvents[238].action='第五律者完成，本地待命…'`，不是规范 alias。 |
| 关键词计数 | R1550：`VITA` 356、`生之律者` 12、`生命律者` 0、`第五律者` 80。VITA 计数含 `VITA1500MP` 等 token，不等于独立实体数。 |
| 当前 API 可达性 | `memory_recall` 精确 ID 可达 4 条结算 episode；别名/event 索引 0，中文名称只能靠 tier/LIKE 文本路径或 `state_read(section='pendingEvents')`；`memory.alias` 确定路径不可用。 |
| 分类 | **原始派生记录存在但权威实体与别名索引缺失**；一等权威 Entity ID 为 MISSING / UNVERIFIED，真实中文召回当前不可判 PASS。禁止新建 VITA fixture 后宣称真实历史修复。 |

### 3.3 RPG-03 · 真实跑团事实一致性

| 项目 | 证据 |
| --- | --- |
| 原始业务问题 | 本轮用户指令要求从真实历史中选择可追溯的角色、事件和状态变化；未提供独立原始问题清单。 |
| 可用样本 | R1550 的 `ep-HISTORY-JIAHAO-*`、`ep-HERRSCHER-VITA-*`、`ep-GROUP-RESEARCH-SHARE-01`、`rel-GROUP-RESEARCH-SHARE-01-0`、SAVE-481 revision 1550/876/657、蓝莓蜜丸 8/10/2。 |
| 限制 | 多数记录是结算/恢复摘要，不是原始聊天日志；checkpoint 与 campaign document 存在大量重复，不可重复计数为真值。 |
| 分类 | 可建立 **REAL-DATA DRAFT**，但缺少用户原始问题 transcript 与独立 QA Ground Truth；最终验收保持 BLOCKED。 |

### 3.4 RPG-03B · Chat Group Inventory & Membership Recall（用户补充案例）

用户指令中该补充案例也标为 RPG-03；本盘点将其记为 **RPG-03B**，以免与“真实跑团事实一致性”混淆。

| 项目 | 证据 |
| --- | --- |
| 原始业务问题 | 本轮用户指令：「有几个群聊？群聊有几个人？」 |
| 已知上下文（用户线索） | 群聊名称「诸天万界聊天群」；关联人物萧炎、诺娅、五条悟；诺娅身份管理员。用户明确说明这不是完整 Ground Truth。 |
| 历史故障 | 本轮用户指令：聊天群 0、群聊 0、群成员 0、诸天万界 0、群员 0；关系图谱有节点但 Recall 返回失败；历史结论 FAIL。仓库中无独立复现日志。 |
| 当前业务状态 | R1550 `state.extension.business.chat_group`：`name='诸天万界聊天群'`、`restored_members=['韩立','方源','叶凡','五条悟','两面宿傩','澪','灶门炭治郎']`、`member_list_complete=false`、`group_alias='一群'`、capabilities/prohibited 字段。7 是 restored list 长度，**不是确认的成员总数**。 |
| 源状态投影 | `state.extension.sourceState.chat_group` 同样名称，但 `restored_members` 只有 6 人（无灶门炭治郎），同样 `member_list_complete=false`。 |
| 管理员身份 | `campaignPersonas.SAVE-481.parts.importedProfile.group_role='诸天万界聊天群管理员'`；字面量 `诺娅管理员` 0。该字段在 campaign binding Persona 中，不在全局 persona。 |
| 关系边 | `relations[30] id='rel-GROUP-RESEARCH-SHARE-01-0'`，subject `xiao_yan`，predicate `shared_nonconfidential_summary_with`，object `诸天万界聊天群`，visibility `群成员`，confidence 1，source event `GROUP-RESEARCH-SHARE-01`。`noa_v3_adjacency` 仅此一组 forward/reverse 群边。五条悟没有直接群成员边。 |
| Episode 锚点 | `ep-GROUP-RESEARCH-SHARE-01`：萧炎在群内分享理论、五条悟提出选择性必中、诺娅提醒群规；source event `GROUP-RESEARCH-SHARE-01`。 |
| 群数量 | 未在权威备份中找到数值字段。`reports/final-acceptance.json` 提到 `DOUPO-ACADEMY-GROUP`（另一群）和“二群”分类标签，但它是 R1365 派生报告，不能作为 R1550 群总数。 |
| 关键词计数 | R1550：`诸天万界聊天群` 101、`群聊` 11、`诺娅管理员` 0、`group_role` 3、`五条悟` 444（多数与群成员无关）。 |
| 当前 API 可达性 | 群名在 `noa_v3_component(state/extension)`，无专用 `STATE_SECTIONS.chat_group`；管理员身份可经 `persona_load(campaignId='SAVE-481')` binding 读取；一条群关系边可经 `memory_traverse` 读取；Recall 的 alias/event 索引为 0。 |
| 分类 | **关系与部分名单存在，完整名单/群总数不可证明**。不得把 3 个已知人物、7 个 restored members 或“二群”标签当作完整答案。 |

## 4. 数据状态分类（本盘点结论）

| 分类 | 结论 |
| --- | --- |
| 原始记录存在且可检索 | R1550 备份与恢复库中的两条嘉豪摘要 episode、四条 VITA 结算 episode、群研究 episode、SAVE-481 revision/ledger 基线；精确 ID 或文件级检索可达。 |
| 原始记录存在但索引缺失 | 嘉豪锚点、VITA 中文名称、群聊自然语言问题；`memory.alias` 与 `memory.event` 索引行数均为 0，Recall 只能走 tier/LIKE 文本兼容路径。 |
| 实体别名映射缺失 | VITA 没有一等 entity 文档；`生之律者` 只在 working-state `plan.body.name`，`alias='VITA'` 不是 entity alias index 行。群聊没有权威 entity ID。 |
| 数据存在但查询范围错误风险 | 默认 API 指向空的 `deploy/data/local.sqlite`；SAVE-481 数据只在 R1550/R1365 恢复副本中。跨 campaign/worldline/owner 的 scope 必须显式指定。 |
| 数据只在冷归档 | 原始聊天日志、原始检定回执、萧玄远程对话原始内容：记录自身声明缺失或未检索到；当前不能判定为可检索。 |
| 数据已丢失或无法确认 | 两次嘉豪事件的完整原始细节、完整群聊数量与成员名单、独立 QA Ground Truth、用户原始提问 transcript；均不得自行补全。 |

## 5. 缺失文件与所需访问范围

| 缺失项 | 证据 | 所需访问范围 |
| --- | --- | --- |
| 用户原始业务问题与历史故障 transcript | 本轮指令含有问题原文；仓库与历史对话检索均无独立记录 | 提供原始聊天/工单导出，或授权可核对的只读 transcript |
| `imports/persona/SAVE-481-persona.json` 与 3 个 doupo import blobs | `docs/noa-adapt-002-phase-a.md`、`docs/noa-adapt-002-task-breakdown.md` 已声明缺失 | 私有 vault / 授权只读导出 |
| R1552 真实备份 | `docs/noa-infra-001-delivery.md`：真实备份未上传 | 授权 R1552 脱敏只读快照 |
| G01–G09 独立 Ground Truth、GM07-GT 内容语料 | `reports/phase-c-local-acceptance.json` 全部 BLOCKED | 独立 QA 提供的 Ground Truth 与期望输出 |
| Hosted D1 / Worker / 认证身份 / `wl-qa` / `QA-ADAPT-002` | ADR-009、Phase C summary、QA isolation plan | 隔离 Hosted 环境与独立 token；不得复用正式 owner |
| Hosted rows_read / CPU / P50 / P95 | GM matrix 标记 NOT VERIFIED | Hosted 可观测性授权 |
| 嘉豪原始对话/检定回执 | episode 自身声明缺失 | 原始聊天存档、骰点日志或可核对导出 |
| VITA 一等实体与 alias/event 索引 | R1550 恢复库索引统计为 0 | 独立确认是否允许在 QA 副本中重建索引；不得改正式库 |
| 群聊完整成员与群总数 | `member_list_complete=false`；仅 1 条群关系边 | 原始群聊设定/关系存档与成员关系边来源 |

## 6. 只读审计结论

当前仓库足以建立 **Ground Truth 草案**，但不足以宣布任何真实 RPG Golden PASS。所有真实业务案例缺少独立可核对的原始数据或完整索引；所有 Hosted/性能项目仍为 BLOCKED / NOT VERIFIED。本盘点没有把一次搜索 0 命中解释为事实不存在，也没有用合成 fixture 替代真实历史。

## 7. 历史故障复现边界

| 层级 | 来源 | 第一批状态 |
| --- | --- | --- |
| ① 用户提供的历史故障观察 | 本轮用户指令中的 0 命中描述与历史 FAIL 结论 | 仅作为 `USER-PROVIDED, UNVERIFIED BY TRANSCRIPT` 线索；不是本轮实测 |
| ② R1550 当前快照静态证据 | `backups/R1550/*.json`、恢复库与 SQL 分片的只读解析 | 已记录为静态证据；只读，不产生 Recall 请求/响应 |
| ③ 本轮实际执行的 Recall 请求与响应 | 隔离 QA 副本上的真实调用 | **0 次**；第一批未执行任何 Recall，未保存任何本轮响应 |

原始历史 Transcript 与当年的请求/响应均缺失，因此**不能声称已独立复现历史故障**。第二批只能在隔离副本上记录本轮实际修复前后响应，作为本轮工程证据；不得把本轮结果冒充历史原始证据，也不得把静态快照命中写成历史召回复现。
