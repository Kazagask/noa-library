# NOA-RELEASE-001 — 后续迭代 Backlog 登记

本文件只登记范围外事项，不改变 V2.2.4 正式发布内容。以下三项转入独立 Backlog，由 NOA 后续单独排期；本轮不扩范围、不预实现。

| 编号 | 名称 | 范围描述 | 本轮状态 |
| --- | --- | --- | --- |
| NOA-SKILL | 业务操作协议与权威字段映射 | 业务操作协议标准化、权威字段映射、上下文加载策略、战斗协议定义；解决业务读取预算、历史事实检索、字段投影及 GM 手工结算暴露出的协议缺口 | 登记，未实现 |
| NOA-RUNTIME | 声明式运行时能力 | 声明式技能定义、属性补正、Effect、Trigger、Status、Combat Lifecycle、可复用结算编排 | 登记，未实现 |
| NOA-PROJECTION | 业务投影一致性 | NPC 最新状态、技能与库存精细读取、业务投影一致性；承接 UAT NOTES 中的读取与投影问题 | 登记，未实现 |

保留在发布内的既有事项（不属于新增 Backlog）：`memory_traverse` 可恢复分页、托管 connector 缓存刷新、聊天群成员注册表与认知权限。它们已在 `reports/noa-uat-001-rpg-functional-remediation.md` 与 `reports/noa-release-001-sites-deployment-handover.md` 中记录，继续由对应责任方处理。
