# NOA-HOTFIX-001 · Task 0 线上基线同步阻塞报告

状态：**CASE C — 停止发布操作**（未创建 hotfix 分支、未修改源码、未提交、未部署、未接触正式 D1/MCP）

时间：2026-12-05 15:16 GMT+8
仓库：`D:/CODE/noa-library`

---

## 1. Task 0 已核实部分（Git 远端）

| 项目 | 结果 |
| --- | --- |
| 同步前本地 HEAD | `a9f9f137b3ac37501c427cbb8e9b080ff14d138d` |
| `git fetch --all --prune` 后 `origin/main` | `a9f9f137b3ac37501c427cbb8e9b080ff14d138d` |
| 本地 `main` vs `origin/main` | 分叉 `0 / 0`，完全一致 |
| 工作区 | 干净，无 stash、无未提交、无未跟踪源码改动 |
| 只读保护 ref | `refs/backup/pre-release-20261204/*` 仍在 |
| 新出现的远端分支 | `origin/fix/noa-r1550-direct-v3` = `5c034011…`（领先 main 3）；`origin/fix/noa-release-002b` = `401ef73d…`（领先 main 2） |
| 上述两分支是否合并 main | **否**，均不在 `main` 祖先链 |
| 发布分支 `feature/v2.2.4-storage-reliability` | `9d18b26…`，已是 `main` 祖先 |
| 正式发布提交 `a9f9f13` 是否合并 main | 是，即 main HEAD |

两分支新增内容涉及 `production-maintenance.js`、`production-schema.js`、`v2-backup.js`、`0002_v3_maintenance.sql` 等，文档 `docs/noa-release-002b-maintenance.md` 明确写有「正式库继续 HOLD。此候选仅可用于独立 QA」——因此**不能**据此推断其为线上部署基线。

## 2. Task 0 无法核实部分（生产基线）

以下每一项都在授权范围内被明确要求，但仓库、工作区、环境、连接器、知识源与全部会话记录中均不存在：

| 必需事实 | 证据状态 |
| --- | --- |
| 当前正式 Site / 部署版本 / 实际部署 commit | **无**：所有远端分支树中只有 `reports/noa-infra-003-isolated-sites-deployment-report.md` 的「实际部署 HEAD：无（未部署）」与 `noa-release-001-final-sites-deployment-handover.md` 中**未勾选**的核对项；无部署回执文件 |
| Worker 产物 SHA-256 | **无**：仅有 W 本地重建值 `f4995eeb…`，非托管部署产物 |
| 正式 MCP endpoint URL | **无**：仅有 `noa.example` / `noa.local` 占位符，无真实地址 |
| Authority 指针 / 冻结状态 / generation | **无**：无法查询，仅历史文档记载旧基线 `frozen=1` |
| SAVE-481 revision / Memory revision / RNG cursor | **无**：无生产读取途径；用户提供的 1550→1667 / 876→948 / 657→702 属隔离 UAT 数据，不能当作正式值 |
| 正式 Persona schema / revision / 集合摘要 | **无**：同上 |
| 正式上线提交是否已全部合并 main | **无法判定**：线上 commit 未知；仅能确认 `a9f9f13` 在 main，而 main 之外还有 2 个未合并的维护分支 |
| 工作区是否落后于线上 | **无法判定**：线上 commit 未知 |

已尝试且失败/无结果的来源：
- `git fetch --all --prune` + 全远端分支树搜索（receipt / deploy / handoff / SHA）
- 环境变量、`.env.example`、wrangler 配置、GitHub Actions workflow（仅 runtime executor，无部署记录）
- 已连接连接器：仅 GitHub；无 Cloudflare、无 NOA 生产 MCP 连接器
- WorkBuddy 知识库 / 历史会话检索 / 全部本地 `*.jsonl` 会话记录：只有占位 endpoint，无真实部署信息
- 本地 `deploy/`：仅含测试产物与 R1550 离线恢复数据，非生产回执

结论：**实际线上源码与部署基线无法确认**。按 Task 0 情况 C，停止发布操作，不得猜测线上版本。

## 3. Task 1 只读审计（已完成，可直接复用）

虽被 Task 0 阻断，仍完成了不改变任何文件的源码审计，供解除阻塞后立即实施：

### 根因
`campaign_create` 在整个仓库中**零出现**——既未注册、未分发，也无任何后端实现。正式创建只有两个死路：
- `qa_create`：隔离合成 QA，`qa-v2.js:3-16` 固定 seed 481 / `wl-qa` / 独立 owner 命名空间，V2 后端，`worker.js:117` 在 V3 下直接拒绝；
- `campaign_import` / admin `import`：硬编码 SAVE-481 的 V2 导入，`worker.js:116` 在 V3 下拒绝。

V3 存储内核已具备全部原语，缺的只是接口暴露 + 业务校验 + 一个适配器。

### 最小修改集（5 个文件，无 schema/迁移变更）
1. `apps/sites/src/storage-v3.js` — 在 `campaignListV3`（约 2413）旁新增导出 `campaignCreateV3(db, owner, input)`：
   - 拒绝 `isQaId(campaignId)` 与 `wl-qa`；
   - `priorTx(scopedTxKey(...))` + `assertSameFingerprint` 实现幂等重放，返回 `{...stored.result, duplicate:true}`；
   - `noa_v3_revision` 行或 manifest 已存在则 `campaign_exists`，绝不覆盖；
   - 在**单个 `db.batch`** 内写 manifest doc、working doc、`writeStateDiffToComponents` 初始空状态、**不初始化 RNG**（`rng:null`、`revision:0`，由后续显式 `runtime_init {expectedRevision:0}` 初始化）、`noa_v3_revision` 行、`noa_v3_cas_guard` 版本递增、`noa_v3_tx` 回执；
   - **不写** `active`、`persona`、`persona:<campaign>`、`noa_authority_pointer`、`head.migration`。
2. `apps/sites/src/worker.js` — 导入 `campaignCreateV3`；非 V3 时拒绝；在 V3 分支 `campaign_list` 后加分发：`if (name==='campaign_create') { const result=await campaignCreateV3(env.DB,vaultOwner,args); return result.ok?ok(withRelease(result.data)):result; }`
3. `apps/sites/src/authority-matrix.js` — 新增 `campaign_create: { access:'write', backend:'v3-campaign', status:'adapted', scope:'admin', revision:'none', idempotency:'required' }`
4. `apps/sites/src/tools.js` — 在 `definitions` 新增 `campaign_create` 定义：
   ```js
   campaign_create: ['创建正式 V3 Campaign（空世界线；绑定全局 Persona，不初始化随机流）。',
     { campaignId:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,64}$'},
       worldlineId:{type:'string',pattern:'^wl-[a-zA-Z0-9_-]{1,64}$'},
       title:{type:'string'},
       worldId:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,64}$'},
       idempotencyKey:{type:'string',pattern:'^[a-zA-Z0-9_.:-]{4,128}$'} },
     ['campaignId','worldlineId','title','idempotencyKey'], null]
   ```
5. `packages/core/tool-protocol.ts` — 将 `'campaign_create'` 加入 `PRODUCTION_ONLY_TOOLS`。

### 关键语义确认
- `campaignListV3` 以 `noa_v3_revision` 中 `campaign_id` 枚举，新 Campaign 写入后自动可见（`storage-v3.js:2413-2423`）。
- `scope_not_found` 来自 `resolveV3Scope`（`storage-v3.js:1023-1035`）对 `noa_v3_revision` 主键的探测；写入该行后新 scope 自然可解析。
- 全局 Persona 按引用绑定：`personaLoadV3` 对任意 `campaignId` 读取单一全局 `persona` doc，无 binding 时返回 `binding:null`（`storage-v3.js:2176-2179, 2194-2195`），无需也不得复制任何人格/羁绊/物品/画像。
- 不得复用 `formal.js:137-147` 的 `campaignPersonas` 复制反模式。
- 权威指针冻结状态下所有 V3 写入（含本工具）会被 `worker.js:158-159` 拒绝；热修复须在确认线上已解冻后执行，或由 NOA 明示解冻策略。

## 4. 解除阻塞所需信息（请提供任一组）

1. **正式 MCP endpoint URL + 可用凭据**，用于只读查询 `tools/list`、`campaign_list`、Authority/frozen/generation、SAVE-481 revision/Memory/RNG、Persona schema/revision/集合摘要；
2. **实际部署回执**，至少含：正式 Site 名、部署 commit SHA、Worker 产物 SHA-256、部署时间、环境标签；
3. 若线上部署 commit 与 `origin/main@a9f9f13` 不同，请给出该 commit SHA 及所在分支，以便从真实基线创建 `hotfix/campaign-create`。

收到上述信息后，我将按 Task 0 情况 A/B 选定基线，继续执行 Task 2–5（含专项回归、线上最小冒烟与 main 回合并），无需重新审计 V3。

## 5. 本轮未发生的操作

- 未创建任何分支、未修改源码、未提交、未推送、未 force push；
- 未部署、未构建生产产物、未连接/操作正式 D1、未调用正式 MCP；
- 未迁移、未解冻、未切流、未导入归档、未创建任何 Campaign；
- 工作区源码保持干净（`## main`，无源码差异）；唯一新增文件为本报告（未跟踪），未提交、未推送。
