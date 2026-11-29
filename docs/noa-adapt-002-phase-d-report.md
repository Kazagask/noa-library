# NOA-ADAPT-002 · Phase D 第一批报告（只读审计与 Ground Truth 草案）

状态：**FIRST BATCH DELIVERED — AWAITING INDEPENDENT REVIEW**。本轮不是 Phase D 完成报告，不包含最终 Golden QA 裁决。

基线：`feature/noa-infra-001` @ `752df96e6f824785d48a0ac20ab27e83aeadb34c`；PR #9 open，未 merge。

## 1. 本批完成内容

- 完成 PR #9、Phase A–C 文档、需求/ADR/任务拆分、GM 矩阵、Phase C acceptance 与本地报告的只读审计。
- 完成 R1365、R1550 备份与 R1550 恢复产物的历史证据盘点；对大 JSON 使用只读解析，对 SQLite/SQL 分片使用只读文本/查询检查。
- 对 `memory_recall`、`state_read`、`persona_load`、`memory_traverse`、archive/restore、authority 与 QA isolation 路径做静态代码审计。
- 形成 ENG-01–ENG-07、RPG-01、RPG-02、RPG-03、RPG-03B 的 Ground Truth 草案与测试矩阵。
- 设计独立 QA Fixture 隔离边界、修复前后对比方法与证据留存字段。

## 2. 明确未执行内容

- 未执行任何 ENG-01–ENG-07 最终测试。
- 未执行任何 RPG-01–RPG-03 / RPG-03B 修复前后 Recall 对比。
- 未修改业务实现、测试断言、正式数据、正式权限或冻结状态。
- 未 merge、deploy、迁移、恢复、解冻、重导入、切流或执行 Hosted QA 写入。
- 未用合成 fixture 替代真实 RPG 验收，也未把历史 0 命中解释为事实不存在。
- 本批实际执行的 Recall 请求与响应为 **0 次**，未保存任何本轮响应。历史故障观察（用户提供）、R1550 当前快照静态证据、本轮实际请求/响应三层严格分开；原始历史 Transcript 与当年请求/响应缺失，**不能声称已独立复现历史故障**。第二批只能在隔离副本上记录本轮实际修复前后响应，作为本轮工程证据，不得冒充历史原始证据。

## 3. 统计（第一批 · 设计态）

| 类别 | 数量 | 说明 |
| --- | ---: | --- |
| Engineering PASS — VERIFIED | 0 | 未执行 |
| Engineering SYNTHETIC PASS | 0 | 未执行 |
| RPG REAL-DATA PASS | 0 | 未执行 |
| RPG SYNTHETIC PASS | 0 | 未执行 |
| FAIL | 0 | 未执行，不预写 FAIL |
| BLOCKED（设计态） | 7 | ENG-03、ENG-05、ENG-06、RPG-01、RPG-02、RPG-03、RPG-03B 七个**独立案例**缺少独立快照、原始语料或 Hosted 环境；RPG-03 与 RPG-03B 分开计数，不是 6 个。按主阻塞类别合并为 **3 类、受影响案例 7 个**（C1：ENG-03/ENG-05/ENG-06 共 3；C2：RPG-01/RPG-03/RPG-03B 共 3；C3：RPG-02 共 1） |
| ARCHIVE-ONLY | 0 已确认 | 原始聊天/骰点/萧玄对话内容被记录为缺失或未检索到；是否属于冷归档可达范围待第二批确认 |

设计态共 11 个案例：7 个 Engineering、4 个 Real RPG（RPG-03B 为补充案例，与 RPG-03 分开编号）。以上计数不得被写成“11/11 Golden PASS”。

## 4. 关键证据结论

- **历史证据可用**：R1550 备份包含两次嘉豪经历对应的两条历史检索摘要、四条 VITA 结算 episode、群研究 episode/关系边、SAVE-481 revision 1550/876/657、蓝莓蜜丸 10/2/8 基线。
- **证据不完整**：嘉豪记录自身声明缺原始对话和检定回执；VITA 只有 working-state record ID / `name` / `alias` 与稳定引用，一等权威 Entity ID 为 MISSING / UNVERIFIED；群聊 `member_list_complete=false`，只有一条群关系边。
- **索引缺口**：R1550 恢复库 `memory.alias` 与 `memory.event` 索引行数均为 0；精确 ID 与 tier/LIKE 路径存在，但确定性别名/事件路径不可用。
- **默认 API 不指向历史数据**：默认本地库为空；R1550 数据需独立 owner / DB / GM 身份才能访问。
- **读路径风险**：`archive_export` 首次调用默认物化；`state_read` legacy section、`/api/diagnostics`、QA replay、`NOA_ALLOW_LEGACY_GOVERNANCE` 与 recovery env 配置均可能引入写入或阻断读取，第二批必须按隔离设计执行。

## 5. 阻塞清单

| ID | 阻塞项 | 影响 | 所需裁决/资源 |
| --- | --- | --- | --- |
| B01 | 用户原始问题与历史故障 transcript 未在仓库或历史对话检索中找到 | RPG 案例只能以本轮用户指令为来源，不能独立核对 | 提供原始聊天/工单只读导出 |
| B02 | `imports/persona/SAVE-481-persona.json` 与 3 个 doupo import blobs 缺失 | Persona/Binding/群聊原始导入无法核对 | 授权只读导入源 |
| B03 | R1552 备份未上传 | 无法做 R1550 之后的最新真实基线 | 授权 R1552 脱敏快照 |
| B04 | 嘉豪原始对话/检定回执缺失 | 两次事件细节不可确认 | 原始聊天或骰点日志 |
| B05 | VITA 一等 entity 与 alias/event 索引缺失 | 中文名称确定路径不可用 | 独立裁决是否允许在 QA 副本重建索引；不得改正式库 |
| B06 | 群聊完整成员名单/群总数缺失 | 必测问题无法给确定答案 | 原始群设定/成员关系存档 |
| B07 | Hosted D1、QA endpoint、token、`wl-qa`、`QA-ADAPT-002` 未提供 | HOSTED 类 PASS 与性能数据不可得 | 隔离 Hosted 环境与授权 |
| B08 | G01–G09 独立 Ground Truth 未提供 | Phase C 已 BLOCKED 的 Golden 项仍不可执行 | 独立 QA Ground Truth |
| B09 | Hosted rows_read / CPU / P50 / P95 不可观测 | 数据库扫描成本无法验证 | Hosted 可观测性授权 |

## 6. Fixture 隔离与停止条件

隔离要求见 `docs/noa-adapt-002-golden-test-matrix.md` §2：仅 `QA-*` 可销毁副本、`wl-qa`、不同 owner/campaign、正式 token 不复用、materialize 受控、禁止 legacy 写路径与直接 unfreeze。

停止条件见同文件 §5；任何需要正式写入、Ground Truth 无法证明、正式数据与证据冲突、可能污染正式存档或需要关闭安全机制的情况，立即停止并报告。

## 7. Ground Truth 审阅门禁

- `docs/noa-adapt-002-golden-ground-truth.md` 为草案，预期值冻结待审阅。本轮按独立审查结论完成四项文档修正：RPG-01 统一为「两次嘉豪经历历史召回」且「两次嘉豪经历是什么？」为当前确认业务问题、RPG-02 身份字段改为 working-state record ID / 稳定引用 / 中文名称 / alias 与一等权威 Entity ID MISSING / UNVERIFIED、BLOCKED 统一为 7 个独立案例（3 类 / 7 例）、增补历史故障复现三层证据边界。
- 审阅通过前不得修改预期值，不得执行依赖该预期的最终验收。
- 用户历史问题、历史故障记录、真实存档事实、工程测试预期已分开标注；缺失字段保持 `MISSING` / `UNVERIFIED`。

## 8. 未覆盖风险与 Phase E 前置条件

未覆盖风险：真实 ChatGPT GM 客户端 transcript、Hosted D1 查询计划与性能、正式 live authority 状态、R1552 数据、嘉豪原始日志、VITA entity/alias 权威来源、群聊完整成员来源。

进入 Phase E 前必须：
1. 独立审阅并通过本批 Ground Truth 与测试矩阵；
2. 完成第二批隔离执行并保存六类分开统计的原始证据；
3. 通过独立 Golden QA 审查；
4. 获得隔离 Hosted D1 + Real MCP QA 的明确授权；
5. 继续保持 PR #9 未合并、正式 INFRA-001 V3 冻结、旧 V2 / DEMO / SAVE-481 / 正式 D1 Binding 不变。

Phase D 完成不代表允许部署；Phase E 也只允许隔离环境，不代表允许接触正式 INFRA-001 V3。
