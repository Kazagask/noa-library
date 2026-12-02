# INFRA-003 · 回归 V3 主线：Smoke 修复、质量门禁与部署交接

- 完成时间：2026-12-02 15:48 GMT+8
- 分支：`feature/noa-infra-001`
- **可部署候选 SHA：`37d666018b1ddbd93ccc58dde47a7072eb4aa5c0`**
  - 该 commit 已由 `NOA_GATE_COMMIT` 锁定并由 `reports/local-gate.json` 实测；`commit === localCommit === declaredCommit`，testedTree `032abb5c32f128d4600c1af5646dc76205150e69`
  - 源修复 commit：`3551bd56f406e0838b9f00fa3cf1b8ba52396b31`（smoke/schema/测试）
- 本轮不部署、不修改远端环境、不执行 Recovery、不解冻、不切流；交回 NOA 裁决。

---

## 1. 外部 Sites 控制平面方向：NO-GO 已归档

- 归档报告：`reports/noa-infra-003-sites-control-plane-nogo-archive.md`
- 决定：当前平台没有受支持的外部控制平面身份及完整部署管理接口，无法由本仓库侧实现 `publish_on_push` / 部署能力；**不属于 NOA Library 代码缺陷**，该方向正式关闭。
- 停止事项：不再新增控制平面身份、部署 API、publish_on_push 钩子或相关配置。
- 保留事项：Machine API、Recovery CLI、双层鉴权、审计、MCP OAuth 协议、冻结/CAS/有界读取语义全部保留，未改动。

## 2. 本地 Smoke 失败修复

### 2.1 根因（均为契约漂移，不是业务存储缺陷）

| 失败项 | 根因 | 修复 |
| --- | --- | --- |
| `recall pagination` | 记忆召回游标已改为不透明 `v1:` 游标，smoke 仍断言 `nextCursor === 1` | 用上一页 `nextCursor` 续页，断言其为非空字符串 |
| `archive import` | `archive_import` 走严格注册表：要求显式 `campaignId`/`worldlineId`，且归档哈希覆盖 `revision` 但 schema 未声明该字段 | 注册表补充 `revision: int`；smoke 显式传 scope 与 `revision` |
| `imported persona` | `persona_load` 是跨 Campaign/Worldline 的全局人格对象，schema 不接受 `worldlineId` | smoke 改为仅传 `campaignId` |
| `imported archive domains` / `transport` | `archiveImportV3` 按安全契约发布 `frozen=1`，冻结实例禁止 `archive_export` 物化；smoke 仍尝试重新导出归档 | 改为用相同只读工具比较导入前后域快照；`archive pages/integrity` 仍在冻结前的源库验证 |

### 2.2 本地夹具解冻说明

- `archive_import` 冻结权威是**有意的安全契约**，本轮未修改。
- smoke 在导入后的可销毁夹具上显式调用 `unfreezeAuthority`（与 `tests/v223.test.ts` 既有模式一致），仅用于覆盖"导入后写入链"；该操作只作用于临时 `smoke-*.sqlite.imported`，与任何远端/正式 Authority Pointer 无关。
- 新增 smoke 检查：`imported fixture thaw`，使总检查数 33 → 38。

### 2.3 回归护栏

- `tests/noa-adapt-002-phase-c-task1-protocol.test.ts` 新增断言：`archive_import` 接受 `revision`、拒绝未声明字段；`persona_load` 接受 `campaignId`、拒绝 `worldlineId`。
- 未修改 Recovery、Machine API、双层鉴权或审计实现。

## 3. 完整质量门禁证据

`reports/local-gate.json`（本次实测，commit `37d6660`）：

| 检查项 | 结果 |
| --- | --- |
| `tests` | true — 204/204 通过，0 失败，0 跳过（401,572 ms） |
| `skipped` | true |
| `worktreeClean` | true — `worktreeDirty=false` |
| `commitMatch` | true — 声明/本地/实测 commit 一致 |
| `smoke` | true — 38/38 检查通过 |
| `build` | true |
| `boundary` | true |
| `typecheck` | true — localErrors=0，baselineErrors=6（既有基线，未新增） |
| **总判定** | **ok=true** |

构建产物：`apps/sites/dist/server/index.js`，sha256 `cc5572fc13c7e05f4661bf9c8d2a3e8affe4f131ca47d8b19968fd5197bf7d98`。
源码清单：164→165 文件，根 SHA-256 `8004300df8e7c14a805e4ebcf303fdcf305d2b7c92b4b0b1a0f8fb183672137b`（`reports/source-manifest.json` 已随门禁重生成）。

> 说明：本地门禁与 R1550 本地演练是工程证据，不是托管 QA 证据；不以此宣称 Phase E/F 或上线验收通过。

## 4. Machine API 专项验收：未完成项与上线影响

### 4.1 已完成（本地/工程层）

- Worker 应用层 Machine API 正反向鉴权、固定 owner、隔离限制、操作白名单、审计 actor、401/403 立即终止、凭据不泄漏：本地测试与 R1550 真实产物演练通过。
- 审计、CAS、幂等、游标断点、有界读取、冻结发布语义：本地测试通过。

### 4.2 未完成（必须由 Sites/NOA 在真实托管环境完成）

| 未完成项 | 状态 | 上线影响 |
| --- | --- | --- |
| Sites Service Access 网关对 `/api/maintenance` 的认证头消费/剥离行为 | 历史曾由用户转述 PoC 7/7 与 403 修复，但仓库无原始回执；当前候选未做 | 未验证前不得宣称双层链路真实通过 |
| 真实托管 D1 上 `DB.batch()` 批量/语句大小与 256 行预算表现 | 未验证 | 无法确认托管限额下的稳定性 |
| 真实托管分段校验、`recovery_finalize`、权威状态复核 | 历史回执为 `ecc3c82`/`dd51b80` 时点，非当前候选 | 当前候选的托管 Recovery 验收未通过 |
| 当前候选 `37d6660` 的真实部署、认证、MCP、D1 binding 连通性 | 未执行 | 候选尚未进入托管环境 |

### 4.3 对上线的影响

- **本地工程判定：GO WITH LIMITATIONS**（门禁全绿，可部署候选已锁定）。
- **上线判定：NO-GO / 待裁决**——Machine API 专项托管验收未完成，且外部控制平面方向已 NO-GO；即使部署到既有隔离 Sites，也只能做非破坏性连通性检查，**不得**执行 Recovery Verify/Finalize/Repair、Unfreeze、切流或正式验收结论。
- 该缺口不属于代码缺陷，属于平台入口/凭据/授权与独立托管回执缺失。

## 5. 由 Sites 执行的最小部署任务（仅任务定义，本会话不执行）

前置：Sites 提供既有隔离 Site 标识与 Worker URL、隔离 D1 标识、部署入口与权限、环境变量注入通道（凭据不写入 Git/日志/命令行）。

1. 固定部署源为候选 `37d666018b1ddbd93ccc58dde47a7072eb4aa5c0`，产物 `apps/sites/dist/server/index.js`（sha256 `cc5572…fd98`）。
2. 仅更新既有隔离 Worker 产物；**不创建**新 Site/D1，**不覆盖** DEMO，**不重新初始化/导入** SAVE-481。
3. 配置最小环境：`DB`→既有隔离 D1；`NOA_REPAIR_OWNER`；`NOA_RECOVERY_OWNER=save481-recovery`；`NOA_RECOVERY_MODE=isolated`；`NOA_ALLOW_LEGACY_GOVERNANCE=0`；`NOA_MACHINE_SECRET`（Worker Runtime 注入）；网关侧 Service Access Token；`SITES_SERVICE_TOKEN` 不进入 Worker 校验。
4. 部署后仅做非破坏性检查：Worker 健康/HTTP、网关正向认证与未授权反向认证、Machine API 仅 `recovery_status`、MCP `initialize`/`tools/list`/`ping`、D1 binding 只读、DEMO/SAVE-481/Authority Pointer 未变化。
5. 禁止项：Recovery Verify/Finalize/Repair、Unfreeze、任何写入/迁移/归档导入、切流或发布。
6. 记录实际部署 HEAD/时间/版本标识；若与候选不一致立即停止。

停止条件：无法确认目标为原有隔离 Site、无法确认 D1 为隔离库、任何可能覆盖 DEMO/触及 SAVE-481 的操作、需要正式数据或 Authority Pointer 变更、认证契约与实测不符。

## 6. 交付与裁决边界

- 本轮已完成：NO-GO 归档、Smoke 修复、完整门禁、候选 SHA 锁定、Machine API 缺口说明、最小部署任务定义。
- 本轮未完成：真实托管部署与 Machine API 专项托管验收——需 Sites 执行、NOA 独立裁决。
- 本任务完成**不代表** INFRA-003 Recovery Hosted QA 或正式上线验收通过。
