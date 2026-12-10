# NOA-V4-REVIEW-003｜真实 GODS 比赛结算 Action 实施报告

状态：**实施完成；完整 Gate 已通过，等待独立源码复核与隔离环境业务复验。生产发布继续 HOLD。**
输入基线：`a8fc01f8f812727ab8f2ad689a9a98f12d01c5a1`（REVIEW-003 锁定源码基线）
实现提交：`5c44b4228cb471a98304d573eee922b4b911b102`（`feat(v4): implement deterministic GODS settlement`）
Gate 实测源码树：`a99299f88c84c18b59654b6d46505e7589613c50`
规则基线：`NOA-GODS-CONTRACT-001` + `NOA-GODS-CONTRACT-001A`（哈希见 `reports/noa-gods-contract-lock-record.md`）

## 1. 规则来源与生效组合

规则来自 NOA 从 Library 剧本设计分片提取、主人批准的审阅稿，不在 Runtime 仓库中凭空生成。W 已逐行核对 489 行原文，并按 001A 的累计版本裁决实施：

| 分片 | 版本 | 本轮使用范围 |
|---|---|---|
| characterCatalog | V0.2 | 队伍难度、synergy、TOP/JGL/MID/ADC/SUP 五维属性 |
| hexCatalog | V0.3 | 海克斯 check、bonus、trigger、family、cap、消费 |
| competition | V0.4 | BP 合法性、熟练度、版本池、战术权重、战术/竞技公式、BO1/3/5 |
| legacyRevision | V0.6 | 仅作为版本标识；**不做跨周目奖励结算** |
| nightmare | V0.7 | 梦魇 owner、trigger、T/C 惩罚、独立 −10 cap、赎回抑制 |
| relationshipDesign | V0.8 | 羁绊/宿敌 members/endpoints、tags、bonus、独立 +6 cap |
| preflightV3 | 专项验收 | V3 阈值适配、自然骰 1..100、幂等与恢复约束 |

累计生效：后续版本只覆盖明确冲突项。禁止引入 S8 Lite 数值、装备或周目记录。

## 2. 权威字段与作用域（C05）

一个业务事实只有一个权威来源：

| 事实 | 权威源 | 说明 |
|---|---|---|
| 存储身份 | `owner` | 只用于认证、授权、存储作用域 |
| 业务角色 | `actorId` + 世界线 `state.actors[actorId]` | 显式角色引用；再由锁定单局输入的 `roles` 映射到队伍/位置/姓名，双重校验 |
| 世界线作用域 | `campaignId + worldlineId` | scope CAS、事件、事务、回执、RNG 均在此作用域 |
| 规则目录 | 已激活 Action 配置的 `rule.gods.catalog` | 不可变、版本化、带 `catalogHash`；与契约锁定哈希绑定 |
| 单局锁定输入 | 世界线 `state.extension.v4.gods.games[gameId]` | GM 已决断的 BP、战术、资源、备战、动态状态、装备/梦魇/关系状态；带 `digest`，结算后刷新为新基线 |
| 比赛比分/历史/RNG | 同一世界线的 game 文档 + `noa_v3_revision` | 双阶段结果、比分、动态状态、下一决策写入同一 game 文档 |

`campaignId`、`worldlineId` 仍沿用 V3 合法域；V4 逐组件哈希索引保持不变；本轮未改 V3 全局键编码，未新增迁移。

## 3. 业务闭环

`gods.match.resolve/v1` 在检测到 `rule.gods.mode === 'gods_v08'` 时进入真实结算；没有该声明时保留原首刀合成路径，既有测试不退化。

单局执行顺序：

1. 校验幂等键、revision、Authority fence、规则哈希、输入摘要、角色资格、BP 唯一性/位置/资源总量、系列赛未终结、无待决策。
2. 计算战术 T 的全部修正：ΔS、ΔD、planFit/resourceFit、战术克制、蓝红方、侦察、海克斯 T、羁绊宿敌 T、梦魇 T；最后统一 `roundHalfUp` 并 clamp 5..95。
3. 消耗一次权威自然 D100，判定四级 T 结果与给 C 的 effect。
4. 由 T 结果生成合法 C 情景，计算竞技 C：ΔQteam、ΔM、tacticalEffect、信心/疲劳、海克斯 C、关系 C、梦魇 C；再消耗一次自然 D100。
5. 按 team ID 更新比分，处理 G16 特殊改写，计算消费/封顶、动态状态、历史与下一决策；BO1/3/5 达胜局即关闭系列赛。
6. 在同一个 V3 原子批次提交 RNG、状态分片、领域事件、回执与 UI 投影；失败整笔回滚，同键重放返回原回执。

**只有 C 的最终结果决定胜负**；T 不单独产生击杀、经济或独立胜负。

## 4. 已实现与明确限制

已实现：

* 双阶段 T/C 公式、四级 T effect、V0.8 关系与梦魇修正、统一取整与 clamp。
* BP 合法性：10 禁用/10 选用唯一、无交集、每队五位置、资源 10–40 且合计 100、未登记英雄 fail-closed。
* 熟练度、主战术权重、版本池、备战训练/研究/侦察、confidence/fatigue 队级计算。
* 海克斯：check 类型、触发标签、family 取强、每 check +12 cap、非零贡献才消费。
* 梦魇：owner 独立、每系列首次、触发器、每 check −10 cap、赎回海克斯抑制。
* 羁绊/宿敌：成员/端点校验、tags、bonus、每 check +6 cap、消费。
* G16「无瑕登神」：继承 +8 T、Craw≥100 且自然 96–99 时改写为大胜路径普通胜、自然 100 永不豁免、实际改写才消费。
* BO1/BO3/BO5 胜局终止、赛点、下一决策待玩家选边；不自动开下一局。
* 原子提交、失败回滚、同键重放、同键并发、过期 revision、跨世界线、错误角色。
* UI 正向投影绑定真实回执；历史投影只读回执快照，不混入当前状态。

限制与后续切片（本轮未实现，不伪称完成）：

* 自动 BP、NPC 战术/资源选择：保留 GM 决策（001A §7.3）。
* 完整赛事自动抽签、KDA/MVP/比赛叙事、跨周目奖励结算：后续切片。
* 神话海克斯除 G16 外的特殊语义、更多关系/梦魇实例、全队伍属性表：当前目录未登记时 fail-closed，不静默忽略。
* 历史 JDG–GAM 54/80 只做回放兼容验证；不得把该常量写入业务公式或配置。
* 真实 HTML 宿主渲染安全由 NOA/Sites 独立验收；本轮 UI 资产仍是受限 `html-fragment`，不是完整 sanitizer。

## 5. 确定性测试

测试文件：`tests/noa-v4-gods-settlement.test.ts`，13 项：

| 用例 | 覆盖 |
|---|---|
| A-01 | 历史 16/54、60/80 原生骰与适配器；业务配置不含 54/80 常量 |
| G-01 | owner 与业务角色解耦，双身份入回执 |
| G-02 | 战术成功 + 竞技成功，恰好两次自然骰 |
| G-03 | 战术失败后真实 effect 压低竞技阈值 |
| G-04 | 海克斯/梦魇/羁绊触发、cap 与非零消费 |
| G-04b | G16 改写与自然 100 不豁免 |
| G-05 | BO5 终局关闭与禁止继续结算 |
| G-06 | 同键重放与同键并发只结算一次 |
| G-07 | 批次故障注入后零残留 |
| G-08 | 过期 revision、错误角色、跨世界线零写入 |
| G-09 | UI 投影绑定回执，历史快照不可变，待决策不自动开局 |
| G-10 | 新会话恢复识别下一步操作 |
| G-11 | 未登记英雄/非法 BP fail-closed |

样例 B 使用契约 JDG/GAM 真实阵容与目录属性，但无法从历史档恢复的中间量（动态状态、装备、关系/梦魇计数、preflags）均为**隔离环境合成测试数据**，只用于验证确定性公式与事务，不冒充 R248 历史快照。

## 6. 证据索引

### 6.1 完整 Gate（锁定实现提交）

| 项 | 结果 |
|---|---|
| 实测 commit | `5c44b4228cb471a98304d573eee922b4b911b102` |
| 声明 commit | `5c44b4228cb471a98304d573eee922b4b911b102` |
| commit 一致 | `true` |
| 实测源码树 | `a99299f88c84c18b59654b6d46505e7589613c50` |
| tests | 337 pass / 0 fail / 0 skipped |
| Gate checks | tests、skipped、worktreeClean、commitMatch、smoke、build、boundary、typecheck 全部 `true` |
| worktree | Gate 执行时 clean；Gate 后仅生成本报告所列证据文件 |
| 耗时 | 705,621 ms |
| 结论 | `ok: true` |

337 项包含 REVIEW-002 已通过的 320 项 Gate、REVIEW-003 P0-01 的 4 项角色解耦回归，以及本轮新增的 13 项 GODS 真实结算测试。`tests/noa-incident-001-concurrency.test.ts` 的 INC-01～INC-26 全部保留并通过，没有以专项测试代替完整回归。

复现命令：

```bash
cd /d/code/noa-library
NOA_GATE_COMMIT=5c44b4228cb471a98304d573eee922b4b911b102 \
NOA_GATE_TIMEOUT_MS=1800000 \
npm run test:gate
```

### 6.2 源码清单

`reports/source-manifest.json`：187 个受控源文件，算法 SHA-256，根哈希 `117ef3fc8edd781269236521cbc5a99b998b945e81b3588c258a616834aad607`。清单范围为 `apps/sites/src`、`apps/sites/test`、`packages/*`、`tests`、`scripts`；文档与证据日志不在清单范围内。

### 6.3 归档证据

* `reports/noa-gods-contract-lock-record.md`：原契约与 001A 补充契约哈希、授权范围、HOLD 边界。
* `reports/noa-gods-contract-001a.md`：主人批准的 001A 作者裁决补充契约。
* `reports/noa-gods-contract-001-intake.md`：489 行原审阅稿提取与核验记录。
* `reports/noa-v4-gods-settlement.log`：13 项 GODS 结算专项测试日志。
* `reports/noa-v4-review-003-actor-binding.log`：P0-01 角色解耦专项日志。
* `reports/noa-v4-review-003-all-v4.log`：V4 全专项 40/40 通过日志。
* `reports/noa-v4-review-003-gate.log`：`b6bddb7` 上 324 项历史 Gate 日志，作为增量前基线。
* `reports/noa-v4-review-003-final-gate.log`：`5c44b42` 上 337 项最终 Gate 日志。
* `reports/local-gate.json`：最终 Gate 机器可读报告。
* `reports/source-manifest.json`：最终源码清单。
* `reports/noa-v4-review-003-gods-settlement.md`：本报告。

Gate 生成的 `reports/performance.json` 与 `reports/v21-scale.json` 仅含时序噪声，已还原为提交版本；未作为本轮业务证据。
