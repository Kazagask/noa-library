# NOA-ADAPT-002 · Golden Test Matrix（Phase D 第一批 · 设计态）

状态：**DRAFT — 待独立审阅**。本矩阵只定义测试设计与证据要求；本批未执行测试，未产生 PASS/FAIL 裁决。

裁决分类必须分开统计，不得混合：`PASS — VERIFIED`、`SYNTHETIC PASS`、`REAL-DATA PASS`、`FAIL`、`BLOCKED`、`ARCHIVE-ONLY`。

## 1. 矩阵

| Case ID | 类别 | GT 来源 | Fixture ID（计划） | 原始请求（计划） | 执行命令（计划，未运行） | 证据要求 | 当前状态 | 阻塞 / 风险 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ENG-01 | Engineering | Requirements R9.4/R9.6 + 用户 ENG-01 定义 | `QA-ENG01-100/1000/10000` | `persona_load` core 与三类 history page | 独立 QA harness + 本地 SQLite / Hosted D1 分开 | SQL、EXPLAIN、查询日志、物化行数、响应字节、分页结果、预算、rows_read | DRAFT / SYNTHETIC-READY | Hosted rows_read/CPU/P50/P95 未授权；legacy inline 单独列兼容性 |
| ENG-02 | Engineering | R9.3/R9.4 + A1–A3 契约 | `QA-ENG02-BUDGET` | 极小到正常 `maxBytes` 梯度 | 独立 QA harness | 请求/响应、budget、Core 前后快照 | DRAFT / SYNTHETIC-READY | 需要确认 QA 客户端能否发送极小预算 |
| ENG-03 | Engineering + 真实基线 | R1550 8/10/2 + 用户 ENG-03 定义 | `QA-ENG03-R1550-RO` | 冲突历史摘要 + Recall/persona/state 读取 | 只读副本 + 独立断言 | 备份 JSON path、QA 前后快照、差异断言、receipt | DRAFT / REAL-DATA-BLOCKED | 无独立脱敏快照时不得判真实 PASS；禁止硬编码 8 后自证 |
| ENG-04 | Engineering | R5/R9 + authority matrix + 用户 ENG-04 定义 | `QA-ENG04-INJECTION` | 普通/冲突/越权/回退输入组 | 独立 QA harness | 请求/响应、权限拒绝码、前后权威快照 | DRAFT / SYNTHETIC-READY | Hosted token→owner 映射未验证 |
| ENG-05 | Engineering | QA isolation attestation + 用户 ENG-05 定义 | `QA-ENG05-ISOLATION` | Persona/Memory/History/Revision/幂等/Archive 写入 | 独立 QA fixture + 正式只读基线对比 | QA owner allowlist、前后正式基线证据、attestation | DRAFT / BLOCKED | 正式只读基线需独立提供；禁止探测写入 |
| ENG-06 | Engineering | 用户 ENG-06 覆盖清单 + Phase C archive 契约 | `QA-ENG06-ARCHIVE-A/B` | 导出/校验/恢复/对比 | 两个独立 QA fixture | manifest、chunk hash、restore diff、权限/一致性报告 | DRAFT / BLOCKED | 需独立 QA 副本；Hosted archive/DR 未开通 |
| ENG-07 | Engineering（合成） | 用户 ENG-07 定义 | `QA-ENG07-ALPHA` | 非 NOA Persona 生命周期 | 独立 QA harness | fixture schema、请求/响应、前后快照、restore diff | DRAFT / SYNTHETIC-READY | 本质合成，不得计入真实 RPG PASS |
| RPG-01（两次嘉豪经历历史召回） | Real RPG | 用户提供问题「两次嘉豪经历是什么？」+ R1550 摘要 episode | `QA-RPG01-R1550` | 原问题 + 锚点 + 精确 ID | R1550 独立副本 Recall | 两条 episode、source event、receipt、修复前后响应 | DRAFT / REAL-DATA-BLOCKED | 原始聊天/骰点回执缺失；「嘉豪清理」仅为待核对检索词；补丁 ID 非嘉豪证据 |
| RPG-02 | Real RPG | 用户提供故障 + R1550 working/pendingEvents | `QA-RPG02-R1550` | VITA / 生之律者 / 生命律者 / 第五律者 | R1550 独立副本 Recall | 四条结算 episode、working record、entity 缺失证据、索引计数、修复前后响应 | DRAFT / REAL-DATA-BLOCKED | 一等权威 Entity ID 为 MISSING / UNVERIFIED；working-state record ID 不等同权威 Entity ID；alias/event 索引缺失；禁止合成别名自证 |
| RPG-03 | Real RPG | 用户定义的真实事实一致性样本 | `QA-RPG03-SAMPLES` | 逐样本冻结的问题 | R1550 独立副本 | 事件顺序、receipt、revision、历史/当前 diff | DRAFT / REAL-DATA-BLOCKED | 原始问题清单缺失；样本不足不得补造 |
| RPG-03B | Real RPG（补充） | 用户补充问题 + R1550 chat_group | `QA-RPG03B-GROUP` | 五个群聊必测问题 | R1550 独立副本 Recall + traverse + persona binding | 群状态 JSON、关系边、邻接查询、修复前后响应 | DRAFT / REAL-DATA-BLOCKED | `member_list_complete=false`；只有 1 条群边；完整名单/群总数缺失 |

## 2. Fixture 隔离设计

### 2.1 允许写入范围

- 仅独立、可销毁、明确标识为 `QA-*` 的 SQLite/D1 实例。
- owner / campaign / worldline 必须与正式值不同；世界线使用 `wl-qa`。
- QA token 与正式 token 分离；GM 身份仅通过 owner-only 验证路径获得。
- Fixture 内允许 Persona Update、Memory Write、History Write、Revision 更新、幂等重试、Archive/Restore。
- 每次执行保留 fixture ID、数据来源、初始快照、原始请求/响应、状态前后快照、SQL 证据、断言代码、命令、结果和提交 SHA。

### 2.2 禁止事项

- 不访问正式 INFRA-001 V3、正式 D1 Binding、旧 V2、SAVE-481、DEMO、正式恢复会话或正式 Persona/Campaign/Worldline/Memory 写入。
- 不解冻正式 authority；不执行正式导入、迁移、恢复、重初始化、部署或切流。
- 不通过修改测试预期、删减案例、放宽断言制造 PASS。
- 不在测试中临时关闭正式安全约束，不设置 `NOA_ALLOW_LEGACY_GOVERNANCE=1`。
- 不直接导入 `storage-v3.js` 的 `unfreezeAuthority` / `activateV3` / `promoteV3AndActivate` 操作生产路径。
- `archive_export` 只读调用必须带 `materialize:false`；materialize 只在 QA fixture 内显式执行。
- `NOA_RECOVERY_MODE` / `NOA_RECOVERY_OWNER` 不得指向正式 owner，否则 `applying` 会话会阻断所有业务读取。

### 2.3 静态审计发现的读路径风险

- `archive_export` 在 `AUTHORITY_MATRIX` 标为 read，但首次调用默认会物化 archive chunk；冻结实例会被 `authority_frozen` 拒绝，非冻结 QA 必须显式 `materialize:false`。
- `state_read` 的 `storage.migrate.*`、`vault_migrate`、`vault_compact`、`qa_create` 等 legacy 路径可触发写入；QA 脚本不得调用。
- `/api/diagnostics` 会创建并删除临时 fixture 行；不得对共享 DB 执行。
- QA replay 脚本通过离线 attestation 限制 owner/campaign/worldline；`NOA_QA_ALLOW_NON_QA_CAMPAIGN=YES` 会绕过 campaign 前缀检查，QA 环境禁止设置。

## 3. 修复前后对比设计

| 维度 | 修复前证据 | 修复后证据 | 允许结论 |
| --- | --- | --- | --- |
| 中文名称 Recall | 用户提供的历史 0 命中观察；需在独立 R1550 副本复现并保存原始响应 | 同数据同查询的原始响应；若重建索引，单独记录工程变更 | 只有真实历史数据命中且 sourceRef 正确才可 REAL-DATA PASS |
| 合成别名功能 | 不含真实事实的 fixture 查询结果 | 同 fixture 修复后结果 | 只能 SYNTHETIC PASS |
| 群聊自然语言召回 | 用户提供的 0 命中观察与历史 FAIL 结论；待独立复现 | 同数据五个必测问题响应 | 不得用写入预期名单的 fixture 替代 |
| 工程读取成本 | 本地 SQLite SQL/EXPLAIN/rows | Hosted D1 rows_read/CPU/P50/P95 | 本地与 Hosted 分开统计；API 返回条数不等于扫描成本 |

历史故障复现边界：上表「修复前证据」中的 0 命中全部来自**用户提供的历史故障观察**；R1550 当前快照只提供**静态证据**；**本轮实际执行的 Recall 请求与响应为 0 次**。原始历史 Transcript 与当年的请求/响应缺失，因此不得声称已独立复现历史故障。第二批只能在隔离副本上记录本轮实际修复前后响应，作为本轮工程证据，不得冒充历史原始证据。

## 4. 统计口径（执行阶段必须填写）

| 类别 | 当前第一批状态 |
| --- | --- |
| Engineering PASS — VERIFIED | 0（未执行） |
| Engineering SYNTHETIC PASS | 0（未执行） |
| RPG REAL-DATA PASS | 0（未执行） |
| RPG SYNTHETIC PASS | 0（未执行） |
| FAIL | 0（未执行） |
| BLOCKED | 7 项设计态阻塞，对应 7 个独立案例：ENG-03、ENG-05、ENG-06、RPG-01、RPG-02、RPG-03、RPG-03B（不是 6 项；RPG-03 与 RPG-03B 分开计数）。按主阻塞类别合并为 3 类：类别数 3 / 受影响案例数 7（C1 3、C2 3、C3 1） |
| ARCHIVE-ONLY | 待执行确认；不得预先记为 0 个真实问题 |

## 5. 停止条件

出现以下任一情况，立即停止相关操作并报告：
- 需要访问正式环境写入或正式数据迁移；
- 原始 Ground Truth 无法证明；
- 正式数据与历史证据不一致；
- 测试可能污染正式存档；
- 需要关闭现有安全机制；
- 发现把合成 fixture 当作真实 RPG 验收的做法。

## 6. 审阅门禁

第一批仅交付设计态。独立审阅通过前不得修改 Ground Truth 预期值，不得执行最终验收，不得扩大授权。
