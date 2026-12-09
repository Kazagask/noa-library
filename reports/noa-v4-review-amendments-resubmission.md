# NOA-V4-REVIEW-001 整改完成与重新送审报告

状态：**整改实现完成；完整 Gate 通过；证据已锁定；重新送 Seraphine 源码复核与 NOA 业务验收。生产发布继续 HOLD。**

- 分支：`feature/noa-v4-isolation`
- 送审裁决基线：`7d0ee04ad5404d96cbd749ba9ace3ccb4abe32d0`
- 整改提交：`19ea7f913133f2339b7633d02394a1241d5c7fcd`
- Gate 锁定提交：`19ea7f913133f2339b7633d02394a1241d5c7fcd`
- 生产基线：`origin/main@6b4549f8137535a5ae75a16329fb2f0163f33c38`
- 生产门禁：**HOLD**;未合并 `main`、未部署、未连接正式 MCP/D1、未迁移、未修改正式存档。

## 1. 裁决项响应

| 裁决项 | 整改结果 | 确定性证据 |
|---|---|---|
| P0-01 V4 索引作用域隔离 | 全部 V4 复合键改为按组件哈希编码;前缀查询使用 `v4IndexLike(campaignId)`;移除 restart 中带分隔符碰撞风险的 `noa_v3_doc GLOB` 守卫 | `IS-01`、`IS-02`、`IS-03` |
| P0-02 Action 配置引用完整性 | `ui.assetDigest` 成为必填;发布/激活/执行三处统一解析 UI 资产并校验 `assetId/version/surface/digest`;回执绑定 `uiAssetDigest`、`configVersion`、`configDigest` | `REF-01`、`REF-02`、`V4-02`、`V4-03` |
| P1-01 UI 激活幂等 | 重复激活判定改为完整资产身份 `assetId + version + surface + digest`，不再只比较 `version` | `UIM-04` |
| P1-02 UI 历史投影一致性 | `ui_view` 只从回执快照构建历史投影;校验 `assetDigest`、投影 `revision` 与 `appliedRevision` 一致、match 快照自洽;不再读取当前状态拼历史 | `PROJ-01` |
| P1-03 Restart 业务入口 | 新增 `worldlineManageToolV3` 与 `worldline_manage` MCP 入口;接入注册表、owner/admin 权限、权威矩阵与 Worker 分发;无 worldlineId 强制要求 | `WM-01`、`WM-02` |

新增测试共 9 项，完整 Gate 从基线 309 项增至 **318 项**。

## 2. 最小增量修复内容

本轮是已有功能的正确性与可调用性整改，不扩大 V4 范围。

### P0-01 索引作用域隔离

`apps/sites/src/storage-v3.js` 中 V4 键统一由组件哈希拼接：

```js
const v4KeyPart = value => hashText(`${typeof value}:${String(value)}`);
export const v4IndexKey = (...parts) => parts.map(v4KeyPart).join(':');
export const v4IndexPrefix = campaignId => `${v4KeyPart(campaignId)}:`;
export const v4IndexLike = campaignId => `${v4IndexPrefix(campaignId)}%`;
```

Action 配置、UI 资产、世界线绑定及 restart 引用全部改用以上 helper，避免 `:` 分隔符碰撞、`LIKE` 通配符注入与大小写语义差异。

### P0-02 Action 配置引用完整性

`validateActionConfig()` 现在要求 `ui` 同时包含 `surface`、`assetId`、`assetVersion`、`assetDigest`。新增 `resolveActionUiAsset()` 在 `publishConfig`、`activateConfig`、`actionExecute` 三个时刻解析资产行，拒绝：

- `ui_asset_ref_missing`:资产版本不存在;
- `ui_asset_ref_integrity`:资产不可解析;
- `ui_asset_ref_mismatch`:身份或 surface 不一致;
- `ui_asset_digest_mismatch`:内容摘要不一致。

回执新增 `uiAssetDigest`，并写入 `configVersion/configDigest`;`REF-02` 通过确定性 DB hook 在 execute 中交错 activation，证明同一回执不会混用配置/资产版本。

### P1-01 / P1-02 UI 幂等与历史投影

激活幂等比较完整身份：

```js
if (current && current.assetId === input.assetId && current.version === input.version
  && current.surface === input.surface && current.digest === asset.digest)
  return ok({ ..., duplicate: true });
```

`uiViewV3()` 的历史分支只使用 `stored.receipt.projection`，校验摘要与 revision 后构造 `viewData`，不再读取当前激活资产或当前 match 状态。`PROJ-01` 证明当前状态变化不会污染历史回执投影。

### P1-03 Restart MCP 入口

`worldlineManageToolV3()` 暴露最小操作集：

- `publishSettingDocument`
- `publishTemplate`
- `listTemplates`
- `restart`
- `readSetting`

已登记到 `packages/core/mcp-registry.ts`、`apps/sites/src/tools.js`、`apps/sites/src/authority-matrix.js` 与 `apps/sites/src/worker.js`，限定 owner/admin，不要求 worldlineId。未新增 fork、NG+、自动切换或批量迁移。

## 3. HTML 安全边界

`validateUiAsset()` 仅接受有界 `html-fragment`，拒绝脚本、内联事件与 `javascript:` URL，并要求绑定路径可安全解析。该过滤是纵深防御的一部分，**不是完整 HTML sanitizer，也不构成宿主安全保证**。最终渲染安全由 NOA/Sites 宿主负责，包括 CSP、沙箱、上下文转义与渲染前二次校验。本地 Gate 不替代 IRIS-V4 真实宿主验收。

## 4. 完整 Gate 与回归

Gate 命令：

```bash
cd /d/code/noa-library
NOA_GATE_COMMIT=19ea7f913133f2339b7633d02394a1241d5c7fcd \
NOA_GATE_TIMEOUT_MS=1800000 \
npm run test:gate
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
  "tests": { "pass": 318, "fail": 0, "skipped": 0 },
  "commit": "19ea7f913133f2339b7633d02394a1241d5c7fcd",
  "declaredCommit": "19ea7f913133f2339b7633d02394a1241d5c7fcd"
}
```

Gate 内部执行 `node --test tests/*.test.ts`，覆盖全部专项与既有回归，包括 `tests/noa-incident-001-concurrency.test.ts` 的 `INC-01`～`INC-26`。源码清单：184 文件，根 SHA-256 `d26a43a0fdc5dd74aa5464061a4b743ae3a547fad6990d23ccd59e96b8e62eeb`。

定向复现命令：

```bash
node --test tests/noa-v4-review-amendments.test.ts tests/noa-v4-worldline-manage-mcp.test.ts
node --test tests/noa-v4-action-first-cut.test.ts tests/noa-v4-ui-manage.test.ts \
  tests/noa-v4-worldline-restart.test.ts tests/noa-v4-review-amendments.test.ts \
  tests/noa-v4-worldline-manage-mcp.test.ts
node --test tests/noa-incident-001-concurrency.test.ts
```

定向日志：

- `reports/noa-v4-review-amendments.log`:6/6 PASS。
- `reports/noa-v4-worldline-manage-mcp.log`:2/2 PASS。
- `reports/noa-v4-review-amendments-all-v4.log`:21/21 PASS。
- `reports/noa-v4-review-amendments-gate.log`:完整 Gate 最终 JSON。

## 5. 差异规模

整改提交 `19ea7f9` 相对裁决基线 `7d0ee04`:13 文件，`+837 / -70`。

相对 `origin/main@6b4549f`，不含本次证据归档：

| 类别 | 规模 |
|---|---|
| 生产源码 | 5 文件，`+982 / -7` |
| 测试 | 5 文件，`+1283 / -0` |
| 方案文档 | 4 文件，`+444 / -0` |
| 验证日志 | 17 文件，`+5104 / -0` |
| Gate/清单 JSON | 2 文件，`+66 / -51` |

无 schema、drizzle、migration 变更。

## 6. 证据索引

| 证据 | 路径 |
|---|---|
| 完整 Gate 报告 | `reports/local-gate.json` |
| 完整 Gate 日志 | `reports/noa-v4-review-amendments-gate.log` |
| 源码清单 | `reports/source-manifest.json` |
| 整改定向测试 | `reports/noa-v4-review-amendments.log` |
| Restart MCP 端到端测试 | `reports/noa-v4-worldline-manage-mcp.log` |
| V4 全专项汇总 | `reports/noa-v4-review-amendments-all-v4.log` |
| 本重新送审报告 | `reports/noa-v4-review-amendments-resubmission.md` |

`reports/performance.json` 与 `reports/v21-scale.json` 为 Gate 生成的时序噪声，未纳入证据提交，已恢复为原提交内容。

## 7. 边界与送审申请

本轮未实现、未扩大：

- 大型 Action SDK、通用规则 DSL、工作流引擎、插件生命周期、复杂继承体系。
- IoC 逃生舱、Timeline、External Resolution。
- fork、NG+、自动切换、批量迁移、模板平台。
- 通用前端框架、组件市场、大型 UI SDK、Library 接管渲染。
- 玩家权限投影与 IRIS-V4 真实宿主渲染验收。
- 生产部署、正式 MCP/D1 接入、数据库迁移、正式存档修改。

请 Seraphine 基于 `19ea7f913133f2339b7633d02394a1241d5c7fcd` 及本证据包重新执行独立源码复核；请 NOA 执行独立业务验收。生产发布门禁保持 HOLD，未经复核、验收和 Sites 正式发布流程不得放行。
