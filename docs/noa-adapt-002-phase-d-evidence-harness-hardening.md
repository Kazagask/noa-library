# NOA-ADAPT-002 · Phase D 证据 Harness 加固报告

状态：**HARNESS HARDENING COMPLETE — AWAITING INDEPENDENT REVIEW**。

本报告只记录第二批隔离 QA 证据 Harness 的文件安全与元数据一致性修复。历史批次报告、Ground Truth、业务实现、RPG-03B 裁决均未修改；未 merge、未 deploy、未启动 Phase E。H-01～H-08 的完整验证记录见 `docs/noa-adapt-002-phase-d-harness-validation.md`。

## 1. 修复范围

| 问题 | 修复 |
| --- | --- |
| 固定临时目录 `noa-phase-d-qa-isolated` 被脚本整体删除 | 改为 `mkdtempSync(join(tmpdir(), 'noa-phase-d-qa-'))` 生成每次运行唯一目录；删除前校验它位于 OS temp、名称前缀归属正确、是真实目录且不是符号链接；只删除本运行创建的那个目录 |
| 固定证据目录 `reports/phase-d-evidence/` 被覆盖 | 新运行写入 `reports/phase-d-evidence-runs/run-<timestamp>-<random>/`；所有 JSON 用 `flag:'wx'` 创建，已存在文件不会覆盖；显式 `--evidence-dir` 必须是该根目录的直接子目录且尚不存在 |
| 初始化阶段不在清理保护内 | 从环境变量检查、备份解析、DB 创建、migration、activate 到全部案例执行，统一包在 `try/finally`；DB 在 `new D1Sqlite()` 后立即登记，初始化失败也会关闭并删除其 QA 文件 |
| Receipt 的 `historicalSourceScope` 实现与文档不一致 | 文档声明事件/回执/历史记忆文档均增加来源作用域；脚本此前只给 events 与 memory docs 增加，未给 receipts 增加。现已为全部 1559 条 receipt 写入 `historicalSourceScope={campaignId:'SAVE-481',worldlineId:'wl-main'}` 并断言校验 |
| R1550 备份定位不清 | 备份明确为外部前置输入：必须显式传 `--backup=<path>`；预期 SHA-256 固定为 `80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3`；缺参、缺文件或哈希不符均在创建证据目录和 QA 目录之前失败 |

加固后的 Harness：`scripts/phase-d-second-batch.mjs`，SHA-256 `66b4d19f6da4771b0395a12cf23dec0c5cfa195bc3ebb4ac7fc8ed5437868ff9`。独立 proof 脚本 SHA-256：repeat `3b6336e9…`、negative `401f5fe6…`、receipt `45ebd7db…`、final validation `4ce1c538…`。

复现命令：

```bash
cd D:/CODE/noa-library
node scripts/phase-d-second-batch.mjs --backup=D:/CODE/noa-library/backups/R1550/noa-library-backup.json
```

## 2. 原始证据不可覆盖

原始 15 份证据仍位于 `reports/phase-d-evidence/`，未改名、未重写、未删除。其整体 SHA-256 摘要为 `aa01b89fdca7788340533f61ca23a1d436ee9ef5dfdc333959899d7dc8bbc543`，等于 `docs/noa-adapt-002-phase-d-evidence-index.md` 记录的 15 个文件哈希集合。

首次历史执行的 `phase-d-source-mapping.json` 仍保留原映射哈希 `3b419dbb3695b41c25795fbe4aeb2fee6273684cea74212a62f391882b3850ee`，没有为了修复脚本而回填。加固后的新运行因补齐 receipt 来源字段，映射后文档 SHA-256 变为 `a0042d6f2a512e7a4124267cf298c0f46e683ecba3048893396248fa1cf9e637`；这是新派生 Fixture 的哈希，不是对历史报告的修订。

## 3. 安全重复运行证明

新增proof脚本：`scripts/phase-d-evidence-harness-repeat-test.mjs`。执行命令：

```bash
cd D:/CODE/noa-library
node scripts/phase-d-evidence-harness-repeat-test.mjs --backup=D:/CODE/noa-library/backups/R1550/noa-library-backup.json
```

该脚本在独立的重定向 temp 根下创建三个哨兵：旧固定目录名 `noa-phase-d-qa-isolated/canary.json`、无关 temp 目录、无关 repo 目录；随后连续运行 Harness 两次并比较路径、哈希、mtime 与文件内容。

机器可读证明：`reports/phase-d-harness-hardening/repeat-run-proof-2026-11-30T01-45-28-030Z.json`，裁决 `PASS`。

| 项目 | 第一次运行 | 第二次运行 |
| --- | --- | --- |
| 证据目录 | `reports/phase-d-evidence-runs/run-20261130T014528190Z-zdC9dV` | `reports/phase-d-evidence-runs/run-20261130T014547560Z-w93NcN` |
| 新证据文件数 | 16（原 15 类 + `run-manifest.json`） | 16 |
| 目录哈希 | `1e22b2db6fc1d2e04cd063054a08e7f8ce8349c8b69dedd3665719e40a63d3bd` | `b1606f98a4cc49925149b9161e66ec94c305cf573c03f649d514b795d56d1e05` |
| QA temp 根删除 | 是 | 是 |
| 裁决分布 | SYNTHETIC PASS 6 / FAIL 1 / BLOCKED 4 | SYNTHETIC PASS 6 / FAIL 1 / BLOCKED 4 |

已验证断言：

1. 第二次运行使用不同证据目录，没有复用第一次目录。
2. 第二次运行没有删除或修改第一次运行的任何证据文件。
3. 原始 15 份证据的逐文件 SHA-256 全部保持不变。
4. 外部 R1550 备份 SHA-256 保持不变且等于预期值。
5. 旧固定 temp 目录名的哨兵文件存活，证明不再删除固定目录。
6. 无关 temp 目录与无关 repo 目录的路径、大小、mtime、哈希均未变化。
7. 两次 QA temp 根都从重定向 temp 根中清除。
8. 新映射记录 `receiptScopesAdded=1559`，证明 receipt 来源字段修复生效。
9. RPG-03B 仍为 `FAIL`；没有修复案例、没有改写 Ground Truth。

## 4. 外部输入失败验证

在不创建证据目录或 QA 目录之前，三种错误均退出码 1：

| 场景 | 错误信息 |
| --- | --- |
| 未传 `--backup` | `R1550 backup is an external prerequisite: pass --backup=<path>` |
| 备份路径不存在 | `R1550 backup missing or not a file: ...` |
| 备份 SHA-256 不符 | `R1550 backup SHA-256 mismatch: expected 80babb0b..., got 4a5ce064...` |

上述三项验证前后 `reports/phase-d-evidence-runs/` 目录数量均为 2，说明失败路径没有创建新的运行目录。

另做了初始化失败清理验证：在设置 `NOA_DB_PATH` 禁忌变量后调用 Harness，证据目录创建在 `reports/phase-d-evidence-runs/run-20261130T014706347Z-R5TVm9`，QA 临时根创建在 `C:\Users\kazag\AppData\Local\Temp\noa-phase-d-qa-GnIdBJ`。脚本在 env 断言处退出码 1；`phase-d-cleanup.json` 记录 `aborted=true`、`cleanupError=null`、该 QA 根 `removed=true`，复查 `qa_root_exists=false`。这证明初始化阶段的目录也在 `finally` 清理保护范围内。该失败运行保留为加固验证记录，不覆盖任何历史证据。

## 5. 边界声明

- 未修改 RPG-03B 断言、证据或裁决；它仍为 `FAIL`。
- 未修改 Ground Truth、第一批五份文档、第二批历史报告与历史证据索引。
- 未修改任何业务实现；变更仅限证据 Harness、新增 proof 脚本和本报告。
- 回归验证 `npm test` 为 169/169；测试自动生成的 `reports/performance.json`、`reports/v21-scale.json` 数值抖动已恢复为 HEAD 内容，不计入本次交付。
- 未打开正式环境、未 merge PR #9、未 deploy、未启动 Phase E。
