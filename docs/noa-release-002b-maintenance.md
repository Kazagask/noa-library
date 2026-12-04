# NOA RELEASE-002B 正式权威维护

正式库继续 HOLD。此候选仅可用于独立 QA。

## 授权

- 专用 POST 路由 `/api/production-maintenance`。需要 `NOA_PRODUCTION_MAINTENANCE=enabled`、固定 `NOA_PRODUCTION_OWNER`、固定 `NOA_PRODUCTION_ACTOR` 和独立 `NOA_PRODUCTION_MAINTENANCE_SECRET`。隔离恢复模式不能使用此路由。Sites Service Access 凭据由网关处理。若网关注入登录身份，必须与配置 actor 一致。无登录身份的获授权机器调用使用固定配置 actor 标记审计。请求不得指定数据 owner。
- `persona` 额外需要独立 `NOA_PRODUCTION_PERSONA_SECRET` 及请求头 `x-noa-production-persona`。解冻另需 `NOA_PRODUCTION_RELEASE_SECRET` 和 `x-noa-production-release`。主凭据通过 `x-noa-production-maintenance` 注入。
- 每次写入携带唯一 `idempotencyKey`；重放仅返回匹配指纹的已保存回执。回执存于 `noa_production_receipt`，包含操作、actor、请求指纹和提交结果。不要记录请求头。
- 构建、验证、Persona 和权威变更共用有期限的维护租约。每次核心数据提交都在同一 D1 批次验证租约。崩溃后，等待租约过期，再以原幂等键在同一会话续跑。

## 顺序

1. `status` 只读。比对站点、D1、实际 owner 及现网 V2 epoch、Storage Revision，确认生产前置审批。
2. `pause` 提交 `expectedEpoch`、`expectedStorageVersion`。成功回执给出 `sessionId`，其值等于此次幂等键。数据库触发器阻止该 owner 的旧版本及在途 V1/V2 写入。
3. 通过 `backup` 操作完成键集分页下载。见 `node scripts/noa-release-v2-backup.mjs download <origin> <session-id> <new-path>`。保留页摘要、完整分片摘要、快照标识和重组后的逻辑源摘要；使用 `verify` 复核本地文件。用 `restore-qa <backup-path> <new-sqlite-path> <qa-owner>` 还原独立 SQLite 兼容环境，保留源 epoch 和 Storage Revision，目标文件必须全新。备份包含私有内容。
4. `build` 使用 `sessionId`、`expectedSourceDigest`。输入必须与已重组备份的逻辑源摘要一致。仅同一来源可以续跑。
5. `verify` 绑定 owner、epoch、Storage Revision、文档摘要及目标 generation。返回 `verificationId` 和 `digest`。验证有效期 15 分钟。过期后在同一会话使用新幂等键重新验证。
6. `activate` 提供 `verificationId` 和 `verificationDigest`。权限、源和验证记录在提交事务中重新约束。成功后 V3 仍冻结。
7. `persona` 通过内层 `persona` 对象提交现有 Persona 维护协议。执行 dry-run、确认 plan、apply，或按现有回滚协议提交。始终使用冻结 V3。
8. `rollback` 带当前 generation，仅能消费一次尚未解冻的冻结状态。保留 V3，恢复原 V2 可写。已结束会话与保留的旧 V3 需要另行审核才能再次迁移。
9. NOA 独立确认后才可 `unfreeze`。提供当前 generation、已验收的 `expectedHeadVersion`、`approvalId` 和窗口内的 ISO `approvalExpiresAt`。冻结状态与回切竞争同一 CAS。解冻标记与维护回执一起提交。

当前备份分页入口依赖新候选和已停写会话，原 v12 的 `archive_export` 尚需生产变更授权后的实际验证。不上生产时，以上合成验证仅证明协议与事务行为。
