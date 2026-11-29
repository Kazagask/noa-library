# NOA-ADAPT-002 · Real RPG Golden Cases（Phase D 第一批 · 原始案例映射）

状态：**DRAFT — 待独立审阅**。本文件只建立真实跑团案例映射与原始证据清单；没有执行修复前后 Recall，也没有生成最终裁决。合成 fixture 的结果不得写入本文件作为真实剧情事实。

## 0. 证据来源与标注

- **用户提供的原始问题/故障**：仅来自本轮用户指令；仓库与历史对话检索均未找到独立 transcript，标注为 `USER-PROVIDED, UNVERIFIED BY TRANSCRIPT`。
- **真实存档事实**：来自 `backups/R1550/noa-library-backup.json`（revision 1550、storageVersion 1559、active `SAVE-481/wl-main`）与 R1365 较早快照。大体积 JSON 使用只读解析；没有修改任何备份。
- **派生恢复事实**：来自 `deploy/data/r1550-recovery/clean.sqlite` / SQL 分片；由 R1550 导入生成，不等同生产。
- **代码路径观察**：只读静态审计；不是执行证据。
- **历史故障观察**：仅来自用户本轮指令的 0 命中描述与历史 FAIL 结论，标注 `USER-PROVIDED, UNVERIFIED BY TRANSCRIPT`。
- **本轮实际 Recall 请求与响应**：第一批执行 **0 次**，未保存任何本轮响应。

原始历史 Transcript 与当年的请求/响应缺失，因此本文件**不声称已独立复现历史故障**。三层证据（用户历史观察 / R1550 当前快照静态证据 / 本轮实际请求响应）分别标注，不得互相替代。第二批只能在隔离副本上记录本轮实际修复前后响应，作为本轮工程证据，不得冒充历史原始证据。

---

## RPG-01 · 两次嘉豪经历历史召回

### 原始提问

「两次嘉豪经历是什么？」— 当前确认的用户业务问题（本轮用户提供）；仓库内无独立原始提问记录。「嘉豪清理」仅为待核对的历史检索词，不是已证实事件名称。

### 已知历史故障（用户提供，待独立复现）

- 搜索「嘉豪」：0 命中。
- 搜索「嘉豪清理」（待核对检索词，非事件名）：0 命中。
- 搜索「清理」：0 命中。
- 追加事件锚点「迦南学院群英战」「古族黑湮军」「黑湮军」「黑湮」仍未找到目标记录。
- 「迦南学院」命中两条无关萧玄记录。
- 历史补丁标识 `ep-XIAOXUAN-REMOTE-CONTACT-HISTORY-PATCH-V1` 被提及；该标识本身不能证明包含嘉豪事件。

### 原始存档来源与证据

| 证据 | 位置 | 内容 |
| --- | --- | --- |
| 事件一 | `backups/R1550/noa-library-backup.json` → `document.campaigns.SAVE-481.lines.wl-main.episodes[27]` | `id=ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-1`；标题「嘉豪名场面001·选拔赛群英战（部分恢复）」；约 2026-11-24 21:46 与 22:19 UTC；含「我可是最强的」、选拔赛群英战、1v49、五条悟教学局、九轮战斗/49 名对手/技能经验按 49 名对手结算；`confidence=0.6`；明确“尚未取得完整原始对话或检定回执”“是否为玩家所指第一次嘉豪经历暂待确认”。 |
| 事件二 | 同文件 `episodes[28]` | `id=ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-2`；标题「嘉豪名场面002·黑湮军一对十二」；约 2026-11-25 14:01–14:16 UTC；SAVE-452 首轮古界黑湮军演武场，古青阳先手，萧炎未行动即败北、向死而生被误禁；旧摘要称后续修正触发，SAVE-459 击败 11 人、翎泉认输、十二人均败、嘉豪指数 100；`confidence=0.85`；仍缺原始完整日志与真实检定回执。 |
| Source event | `document.events[31]` | `HISTORY-JIAHAO-TWO-ENCOUNTERS-01`；`counts.episodes=2`；`appliedRevision=13`。两条 episode 共享此 source event，但各自是独立记录。 |
| Receipt | `document.receipts['SAVE-481:wl-main:SAVE-481-HISTORY-JIAHAO-TWO-ENCOUNTERS-01']` | `req-55c9cbccbf1b`。 |
| 萧玄补丁 | `episodes[498]` | `id=ep-XIAOXUAN-REMOTE-CONTACT-HISTORY-PATCH-V1`；内容为玩家追认的萧玄远程对话，明确“非原始档案恢复”“本次未能检索原始内容”；与两次嘉豪经历无证据关联。 |
| 锚点字面量 | 全仓/R1550 | `迦南学院群英战` = 0；`古族黑湮军` = 0；实际存在「选拔赛群英战」与「古界黑湮军」。待核对检索词 `嘉豪清理` = 0；`清理` 18 次均与该事件无关。 |

### 判定边界

- 可确认：两条独立历史检索摘要存在、共享 source event、可追溯到 receipt，但细节不完整。
- 不可确认：完整原始聊天、原始检定回执、具体地点/存档号/逐轮结果/最终胜负/嘉豪评分；事件一是否为“第一次”仍待确认。
- 不得把萧玄补丁、无关「清理」记录或摘要推断写成两次嘉豪经历的原始事实。

### 修复前 / 修复后 Recall 结果

| 阶段 | 状态 |
| --- | --- |
| 修复前 | 用户历史观察如上（未经 transcript 核对）；本批实际 Recall 请求/响应 **0 次**，未保存本轮响应，不能声称独立复现历史故障。 |
| 修复后 | **NOT RUN** — 等待 Ground Truth 审阅与第二批隔离执行。 |
| 图谱查询 | **NOT RUN**；静态审计显示两条 episode 在 `noa_v3_doc`，但 `memory.alias` / `memory.event` 索引为 0。 |
| 独立断言 | 已在 `docs/noa-adapt-002-golden-ground-truth.md` RPG-01 定义；执行阶段保存断言代码与原始响应。 |

---

## RPG-02 · VITA 中文名称召回

### 原始提问

用户本轮提供必测查询：`VITA`、`生之律者`、`生命律者`、`第五律者`。仓库内无独立原始提问 transcript。

### 已知历史故障（用户提供，待独立复现）

| 查询词 | 历史表现 |
| --- | --- |
| VITA | 能召回约 10 条有效记录 |
| 生之律者 | 0 命中 |
| 生命律者 | 0 命中 |
| 第五律者 | 存在间接命中 |

### 原始存档来源与证据

| 证据 | 位置 | 内容 |
| --- | --- | --- |
| 身份字段（working-state） | R1550 `document.campaigns.SAVE-481.lines.wl-main.working.pendingEvents[238]` / `[239]` → `plan.body` | `HERRSCHER-VITA`：working-state record ID；`生之律者`：working-state 中文名称；`VITA`：working-state alias；`HERRSCHER-VITA-V1`：稳定引用；一等权威 Entity ID：**MISSING / UNVERIFIED**。working-state record ID 不得标为已确认权威 Entity ID。`mark='生·生命本源'`；`[238]` status `completed`，sourceEvent `HERRSCHER-VITA-P3-SETTLE-V1`；`[239]` status `deployed-xiao-realm-expansion`，sourceEvent `NOA-BATCH015-EIGHT-STAR-SETTLE-V1`。 |
| 稳定引用 | `state.actors.xiao_yan.skills[24].current_parameters` | `fifthConstructRef='HERRSCHER-VITA-V1'`；`realmSync.id='HERRSCHER-REALM-SYNC-PATCH-V1'`，`appliedThroughStars=4`。 |
| 结算 episode | `episodes` 中 `ep-HERRSCHER-VITA-P0..P3-SETTLE-V1` | P0 生命核心定型；P1 十六炎构装制造；P2 万物归生·治疗验收；P3 五象编队接口验收；各自有 sourceEventId 与 receipt。 |
| `第五律者` | `pendingEvents[238].action` 与若干 episode scope | `action='第五律者完成，本地待命；五象联合EX另行授权。'`；其他命中多为“另行研发/不授第五律者”的范围文本，不是规范 alias。 |
| 缺失 | R1550 `entity:SAVE-481:wl-main` / `noa_v3_entity` | 无 `HERRSCHER-VITA` / `VITA` / `LIFE-CORONA` 一等 entity；`生命律者` 全仓 0 次。 |
| 索引计数 | `deploy/data/r1550-recovery/sql/data-*.sql` | `memory.known` 2194、`memory.tier` 686、`memory.edge` 17、`memory.edge.reverse` 31、`memory.alias` 0、`memory.event` 0。 |

### 判定边界

- 真实历史存在 `生之律者` / `VITA` 名称关联与四条结算 episode，但该关联位于 working-state 派生记录，不是一等 entity alias index；一等权威 Entity ID 为 MISSING / UNVERIFIED。
- `生命律者` 不得被写成规范别名；`第五律者` 只能按现有 action/scope 文本消歧。
- 新建 VITA fixture、手工添加别名、查询后返回刚写入记录，只能证明合成别名功能，不能证明真实历史召回修复。

### 修复前 / 修复后 Recall 结果

| 阶段 | 状态 |
| --- | --- |
| 修复前 | 用户历史观察如上（未经 transcript 核对）；本批实际 Recall 请求/响应 **0 次**，未保存本轮响应，不能声称独立复现历史故障。 |
| 修复后 | **NOT RUN** — 等待 Ground Truth 审阅与第二批隔离执行。 |
| 索引/图谱查询 | 静态证据：alias/event 索引 0；一等权威 Entity ID 为 MISSING / UNVERIFIED，无 VITA entity 文档。执行阶段需保存精确 ID、tier/LIKE、alias/event 四条路径的原始响应。 |
| 独立断言 | 见 Ground Truth RPG-02；真实数据与合成别名功能分开统计。 |

---

## RPG-03 · 真实跑团事实保持与历史一致性

### 原始提问

用户本轮要求从可访问真实历史中选择可追溯的角色、事件和状态变化，优先覆盖身份、关系、事件顺序、状态变化、历史/当前区分、补丁与原始记录关系、不同 Worldline 隔离。具体原始问题清单 `MISSING`。

### 可用真实样本

| 样本 | 证据 |
| --- | --- |
| 人物身份 / 关系 | `campaignPersonas.SAVE-481.parts.importedProfile.group_role='诸天万界聊天群管理员'`；`rel-GROUP-RESEARCH-SHARE-01-0` subject `xiao_yan` → object `诸天万界聊天群`。 |
| 事件顺序 | `HISTORY-JIAHAO-TWO-ENCOUNTERS-01` 的 `appliedRevision=13`；`XIAOXUAN-REMOTE-CONTACT-HISTORY-PATCH-V1` 的 `appliedRevision=1386`；最终 R1550 revision 1550。 |
| 状态变化 | `HERRSCHER-REALM-SYNC-PATCH-V1` `appliedThroughStars=4`；蓝莓蜜丸 10 → 消耗 2 → 当前 8。 |
| 历史/当前区分 | 嘉豪 episode 明确“不重放、发奖或修改状态”；VITA realmSync 明确限制“不发历史额外收益”。 |
| 补丁关系 | 萧玄补丁明确“非原始档案恢复”；群成员 identity correction 明确撤销错误称呼且待原始记录核实。 |
| Worldline 隔离 | R1550 含 `SAVE-481/wl-main` 与其他 worldline；本批未执行跨线查询。 |

### 判定边界

样本足以形成 REAL-DATA DRAFT，但缺少用户原始问题清单与独立 QA Ground Truth；不得因样本数量不足自行创造历史事件。最终执行时需逐样本冻结权威 ID 与预期来源。

### 修复前 / 修复后结果

均为 **NOT RUN**。本批未执行真实事实一致性 Recall 或跨 Worldline 查询。

---

## RPG-03B · Chat Group Inventory & Membership Recall

用户补充案例同样标为 RPG-03；本文件记为 RPG-03B。

### 原始提问与必测问题

原始提问：「有几个群聊？群聊有几个人？」

必测问题：
1. 有几个群聊？
2. 诸天万界聊天群有几个人？
3. 诸天万界聊天群有哪些成员？
4. 诺娅在群里是什么身份？
5. 萧炎和五条悟是否属于同一个群聊？

### 已知历史故障（用户提供，待独立复现）

- 聊天群、群聊、群成员、诸天万界、群员均 0 命中。
- 关系图谱存在相关节点，但 `memory_recall` 未能返回对应信息。
- 用户给出的历史验收结论：FAIL。
- 用户明确说明目前只能确认群名、萧炎/诺娅/五条悟关联与管理员身份；这三人不是完整成员名单。

### 原始存档来源与证据

| 证据 | 位置 | 内容 |
| --- | --- | --- |
| 当前业务状态 | R1550 `state.extension.business.chat_group` | `name='诸天万界聊天群'`；`restored_members=['韩立','方源','叶凡','五条悟','两面宿傩','澪','灶门炭治郎']`；`member_list_complete=false`；`group_alias='一群'`；capabilities 信息交流/理论研讨；prohibited 跨位面传物/传功/召唤助战。 |
| 源状态投影 | `state.extension.sourceState.chat_group` | 同名，restored_members 6 人：韩立、方源、叶凡、五条悟、两面宿傩、澪；同样 `member_list_complete=false`。 |
| 管理员身份 | `campaignPersonas.SAVE-481.parts.importedProfile.group_role` | `诸天万界聊天群管理员`；source 声明来自玩家提供的原始 NOA 身份记录及 SAVE-464～467。 |
| 关系边 | `relations[30]` `rel-GROUP-RESEARCH-SHARE-01-0` | `xiao_yan` —`shared_nonconfidential_summary_with`→ `诸天万界聊天群`；visibility `群成员`；confidence 1；source event `GROUP-RESEARCH-SHARE-01`。 |
| 邻接表 | `deploy/data/r1550-recovery/clean.sqlite` `noa_v3_adjacency` | 仅上述关系的一对 forward/reverse 行；五条悟没有直接群成员边。 |
| Episode 锚点 | `episodes[21] ep-GROUP-RESEARCH-SHARE-01` | 萧炎在群分享理论，五条悟提出选择性必中，诺娅提醒群规；source event `GROUP-RESEARCH-SHARE-01`。 |
| 另一群（派生报告） | `reports/final-acceptance.json` | `DOUPO-ACADEMY-GROUP` 与 admin 诺娅属于另一个群；`二群` 是分类标签，不是 R1550 权威群总数。 |

### 完整成员名单

**MISSING**。当前只有 `restored_members` 列表，且明确 `member_list_complete=false`；源状态 6 人、业务状态 7 人，不能据此认定完整名单或群成员总数。

### 修复前 / 修复后结果

| 阶段 | 状态 |
| --- | --- |
| 修复前 | 用户历史观察与 FAIL 结论如上（未经 transcript 核对）；本批实际 Recall 请求/响应 **0 次**，未保存本轮响应，不能声称独立复现历史故障。 |
| 修复后 | **NOT RUN** — 等待 Ground Truth 审阅与第二批隔离执行。 |
| 图谱查询 | 静态证据：只有一条群关系边；执行阶段需保存 `memory_traverse` 原始结果。 |
| 独立断言 | 见 Ground Truth RPG-03B；不得写入预期名单到 fixture 后自证。 |

---

## 执行记录占位（第二批填写）

| 字段 | 要求 |
| --- | --- |
| Fixture ID | 每个案例唯一，使用 `QA-*` 前缀 |
| 数据来源 | R1550/R1552/Qa fixture 路径与版本 |
| 初始状态 | 原始快照 hash / revision / 行数 |
| 原始请求 | 完整 JSON 或 HTTP 请求文本 |
| 原始响应 | 完整响应文本，不裁剪关键证据 |
| 前后快照 | 状态、Persona、Memory、Index、Archive 对比 |
| 数据库查询证据 | SQL 与 EXPLAIN（如适用） |
| 实际读写 | 工具、表、行数、owner/campaign/worldline |
| 断言代码 | 与 Ground Truth 的逐项映射 |
| 执行命令 | 可重复命令 |
| Commit SHA | 执行证据所在提交 |
| 裁决 | 六类之一，不混合统计 |
