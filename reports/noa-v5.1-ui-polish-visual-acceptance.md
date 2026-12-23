# NOA-V5.1-UI-POLISH｜统一组件库与双主题设计系统 · 视觉与交互验收记录

实现提交：`31ade2be854d925313ffc925885d69e77a12f1de`（分支 `feature/noa-v5.1-a2ui-first`）
日期：2026-12-23
范围：仅表现层（A2UI Renderer / MCP App / NOA 独占页面 / 管理控制台 / 统一组件预览页）。未改动确定性内核、存储协议、A2UI 协议与 Catalog 语义、事件绑定、资产迁移或真实存档；未要求真实托管部署与真实存档验收。

## 1. 统一 NOA UI Kit

- 组件目录：`apps/sites/src/ui/`，统一从 `apps/sites/src/ui/index.js` 导入。
- 基础依赖复用与新增：React 19.3.1、Radix UI 1.9.1、Tailwind CSS 4.3.5（CSS-first `@theme inline`）、Lucide Icons 1.96.0、`clsx`、`tailwind-merge`、`class-variance-authority`；保留既有 `@a2ui/react 0.17.2`、`@a2ui/web_core 0.19.0`。
- 组件覆盖：Button / IconButton、Input / Textarea / Field、Select（原生 `<select>`，保持 `.noa-select` 与 `selectOption` 语义）、Checkbox、RadioGroup、Switch、Slider、Tabs、Dialog（原生 `<dialog>`，dialog / drawer 双形态）、Tooltip、Toast（Toaster + toast store）、Card / CardHeader、Badge、Alert、GlyphIcon、ThemeProvider / ThemeSegmented。
- 全状态覆盖：Hover、Pressed（`active:scale-[.97]`）、Focus（`focus-visible` 统一描边）、Loading（`aria-busy` + `LoaderCircle animate-spin`）、Disabled（`disabled:opacity-45`）、Error（`aria-invalid` + `role="alert"`）。
- 图标统一由 `GlyphIcon` 将旧字形映射为 Lucide 图标；无 emoji 按钮文本。

## 2. 双主题 Design Tokens

- 语义变量：`--noa-bg-0`、`--noa-surface-*`、`--noa-card*`、`--noa-text*`、`--noa-primary*`、`--noa-silver`、`--noa-line*`、`--noa-glass`、`--noa-scrim` 等，全部通过 CSS Variables + `@theme inline` 映射到 Tailwind 语义类；业务组件不硬编码主题色。
- 星夜 Starlight：星夜紫 × 银白（暗色，`noa-theme-dark` / `a2ui-dark`）。
- 晨曦 Daybreak：月白 × 薰衣草紫（亮色，`noa-theme-light` / `a2ui-light`）。
- 系统 System：默认偏好；宿主主题（`documentElement.dataset.theme` / MCP Host context）→ `matchMedia('(prefers-color-scheme: light)')` → 星夜兜底；系统配色变化时实时跟随。
- 偏好持久化：`localStorage['noa.theme']` 仅存 `'starlight' | 'daybreak' | 'system'`（兼容旧 `'light'/'dark'` 迁移）；与 `localStorage['noa.scope']` 完全隔离，零存档读写。
- 模板旧内联样式清理：`a2ui-web-page.js` 与 `mcp-a2ui-ui.js` 移除会覆盖 Tailwind `@layer` 的无层级硬编码样式，仅保留 boot 阶段最小 token 兜底；`styles.css` 新增 `.noa-top/.noa-brand/.noa-scope/.noa-main/.noa-nav` 组件层规则。

## 3. 视觉规格核验（浏览器计算样式）

| 项目 | 规格 | 实测 |
| --- | --- | --- |
| 按钮圆角 | 12px | `12px`（`dayRadiusBtn`） |
| 输入框圆角 | 12px | `12px`（`--radius-field`） |
| 卡片圆角 | 16px | `16px`（`--radius-card`） |
| 弹窗 / 移动抽屉圆角 | 24px | `24px`（`--radius-dialog`，抽屉顶部双角） |
| 移动端触控目标 | ≥ 44×44px | 预览页所有可见按钮均达标；Radix Checkbox/Radio 通过 `::after` 扩展 44px 命中区 |
| 主题切换对比度 | WCAG AA ≥ 4.5 | 星夜最低 5.04、晨曦最低 5.15，0 项失败 |

对比度审计覆盖预览页 161 个文本节点 × 2 主题，明细见 `C:/Users/kazag/WorkBuddy/noa/evidence-ui-polish/screens/contrast-audit.json`（仓库副本 `reports/ui-polish-contrast-audit.json`）。

## 4. A2UI First 边界

- 官方 basic catalog 保持原 ID（`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`）、`protocolVersion`、schema 与 18 个组件 / 15 个函数；仅通过 `basicCatalog.copyWith({components})` 注入 NOA UI Kit 渲染实现。
- NOA 扩展 Catalog（SafeSvg、SafeMarkdown、LocalOrder、Progress、Chart、Hero、选择组等）事件绑定与 `data-*` 协议属性不变；模型仍只声明组件语义，不写具体 CSS。
- Web Shell、MCP App Host、世界 / 诺娅 / 图书馆 / 管理页面与 `/ui` 预览页共用同一 `ThemeProvider` 与 NOA UI Kit。

## 5. 组件预览页与验收脚本

- 路由：`/ui`（`apps/sites/src/ui-preview.jsx`）；`worker.js` bearer 门与页面 GET 白名单已加入 `/ui`。
- 预览页提供星夜 / 晨曦 / 系统三态切换、持久化核验、按钮/输入/选择/开关/复选/单选/滑块/标签/提示/徽章/警告/卡片/对话框/抽屉/Toast 全状态展示与交互测试；「返回世界」回到 `/world`。
- `scripts/ui-preview-acceptance.mjs`：主题切换、系统跟随、持久化与存档隔离、交互、圆角/触控目标/对比度审计、375/390/402/430 移动端布局验收（无横向溢出、无 `pageerror`）。
- `scripts/a2ui-browser-acceptance.mjs`：同步适配三态主题断言与当前 host 的 `action_manage` / `persona_manage` / `director_query` 调用语义，覆盖 world / library / noa / admin 全流程、组件画廊、MCP Host 帧与错误边界、375/390/402/430 视口矩阵。

## 6. 视觉证据

目录：`C:/Users/kazag/WorkBuddy/noa/evidence-ui-polish/screens/`（34 张 PNG + `contrast-audit.json`）。

- `preview-1280-{starlight,daybreak,system-dark,system-light}.png`：桌面预览页双主题与系统跟随。
- `preview-390-{starlight,daybreak}.png`、`preview-390-{starlight,daybreak}-{dialog,drawer}.png`：移动端预览页与 24px 弹窗 / 抽屉。
- `web-{375,390,402,430}-{world,library,noa,admin}.png`：Web Shell 四页 × 四视口。
- `mcp-app-{375,390,402,430}-{world,gallery}.png`：MCP App 帧与组件画廊 × 四视口。

所有截图均由本地合成传输生成，未触碰真实存档或生产托管资源。
