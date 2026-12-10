# NOA-V4-REVIEW-003A｜业务正确性整改与测试收敛报告

状态：**整改完成，统一 Gate 通过；等待独立源码复核与业务复验，生产门禁继续 HOLD。**
输入基线：`f4ef50709abada8095caa1f69d7d09fba2558255`
修复提交：`9d5c6f9b75d1dc9ed4b1f5fa7570bd51cb7d8c5d`
规则基线：`NOA-GODS-CONTRACT-001` + `NOA-GODS-CONTRACT-001A`

## 1. 本轮范围

本轮只修复 REVIEW-003A 指出的业务正确性问题，不新增架构层级、不扩大 V4 范围、不新增专项 Gate、不建设 DSL、工作流、插件生命周期或 IoC。

修改文件仅两项：

* `apps/sites/src/gods-engine.js`：确定性结算内核的业务规则修正。
* `tests/noa-v4-gods-settlement.test.ts`：在既有测试文件中收敛为 L0/L1/L2 覆盖。

## 2. 修复明细

### 2.1 逆风标签按双方独立情景判定

原实现把 `PLAYING_FROM_BEHIND` 加到同一次 C 检定的双方，且在 T 成功时触发。现已改为：

* T 普通失败或大失败：仅 focal 方进入逆风情景。
* T 普通成功或大成功：仅 opponent 方进入逆风情景。
* 双方各自使用独立的 `tacticalFlags` 计算海克斯与关系触发，不再共用一份 flags。

这使 G10 等逆风触发器只在实际落后的一方生效。

### 2.2 备战字段恢复原契约作用域

布尔值不再参与数值运算，三类备战收益各自回到权威作用域：

| 项目 | 现在的作用域 | 合法值 |
|---|---|---|
| training | `role:champion` | 0–6 整数 |
| research | `champion` | 0–2 整数 |
| scouting | `team -> opponent` | `{ bonus: 2|3 }` |

侦察只按 focal 对当前对手的指定系列加成计入，不再用“我方减对方”的布尔差值。非法布尔或缺失作用域在掷骰前 fail-closed。

### 2.3 海克斯消耗与确定性

* 每个装备实例使用稳定 key；同家族按 bonus 降序、key 升序取强。
* 每 check +12 cap 后，仅实际产生非零贡献的实例被消费。
* 消费结果写回同一权威 game 文档的装备实例，而不只写回执数组。

### 2.4 梦魇 owner 校验

* 梦魇定义必须登记 `owner`。
* 锁定输入中的 `ownerTeam` 与 `owner` 必须与权威目录一致。
* 个人梦魇 owner 必须是当前锁定首发的对应选手；团队梦魇 owner 必须是对局队伍。
* 错误 owner、未登记梦魇均在读取 RNG 前拒绝。
* 赎回海克斯只抑制对应 owner 的梦魇，不消费梦魇次数。

### 2.5 羁绊触发

* 关系标签由“全部满足”改为契约规定的“任一列出的预检标签满足即可”。
* 双方按各自 flags 独立判定。
* 即使双方加成相等而净差抵消，只要各自实际贡献非零，双方仍分别消费。

### 2.6 G16 双能力与显式拒绝

G16 的两项能力现在独立记录在同一装备实例上：

* 继承能力：满足 `TEAM_COORDINATION` 时 T +8，参与海克斯 +12 cap，按系列仅一次，记 `inheritanceConsumed`。
* 神话能力：T 成功、未截断 `Craw >= 100`、C 自然 96–99 时改写为普通胜，记 `resolveConsumed`；自然 100 永不豁免。
* 两项能力互不影响，继承消耗后仍可触发神话改写。
* 未支持的备战型装备、未知装备/梦魇/关系、未登记或不支持的战术机制，均返回 `unsupported_mechanic` 或 `invalid_arguments`，不静默忽略。

### 2.7 BP 跨队冲突与英雄合法性

* 10 个选用、10 个禁用必须各自唯一，且任一选用不得出现在任一方禁用列表中。
* 修正 off-meta 白名单判断：目录未登记且未在锁定 off-meta 列表中的英雄必须拒绝。
* 非法 BP 与非法英雄在 RNG 与 revision 写入前失败。

## 3. 正式权威字段与 V4 结算状态关系

正式 GODS 的权威事实仍属于正式世界线状态，例如 `extension.run.swiss.*`、`extension.run.currentDecision`、装备与历史回执。V4 Action 不另建独立权威源：

* 首次进入 Action 时，NOA/GM 提交一份已锁定的单局输入到 `state.extension.v4.gods.games[matchId]`；这是该世界线内该单局的权威快照。
* 结算只在该 game 文档内更新比分、历史、消费标记、动态状态、next decision 与 digest。
* 回执、领域事件和 UI 投影均由这一次提交派生，不反写为新的权威字段。
* `noa_v3_index` 不保存比分、消费计数或 RNG 的平行副本；CAS 与 RNG cursor 仍只使用 V3 的世界线权威记录。

未获得正式字段完整映射的淘汰赛、跨周目奖励、自动 BP 等机制继续保持未实现/显式拒绝，不通过假字段补齐。

## 4. 实际测试覆盖

测试仍集中在既有 `tests/noa-v4-gods-settlement.test.ts`；没有新增专项脚本或 Gate。

* L0：`teamMetrics`、`tacticalEffect` 精确分项断言；历史 16/54、60/80 原生骰回放；备战布尔输入拒绝。
* L1：owner/actor 分离；双方逆风标签；备战阈值；海克斯 cap 与状态消费；梦魇 owner/赎回；羁绊任一标签与双方消费；G16 双能力；BP 与未支持机制 fail-closed；BO5 终局。
* L2：同键重放、并发、注入失败、过期 revision、错误角色、跨世界线、非 owner、UI 回执投影、历史快照与新会话恢复。

专项结果：GODS 文件 13 个顶层用例 / 16 个含子用例全部通过；V4 聚焦测试 43/43 通过。统一回归结果见下节。

## 5. 统一回归

使用既有 `npm run test:gate`，未新增门禁或专项证据体系。

| 项 | 结果 |
|---|---|
| 实测 commit | `9d5c6f9b75d1dc9ed4b1f5fa7570bd51cb7d8c5d` |
| 声明 commit | `9d5c6f9b75d1dc9ed4b1f5fa7570bd51cb7d8c5d` |
| commit 一致 | `true` |
| 实测源码树 | `92710ede55af15272624934eb01872801393a8e7` |
| tests | 340 pass / 0 fail / 0 skipped |
| checks | tests、skipped、worktreeClean、commitMatch、smoke、build、boundary、typecheck 全部 `true` |
| 结论 | `ok: true` |
| 源码清单 | `reports/source-manifest.json`，187 文件，根哈希 `ac6115b088f92715b5938333dde314d50136809a583af937e6d128fd6bffc5e9` |

复现命令：

```bash
cd /d/code/noa-library
NOA_GATE_COMMIT=9d5c6f9b75d1dc9ed4b1f5fa7570bd51cb7d8c5d \
NOA_GATE_TIMEOUT_MS=1800000 \
npm run test:gate
```

Gate 生成的时序噪声报告 `performance.json`、`v21-scale.json` 已还原；只归档 `local-gate.json`、`source-manifest.json` 与本报告作为本轮证据。

## 6. 剩余限制

* 自动 BP、NPC 战术、抽签、KDA/MVP、比赛叙事、跨周目奖励结算仍不在首刀范围。
* G17/G18 等未在本轮目录登记或未获批准的特殊语义仍按未支持机制拒绝。
* 真实 HTML 宿主渲染安全仍由 NOA/Sites 独立验收；本轮只验证受限 `html-fragment` 资产与回执投影。
* 生产门禁保持 HOLD；未合并 main、未部署、未连接正式 MCP/D1、未迁移、未修改正式存档。
