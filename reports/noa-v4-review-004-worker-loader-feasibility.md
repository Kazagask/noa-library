# NOA-V4-REVIEW-004｜Worker Loader 宿主可行性验证

状态：**本地隔离运行时 PASS；目标 Sites 宿主待确认。Step 2 最小实现暂不启动，生产 HOLD。**

## 1. 验证范围

本轮只做 REVIEW-004 第一步，未修改 Worker 源码、未新增测试、未运行完整 Gate、未部署、未连接正式 D1/MCP。

验证环境：

* 临时隔离 harness：`C:/Users/kazag/AppData/Local/Temp/noa-review004-feasibility`
* CLI：`wrangler 4.172.1`（经 `npx --yes wrangler@latest` 获取）
* 运行方式：`wrangler dev --local --port 8791`
* 配置：`worker_loaders: [{ binding: "LOADER" }]`
* 绑定模式：日志显示 `env.LOADER  Worker Loader  local`

宿主 Worker 只提供 `/publish` 与 `/run` 两个内存态端点；程序源码在请求时写入内存 Map，执行时通过 `env.LOADER.load()` 创建独立 Dynamic Worker，使用 `globalOutbound: null` 与 `limits.cpuMs = 50`。

## 2. 两段程序与程序更新证明

程序 A（数值计算 v1）：

```js
return input.a + input.b;
```

执行结果：

```text
POST /publish {"id":"calc","body":"..."} -> {"id":"calc","version":1}
POST /run     {"id":"calc","input":{"a":20,"b":22}}
           -> {"id":"calc","version":1,"result":42}
```

同一程序更新为 v2（不重启、不重建、不重新部署宿主）：

```js
return (input.a + input.b) * 2;
```

执行结果：

```text
POST /publish {"id":"calc","body":"..."} -> {"id":"calc","version":2}
POST /run     {"id":"calc","input":{"a":20,"b":22}}
           -> {"id":"calc","version":2,"result":84}
```

程序 B（不同业务结构：字符串状态变换）：

```js
return input.text.toUpperCase() + ":" + input.text.length;
```

执行结果：

```text
POST /publish {"id":"format","body":"..."} -> {"id":"format","version":1}
POST /run     {"id":"format","input":{"text":"noa"}}
           -> {"id":"format","version":1,"result":"NOA:3"}
```

宿主在同一次进程内仍返回 `{"ok":true,"binding":true}`；Wrangler 日志显示全程为同一个本地服务进程，未发生宿主重新部署。

## 3. 结论

1. **机制可行**：Worker Loader binding 在本地隔离 Workers 运行时可用；两段不同 JavaScript 程序均可运行时加载执行；同一程序更新后无需重新部署宿主即可生效。
2. **不满足进入 Step 2 的充分条件**：本验证只覆盖本地 Miniflare/workerd，不能证明目标 Sites 托管账号具备 Workers Paid、允许 `worker_loaders` binding，或允许目标 Worker 增加该 binding。
3. **安全边界说明**：Dynamic Worker 的隔离与 `globalOutbound: null`、`cpuMs` 属于沙箱/资源边界，不自动提供确定性。确定性仍须由 Host 注入受限 `reader / rng / now / emit`，并禁止程序自行访问网络、时钟、环境、D1/KV/R2 或全局随机源。
4. **官方限制提示**：Cloudflare 文档明确说明 Miniflare 不是硬化沙箱；本地证明仅用于 API 与加载流程可行性，不作为生产安全边界证明。

## 4. Sites 待确认项

进入 Step 2 前，Sites 需明确回复：

* 目标隔离 Worker 是否为 Workers Paid（或具备 Dynamic Workers 可用计划）。
* 是否允许为隔离 Worker 增加 `worker_loaders` binding。
* 是否允许 Host 通过 Service Binding 注入受限 `ACTION_HOST` 能力，且不向 Dynamic Worker 暴露 D1/其他生产 binding。
* 是否接受程序体积、`cpuMs`、Effect 数量与执行时长的硬上限。

任一项目不满足时，返回实际限制；不启动 Action Program 实现，不把需求降级为内置业务引擎。

## 5. 下一步门禁

* Sites 确认通过 → 进入 W 最小实现（Program 发布/版本/执行、有界 stateScope、Host RNG、V3 原子提交与幂等、动态 HTML UI）。
* Sites 未确认或不支持 → 保持当前架构状态，生产 HOLD。
