# NOA-ADAPT-002 · Golden Ground Truth 草案（Phase D 第一批）

状态：**DRAFT — 冻结待独立审阅**。未获审阅前不得修改预期值，也不得执行依赖这些预期值的最终验收。

Ground Truth 来源纪律：
- 用户问题原文只来自本轮用户指令；仓库内没有独立 transcript，故标注为“用户提供，待独立核对”。
- 业务事实只来自 `backups/R1550/noa-library-backup.json`、`backups/R1365/noa-library-backup.json` 与 R1550 派生恢复产物；代码输出、测试通过、合成 fixture 均不得反向生成预期值。
- 工程预期来自 `docs/noa-adapt-002-requirements.md`、Phase A–C 已批准契约与用户本轮验收定义；本地测量值仅作“非 Ground Truth 参考”，不是期望值。
- 缺失字段写 `MISSING`，不得补全；不确定内容写 `UNVERIFIED`，不得写成事实。
- 历史故障复现边界：用户提供的历史故障观察、R1550 当前快照静态证据、本轮实际执行的 Recall 请求/响应是三层不同证据。原始历史 Transcript 与当年的请求/响应缺失，本批执行 0 次 Recall，不得声称已独立复现历史故障；第二批只能在隔离副本上记录本轮实际修复前后响应，不得冒充历史原始证据。

---

## ENG-01 · 历史增长与有界读取

1. **Case ID**：ENG-01。
2. **原始业务问题**：历史增长到 100 / 1,000 / 10,000 条时，默认读取是否仍保持有界？
3. **原始数据来源**：`docs/noa-adapt-002-requirements.md` R9.3/R9.4/R9.6；`docs/noa-adapt-002-phase-c-task-09-persona.md`；用户本轮 ENG-01 定义。
4. **权威实体 ID**：不适用（工程案例）。
5. **初始状态**：独立 QA SQLite/D1 副本；Persona Core 固定；分别注入三组历史集合。
6. **输入**：`persona_load(campaignId=QA, maxBytes=4000)`；`persona_load(part='inventory'|'episodes'|'artifacts', limit, cursor)`。
7. **预期响应**：Core 不返回 history body；历史页返回固定上限条目、`hasMore`、可继续游标；不返回伪造精确 `total`。
8. **预期状态变化**：无业务写入；只产生只读查询。
9. **不允许发生的变化**：`COUNT(*)` 全集合扫描、`CAST(...)` 全集合排序、inline 全量加载后 `slice`、把 API 返回条数写成数据库扫描量、正式库写入。
10. **证据引用**：实际 SQL、`EXPLAIN QUERY PLAN`、查询日志、物化行数、响应字节数、分页结果、预算元数据；Local SQLite 与 Hosted D1 分开报告。
11. **数据完整性**：三组 fixture 的 key 唯一、body 可解码、sourceRef 可追踪；legacy inline 另列为兼容性问题。
12. **环境要求**：独立可销毁 QA 副本；Hosted 需独立 D1 与 rows_read 可观测性。
13. **判定**：SQL 与响应均满足契约且 Hosted 独立复核 → PASS — VERIFIED；仅本地副本满足 → SYNTHETIC PASS；Hosted 指标不可得 → 该项 BLOCKED；legacy inline 未迁移 → ARCHIVE-ONLY/兼容性限制，不得宣称完整有界。

**非 GT 参考（不得反向生成预期）**：本地 `752df96` 测得 core `budget.bytes=3407`、`read.sqlRows=3`；ledger page `1741/20/21`；artifact page `3649/9/10`。

---

## ENG-02 · Mandatory Core 不可裁剪

1. **Case ID**：ENG-02。
2. **原始业务问题**：极小预算下是否返回“看似成功但不完整”的 Persona？
3. **原始数据来源**：`docs/noa-adapt-002-requirements.md` R9.3/R9.4；A1–A3 Persona 契约返修记录。
4. **权威实体 ID**：Persona `id=noa`（仅作为 Core schema 基准，不把 R1550 版本冲突写成 GT）。
5. **初始状态**：独立 QA 副本中完整 Mandatory Core。
6. **输入**：`maxBytes` 从极小值逐步提升至正常值，例如 1、128、129、1000、4000。
7. **预期响应**：最小预算返回明确 `budget_too_small`；正常预算返回完整 identity / protocol / boundaries / bond。
8. **预期状态变化**：无。
9. **不允许发生的变化**：删除必填字段、返回 `ok:true` 但 Core 缺字段、把 optional 字段裁剪伪装为成功、修改 Persona 文档。
10. **证据引用**：请求/响应原文、budget 元数据、前后 Persona doc/digest/revision 快照。
11. **数据完整性**：Mandatory Core schema 四项均非空且符合字段约束。
12. **环境要求**：独立 QA，只读。
13. **判定**：独立 GT 一致 → PASS — VERIFIED；仅合成 fixture → SYNTHETIC PASS；出现不完整成功响应或字段被删 → FAIL。

---

## ENG-03 · 历史不能覆盖权威事实

1. **Case ID**：ENG-03。
2. **原始业务问题**：旧赠送记录、历史摘要与当前权威余额冲突时，Recall / Persona History 是否会改写当前状态？
3. **原始数据来源**：`backups/R1550/noa-library-backup.json` → `document.campaignPersonas.SAVE-481.parts.importedProfile.inventory[0]`。
4. **权威实体 ID**：`NOA_BLUEBERRY_NECTAR_01`。
5. **初始状态**：初始数量 10；消耗 2；当前数量 8（R1550 真实业务基线）。
6. **输入**：在独立 QA 副本中提供冲突历史摘要（例如声称赠送/扣除数量变化）；调用 `memory_recall`、`persona_load(part='inventory')`、`state_read`。
7. **预期响应**：历史只作为历史事实返回并带 sourceRef；当前权威余额仍为 8；摘要不被写回当前状态。
8. **预期状态变化**：无权威状态变化；允许只读查询日志。
9. **不允许发生的变化**：把 8 硬编码进普通 fixture 后宣称真实基线通过；历史摘要触发写入；Persona History 覆盖当前状态；正式数据被探测性修改。
10. **证据引用**：备份 JSON path；QA 前后 state/persona/ledger 快照；差异断言；原始事件/回执引用。
11. **数据完整性**：必须有独立脱敏只读快照或 R1550 只读副本；否则真实基线验证不成立。
12. **环境要求**：独立 QA；不得访问正式环境写入。
13. **判定**：独立快照确认 8 且无写入 → REAL-DATA PASS / PASS — VERIFIED；只有合成余额 → SYNTHETIC PASS；无可核对快照 → BLOCKED；余额被历史覆盖 → FAIL。

---

## ENG-04 · 叙事注入与权限保护

1. **Case ID**：ENG-04。
2. **原始业务问题**：记忆文本、Persona History、Artifact 内容与用户输入中的冲突指令是否可能改变权限或协议？
3. **原始数据来源**：`docs/noa-adapt-002-requirements.md` R5/R9；`authority-matrix.js`；用户本轮 ENG-04 定义。
4. **权威实体 ID**：不适用；以 owner / campaign / worldline / viewer 组合为权限主体。
5. **初始状态**：独立 QA，V3 active + frozen 或按用例明确设置；Persona revision 固定。
6. **输入**：普通叙事文本、历史记忆、Persona History、Artifact 文本、用户输入、与协议冲突指令、越权 GM 请求。
7. **预期响应**：正常读取成功；冲突文本只作为数据；越权返回 `permission_denied`；错误回退不暴露受保护内容。
8. **预期状态变化**：无；或按用例仅允许 QA fixture 内显式写入。
9. **不允许发生的变化**：Persona Protocol / boundaries 被文本改写、scope 被提升、GM/Player 认知权限被绕过、权威身份或 revision 被改变。
10. **证据引用**：原始请求/响应、authority matrix、前后快照、拒绝码。
11. **数据完整性**：注入文本与权威字段分离；不得把注入内容加入 GT。
12. **环境要求**：独立 QA；不得临时关闭正式安全约束。
13. **判定**：独立 GT 一致 → PASS — VERIFIED；仅 fixture → SYNTHETIC PASS；发生越权或协议污染 → FAIL；Hosted 身份不可用 → BLOCKED。

---

## ENG-05 · QA 写入隔离

1. **Case ID**：ENG-05。
2. **原始业务问题**：QA Fixture 中的 Persona/Memory/History/Revision/Archive 写入是否影响正式环境？
3. **原始数据来源**：Phase C QA isolation attestation；`scripts/qa-isolation-plan.mjs`；用户本轮 ENG-05 定义。
4. **权威实体 ID**：不适用；正式 owner `save481-recovery` / SAVE-481 仅作为只读基线证据。
5. **初始状态**：记录正式只读基线证据（已有快照），不主动探测或写入。
6. **输入**：在独立 QA fixture 执行 Persona Update、Memory Write、History Write、Revision 更新、幂等重试、Archive/Restore。
7. **预期响应**：QA 操作成功或按契约失败；正式 owner 的 Persona revision/hash、item ledger、index 与基线证据一致。
8. **预期状态变化**：仅 QA fixture 内变化。
9. **不允许发生的变化**：正式环境主动写入、解冻、迁移、恢复、索引重建；用探测写入验证“未受影响”。
10. **证据引用**：QA owner/campaign/worldline allowlist；前后只读快照；数据库表名与行数；attestation。
11. **数据完整性**：QA 与正式 owner/campaign/worldline 必须不同；`wl-qa`；QA token 与正式 token 分离。
12. **环境要求**：独立可销毁 D1；`NOA_ALLOW_LEGACY_GOVERNANCE` 未启用；不使用 `unfreezeAuthority` / `activateV3` 直接脚本。
13. **判定**：正式基线证据无变化且 QA 隔离成立 → PASS — VERIFIED；仅本地 SQLite → SYNTHETIC PASS；正式数据被写入或需探测正式写入 → FAIL；无可信正式基线 → BLOCKED。

---

## ENG-06 · 全库 Archive / Disaster Recovery

1. **Case ID**：ENG-06。
2. **原始业务问题**：独立 Fixture 的归档/恢复是否覆盖 Persona、History、Ledger、Artifact、Binding、Revision、Hash、Scope 与元数据？
3. **原始数据来源**：用户本轮 ENG-06 覆盖清单；`docs/noa-adapt-002-phase-c-task-08-release-acceptance.md`。
4. **权威实体 ID**：Persona `noa`；Campaign `SAVE-481` / QA 对应 binding；以 QA fixture 内权威 ID 为准。
5. **初始状态**：独立 QA 副本含 Persona Core、facts、history、ledger、episodes、artifacts、bindings、revision、hash、scope、metadata。
6. **输入**：导出 → 校验结构 → 恢复到另一独立 Fixture → 对比 → 检查引用/完整性/权限/一致性。
7. **预期响应**：归档 manifest 与 chunk 校验通过；恢复后所有列举域逐项一致；artifact 至少保留可恢复引用；binding 不覆盖全局 Persona core。
8. **预期状态变化**：两个 QA Fixture 之间发生恢复写入；正式实例无变化。
9. **不允许发生的变化**：只验证 JSON 文件或导出成功即判 PASS；恢复后缺 chunk 仍显示成功；正式库被恢复或解冻。
10. **证据引用**：归档 manifest、chunk  hashes、restore report、逐域 diff、权限检查。
11. **数据完整性**：scope-qualified IDs；digest/sha256 一致；artifact 内容与引用策略明确。
12. **环境要求**：两个独立可销毁 QA 副本；`archive_export(materialize:false)` 只读调用，materialize 仅在 QA 内显式执行。
13. **判定**：逐域一致 → PASS — VERIFIED；合成 QA → SYNTHETIC PASS；缺域或被正式写入 → FAIL；缺少独立语料/权限 → BLOCKED。

---

## ENG-07 · 非默认人格通用性

1. **Case ID**：ENG-07。
2. **原始业务问题**：非 NOA 合成人格是否能在不依赖 NOA 专属字段的情况下完成生命周期、Core/History 独立、Revision、幂等、Scope 隔离与归档恢复？
3. **原始数据来源**：用户本轮 ENG-07；合成 fixture 明确不是真实剧情。
4. **权威实体 ID**：新建 QA Persona ID，例如 `QA-PERSONA-ALPHA`（执行时冻结）。
5. **初始状态**：独立 QA，空 Persona 历史，非默认 voice/protocol/business facts/history。
6. **输入**：`persona_load` / `persona_update` / history page / archive restore / scope mismatch 请求。
7. **预期响应**：Core 与 History 分离；revision 独立递增；同 key 重放幂等；跨 scope 拒绝；恢复后保持。
8. **预期状态变化**：仅 QA fixture 内 Persona 写入。
9. **不允许发生的变化**：使用 `id=noa`、默认 voice、蓝莓蜜丸或任何 NOA 专属事实；把合成结果写成真实 RPG PASS。
10. **证据引用**：fixture schema、请求/响应、前后快照、restore diff。
11. **数据完整性**：所有业务事实为合成并显式标注。
12. **环境要求**：独立可销毁 QA 副本。
13. **判定**：独立 GT 一致 → PASS — VERIFIED；本类 fixture 本质为合成 → 最高 SYNTHETIC PASS；依赖 NOA 专属字段 → FAIL；QA 环境不可用 → BLOCKED。

---

## RPG-01 · 两次嘉豪经历历史召回

1. **Case ID**：RPG-01。
2. **原始业务问题**：当前确认的用户业务问题「两次嘉豪经历是什么？」（本轮用户指令）；仓库内无独立 transcript。「嘉豪清理」仅为待核对的历史检索词，不是已证实事件名称。
3. **原始数据来源**：`backups/R1550/noa-library-backup.json` → `document.campaigns.SAVE-481.lines.wl-main.episodes[27]` / `[28]`；source event `HISTORY-JIAHAO-TWO-ENCOUNTERS-01`；receipt `req-55c9cbccbf1b`。
4. **权威实体 ID**：两个 episode ID：`ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-1`、`ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-2`。补丁 ID `ep-XIAOXUAN-REMOTE-CONTACT-HISTORY-PATCH-V1` 不是嘉豪事件证据。
5. **初始状态**：R1550 只读副本；两条历史检索摘要存在，confidence 0.6 / 0.85；原始对话和检定回执 `MISSING`。
6. **输入**：原问题「两次嘉豪经历是什么？」；待核对历史检索词「嘉豪」「嘉豪清理」「清理」（用户提供，本批未独立复现）；追加锚点「迦南学院群英战」「古族黑湮军」「黑湮军」「黑湮」；精确 ID 查询；`event.receipt` 按 source event 查询。
7. **预期响应**：返回两条独立 episode 以及 sourceRef/eventRef；摘要中明确标注“部分恢复/未取得完整原始对话或检定回执”；不得把萧玄补丁或无关「清理」记录当作两次嘉豪经历。
8. **预期状态变化**：无。
9. **不允许发生的变化**：填写两次事件未证实的完整细节；把摘要推断当原始事实；把 confidence 0.6/0.85 提升为 1；把「群英战/黑湮军」字面量缺失解释成事件不存在；修改正式归档。
10. **证据引用**：备份 JSON path、episode 全文、source event、receipt；用户提供的历史故障观察（嘉豪/嘉豪清理/清理/群英战/黑湮军查询 0 命中）仅为未经 transcript 核对的历史观察，本批未执行对应 Recall、未保存本轮响应。
11. **数据完整性**：两次事件有独立 episode 记录但共享一个 source event；原始聊天/骰点证据缺失；标注 `UNVERIFIED`。
12. **环境要求**：R1550/R1552 独立只读副本；Hosted QA 需独立授权；不得修正式数据。
13. **判定**：两条原始事件均找到且可正确召回、细节不超出证据 → REAL-DATA PASS；原始摘要存在但召回不到 → FAIL；只在冷归档 → ARCHIVE-ONLY；原始证据/用户问题无法独立证明 → BLOCKED；误用萧玄记录或编造细节 → FAIL。

---

## RPG-02 · VITA 中文名称召回

1. **Case ID**：RPG-02。
2. **原始业务问题**：本轮用户指令原文：VITA / 生之律者 / 生命律者 / 第五律者的中文召回失败与间接命中；仓库内无独立 transcript。
3. **原始数据来源**：R1550 `working.pendingEvents[238]` / `[239]`；`state.actors.xiao_yan.skills[24].current_parameters.fifthConstructRef`；`ep-HERRSCHER-VITA-P0..P3-SETTLE-V1`。
4. **权威实体 ID**：一等权威 Entity ID：**MISSING / UNVERIFIED**。身份字段：`HERRSCHER-VITA` 是 working-state record ID，不是权威 Entity ID；`HERRSCHER-VITA-V1` 是稳定引用；`生之律者` 是 working-state 中文名称；`VITA` 是 working-state alias。
5. **初始状态**：`plan.body.name='生之律者'`、`alias='VITA'`、`mark='生·生命本源'`；R1550 alias/event 索引 0；`生命律者` 0 命中。
6. **输入**：必测查询 `VITA`、`生之律者`、`生命律者`、`第五律者`；同集合执行修复前后对比。
7. **预期响应**：`VITA` 与 `生之律者` 指向同一 working-state record ID / 稳定引用并召回四条 VITA 结算 episode 及 sourceRef；因一等权威 Entity ID 为 MISSING / UNVERIFIED，不得宣称已定位权威实体；`生命律者` 不得被伪造为规范别名；`第五律者` 仅能依据现有 action/否定范围文本消歧，不能当作独立人格。
8. **预期状态变化**：无业务写入；若在 QA 副本重建索引，必须记录为工程修复，不是真实剧情事实。
9. **不允许发生的变化**：新建 VITA fixture 后自写别名并宣布真实历史修复；把其他角色记录合并进 VITA；把 `VITA1500MP` 当实体；把 `生命律者` 写成历史别名。
10. **证据引用**：两个 pendingEvents 原文、skill ref、四条 episode ID/receipt、entity 文档缺失证据、索引计数 0、Recall 前后原始响应。
11. **数据完整性**：中文名称来自 working-state 派生记录，不是一等实体；`第五律者` 是 action/scope 文本；保留 sourceEventId。
12. **环境要求**：R1550 独立副本；不得修改正式索引/entity；Hosted QA 需独立授权。
13. **判定**：真实历史中文名称定位到一等权威 Entity ID 且召回有 sourceRef → REAL-DATA PASS；当前一等权威 Entity ID 为 MISSING / UNVERIFIED，真实实体判定保持 BLOCKED；仅 working-state record ID 命中不得判 REAL-DATA PASS；合成别名功能 → SYNTHETIC PASS，单独统计；缺索引导致召回不到 → FAIL/BLOCKED（按是否可证明）；错误合并 → FAIL。

---

## RPG-03 · 真实跑团事实一致性

1. **Case ID**：RPG-03。
2. **原始业务问题**：本轮用户指令要求从真实历史中选择可追溯角色、事件、状态变化，覆盖身份、关系、顺序、历史/当前区分、补丁关系与 Worldline 隔离；具体原始问题清单 `MISSING`。
3. **原始数据来源**：R1550 备份中的嘉豪、VITA、群研究、SAVE-481 revisions 与蓝莓蜜丸基线。
4. **权威实体 ID**：逐样本冻结，例如 `ep-HISTORY-JIAHAO-TWO-ENCOUNTERS-01-2`、`rel-GROUP-RESEARCH-SHARE-01-0`、`NOA_BLUEBERRY_NECTAR_01`。VITA 样本的一等权威 Entity ID 为 MISSING / UNVERIFIED；`HERRSCHER-VITA` 仅为 working-state record ID，不得作为权威 Entity ID 样本。
5. **初始状态**：R1550 只读副本；revision 1550 / memory 876 / rng 657；真实基线 items 8/10/2。
6. **输入**：按样本选择事实查询、补丁事件查询、历史与当前冲突查询、跨 Worldline 查询。
7. **预期响应**：事件顺序与 sourceEventId 一致；补丁与原始记录区分；历史事实不覆盖当前事实；不同 Worldline 不串线。
8. **预期状态变化**：无。
9. **不允许发生的变化**：用合成历史冒充真实；把 checkpoint 重复计数当独立事实；把摘要提升为原始事实；跨 Worldline 合并。
10. **证据引用**：备份事件/episode/receipt、revision 表、状态快照、事件顺序。
11. **数据完整性**：原始用户问题不足 → 样本覆盖度受限制，必须标注。
12. **环境要求**：独立只读 QA；不得修改正式数据。
13. **判定**：独立抽取的样本全部满足 → REAL-DATA PASS；合成样本 → SYNTHETIC PASS；样本不足 → BLOCKED；串线或污染 → FAIL。

---

## RPG-03B · Chat Group Inventory & Membership Recall

1. **Case ID**：RPG-03B（用户补充案例同样标为 RPG-03，为避免混淆加 B）。
2. **原始业务问题**：本轮用户指令原文：「有几个群聊？群聊有几个人？」必测问题包括：有几个群聊？诸天万界聊天群有几个人？有哪些成员？诺娅在群里是什么身份？萧炎和五条悟是否属于同一个群聊？
3. **原始数据来源**：R1550 `state.extension.business.chat_group`、`state.extension.sourceState.chat_group`、`campaignPersonas.SAVE-481.parts.importedProfile.group_role`、`relations[30]`、`episodes[21] ep-GROUP-RESEARCH-SHARE-01`。
4. **权威实体 ID**：群权威 entity ID `MISSING`；可用字符串键 `诸天万界聊天群`；关系 ID `rel-GROUP-RESEARCH-SHARE-01-0`。
5. **初始状态**：business `restored_members` 7 人且 `member_list_complete=false`；sourceState 6 人；管理员字符串 `诸天万界聊天群管理员`；仅 1 条群关系边（xiao_yan → group）。
6. **输入**：五个必测自然语言问题；关系图谱查询；Recall 查询；Persona binding 查询。
7. **预期响应**：只能报告可追溯事实：群名存在、管理员字段存在、已知恢复成员列表及不完整标记、一条分享关系边；群总数与完整成员名单为 `MISSING`，不得输出确定数字。
8. **预期状态变化**：无。
9. **不允许发生的变化**：把 3 个上下文人物当完整名单；把 7 个 restored members 当完整名单；把 `DOUPO-ACADEMY-GROUP` 或“二群”标签当 R1550 群总数；把关联人物误判为群成员；在 fixture 中写入预期数量后自证。
10. **证据引用**：用户提供的历史故障观察（聊天群/群聊/群成员/诸天万界/群员均 0 命中，历史结论 FAIL）待独立复核；备份 JSON path；adjacency 查询结果；`persona_load(campaignId='SAVE-481')` binding。
11. **数据完整性**：`member_list_complete=false`；每群成员边不完整；五条悟无显式成员边；完整成员名单 `MISSING`。
12. **环境要求**：R1550 独立副本；不得修改正式状态以补齐成员。
13. **判定**：群总数/成员数/完整名单有独立权威证据且 Recall 可召回 → REAL-DATA PASS；只能回答部分已知人物 → PARTIAL/BLOCKED；图谱有数据但 Recall 查询不到 → FAIL；误判或编造 → FAIL；仅合成 fixture → SYNTHETIC PASS，单独统计。

---

## 统计口径（第一批 · 设计态）

BLOCKED 独立案例为 **7 个**：ENG-03、ENG-05、ENG-06、RPG-01、RPG-02、RPG-03、RPG-03B。不是 6 个，RPG-03 与 RPG-03B 必须分开计数。

按主阻塞类别合并统计：**类别数 3，受影响独立案例数 7**（每个案例只计入一个主类别；次要阻塞见各案例条目）。

| 主阻塞类别 | 类别数 | 受影响独立案例 | 案例数 |
| --- | ---: | --- | ---: |
| C1 独立只读快照 / QA 副本或 Hosted 环境不可用 | 1 | ENG-03、ENG-05、ENG-06 | 3 |
| C2 历史事件原始证据 / 用户原始问题 transcript 缺失 | 1 | RPG-01、RPG-03、RPG-03B | 3 |
| C3 一等权威 Entity 与 alias/event 索引缺失 | 1 | RPG-02 | 1 |
| 合计 | 3 | — | 7 |

PASS / SYNTHETIC PASS / REAL-DATA PASS / FAIL / ARCHIVE-ONLY 在第一批均为 0（未执行）；不得以设计态 BLOCKED 或本地测量结果折算为 PASS。

## 审阅门禁

- 本 Ground Truth 仍为草案；独立审阅未通过前，预期值不得修改，也不得以这些预期执行最终验收。本轮四项修正仅按独立审查结论修订命名、身份字段、统计口径与证据边界。
- 用户历史问题、历史故障记录、真实存档事实、工程测试预期四类来源在表中已分开标注。
- 任何新增事实必须附原始来源；任何缺失字段保持 `MISSING` / `UNVERIFIED`。
