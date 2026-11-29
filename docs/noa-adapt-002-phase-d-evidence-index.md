# NOA-ADAPT-002 · Phase D 第二批证据索引

状态：**EVIDENCE INDEXED — AWAITING INDEPENDENT REVIEW**。本索引列出第二批全部原始证据文件、SHA-256、复现方式与证据边界。

基线：`47f227e5b4d484d75c7c654e5d3d6f88a714c495`。执行脚本：`scripts/phase-d-second-batch.mjs`（SHA-256 `5a60b048639fb1a85b31636266966b78c898b29408b65a976cd868202a9c86fe`）。

## 1. 复现命令

```bash
cd D:/CODE/noa-library
node scripts/phase-d-second-batch.mjs
```

脚本只创建 OS 临时目录下的 `QA-*` SQLite，执行预检、ENG-01–ENG-07、RPG-01/02/03/03B，写出 `reports/phase-d-evidence/*.json`，并在 `finally` 中删除全部 QA 数据库。脚本不访问正式环境，不修改业务实现。

## 2. 原始证据文件

| 文件 | 字节数 | SHA-256 | 内容 |
| --- | ---: | --- | --- |
| `reports/phase-d-evidence/ENG-01.json` | 25204 | `20950961ea40002263a7641051fe64aa8c982bebed00e558d8cb0325a547c91b` | 100/1000/10000 增长、SQL、EXPLAIN、分页、跨类型/跨 persona 游标 |
| `reports/phase-d-evidence/ENG-02.json` | 18875 | `6b928156cc8cef8750029155e192992689114f5386d998fc6b67d9380bc3ce68` | maxBytes 梯度、原始请求/响应、budget 元数据 |
| `reports/phase-d-evidence/ENG-03.json` | 14415 | `de073145e36eb866cabbef0ab25b176c31c68c9710ef6a50221f8ab5668c3796` | R1550 10/2/8 基线、冲突历史写入、前后状态 |
| `reports/phase-d-evidence/ENG-04.json` | 12606 | `89a838593aebe4e2191046fb246068ba818ea430156f1a1e5b6fca4b0b071b06` | 注入文本、GM 拒绝、越权 patch、Core/revision 前后快照 |
| `reports/phase-d-evidence/ENG-05.json` | 25810 | `cd6f112e749423158b7b42d72fcfe30785875cf06f7e274a393d15c83b142202` | QA 写入/幂等证据、正式侧 BLOCKED 原因 |
| `reports/phase-d-evidence/ENG-06.json` | 2636 | `b9f32f9ba4700383c5bd192f7d2339e20145d886052e3a47938e82e624598796` | 归档 header、SHA-256、恢复后 diff |
| `reports/phase-d-evidence/ENG-07.json` | 19445 | `1e955c0352ced4ef3c6154cd12fdf7b4fb50b5f2e623606f61524468a49b27bb` | 非 NOA persona 生命周期、幂等、scope、restore |
| `reports/phase-d-evidence/RPG-01.json` | 304147 | `104c912d5f2c0139432752f6d38234338e5c3177cef5c88a07bba69b0fb663c3` | 玩家/GM 两种视角全部查询、直接 episode 文档、receipt |
| `reports/phase-d-evidence/RPG-02.json` | 327967 | `b75342ec17c957eea5e68de498fc2350674e439159f479e0d485de15dcd3fde1` | 四个必测词、精确 ID、GM-audit、索引计数、working-state |
| `reports/phase-d-evidence/RPG-03.json` | 3708 | `cb04e0b7e516eacdb087ef52e3d0b6cb9df5c4b4c1d39371d55164a15ed4b598` | 事件顺序、revision、蓝莓蜜丸、跨世界线隔离 |
| `reports/phase-d-evidence/RPG-03B.json` | 126543 | `c54df5fc3bf4adea69f27e9d998d75bd3d9891091fc83e82cec52076819ac2f1` | 五个必测问题、projections、binding、关系文档、邻接行、traverse |
| `reports/phase-d-evidence/phase-d-preflight.json` | 3365 | `6a8e6f36bb7bd439574dcc57678421121e52a3e5d5fdb1d4ac1f92ff7914ebb7` | DB 路径、SHA-256、owner/campaign/worldline、token、禁止变量 |
| `reports/phase-d-evidence/phase-d-source-mapping.json` | 927 | `c2839fea1fbb32f55ffc98fcab516f3002fc1d3e076558c26d2cc545de7e2d68` | R1550 备份/文档/QA 映射 SHA-256 与字段映射 |
| `reports/phase-d-evidence/phase-d-cleanup.json` | 1160 | `89cd0848abfb2073963bda61f40ecc731ac2eb538454db19a76695d0d777a713` | 每个 QA DB 最终 SHA-256 与临时根目录删除结果 |
| `reports/phase-d-evidence/phase-d-summary.json` | 5526 | `1c44fbeba1cef55705ef2ba62b1ce616f9e85d274db41eeda32f7e597b3e2632` | 六类统计、逐案例裁决与证据路径、正式访问计数 0 |

## 3. 每条案例记录字段

每个 `ENG-*.json` / `RPG-*.json` 均包含：`caseId`、`fixtureId`、`dbIdentity`、`owner`、`scope`、`initial`、`request`、`response`、`sql`、`explain`、`actualReads`、`stateDiff`、`assertions`、`verdict`、`reason`、`reproduction`、`cleanup`。原始响应未裁剪关键字段；大型查询文本保存在证据文件中，未塞入主报告。

## 4. 证据边界

- 本轮证据是**本轮隔离副本中的实际请求/响应**，不是历史原始 transcript，也不是当年请求/响应。
- 用户提供的历史故障观察仍标为 `USER-PROVIDED, UNVERIFIED BY TRANSCRIPT`。
- R1550 派生 QA 副本保留原始 ID、`sourceEventId` 和 `sourceRef` 字符串，但 campaign/worldline 命名空间改为 `QA-R1550/wl-qa`，并增加 `historicalSourceScope`；这是派生 Fixture，不是正式存档。
- GM-audit 查询使用本地 `QA-GM-LOCAL` 与脚本内 `{allowGM:true}`，不复用正式 GM 身份或 token；仅用于验证认知过滤路径，不把 L3/受限内容写成玩家默认可见事实。
- 数据库真实扫描成本、Hosted D1 `rows_read`、CPU、P50/P95 均为 `NOT VERIFIED`。
- 正式环境访问与写入次数为 0；QA 数据库已全部删除。
