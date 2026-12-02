# Sites Deployment Handoff — NOA INFRA-003 候选版本

- 整理时间：2026-12-01 17:46 GMT+8
- 仓库：`D:\CODE\noa-library`，分支 `feature/noa-infra-001`
- 本地 HEAD / 远端 `origin/feature/noa-infra-001`：`9d4604a5e54392c5ed194ed8404ecbb11e6f4826`（一致）
- 源修复提交：`3b668cecac7fa6dea60e4f66211f196adbb38f99`
- 当前状态：**未部署**。本 Handoff 只整理证据归属与交接缺口，不执行任何托管操作，也不声称部署成功。

---

## 0. 四类证据的总览

| 类别 | 本报告中的含义 | 可否作为本次部署依据 |
| --- | --- | --- |
| 已经实测的事实 | 可从仓库文件、git 历史、本地测试报告复核的本地事实；以及由用户/NOA 在任务指令中明确陈述的托管事实（原文可追溯，但仓库内没有原始托管回执） | 本地事实可用于工程判断；托管事实只能作为历史背景，不能替代本次候选版本的托管证据 |
| 仓库中存在的配置 | 仓库里以占位符、模板或说明文档形式存在的部署契约；不含真实平台标识或凭据 | 只能说明"应如何部署"，不能证明"部署到哪里、已部署什么" |
| 外部 Sites 团队掌握但尚未交付的信息 | 托管实例的真实标识、当前版本、凭据、平台操作入口与原始 QA 回执 | **缺失，无法继续部署** |
| 仍然缺失的部署能力 | 本会话/本仓库目前不具备的部署、查询、验证能力 | **阻塞项** |

---

## 1. 已经实测的事实

### 1.1 本地实测（可由仓库复核）

| 项目 | 事实 | 证据位置 |
| --- | --- | --- |
| 候选版本 | HEAD `9d4604a`，与 `origin/feature/noa-infra-001` 一致；源修复 `3b668ce` 在历史中 | `git log` / `git rev-parse` |
| 源码清单 | `reports/source-manifest.json` 根 SHA-256 `cb491f833cc4f97042d74a5720a57f27922a417602ebe11069c5f2b11449b94d`，164 文件 | `reports/source-manifest.json` |
| 本地门禁 | `reports/local-gate.json`：commit=`3b668ce`，204/204 通过，0 失败、0 跳过；`build`/`boundary`/`typecheck`/`commitMatch` = true；`smoke=false`、`worktreeClean=false` 为既有 Phase D / NOA-ADAPT-002 契约漂移与未跟踪文件 | `reports/local-gate.json` |
| 本地 R1550 恢复演练 | 397 批 / 15,182 行导入；38 段 / 443 项校验通过；本地权威 `target=v3, frozen=1`，generation `b61885ba-02f6-4f0e-aa54-79570d544411` | `deploy/data/r1550-recovery/recovery/verify-report.json`、`load-report.json`、相关测试 |
| 本地校验预算 | 每段 256 行上限、断点续传、CAS 陈旧写入拒绝、独立进程重启、Unicode 排序、key 长度边界等修复均有本地测试覆盖 | `tests/noa-infra-003.test.ts`、`tests/noa-infra-004.test.ts` 与 INFRA-003 系列报告 |
| 认证契约代码级测试 | `2d13ba1` 后本地测试覆盖"网关已消费认证头、Worker 只收到合法机器密钥→放行"、错误/缺失机器密钥→403、伪造 `oai-authenticated-user-id` 不改变 owner | `tests/noa-infra-003.test.ts`、`git show 2d13ba1` |
| 构建产物 | `apps/sites/dist/server/index.js` 存在（548,340 字节，2026-11-30 18:50），为本地构建，未上传 | 文件系统只读检查 |

### 1.2 历史托管事实（用户/NOA 在任务指令中陈述，仓库无原始回执）

这些是**历史**托管事实，可追溯至任务指令原文，但本仓库内没有对应的托管原始报告文件，且它们验证的是当时的提交，**不是当前候选 `9d4604a`**。

| 时间 / 来源 | 事实 | 对应提交 |
| --- | --- | --- |
| 2026-11-29 02:46 用户指令 | "真实托管验收失败，合法双凭据请求返回 403"；要求删除 Worker 侧 `oai-sites-authorization` / `SITES_SERVICE_TOKEN` 二次校验，严格复用"已通过真实环境 7/7 验收的 PoC 契约" | 触发 `2d13ba1` |
| 用户指令陈述的 PoC 契约 | Sites 网关验证 Service Access Token；Worker 只校验 `X-NOA-Machine-Key` ↔ `NOA_MACHINE_SECRET`；客户端仍发送双凭据；保留固定 owner、隔离限制、白名单与审计 | PoC 本身无仓库提交/报告，仅契约被调用方引用 |
| `2d13ba1`（2026-11-29 02:54） | 实测的修复提交：移除 Worker 侧网关头校验，CLI 增加 `redirect:'error'`；测试模拟网关剥离认证头 | `git show 2d13ba1` |
| 2026-11-29 03:47 用户指令 | 真实托管验收结果：机器认证 **7/7 通过**；**238 次**程序化校验请求全部 HTTP 200；无内存超限；**37/38 分段、442/443 检查**通过；唯一失败项 `table:noa_vault`。Sites 确认是标准 `initialVault()` 自动初始化产物：owner `save481-recovery`，session `rec-62a789646453a20b`，version 0，完整表行哈希 `c6b6271f00f0c35d6228d62061008d6023622b3db12f6a563f24a80a90358442` | 触发 `ecc3c82` |
| `ecc3c82`（2026-11-29 03:58） | INFRA-004 最小补丁：applying 期间隔离普通业务、精确 DEMO 清理 `recovery_repair_demo`、finalize 防御护栏、回归测试 | `git show ecc3c82`，是 HEAD 的祖先 |
| 后续 NOA 裁决（用户指令原文，见 `docs/noa-adapt-002-independent-review.md`） | 已独立确认远端 `dd51b80880cf906a35df89470c141b52740a9fc4`，并通过真实 INFRA-001 MCP 复核：Recovery State=finalized、Authority=v3/frozen=1、Generation=`b61885ba…`、397/397 批、15182/15182 行、38/38 段、State R1550 / Memory 876 / RNG 657、Persona v2、2 项羁绊、蓝莓蜜丸 8 颗、Persona hash `274354c9…`；并声明"此前 37/38 的 Hosted 回执已过时，INFRA-004 已完成精确修复、443/443 校验及冻结发布" | `dd51b80`（文档提交），复核基准为 `ecc3c82` |

### 1.3 需要注意的证据冲突（不可忽略）

- `docs/noa-adapt-002-phase-a.md` 记录：`machine-status-report.json`（02:17）为 `state=applying / authority=null / verification=0/38`，而 `verify-report.json`（03:56）为 `38/38 PASS / v3 frozen=1`；用户报告的托管 INFRA-004 结果是 `37/38 / 442/443`，且 `repair-demo` 当时"未报告已执行"。该文档明确要求："托管实例仍是权威来源，必须持授权 QA 凭据重新读取；不要把本地 `verify-report.json` 当作 Hosted QA 证据。"
- `docs/noa-adapt-002-independent-review.md` 记录：`37/38` 回执已过时，`443/443` 与冻结发布已完成（基于 NOA 指令中的真实 MCP 复核陈述）。
- 这两条记录对应不同时点，**仓库内没有原始托管回执文件可自行裁决**。当前只能确认：本地 JSON 报告是本地产物；托管真实状态必须由 Sites 用授权凭据重新读取。
- `reports/noa-infra-003-independent-final-repair-review.md` 明确："The earlier Service Access PoC supplied in the task context is not a P0-A/B/C hosted QA report and cannot be used here to claim Hosted QA passed." 因此 PoC 7/7 不能泛化为 INFRA-003 托管验收通过。

---

## 2. 仓库中存在的配置

### 2.1 `docs/noa-infra-001-deploy.md`（部署指令，非平台事实）

- 适用范围：仅部署独立 SAVE-481 V3 实例；不执行托管验收、不迁移、不写入、不切换旧正式 V2。
- 步骤 1：先跑 `node scripts/test-gate.mjs`，要求 `commit === localCommit`、各检查项全 true、`worktreeDirty=false`；构建必须以门禁 commit 为准。
- 步骤 2：`cd apps/sites && npm ci && node scripts/build.mjs`，产物 `apps/sites/dist/server/index.js`。
- 步骤 3：**创建全新的**隔离 D1，绑定名 `DB`，执行 `0000_vault.sql`、`0001_shards.sql` 与从源码导出的 V3/组件表 SQL。
- 步骤 4：上传产物，配置 `DB`、`NOA_REPAIR_OWNER`、`NOA_ALLOW_LEGACY_GOVERNANCE=0`；网关仅所有者可访问；MCP 身份经 `oai-authenticated-user-id` 传递。
- 步骤 5：通过 `archive_import` 导入 SAVE-481 V3 归档（空库入口、特权工具、仅一次）。
- 步骤 6：交付边界：待验收状态，不做托管验收/压测/蓝绿切换；旧 V2 原样保留。
- **与本任务的冲突**：该文件描述"新建 D1 + 导入 SAVE-481"，而当前任务要求"只部署到既有隔离 Sites、不创建新 Site/D1、不重新导入 SAVE-481"。因此它只能作为契约参考，不能直接作为本次部署流程执行。

### 2.2 `apps/sites/.openai/hosting.json` 与相关配置

```json
{"project_id":"<SITES_PROJECT_ID>","d1":"DB","r2":null,"capabilities":["mcp"]}
```

- `project_id` 仍是占位符 `<SITES_PROJECT_ID>` —— 没有真实 Site 标识。
- `d1: "DB"` 仅说明 binding 名；没有数据库 ID、地域或隔离性证明。
- `capabilities: ["mcp"]` 说明平台能力声明；没有 MCP endpoint URL 或 OAuth 配置。
- 仓库内没有 `wrangler.toml`、`.env`、部署脚本或平台 CLI 配置；`deploy/.env.example` 是本地 NOA API/SQLite 配置（`NOA_API_TOKENS`、`NOA_HOST=127.0.0.1`、`NOA_PORT=8787`、`NOA_DB_PATH`），与 Sites 托管无关。

### 2.3 `docs/noa-infra-003-min-batch-recovery.md` 的部署契约

| 变量 | 文档值/含义 |
| --- | --- |
| D1 binding | `DB` |
| `NOA_REPAIR_OWNER` | Sites 网关认证的真实 MCP owner |
| `NOA_RECOVERY_OWNER` | `save481-recovery`（固定数据 owner） |
| `NOA_RECOVERY_MODE` | `isolated` |
| `NOA_ALLOW_LEGACY_GOVERNANCE` | `0` |
| `NOA_MACHINE_SECRET` | 独立部署秘密；仅 Worker Runtime 注入 |
| `SITES_SERVICE_TOKEN` | 客户端发送，由 Sites 网关消费；Worker 不读取、不二次校验 |

Machine API `POST /api/maintenance` 白名单：`recovery_status`、`recovery_verify`、`recovery_finalize`、`recovery_repair_demo`；审计 actor 固定 `machine:noa-infra-003`；不读取/伪造 `oai-authenticated-user-id`。CLI 环境变量：`SITES_URL`、`SITES_SERVICE_TOKEN`、`NOA_MACHINE_SECRET`。

### 2.4 源码中已实现的契约

- `apps/sites/src/worker.js:235-244`：只校验 `x-noa-machine-key` ↔ `NOA_MACHINE_SECRET`，要求 `NOA_RECOVERY_MODE=isolated`、`NOA_RECOVERY_OWNER` 已设置；不再读取网关头。
- `/api/health` 返回 `worker/database/mcpProtocol='2026-07-28'/release/tools`。
- `/mcp` 使用网关传入的 `oai-authenticated-user-id` 作为身份。
- `tests/noa-infra-004.test.ts` 与 INFRA-004 文档记录了 `recovery_repair_demo` 的严格前置条件。

---

## 3. 外部 Sites 团队掌握但尚未交付的信息

以下信息在当前仓库、环境、会话工具中均不存在，只有 Sites 团队或授权 QA 侧掌握：

1. **Site 身份**：真实 `project_id` / Site ID；`hosting.json` 仍是占位符。
2. **Worker 标识与入口**：既有隔离 Worker 的 URL、当前部署的 Git HEAD / release 版本、部署控制台入口。
3. **D1 标识与隔离证明**：既有 D1 的数据库 ID、地域、绑定配置；以及"它就是隔离实例、不是 DEMO 或 SAVE-481 正式库"的可核查证据。
4. **认证配置现状**：Service Access token 是否已配置、`NOA_MACHINE_SECRET` 是否已注入、`NOA_REPAIR_OWNER` / `NOA_RECOVERY_OWNER` / `NOA_RECOVERY_MODE` / `NOA_ALLOW_LEGACY_GOVERNANCE` 的实际取值。凭据值不应以明文交付给本会话，应由平台在部署时注入。
5. **部署权限与操作入口**：谁可以上传 Worker 产物、如何更新既有实例而不新建 Site/D1。
6. **原始托管验收回执**：PoC 7/7 的原始报告；`37/38 / 442/443` 的原始报告；INFRA-004 `repair-demo` 是否实际在托管实例执行；后续 `443/443` 与冻结发布的原始回执；`dd51b80` 时点 NOA 真实 MCP 复核的逐项输出。仓库中只有用户指令中的摘要陈述，没有原始文件。
7. **托管实时状态**：当前 authority pointer、recovery session state、DEMO / SAVE-481 数据是否与历史基线一致。
8. **MCP 平台配置**：MCP endpoint、`initialize` / `tools/list` / `ping` 实测结果、OAuth 协议配置、工具注册清单；以及真实调用者身份是否来自网关。
9. **"就地更新既有实例"的批准流程**：`docs/noa-infra-001-deploy.md` 只覆盖"新建 D1 + 导入"路径，Sites 需明确不新建 D1/不导入 SAVE-481 时如何安全更新产物。

---

## 4. 仍然缺失的部署能力

| 能力 | 当前状态 | 影响 |
| --- | --- | --- |
| Sites / Worker / D1 平台 Connector 或 MCP 工具 | 无。本会话只连接 GitHub Connector；Connector 发现未返回 Sites/Worker/D1 候选 | 无法查询 Site、读取 D1 状态或执行部署 |
| 平台部署 CLI / 控制台入口 | 无。仓库只有 `apps/sites/scripts/build.mjs` 本地构建脚本 | 无法上传 `dist/server/index.js` |
| 凭据注入通道 | 无。`SITES_URL`、`SITES_SERVICE_TOKEN`、`NOA_MACHINE_SECRET` 均未设置；不允许写入 Git/日志/命令行参数 | 无法发起任何授权检查 |
| 只读托管查询能力 | 无 | 无法确认目标实例、隔离 D1、当前版本、DEMO/SAVE-481 未变化 |
| 不新建 D1 / 不导入 SAVE-481 的就地更新流程 | 仓库文档未提供，Sites 未交付 | 即使有权限也不能按现有文档安全执行 |
| 全绿门禁 | `smoke=false`、`worktreeClean=false`（既有漂移 + 未跟踪文件） | 不满足 `docs/noa-infra-001-deploy.md` 步骤 1 的强制项 |
| 本次候选 `9d4604a` 的托管证据 | 无 | 不能声称该 HEAD 已部署或已通过托管检查 |

---

## 5. 提交对应关系速查

| 提交 | 日期 | 与部署/托管的关系 |
| --- | --- | --- |
| `5f39c08` / `49bd506` / `cd22fce` | 2026-11-29 02:27–02:32 | INFRA-003 Machine API 初始实现与门禁报告；`cd22fce` 曾在托管返回 403 |
| `2d13ba1` | 2026-11-29 02:54 | 按 PoC 契约修正 `/api/maintenance` 认证；CLI `redirect:'error'` |
| `ecc3c82` | 2026-11-29 03:58 | INFRA-004 精确 DEMO 清理与护栏；是 HEAD 祖先 |
| `dd51b80` | 2026-11-29 05:22 | NOA-ADAPT-002 Phase A 基线文档；NOA 裁决称已通过真实 INFRA-001 MCP 复核该时点状态 |
| `dfe2e83` / `b320a7c` / `72d727b` | 2026-11-30 | INFRA-003 有界读取修复（本地） |
| `0729cf8` / `3d997d8` | 2026-11-30 | 游标、清理、排序修复（本地） |
| `adf939e` / `867381c` | 2026-11-30 | Unicode 排序、component key 边界（本地） |
| `3b668ce` / `9d4604a` | 2026-11-30 | 当前源修复与报告提交；**无托管部署/验收证据** |

---

## 6. 交给 Sites 的最小信息请求

为解除阻塞，请 Sites 团队提供（凭据不写入 Git/日志/命令行，由平台注入）：

1. 既有隔离 Site 的准确标识与当前 Worker URL；当前部署 HEAD / release。
2. 既有 D1 数据库标识、binding 配置与隔离性核验方式。
3. 既有部署入口、操作权限与"不新建 D1、不导入 SAVE-481"的就地更新流程。
4. 认证配置是否存在的确认（不交付明文密钥）；以及授权 QA 可执行的只读检查方式。
5. 原始托管验收回执（PoC 7/7、37/38、INFRA-004 repair-demo、443/443、NOA 复核输出），用于区分历史事件与当前候选。
6. 明确本候选 HEAD `9d4604a` 是否为待部署目标；若是，部署后由谁执行独立检查。

---

## 7. 边界声明

- 本 Handoff 不执行部署、不调用 Hosted QA、不修改正式数据、不触碰 Authority Pointer / DEMO / SAVE-481。
- 本地 204/204 测试与本地 R1550 演练是本地工程事实，不能替代托管检查。
- 历史 PoC 与托管回执是外部/用户陈述的历史事实，不能替代当前候选 `9d4604a` 的托管证据。
- 本任务完成不代表 INFRA-003 Recovery Hosted QA 或正式验收通过；部署与验收仍需独立授权。
