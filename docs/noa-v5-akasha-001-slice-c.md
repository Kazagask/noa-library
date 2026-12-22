# NOA-V5-AKASHA-001 · Slice C（C1–C4）

Slice C 在 Slice A 只读闭环与 Slice B 写/调度闭环之上完成 V5 业务闭环，不返工已验收切片。所有实现仅在 `feature/noa-v5-akasha-001` 上交付；未合入 `main`，未部署生产，未修改正式剧情或时间。

## 业务模型

| 既有模型 | 业务语义 | V5 实施 |
|---|---|---|
| World Bible | 世界定义 / Class Definition | 复用 V4 版本化图书馆文档，不新建存储形态 |
| Template | 开局模板 / Constructor | 复用 V4 模板与版本；只在初始化生效，不作为续局动态状态来源 |
| Worldline | 世界运行实例 / Instance | 复用 V4 世界线设定绑定，绑定明确版本 |
| World State | 当前运行权威 | V5 六分区 `actors/factions/spaces/noa/clocks/schedules` |

World 大卡是上述四类的聚合投影。`Space` 只表示空间对象；ECS、旧关系图谱、旧库存/资源/任务与旧 `pendingEvents` 均不是 V5 第二套业务权威。旧图谱保留历史检索，不删物理表。

## C1 · World 大卡渐进式读面

`worldline_manage` 新增只读 ops：`worldList / worldCard / listWorldlines / worldlineCard / listSettingDocuments / readSettingDocument`。新增 `apps/sites/src/v5-world.js`，只读取元数据、索引与 revision 行，不调用 `stateFromComponents`，不加载 `state.v5` 或世界书正文。

- 世界列表、设定目录、模板目录、世界线列表均为分页读取；游标绑定 owner / 作用域 / 模板版本与摘要。
- 设定文档读取游标绑定文档版本与摘要；跨版本游标返回 `stale_cursor`。
- 长文档沿用字段发现、JSON Pointer、UTF-8 码点分片与完整 MCP 信封预算；`meta` 视图不返回正文。
- 发布设定文档时同步写入 `v5.world.settingMeta` 元数据索引（仍复用 `noa_v3_index`），目录无需读取正文；旧文档可降级读取元数据。
- 冻结实例允许这些只读 ops，写 ops 仍 fail-closed。

## C2 · 迁移导出与隔离启用

新增 `apps/sites/src/v5-migration.js` 与 `worldline_manage` 的 `migrationDryRun / exportMigration / importMigration / activateMigration / migrationStatus`。

- 导出覆盖：人物/势力/空间当前状态、NOA 导演规则、时间轴与调度、Action Program/Config/HTML UI 资产及激活指针、世界书文档及版本、开局模板及版本、世界线设定绑定、剧情记忆/历史事件/回执。
- 有损映射逐条列出 `omissions` 与原因；缺失字段不补模板、不虚构 ID。旧 `pendingEvents` 不转成 V5 调度。
- `exportMigration` 分页导出（12KB/页，带整包 SHA-256）；`migrationDryRun` 零写入。
- `importMigration` 将五类数据幂等暂存到 `v5.migration.staging` 索引；摘要冲突拒绝覆盖。
- `activateMigration` 校验暂存完整性、V5 引用与目标源权威版本，在单个 `db.batch` 内写 V5 集合项、启用 `manifest.v5`、恢复 Action/设定/记忆索引并写迁移回执。半迁移、双权威、过期版本一律拒绝；跨环境隔离恢复可用 `enforceSourceRevision:false` 明示放宽，并在验收报告中记录。

## C3 · Action 适配与默认富卡片 UI

- Action 配置新增 `rule.v5 = { adapter:'noa-v5-operations/v1', effects:{...} }`。仅显式映射的 Program 效果可转成 V5 operations；未适配 Program 继续返回 `v5_action_adaptation_required`。
- 适配后的 Program 与调度结算共用同一 `action_execute` 原子事务：operations、事件、回执、RNG 与 revision 同批提交，无二次提交；失败零部分写。
- 默认管理页新增“V5 世界大卡”标签：世界列表 → 世界大卡 → 设定目录/世界线列表 → 世界线详情 → 三张富卡片；字段与长值按需补读，移动端单列优先。
- UI 与 MCP 共用 `worldline_manage` / `state_read` / `state_commit`。编辑只提交明确路径 + `expectedRevision` + 单条 operation；冲突时回读最新版本，不提供整卡保存。

## C4 · 验收

`scripts/noa-v5-slice-c-acceptance.mjs` 在临时 SQLite 上通过真实 Worker MCP JSON-RPC 执行 7 项隔离验收：

1. 世界大卡读取不触发全量世界书或 `state.v5` 装配；
2. 超长设定文档完整分页重组；
3. 同一设定版本两条世界线独立演化，另一条与世界设定不变，续局读回当前状态；
4. 导出包在独立目标环境恢复并激活 V5 与设置目录/Action 指针；
5. 读取零副作用、legacy 写入被拒绝；
6. 工具数仍为 38，UI 与 MCP 语义一致；
7. PERF-01 A/B 实测：世界大卡 2,849 B，全量设定读取 66,515 B（23.35×），仅记录实测，不预设收益。

托管环境端到端续局验收需要经授权的隔离测试世界线端点与身份；当前环境未提供，报告如实记为 `BLOCKED`，未伪装为通过，也未接触正式环境。
