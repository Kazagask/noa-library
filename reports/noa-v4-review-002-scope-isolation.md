# NOA-V4-REVIEW-002 作用域隔离最终整改报告

状态：**最小整改完成；完整 Gate 通过；重新送审准备完成；生产发布继续 HOLD。**

- 锁定基线：`19ea7f913133f2339b7633d02394a1241d5c7fcd`
- 整改提交：`a8fc01f8f812727ab8f2ad689a9a98f12d01c5a1`
- 分支：`feature/noa-v4-isolation`
- 生产基线：`origin/main@6b4549f8137535a5ae75a16329fb2f0163f33c38`
- 门禁：HOLD；未合并 `main`、未部署、未连接正式 MCP/D1、未迁移、未修改正式存档。

## 1. P0-01 根因与最小整改

根因：上一轮 V4 索引键改为逐组件哈希后，`(campaignId='W:B', worldlineId='L')` 与 `(campaignId='W', worldlineId='B:L')` 的 V4 键不同，但两者经 V3 `wfamily(base,c,w) = base:c:w` 得到相同的 `manifest`/`working` 族名。`putDocStatement()` 为 UPSERT，第二条世界线创建时会覆盖第一条的 Manifest/Working 文档。

本轮整改：

- V4 的 Campaign ID 与 Worldline ID 现在复用 `campaignCreateV3()` 的标识符域：
  - `campaignId`: `/^[a-zA-Z0-9_-]{1,64}$/`
  - `worldlineId`: `/^wl-[a-zA-Z0-9_-]{1,64}$/`
- 该约束在 `action_manage`、`action_execute`、`ui_manage`、`ui_view`、`worldline_manage`、`worldline_setting_view` 与 `worldline_restart` 入口统一执行；嵌入对象里的 `campaignId` 同步收紧。
- 保留 `v4IndexKey()` / `v4IndexPrefix()` / `v4IndexLike()` 哈希编码，继续保护非作用域 V4 标识（Action、Asset、Template、Document 等）中的 `:` 与 LIKE 通配符。
- 恢复 `worldlineRestartV3()` 对目标 Manifest/Working 的**精确族名不存在性守卫**：
  - 写入前检查 `family = wfamily('manifest', campaignId, worldlineId)` 或 `wfamily('working', ...)`；
  - 同一守卫进入原子 CAS batch；
  - 并发失败分支再次检查孤立文档，返回 `worldline_exists`，绝不 UPSERT 覆盖。
- 未重构 V3 全局键编码，未新增 D1 表、列或迁移。

## 2. 继承自 V3 的复合键审计

| 键/存储 | 合法输入域下的隔离结论 |
|---|---|
| `wfamily(base,c,w)` | `campaignId` 与 `worldlineId` 均不含 `:`，且世界线以 `wl-` 开头，族名前缀不再歧义。 |
| `scopedTxKey(c,w,k)` | `c:w:k` 的前两段固定且无冒号；相同业务幂等键在不同世界线生成不同键。 |
| `legacyTxKey(w,k)` | 世界线前缀 `wl-` 且无冒号，旧回执仍只做只读重放判定。 |
| `noa_v3_event` / 回执 | 表内有显式 `campaign_id/worldline_id`；事件与回执 ID 由带作用域的 `txKey` 哈希派生。跨线回执查询返回 `receipt_not_found`。 |
| checkpoint | `noa_v3_checkpoint_meta` 带显式作用域；全局 checkpoint ID 仍由 V3 表约束保证唯一，跨线恢复返回 `scope_mismatch`。 |
| component / collection / adjacency / memory index | 表主键自带 `owner_id + campaign_id + worldline_id`；IS-04 逐表快照证明两条合法线独立。 |
| V4 index | 哈希逐组件编码保留；作用域合法后与 V3 族名不再发生歧义碰撞。 |

## 3. `syncChatGroupExtension()` 非预期 V3 改动

`extension.sync` 原实现使用 `${campaignId}:${worldlineId}` 作为 `noa_v3_index.key`。上一轮整改将其改成 V4 哈希键，但：

- 仓库内没有发现任何读取 `extension.sync` 的代码，修改没有解决明确的业务问题；
- 历史索引、归档与潜在宿主读取仍以 V3 原始复合键为契约；
- 现在 V4 作用域 ID 已合法，原始复合键不存在分隔符碰撞。

因此本轮已恢复原实现：`owner, 'extension.sync', \`${campaignId}:${worldlineId}\``。IS-04 增加了确定性断言，确认 `event_commit` 后该 stamp 仍以原始复合键写入。

## 4. 历史标识符兼容策略

- V4 尚未部署，不存在已发布的生产 V4 作用域数据。
- V3 历史存档中若存在不符合上述格式的标识符，本轮**不读取猜测、不静默改写、不迁移数据**；既有 V3 工具与读取路径保持原行为，仍可访问这些历史档。
- V4 管理面和执行面对此类作用域返回 `invalid_arguments`，由 NOA 通过已批准的设定清单与开局模板在新 V3-合法作用域上重新建立，而不是就地重命名。
- `campaignCreateV3()` 对 `QA-*` / `wl-qa` 的 `campaign_create` 专用限制不属于标识符格式约束；本轮未把该业务限制扩到 V4 restart，以免改变 V4 验收语义。若 NOA 要求，可另行明确。

## 5. 确定性测试

| 测试 | 覆盖 |
|---|---|
| IS-01（修订） | 合法 V3 Campaign 配合含 `:` 的 actionId，以及 `_` 通配符与大小写 Campaign，V4 前缀索引仍隔离。 |
| IS-02（修订） | 合法 V3 Campaign 配合含 `:` 的 assetId，以及 `_` 通配符 Campaign，资产列表只返回本线。 |
| IS-03（修订） | 非法 Campaign/Worldline 在 `publishSettingDocument`、restart、setting view、`action_manage`、`action_execute` 前被拒绝；写入前后全局 index/doc/revision/tx/event 计数不变。 |
| IS-04（新增） | 两条合法世界线的 Manifest、Working、State、Memory、RNG、事件、事务、回执与检查点独立；第二线创建后第一线快照完全不变；相同 eventId/幂等键双线提交；跨线回执与检查点拒绝；RNG cursor 独立；`extension.sync` 原始键保留。 |
| IS-05（新增） | 目标存在孤立 Manifest 或 Working 文档时 restart 返回 `worldline_exists`，不留 revision/tx/event，原孤立文档版本、正文与摘要不变。 |
| INC-01～INC-26 | 原有 INCIDENT-001 确定性并发回归保留并通过。 |

定向结果：

- `reports/noa-v4-review-002-scope-isolation.log`：8/8 PASS。
- `reports/noa-v4-review-002-all-v4.log`：23/23 PASS。
- `reports/noa-v4-review-002-incident.log`：26/26 PASS。

## 6. 完整 Gate

Gate 锁定提交：`a8fc01f8f812727ab8f2ad689a9a98f12d01c5a1`

```bash
cd /d/code/noa-library
NOA_GATE_COMMIT=a8fc01f8f812727ab8f2ad689a9a98f12d01c5a1 \
NOA_GATE_TIMEOUT_MS=1800000 \
npm run test:gate
```

结果：**320 PASS / 0 FAIL / 0 SKIP**；`commitMatch=true`、`worktreeClean=true`、`smoke=true`、`build=true`、`boundary=true`、`typecheck=true`。

- Tested tree：`ad8d2ea8c5cbdeb8843360ca629adffa3174d7d7`
- 源码清单：184 文件，根 SHA-256 `e4909862f6c4c86e3a771dfdf945762308632dfac7c332ec2869f0b7e584b74d`
- Gate 报告：`reports/local-gate.json`
- Gate 日志：`reports/noa-v4-review-002-gate.log`

首次并行 Gate 进程在 `tests/noa-adapt-002-phase-c-task1-protocol.test.ts` 上停滞且未产出报告；该测试单独运行 6/6 PASS。已终止停滞进程并在同一锁定提交上重跑，以上为最终有效 Gate 结果。

## 7. 差异规模

整改提交相对锁定基线：2 文件，`+299 / -50`（生产源码 `+51/-13`，测试 `+248/-37`）。

相对 `origin/main@6b4549f`，统计截至整改提交 `a8fc01f`，不含随后证据归档提交：

| 类别 | 规模 |
|---|---|
| 生产源码 | 5 文件，`+1019 / -6` |
| 测试 | 5 文件，`+1494 / -0` |
| 方案文档 | 5 文件，`+616 / -0` |
| 验证日志 | 18 文件，`+5109 / -0` |
| Gate/清单 JSON | 2 文件，`+76 / -51` |

无 schema、drizzle、migration 变更。

## 8. 证据索引

| 证据 | 路径 |
|---|---|
| 完整 Gate 报告 | `reports/local-gate.json` |
| 完整 Gate 日志 | `reports/noa-v4-review-002-gate.log` |
| 源码清单 | `reports/source-manifest.json` |
| 作用域隔离专项 | `reports/noa-v4-review-002-scope-isolation.log` |
| V4 全专项 | `reports/noa-v4-review-002-all-v4.log` |
| INCIDENT-001 回归 | `reports/noa-v4-review-002-incident.log` |
| 本报告 | `reports/noa-v4-review-002-scope-isolation.md` |

证据归档提交：`63c27843f7ab3a7ae7f9a1b9e3db0e8b1042dc49`。

`reports/performance.json` 与 `reports/v21-scale.json` 为 Gate 生成的时序噪声，不纳入证据提交。

## 9. 边界与送审申请

本轮未新增功能，未重构 Action SDK，未扩大 UI 设计，未提前实现 Timeline、IoC、fork、NG+、自动切换、批量迁移或其他 V4 切片。

请 Seraphine 基于 `a8fc01f8f812727ab8f2ad689a9a98f12d01c5a1` 与本证据包重新执行独立源码复核；NOA 在隔离环境执行业务验收。生产发布门禁保持 HOLD；未经复核、验收和 Sites 正式发布流程不得放行。
