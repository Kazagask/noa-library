# NOA-RELEASE-001 — Sites 部署交接清单

- 交接时间：2026-12-04 GMT+8
- 发布基线（Sites 已部署且 NOA UAT 接受的 HEAD）：`9b10b94660f9a5f2ad7f4820e998e554ed5619a9`
- 源码树对象：`ac5b1ec1c1fe9520c3f317aa2abd951d2cf0abaa`
- 待合并候选：`feature/noa-infra-001` @ `9b10b94660f9a5f2ad7f4820e998e554ed5619a9`（源码差异 0）
- 本地重建 Worker bundle：`apps/sites/dist/server/index.js`，SHA-256 `f4995eebc511f7632a0eebdf9d876b84b61fc7fb9b3cc348a515dc333d135d83`（git-ignored，仅供核对，不入库）
- 构建命令：`cd apps/sites && node scripts/build.mjs`

## 1. 本次发布的 Sites 独立修复

| 提交 | 能力 | 边界 |
| --- | --- | --- |
| `11f556c330e430f4ad34d7f08569745cbbe179ee` | `recovery_unfreeze` 允许经隔离 machine route 调用 | 仍需 `x-noa-machine-key` 对应 `NOA_MACHINE_SECRET`；如注入认证身份，必须等于 `NOA_REPAIR_OWNER`；审计 actor 固定 `machine:noa-infra-003`；调用方不能选择数据 owner |
| `9b10b94660f9a5f2ad7f4820e998e554ed5619a9` | 旧客户端 `runtime_execute` 可省略 `expectedRevision` | 仅对已认证 GM + `NOA_RECOVERY_MODE=isolated` + 已配置 `NOA_RECOVERY_OWNER` 开放；服务端取执行时 revision；重放使用回执中的 `appliedRevision`；并发冲突返回 `concurrent_write`；QA 调用不得使用该兼容路径 |

## 2. 环境与凭据检查（不交付明文）

- `NOA_REPAIR_OWNER`：Sites 网关认证身份；machine unfreeze 的可选身份校验以它为准。
- `NOA_RECOVERY_OWNER`：固定数据 owner，调用方不可覆盖。
- `NOA_RECOVERY_MODE=isolated`、`NOA_ALLOW_LEGACY_GOVERNANCE=0`。
- `NOA_MACHINE_SECRET`：仅 `/api/maintenance` 使用；旧 repair secret 不再作为迁移凭据。
- `NOA_PERSONA_MIGRATION_SECRET`：仅 `/api/persona-migrate` 使用；与 `NOA_REPAIR_SECRET` 独立。
- D1 binding：`DB`；MCP 协议：`2026-07-28`。

## 3. Sites 侧确认清单

1. 生产 Worker 是否对应 commit `9b10b94660f9a5f2ad7f4820e998e554ed5619a9`（或重构 bundle SHA-256 `f4995eeb...`）。
2. `tools/list` 是否包含 `recovery_unfreeze`；`runtime_execute` 的 `required` 是否已不含 `expectedRevision`（本地 smoke 为 36 个工具）。
3. ChatGPT 连接器缓存/注册是否已刷新；若仍显示旧 schema，属平台缓存问题，不应反向修改已验收源码。
4. machine unfreeze 实测：错误密钥、非隔离、非修复 owner、多余 `ownerId` 参数均应被拒绝；成功调用在 `noa_recovery_audit` 留下 `op=recovery_unfreeze`、`actor=machine:noa-infra-003` 记录。
5. 旧客户端 `runtime_execute` 实测：省略 `expectedRevision` 成功；显式 `expectedRevision` 仍按客户端观察版本校验；重放返回 `duplicate=true` 且不重复推进 RNG；并发写入只有一个成功。
6. 未重新导入 R1550，未改变 DEMO / SAVE-481 / Authority Pointer，未执行解冻切流；本轮只做源码同步与回归。
7. 凭据隔离未回退：`/api/persona-migrate` 不接受 repair secret 回退，数据 owner 仍固定为恢复 owner。

## 4. 遗留问题（统一进入下一轮 UAT，本轮不处理）

- `memory_traverse` 可恢复分页：服务端尚无真实 cursor/limit，未做虚假 Schema 声明。
- 技能/科研当前态建模：数据存在于 `state/extension`，阶段/预算/到期时间等字段需 NOA 业务确认，不在本轮硬编码重建。
- 聊天群成员注册表、群组索引与认知权限：P2，留待 Round 02 集中验证。
- 托管 connector 缓存/注册刷新：由 Sites 在部署后执行。

## 5. 边界声明

本清单只记录同步、核对、回归与交接事实。未部署到任何托管实例、未执行托管验收、未调用 Hosted QA、未修改正式数据或 Authority Pointer；Sites 的部署与 NOA 业务验收结论沿用 NOA 在本任务中的陈述，本轮不重复声称。
