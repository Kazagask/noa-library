// Shared APIs; renderer implementation is supplied only in the client bundle.
import {z} from 'zod/v3';
import {Catalog} from '@a2ui/web_core';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
export const NOA_CATALOG_ID='https://noa.local/catalogs/core/v1';
export const SvgApi={name:'Svg',schema:z.object({markup:z.string().max(32768),description:z.string().max(200).optional()}).strict()};
export const ProgressApi={name:'Progress',schema:z.object({value:z.number().min(0).max(100),label:z.string().max(200)}).strict()};
export const ChartApi={name:'Chart',schema:z.object({values:z.array(z.number().finite()).min(1).max(128),label:z.string().max(200)}).strict()};
export const MarkdownApi={name:'RichMarkdown',schema:z.object({text:z.string().max(8192)}).strict()};
export const coreCatalog=(extra=[SvgApi,ProgressApi,ChartApi,MarkdownApi])=>new Catalog(NOA_CATALOG_ID,'1.0',extra,[]);
export {basicCatalog};
