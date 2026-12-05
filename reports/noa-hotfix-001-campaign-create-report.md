# NOA-HOTFIX-001 · 正式 Campaign 创建能力补齐报告

角色边界：W 完成源码修复、专项测试、完整回归、提交与可复现构建证据；正式部署由 Sites 执行；真实 MCP 业务验收由 NOA 执行；main 回合并待验收通过后完成。

本文件已按 Task 3 独立复核裁决（PASS WITH AMENDMENTS）更新：P0 Campaign 级并发唯一性、P1 真实事务中途失败验收、RNG 权威保护补证均已完成，未扩大整改范围。

---

## 1. Task 0 线上与 Git 同步结果（最终裁决已 PASS）

| 项目 | 值 |
| --- | --- |
| 热修复基线分支 | `fix/noa-r1550-direct-v3` |
| 热修复基线 commit | `5c034011ec641b497367c809af5162f1dde652c7` |
| 正式部署 commit | `4c1b1aa2f0d870248672f10df84992d3262fefbb` |
| 两 commit Git tree 一致性 | Sites 已确认完整一致；本环境无法独立复算（部署 commit 远端不可达），按裁决接受 |
| 正式发布包 Worker SHA-256 | `926ce38d54977d18832ad17f9fd3445e6b0b55ee7d867cac9a9e6013e2c04` |
| 裁决说明 | 实际发布源码重建结果与原始发布包逐字节一致；Sites 不支持运行时字节回读，不再追查 |

正式生产基线（NOA 提供，W 未接触）：
- Site：原 NOA Library；Sites v13；配置 revision 7；Deployment `appgdep_6b124e7f808c8191b80df216f2e04c3b`
- Authority：V3 / `frozen=0`；Generation `ba43bdea-8afa-4965-b083-905c590f14ff`
- SAVE-481：State revision `1550`，Memory revision `876`，RNG seed `1581654255`，cursor `657`
- Persona：V2 / revision `2`，应用层哈希 `959e9bc16f4244704890eddc2f857265bc2a9a5e54951da10e8ad2dcd8300f2e`
- INFRA-001 为独立 UAT，不与正式生产混用数据、回执或 Authority

## 2. 分支选择依据

从 `5c034011…` 创建 `hotfix/campaign-create`，**未**从 `main` 创建。该基线包含已正式上线的三个维护/兼容性提交，全部已确认在热修复 HEAD 祖先链中：
- `bac36e652c4237bb15df2eec3617dd154bff80ec` — Fence production authority maintenance transactions
- `401ef73d4ea9fd935fac26fcc616fcebc9223adb` — Verify exact V2 head when restoring QA backups
- `5c034011ec641b497367c809af5162f1dde652c7` — Support authorized legacy RNG calls after V3 cutover

## 3. 根因与最小修改范围

根因：`campaign_create` 在全仓库零出现，既未注册也未实现。正式创建只有两个在 V3 下被拒的 V2 死路——隔离合成 `qa_create` 与硬编码 SAVE-481 的 `campaign_import`。

修改文件（源码 6 个 + 测试 1 个）：
1. `apps/sites/src/storage-v3.js` — 新增 `campaignCreateV3(db, owner, input)`：单 D1 批次原子写 manifest/working/组件/revision/head CAS/回执；拒绝 QA 与已存在 Campaign；`rng:null`、不写 `active`/`persona`/authority；CAS 冲突映射 `concurrent_write`，并发 PK 冲突映射 `campaign_exists`。
2. `apps/sites/src/worker.js` — 导入与 V3 分发；非 V3 / QA / 未授权显式拒绝。
3. `apps/sites/src/authority-matrix.js` — 新增 `campaign_create` 写权限矩阵项（admin scope）。
4. `apps/sites/src/tools.js` — 新增 `campaign_create` 工具定义与严格 Schema。
5. `packages/core/tool-protocol.ts` — 加入 `PRODUCTION_ONLY_TOOLS`。
6. `apps/sites/src/vault.js` — 将既有的 `rng:null` 校验放宽从 `doupo` 特例推广到所有世界：新建 Campaign 在显式 `runtime_init` 之前 RNG 未初始化属于合法状态；仅用于校验占位，**不改写实际状态、不消耗随机数**。
7. `tests/noa-hotfix-001-campaign-create.test.ts` — 新增专项测试；Task 3 整改后共 11 项。

### Task 3 独立复核整改（裁决 PASS WITH AMENDMENTS）

- **P0 Campaign 级并发唯一性**：`campaignCreateV3` 原先在读取 head 之前检查 Campaign 是否存在，存在 TOCTOU 窗口。现将「该 Campaign 不存在」断言并入现有 `noa_v3_cas_guard` 所在的同一个 D1 batch：head.version 匹配 + `noa_v3_revision` 无该 Campaign + `noa_v3_doc` 无 `*:<campaignId>:*` 分片 + 组件/索引/集合无该 Campaign 数据，全部同时成立才允许写入。批次内冲突由 CAS guard 的 `CHECK(success=1)` 拒绝；失败后按 revision 是否存在映射为 `campaign_exists` 或 `concurrent_write`。未新增表、未执行 schema migration。
- **P1 真实事务中途失败**：专项测试改用真实 SQLite batch，通过 `noa_v3_component` 上的临时 trigger 在前 3 个组件写入后、第 4 个 INSERT 时 `RAISE(ABORT)`，并观测到 head 更新、manifest/working、revision 及部分组件 SQL 已实际执行；随后验证全部回滚、幂等键未占用、原键重试成功。
- **RNG 保护补证**：专项测试确认 `rng:null` 仅是新 Campaign 创建时的合法未初始化状态；对已初始化 RNG，普通 `state_commit` / `event_commit` 尝试 `rng:null`、替换 seed 或 `rngCursor` 回退均被既有 `unsupported_state_field` 保护拒绝，seed 与 cursor 不变、revision 不推进。未新增机制。

未新增数据库表、未执行迁移、未扩 Runtime、未引入 V4、未触碰 SAVE-481 数据。

### 最终 MCP Schema

```json
{
  "name": "campaign_create",
  "description": "创建正式 V3 Campaign 及初始世界线。空状态、RNG 未初始化、全局 Persona 按引用绑定；不切换默认 Campaign。",
  "inputSchema": {
    "type": "object",
    "properties": {
      "campaignId": {"type":"string","pattern":"^[a-zA-Z0-9_-]{1,64}$"},
      "worldlineId": {"type":"string","pattern":"^wl-[a-zA-Z0-9_-]{1,64}$"},
      "title": {"type":"string"},
      "worldId": {"type":"string"},
      "idempotencyKey": {"type":"string","pattern":"^[a-zA-Z0-9_.:-]{4,128}$"}
    },
    "required": ["campaignId","worldlineId","title","idempotencyKey"],
    "additionalProperties": false
  },
  "annotations": {"readOnlyHint": false, "idempotentHint": true, "destructiveHint": false}
}
```

`worldId` 可选，缺省取 `campaignId`。回执含 `campaignId`、`worldlineId`、`title`、`worldId`、`revision=1`、`memoryRevision=0`、`rngCursor=null`、`rngInitialized=false`、`receipt`。`revision=1` 是 `bootstrapV3` 读取空白世界线的最低可用值。

## 4. 测试结果

专项测试：`node --test tests/noa-hotfix-001-campaign-create.test.ts` — **12/12 通过**，覆盖：
- 工具注册/Schema/矩阵一致性；
- 创建成功 + `campaign_list` 发现 + `state_read` + `session_bootstrap` + `session_recover`；
- 相同幂等键重放返回原回执且不推进 head；相同键不同请求 `idempotency_conflict`；不同键重复 ID `campaign_exists` 不覆盖；
- RNG 未初始化时 `runtime_execute` 返回 `rng_unavailable`；显式 `runtime_init` 后 `runtime_execute`、`state_commit`、`memory_record`、`event_commit` 全部继续可用；
- 全局 Persona / active / 既有 Campaign 状态哈希不变，跨 Campaign 状态与记忆隔离；
- V2、冻结、QA 作用域、非法参数与未授权调用均正确拒绝；
- 批次中途失败完整回滚且原幂等键可重试；
- 并发不同幂等键创建同一 ID 仅一个成功（另一为 `campaign_exists` 或 `concurrent_write`），无重复世界线。

Task 3 新增/强化专项覆盖：
- P0 可控交错：同 Campaign、不同 Worldline、不同幂等键的两个请求均完成预读取后再提交批次；仅一个成功，失败方的 revision / manifest / working / 组件 / 索引 / 集合 / 回执计数全部为 0；列表只显示获胜世界线，成功回执唯一；获胜方原幂等键重试返回原回执（`duplicate=true`）。
- P0 相同请求并发：相同幂等键并发提交仅一个成功，原键重试取得原成功回执，revision 与回执各仅 1 条。
- P1 真实 SQLite trigger 中途失败：确认部分 SQL 已执行后回滚，head 版本回到原值，全部 Campaign 分片无残留，原幂等键重试成功且非重放。
- RNG 保护：`state_commit` / `event_commit` 的 6 种清空 / 换 seed / 回退 cursor 尝试全部返回 `unsupported_state_field`，RNG 对象逐字段不变。

完整回归：`NOA_GATE_COMMIT=7a14ff0… NOA_GATE_TIMEOUT_MS=1800000 node scripts/test-gate.mjs` — **ok=true，8/8 检查通过，270/270 测试、0 失败、0 跳过**，commit `7a14ff026e808c65ee34619fb5a815485da01420`，`worktreeDirty=false`。最终测试补证未改动生产源码，故不重跑完整 Gate，原 270/270 门禁继续有效。

### 最终测试补证（NOA 发布裁决要求）

1. **精确 TOCTOU 交错**：`pauseBeforeFirstHeadRead` 在请求 B 完成「Campaign 不存在」预检查之后、读取 head 之前挂起；确认此时 revision 表仍无该 Campaign，随后请求 A 完整创建并推进 head 1 个版本；恢复 B，断言 B 读取的 head 等于 A 提交后的最新版本，但仍被写入批次内的 Campaign 唯一性 CAS 断言拒绝（`campaign_exists`），且 `wl-branch` 无任何分片残留，列表仅有 `wl-main`。
2. **变异测试有效性证明**：临时把 `campaignCreateV3` 的 CAS guard 恢复为仅 `head.version` 断言后，同一用例失败（`expected: false / actual: true`，即 B 被错误放行）；恢复后生产源码对锁定提交 `git diff` 为空，工作区文件恢复到补证前状态（工作区 SHA-256 `f26ba56c8ec8e23484fa900cfd9cb16ec2420795bdf6694e4b63d259f92499fb`；Git 按 autocrlf 规范化存储，故 blob 哈希不同属正常），12/12 专项测试再次通过。日志归档：`reports/noa-hotfix-001-toctou-mutation.log`、`reports/noa-hotfix-001-final-specialized-tests.log`。
3. **residue() 修正与正向证明**：原 GLOB `*:<campaign>:<worldline>:*` 要求结尾冒号，无法命中 `manifest:<campaign>:<worldline>` / `working:<campaign>:<worldline>`，导致残留检查恒为 0；已改为 `*:<campaign>:<worldline>*`。并在创建成功用例中新增正向断言：`docs>=2`、`components>0`、`revision=1`、`receipts=1`，证明该辅助函数能真实检测已创建 Campaign 分片。

## 5. 构建与源码哈希

- 热修复源码 commit：`7a14ff026e808c65ee34619fb5a815485da01420`（前序候选 `4e1e77f7b2600bb8a87f8e07024e05bcba5345ab` 已被本次整改取代）
- 源码清单：178 文件，根 SHA-256 `d55cff004551c24839f0957be87d9e723d88270f1ccb24082ca579e841c570c0`
- 从整改后源码显式重建的 Worker：`apps/sites/dist/server/index.js` SHA-256 `3e0595a73a9ad47c93381704a9e884666c6b3eb4510b1ae6815f28a1a4aca719`（663,778 字节）；上一候选产物 `8027096cc4172ace62a5125d2d23b316db9f0248fc4d3f0ccea9860c72c5fba4` 仅作历史对照，不得用于本次部署。
- 说明：Gate 的 build 检查是源码导入图与清单校验（其 `sha256` 即清单根哈希），不生成 bundle；上述 Worker SHA 由 `node scripts/build.mjs` 从整改后源码显式重建得到。基线复现说明：在临时 worktree 从 `5c034011…` 用本环境 esbuild 0.28.2 重建得到 `c81d7aeb2029ba00b0b5eacc79fc245b20c63df26ff4679638e26986fe8d2a4a`，与 Sites 发布的 `926ce38d…` 不一致；按 NOA 裁决接受发布包证据并不再追查。Sites 部署时应以自身构建环境产物为准并记录实际 SHA。
- 最终测试补证只改测试与证据文件，生产源码提交、源码清单根哈希与上述 Worker SHA 均不变；Sites 必须以源码提交 `7a14ff0…` 构建，不得以证据提交替代。

## 6. 发布前后基线对照与线上冒烟

- W 本轮**未部署、未连接正式 MCP、未操作正式 D1、未迁移、未解冻、未切流、未创建任何正式 Campaign**；正式 SAVE-481（1550/876/657）、Authority（V3/frozen=0/generation）、Persona（V2/revision 2/哈希）保持 NOA 给出的基线值。
- 本地专项回归已验证新 Campaign 创建不影响既有 Campaign 状态、全局 Persona、active 指针与跨 Campaign 隔离；生产对照由 Sites 部署前后核验、NOA 独立业务验收完成。
- 线上最小冒烟（待 Sites 部署后由 NOA 执行）：`tools/list` 含 `campaign_create`；以独立新 Campaign（标识 `FADING-STARS`，`wl-main`）实际创建、重放、列表发现、独立读取与恢复；SAVE-481 与 Persona 不变；既有接口无退化。
- 冒烟产生的 Campaign 必须明确标识；不得直接操作 D1 强行清理，后续处置由 NOA 裁决。

## 7. 迁移要求、回滚与交接

- 迁移要求：无新增表、无迁移脚本、无配置变更；复用当前正式 Site、D1 绑定与 MCP endpoint。
- 回滚：Sites 保留当前正式 Worker 产物 `926ce38d54977d18832ad17f9fd3445e6b0b55ee7d867cac9a9e6013e2c04` 与部署 `appgdep_6b124e7f808c8191b80df216f2e04c3b` 信息作为回滚产物；异常时回退该产物，Authority/Persona/存档不回滚。
- 交接：Sites 在下一次部署批准后，从锁定源码 `hotfix/campaign-create@7a14ff0…` 干净检出构建，部署前记录实际 Worker SHA-256、部署回执、配置 revision 与 generation；核对 `tools/list` 暴露及三个已上线维护提交仍在祖先链。请勿使用上一候选产物 `8027096c…`。
- main 合并：待 Sites 部署与 NOA 独立业务验收通过后，再将热修复与正式部署源码回并 main；本轮未合并、未推送 main。

## 8. 状态

- 生产源码锁定提交 `7a14ff026e808c65ee34619fb5a815485da01420` 保持不变；最终补证仅新增测试与证据提交，推送状态见最终交付消息。
- 本轮 W 未接触正式 D1/MCP、未部署、未合并 main；正式 SAVE-481（1550/876/657）、Authority（V3/frozen=0/generation）、Persona（V2/revision 2/哈希）保持 NOA 给出的基线值。
- 待办：Sites 正式部署 + 部署前后基线核验；NOA 真实 MCP 业务验收；验收通过后 main 回并。
