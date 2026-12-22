# NOA-V5-AKASHA-001 · Slice A（模型 + 只读闭环）

**范围**：本文件记录 Slice A 的实现契约、查询复杂度与不包含事项。写协议、调度、迁移、默认 UI 与活跃 Action 适配分别属于 Slice B / Slice C（见 `NOA-V5-AKASHA-001-Implementation-Plan.md`）。

## 1. 逻辑分区与富卡片模型

V5 业务状态是六个逻辑分区，全部落在既有 `noa_v3_collection_item` 表，固定 `collection_id`：

| 分区 | collection_id | item_key |
|---|---|---|
| 人物 | `v5:actors` | 稳定业务 `id`（`[A-Za-z0-9_.:-]{1,128}`） |
| 势力 | `v5:factions` | 稳定业务 `id` |
| 空间 | `v5:spaces` | 稳定业务 `id` |
| 导演规则 | `v5:noa` | 单例 `noa`，body 为规则对象本身 |
| 时间轴 | `v5:clocks` | 时钟 `id`（默认约定 `main`） |
| 未来事件/周期 | `v5:schedules` | 排期 `id` |

- 不新增表，不写 `@shape` 组件；digest/revision/updated_at 沿用 `putItem`。
- 未启用 V5 的世界线不产生 `state.v5`，`state_hash`/checkpoint/归档字节保持不变。仅当该世界线 `manifest.v5.enabled === true` 时，`stateFromComponents` 才按 `item_key` 键集升序装配六个分区为 `state.v5`（`noa` 缺失为 `{}`，缺失记录收敛为空 map）。
- `schemas/state.schema.json`（及 Sites/edge 副本）只增加可选 `v5` 属性；不删 legacy 字段。
- 三张富卡片（`actors`/`factions`/`spaces`）支持可选字段 **`conditions`**，用于自然语言持续状态及其与 `schedules` 的关联说明。它是普通自由字段，**没有状态效果引擎**，读取/字段发现/长值分片与其他字段完全一致。`V5_RICH_CARD_FIELDS` 记录标准槽位供文档与后续写入校验参考。

## 2. 唯一权威读取面（V5 启用世界线）

- `state_read` 的 V5 section 只从 `v5:*` 对应分区读取，不再回退 legacy 集合/组件；同一世界线不存在新旧业务分区混读。
- 旧业务分片（`inventory`/`quests`/`resources`/`flags`/`extension`/`clock`/`party`/`settlementLedger`）在 V5 世界线返回 `unsupported_section`（`details.v5 = true`，列出支持的 V5 sections/views），不静默混入。
- 无 section 的整库 state 读取在 V5 世界线同样拒绝（`unsupported_section`）；仅 `manifest`/`scene`/`pendingEvents`/`pendingHistory`/`discover` 这些会话/元数据分片保持只读。
- 旧只读查询参数 `paths`/`fields`/`itemKey`/`entityId`/`actorId` 不能用于 V5 section（`invalid_arguments`）。
- `action_query`：collection/path 源按 `manifest.v5.enabled` 严格选择 V5 分区或 legacy 集合；V5 世界线拒绝 legacy 集合、legacy 状态组件源与 legacy 状态路径源。
- `session_bootstrap`：V5 分支不再调用 `stateFromComponents`，仅做有界直接读取（默认时钟、`noa` 入口引用、最多 64 条排期扫描中的 8 条 scheduled/pending 摘要、working/最近 episode 与人格摘要）。
- 权限/隔离/工具契约不变：仍是 `state_read` / `session_bootstrap` / `action_query`，工具总数 38，`state_read` 仍为 read scope、`session_bootstrap resume` 仍要求 owner/GM，所有 scope 显式解析，冻结/owner 校验沿用既有实现。

## 3. `state_read` V5 读协议

新增可选参数（`packages/core/mcp-registry.ts`，`additionalProperties:false` 保持）：

`view`（`list|card|fields|value`）、`id`、`path`（JSON Pointer，`~0`/`~1` 转义，最大深度 8 / 512 字符，拒绝 `__proto__`/`prototype`/`constructor`）、`where`（≤8 条，仅 list）、`expectedRevision`（非负整数）。`limit` 1–200；`cursor` 为不透明绑定游标；`maxBytes` 只能缩小服务端帽。

默认 view：有 `id`/`path` 时 `card`，否则 `list`。

| view | 行为 |
|---|---|
| `list` | 键集扫描 `v5:<section>`，`item_key` UTF-8 字节序；条目只派生已存在的 `id/name/type/status/summary`；`where` 复用 QUERY-001 算子与比较函数；`maxScan=1000`，页满或达到上限均按短批/前瞻语义保留续查游标；`page{limit,returned,scanned,nextCursor,truncated,complete}` |
| `card` | 主键点读单卡；`id`/`name` 优先，其余字段按完整顶层值尽可能装入；未装入字段进入 `unloaded[{path,type,bytes,nextQuery}]`，绝不内联截断值；`complete = found && unloaded空`；单卡缺失 `found:false,complete:true`；核心字段装不下返回 `budget_too_small` |
| `fields` | 单卡主键点读后按 `path`（默认根）枚举容器的一层子项：`fields[{path,key?,index?,type,bytes,children?}]`；对象按 UTF-8 字节序、数组按 index 升序；偏移游标分页；`target{path,type,bytes}` |
| `value` | 主键点读单卡 + path：标量直接返回（严格区分 `null`/`false`/`0`/`""` 与 `found:false`）；超预算字符串按 UTF-8 码点边界切片，返回 `slice{offset,bytes,totalBytes,nextCursor}`；超预算对象/数组返回 `entries` 页（路径/键/索引/类型/字节）与游标，可递归读子路径；单码点/单条装不下返回 `budget_too_small`，不返回零进度游标 |

公共信封：`mode=read, readOnly=true, committed=false`、`campaignId/worldlineId/section/view`、`revision`（世界线 revision）、`memoryRevision`、`complete/truncated/nextCursor`、`meta.physical`（实际读取：collectionReads/collectionRows/bytesRead）、`meta.returned.bytes`、`meta.trimmed`、`meta.consistency`；请求或截断时附 `meta.budget`。

游标绑定 `owner/campaign/worldline/section/view/id/path/revision/where`；跨 revision/scope/查询条件返回 `stale_cursor`，非法编码 `invalid_cursor`。`expectedRevision` 不匹配立即 `revision_conflict`。

一致性：读取前使用 `resolveV3Scope` 已取得的 revision 元组，读取完成后用一次 `noa_v3_revision` 主键点读复核 `revision/memory_revision/rng_cursor`；任一变化返回 `revision_conflict`（`details.expected/actual`），不返回混合 revision 结果。该复核不计入 `meta.physical`。

预算（`apps/sites/src/v5-read.js:V5_BUDGETS`）：list 8 KiB、card 16 KiB、fields/value 32 KiB、硬上限 64 KiB；请求只能缩小。V5 视图按**完整 MCP `tools/call` 响应包络**计量（`content[0].text` 的内层结果 JSON + `structuredContent` + JSON-RPC 外层，含 9 位请求 ID 余量），`mcpEnvelopeBytes(payload) <= maxBytes` 才接受候选；`meta.returned.bytes` 仍记录业务 payload 字节数，二者不混同。`session_bootstrap` 继续复用既有 `finalizeBudget` payload 预算与 `protectedKeys` 机制，不改变 legacy 默认。

## 4. Bootstrap（V5）

- `state` 摘要：`{revision, clock: {id,name?,now?,unit?}|null, noa: {present, readRef}, rng? (owner/GM)}`。`clock` 先精确读 `v5:clocks` 的 `main`，不存在时取稳定排序第一项。
- 顶层：沿用 `mode/persona/persistenceProtocol/memory/revision/memoryRevision/rngCursor/scene/activeTodos`，替换 `resources` 等 legacy 业务摘要为 V5 摘要，新增 `pendingSchedules`（有界扫描前 64 条，最多 8 条 scheduled/pending 的 `id/status/dueAt?/clockId?/description(≤120字符)`）。
- `resume:true`：`resume.scope` 使用同一 revision/memoryRevision/rngCursor 锚点；`available.readRefs.state` 指向 `state_read actors list`，`rules` 指向 `state_read noa card`；`resume.pendingSchedules` 同源。
- `protectedKeys`：`campaignId/worldlineId/revision/memoryRevision/state/scene/pendingSchedules/activeTodos/resume`。最小必需字段装不下返回 `budget_too_small`，不裁剪关键定位字段。

## 5. 复杂度与物理读取

| 视图 | 物理读取 | 运行时工作量 | 上界 |
|---|---|---|---|
| `list` | 键集 SELECT `WHERE … collection_id=? AND item_key>? ORDER BY item_key LIMIT ?`，使用 `noa_v3_collection_item` 主键前缀 | 每批 ≤64（有过滤）或 `remaining+1`（无过滤）；单次最多扫描 1000 行 + 1 行前瞻；预算裁剪只在已匹配条目上重新组装响应 | O(maxScan + page) 行，与分区总行数无关（除非未过滤大量跳过后继续） |
| `card` | 1 次主键点读 | 对单条记录顶层字段做排序/装入尝试；字段数受单条记录体量约束 | O(记录字段数) |
| `fields` | 1 次主键点读 | 在已读记录上枚举一层 key/index，排序后按 offset/limit 输出 | O(记录大小 + 字段数 log 字段数) |
| `value` | 1 次主键点读 | 字符串按码点二分找可装入最大切片（每次调用有限次序列化）；对象/数组枚举一层条目后分页 | O(记录大小 + log 码点数) |
| `bootstrap` | manifest 读（mode）+ working 读 + 默认时钟最多 2 次点读/1 条 + noa 存在性点查 + schedules 至多 64 行 + 最近 episode ≤3 + 人格解析 + working 待办 | 不调用 `stateFromComponents` | 常量级小读取 |
| `action_query`（V5 collection） | 同 `list`/item 点读 + manifest mode 点读 | 复用 QUERY-001 引擎 | 同 QUERY-001 有界扫描 |

所有 V5 读路径不写 `noa_v3_*`、不推进 revision/memory_revision/RNG、不产生事件/回执/Action/事务。`readCollectionItem`/`readStateCollectionPage`/读 manifest 均校验行摘要。

## 6. 验收与未包含事项

测试 `tests/noa-v5-akasha-read.test.ts` 覆盖 READ-01..04、条件字段、唯一权威读取面、legacy 世界线不变、bootstrap V5、`action_query` V5 集合适配、工具数 38 与零副作用快照；`npm test` 全量回归见交付报告。

本切片**未包含**（按计划在后续切片）：V5 业务写操作/`state_commit.operations`、V5 世界线拒绝 legacy 写入与 Program 写入、调度 `advance/resolve`（含同事务多个到期项与分时钟暂停）、迁移 dry-run/切换/幂等（含源权威版本校验与重复迁移无残留）、默认 HTML UI、活跃 Action 适配、legacy 世界线 Action/写语义变更。
