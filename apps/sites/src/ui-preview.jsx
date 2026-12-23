import React, {useState} from 'react';
import {
  ArrowLeft, Bell, BookOpen, Check, Info, Layers, Maximize2, Moon, PanelBottom, Pencil, Plus,
  Search, Settings, SlidersHorizontal, Sparkles, Sunrise, Monitor, Type, X
} from 'lucide-react';
import {
  Alert, Badge, Button, Card, CardContent, CardFooter, CardHeader, Checkbox, Dialog, Field,
  GlyphIcon, IconButton, Input, RadioGroup, Select, Slider, Switch, Tabs, TabsContent, TabsList,
  TabsTrigger, Textarea, ThemeSegmented, Tooltip, cn, toast, useTheme
} from './ui/index.js';
import {THEME_OPTIONS, themeOption} from './a2ui-theme.js';

/**
 * Unified NOA UI Kit preview (`/ui`). Lives inside the shared ThemeProvider,
 * so the 星夜 / 晨曦 / 系统 switch here is the exact same control and
 * `noa.theme` preference used by the Web shell, the MCP App and the A2UI
 * renderer. Presentation-only: nothing on this page calls a business tool.
 */

function Section({title, subtitle, children, className}){
  return <section aria-label={title} className={cn('grid min-w-0 gap-3 rounded-card border border-line bg-card p-4 shadow-soft',className)}>
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <h2 className="m-0 font-display text-[17px] font-bold leading-snug tracking-[.06em] text-silver">{title}</h2>
      {subtitle?<small className="min-w-0 text-right text-[11.5px] leading-snug text-faint">{subtitle}</small>:null}
    </div>
    {children}
  </section>;
}

function Caption({children}){return <p className="m-0 text-xs leading-relaxed text-muted">{children}</p>;}
function Row({children,className}){return <div className={cn('flex min-w-0 flex-wrap items-center gap-2',className)}>{children}</div>;}

function Swatch({name,varName,className}){
  return <div className="grid min-w-0 gap-1.5">
    <span aria-hidden="true" className={cn('block h-10 w-full rounded-btn border border-line-strong',className)}/>
    <span className="text-xs font-medium text-fg">{name}</span>
    <code className="font-mono text-[10.5px] text-faint">{varName}</code>
  </div>;
}

const RADIUS_SAMPLES=[
  {label:'按钮 Button', value:'12px'},
  {label:'输入框 Field', value:'12px'},
  {label:'卡片 Card', value:'16px'},
  {label:'弹窗 Dialog / Drawer', value:'24px'}
];

const RADIUS_CLASS={ '12px':'rounded-btn', '16px':'rounded-card', '24px':'rounded-dialog' };

export function UiPreview({onExit}){
  const {preference, resolved, hostTheme, systemScheme}=useTheme();
  const option=themeOption(preference);
  const [name,setName]=useState('星港领航员');
  const [email,setEmail]=useState('noa@example');
  const [note,setNote]=useState('');
  const [scope,setScope]=useState('test');
  const [checkboxOn,setCheckboxOn]=useState(true);
  const [checkboxOff,setCheckboxOff]=useState(false);
  const [radio,setRadio]=useState('dawn');
  const [switchOn,setSwitchOn]=useState(true);
  const [switchOff,setSwitchOff]=useState(false);
  const [slider,setSlider]=useState(60);
  const [dialogOpen,setDialogOpen]=useState(false);
  const [drawerOpen,setDrawerOpen]=useState(false);
  const emailInvalid=!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  return <div className="noa-theme-root grid min-w-0 gap-4 px-4 pb-10 pt-4 sm:px-6">
    <header className="flex min-w-0 flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onExit} icon={<ArrowLeft className="h-4 w-4" aria-hidden="true"/>}>返回世界</Button>
        <div className="grid min-w-0 gap-0.5">
          <h1 className="m-0 font-display text-xl font-bold leading-tight tracking-[.06em] text-fg">NOA 组件与主题预览</h1>
          <p className="m-0 text-xs leading-relaxed text-muted">统一组件库 · 双主题设计系统 · A2UI 同源渲染</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ThemeSegmented showLabels/>
      </div>
    </header>

    <Section title="主题状态" subtitle="ThemeProvider · 偏好与本机持久化">
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1 rounded-btn border border-line bg-card-2 p-3">
          <span className="text-[11px] tracking-[.08em] text-faint">当前偏好 · data-theme-pref</span>
          <strong className="font-display text-[15px] text-fg" data-preview-pref={preference}>{option.label} · {option.english}</strong>
          <Caption>{option.hint}</Caption>
        </div>
        <div className="grid min-w-0 gap-1 rounded-btn border border-line bg-card-2 p-3">
          <span className="text-[11px] tracking-[.08em] text-faint">解析结果 · data-theme</span>
          <strong className="font-display text-[15px] text-fg" data-preview-resolved={resolved}>{resolved==='dark'?'星夜（深色）':'晨曦（浅色）'}</strong>
          <Caption>系统配色：{systemScheme==='dark'?'深色':'浅色'}{hostTheme?' · MCP Host 主题：'+(hostTheme==='dark'?'深色':'浅色'):''}</Caption>
        </div>
      </div>
      <Row>
        {THEME_OPTIONS.map(o=><Badge key={o.id} tone={preference===o.id?'violet':'default'}>{o.label} · {o.hint}</Badge>)}
      </Row>
      <Caption>
        「系统」优先跟随 MCP Host 注入的主题，其次跟随系统配色；主题偏好仅存放在本机 <code className="font-mono">noa.theme</code>，
        与世界存档、世界线及任何业务数据完全隔离。
      </Caption>
    </Section>

    <Section title="按钮 Button" subtitle="12px 圆角 · 最小 44×44px 触控目标">
      <Caption>变体（默认 / 悬停 / 按下 / 焦点由同一变体定义提供）</Caption>
      <Row>
        <Button variant="primary">主要操作</Button>
        <Button variant="default">默认</Button>
        <Button variant="outline">描边</Button>
        <Button variant="borderless">轻量</Button>
        <Button variant="ghost">幽灵</Button>
        <Button variant="danger">危险</Button>
        <Button variant="success">成功</Button>
      </Row>
      <Caption>尺寸与状态：小 / 中 / 大 · 加载中 · 禁用 · 仅图标（带提示）</Caption>
      <Row>
        <Button size="sm">小号 Small</Button>
        <Button size="md">中号 Medium</Button>
        <Button size="lg">大号 Large</Button>
        <Button variant="primary" loading>保存中…</Button>
        <Button disabled>已禁用</Button>
        <Button variant="outline" disabled>不可用</Button>
        <Tooltip content="仅图标按钮 · 44×44px">
          <IconButton label="添加" variant="default" icon={<Plus className="h-4 w-4" aria-hidden="true"/>}/>
        </Tooltip>
        <Tooltip content="编辑条目">
          <IconButton label="编辑" icon={<Pencil className="h-4 w-4" aria-hidden="true"/>}/>
        </Tooltip>
        <IconButton label="删除" variant="danger" icon={<X className="h-4 w-4" aria-hidden="true"/>} disabled/>
        <Button variant="primary" icon={<Sparkles className="h-4 w-4" aria-hidden="true"/>} iconRight={<Check className="h-4 w-4" aria-hidden="true"/>}>带图标</Button>
      </Row>
    </Section>

    <Section title="表单 Form" subtitle="Input · Select · Textarea · 错误状态">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Field label="角色名称" hint="仅影响本预览，不会提交到任何存档。">
          <Input value={name} onChange={e=>setName(e.target.value)} placeholder="输入角色名称"/>
        </Field>
        <Field label="联系邮箱" required error={emailInvalid?'请输入有效的邮箱地址':undefined}>
          <Input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com" invalid={emailInvalid}/>
        </Field>
        <Field label="世界" hint="原生 select 保留移动端选择器与键盘行为。">
          <Select value={scope} onChange={e=>setScope(e.target.value)} options={[{value:'test',label:'测试世界'},{value:'test2',label:'第二世界'}]}/>
        </Field>
        <Field label="禁用状态">
          <Input value="只读的示例值" disabled readOnly/>
        </Field>
        <Field label="备注" className="sm:col-span-2" hint="多行文本输入 · 12px 圆角 · 44px 触控高度">
          <Textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="输入备注内容…" rows={3}/>
        </Field>
      </div>
      <Caption>错误提示：上方邮箱字段为空/格式错误时显示错误文字并标记 aria-invalid；下方为始终展示的错误示例。</Caption>
      <div className="grid gap-3 rounded-btn border border-line bg-card-2 p-3 sm:grid-cols-2">
        <Field label="带错误的输入" error="参数不合法：路径不可写">
          <Input defaultValue="/$ref/id" invalid/>
        </Field>
        <Field label="带错误的选项" error="请选择有效的世界线">
          <Select defaultValue="" invalid options={[{value:'',label:'请选择'},{value:'wl-main',label:'wl-main'}]}/>
        </Field>
      </div>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1">
          <Checkbox checked={checkboxOn} onCheckedChange={v=>setCheckboxOn(v===true)} label="已勾选" description="点击 44×44px 热区或文字均可切换"/>
          <Checkbox checked={checkboxOff} onCheckedChange={v=>setCheckboxOff(v===true)} label="未勾选"/>
          <Checkbox indeterminate label="部分选中（indeterminate）" onCheckedChange={()=>{}}/>
          <Checkbox disabled label="已禁用"/>
          <Checkbox disabled checked label="已禁用且勾选"/>
        </div>
        <div className="grid min-w-0 gap-2">
          <Switch label="已开启" description="Radix Switch · role=switch" checked={switchOn} onCheckedChange={setSwitchOn}/>
          <Switch label="已关闭" checked={switchOff} onCheckedChange={setSwitchOff}/>
          <Switch label="已禁用" disabled checked/>
          <RadioGroup label="单选分组 RadioGroup" value={radio} onValueChange={setRadio} options={[
            {value:'dawn',label:'晨曦 · 月白 × 薰衣草紫'},
            {value:'starlight',label:'星夜 · 星夜紫 × 银白'},
            {value:'system',label:'系统 · 跟随系统或 MCP Host'}
          ]}/>
        </div>
      </div>
      <Slider label="思考强度" value={slider} onValueChange={setSlider} min={0} max={100} step={5}/>
    </Section>

    <Section title="标签与提示 Badge · Alert" subtitle="语义色全部来自设计令牌">
      <Row>
        <Badge tone="default">默认</Badge>
        <Badge tone="violet">紫罗兰</Badge>
        <Badge tone="silver">银白</Badge>
        <Badge tone="gold">鎏金</Badge>
        <Badge tone="success" icon={<Check className="h-3 w-3"/>}>成功</Badge>
        <Badge tone="warning">警告</Badge>
        <Badge tone="danger">危险</Badge>
        <Badge tone="info">信息</Badge>
      </Row>
      <div className="grid min-w-0 gap-2.5">
        <Alert tone="info" title="信息提示">世界线读取完成，共 12 条记录可预览。</Alert>
        <Alert tone="success" title="操作已提交">已提交并回读权威状态（R8）。</Alert>
        <Alert tone="warning" title="需要注意">当前世界线尚未启用 V5 / A2UI，不会自动初始化或切换存档。</Alert>
        <Alert tone="danger" title="读取失败" action={<Button variant="default" size="sm">重试读取</Button>}>
          版本冲突：expectedRevision 不匹配，请刷新后重试。
        </Alert>
      </div>
    </Section>

    <Section title="卡片与标签页 Card · Tabs" subtitle="16px 圆角卡片 · 12px 圆角标签">
      <Card>
        <div className="grid gap-4 p-4">
          <CardHeader
            icon={<GlyphIcon glyph="◈" size={18}/>}
            title="人物卡 · 星港领航员"
            subtitle="最近更新于第 12 日 · 星历"
            badge="已激活"
            badgeTone="success"
            action={<Badge tone="silver">v1</Badge>}
          />
          <CardContent>
            <p className="m-0 text-sm leading-relaxed text-muted">卡片容器统一使用 16px 圆角、语义表面色、细描边与柔和阴影；内边距与间距来自统一的空间刻度。</p>
          </CardContent>
          <CardFooter>
            <Button variant="primary" size="sm" onClick={()=>toast({title:'已预览卡片操作',description:'预览页不会提交任何业务事务。',tone:'success'})}>预览操作</Button>
            <Button variant="outline" size="sm" onClick={()=>setDialogOpen(true)}>打开弹窗</Button>
            <Button variant="ghost" size="sm" icon={<PanelBottom className="h-4 w-4" aria-hidden="true"/>} onClick={()=>setDrawerOpen(true)}>打开底部抽屉</Button>
          </CardFooter>
        </div>
      </Card>
      <Tabs defaultValue="overview">
        <TabsList aria-label="组件示例标签页">
          <TabsTrigger value="overview">概览</TabsTrigger>
          <TabsTrigger value="record">记录</TabsTrigger>
          <TabsTrigger value="history">历史</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <Card><CardContent className="grid gap-1 p-3">
            <strong className="font-display text-sm text-fg">概览</strong>
            <Caption>标签页基于 Radix Tabs：方向键切换、激活态使用语义表面色，触发区域高度不小于 44px。</Caption>
          </CardContent></Card>
        </TabsContent>
        <TabsContent value="record">
          <Card><CardContent className="grid gap-1 p-3">
            <strong className="font-display text-sm text-fg">记录</strong>
            <Caption>标签内容使用同一套排版刻度与令牌。</Caption>
          </CardContent></Card>
        </TabsContent>
        <TabsContent value="history">
          <Card><CardContent className="grid gap-1 p-3">
            <strong className="font-display text-sm text-fg">历史</strong>
            <Caption>历史回执仅作为只读快照展示。</Caption>
          </CardContent></Card>
        </TabsContent>
      </Tabs>
    </Section>

    <Section title="浮层与通知 Dialog · Drawer · Toast" subtitle="弹窗与抽屉圆角 24px">
      <Row>
        <Button variant="primary" icon={<Maximize2 className="h-4 w-4" aria-hidden="true"/>} onClick={()=>setDialogOpen(true)}>打开弹窗 Dialog</Button>
        <Button variant="default" icon={<PanelBottom className="h-4 w-4" aria-hidden="true"/>} onClick={()=>setDrawerOpen(true)}>打开底部抽屉 Drawer</Button>
      </Row>
      <Caption>通知 Toaster：固定于视口底部的礼貌实时区域（aria-live=polite），自动消失且可手动关闭。</Caption>
      <Row>
        <Button variant="outline" size="sm" onClick={()=>toast({title:'信息通知',description:'正在保存主题偏好。',tone:'info'})}>信息通知</Button>
        <Button variant="outline" size="sm" onClick={()=>toast({title:'操作成功',description:'已保存到本机偏好。',tone:'success'})}>成功通知</Button>
        <Button variant="outline" size="sm" onClick={()=>toast({title:'注意',description:'当前处于预览模式。',tone:'warning'})}>警告通知</Button>
        <Button variant="outline" size="sm" onClick={()=>toast({title:'读取失败',description:'请稍后重试。',tone:'danger'})}>错误通知</Button>
      </Row>
    </Section>

    <Section title="设计令牌 Tokens" subtitle="CSS Variables · 业务组件零硬编码">
      <Caption>圆角</Caption>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {RADIUS_SAMPLES.map(r=><div key={r.label} className="grid min-w-0 gap-1.5">
          <span aria-hidden="true" className={cn('grid h-14 place-items-center border border-line-strong bg-card-3 font-mono text-xs text-fg',RADIUS_CLASS[r.value])}>{r.value}</span>
          <span className="text-xs leading-snug text-muted">{r.label}</span>
        </div>)}
      </div>
      <Caption>语义色（当前主题下实时解析）</Caption>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
        <Swatch name="画布 canvas" varName="--noa-bg-0" className="bg-canvas"/>
        <Swatch name="表面 surface" varName="--noa-surface-solid" className="bg-card-solid"/>
        <Swatch name="卡片 card" varName="--noa-bg-2" className="bg-surface-2"/>
        <Swatch name="正文 fg" varName="--noa-text" className="bg-fg"/>
        <Swatch name="弱化 muted" varName="--noa-text-muted" className="bg-muted"/>
        <Swatch name="淡色 faint" varName="--noa-text-faint" className="bg-faint"/>
        <Swatch name="主色 primary" varName="--noa-primary" className="bg-primary"/>
        <Swatch name="主色强调 primary-strong" varName="--noa-primary-strong" className="bg-primary-strong"/>
        <Swatch name="银白 silver" varName="--noa-silver" className="bg-silver"/>
        <Swatch name="鎏金 gold" varName="--noa-gold" className="bg-gold"/>
        <Swatch name="成功 success" varName="--noa-success" className="bg-success"/>
        <Swatch name="警告 warning" varName="--noa-warning" className="bg-warning"/>
        <Swatch name="危险 danger" varName="--noa-danger" className="bg-danger"/>
        <Swatch name="信息 info" varName="--noa-info" className="bg-info"/>
        <Swatch name="描边 line" varName="--noa-line-strong" className="bg-line-strong"/>
        <Swatch name="遮罩 scrim" varName="--noa-scrim" className="bg-scrim"/>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="grid gap-1 rounded-btn border border-line bg-card-2 p-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg"><Type className="h-3.5 w-3.5" aria-hidden="true"/>字体</span>
          <Caption>标题：Noto Serif SC / 宋体衬线（font-display）</Caption>
          <Caption>正文：系统无衬线（font-body）</Caption>
          <Caption>等宽：ui-monospace（font-mono）</Caption>
        </div>
        <div className="grid gap-1 rounded-btn border border-line bg-card-2 p-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg"><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true"/>间距刻度</span>
          <Caption>4 / 8 / 12 / 16 / 20 / 24 / 32 px</Caption>
          <Caption>触控目标：最小 44×44px</Caption>
        </div>
        <div className="grid gap-1 rounded-btn border border-line bg-card-2 p-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg"><Sparkles className="h-3.5 w-3.5" aria-hidden="true"/>动效与图标</span>
          <Caption>150–280ms ease-out · 仅位移/透明度/颜色</Caption>
          <Caption>Lucide 线性图标 · 1.8 描边 · 尊重 prefers-reduced-motion</Caption>
        </div>
      </div>
      <Row className="pt-1">
        <Badge tone="silver" icon={<Moon className="h-3 w-3"/>}>星夜 Starlight</Badge>
        <Badge tone="violet" icon={<Sunrise className="h-3 w-3"/>}>晨曦 Daybreak</Badge>
        <Badge tone="info" icon={<Monitor className="h-3 w-3"/>}>系统 System</Badge>
      </Row>
    </Section>

    <Dialog
      open={dialogOpen}
      variant="dialog"
      title="弹窗示例"
      description="24px 圆角 · 原生 dialog 焦点管理 · Esc 或遮罩点击关闭"
      onClose={()=>setDialogOpen(false)}
      footer={<>
        <Button variant="outline" onClick={()=>setDialogOpen(false)}>取消</Button>
        <Button variant="primary" onClick={()=>{setDialogOpen(false);toast({title:'已确认弹窗操作',description:'预览页不会提交任何业务事务。',tone:'success'});}}>确认</Button>
      </>}
    >
      <div className="grid gap-3">
        <Alert tone="info">这是统一组件库中的 Dialog，A2UI 模板挂载为「弹窗」时使用同一个组件。</Alert>
        <Field label="弹窗内输入" hint="输入框、按钮与提示在浮层中保持同一令牌体系。">
          <Input placeholder="输入内容…"/>
        </Field>
      </div>
    </Dialog>

    <Dialog
      open={drawerOpen}
      variant="drawer"
      title="底部抽屉"
      description="移动端从底部滑出，顶部圆角 24px"
      onClose={()=>setDrawerOpen(false)}
      footer={<Button variant="primary" className="w-full" onClick={()=>{setDrawerOpen(false);toast({title:'抽屉已关闭',tone:'info'});}}>完成</Button>}
    >
      <div className="grid gap-3">
        <Caption>抽屉是 A2UI 模板挂载为「抽屉」时使用的同一组件：顶部有拖拽指示条，内容区域可滚动。</Caption>
        <Field label="世界线">
          <Select defaultValue="wl-main" options={[{value:'wl-main',label:'wl-main'},{value:'wl-alt',label:'wl-alt'}]}/>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="default" icon={<BookOpen className="h-4 w-4" aria-hidden="true"/>} onClick={()=>toast({title:'查看档案',tone:'info'})}>查看存档</Button>
          <Button variant="default" icon={<Bell className="h-4 w-4" aria-hidden="true"/>} onClick={()=>toast({title:'提醒偏好',tone:'info'})}>通知设置</Button>
        </div>
        <Row className="justify-center pt-1">
          <Badge tone="info" icon={<Info className="h-3 w-3"/>}>预览模式 · 不写入存档</Badge>
          <Badge tone="silver" icon={<Search className="h-3 w-3"/>}>检索</Badge>
          <Badge tone="silver" icon={<Layers className="h-3 w-3"/>}>挂载层</Badge>
          <Badge tone="silver" icon={<Settings className="h-3 w-3"/>}>设置</Badge>
        </Row>
      </div>
    </Dialog>
  </div>;
}
