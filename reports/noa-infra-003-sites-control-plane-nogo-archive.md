# INFRA-003 · 外部 Sites 控制平面接入及 publish_on_push 探索 —— NO-GO 归档

- 归档时间：2026-12-02 15:34 GMT+8
- 决定：**NO-GO，正式关闭该方向**
- 责任归属：当前 Sites 平台没有受支持的外部控制平面身份及完整部署管理接口；**不属于 NOA Library 代码缺陷**
- 本归档只记录结论与保留边界，不执行部署、不修改远端环境、不执行 Recovery、不解冻、不切流

## 1. 结论

经多轮调查，当前平台无法提供以下受支持能力：

1. 可供外部工具/CLI 使用的控制平面身份（能够代表 Sites 执行 Site/Worker/D1 查询与部署的主体）。
2. 完整的部署管理接口（查询既有隔离 Site 与 Worker、确认当前版本、就地更新产物、读取 D1 binding 状态）。
3. 与 `publish_on_push` 相匹配的可验证发布契约（可确认推送目标、发布结果、回滚与版本标识）。

因此"由本仓库侧建设外部 Sites 部署能力 / publish_on_push"的方向判定 **NO-GO** 并正式关闭。该结论是平台能力边界，**不是** NOA Library 源码、测试、Machine API、Recovery CLI 或鉴权实现的缺陷。

## 2. 调查证据（简述）

- 本会话及此前会话只声明并连接 GitHub Connector；未发现 Sites / Worker / D1 / Service Access 部署或查询 Connector、MCP 工具或 CLI 入口。
- `apps/sites/.openai/hosting.json` 仍为占位符：`{"project_id":"<SITES_PROJECT_ID>","d1":"DB","r2":null,"capabilities":["mcp"]}`，无真实 Site 标识。
- `docs/noa-infra-001-deploy.md` 提供的是"新建 D1 + 上传产物 + 导入 SAVE-481"的人工部署指令，不是外部可调用的控制平面 API，也不满足"不新建 D1、不导入 SAVE-481"的就地部署约束。
- 环境变量 `SITES_URL` / `SITES_SERVICE_TOKEN` / `NOA_MACHINE_SECRET` 在本地均未设置；凭据不得进入 Git、日志或命令行参数。
- 历史托管验收（PoC 7/7、37/38 → 443/443、Machine API 238 次 200）由用户/Sites 在外部执行并口头/指令转述，仓库内没有原始托管回执，也没有可复用的平台操作入口。
- 详细调查与证据归属见 `reports/sites-deployment-handoff.md` 与 `reports/noa-infra-003-isolated-sites-deployment-report.md`。

## 3. 保留实现（明确不删除、不弱化）

以下实现继续保留，且本轮不做任何改造：

| 资产 | 保留内容 |
| --- | --- |
| Machine API | `POST /api/maintenance`，操作白名单 `recovery_status` / `recovery_verify` / `recovery_finalize` / `recovery_repair_demo`；固定 owner `NOA_RECOVERY_OWNER`；审计 actor `machine:noa-infra-003` |
| Recovery CLI | `scripts/noa-infra-003.mjs`：prepare/import/status/verify/finalize/abort 及 machine 模式；环境变量读取凭据；401/403 立即终止；`redirect:'error'` |
| 双层鉴权 | Sites 网关校验 Service Access Token；Worker 只校验 `X-NOA-Machine-Key` ↔ `NOA_MACHINE_SECRET`；Worker 不二次校验网关头、不读取/伪造 `oai-authenticated-user-id` |
| 审计 | `noa_recovery_audit` 记录 actor/op/ok；CAS、幂等、游标、有界读取与冻结发布语义全部保留 |
| MCP OAuth 协议 | 不修改现有 MCP OAuth 协议与工具注册 |

## 4. 停止事项

- 停止所有外部 Sites 部署能力相关改造：不再新增控制平面身份、部署 API、publish_on_push 钩子或相关配置。
- 不修改远端环境、不创建新 Site/D1、不重新导入 SAVE-481。
- 不执行 Recovery Verify / Finalize / Repair / Unfreeze；不切换 Authority Pointer、不切流。
- 后续部署由 Sites 使用其平台受支持的人工/内部机制执行；本仓库只准备"最小部署任务"与证据，不实现平台侧能力。

## 5. 回归主线

工作重心回到 V3 工程主线：修复本地 Smoke 契约漂移、完成自动化回归与 Typecheck、锁定可部署候选 SHA、提交完整质量门禁证据、明确 Machine API 专项验收缺口，并准备由 Sites 执行的最小部署任务。

## 6. 裁决归属

本归档记录 NO-GO 与方向关闭，最终裁决仍由 NOA 作出；本次关闭不代表 INFRA-003 Recovery Hosted QA 或正式上线验收通过。
