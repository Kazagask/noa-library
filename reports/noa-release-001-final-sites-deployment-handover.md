# NOA-RELEASE-001 — Sites 正式部署交接清单

- 交接时间：2026-12-04 GMT+8
- 发布源码锁定 SHA：`26d066b60ff165797bdb2159a85dd1623a4329b8`（`main`，含 V2.2.4 候选及全部已验收 Sites 修复）
- 旧候选 `feature/v2.2.4-storage-reliability@9d18b2684237e9f1aed51d98231b6089803b62c7` 仅为历史基线，**不得**作为部署源
- 源码清单根 SHA-256：`0e5e2065c25624c29873e31894bf34e9810ce1acc810604e82aacd5e2f7c2423`（172 文件）
- 构建产物：`apps/sites/dist/server/index.js`，SHA-256 `f4995eebc511f7632a0eebdf9d876b84b61fc7fb9b3cc348a515dc333d135d83`
- 构建命令：`cd apps/sites && node scripts/build.mjs`
- `publish_on_push`：**NO-GO**，禁止自动部署

## 1. 部署前确认

1. 既有隔离 Site / D1 标识、Worker URL、binding `DB` 与隔离性证据。
2. 实际部署 HEAD/产物 SHA 与上述锁定值一致；不一致立即停止。
3. `NOA_REPAIR_OWNER`、`NOA_RECOVERY_OWNER=save481-recovery`、`NOA_RECOVERY_MODE=isolated`、`NOA_ALLOW_LEGACY_GOVERNANCE=0`、`NOA_MACHINE_SECRET`、`NOA_PERSONA_MIGRATION_SECRET` 由平台注入；不应交付明文。
4. 发布裁决第 4 节的基础设施专项证据缺口已完成风险确认或补齐。

## 2. 部署后检查清单

- [ ] Worker 健康、HTTP、`/mcp` `initialize`/`tools/list`/`ping`；`tools/list` 为 36 项并含 `recovery_unfreeze`。
- [ ] `runtime_execute` 显式 `expectedRevision` 仍按客户端观察版本校验；隔离 GM 的旧客户端省略该字段时由服务端取执行时 revision，重放不重复推进 RNG。
- [ ] `memory_recall` 字符串/数值游标、`persona_load` 的 `campaignId`/`cursor`/`limit`/`part`、`state_read` 的 `itemKey`/`entityId`/`paths` 契约可用；旧 connector 缓存由 Sites 刷新，不反向修改源码。
- [ ] `/api/persona-migrate` 只接受 `NOA_PERSONA_MIGRATION_SECRET` / `x-noa-persona-migration-secret`，数据 owner 固定为恢复 owner；旧 repair secret 不可回退。
- [ ] `/api/maintenance` machine unfreeze：错误密钥、非隔离、非修复 owner、多余 `ownerId` 均拒绝；成功调用有 `actor=machine:noa-infra-003` 审计。
- [ ] DEMO / SAVE-481 / Authority Pointer 未被误改；未执行非授权恢复、解冻、迁移或切流。
- [ ] 记录实际部署 HEAD、时间、版本标识与原始回执。

## 3. 本轮 UAT NOTES 承接项

- State Revision `1550→1667`、Memory Revision `876→948`、RNG Cursor `657→702`；已覆盖修炼、突破、科研、产业、NPC 互动、跨世界叙事、契灵、技能演进、复杂战斗及连续事务提交，无新 P0。
- 仍需关注：业务读取预算、历史事实检索、字段投影、GM 手工结算。
- 独立 Backlog：`NOA-SKILL`、`NOA-RUNTIME`、`NOA-PROJECTION`，见 `docs/noa-release-001-backlog.md`；不纳入本次发布范围。

## 4. 边界声明

W 本轮仅做源码收口、门禁、归档与 main 合并；未部署、未操作正式 D1、未迁移、未解冻、未切流。正式部署与数据迁移由 Sites 独立完成，NOA 保留最终业务裁决。
