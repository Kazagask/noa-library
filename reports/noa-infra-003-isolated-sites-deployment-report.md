# INFRA-003 · 现有隔离 Sites 部署与部署后检查 —— 阻塞报告（未部署）

- 报告时间：2026-12-01 00:57 GMT+8
- 任务分支：`feature/noa-infra-001`
- 预期 HEAD：`9d4604a5e54392c5ed194ed8404ecbb11e6f4826`
- 源修复提交：`3b668cecac7fa6dea60e4f66211f196adbb38f99`
- 结论：**STOP / 未部署**。未找到可确认的原有隔离 Site、隔离 D1 标识、平台部署入口或必要凭据。不满足任务的部署前置条件与停止条件，因此没有执行任何部署、认证、MCP 或 D1 写入操作。

---

## 1. 部署前调查结果

### 1.1 Git 候选版本（已核实）

| 项目 | 结果 |
| --- | --- |
| 工作区 | `D:\CODE\noa-library` |
| 当前分支 | `feature/noa-infra-001` |
| 当前 HEAD | `9d4604a5e54392c5ed194ed8404ecbb11e6f4826` |
| 与预期 HEAD 一致 | 是 |
| 源修复提交 | `3b668cecac7fa6dea60e4f66211f196adbb38f99`（历史记录确认） |
| 未提交改动 | 4 个与本任务无关的历史未跟踪文件（RPG-03B / 独立复核报告等），未改动、未清理 |

`reports/local-gate.json` 记录的是源修复提交 `3b668ce` 的本地门禁结果：204/204 测试通过，0 失败，0 跳过；`build` / `boundary` / `typecheck` / `commitMatch` 为 true；`smoke=false` 与 `worktreeClean=false` 是既有 Phase D / NOA-ADAPT-002 契约漂移与上述未跟踪文件导致，按既往决策保留原样。这是**本地**证据，不是托管部署证据。

### 1.2 现有隔离 Site：无法确认

| 检查项 | 结果 |
| --- | --- |
| `apps/sites/.openai/hosting.json` | `{"project_id":"<SITES_PROJECT_ID>","d1":"DB","r2":null,"capabilities":["mcp"]}` —— `project_id` 仍为占位符 |
| 环境变量 `SITES_URL` / `SITES_SERVICE_TOKEN` / `NOA_MACHINE_SECRET` | 全部未设置 |
| 真实 Worker URL / Site ID | 仓库、报告、历史会话中均未找到；仅有 `https://<isolated-worker>`、`https://sites.example/mcp` 等文档占位符 |
| 当前已部署版本 | 无法查询；没有平台查询入口或读权限 |
| 部署入口 | 本会话只声明并连接了 GitHub Connector；未发现任何 Sites / Worker / Service Access 部署或查询 Connector、MCP 工具或 CLI 入口 |

历史会话证据（`c-Users-kazag-WorkBuddy-noa`，2026-11-29 02:46）显示：用户曾报告"真实托管验收失败，合法双凭据请求返回 403"，要求仅修复 Worker `/api/maintenance` 认证契约，并提到一个"已通过真实环境 7/7 验收的 PoC"，由 Sites 在**原实例**重新验证。该会话没有提供 Site 标识、Worker URL、D1 数据库 ID 或任何凭据；相关托管验证由用户/Sites 在外部执行，不属于本会话可复用的操作入口。

结论：**无法确认目标是原有隔离 Site**，命中停止条件。

### 1.3 现有 Worker：部署方式与构建要求（静态核对，未执行部署）

依据 `docs/noa-infra-001-deploy.md`、`apps/sites/README.md`、`apps/sites/scripts/build.mjs`：

- 入口源码：`apps/sites/src/worker.js`
- 构建：在 `apps/sites` 下 `npm ci`，再 `node scripts/build.mjs`（esbuild：`entryPoints:['src/worker.js']`、`outfile:'dist/server/index.js'`、`bundle:true`、`format:'esm'`、`platform:'browser'`、`target:'es2022'`、`external:['node:crypto']`）
- 产物：`apps/sites/dist/server/index.js`（本地存在，548,340 字节，时间 2026-11-30 18:50，来源于此前本地构建，**未上传、未部署**）
- 部署动作：把该产物上传到独立 Sites Worker（由 Sites 平台侧完成；本会话无该操作入口）
- MCP：协议 `2026-07-28`；`/api/health` 返回 `mcpProtocol:'2026-07-28'`

注意：`docs/noa-infra-001-deploy.md` 第 3 节描述的是**新建**隔离 D1 并导入 SAVE-481 V3 归档，明确违反本任务"不创建新 Site 或 D1、不重新初始化或导入 SAVE-481"的约束，因此不能作为本次部署流程使用。

### 1.4 当前 Worker 所需 D1 binding 与环境变量（静态核对）

依据 `docs/noa-infra-003-min-batch-recovery.md` 与 `apps/sites/src/worker.js`：

- D1 binding：`DB`（`hosting.json` 亦标注 `d1: "DB"`）
- 必需环境变量：
  - `NOA_REPAIR_OWNER`：Sites 网关认证的真实 MCP owner
  - `NOA_RECOVERY_OWNER`：`save481-recovery`（固定数据 owner）
  - `NOA_RECOVERY_MODE`：`isolated`
  - `NOA_ALLOW_LEGACY_GOVERNANCE`：`0`
  - `NOA_MACHINE_SECRET`：Machine API 第二层校验密钥（仅 Worker Runtime 注入）
- `SITES_SERVICE_TOKEN`：由客户端发送，由 Sites 网关消费；Worker 不读取、不二次校验
- 其他路由相关：`NOA_MIGRATION_SECRET` / `NOA_MIGRATION_OWNER`、`NOA_REPAIR_SECRET` / `NOA_REPAIR_OWNER`；本次部署不触发这些路由

**无法确认**现有托管实例实际配置了上述哪些变量及取值，也无法确认其 D1 是否为隔离数据库（仅有 binding 名 `DB`，无数据库 ID、无读取入口）。命中停止条件"无法确认 D1 是隔离数据库"。

### 1.5 认证配置是否已存在

- Service Access：`OAI-Sites-Authorization` 由 Sites 网关校验的契约在代码与文档一致；但本会话没有 Service Access token，也没有网关查询入口，无法确认现有配置是否存在或是否有效。
- `NOA_MACHINE_SECRET`：仅以变量名形式出现在代码/文档/历史会话中；当前环境未设置，也没有任何凭据文件或平台 secret 读取入口。
- 因此：**无法验证**认证配置是否已经存在。

### 1.6 候选版本与现有部署配置兼容性（仅静态结论）

- `apps/sites/src/worker.js:235-244`：`/api/maintenance` 只校验 `X-NOA-Machine-Key === env.NOA_MACHINE_SECRET`，并要求 `NOA_RECOVERY_MODE === 'isolated'` 且 `NOA_RECOVERY_OWNER` 已设置；不再读取或校验 `oai-sites-authorization` / `SITES_SERVICE_TOKEN`，不读取/伪造 `oai-authenticated-user-id`。这与任务给定的已知契约一致。
- 操作白名单为 `recovery_status` / `recovery_verify` / `recovery_finalize` / `recovery_repair_demo`；审计 actor 固定 `machine:noa-infra-003`。本次部署不调用任何这些操作。
- MCP OAuth 协议未修改；`/mcp` 仍通过网关传入的 `oai-authenticated-user-id` 取得身份。
- 静态结论：候选版本与**文档描述的**隔离部署配置兼容，**不需要修改源码**。但因缺少真实平台契约/凭据，不能据此推断与真实现有实例兼容。

### 1.7 部署对 DEMO / SAVE-481 的影响

- 本次没有执行任何部署、上传、写入、迁移或初始化操作；本地仅做只读检查。
- 因此 DEMO、SAVE-481、Authority Pointer 未被本次操作改变。
- 但由于无法连接真实托管环境，**无法提供托管侧未变化的证据**；这一项保持未验证。

---

## 2. 采用的真实部署方式及依据

**无。** 未采用任何部署方式，因为：

1. 无法确认目标是原有隔离 Site（见 1.2）。
2. 无法确认 D1 是隔离数据库（见 1.4）。
3. 没有 Sites 平台部署/查询入口：本会话仅连接 GitHub Connector；Connector 搜索未返回任何 Sites / OpenAI Sites / Worker / D1 部署候选。
4. 没有必要凭据：`SITES_URL`、`SITES_SERVICE_TOKEN`、`NOA_MACHINE_SECRET` 均未设置，且不能写入命令行参数、日志或 Git。
5. 唯一文档化的部署流程（`docs/noa-infra-001-deploy.md`）要求新建 D1 并导入 SAVE-481，与本任务约束冲突。

依据任务"六、停止条件"与"二、部署约束"，在任一阻塞项存在时必须停止并报告，不得声称部署成功。因此没有执行"三、部署执行"的任何步骤（包括依赖安装与构建——构建虽本地无害，但在目标未确认前不执行，避免产生误导性产物证据）。

---

## 3. 实际部署的 Git HEAD 与构建产物信息

| 项目 | 状态 |
| --- | --- |
| 实际部署 HEAD | **无（未部署）** |
| 预期 HEAD | `9d4604a5e54392c5ed194ed8404ecbb11e6f4826` |
| 本地 HEAD | 与预期一致 |
| 构建产物 | `apps/sites/dist/server/index.js` 存在但为既有本地构建，未重新构建、未上传 |
| 部署时间 / 版本标识 | 无 |

---

## 4. 部署后检查

**全部未执行。** 没有真实 Worker 可访问，也没有凭据可以发起请求。以下项目均为"未验证"而非"通过"：

| 检查项 | 状态 |
| --- | --- |
| Worker 健康检查和基础 HTTP 响应 | 未执行 |
| Sites Service Access 正向认证 | 未执行 |
| 未授权请求反向认证检查 | 未执行 |
| Machine API 双层认证（无副作用 `recovery_status`） | 未执行 |
| MCP `initialize` / `tools/list` / `ping` | 未执行 |
| 真实 MCP 调用者身份未被伪造或绕过 | 未执行 |
| D1 binding 正常且不写入正式数据 | 未执行 |
| DEMO / SAVE-481 / Authority Pointer 未变化 | 未执行（无托管读入口） |

任何未执行项均不得被解释为通过或失败。

---

## 5. 正式数据未受影响的证据

- 本次会话只执行了只读操作：`git rev-parse` / `git status`、`Read`、`Grep`、环境变量名检查（值已脱敏且未输出）、Connector 只读发现、历史只读检索。
- 没有执行 `npm ci`、构建上传、`archive_import`、`campaign_import`、`event_commit`、Recovery Verify / Finalize / Repair / Unfreeze 或任何 MCP 写调用。
- 没有修改源码、配置、正式 Authority Pointer 或任何数据库。
- 本地工作区状态仅包含先前存在的未跟踪文件，与本次操作无关。
- 上述证据仅覆盖**本地**；托管侧数据状态因无访问入口而无法核验。

---

## 6. 阻塞项与未完成项目

### 阻塞项（按停止条件归类）

1. **无法确认目标是原有隔离 Site**：`hosting.json` 中 `project_id` 为 `<SITES_PROJECT_ID>` 占位符；无 Worker URL、无 Site 标识、无当前版本查询入口。
2. **无法确认 D1 是隔离数据库**：只知道 binding 名 `DB`，无数据库 ID 或只读查询权限。
3. **缺少平台操作入口**：本会话仅连接 GitHub Connector；未发现可用的 Sites / Worker / D1 / Service Access 部署或查询 Connector/MCP/CLI。
4. **缺少必要凭据**：`SITES_URL`、`SITES_SERVICE_TOKEN`、`NOA_MACHINE_SECRET` 未设置；且不允许写入 Git、日志或命令行参数。
5. **文档化部署流程与本任务约束冲突**：`docs/noa-infra-001-deploy.md` 会新建 D1 并导入 SAVE-481，本任务禁止。

### 未完成项目

- 三、部署执行全部步骤（依赖安装、构建、上传、部署结果记录）。
- 四、部署后检查全部项目。
- 托管侧 DEMO / SAVE-481 / Authority Pointer 未变化的可核查证据。
- 真实 Hosted 部署成功判定。

---

## 7. 本地测试 / 真实 Hosted 检查 / 部署成功的明确区分

| 类别 | 状态 | 说明 |
| --- | --- | --- |
| 本地测试 | 已完成（历史证据） | 源修复 `3b668ce` 的本地门禁 204/204 通过；源清单与分支 HEAD 已核对。属于本地工程证据。 |
| 真实 Hosted 检查 | 未完成（本次） | 历史会话中有用户/Sites 侧"PoC 真实环境 7/7"与"403 后修复并由 Sites 原实例复验"的记载，但那不是本次候选版本、不是本会话执行、无凭据/URL/报告可复核。 |
| 部署成功 | **未达成** | 未执行任何部署操作；不得声称部署到既有隔离 Sites。 |

---

## 8. 结论与建议

候选版本的 Git HEAD 与预期一致，源码静态核对未发现与已知认证契约的偏差，因此**工程上具备交付部署的条件**。但本会话缺少确认原有隔离 Site 与隔离 D1 所需的真实平台标识、缺少平台部署入口、缺少必要凭据，命中多条停止条件。

**停止。等待用户或 Sites 提供以下信息后再继续：**

1. 原有隔离 Site 的准确标识与当前 Worker URL（用于确认是既有实例，而非新建）。
2. 该实例的 D1 数据库标识与只读核验方式（用于确认是隔离数据库）。
3. 既有 Sites 部署入口/权限（平台控制台操作或受权 Connector）。
4. 通过环境变量注入的 `SITES_SERVICE_TOKEN` 与 `NOA_MACHINE_SECRET`（不写入 Git、日志或命令行参数）。
5. 明确说明如何在**不新建 D1、不导入 SAVE-481**的前提下，把现有产物更新到该实例。

本任务完成不代表 INFRA-003 Recovery Hosted QA 或正式验收通过。即使后续部署成功，仍需独立验收指令才能进入托管 Recovery 验收。
