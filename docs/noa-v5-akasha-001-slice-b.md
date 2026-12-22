# NOA-V5-AKASHA-001 · Slice B 写协议与调度

Slice B 在 Slice A 的只读闭环之上补齐 **V5 局部事务写** 与 **多维时间调度**，保持工具数 38、不新增表/框架/后台服务。正式剧情、存档、生产环境与 `main` 均未改动。

## 1. 写入口

`state_commit` 与 `event_commit` 的 `operations` 是 V5 启用世界线唯一的业务写入面。

```json
{
  "campaignId": "demo", "worldlineId": "wl-main",
  "expectedRevision": 293, "idempotencyKey": "turn-294",
  "operations": [
    { "op": "set", "section": "actors", "id": "actor.subaru", "path": "/equipment/weapon", "value": "村好剑" },
    { "op": "append", "section": "actors", "id": "actor.subaru", "path": "/goals", "value": "继续训练" }
  ]
}
```

- `state_commit` 的 `changes` 与 `operations` 互斥且至少提供其一；`event_commit` 可把 `operations` 与 `episodes/entities/relations/pendingEvents` 同批提交。
- 请求 fingerprint 覆盖完整 `operations`（含顺序）。同键同载荷返回原回执并标记 `duplicate:true`；同键异载荷返回 `idempotency_conflict`。
- V5 世界线拒绝 legacy `statePatch/changes`（`v5_operations_required`）；未启用 V5 的世界线拒绝 `operations`（`invalid_arguments`）。未适配的 Action Program 在 V5 世界线整体受 fence（`v5_action_adaptation_required`）。

## 2. 操作表

| op | 字段 | 语义 |
|---|---|---|
| `create` | `section, id?, value` | 新建记录；`noa` 单例无 id；三张富卡要求 `id/name`；时钟要求 `now/unit`；调度要求 `clockId/ownerRef/dueAt/status` |
| `set` | `section,id,path,value` | JSON Pointer 定点写入；父容器必须已存在；禁止 `path:""` 整卡覆盖 |
| `unset` | `section,id,path` | 删除明确字段；区别于 `set null` |
| `append` | `section,id,path,value` | 目标必须是已有数组或字符串；不隐式创建容器 |
| `delete` | `section,id` | 删除记录；`noa` 不可删；存在入站核心引用时拒绝（`referenced_record`） |
| `advance` | `clockId,ticks` | 推进指定时钟；遇到最早到期时刻即停，不越过未决项 |
| `resolve` | `id,outcome,nextDueAt?` | 仅 `pending` 可解析；`resolved`/`cancelled`；周期项可显式指定下期 |

全部操作先对已分离的状态副本顺序求值，再对**最终状态**校验核心引用，全部通过才进入同一个 `db.batch`。任一失败零写入、零 RNG、零 revision、零回执。

### 限制与拒绝

- 单次 ≤64 操作；单值 JSON ≤64 KiB；路径深度 ≤8 / 长度 ≤512 字符。
- 保护字段：`id/worldlineId/campaignId/revision/updatedAt/rng/memoryRevision/_*`；`clocks/*/now` 只能由 `advance` 修改；`schedules/*/{clockId,ownerRef,dueAt,recurrence,status,lastHandledAt}` 只能由 `create/advance/resolve` 修改。
- 路径拒绝 `__proto__/prototype/constructor`；拒绝非法 `~` 转义。
- 核心引用：Actor 的 `fatherId/motherId/location.spaceId/affiliations[*].factionId`，Faction 的 `parentId/leaderIds/headquartersId/territoryIds`，Space 的 `parentId/clockId`，Schedule 的 `clockId/ownerRef`。拒绝悬空引用、自引用、祖先环、跨线 ID 和歧义 ownerRef。
- `conditions` 是三张富卡上的普通状态字段，仅做发现/分片/写入；**没有效果引擎**。

## 3. 时间与调度

- `clocks/{id}` 与 `schedules/{id}` 存于 `noa_v3_collection_item` 的 `v5:clocks`/`v5:schedules`；无墙钟、无定时器、无后台服务。
- `advance` 计算 `now+ticks`，按 `(dueAt, UTF-8 字节序 id)` 找到最早到期项；同刻**全部**转 `pending`，`clock.now` 停在 `dueAt`，返回 `reachedAt/remainingTicks/pending`；不替业务做胜负、政治或情感裁决。
- 已存在 `pending` 或逾期 `scheduled` 时，`advance` 不移动时钟，返回待决集合。
- `resolve`:
  - `cancelled` 为终态；无 `recurrence` 的 `resolved` 亦为终态。
  - 有 `recurrence` 时下期 `dueAt = 本次 dueAt + recurrence`（不依赖处理时刻）；若该值 ≤ 当前 `clock.now`，必须显式提供 `nextDueAt`，否则 `schedule_backlog_requires_explicit_next`，不自动补期。
- `working.pendingEvents` 不被调度器使用，也不双写。`session_bootstrap` 的 `waitingOn` 是只读派生投影，逐项标 `source:'working'|'schedules'`；`pendingSchedules` 保持 Slice A 语义。

## 4. 事务与响应

复用 `commitEventV3`：authority fence、scope CAS、head/revision、幂等键、事件、回执、状态差异写与 `state_hash` 位于同一 `db.batch`；单次有效提交只推进世界线 revision 一次。V5 操作不触碰 RNG；记忆行按既有规则推进 `memoryRevision`。

响应在既有字段上新增：

```json
{
  "previousRevision": 293, "revision": 294,
  "v5": {
    "changed": [{ "section": "actors", "id": "actor.subaru", "op": "set", "paths": ["/equipment/weapon"] }],
    "scheduleProgress": [{ "clockId": "main", "requestedTicks": 10, "reachedTicks": 10, "remainingTicks": 0, "reachedAt": 303, "pending": [] }]
  }
}
```

## 5. 附加护栏

- checkpoint 与当前世界线的 V5 模式不一致时拒绝恢复（`v5_checkpoint_mode_mismatch`），避免迁移前 checkpoint 覆盖 V5 分区。
- 归档/恢复、世界线分叉、规范哈希继续通过 `state.v5` 参与，无需新的恢复格式。
- 工具列表仍为 38；`state_read` 的 Slice A 只读协议与验收结果不变。
