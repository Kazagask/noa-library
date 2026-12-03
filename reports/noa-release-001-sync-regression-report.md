# NOA-RELEASE-001 / Phase 0 — Sites 修复成果同步与完整回归报告

- 报告时间：2026-12-04 GMT+8
- 仓库：`D:\CODE\noa-library`
- 任务分支：`feature/noa-infra-001`
- 本轮职责：同步、核对、回归、归档、合并。未重新开发、未重构、未扩 Runtime、未进行新一轮整改。

## 1. 同步前后 HEAD SHA

| 项目 | SHA |
| --- | --- |
| 同步前本地 HEAD / 远端候选（fetch 前） | `024996767db580ded2a8e3168d83951a42e9b704` |
| `git fetch --all --prune` 后远端候选 HEAD | `9b10b94660f9a5f2ad7f4820e998e554ed5619a9` |
| 同步后本地 HEAD | `9b10b94660f9a5f2ad7f4820e998e554ed5619a9` |
| 同步前 `origin/main` | `d259a6b8b19ef3d3ce3694abf5ed51f611e478bb` |
| 同步前本地 `main` | `88f273b3d715eb2141a75e39327cdaa72e867287` |

- 同步前工作区：无未提交修改、无暂存修改、无 stash、无未跟踪文件。已建立本地保护引用 `refs/backup/pre-release-20261204/feature-noa-infra-001` 与 `refs/backup/pre-release-20261204/main`，不改动任何提交。
- `git fetch --all --prune` 成功；远端唯一变化为 `0249967..9b10b94 feature/noa-infra-001`。
- 同步方式：`git merge --ff-only origin/feature/noa-infra-001`，无 force、无 rebase、无 squash；同步后本地与远端一致。

## 2. Sites 独立修复提交包含性检查

| 提交 | 主题 | 是否包含于候选 HEAD |
| --- | --- | --- |
| `11f556c330e430f4ad34d7f08569745cbbe179ee` | `fix(uat): allow authenticated isolated maintenance unfreeze` | 是（HEAD 的父提交） |
| `9b10b94660f9a5f2ad7f4820e998e554ed5619a9` | `Support legacy MCP runtime revision in isolated V3` | 是（HEAD 本身） |

- W 上一轮推送的 `0249967` 仍为候选 HEAD 祖先；`候选...本地` 分叉计数为 `2 0`，不存在本地独有提交。
- 两个 Sites 提交共修改 6 个文件：`apps/sites/src/recovery-batch.js`、`apps/sites/src/storage-v3.js`、`apps/sites/src/tools.js`、`apps/sites/src/worker.js`、`docs/noa-infra-003-min-batch-recovery.md`、`tests/noa-uat-001-rpg-functional-remediation.test.ts`。
- 结论：Sites 独立修复已全部包含在候选 HEAD 中；无本地与远端提交冲突，无需以旧本地版本覆盖；未重新实现任何已验收功能。

## 3. INFRA-001 实际部署 SHA 与候选分支差异

- 证据说明：仓库、当前工作区与可检索知识源中均不存在独立命名的“INFRA-001 最终部署回执”文件。本轮依据 NOA 在本任务中明确陈述的事实——“部分问题已由 Sites 独立完成源码修复、提交、部署，并通过 NOA 实际业务验收”——结合远端 Git 状态确定当前发布基线。
- 实际部署基线（Sites 已部署 HEAD）：`9b10b94660f9a5f2ad7f4820e998e554ed5619a9`，包含 `11f556c330e430f4ad34d7f08569745cbbe179ee`。
- 候选分支 HEAD：`9b10b94660f9a5f2ad7f4820e998e554ed5619a9`。
- 两者源码树差异：**0 文件、0 行**；树对象均为 `ac5b1ec1c1fe9520c3f317aa2abd951d2cf0abaa`。
- 与 W 同步前本地 HEAD 的差异：2 个提交、6 个文件（见第 2 节），即 Sites 的独立修复，已全部接受。
- 历史 INFRA-001/003 隔离 V3 托管基线（`ecc3c82`、`dd51b80`）记录于 `reports/sites-deployment-handoff.md`；该文档明确历史回执不能替代当前候选。本轮未重新导入、未迁移、未解冻、未切流，仅做源码一致性核对。
- 结论：待合并源码与 Sites 已部署源码一致；不存在以旧本地 HEAD 覆盖 Sites 修复的情形。

## 4. 完整回归报告

执行命令：

```bash
NOA_GATE_TIMEOUT_MS=1800000 node scripts/test-gate.mjs
```

- 前置：从同步后的源码重建 `apps/sites/dist/server/index.js`（git-ignored），SHA-256 `f4995eebc511f7632a0eebdf9d876b84b61fc7fb9b3cc348a515dc333d135d83`，避免旧 bundle 影响 Miniflare E2E。
- 说明：首次按默认 600s 命令超时运行，测试执行到第 127 项时被脚本内置超时终止（非测试失败）；重跑仅提高命令超时，所有判定标准未变。

结果（`reports/local-gate.json`）：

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
  "tests": { "pass": 251, "fail": 0, "skipped": 0, "ms": 684437 },
  "commit": "9b10b94660f9a5f2ad7f4820e998e554ed5619a9",
  "testedTree": "ac5b1ec1c1fe9520c3f317aa2abd951d2cf0abaa",
  "worktreeDirty": false
}
```

- 源码清单：172 文件，根 SHA-256 `0e5e2065c25624c29873e31894bf34e9810ce1acc810604e82aacd5e2f7c2423`。
- MCP smoke：通过，`tools/list` 返回 36 个工具（含 `recovery_unfreeze`）。
- 新增 Sites 修复的针对性覆盖已包含在 251 项内：INFRA-007B 隔离 machine unfreeze 鉴权/审计测试、INFRA-008 旧客户端 revision 省略与幂等重放/并发冲突测试。
- 本轮未修改源码、配置或 MCP Schema；未新增功能；未执行迁移、解冻、切流；未 force push。

## 5. 归档产物

- `reports/local-gate.json`、`reports/source-manifest.json`、`reports/performance.json`、`reports/v21-scale.json`：由本次回归重新生成。
- `reports/noa-release-001-sync-regression-report.md`：本报告。
- `reports/noa-release-001-sites-deployment-handover.md`：Sites 部署交接清单。
