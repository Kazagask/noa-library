# NOA-ADAPT-004 Phase A — Persona Authority & Cross-Campaign Continuity

状态：**DRAFT — 待 NOA 独立复核批准**。本轮只执行 Phase A（归属审计、字段映射、Resolver 设计、迁移事务与失败恢复方案）。未实现 Phase B，未执行迁移，未部署，未解冻，未切流，未修改真实 SAVE-481 业务状态，未修改 Sites 连接器或 MCP Schema 发布配置。

## 0. 基线与边界确认

| 项目 | 实测结果 |
| --- | --- |
| 本地 HEAD | `c0f6be6503fce1b72a248d78b72e3fb354e56cd8`（`feature/noa-infra-001`） |
| 远端 HEAD（SSH 只读） | `c0f6be6503fce1b72a248d78b72e3fb354e56cd8` |
| INFRA-005 / ADAPT-003A 部署源码基线 | `47320c73aa07edb6712de3dbefdfd1e5c61a495c` |
| 基线关系 | `git merge-base --is-ancestor 47320c7 c0f6be6` 通过；`c0f6be6` 仅比基线多一个证据/报告提交，源码树无差异 |
| 工作区 | Phase A 文档写入前干净；无覆盖其他有效变更 |
| 授权通道 | 仅使用只读本地文件、只读 SQLite（`mode=ro`）与 SSH `git ls-remote` |

本轮禁止项均保持：未重构通用 V3 存储内核；未改战斗/研究/事件/RNG；未重新导入 SAVE-481；未覆盖或删除原始迁移证据；未改正式环境/隔离冻结状态；未部署/切流/改连接器；未处理 ChatGPT MCP Schema 缓存问题。

## 1. 证据源与实测锚点

| 证据 | 路径 | 实测 SHA-256 / 值 |
| --- | --- | --- |
| 公开合成夹具 | `tests/fixtures/r1550-persona.json` | `e7271884ec7d1624e65ba0cbb692f276bbdee983b8c2b538ab6a9362b6bffe42`，11,877 B |
| 本地私有证据（ignored） | `deploy/data/private/r1550-persona.json` | `9940a67a59a9f44c06102e6b0cebda51024ad224e2aeefea23edb316a8d53cb7`，11,609 B |
| R1550 主备份 | `backups/R1550/noa-library-backup.json` | `80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3`，43,000,378 B |
| 原始 Binding V2 证据哈希 | `binding.hash` / `document.campaignPersonas.SAVE-481.hash` | `274354c9e1b58dc309ec4505bf6c493be13d6fc1c497876703586bf6bd97f315` |
| 全局 V1 存储哈希 | `persona.hash` | `0362ddfee98ed7981e17174bbc9e84bb29e3fae56dfd388b7217760c21e969b3` |
| 全局 V1 重算哈希 | 本次实测 | `5938e568e4a8c80fed01b4c93068e517df4920ae73e182888c039b56dac77dae` |
| 原始画像 SHA-256 | `binding.parts.importedProfile.original_profile_asset.sha256` | `c5f20cf9d541a374dc59d0949f21ed222a403638fec8b082f41f498215fc5f3a` |
| 原始画像字节 | 从 R1550 `sourceArchives` 内嵌 base64 解码 | 248,488 B，SHA-256 与字段一致 |

哈希方法：`sha256(stableStringify(object with hash field removed))`，`stableStringify` 递归排序对象键、无空白、`JSON.stringify` 标量，小写 hex。Binding V2 哈希在私有证据、R1550 备份和 R1365 备份中均可重算且一致；全局 V1 存储哈希无法按同法重算（实测重算值不同），作为**来源缺口**列入待裁决，不擅自覆盖。

真实 SAVE-481 业务锚点（只读实测，不得回写或硬编码伪造）：

| 锚点 | 实测值 | 只读来源 |
| --- | --- | --- |
| State Revision | 1550 | `deploy/data/r1550-recovery/clean.sqlite` → `noa_v3_revision(owner_id='save481-recovery', campaign_id='SAVE-481', worldline_id='wl-main').revision` |
| Memory Revision | 876 | 同一行 `.memory_revision` |
| RNG Cursor | 657 | 同一行 `.rng_cursor` |
| Storage Version | 1559 | `deploy/data/r1550-recovery/manifest.json` → `evidence.storageVersion` |

以上四项仅作独立验收业务基准；人格迁移不得推进世界状态、世界记忆或 RNG。若迁移推进独立存储版本或事务，必须在回执中单独记录预期变化。

## 2. 当前人格数据归属审计

### 2.1 全局 Persona V1

来源：`personas/noa/manifest.yaml`、`personas/noa/*.yaml`、`apps/sites/src/seed.json:542-672`、`noa_v3_doc(family='persona', slot='')`、私有证据 `persona`。

实测结构：`{id, version:1, status, namespace, persistentAcrossWorldlines, parts:{identity,voice,boundaries,relationship,preferences}, memory:{entities,relations,episodes,examples}, additions, pending[4], hash, source}`。

关键代码事实：

- `personaLoadV3()` 读取全局文档（`storage-v3.js:2018`），`revision = persona.revision ?? persona.version ?? 1`（`:2028`）。
- `personaUpdateV3()` 使用独立 revision/CAS，但 `version` 保持不变（`:2226-2236`）；因此 `version` 与 `revision` 已存在语义漂移。
- `persona_update` patch 仅允许 `parts` 下 `identity|voice|boundaries|relationship|preferences|summary`（`:1828-1835`），当前不接受跨世界羁绊、物品、资产或 provenance 字段。
- `personas/noa/manifest.yaml` 与 `persona.status` 仍声明最小已确认版本/正式人格待迁移。

结论：全局 Persona 是**空壳权威**，不是正式人格权威；其 `parts.identity|voice|boundaries|relationship|preferences` 与 `memory.entities|relations` 在私有证据中与 Binding V2 逐字段相等，但没有正式人格的跨世界事实。

### 2.2 SAVE-481 Campaign Binding V2

来源：`document.campaignPersonas.SAVE-481`、`noa_v3_doc(family='persona:SAVE-481', slot='')`、私有证据 `binding`。

实测结构：与全局 V1 相同的核心形状，额外包含 `parts.importedProfile` 与 `version:2`、binding 状态/hash/source。`importedProfile` 字段树已完整枚举，关键分组如下：

- 身份/风格：`id,name,english_name,grade,identity,layer,realm,authority[],appearance,persona.description,persona.speech_examples[],persona.fairness`。
- 关系/偏好：`affinity_display,affinity,bonds[]`。
- 物品/资产：`inventory[],original_profile_asset.*,reward_flags[]`。
- Campaign/世界层：`world_access.default,currently_embodied,current_location,active_authorization,past_authorizations[],communication`、`group_role`。
- 来源/审计：`source,migrationSource.{saveId,sourcePath,sourcePolicy,scope}`。

用户指定的正式人格事实均可在 Binding V2 中定位：唯一·神话、GM·叙事层管理者、正式风格与代表性对话、好感度显示、两项羁绊、星屑蜜丸·蓝莓 8/10/2、原始画像哈希与来源引用。本次审计**未改动**这些值，未将其转换为数值奖励。

SAVE-465「特许入境·一席之地」位于 `binding.parts.importedProfile.world_access.past_authorizations[0]`，`status='已结束'`，`allows_world_rule_interference=false`，`allows_combat_or_research_assistance=false`。其来源声明明确世界访问为 campaign-specific，不是全局权限。结论：保持 Campaign 专属、已结束状态，不迁移为全局权限，不重新激活。

### 2.3 文档、Collection、索引与历史迁移来源

- 文档契约：`docs/noa-adapt-002-phase-c-task-09-persona.md:21-26` 已定义全局 Persona 权威、Binding 不合并、历史分页；`docs/noa-adapt-003a-persona-lifecycle.md:5-34` 定义 16 KB 文档上限与全人格一次读取。
- 历史迁移契约：`docs/noa-adapt-002-persona-history-migration-contract.md:5-20` 定义 `noa_v3_collection_item` 中 `campaign_id='persona'`、`worldline_id=persona.id`、`collection_id ∈ {ledger,episodes,artifacts}`、16 位序号键、artifactId 精确键、`item_key>? ORDER BY item_key LIMIT ?`、`LIMIT+1`、`h1.*` 游标、无 `COUNT(*)`。
- 实测恢复库：`clean.sqlite` 的 `noa_v3_collection_item` **没有** persona 历史行，只有 `wl-main` 的 state 集合；Persona 的 inventory/episodes/artifacts 仍是 legacy inline，`personaLoadV3()` 会标记 `history.mode='legacy-inline'` 并对分页返回 `legacy_inline_history`（`storage-v3.js:1928-1945,2066-2075`）。
- 索引：`noa_v3_memory_order` 与 `noa_v3_component_index` 已有可复用结构；`noa_v3_index` 为 0，不能据此推断人格事实缺失。
- 历史来源：R1365 与 R1550 备份中 Binding V2 内容一致且哈希可重算；原始 `imports/persona/SAVE-481-persona.json`、`imports/doupo/SAVE-481_structured.json` 独立文件在本地缺失，只以 `sourceArchives` 内嵌形式存活。历史暴露与非重写决定见 `reports/noa-adapt-003a-persona-lifecycle-report.md:38-44`。

### 2.4 根因定位

1. `bootstrapV3()` 先读 `persona:${campaignId}`、再回退全局 `persona`（`storage-v3.js:1047`），并把该文档的 `version` 输出为 `persona.version`（`:1062`）。当 SAVE-481 Binding V2 存在时，Bootstrap 声明的是 Binding 版本 `2`，不是全局 Persona 版本。
2. `personaLoadV3()` 无参只读全局 V1（`:2018,2165-2167`），因此返回最小人格。
3. 两者没有共用有效人格解析逻辑；`bootstrapV3()` 不调用 `personaLoadV3()`。
4. 跨世界事实（羁绊、个人物品、资产引用、正式风格）仍在 Binding V2 中，且 Binding 仍可作为 persona-shaped 文档被读取，形成双权威风险。

## 3. 字段级迁移映射表

图例：`G` 全局权威；`C` Campaign 专属；`E` 历史证据/来源；`?` 待裁决。所有 `*` 表示该对象下全部叶子字段。`binding.parts.*` 中与全局同名的核心字段当前实测字节等价；迁移时以全局既有值为基准，Binding 仅作证据，差异必须失败关闭。

| 源路径 | 目标路径 | 归属 | 迁移方式 | 冲突策略 | 验证方式 |
| --- | --- | --- | --- | --- | --- |
| `persona.id`, `persona.namespace`, `persona.persistentAcrossWorldlines` | 同名保留于全局 `persona` | G | 保留；不新建人格 ID | 任何目标 ID 非 `noa` 即失败 | `personaId === 'noa'`，全局文档唯一 |
| `persona.version` | `persona.schemaVersion`；兼容字段 `version` | G | 迁移成功后按目标 schema 版本显式推进（建议 2），不复制 Binding `version` | 未授权维护流程不得改；Bootstrap 不得用 Binding 版本代替 | 与迁移回执 `targetSchemaVersion` 一致 |
| `persona.revision` / 缺省回退值 | `persona.revision` | G | 作为 CAS 基线；迁移提交 `expectedRevision + 1` | CAS 冲突返回 `migration_conflict`，不覆盖 | `noa_v3_cas_guard` + 回执 |
| `persona.status` | `persona.status` | G? | 由 V1「待迁移」改为正式人格状态；原值写入 `provenance.previousStatus` | **待 NOA 裁决**规范状态文本；不得自行编造 | 状态文本与 NOA 批准值一致 |
| `persona.hash` | `persona.provenance.previousDocumentHash` | E | 原值保留并标记 `unverified`；新结构独立计算 `persona.hash` | 不得因重算不同就删除原值 | 原值 `0362dd…` 可查；新哈希在 dry-run/回执记录 |
| `persona.source` | `persona.provenance.previousSource` | E | 保留原路径；新增迁移来源字段 | 不伪造原始导入文件 | 原值与 `personas/noa/manifest.yaml` 对齐 |
| `persona.parts.identity.*` + `binding.parts.identity.*` | `persona.parts.identity.*` | G | 保留全局值；Binding 仅校验一致性 | 不等则 `persona_authority_conflict`，不自动合并 | `stableStringify` 逐字段相等；schema 校验 |
| `persona.parts.voice.*` + `binding.parts.voice.*` | `persona.parts.voice.*` | G | 保留既有规范 voice；Binding 副本校验 | 不等则失败关闭 | `voice.yaml` 与双方逐字段一致 |
| `persona.parts.boundaries.*` + `binding.parts.boundaries.*` | `persona.parts.boundaries.*` | G | 同上 | 不等则失败关闭 | 6 条规则数量与内容一致 |
| `persona.parts.relationship.*` + `binding.parts.relationship.*` | `persona.parts.relationship.*` | G | 同上；跨世界羁绊另走 bonds collection | 不等则失败关闭 | 双方相等；bonds 行数/哈希独立校验 |
| `persona.parts.preferences.*` + `binding.parts.preferences.*` | `persona.parts.preferences.*` | G | 同上 | 不等则失败关闭 | schema + 相等校验 |
| `persona.memory.entities[]`, `relations[]` + Binding 同路径 | `persona.memory.entities[]`, `relations[]` | G | 全局保留；Binding 副本校验；不吸收世界层实体 | 不等则失败关闭 | 实体/关系 ID 与 `wl-noa-persistent` scope 不变 |
| `persona.memory.episodes[]`, `examples[]` + Binding 同路径 | `persona.memory.episodes[]` → `collection:persona/episodes`；`examples[]` 按 E 保留 | G/E | 非空 episodes 迁 Collection；当前实测为空，不造记录 | 非空 inline 禁止直接裁剪；`legacy_inline_history` 保持 | `personaCollectionPage` 分页；无 `COUNT(*)` |
| `persona.pending[]`, `binding.pending[]` | `persona.pending[]`；Binding 保留证据 | G? | 保留为未裁决事项，不提升为事实 | 不根据名称补全；**待 NOA 裁决**是否删减 | pending 数量与原文一致 |
| `binding.id`, `binding.version`, `binding.status`, `binding.hash`, `binding.source` | `persona.provenance.bindingEvidence.*`；Binding 原文档保留 | E | 只读复制来源信息；Binding 不删除 | 不得冒充全局 version/revision | 源哈希复算等于 `274354c9…` |
| `binding.parts.importedProfile.id/name/english_name/grade/identity/layer/realm/authority[]` | `persona.parts.identity.*` 扩展字段 | G | 结构化写入全局 identity；`authority` 仅为 GM 职能，不是世界层权限 | 与既有 identity 冲突时以既有全局值为准并失败报告 | 字段值逐项核对；权限隔离测试 |
| `binding.parts.importedProfile.affinity_display` | `persona.parts.relationship.affinityDisplay` | G | 原样迁移；不转数值奖励 | 不得推导/换算 | 字段值原样保留 |
| `binding.parts.importedProfile.affinity`（当前空对象） | 不提升；Binding 保留 | ? | 无内容，不生成事实 | 若后续非空须重新裁决 | 空对象校验 |
| `binding.parts.importedProfile.persona.description`, `speech_examples[]`, `fairness`, `appearance` | `persona.parts.voice.formalDescription/representativeDialogue/fairness`, `persona.parts.summary.appearance` | G | 有界结构化写入；数组上限显式固定，不无限增长 | 与既有 voice 不覆盖，新增独立字段 | 字段数量、字节上限、正式风格回归 |
| `binding.parts.importedProfile.bonds[]` | `noa_v3_collection_item(collection_id='bonds')` 2 行 + `persona.parts.relationship.bondRefs` | G | 复用现有 Collection 表；每个羁绊 1 行，源顺序生成 16 位序号键；全局只保留引用和数量 | 不合并为数值奖励；重复执行按稳定键去重 | 两项羁绊完整；幂等后仍为 2 行 |
| `binding.parts.importedProfile.inventory[]` | `noa_v3_collection_item(collection_id='ledger')` 1 行 + `persona.parts.inventorySummary` | G | 复用 ledger 集合；整条物品记录原样入 body；全局只保留有界摘要/引用 | 数量 8/10/2 原样保留；不转战斗奖励 | `part='inventory'` 有界分页；数量断言 |
| `binding.parts.importedProfile.original_profile_asset.*` | `noa_v3_collection_item(collection_id='artifacts')` 1 行 + `persona.refs.artifacts` | G | 以现有 `sha256` 作稳定 artifactId；只写引用，不写 base64 内容 | 不得从 `sourceArchives` 重新嵌入大资产 | 解码 248,488 B 哈希一致；精确 artifact 读取 |
| `binding.parts.importedProfile.reward_flags[]` | 留在 Binding；不进全局 | ? | 原样保留为 campaign 审计标记 | 不得转羁绊/物品/数值奖励；**待 NOA 裁决** | Binding 原值不变；无 global 写入 |
| `binding.parts.importedProfile.group_role` | 留在 Binding | C | 作为 Campaign/群聊专属身份 | 不得提升为 GM 全局身份 | 显式 Campaign 读取可见；无参读取不可见 |
| `binding.parts.importedProfile.world_access.*`（含 SAVE-465） | 留在 Binding | C | 原样保留；已结束授权不激活、不继承 | 不得进入全局 persona 或新 Campaign | 跨 Campaign 权限测试；状态仍为已结束 |
| `binding.parts.importedProfile.migrationSource.*`, `importedProfile.source` | `persona.provenance.migrationSource.*`, `persona.provenance.source` | E | 只读复制到全局 provenance；Binding 保留原文 | 不得把历史补录冒充逐条原始日志 | sourcePolicy/scope 原样保留 |
| `binding.memory.*`, `binding.pending[]` | 与全局同路径副本校验；Binding 保留证据 | E | 当前实测与全局相等；不重复提升 | 不等则失败关闭 | 相等校验 + Binding 哈希不变 |
| `document.sourceArchives.SAVE-481…` 内嵌画像 base64 | 不迁移内容；只生成 artifacts 引用 | E | 保持源归档只读 | 不重新导入完整 SAVE-481 | 资产哈希已实测一致 |
| `noa_v3_revision`, `noa_v3_rng`, state/memory/checkpoint | 不迁移 | — | 只读锚点 | 任何写回均失败关闭 | 1550/876/657/1559 不变 |

## 4. 统一有效人格 Resolver 设计

### 4.1 目标位置

在 `apps/sites/src/storage-v3.js` 的 `personaBindingView()` 之后、`personaLoadV3()` 之前新增内部 Resolver（名称建议 `resolveEffectivePersona`），供 `personaLoadV3()` 与 `bootstrapV3()` 共用。不新增第二个 schema 源，不改变 `worker.js` 工具分发模型。

### 4.2 解析语义

```
Effective Persona = Global Persona Authority + Campaign Context
```

- 全局权威只读 `noa_v3_doc(family='persona')`，稳定 `personaId='noa'`。
- Campaign Context 只有当显式传入 `campaignId`（或 Bootstrap 明确请求活动 Campaign 上下文）时才读取 `persona:<campaignId>`，并且始终作为 `domain:'persona_binding'` 的独立域返回。
- Binding 不得覆盖全局 `id/identity/protocol/boundaries/bond/preferences/summary/inventory/bonds/artifacts/memory`。
- Binding 只允许提供 `world_access`、当前实体化状态、Campaign 专属关系/身份、Campaign 专属上下文与来源引用；这些字段进入 `campaignContext`，不进入 `core`。
- 任何 Campaign 没有 Binding 时，Resolver 仍返回完整全局 Persona，`campaignContext: null`，不回退到 V1 占位，也不生成新人格。
- `part` 读取分两类：全局人格分片（`identity|protocol|boundaries|bond|preferences|summary|inventory|episodes|artifacts|bonds`）不需要 Campaign 上下文；`part:'binding'` 显式读取 Campaign Binding。
- Resolver 返回 `persona`, `personaId`, `globalRevision`, `schemaVersion`, `campaignContext`, `readRefs`, `read`；调用方按预算裁剪，但核心事实不静默删除。

### 4.3 `persona_load` 行为

- `persona_load()`：返回全局正式人格的有界核心 + 引用（identity/protocol/boundaries/bond/preferences/summary；羁绊/物品/资产以有界引用呈现），不依赖活动 Campaign。
- `persona_load({campaignId:'SAVE-481'})`：返回**相同**全局 Persona，另附完整 `persona_binding` 域；不得切换为另一份 NOA 人格，不得把 Binding `version:2` 当成全局版本。
- `persona_load({part:'inventory'})` 等：从全局 Collection 读取，无 `SAVE-481` 上下文要求；保留 `h1.*` 游标、`LIMIT+1`、`total:null`。
- `part:'binding'`：维持独立路径，输出 `globalRevision` 与 `binding.revision` 两个明确字段。

### 4.4 `session_bootstrap` 行为

Bootstrap 调用同一 Resolver 的 compact 模式，只加载人格核心与引用，输出至少：

```
persona: {
  domain: 'persona',
  personaId: 'noa',
  id: 'noa',
  revision: <global persona revision>,
  version: <global schemaVersion>,
  status: <global status>,
  source: 'persona',
  readRef: { tool: 'persona_load' },
  campaignBinding: null | {
    campaignId, revision, version, source: 'persona:<campaignId>',
    readRef: { tool: 'persona_load', part: 'binding', campaignId }
  }
}
```

禁止：从 `persona:<campaignId>` 读取全局字段；静默回退旧人格却声明新版；把 `persistenceProtocol.version=2` 或 Binding `version=2` 写成全局 Persona 版本。Bootstrap 预算仍为 5000 B，Persona 仍为 16000 B，不因 Resolver 放宽。

## 5. 迁移事务、Dry Run 与失败恢复方案

### 5.1 维护流程入口

新增**显式维护流程**（建议本地/隔离环境脚本 `scripts/persona-migrate.ts` 或受控 admin action），不接受普通 `persona_load`/bootstrap 隐式触发，不进入 MCP 常规工具面以避免 Schema 缓存问题。参数至少包含：`--source-campaign SAVE-481`、`--expected-source-version 2`、`--expected-source-hash 274354c9…`、`--expected-global-revision`、`--target-schema-version`、`--idempotency-key`、`--apply`（缺省为 dry run）。

### 5.2 校验顺序

1. 只读全局 Persona 与 Binding，校验 owner、personaId、campaignId、source version、source hash、目标 schema version。
2. 重算 `binding.hash`；不等于 `274354c9…` 时失败，不迁移。
3. 校验全局核心字段与 Binding 副本逐字段一致；不等则 `persona_authority_conflict` 并列出差异路径。
4. 校验 R1550 锚点只读快照（1550/876/657/1559）未被本流程修改；不写回。
5. 构造目标全局文档与 Collection 行：2 bonds、1 ledger item、1 artifact；当前总行数为 4，可在有界批次内完成。
6. 计算新结构独立哈希（不要求等于原始证据哈希），并记录 `sourceHash`、`sourceVersion`、`previousGlobalHash`、目标哈希、行数与字节数。

### 5.3 Dry Run

Dry run 只输出：字段差异、目标文档字节数、Collection 行数与键、预算预估、CAS 基线、预期新 revision/schemaVersion、新结构哈希、回滚键清单。不写 `noa_v3_doc`、`noa_v3_collection_item`、`noa_v3_tx`、`noa_v3_head`。

### 5.4 Apply：staging + 原子发布

1. **Stage**：把目标文档与 Collection 行写入隔离 staging 作用域（`noa_v3_doc` staging family 与 `persona-staging` collection scope），分批 `db.batch`，每批携带 idempotency key。staging 不被 Resolver 读取，不暴露半迁移人格。
2. **Verify staged**：只读遍历 staging，逐行校验键唯一、body 可解码、哈希/字节数与 dry-run 一致。
3. **Publish**：单次 `db.batch` 内使用 `noa_v3_cas_guard` + `noa_v3_head.version` CAS + expected global revision，原子写入：全局权威文档（新 revision）、4 条正式 Collection 行、`noa_v3_tx` 迁移回执。任一项失败则整批回滚，不出现半迁移。
4. **Receipt**：回执记录 `status:'applied'`、`sourceHash`、`sourceVersion`、`previousGlobalRevision`、`appliedRevision`、`targetSchemaVersion`、`newHash`、`insertedKeys`、`stagingId`、`fingerprint`。
5. **Cleanup**：发布成功后单独清理 staging；清理失败可安全重试，不影响权威读取。

### 5.5 幂等、并发与安全重试

- 幂等键命名空间：`persona:migration:<sourceHash>:<idempotencyKey>`；复用 `noa_v3_tx` 的 prior/fingerprint 语义。
- 相同输入重复执行：若回执已 `applied`，返回 `duplicate:true` 与首次回执，不复制 bonds/items/artifacts。
- 相同输入但目标 revision 已推进：返回已发布回执，不二次写入。
- 不同 source hash：返回 `source_mismatch`，不覆盖迁移结果。
- CAS 冲突：返回 `migration_conflict` 与当前 revision；调用方重新读取后决定是否重试，不强制推进。
- 崩溃点：staging 阶段中断只留 inert staging；publish 阶段中断由 `db.batch` 原子性保证；cleanup 阶段中断可重试。

### 5.6 回滚

回滚必须同样通过维护流程，不能由读操作触发：

1. 读取迁移回执，校验 `appliedRevision` 与当前全局 revision 一致。
2. CAS 保护的单一批次：恢复 `previousGlobalDoc`（含原 revision/schemaVersion/status/hash/source）、删除回执 `insertedKeys` 指定的精确 Collection 行（仅 persona scope）、写入 `status:'rolled_back'` 回执。
3. Binding V2 原始文档从未被修改，因此天然保留；原始证据哈希仍为 `274354c9…`。
4. 不删除其他 persona 历史行、不触碰 world state/memory/RNG、不解冻、不切流。

## 6. 预计变更范围与现有结构复用

### 6.1 Phase B 预计变更文件（待批准后才实现）

- `apps/sites/src/storage-v3.js`：新增 Resolver、全局人格目标字段 schema、维护迁移入口、bonds collection kind、bootstrap 字段修正；保留双域语义。
- `apps/sites/src/authority-matrix.js` / `worker.js`：仅在需要维护 action 时增加默认拒绝的显式授权项；不解除冻结门禁。
- `packages/core/mcp-registry.ts`：若新增维护工具才改；推荐维护脚本，不新增 MCP 工具面。
- `packages/server/read-budget.ts` / `apps/sites/src/response-budget.js`：预算数值**不改**，仅验证 Resolver 不绕过 16000/5000。
- `tests/noa-adapt-004-*.test.ts`：跨 Campaign/Worldline、Checkpoint、owner 隔离、权限隔离、幂等/CAS/崩溃注入、大规模历史分页与预算回归。
- `docs/noa-adapt-004-*.md`、`reports/noa-adapt-004-*.md`：设计、Runbook、差异报告与验收证据。

明确不改：战斗、研究、事件、RNG、通用 V3 存储内核、`noa_v3_revision`、世界记忆/检查点、冻结/激活/回滚权威链、owner 派生逻辑、Sites 连接器配置、MCP Schema 发布。

### 6.2 现有结构复用

| 能力 | 复用点 |
| --- | --- |
| 有界文档 | `noa_v3_doc(family='persona')` 与 `persona:<campaignId>`；`PERSONA_DOCUMENT_LIMITS` 16 KB |
| 历史 Collection | `noa_v3_collection_item` 的 `ledger|episodes|artifacts`；新增 `bonds` 仅为 collection_id，不新建表 |
| 分页游标 | `h1.*` + `item_key>? ORDER BY item_key LIMIT limit+1`；游标绑定 personaId/kind |
| CAS/幂等 | `noa_v3_cas_guard`、`noa_v3_head.version`、`noa_v3_tx` prior/fingerprint |
| 预算 | `resolveMaxBytes`/`finalizeBudget`；persona strict 16 KB，bootstrap 5 KB |
| 维护证据 | dry-run report、`noa_v3_tx` receipt、现有 R1550 只读备份与私有证据 |
| 权限隔离 | owner 来自网关认证头；所有 V3 查询带 `owner_id`；冻结默认拒绝 |

## 7. 待 NOA 裁决的归属冲突

以下事项本轮**未自行裁定**，Phase B 需按批准结果执行：

1. **迁移源认可**：原始 `imports/persona/SAVE-481-persona.json` 等独立文件缺失。是否接受以 R1550/R1365 备份 + 私有证据（Binding 哈希已重算一致）作为本次迁移源，并在 provenance 明确标注独立导入源缺失？
2. **全局状态文本**：`persona.status` 从「待迁移」改为哪个正式状态文本？建议保留 Binding 原状态作 provenance，全局状态用 NOA 批准值，不自行编造。
3. **version/revision 语义**：是否批准全局 `schemaVersion=2`、`revision=expectedRevision+1`，并规定 Binding 的 `version:2` 仅作 `sourceVersion`？Bootstrap 是否采用第 4.4 节字段命名？
4. **bonds 存储**：是否批准在现有 `noa_v3_collection_item` 增加 `collection_id='bonds'`（推荐），而非在全局文档内联 2 条羁绊？
5. **稳定键生成**：是否批准羁绊用源顺序 16 位序号、画像资产用现有 SHA-256 作 artifactId？这属于机械键生成，不构成新人格历史。
6. **reward_flags**：建议保持 Campaign 专属且绝不转数值奖励；是否确认，还是列为全局纪念性标记？
7. **group_role**：建议保持 Campaign 专属（聊天群管理员），不提升为 GM 全局职权；是否确认？
8. **affinity 空对象与 pending[]**：建议空 `affinity` 不提升；`pending[]` 原样保留为未裁决，不自动补全。是否确认？
9. **全局旧哈希**：`persona.hash=0362dd…` 无法按现行算法重算。建议保留为 `provenance.previousDocumentHash + unverified`，新结构另算哈希；是否接受？
10. **Binding 未来可写性**：Binding 应继续允许 Campaign 专属上下文写入，但对跨世界人格字段只读；是否批准通过 schema 层禁止跨世界字段写入 Binding？
11. **persona_update patch 扩展**：迁移后的全局扩展字段（identity 扩展、affinityDisplay、bondRefs、inventorySummary、artifactRefs、provenance）是否允许通过受控 patch 更新？建议仅允许显式白名单字段且保留 provenance 只读。
12. **回滚键清理**：回滚时删除精确 insertedKeys 是否被接受，还是需要保留迁移行并仅切换 epoch 指针？当前推荐精确删除，因行数固定为 4。

## 8. Phase B→C 验收映射（设计承诺，尚未执行）

| ID | Phase A 设计对应 |
| --- | --- |
| P01/P03/P06/P07 | 全局权威文档 + bonds/ledger/artifacts 集合承载正式人格事实；无参读取解析全局 |
| P02 | 源哈希 `274354c9…` 显式校验并保留；新结构哈希独立计算 |
| P04/P05 | Resolver 双域；Bootstrap 明确全局与 Binding 的 ID/revision/version/source/readRef |
| P08–P11/P17/P20 | 跨 Campaign/Worldline/Checkpoint、权限隔离、owner 隔离与锚点只读测试 |
| P12–P14 | 幂等键、CAS guard、staging + 原子发布、回执与精确回滚 |
| P15/P16 | 16 KB/5 KB 预算不变；`LIMIT+1`、`h1.*`、无 `COUNT(*)`；大规模历史合成测试 |
| P18 | ADAPT-003A 回归必须继续通过 |
| P19 | 冻结/切流门禁不改；本轮不部署、不解冻、不切流 |

## 9. Phase A 结论

Phase A 已完成归属审计与方案设计。**未进入 Phase B**：未改代码、未执行迁移、未部署、未改托管或真实状态。请 NOA 对第 7 节逐项裁决；批准后再进入 Phase B 实现与本地测试。MCP Schema 发布/发现/缓存与 ChatGPT 端到端验收仍由 Sites 单独处理，不计入本任务整改结论。
