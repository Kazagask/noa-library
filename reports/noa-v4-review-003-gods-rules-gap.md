# NOA-V4-REVIEW-003｜GODS 权威规则缺失清单与 P0-01 整改说明

状态：**P0-01 已实现并验证；P0-02 规则来源已由 NOA-GODS-CONTRACT-001 找回并获主人批准（001A），真实双阶段结算已实现，见 `reports/noa-v4-review-003-gods-settlement.md`。生产发布仍 HOLD。**

> 更新：规则来源见 `reports/noa-gods-contract-001-intake.md`。本文件保留原始只读审计与缺失清单作为追溯记录，其内部“规则缺失”表述已被契约接收记录部分更新；不得据此自行实现 V0.8。

生产门禁：HOLD。未合并 main、未部署、未连接正式 MCP/D1、未迁移、未修改正式存档。

## 1. 只读审计范围与结论

锁定源码基线：`a8fc01f8f812727ab8f2ad689a9a98f12d01c5a1`（分支 `feature/noa-v4-isolation`）。
隔离环境事实采用 NOA 独立业务验收结论：42/42 MCP 工具发现通过，Restart/设定/模板、Action 配置、UI 资产、失败无副作用、V3 双阶段检定、双线隔离均通过；阻塞项为业务角色与真实比赛结算。

审计范围：仓库工作树与全部 git 历史中的 `docs/`、`reports/`、`apps/`、`packages/`、`tests/`、`campaigns/`、`schemas/`、`scripts/`，以及结构化验收资料。结论：

* 仓库是 NOA 存储/运行时引擎，不是 GODS 规则库。
* 唯一注册的 Action 规则类型是 `gods.match.resolve/v1`（`apps/sites/src/storage-v3.js` 的 `V4_ACTION_KINDS`），其实现是一次通用 `deterministicRoll` 后修改比分与回合（`storage-v3.js:3362–3494`）。
* `deterministicRoll`（`packages/core/shared.ts:89–104`）只定义 `threshold = clamp(50 + (skill - difficulty) * 10, 5, 95)`、`value = floor(rng()*100)+1`、`success = value <= threshold`。它是通用引擎检定，不是“战术检定”或“竞技检定”，也不依赖战术结果。
* 配置样例（`reports/noa-v4-action-first-cut.md`）中的 `skillKey / tagKey / difficulty / bonusByTag / winScore / lossScore / maxTurns / historyLimit` 是合成首刀参数，不是 GODS 权威规则。
* 未发现瑞士轮、GAM、JDG、KT、BO1/BO3/BO5、BP、备战收益、海克斯、Ruler/Faker/TheShy/Levi 权威数据。`GODS` 在其他报告与测试中只作为 Campaign ID 或并发样本标识；`reports/final-acceptance.json` 中的“海克斯/战术”内容是另一世界的叙事文本，与 GODS 比赛机制无关。

因此，本轮无法在不发明规则的前提下实现 P0-02。按验收前置约束，现向 NOA 提交下列缺失清单。

## 2. P0-01 已完成的整改（不依赖 GODS 规则）

改动提交基线之上，最小增量：

* `apps/sites/src/storage-v3.js`
  * `actionExecuteV3` 新增显式 `actorId`（业务角色引用）输入校验；未提供时保留 `owner` 兼容回退。
  * 执行角色从目标世界线的 `state.actors[actorId]` 读取，`owner` 只保留为认证与存储 owner，不再被假定为游戏角色键。
  * 角色必须具备 `skills` 对象及对应 `skillKey` 的合法整数技能值，否则返回 `actor_not_found` / `actor_not_qualified` / `actor_skill_invalid`，且发生在任何权威读取、RNG 推进或写入之前。
  * 回执、事件与 UI 投影同时记录 `actor`（owner）与 `actorId`（业务角色），便于审计而不混淆两种身份。
* `packages/core/mcp-registry.ts`
  * `action.execute` schema 增加可选 `actorId`；owner-only 权限、作用域参数与必填项保持不变。
* `tests/noa-v4-review-003-actor-binding.test.ts`
  * G-01：`owner` 与 Ruler 不同，正常结算，断言 Ruler 技能参与检定、owner 角色未被改动、revision 与 cursor 正确推进。
  * G-01b：Faker / TheShy / Levi 分别用各自权威技能执行，RNG 按角色技能推进。
  * G-08a：未知角色在写入前被拒绝，revision / RNG / 事务计数均不变。
  * G-08b：非 owner 即使提供合法 `actorId` 仍被拒绝。

该设计不要求 GM 将真实角色登记为 owner，不复制角色数据，不引入通用身份系统；角色参数只解析为当前 `campaignId + worldlineId` 下的 `state.actors` 键，不能绕过 owner 授权或世界线隔离。

## 3. P0-02 缺失的权威业务规则 / 字段清单

请 NOA 提供**版本化、作者确认**的规则文档或资产（含版本号与内容摘要），至少覆盖以下条目。未提供前我不会发明公式、海克斯效果或比赛规则。

### 3.1 BP、战术、资源配置与备战

1. BP（ban/pick）数据结构、阶段顺序、合法值与完成判定。
2. 战术选择/配置字段：键名、允许值、来源（玩家决策或模板初始状态）。
3. 资源配置字段：余额、消耗、补充、上限，以及哪些资源参与备战收益。
4. 备战收益的计算条件与写入位置（当前世界线 state 的哪个权威字段）。
5. 结算前置校验：缺 BP / 战术 / 资源时分别抛出的业务错误码与是否允许部分结算。

### 3.2 战术检定公式

6. 技能/属性键：Ruler、Faker、TheShy、Levi 及周目角色各自使用哪个权威字段。
7. 修正项：战术、tag、资源、备战收益如何进入公式，叠加顺序与边界。
8. 难度/阈值公式与 RNG 取值域：`deterministicRoll` 是否可复用，若不可复用请提供权威公式。
9. 战术结果枚举（成功/失败/部分成功/暴击等）及后续分支。

### 3.3 竞技检定公式及其对战术结果的依赖

10. 竞技检定的基础属性、修正项、阈值公式。
11. 战术成功/失败分别如何改变竞技检定（加成、减值、重掷、跳过、改判等）。
12. 两次检定所需的 RNG 次数与 cursor 推进顺序；特殊规则下的 RNG 消耗契约。

### 3.4 海克斯规则

13. 海克斯触发条件（按角色、比分、回合、战术结果或组合）。
14. 触发后的确定性改写：改判定、改比分、重掷、豁免、消耗及不可叠加规则。
15. 消耗记录字段、豁免条件、幂等边界与回执字段。

### 3.5 系列赛与阶段

16. BO1 / BO3 / BO5 的胜局阈值、终止条件、平局处理。
17. 单局与系列赛比分字段结构、更新时机、已终止系列赛的拒绝语义。
18. 瑞士轮/GAM 场景：轮次、对手、积分、晋级/淘汰、下一轮派发规则。
19. 阶段推进与暂停语义：何种状态允许继续、何种状态必须等待玩家决策。

### 3.6 待决策、历史与 UI 投影

20. 当前待决策对象结构、生成条件、消费方式、跨会话恢复标识。
21. 比赛历史字段：单局记录、系列赛记录、跨轮次归档及其摘要绑定方式。
22. UI 正向投影的权威字段映射：队伍、系列赛比分、局数、双检定原始结果、裁决、海克斯记录、系列赛状态、下一步决策。
23. 历史回执投影与当前状态投影的边界：哪些字段必须来自回执快照。

### 3.7 角色绑定与资格

24. 权威玩家角色的绑定来源：世界线模板、Action 配置白名单，还是既有权威玩家角色字段。
25. “业务执行资格”的判定字段：技能、职位、阵营、角色状态或组合。
26. 周目角色切换时，允许通过配置变更还是必须通过新的世界线/权威文档。

## 4. 当前未支持与明确限制

* `gods.match.resolve/v1` 仍为合成首刀的单次检定实现，**不构成** GODS 真实比赛结算。
* G-02～G-07、G-09、G-10 无法在缺失权威规则时形成有效确定性测试；现有合成断言不作为业务验收证据。
* 不新增规则 DSL、工作流、插件生命周期、大规模身份系统、IoC、Timeline 或通用前端框架。
* 不访问正式 D1，不读取/修改正式存档，不做 schema 迁移。

## 5. Gate 证据（P0-01 增量）

锁定提交：`b6bddb7859a9102a202e7a9b42aef2b6d38a85be`

```json
{
  "ok": true,
  "tests": { "pass": 324, "fail": 0, "skipped": 0 },
  "checks": {
    "tests": true, "skipped": true, "worktreeClean": true,
    "commitMatch": true, "smoke": true, "build": true,
    "boundary": true, "typecheck": true
  }
}
```

* 测试树：`ffc4338ef8e32dac32280b731ec04ff13d95971f`
* 源码清单：185 文件，根 SHA-256 `36e5063716cff598a371c3baf938ea5038587ee4577dc522844cf78c048f4cc4`
* 324 项包含原 320 项 Gate 覆盖及 INCIDENT-001 `INC-01`～`INC-26` 回归，另含本次 4 项角色绑定测试。
* 完整 Gate 首次两轮在本机出现测试进程停滞，未产出报告；清理残留进程后，同一提交重跑通过。停滞轮次不作为证据。

## 6. 送审与后续

P0-01 的最小增量可以独立接受 Seraphine 源码复核；P0-02 在 NOA 提供上述版本化规则后继续实现。收到规则后，将按 G-01～G-10 重做结算内核与测试，并在同一 feature 分支提交、跑完整 Gate 后重新送审。

因 P0-02 尚缺权威规则，本轮未推送 feature 分支，送审保持等待；生产门禁继续 HOLD。
