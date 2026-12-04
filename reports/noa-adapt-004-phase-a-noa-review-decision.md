# NOA-ADAPT-004 Phase A — 独立审查裁决记录

状态：**PASS WITH AMENDMENTS**。本文件为独立审查记录，不覆盖、不改写 `reports/noa-adapt-004-phase-a-persona-authority-audit.md`。裁决依据为交付摘要、此前真实 MCP 验收与 GitHub 基线比较；Phase A 完整报告在本记录提交时一并入库。摘要未展示的冲突项不因本裁决自动批准。

基线：`feature/noa-infra-001` @ `c0f6be6503fce1b72a248d78b72e3fb354e56cd8`；部署源码基线 `47320c73aa07edb6712de3dbefdfd1e5c61a495c`。

## 1. 裁决条款与 Phase A 映射

| NOA 条款 | 裁决要求 | Phase A 报告对应 | Phase B 执行口径 |
| --- | --- | --- | --- |
| 1 迁移来源 | 允许私有原始证据与 R1550/R1365 备份交叉验证；实际迁移源以目标环境当前权威记录为准；冲突不得静默覆盖；保留原始 Binding V2 哈希与来源引用 | 冲突 1、§1、§3 | 每次 apply 读取当前 `persona:SAVE-481` 并重算内容指纹；备份仅验证；当前记录与备份业务字段冲突时失败关闭 |
| 2 全局人格状态 | 迁移完成后状态为「正式人格；独立于 Campaign 与 Worldline 持久化」；稳定 ID `noa` | 冲突 2、§3、§4 | 全局文档唯一 `personaId='noa'`；不得生成第二个 NOA；状态文本精确采用裁决值 |
| 3 Schema / Revision | 区分 `schemaVersion`、`revision`、`version`；不得复制 Binding revision；按全局权威记录规则推进 | 冲突 3、§4.4、§5 | `schemaVersion` 表结构版本；`revision` 全局 CAS 版本；`version` 兼容业务版本，映射在回执声明；Binding revision 仅写入 `campaignBinding.revision` |
| 4 Bonds Collection | 批准现有 `noa_v3_collection_item` 新增 `collection_id='bonds'`；稳定业务 ID；禁止数组位置/可变名称/显示文本作唯一身份 | 冲突 4、§3、§6 | **修订 Phase A 报告中的源顺序 16 位键方案**：羁绊使用迁移时生成并持久化的稳定 `bondId`（由完整规范化源记录指纹派生，写入 body/refs，后续只按该 ID 定位）；物品使用现有 `NOA_BLUEBERRY_NECTAR_01`；画像使用现有 SHA-256 作 artifactId |
| 5 特殊字段 | `group_role` 为全局叙事身份描述，不等同真实权限；`reward_flags` 按语义分类；`REUNION-01` 确认后可为全局纪念标记；`world_access`/SAVE-465 留 Campaign | 冲突 5、6、§2.2、§3 | `group_role` 迁入全局 `parts.summary.narrativeIdentity`；`REUNION-01` 与跨世界羁绊同源，作为非数值纪念标记迁入全局，任何 Campaign 结算证据不动；`world_access` 和 SAVE-465 保持 Binding、已结束 |
| 6 V1 旧哈希缺口 | 列为已知历史证据缺口；保留声明哈希、重算哈希、规范化算法、重算源 revision、无法解释原因与验证范围；CAS 校验当前源记录及 revision | 冲突 9、§1 | `provenance.hashGap` 记录 `0362dd…`、`5938e568…`、stableStringify 算法、源 revision、不可解释范围；CAS 用当前 Binding 内容指纹 + 当前 revision，禁止历史哈希替代 |
| 7 Binding 写入边界 | Binding 仅维护 Campaign 专属上下文、关系、授权世界访问；原 V2 为历史证据；跨世界人格字段不得参与有效解析或形成第二可写权威 | 冲突 11、§4、§5 | Resolver 只从全局读取跨世界人格字段；Binding schema 拒绝跨世界字段写入；新旧读取路径均加断言 |
| 8 Persona Update 白名单 | 不扩大普通更新接口通用写权限；迁移走独立授权维护路径；身份/边界/羁绊/物品数量/权限记录不得自由 patch | 冲突 10、§5.1、§6 | 不改普通 `persona_update` patch 白名单；新增维护路径复用现有维护认证与 `noa_v3_tx`/CAS，不新建通用权限框架 |
| 9 原子发布与回滚 | staging 对普通读取不可见；发布前重校当前源 revision 与目标键；权威可见数据/迁移状态/回执原子提交；staging 清理失败不影响；同幂等键返回既有回执，内容不同拒绝；回滚校验 revision/内容哈希/Collection 状态，仅精确恢复或删除本次变更，后续写入则拒绝自动回滚 | 冲突 12、§5.3–5.6 | 按条款实现；禁止按 `collection_id` 批量删除；回滚前检查 `appliedRevision` 与迁移后内容哈希及 insertedKeys 状态 |
| 10 读取预算 | Persona 16000 B、Bootstrap 5000 B；复用 `h1.*`、索引范围、`LIMIT+1`；禁止全历史加载/无界 COUNT/全库扫描/旧内联回退 | §4.4、§6.2、§8 | 预算数值不改；Resolver 不引入全库读取；大规模历史合成测试验证成本 |
| 11 文档及验收 | 先提交完整 Phase A 报告并追加独立裁决；未展示冲突映射；保留待裁决项；随后 Phase B P01—P20 | 本文件 | Phase A 报告与本记录先提交；Phase B 完成后提交差异报告、Runbook、SHA 与证据 |
| 12 门禁 | 仅批准 Phase B 本地实现与测试；不批准托管迁移、Sites 部署、正式写入、解冻/切流、MCP Schema 发布链路修改、重新导入 SAVE-481；锚点 1550/876/657，Storage 1559 为原始基准，独立维护事务版本变化如实报告 | §0、§1、§6 | 全部保持；不触碰托管、冻结、业务状态与 Sites 配置 |

## 2. 冲突项闭环状态

| 报告冲突编号 | 状态 | 裁决/保留说明 |
| --- | --- | --- |
| 1 迁移源认可 | DECIDED | 当前权威记录为源；备份仅交叉验证与授权恢复补充 |
| 2 全局状态文本 | DECIDED | 精确采用「正式人格；独立于 Campaign 与 Worldline 持久化」 |
| 3 version/revision 语义 | DECIDED | 按条款 3 三字段区分；Binding revision 不得复制 |
| 4 bonds 存储 | DECIDED + AMENDED | 批准 `bonds` collection；源顺序键方案被否决，改稳定业务 ID |
| 5 稳定键生成 | DECIDED + AMENDED | 羁绊用持久化稳定 `bondId`，物品用已有 id，画像用 SHA-256；位置/显示文本不得作唯一身份 |
| 6 reward_flags | DECIDED | `REUNION-01` 作非数值跨世界纪念标记；Campaign 结算证据不动 |
| 7 group_role | DECIDED | 全局叙事身份描述，不是权限授权 |
| 8 affinity 空对象与 pending[] | **REMAINING / PENDING** | 未获明确归属裁决。Phase B 仅原样保留，不提升为空对象内容、不删除或补全 pending，不据此扩大范围 |
| 9 全局旧哈希 | DECIDED | 作为已知历史证据缺口完整记录，不修改历史证据制造一致 |
| 10 Binding 未来可写性 | DECIDED | 仅 Campaign 专属上下文可写；跨世界人格字段在 Binding 只读且退出有效解析 |
| 11 persona_update 白名单 | DECIDED | 不扩大；维护路径独立 |
| 12 回滚键清理 | DECIDED | 精确删除本次 insertedKeys；禁止 collection 级批量删除 |

除编号 8 外，未发现新的待裁决权限、归属或不可逆操作。编号 8 不阻碍 Phase B 对已裁决范围的实现；若后续需给 `affinity`/`pending` 赋语义，须另行 NOA 裁决。

## 3. Phase A 报告需按裁决理解的技术修订

1. §3 映射表中「羁绊用源顺序 16 位序号键」由本记录条款 4/5 覆盖；Phase B 不得按数组位置生成唯一 ID。
2. §5.2/5.4 中「源哈希校验」应解释为**当前权威源内容指纹 + 当前 revision 校验**，历史 `274354c9…` 用于来源验证和 provenance，不替代当前内容指纹。
3. §5.6 回滚不得按 `collection_id` 批量删除；必须依据回执 `insertedKeys` 精确删除，并校验迁移后 revision、内容哈希与 Collection 状态。
4. §6.1 中「若新增维护工具才改 registry」收敛为：优先复用既有维护认证与事务设施，不新建通用权限框架或 MCP 通用工具面。
5. §7 的 12 项冲突以本文件第 2 节为最终闭环状态；原报告保留不改，作为 Phase A 原始提交物。

## 4. 本裁决明确未批准事项

- 托管数据库迁移、Sites 部署、正式环境写入、解冻或切流。
- MCP Schema 发布链路修改、ChatGPT 端到端工具声明验收。
- 重新导入完整 SAVE-481。
- 修改战斗、研究、事件、RNG、通用 V3 存储内核或世界业务锚点。
- 以历史备份覆盖当前权威记录，或把旧哈希缺口修改成人为一致。

## 5. 结论

Phase A 以 **PASS WITH AMENDMENTS** 通过。上述修订纳入 Phase B 设计后，允许进入 Phase B 本地实现与测试。Phase B 交付必须包含精确 Commit SHA、测试结果/原始证据、迁移前后差异报告、Dry Run 说明、隔离部署与维护迁移 Runbook、回滚方案和已知限制，交 NOA 独立复核；本轮不得部署或解除冻结。
