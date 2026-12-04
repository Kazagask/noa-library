# NOA-UAT-001 — RPG 功能验收第一轮集中整改

状态：**P0 已完成并通过真实 MCP 端到端验证；P1 读取缺陷已整改；复杂业务建模问题已归因记录。本地候选与证据已提交，待 NOA 审阅后交 Sites 部署进入 UAT Round 02。**

## 1. 基线与候选

- 当前部署基线：`4075ba0b6d1611bff30875deb12185b03958ce7b`
- UAT-001 实现候选：`b0698b3fcc62f2ce9687f3f2861c2a516741c63d`
- 独立证据提交：本提交（`docs: publish NOA-UAT-001 functional remediation evidence`）
- 源码清单文件数：172
- 源码清单根哈希：`288abb6af6501ed101a974b923317a61c1a34010fb3a1fea97b4af1cf052fd39`

## 2. P0：隔离实例解冻入口

### 2.1 变更

新增 MCP 工具 `recovery_unfreeze`，复用现有 owner 认证体系与 `storage-v3.js` 的 `unfreezeAuthority()`。

变更文件：

- `packages/core/mcp-registry.ts`
- `apps/sites/src/authority-matrix.js`
- `apps/sites/src/recovery-batch.js`
- `apps/sites/scripts/smoke.mjs`

没有新增 Secret，没有新增 HTTP 管理路由，没有把该操作加入 `/api/maintenance` 的 machine op 集合，也没有复用 `recovery_finalize`。

### 2.2 实际调用契约

发现：

```json
{
  "jsonrpc": "2.0",
  "method": "tools/list",
  "params": {}
}
```

调用：

```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "recovery_unfreeze",
    "arguments": {}
  }
}
```

HTTP：`POST /mcp`

身份头：

```text
oai-authenticated-user-id: <NOA_REPAIR_OWNER>
```

Schema：

```text
inputSchema.type = object
inputSchema.properties = {}
inputSchema.required = []
inputSchema.additionalProperties = false
annotations.readOnlyHint = false
```

成功返回核心字段：

```text
ok=true
data.target='v3'
data.frozen=false
data.phase='smoke'
data.startedAt=<smoke 标记时间>
data.authority={target:'v3', frozen:0, generation:<权威 generation>}
data.sessionId=<finalized 恢复会话>
data.generation=<与权威一致的 generation>
data.duplicate=false
```

重复调用不产生业务副作用：

```text
ok=true
data.duplicate=true
data.startedAt=<与首次完全相同>
```

失败关闭：

- 非 `NOA_REPAIR_OWNER` 认证身份：`forbidden`
- 非 `NOA_RECOVERY_MODE=isolated` 或缺失 `NOA_RECOVERY_OWNER`：`recovery_not_allowed`
- 无 finalized 恢复会话：`recovery_not_finalized`
- 权威不是 V3：`authority_not_v3`
- generation 缺失：`recovery_generation_missing`
- pointer generation 与恢复 generation 不一致：`recovery_generation_mismatch`
- 已解冻但 smoke 标记缺失：`authority_smoke_missing`
- machine route 调用：`machine_op_not_allowed`

### 2.3 验证范围

- `tests/noa-uat-001-rpg-functional-remediation.test.ts` 通过真实 Worker `tools/list` / `tools/call` 验证发现、鉴权、generation、finalized、重复调用与 machine 边界。
- `tests/noa-infra-003.test.ts` 在 Miniflare workerd + 真实 R1550 产物上完成：
  - `recovery_finalize` → `frozen=1`
  - 冻结写入被拒
  - 通过 MCP `recovery_unfreeze` 解冻
  - 重复调用 duplicate
  - 真实 Checkpoint/事件写入与 RNG 写入成功
- 实际托管 ChatGPT 连接器的 schema 刷新仍由 Sites 执行；本地已证明 Worker `tools/list` 返回正确契约，若连接器仍显示旧参数，属于缓存/注册问题，不应反向修改正确业务源码。

## 3. P1：读取适配整改

### 3.1 UAT-002 角色集合与 party

根因：

- `state-access.js` 将 `actors` / `party` 映射到不存在的 `state/actors` component。
- R1550 恢复后真实形态为 `wl-main:state:actors` collection（`SAVE-481` 下 2 条：`MEDUSA`、`xiao_yan`）以及 working 文档中的 `party` 对象。

处理：

- `actors` 改为 collection 源，支持 keyset 分页。
- `party` 改为 working 源。
- 新增 `itemKey` / `entityId` 对象局部读取，支持按角色 ID 读取。
- 集合大对象在超出预算时返回有界标量摘要，避免 148 KB 全量 actor 进入 4 KB 响应；局部属性通过 `paths` 精确读取。
- `state_read` Schema 新增 `itemKey` 与 `entityId`。

### 3.2 UAT-003 精细字段投影

根因：

- `projectStatePaths()` 仅做顶层 `Object.hasOwn`，无法表达 `actors.xiao_yan.realm.stage`、`party.members.0.name` 等嵌套读取。

处理：

- 增加有界点号/数组下标路径遍历：
  - 每路径最多 8 段，最多 32 条路径。
  - 逐段只走 own property，拒绝 `__proto__` / `prototype` / `constructor`。
  - 缺失路径仍返回 `invalid_arguments` 与 `details.missing`。
- 当使用 `itemKey` 读取单个对象时，`paths` 相对该对象解析。
- 新增通用 `extension` section，可直接读取 `state/extension` 中的 skills/research 等嵌套对象，不硬编码斗破结构。
- 未扩大任何读取预算；仍由 `finalizeBudget` 统一裁决。

### 3.3 UAT-005 工作记忆分片

根因：

- `state-access.js` 的 `readDocBody()` 直接 `JSON.parse(row.body)`。
- R1550 真实 working 文档 `body=''`，内容存放在 36 个 `noa_v3_doc_chunk` 行中；解析空串抛 `SyntaxError`，被 Worker 包装为 `service_error`。

处理：

- `readDocBody()` 改为 chunk-aware：空 body 时按 ordinal 拼接 base64 分片，并用 `hashText` 校验 digest。
- 文档损坏返回结构化 `state_corrupt`，不再泄漏为 `service_error`。
- `scene`、`pendingEvents`、`pendingHistory` 均为同一路径，一并修复。
- `pendingEvents`（266 条）与 `pendingHistory`（65 条）改为按字节预算的确定性分页，返回 `nextCursor`，不修改待办状态或事件调度逻辑。

## 4. UAT-004 技能与科研归因

调查顺序与结论：

1. 原始 R1550 备份确实包含大量技能/科研结构化记录，恢复 Manifest 也包含 `state/extension/business/research` 白名单。
2. 恢复后 V3 权威中，技能与科研位于 `noa_v3_component` 的 `state/extension` 组件（约 324 KB），包含 `business.skills`（14 项）与 `business.research.projects`。
3. 没有 skills/research 专属 collection 或 memory index。
4. 原 `state_read` 没有 skills/research/extension section，且旧 `projectStatePaths` 无法下钻嵌套字段。
5. `sourceState.*` 与 `business.*`、checkpoint/events 与当前状态存在历史/当前语义差异。

明确归因：

- 不是数据缺失：R1550 恢复快照与 V3 `state/extension` 均包含结构化数据。
- 是数据存在但不可查询：数据集中在 324 KB 扩展组件，原查询契约无法在 4 KB 预算内下钻。
- 是查询契约不支持：原 section 表与投影器不支持嵌套路径。
- 存在历史与当前语义不一致：`sourceState` 与 `business` 不可无条件互相覆盖；本轮未据历史摘要重建当前数值。

本轮仅做通用整改：新增 `extension` section 与嵌套路径读取。阶段、预算、到期时间等字段若目前只存在于历史 Episode，需 NOA 业务确认后再做最小补齐方案，未硬编码斗破技能/科研结构。

## 5. UAT-007 MCP Schema 发现

- `persona_load` 的 `part`、`cursor`、`limit`、`personaId`：服务端已实现，Schema 已声明，非本地缺陷。
- `memory_recall` 的字符串版本化 cursor：服务端接受 `recall-v1` 与旧数值 cursor，Schema 为 `['integer','string']`，已声明。
- `state_read` 细粒度参数：本轮新增 `itemKey`、`entityId`；`section`、`paths`、`fields`、`cursor`、`limit` 已存在。
- `memory_traverse` 后续分页：服务端当前只有 `truncated` 标记，没有可恢复 cursor/limit；**未做 schema-only 虚假声明**。该能力待独立设计后再补。
- 若托管 tools/list 仍返回旧参数，需 Sites 捕获真实响应并刷新 ChatGPT connector 注册/缓存；不应反复修改正确的业务源码。

## 6. P2 记录

- UAT-001 聊天群：真实历史检索已恢复两个群；完整成员注册表、群组索引及认知权限留待后续集中验证。证据见 `docs/noa-adapt-002-phase-d-history-inventory.md`。
- UAT-008 人格兼容字段：`resolveEffectivePersona()` 以全局 V3 Persona 为唯一权威源，Campaign Binding 仅作 campaign context；兼容 `version` 不覆盖 `revision`。本轮未重跑人格迁移，未改动羁绊、个人物品与授权历史。

## 7. 变更文件

- `packages/core/mcp-registry.ts`
- `apps/sites/src/authority-matrix.js`
- `apps/sites/src/recovery-batch.js`
- `apps/sites/src/state-access.js`
- `apps/sites/src/storage-v3.js`
- `apps/sites/scripts/smoke.mjs`
- `tests/noa-infra-003.test.ts`
- `tests/noa-uat-001-rpg-functional-remediation.test.ts`

## 8. 测试与 Gate

针对性测试：

- `tests/noa-uat-001-rpg-functional-remediation.test.ts`：4/4
- `tests/noa-infra-003.test.ts`：21/21，含真实 R1550 workerd D1 端到端
- `tests/v223.test.ts`
- `tests/noa-adapt-002-phase-c-task1-protocol.test.ts`
- `tests/noa-adapt-002-phase-c-task2-state-access.test.ts`
- `tests/noa-adapt-003-hosted-mcp-persona.test.ts`
- `tests/noa-adapt-002-persona-bounded-amendments.test.ts`
- `tests/noa-adapt-004-persona-authority.test.ts`
- `tests/noa-infra-006a-maintenance-owner-scope.test.ts`

以上针对性回归全部通过。

最终完整门禁仅执行一次：

```bash
NOA_GATE_TIMEOUT_MS=900000 NOA_GATE_COMMIT=b0698b3fcc62f2ce9687f3f2861c2a516741c63d node scripts/test-gate.mjs
```

结果：

```json
{
  "ok": true,
  "checks": {
    "tests": true,
    "skipped": true,
    "worktreeClean": true,
    "commitMatch": true,
    "smoke": true,
    "build": true,
    "boundary": true,
    "typecheck": true
  },
  "tests": { "pass": 249, "fail": 0, "skipped": 0 },
  "commit": "b0698b3fcc62f2ce9687f3f2861c2a516741c63d",
  "worktreeDirty": false
}
```

## 9. 尚未解决的问题

1. `memory_traverse` 可恢复分页：服务端未实现，未做虚假 Schema 声明；留待独立设计。
2. 技能/科研当前态建模：结构化数据存在但集中在 `state/extension`；阶段/预算/到期时间等字段可能只在历史 Episode。需 NOA 业务确认后再决定是否为当前态建立通用索引，不在本轮硬编码重建。
3. 托管 ChatGPT connector 缓存/注册：需 Sites 在部署后捕获真实 `tools/list` 并刷新；本地 Worker 契约已正确。
4. 聊天群成员注册表与认知权限：P2，留待 Round 02 集中验证。

## 10. 边界

未重新导入 R1550，未接触原正式 V2 图书馆，未改变恢复 Manifest，未重置 RNG，未修改正式人格迁移记录，未自行修改剧情/角色属性/资源/科研进度，未切流。

本轮未推送远端；候选与证据仅本地提交，等待 NOA 授权或明确交付指令。
