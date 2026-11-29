# NOA-ADAPT-002 · Persona 历史迁移契约（有界读取返修）

本文件只定义 Persona 历史进入独立 collection 的契约与其兼容性限制。本轮没有执行任何迁移，没有解冻或修改正式 V3、旧 V2、DEMO、正式存档或 Hosted 数据；所有验证均在临时隔离 SQLite 副本或本地 R1550 只读备份证据上进行。

## 1. 权威存储位置

| 历史类型 | `campaign_id` | `worldline_id` | `collection_id` | 页面工具 |
| --- | --- | --- | --- | --- |
| ledger / inventory | `persona` | `persona.id` | `ledger` | `persona_load(part='inventory')` |
| memory episodes | `persona` | `persona.id` | `episodes` | `persona_load(part='episodes')` |
| artifacts | `persona` | `persona.id` | `artifacts` | `persona_load(part='artifacts')`，精确项用 `part='artifact', artifactId=...` |

表为 `noa_v3_collection_item`；权威 Persona 文档 `noa_v3_doc(family='persona')` 只保存 Mandatory/Optional Core 与引用，不再作为历史分页来源。

## 2. Key 与游标契约

- 顺序型历史（ledger / episodes）的 `item_key` 使用 16 位零填充十进制序号，例如 `0000000000000042`。这保证字典序与数字序一致，可直接走复合主键 `(owner_id, campaign_id, worldline_id, collection_id, item_key)` 的范围扫描，无需 `CAST(...)`，也无需临时排序。
- artifact 的 `item_key` 等于稳定 `artifactId`；精确读取是主键等值查询。
- 分页 SQL 形态：`SELECT item_key,body,digest,revision FROM noa_v3_collection_item WHERE owner_id=? AND campaign_id=? AND worldline_id=? AND collection_id=? AND item_key>? ORDER BY item_key LIMIT ?`。请求 `limit+1` 项，返回 `limit` 项并以最后一项 key 生成 `h1.*` 不透明游标；游标绑定 `personaId` 与 `kind`，跨域/跨分片复用返回 `stale_cursor`。
- 不执行 `COUNT(*)`。默认 core 只对三种历史各做一次 `LIMIT 1` 探针，返回 `nonEmpty` 与 `hasMore` 语义所需的存在性，不返回精确 `total`。若未来确实需要精确 `total`，必须新增由同一 `db.batch` 事务维护的 O(1) counter 表，并明确插入/删除/恢复的增减语义；在此之前 `total: null`。

## 3. 旧格式（legacy inline）标记

以下任一非空内容仍残留在 Persona 文档中时，视为未迁移旧格式：

- `persona.ledger` / `persona.parts.inventory` / `persona.inventory`
- `persona.memory.episodes`
- `persona.parts.artifacts` / `persona.artifacts`

行为：

- 默认 `persona_load` 返回 `history.mode='legacy-inline'`、`history.bounded=false` 与 `history.legacyInline=[...]`，不宣称有界。
- 历史分页请求返回 `legacy_inline_history`，并指向本契约；不再把 inline 数组全量加载后 `slice` 当作有界分页，也不返回被截断的 inline 片段。
- 非空但未填充为 16 位数字的顺序型 collection key 视为旧 key 格式；必须在隔离副本中重排键后再验证，不得在生产路径用 `CAST` 全集合排序补偿。

## 4. 迁移流程（仅隔离副本）

1. 复制目标数据库或归档到临时目录；确认副本与任何正式/Hosted 写入路径隔离。
2. 读取权威 Persona 文档，逐类把 inline 数组写成上述 collection 行；顺序型键从 0 起零填充，artifact 键使用 `artifactId`；每行计算 digest。
3. 用本契约的页面 SQL 在副本中顺序遍历所有迁移行，校验 key 唯一、body 可解码、sourceRef 可追踪。
4. 全部校验通过后，只在副本中清除对应 inline 数组并更新文档 digest；再次运行默认 core 与历史分页校验。
5. 校验完成即丢弃副本。本轮未执行步骤 1–5 的任何生产/Hosted 实例操作。

## 5. Artifact 读取边界

- `part='artifacts'` 返回资产引用列表；每条只含 `artifactId`、`sha256`、`mediaType`、`kind`、`filename`、`bytes`、`storage.adapter/key`、`sourceRef` 与 `resolveTool`。不包含 `content`、`base64` 或任何默认展开的大资产内容。
- `part='artifact', artifactId=...` 是主键精确读取；缺失返回 `unsupported_section`，未知 `op` 或 `includeContent=true` 返回 `unsupported_operation`。
- 无法迁移的旧 inline artifact 数据按第 3 节标记，且明确不提供有界分页。

## 6. 成本口径

- `read.returned`：返回给调用者的条目数。
- `read.sqlRows`：SQL 实际物化并由适配器计数的行数（分页时为 `limit+1` 以内）。
- `budget.rowsRead`：适配器材料化行数，字段名保留兼容；`budget.rowsReadBasis` 明确它不是数据库扫描量。
- 数据库实际扫描成本（Hosted D1 `rows_read`、CPU、P50/P95）本地不可测，一律标记 `NOT VERIFIED`；本轮只通过 `EXPLAIN QUERY PLAN` 证明页面 SQL 使用主键范围且无全集合排序。
