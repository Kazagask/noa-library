// NOA A2UI catalog v1: shared API schemas; every browser-only renderer
// implementation is supplied in a2ui-visuals.jsx. Official A2UI basic
// components are reused as-is; only missing capabilities live here.
import {z} from 'zod/v3';
import {Catalog} from '@a2ui/web_core';
import {
  DynamicStringSchema, DynamicBooleanSchema, DynamicNumberSchema, DynamicStringListSchema,
  ChildListSchema, ActionSchema
} from '@a2ui/web_core/v1_0';

export const NOA_CATALOG_ID='https://noa.local/catalogs/core/v1';

// Dynamic*Schema are Zod unions; constraints are added via refine so the
// A2UI binder still recognises them as dynamic (REF description preserved).
const dynStr=(max=8192,min=0)=>DynamicStringSchema.refine(
  v=>typeof v!=='string'||(v.length>=min&&v.length<=max),
  `文本长度须在 ${min}–${max} 之间`
);
const dynStrOpt=max=>dynStr(max).optional();
const dynBool=()=>DynamicBooleanSchema;
const dynBoolOpt=()=>DynamicBooleanSchema.optional();
const dynNum=(min,max,int=false)=>DynamicNumberSchema.refine(
  v=>typeof v!=='number'||(Number.isFinite(v)&&v>=min&&v<=max&&(!int||Number.isInteger(v))),
  int?`须为 ${min}–${max} 的整数`:`数值须在 ${min}–${max} 之间`
);
const dynStrList=(maxItems=64,maxLen=200)=>DynamicStringListSchema.refine(
  v=>!Array.isArray(v)||(v.length<=maxItems&&v.every(x=>typeof x==='string'&&x.length<=maxLen)),
  `字符串列表不得超过 ${maxItems} 项、每项 ${maxLen} 字符`
);
// A list that is either a literal array or a data-model binding.
const dynList=(item,maxItems=1000)=>z.union([
  z.array(item).max(maxItems),
  z.object({'@path':z.string().max(512)}).strict()
]);
const tone=z.enum(['violet','silver','success','warning','danger']).optional();
const selectableTone=z.enum(['violet','silver','success','warning','danger']).optional();
const option=z.object({label:dynStr(200),value:z.string().max(200)}).strict();

export const SvgApi={name:'Svg',schema:z.object({markup:z.string().max(32768),description:z.string().max(200).optional()}).strict()};
export const ProgressApi={name:'Progress',schema:z.object({value:dynNum(0,100),label:dynStr(200)}).strict()};
export const ChartApi={name:'Chart',schema:z.object({
  values:dynList(z.number().finite()).refine(v=>!Array.isArray(v)||(v.length>=1&&v.length<=128),'图表数据须为 1–128 个数值'),
  label:dynStr(200)
}).strict()};
export const MarkdownApi={name:'RichMarkdown',schema:z.object({text:dynStr(8192)}).strict()};
const item=z.object({
  id:z.string().min(1).max(80),
  label:dynStr(200),
  detail:dynStrOpt(200),
  badge:dynStrOpt(40),
  tone:selectableTone
}).strict();
export const GridApi={name:'ItemGrid',schema:z.object({
  label:dynStr(200),
  columns:dynNum(1,6,true).optional(),
  items:dynList(item)
}).strict()};
export const OrderApi={name:'LocalOrder',schema:z.object({label:dynStr(200),items:dynList(item)}).strict()};
export const BadgeApi={name:'Badge',schema:z.object({text:dynStr(120),tone}).strict()};
export const AvatarApi={name:'Avatar',schema:z.object({name:dynStr(80),src:dynStrOpt(65536),size:z.enum(['s','m','l']).optional()}).strict()};
export const AccordionApi={name:'Accordion',schema:z.object({items:dynList(z.object({
  id:z.string().min(1).max(80),
  title:dynStr(200),
  text:dynStr(8192)
}).strict(),64)}).strict()};
// Custom controls write back through A2UI data bindings (props.setValue).
export const SwitchApi={name:'Switch',schema:z.object({
  label:dynStr(120),
  value:dynBool(),
  disabled:z.boolean().optional()
}).strict()};
export const SelectApi={name:'Select',schema:z.object({
  label:dynStr(120),
  options:dynList(option,64),
  value:dynStrList(8,200),
  disabled:z.boolean().optional()
}).strict()};
export const RadioApi={name:'Radio',schema:z.object({
  label:dynStr(120),
  options:dynList(option,64),
  value:dynStrList(8,200),
  disabled:z.boolean().optional()
}).strict()};
export const TableApi={name:'Table',schema:z.object({
  caption:dynStrOpt(200),
  columns:dynList(dynStr(80),16),
  rows:dynList(z.array(dynStr(4000)).max(12),256)
}).strict()};
export const TimelineApi={name:'Timeline',schema:z.object({
  label:dynStrOpt(200),
  items:dynList(z.object({
    id:z.string().min(1).max(80),
    title:dynStr(200),
    detail:dynStrOpt(4000),
    time:dynStrOpt(80),
    tone:selectableTone
  }).strict(),128)
}).strict()};
export const HeadingApi={name:'Heading',schema:z.object({text:dynStr(200),size:z.enum(['display','title','section','eyebrow']).optional()}).strict()};
export const HeroApi={name:'Hero',schema:z.object({
  eyebrow:dynStrOpt(160),
  title:dynStr(200),
  subtitle:dynStrOpt(400),
  art:dynStrOpt(32768),
  artAlt:z.string().max(200).optional(),
  tone:z.enum(['violet','silver','dawn']).optional()
}).strict()};
export const LoadingApi={name:'Loading',schema:z.object({label:dynStrOpt(120)}).strict()};
export const SkeletonApi={name:'Skeleton',schema:z.object({lines:z.number().int().min(1).max(12).optional()}).strict()};
export const EmptyStateApi={name:'EmptyState',schema:z.object({title:dynStr(120),detail:dynStrOpt(400),glyph:z.string().max(16).optional()}).strict()};
export const ErrorStateApi={name:'ErrorState',schema:z.object({title:dynStr(120),detail:dynStrOpt(400)}).strict()};
export const GridLayoutApi={name:'Grid',schema:z.object({columns:z.number().int().min(1).max(4).optional(),children:ChildListSchema}).strict()};
export const CardHeaderApi={name:'CardHeader',schema:z.object({
  title:dynStr(200),
  subtitle:dynStrOpt(300),
  badge:dynStrOpt(60),
  tone,
  icon:z.string().max(16).optional()
}).strict()};

export const CORE_APIS=Object.freeze([
  SvgApi,ProgressApi,ChartApi,MarkdownApi,GridApi,OrderApi,
  BadgeApi,AvatarApi,AccordionApi,SwitchApi,SelectApi,RadioApi,TableApi,TimelineApi,
  HeadingApi,HeroApi,LoadingApi,SkeletonApi,EmptyStateApi,ErrorStateApi,GridLayoutApi,CardHeaderApi
]);
export const coreCatalog=(extra=CORE_APIS)=>new Catalog(NOA_CATALOG_ID,'1.0',extra,[]);
// Names of every NOA extension component (allowed in declarative templates).
export const NOA_COMPONENT_NAMES=Object.freeze(CORE_APIS.map(api=>api.name));
