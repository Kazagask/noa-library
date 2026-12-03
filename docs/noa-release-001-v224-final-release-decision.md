# NOA-RELEASE-001 — V2.2.4 正式发布裁决

- 裁决时间：2026-12-04 GMT+8
- 仓库：`Kazagask/noa-library`
- 目标分支：`main`
- 用户陈述的候选分支：`feature/v2.2.4-storage-reliability` @ `9d18b2684237e9f1aed51d98231b6089803b62c7`
- 本轮职责：仅 W 的工程发布收口与主分支合并；不执行 Sites 部署、不操作正式 D1、不执行生产数据迁移或权威切换。

## 1. 裁决结论

**ENGINEERING GO / 条件性发布收口：NOA 隔离 V3 长周期业务 UAT 结论 PASS WITH NOTES 已接受，工程侧允许将 `main` 作为正式发布源码基线。**

条件与边界：

1. 业务 UAT 的 PASS WITH NOTES **不能替代**基础设施专项托管验收；第 4 节列出的证据缺口必须明确保留，由 Sites 在正式部署前确认或补齐。
2. `publish_on_push` 保持 **NO-GO**，不自动触发生产部署；历史 NO-GO 报告全部保留，不改写。
3. W 不执行任何托管部署、D1 写入、数据迁移、恢复、解冻或权威切换；完成后由 Sites 独立执行正式部署与数据迁移。

## 2. 发布范围与分支核对

- `git fetch --all --prune` 后确认：候选 `9d18b268…` 是 `main` 的祖先；`main` 领先候选 **81 个提交**，候选领先 `main` **0 个提交**。
- 因此候选分支是历史基线，不能作为最终发布源。所有已验收修复位于 `main` 的祖先链中：

| 提交 | 内容 | 是否在发布源 main |
| --- | --- | --- |
| `9d18b2684237e9f1aed51d98231b6089803b62c7` | V2.2.4 存储可靠性候选 | 是 |
| `4075ba0b6d1611bff30875deb12185b03958ce7b` | INFRA-006B 迁移凭据隔离 | 是 |
| `b0698b3fcc62f2ce9687f3f2861c2a516741c63d` | UAT-001 RPG 功能整改 | 是 |
| `024996767db580ded2a8e3168d83951a42e9b704` | UAT-001 证据提交 | 是 |
| `11f556c330e430f4ad34d7f08569745cbbe179ee` | Sites INFRA-007B machine unfreeze | 是 |
| `9b10b94660f9a5f2ad7f4820e998e554ed5619a9` | Sites INFRA-008 legacy runtime revision | 是 |

- 上述 Sites 修复**不在**旧候选分支中；若从旧候选发布将丢失已验收修复。故最终发布源采用 `main`，而不是回退到 `feature/v2.2.4-storage-reliability`。
- 敏感数据扫描：仓库跟踪文件中未发现真实 Secret、恢复凭证、临时环境配置或 UAT 游戏状态落库；`campaigns/demo/memory/by-entity/secret.archive-key.json` 是公开 DEMO 的虚构实体数据，非凭据；`tests/fixtures/r1550-persona.json` 是既有测试夹具。

## 3. 已有验收证据汇总

| 类别 | 证据 | 结论 |
| --- | --- | --- |
| 本地完整回归 | `reports/local-gate.json`，commit `26d066b60ff165797bdb2159a85dd1623a4329b8`，251/251、0 失败、0 跳过，8/8 检查 true | 通过 |
| V2.2.4 深度校验 | `reports/final-acceptance.json`，674/674，R1365 正式备份只读 | 通过（历史正式备份） |
| 恢复校验 | `docs/noa-infra-002-r1550-offline-recovery.md`、`reports/r1365-migration-verification.json` | 本地/离线通过；托管恢复专项见第 4 节 |
| INFRA-001 独立 MCP 复核 | `docs/noa-adapt-002-independent-review.md`：`finalized`、`v3/frozen=1`、generation `b61885ba-02f6-4f0e-aa54-79570d544411`、397/397 批、15182/15182 行、38/38 段、443/443、State/Memory/RNG `1550/876/657` | 通过（历史基线 `ecc3c82`/`dd51b80` 时点） |
| Persona 迁移 | `reports/noa-adapt-004-dry-run.json`、`noa-adapt-004-phase-b-persona-authority-report.md`、`noa-adapt-004-independent-review-remediation.md` | 本地/独立复核通过；未执行生产迁移 |
| MCP 契约兼容性 | `reports/noa-adapt-003-hosted-mcp-contract-persona-report.md`、`reports/noa-uat-001-rpg-functional-remediation.md`；`tools/list` 36 项；`runtime_execute` 旧客户端可省略 `expectedRevision`（仅隔离 GM），`memory_recall` 兼容字符串游标，`state_read` 支持 `itemKey`/`entityId`/嵌套 `paths` | 源码与本地验证通过；托管连接器缓存由 Sites 刷新 |
| NOA 业务 UAT（本轮） | 用户裁决：PASS WITH NOTES。State `1550→1667`、Memory `876→948`、RNG `657→702`；覆盖修炼、突破、科研、产业、NPC 互动、跨世界叙事、契灵、技能演进、复杂战斗及连续事务提交；无新 P0 | 接受 |
| 数据库迁移兼容性 | `apps/sites/drizzle/0000_vault.sql`、`0001_shards.sql` 为增量脚本；跟踪 SQL 中无 `DROP`/`TRUNCATE`/`DELETE FROM`/`ALTER TABLE`；迁移幂等与断点是 `tests/noa-infra-003.test.ts` 覆盖范围 | 静态与本地验证通过 |

## 4. 明确缺失的专项证据（不得以业务 UAT 替代）

以下缺口来自 `docs/v224-final-go-no-go.md`、`docs/v224-hosted-fixes.md`、`docs/v224-capacity-audit.md`、`reports/noa-infra-003-v3-mainline-gate-handoff.md`、`reports/sites-deployment-handoff.md`。历史报告保持原样，未被本轮修改：

1. 真实托管 D1 的 1x/5x/10x 长周期读写、每表最大单行、P50/P95、`rows_read/written` 原始回执。
2. 跨请求 build 续跑、超时、重复提交、chunk 缺失/损坏、迁移中断故障注入的托管回执。
3. 托管归档全分页重组与大归档回导回执。
4. 托管 checkpoint 3MB+ 保存/恢复及 rows/P50/P95 证据。
5. 冻结后 `rollbackToV2` 切回 V2、确认 V2 可写且 V3 数据保留的回滚演练回执。
6. 当前发布源 `26d066b`/`9b10b94` 的 Machine API 双层链路托管回执；历史 `7/7`、`37/38`、`443/443` 与 `ecc3c82`/`dd51b80` 复核只覆盖旧基线。
7. `publish_on_push` 外部控制平面：已归档 NO-GO，未实现、不得启用。

这些是**证据缺口**，不是本轮新增的代码缺陷；正式部署前由 Sites/NOA 裁决是否接受风险或补齐。

## 5. 发布门禁与锁定值

- 执行命令：`NOA_GATE_TIMEOUT_MS=1800000 node scripts/test-gate.mjs`
- 结果：`ok=true`，8/8，`251/251`，0 跳过，`commit=26d066b60ff165797bdb2159a85dd1623a4329b8`，`testedTree=8cd03cb8a86cd8c6d256ed3d33c976ada9857902`，`worktreeDirty=false`。
- 源码清单：172 文件，根 SHA-256 `0e5e2065c25624c29873e31894bf34e9810ce1acc810604e82aacd5e2f7c2423`。
- 构建产物：`apps/sites/dist/server/index.js`，SHA-256 `f4995eebc511f7632a0eebdf9d876b84b61fc7fb9b3cc348a515dc333d135d83`（git-ignored，仅供 Sites 核对）。
- 发布源码锁定 SHA：`26d066b60ff165797bdb2159a85dd1623a4329b8`；最终 `main` HEAD 以本轮发布文档提交为准（见交付回执）。

## 6. 本轮边界

未部署、未操作正式 D1、未迁移、未解冻、未切流、未修改历史 NO-GO 报告、未启用 `publish_on_push`。后续迭代登记见 `docs/noa-release-001-backlog.md`；迁移与回滚要求见 `docs/noa-release-001-migration-rollback-plan.md`；部署交接见 `reports/noa-release-001-final-sites-deployment-handover.md`。
