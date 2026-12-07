# NOA-RELEASE-001｜INCIDENT-001 发布合并与验证报告

## 0. 裁决与授权边界

- NOA-INCIDENT-001 系列独立评审最终裁决 **PASS**，事故整改全部关闭；不再开启 INCIDENT-001D，不引入 V4。
- 本轮仅授权 **源码合并与验证**；W **未部署生产、未连接正式 MCP、未操作正式 D1、未执行数据库迁移、未执行正式业务恢复**。
- `campaign_create` 已正式上线；本次 **不是** 用事故分支覆盖生产，而是以当前实际生产源码为基线做发布合并。
- 正式发布仍由 **Sites** 执行，业务验收仍由 **NOA** 执行；本报告提供最终发布复核材料。

## 1. 基线、合并对象与分支

| 项目 | 完整 SHA |
| --- | --- |
| 实际生产源码基线（`origin/hotfix/campaign-create`） | `23c67b9aa5f03a281557a3cd829b7ecb95d1e0c3` |
| 事故整改分支（`incident/noa-incident-001`） | `59c389aa5a63d31e59df62c0cb3574b11b6c4d48` |
| 发布合并提交 | `e49a3ceb20a19367101c903e724562421cfcb4a7` |
| 合并语义冲突修复提交（Gate 锁定源码） | `cb524b0fa5dc1806efd469547b8962180dec4da2` |
| 发布合并分支 | `release/noa-incident-001-merge` |

基线 `23c67b9` 的祖先链包含已上线内容：`bac36e6`（生产权威维护围栏）、`401ef73`（QA 备份精确 V2 head 校验）、`5c03401`（V3 旧客户端 RNG 兼容）、`4e1e77f`/`7a14ff0`（`campaign_create` 与 Campaign 级并发唯一性）、以及 `23c67b9`（`extension_refresh` MCP inputSchema 修复）。合并后这些内容均保留。

## 2. 冲突处理

### 2.1 文本冲突

仅 4 个生成型报告文件出现 Git 文本冲突，均按“保留生产基线生成证据、随后由 Gate 重新生成”处理：

| 文件 | 处理 |
| --- | --- |
| `reports/local-gate.json` | 取生产基线内容；Gate 在 `cb524b0` 上重新生成 |
| `reports/source-manifest.json` | 取生产基线内容；Gate 在 `cb524b0` 上重新生成 |
| `reports/performance.json` | 时序噪声型生成报告，保留生产基线内容（仓库既有惯例） |
| `reports/v21-scale.json` | 时序噪声型生成报告，保留生产基线内容（仓库既有惯例） |

事故侧归档证据（`reports/noa-incident-001-*.log`、`reports/noa-incident-001-concurrency-rca.md`）与热修复侧归档证据均保留，未删除或覆盖。

### 2.2 语义冲突（必要修复）

`storage-v3.js` 文本自动合并成功，但专项测试发现一处语义冲突：

- `campaign_create` 在生产基线中调用 `writableAuthority()` 时使用旧契约 `const frozen = await writableAuthority(...); if (frozen) return frozen;`。
- INCIDENT-001A 将 `writableAuthority()` 改为返回 `{ failure }` 或 `{ pointer, statement }`；自动合并后 `campaign_create` 把成功对象当作错误返回，专项测试 6 失败 / 4 取消。
- **最小修复**：仅改为 `const authority = await writableAuthority(...); if (authority.failure) return authority.failure;`，提交 `cb524b0`。
- **未扩大范围**：未给 `campaign_create` 新增原子 Authority fence、未恢复 owner-global CAS、未改 schema、未加迁移、未引入 V4。`campaign_create` 仍保持其上线时的权威预检语义。

`git diff --check 23c67b9..cb524b0 -- apps packages scripts tests` 通过；归档日志中原有的行尾空格不属于源码差异。

## 3. 合并差异范围

- 完整摘要：`reports/noa-release-001-incident-001-merge-diff-summary.txt`
- 源码与测试补丁：`reports/noa-release-001-incident-001-merge-source.diff`（1403 行）
- `git diff --stat 23c67b9..cb524b0`：**16 files changed, 3960 insertions(+), 80 deletions(-)**；其中生产源码仅 `apps/sites/src/storage-v3.js`，测试 1 改 1 增，其余为事故专项证据归档。
- 相对生产基线，`apps packages scripts` 中仅 `apps/sites/src/storage-v3.js` 变更；`apps/sites/drizzle` 与 `schemas` **零差异**。
- 相对事故分支，合并后新增/保留的热修复上线源码文件为 `authority-matrix.js`、`storage-v3.js`、`tools.js`、`vault.js`、`worker.js`、`tool-protocol.ts`，与预期一致。
- 已核验保留：`tools.js` 中 `extension_refresh` 的修复后 Schema 为 `{}`；`campaign_create` 注册、权限矩阵与 Worker 分发仍在。

## 4. 双方专项测试保留与结果

| 专项套件 | 文件 | 合并后结果 |
| --- | --- | --- |
| NOA-HOTFIX-001 campaign_create | `tests/noa-hotfix-001-campaign-create.test.ts` | **12/12 PASS**，日志 `reports/noa-release-merge-hotfix-001-specialized.log` |
| NOA-INCIDENT-001 并发整改 | `tests/noa-incident-001-concurrency.test.ts`（INC-01～26） | **26/26 PASS**，日志 `reports/noa-release-merge-incident-001-specialized.log` |

`tests/noa-adapt-002-phase-b-rework.test.ts` 的既有 checkpoint SQL 文本匹配器调整已保留，测试语义未变。

## 5. 完整 Gate 结果

- 命令：`NOA_GATE_COMMIT=cb524b0fa5dc1806efd469547b8962180dec4da2 NOA_GATE_TIMEOUT_MS=1800000 npm run test:gate`
- 结果：**ok=true，GATE_EXIT=0**
- 测试：**297 PASS / 0 FAIL / 0 SKIP**
- 检查项：`tests=true`、`skipped=true`、`worktreeClean=true`、`commitMatch=true`、`smoke=true`、`build=true`、`boundary=true`、`typecheck=true`
- `worktreeDirty=false`；`declaredCommit` 与实测 `commit` 均为 `cb524b0fa5dc1806efd469547b8962180dec4da2`
- 证据：`reports/noa-release-merge-gate.log`、`reports/local-gate.json`

297 = 生产基线 270 项 + 事故专项新增 26 项 + 合并后新增 1 项（源码清单/测试集合差异），双方专项测试均被完整纳入。

## 6. 源码清单与 Worker 构建证据

| 项目 | 值 |
| --- | --- |
| 源码清单文件数 | **179** |
| 源码清单根 SHA-256 | `3c4bf9b887bab019c2f658f38c50c0cd80b2639db2cc67ef1e9c6e43a3a1512d` |
| 清单文件 | `reports/source-manifest.json` |
| Worker 构建命令 | `cd apps/sites && node scripts/build.mjs` |
| Worker 产物 | `apps/sites/dist/server/index.js`（gitignored，未提交） |
| Worker SHA-256 | `d2bff2ca46aa8c96e5334c062b7e17acba19f167bb0761ccf7d2074482304d9d` |
| Worker 字节数 | **670,659** |
| 语法校验 | `node --check apps/sites/dist/server/index.js` 通过 |

179 个文件同时包含 `noa-hotfix-001-campaign-create.test.ts` 与 `noa-incident-001-concurrency.test.ts`，是双方专项测试均进入发布源码树的直接证据。Sites 发布时须以源码提交 `cb524b0…`、清单根哈希 `3c4bf9b8…` 重新构建并记录自身产物哈希；本报告 Worker SHA 仅为本地一致性验证产物，**未部署**。

## 7. 最终发布复核结论

- 独立评审已最终 PASS；本轮 Gate 297/297、双方专项 12/12 + 26/26、源码与测试差异检查通过，工程复核满足合并 `main` 的条件。
- 合并 `main` 仅同步 Git 主干与下一次正式发布源码；不构成生产部署、数据库迁移或业务恢复授权。
- 未开启 INCIDENT-001D，未引入 V4，未扩大业务整改范围。
- 正式发布由 Sites 执行，业务验收由 NOA 执行；发布对象哈希不符时不得发布。

## 8. 正式发布与业务验收

- INFRA-001 隔离验收通过后，Sites 于 2026-12-07 17:10:37（北京时间）完成正式 Site v17 部署。部署 ID 为 `appgdep_6b167803c1608191ac197da488edaf80`，Sites 发布提交为 `8a294157204e78479e4f1d114e0e7aabc35d6ff2`，Git tree 与锁定源码 `cb524b0fa5dc1806efd469547b8962180dec4da2` 一致。
- 实际部署 Worker 的 SHA-256 为 `d2bff2ca46aa8c96e5334c062b7e17acba19f167bb0761ccf7d2074482304d9d`，与 W 的产物一致。正式 v16 归档保留为回滚对象。
- **正式 MCP 业务验收通过**，依据用户于 2026-12-07 的验收确认。
- 发布合并分支和 `main` 在记录本节前均指向 `1ad99575ee69b0e2415ddd96c3fcb620cfe174f3`，发布源码已在主干。
