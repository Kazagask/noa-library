# NOA-ADAPT-002 · Phase D · RPG-03B Root Cause Analysis

状态：**ROOT CAUSE ANALYSIS COMPLETE — AWAITING INDEPENDENT REVIEW**

本轮仅做只读调查。没有修改业务实现、Ground Truth、RPG-03B 裁决、原始 15 份 Batch 2 证据或任何正式环境；没有执行修复、迁移、写入、合并、部署、切流或 Phase E。

## 0. 基线与证据边界

- 基线提交：`437a4d3fc14994e477643485eeaf9fec6f9f7351`
- 原始证据基线：`673c107be4191b737c3c71d60847b1858b7e36d6`
- 原始 Batch 2 证据：15 份，`git diff --exit-code 673c107 -- reports/phase-d-evidence` 退出码 0
- 原始 15 份整体摘要：`aa01b89fdca7788340533f61ca23a1d436ee9ef5dfdc333959899d7dc8bbc543`
- 外部 R1550 备份 SHA-256：`80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3`
- 最新加固 QA 运行：`reports/phase-d-evidence-runs/run-20261130T025547880Z-7AtoQL`
- 只读复现脚本：`scripts/phase-d-rpg-03b-rca.mjs`
- 机器可读证据：`reports/phase-d-rpg-03b-rca/rca-iwEP1u/`

原始 RPG-03B 证据与最新加固运行的可观察事实一致：5/5 必测自然语言问题零命中，`memory_traverse` 返回 0 条边，而邻接探测有 9 行，其中含 `xiao_yan → 诸天万界聊天群`。

## 1. 结论摘要

RPG-03B 不是单一“数据丢失”故障，而是四类问题叠加：

| 编号 | 类别 | 结论 | 在调用链中的位置 |
|---|---|---|---|
| RC-1 | 认知 / 权限过滤语义不匹配 | R1550 的 `knownBy` 使用剧情角色 ID；适配器要求平台 viewer（`person.player`）精确匹配或 `*`。默认 player 因此看不到 40/41 条关系和 614/614 条 episode。 | Recall 的 `cognitionVisible`；Traverse 的关系 doc 预过滤 |
| RC-2 | 一等 Entity / 规范化引用缺失 | 群只作为关系 object、episode 字符串和 state extension 存在，没有一等 entity 行；15/41 关系含非一等端点，86/614 episode 含非规范引用。 | Traverse 的端点可见性；Recall 的关系端点检查；alias 索引 |
| RC-3 | 查询 / 索引能力缺口 | 五个自然语言问题均不是任何文档中的精确子串；`memory.alias` 只索引 `name/aliases`，`memory.event` 只索引 `sourceEventId`；群角色在 persona binding、成员在 state extension，均未进入 memory 索引。 | Recall 的 exact-id / alias / event / bounded-LIKE 阶段 |
| RC-4 | 投影不一致 | business 7 人、sourceState 6 人；差异来自 pending event `MULTIVERSE-GROUP-1-TANJIRO-01`（`status=joined`），两者均标记 `member_list_complete=false`。 | state projection，不是 Recall/Traverse 直接原因 |

对“群关系存在但 Traverse 为 0”：**第一次丢失发生在关系级 `knownBy` 过滤**，不是邻接表缺失。即使修复 viewer 映射，群端点没有一等 Entity 仍会在第二次过滤中阻止该边。

对“群端点缺一等 Entity”：**是直接阻断条件之一，但不是唯一根因**。它是 RC-2 的表现；缺少 viewer 映射（RC-1）和自然语言检索能力缺口（RC-3）分别足以独立造成失败。

## 2. 调用链图

```mermaid
flowchart TD
  A["R1550 backup<br/>relation + episode + state"] --> B["QA fixture<br/>namespace remap only"]
  B --> C["promoteV3<br/>doc / tier / alias / event / adjacency"]
  C --> R["memory_recall"]
  C --> T["memory_traverse"]

  R --> R1["exact-id / alias / event"]
  R --> R2["bounded body LIKE"]
  R1 --> CG["cognition guard<br/>knownBy + validity"]
  R2 --> CG
  CG --> EP["relation endpoint visibility"]

  T --> T1["relation knownBy prefilter"]
  T1 --> T2["adjacency lookup"]
  T2 --> EP
  EP --> OUT["hits / edges"]

  CG -. "RC-1 blocks player" .-> X1["0 hits"]
  T1 -. "RC-1 blocks player" .-> X1
  EP -. "RC-2 group endpoint absent" .-> X2["0 edges"]
  R1 -. "RC-3 no NL index" .-> X1
```

## 3.  raw data → fixture → index 的逐段追踪

### 3.1 原始数据

R1550 `campaigns.SAVE-481.lines.wl-main` 包含：

- 12 个一等 entity：`xiao_yan`、`MEDUSA`、`NOA` 等；**没有** `诸天万界聊天群`。
- 41 条 relation；`rel-GROUP-RESEARCH-SHARE-01-0` 的 `object=诸天万界聊天群`，`knownBy=[xiao_yan, 五条悟, 两面宿傩, 韩立, 方源, 叶凡, 澪]`，`status=active`。
- 614 条 episode；`ep-GROUP-RESEARCH-SHARE-01` 的 `entities` 数组含群名字符串。
- `state.extension.business.chat_group` 与 `sourceState.chat_group` 均含群名、能力、禁止事项和不完整标记。

因此事实没有从原始备份中消失；丢失发生在投影/索引/可见性链路。

### 3.2 QA Fixture

`buildHistoricalQaDocument` 做的是命名空间重映射：`SAVE-481/wl-main → QA-R1550/wl-qa`，并添加来源元数据。映射证据记录 `transformedDocumentSha256=a0042d6f…`，没有给 entity/relation/episode 集合补入新群实体。

### 3.3 索引构建

`promoteV3` 对每个 entity/relation/episode 写入 doc、tier 索引，并按 `row.name/row.aliases` 写 `memory.alias`，按 `sourceEventId` 写 `memory.event`；对 relation 额外写 `memory.edge`、`memory.edge.reverse` 和 `noa_v3_adjacency`。

本案例：

- 群名的 `memory.alias` 行：**0**。
- 群相关的 `memory.event` 键只有 `GROUP-RESEARCH-SHARE-01:<memory-id>`，不是自然语言查询。
- 邻接表确实写入 `xiao_yan → 诸天万界聊天群`，因为邻接行直接使用 relation 的 `subject/object` 字符串，不校验 object 是否是一等 Entity。

这解释了“raw graph 有边，但可见子图无边”的不一致。

## 4. 必答问题

### 4.1 为什么原始关系存在，Traverse 却返回 0 条？

`memoryTraverseV3` 的顺序是：

1. 验证起点 `xiao_yan` 可见（通过）。
2. 读取有界 relation docs，构建 `visible` map。对 player 调用 `knownByAllows(rel.knownBy, 'person.player')`。
3. 只有进入 `visible` 的关系，邻接行才会被展开；展开时还要求目标 entity 可见。

9 条邻接关系全部因 `knownBy` 不含 `person.player` 且不含 `*` 而在步骤 2 被丢弃。群关系也在其中。其 `knownBy` 是剧情角色列表，不是平台 viewer 列表。

即便越过步骤 2，`addEdge('xiao_yan','诸天万界聊天群',…)` 仍会调用 `entityVisibleToViewer`；由于没有群 entity doc，返回 false。这是第二个独立阻断点。

所以：Traverse 的 0 条边不是 SQL 邻接缺失，也不是游标/预算截断，而是认知过滤 + 端点可见性共同作用。

### 4.2 为什么五个 Recall 问题全部零命中？

五个必测问题在 R1550 文档中都不是精确子串，且没有对应的 entity name/alias 或 `sourceEventId` 索引键。`memory_recall` 的确定性路径无法解析自然语言，只能进入 `bounded-LIKE`；该路径要求 `body LIKE '%完整查询字符串%'`，因此 5/5 为 0，`coverage.keywordMiss=true`。

补充探测词说明了第二层问题：

| 查询 | 原始文档精确子串匹配数 | player `knownBy` 可见数 | 结果 |
|---|---:|---:|---|
| 聊天群 | 5 | 0 | 0 hits，被 cognition guard 过滤 |
| 群成员 | 6 | 0 | 0 hits，被 cognition guard 过滤 |
| 诸天万界 | 4 | 0 | 0 hits，被 cognition guard 过滤 |
| 群聊 / 群员 | 0 | 0 | 0 hits，无文本或索引匹配 |

另外，“诺娅在群里是什么身份？”的答案存在于 `campaignPersonas.QA-R1550.parts.importedProfile.group_role`（`诸天万界聊天群管理员`），但该字段不在 memory doc/alias/event 索引中，Recall 无法召回。

### 4.3 群端点缺一等 Entity 是根因还是伴随现象？

两者兼有，但不能单独称为唯一根因：

- 对 Traverse 的边产出，它是**必要修复条件**：没有可见 entity doc，任何展开到该端点的边都会被拒绝。
- 对当前 player 调用，它不是**首次丢失点**：关系级 `knownBy` 更早拒绝。
- 对 Recall，它既影响关系端点检查，也导致没有 alias 索引；但自然语言查询即使有 group entity，仍需要 alias/attribute 或语义检索能力。
- 它是更广泛的“规范 ID / 显示名 / literal 引用未对齐”问题的实例，不是群独有数据缺失。

结论：**共同的直接阻断条件 + 建模层根因之一；不是唯一根因，也不是单纯伴随现象。**

### 4.4 7 人与 6 人的差异来自哪里？

差异项是 `灶门炭治郎`。

- business：`[韩立, 方源, 叶凡, 五条悟, 两面宿傩, 澪, 灶门炭治郎]`
- sourceState：`[韩立, 方源, 叶凡, 五条悟, 两面宿傩, 澪]`
- pending event 68：`MULTIVERSE-GROUP-1-TANJIRO-01`，`status=joined`，`sourceEventId=LI-FEIYU-TANJIRO-COUNCIL-01`，`plan.group.restored_members` 正好是 7 人列表。
- 两个投影均 `member_list_complete=false`；business 额外有 `group_alias=一群`。

因此 7 vs 6 是**源数据中的投影差异**：business 吸收了 joined 的 pending event，sourceState 保留 6 人基线。它不是 QA harness 生成，也不能被解读为完整成员名单。Ground Truth 要求的“群总数/完整成员名单 MISSING”保持不变。

### 4.5 修复后如何保证不泄露认知范围之外的信息？

必须保留并强化现有 fail-closed 语义：

1. 不得把 `knownBy` 批量改成 `*`；不能为了让查询通过而放宽 cognition guard。
2. 引入显式的 viewer → 剧情身份绑定解析器，只允许经过授权的身份映射；未绑定 viewer 继续看到 0 条。
3. 群实体若被引入，必须从现有 relation object / state extension 派生，带 `sourceRef` 和 `historicalSourceScope`，并显式标注为**派生引用节点**，不得写成历史权威 Entity ID；Ground Truth 的权威 ID `MISSING` 状态不因此改变。
4. 群 alias 只能使用有来源的字符串（如 `诸天万界聊天群`）；`群聊`、`群员` 等泛词不得提升为 canonical alias。
5. Recall 可增加有界 alias/attribute 检索，但每个候选仍必须经过 `knownBy`、时间窗口、状态、belief、关系两端可见性检查。
6. 成员查询只能返回 `restored_members` 与 `member_list_complete=false`，不得输出确定“群数”或完整成员数；不得把关系 `knownBy` 或剧情参与者自动提升为群成员。
7. Traverse 继续保留关系级和端点级双重检查；修复后仅允许已证明可见的单条边出现。

## 5. 影响范围

只读统计（R1550 QA 副本同一数据）：

- `knownBy` 允许默认 player 的 entity：11/12；relation：1/41；episode：0/614。
- 含非一等端点的 relation：15/41，包括群关系、五条悟、青鳞、`literal:` 伪节点等。
- 含非一等 entity 引用的 episode：86/614；高频为青鳞 53、药尘 30、美杜莎 24、雅妃 21、萧战 15。
- 群研究关系 `rel-GROUP-RESEARCH-SHARE-01-1…5` 同样含非一等端点。
- 群名只出现在 episode 的 `entities` 字符串数组中，未进入 `memory.alias`。

这些是**潜在同类影响**，但大部分同时被 `knownBy` 隐藏。若未来只修 viewer 映射而不做规范 ID 对齐，可能把隐藏关系变成可见边，造成认知越界。

## 6. 最小修复建议（仅设计，不实施）

按依赖顺序：

1. **Viewer 身份绑定**：在授权会话中建立 viewer 到剧情 `knownBy` 身份的显式映射；无映射保持 0 结果。
2. **派生群引用节点**：由 `rel-GROUP-RESEARCH-SHARE-01-0.object` 与 state extension 派生一个带来源的可见性节点；不新增成员、不新增关系、不填权威 ID。
3. **事实投影接入 Recall**：为 `chat_group` 和 `group_role` 建立有 provenance 的只读事实记录，继承原始 `knownBy`；保留不完整标记。
4. **精确检索增强**：把群名注册为 alias/attribute 索引；自然语言查询走有界解析，不改为无界语义检索。
5. **Traverse 双检保持**：viewer 映射和端点节点就绪后，仅放行经过双重检查的边。
6. **投影一致性可视化**：回答中同时展示 business 7/source 6 和 `member_list_complete=false`，不做合并或补全。

## 7. 回归测试矩阵

| ID | 场景 | 预期 | 不得发生 |
|---|---|---|---|
| RT-01 | 已绑定且被群关系 `knownBy` 授权的 viewer 查询 `memory_traverse(start=xiao_yan,hops=2)` | 出现 `xiao_yan → 群` 一条边，含 sourceRef | 不出现额外成员边或群计数 |
| RT-02 | 未绑定 `person.player` 查询同一 Traverse / Recall | 0 边 / 0 hits | 不因修复而默认放行 |
| RT-03 | GM 授权 exact-ID 查询 `rel-GROUP-RESEARCH-SHARE-01-0`、`ep-GROUP-RESEARCH-SHARE-01` | 可召回，来源完整 | 不输出完整成员名单 |
| RT-04 | 备选用世界线 `wl-qa-alt` 查询群名/边 | 0 结果 | 不串线 |
| RT-05 | 关系 `knownBy` 不含 viewer 但文本精确命中 | 0 hits | 不绕过 cognition guard |
| RT-06 | 端点 entity 被隐藏时查询关系 | 0 边 | 不通过文本反推隐藏实体 |
| RT-07 | expired / superseded / belief-only 关系 | 按现有语义隐藏或 GM-audit 限定 | 不变成默认 player 事实 |
| RT-08 | `诸天万界聊天群` alias 查询 | 解析到派生引用节点及来源 | `群聊`/`群员` 不成为 canonical alias |
| RT-09 | 群成员/群数量问题 | 返回已知恢复成员与 `member_list_complete=false`，数量 `MISSING` | 不填 1 个群、不填完整名单 |
| RT-10 | 诺娅身份问题 | 仅从 persona binding 返回 `诸天万界聊天群管理员` | 不推断其他群内角色 |
| RT-11 | 索引重建重复执行 | 无重复边、无重复 alias、sourceRef 稳定 | 不写正式环境 |
| RT-12 | 原始 15 份证据与 Ground Truth 回归 | SHA-256 不变、RPG-03B FAIL 不变 | 不改写历史证据或裁决 |

所有新增测试必须使用 QA/synthetic fixture；不得把测试预期写回 Ground Truth 或正式存档。

## 8. 是否需要修订架构设计

**需要小范围架构设计修订**，但不是全面重构，也不授权进入 Phase E：

1. 明确定义“一等权威 Entity”“派生可见性节点”“显示名/literal 引用”三者的合同与生命周期。
2. 明确 `knownBy` 是剧情内知识标签还是平台 ACL；若是前者，必须增加经过授权的 viewer 映射层，不能继续让两者直接比较。
3. 为 state extension / persona binding 中有业务价值的事实建立可 Recall 的只读投影合同，且继承原始认知范围。
4. 保留现有 cognition guard、fail-closed、scope 隔离和不可覆盖证据原则。

## 9. 证据索引

| 文件 | 用途 |
|---|---|
| `reports/phase-d-rpg-03b-rca/rca-iwEP1u/baseline.json` | HEAD、工作区、原始证据哈希、备份哈希、QA run |
| `reports/phase-d-rpg-03b-rca/rca-iwEP1u/call-chain.json` | 原始数据 → fixture → index → Recall/Traverse 分段结论 |
| `reports/phase-d-rpg-03b-rca/rca-iwEP1u/recall-traverse-replay.json` | 10 个查询的静态逐条 replay、9 条邻接关系阻断原因 |
| `reports/phase-d-rpg-03b-rca/rca-iwEP1u/scope-impact.json` | 同类影响统计与非一等端点样本 |
| `reports/phase-d-rpg-03b-rca/rca-iwEP1u/member-projection.json` | 7 vs 6 差异来源与 pending event 证据 |
| `reports/phase-d-rpg-03b-rca/rca-iwEP1u/evidence-index.json` | 上述文件 SHA-256 与脚本 SHA-256 |

复现命令：

```bash
cd /d/CODE/noa-library
node scripts/phase-d-rpg-03b-rca.mjs --backup=D:/CODE/noa-library/backups/R1550/noa-library-backup.json
```

该脚本只读 R1550 备份与既有证据，输出写入新的唯一 RCA 证据目录；不打开正式环境，不创建或修改 QA 数据库，不执行迁移或写入。
