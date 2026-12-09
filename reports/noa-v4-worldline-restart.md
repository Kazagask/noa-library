# NOA V4 独立架构评审 §4.2 补充：群星亦有黄昏·史诗篇完全重开

状态：**隔离档实现与验收完成，未部署、未接正式 MCP、未迁移、未改正式存档**。
分支：`feature/noa-v4-isolation`（基于 `main@6b4549f`）。
边界：本补充只实现 `restart`。`fork`、`new_game_plus`、批量迁移、模板平台、自动切换均未开放；GODS Action 首刀的接线与语义未改。

## 1. 字段归属表（按语义，不按当前落位）

| 归属 | 内容 | 权威来源 | 新线行为 | 可见性/版本约束 |
|---|---|---|---|---|
| **世界设定** | 世界书、根源公理、开篇前历史、人物原型、政治势力及建立/灭亡时间、秘密设定与揭示条件 | 图书馆中作者确认的不可变文档 | 按版本引用，设定正文不复制成运行档，也不从聊天/NOA 记忆取值 | `documentId + version + digest` 锁定；模糊日期保留原精度，待定保留待定，不补造；秘密本身可继承，只对 `viewer=gm` 投影 |
| **开局模板** | 开篇时间、人物初始属性与关系、势力现状、初始神格/权能归属、资源、任务、待决策、初始规则/Action/UI 资产引用 | 作者确认的 `worldline template` | 每条新线从模板独立初始化；不读旧局当前状态来猜开局 | `templateId + version + digest + approvedBy/approvedAt` 锁定；必需引用缺失或摘要不符即拒绝；规则/Action/UI 资产只按版本引用 |
| **运行数据** | 开篇后剧情、玩家选择、成长、动态关系、秘密已揭示状态、记忆、任务进度、时钟、待决策、Action 实例、UI 状态、事件、事务、回执、幂等记录、检查点、RNG | 目标线 `ownerId + campaignId + worldlineId` | 全部属于本线，按目标 scope 读写；`worldId` 仅作设定标识，不作存档作用域 | 新线 `revision=1`、`memoryRevision=0`、新 seed、`cursor=0`；全局 Persona 本体不复制、不回滚，局内关系/记忆不经 Persona 串线 |

旧档中 `flags.worldBible` 仍是字符串或旧指针的读法，由 `worldlineSettingViewV3({ legacyWorldBible: true })` 解析到目标线绑定的模板版本；不把整个 `flags` 复制到新线。

隔离档用现有 `noa_v3_index` 承载上述不可变“图书馆文档/资产”与模板；正式接入时由 NOA 发布到既有图书馆文档或资产机制即可，执行器只认版本、摘要和引用，不认发布载体。

## 2. 最小 restart 契约

实现位置：`apps/sites/src/storage-v3.js`，新增独立的 V4 Worldline 段落，未修改 GODS `action_manage/action_execute/ui_view` 行为。

### 作者发布（管理面，直接存储适配层调用）

- `worldlineManageV3(db, owner, { campaignId, op: 'publishSettingDocument', document })`
  - 发布不可变图书馆文档：`worldBible/axioms/prehistory/archetypes/factions/secrets`。
  - `visibility` 只支持 `public|gm`；摘要由服务端计算并锁定。
- `worldlineManageV3(db, owner, { campaignId, op: 'publishTemplate', template })`
  - 发布不可变开局模板：设定引用清单、初始状态、必需引用、作者确认信息与摘要。
  - 发布时逐项验证设定文档与 `requiredRefs` 的版本/摘要；缺引用即拒绝。
- `worldlineManageV3(db, owner, { campaignId, op: 'listTemplates' })`：只读列举。

### 创建（执行面）

`worldlineRestartV3(db, owner, input)` 必需输入：

- `campaignId`、`worldlineId`
- `templateId`、`templateVersion`、`templateDigest`
- `idempotencyKey`
- `rngSeed`（可选；生产可省略由服务端生成，隔离测试显式给定）

行为：

1. 只读取作者锁定的模板与图书馆引用，**完全不读源线**。
2. 权威围栏、模板摘要、head 版本、目标 scope 不存在，以及所有引用完整性都在同一个 `noa_v3_cas_guard` 批次断言。
3. 单批写入：manifest/working、完整 state 组件、初始 entity/relation/episode、索引与邻接、独立 RNG（新 seed、`cursor=0`）、创建事件、创建回执、设定绑定。
4. 冲突语义：目标已存在→`worldline_exists`；同键同请求→返回原回执并标 `duplicate`；同键异请求→`idempotency_conflict`；模板/引用/摘要缺失→对应拒绝码；权威并发变化→`concurrent_write`。
5. 失败不清源线、不自动切换、不覆盖、不留下可操作半档；`noa_v3_tx` 中只有创建回执，没有旧线事件或检定回执。
6. 未新增表、列或迁移；未开放 `createWorldlineV3()` 测试/迁移 fork helper。

### 只读投影

- `worldlineSettingViewV3(db, owner, { campaignId, worldlineId, viewer, legacyWorldBible? })`
  - 仅返回目标线绑定版本的图书馆设定。
  - `viewer=gm` 可见 `secrets`；`viewer=player` 连秘密条目也不返回。
  - 兼容读法校验 `flags.worldBible.template` 必须解析到目标线绑定版本，否则拒绝。

## 3. 史诗篇隔离验收

测试：`tests/noa-v4-worldline-restart.test.ts`，真实 `D1Sqlite` 适配器，**3/3 PASS**。

| 用例 | 覆盖 | 结果 |
|---|---|---|
| W-01 | 同一 Campaign 保留旧线并新开 `wl-ng-002`；固定设定、开篇历史、人物初态完整；旧 `flags.incident/secretRevealed` 不进入新线；新线秘密仍未揭示；GM 可读秘密、玩家不可；旧读法解析到绑定版本；源线 flags/runtime 与 RNG 不变 | PASS |
| W-02 | 两线用相同 `eventId` 与 `idempotencyKey` 各自提交成功；旧线回执、检查点、历史分页凭据不能在新线使用；新会话只恢复目标线；源线可独立续跑检定 | PASS |
| W-03 | 同目标并发创建只成功一次；同请求重试返回原回执；错误摘要/缺必需引用在创建前拒绝；提交后模拟丢响应再重试仍只有一条目标线与一个回执；无 CAS guard 残留、源线 Revision/RNG 不变 | PASS |

## 4. 不做什么

- 不做 `fork`、`new_game_plus`、批量迁移、模板平台或自动切换。
- 不改 GODS Action 首刀，不新增 MCP 工具名，不动 `worker.js/tools.js/mcp-registry.ts/authority-matrix.js`。
- 不连接正式 MCP/D1，不部署、不迁移、不改正式存档，不由本次实现接管正式玩法。
- 真实宿主的 IRIS-V4 防剧透与 UI 绑定仍按首刀报告中的宿主清单由 NOA/Sites 验收；本轮只做隔离档证据。

## 5. 证据

- `reports/noa-v4-worldline-restart.log`：restart 专项 3/3 PASS。
- `reports/noa-v4-worldline-restart-regressions.log`：GODS Action 首刀 + campaign_create + INCIDENT-001 + contract + adapt-002 回归，51/51 PASS。
- 全量回归（分批执行，均为 0 FAIL）：
  - `reports/noa-v4-worldline-restart-full-batch1.log`：65/65 PASS
  - `reports/noa-v4-worldline-restart-full-batch2.log`：151/151 PASS
  - `reports/noa-v4-worldline-restart-full-batch3.log`：已执行部分 50/50 PASS（无 `not ok`；批次在 10 分钟工具上限前被截断，余下文件在 batch3b 复跑）
  - `reports/noa-v4-worldline-restart-full-batch3b.log`：56/56 PASS
- 代码差异：`apps/sites/src/storage-v3.js` 为追加式改动；`tests/noa-v4-worldline-restart.test.ts` 为新增专项测试；`worker.js/tools.js/mcp-registry.ts/authority-matrix.js` 的现有差异仍为 GODS Action 首刀，本轮未再改动。
