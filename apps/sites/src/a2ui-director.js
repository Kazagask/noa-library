// NOA V5.1 director rules: per-campaign declarative template index and
// matching. Agents receive only capability descriptions (template id, call
// parameters and usage conditions) — never the layout body.
export const DIRECTOR_ROLES=Object.freeze(['owner','gm','player']);
const DEFAULT_BUDGET=1200;
const MAX_BUDGET=8192;

const list=xs=>Array.isArray(xs)?xs.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim().slice(0,48)):[];
const boundedStrings=(xs,max=8)=>[...new Set(list(xs))].slice(0,max);

/** Normalizes the optional declarative rule stored with a template. */
export function normalizeRule(rule){
  if(!rule||typeof rule!=='object'||Array.isArray(rule))return {scenes:[],intents:[],keywords:[],roles:['owner','gm'],priority:50,budget:DEFAULT_BUDGET};
  return {
    scenes:boundedStrings(rule.scenes),
    intents:boundedStrings(rule.intents),
    keywords:boundedStrings(rule.keywords,12),
    roles:Array.isArray(rule.roles)&&rule.roles.length?[...new Set(rule.roles.filter(r=>DIRECTOR_ROLES.includes(r)))]:['owner','gm'],
    priority:Number.isFinite(rule.priority)?Math.max(0,Math.min(100,Math.round(rule.priority))):50,
    budget:Number.isFinite(rule.budget)?Math.max(256,Math.min(MAX_BUDGET,Math.round(rule.budget))):DEFAULT_BUDGET
  };
}

const preferredMount=t=>Array.isArray(t.mounts)&&t.mounts.length?(t.mounts.includes('inline')?'inline':t.mounts[0]):'inline';

/** Compact capability description an agent can call without reading the layout. */
export function capabilityOf(t,rule=normalizeRule(t.rule)){
  const params=t.query?.idParameter?{[t.query.idParameter]:'<'+t.query.idParameter+'>'}:undefined;
  const mount=preferredMount(t);
  return {
    id:t.surface,
    assetId:t.assetId??null,
    version:t.version??1,
    digest:t.digest??null,
    label:t.label??t.surface,
    summary:String(t.director??'').slice(0,200),
    useWhen:{
      scenes:rule.scenes,intents:rule.intents,keywords:rule.keywords,
      roles:rule.roles,priority:rule.priority
    },
    mounts:Array.isArray(t.mounts)?t.mounts:[],
    parameter:t.query?.idParameter??null,
    call:{tool:'ui_view',arguments:{surface:t.surface,mount,...(params?{params}:{})}},
    budgetHint:rule.budget
  };
}

function scoreTemplate(t,rule,query){
  const hasScene=Boolean(query.scene),hasIntent=Boolean(query.intent),hasText=Boolean(query.text);
  const selective=rule.scenes.length+rule.intents.length+rule.keywords.length>0;
  if(!hasScene&&!hasIntent&&!hasText)return {score:1,matched:[]};
  let score=0,matched=[];
  if(hasScene&&rule.scenes.includes(query.scene)){score+=30;matched.push('scene:'+query.scene);}
  if(hasIntent&&rule.intents.includes(query.intent)){score+=30;matched.push('intent:'+query.intent);}
  const haystack=(query.text??'').toLowerCase();
  if(haystack){
    for(const keyword of rule.keywords){
      if(haystack.includes(keyword.toLowerCase())){score+=8;matched.push('keyword:'+keyword);}
    }
    // Free-text matching against the human director summary only when the
    // rule declares no criterion; layout bodies are never searched.
    if(!selective){
      const words=list([query.text]).join(' ');
      for(const token of words.split(/[\s,，。；;、]+/).filter(x=>x.length>=2).slice(0,6)){
        if(`${t.label??''} ${t.director??''}`.toLowerCase().includes(token.toLowerCase())){score+=2;matched.push('text:'+token);}
      }
    }
  }
  if(selective&&score===0)return {score:0,matched:[]};
  if(!selective)score+=0.5;
  return {score,matched};
}

/**
 * Match active templates against an agent query.
 * @param items active template entries (v4.ui.active records)
 * @param query {scene,intent,text,role,budget,limit}
 */
export function matchTemplates(items,query={}){
  const role=DIRECTOR_ROLES.includes(query.role)?query.role:'gm';
  const limit=Number.isSafeInteger(query.limit)?Math.max(1,Math.min(32,query.limit)):8;
  const budget=Number.isFinite(query.budget)?Math.max(256,Math.min(MAX_BUDGET,Math.round(query.budget))):DEFAULT_BUDGET;
  const clean={scene:typeof query.scene==='string'?query.scene.slice(0,64):'',intent:typeof query.intent==='string'?query.intent.slice(0,64):'',text:typeof query.text==='string'?query.text.slice(0,160):''};
  const ranked=[];
  let denied=0,unmatched=0;
  for(const t of Array.isArray(items)?items:[]){
    if(!t||typeof t!=='object'||!t.surface)continue;
    const rule=normalizeRule(t.rule);
    if(!rule.roles.includes(role)){denied++;continue;}
    const {score,matched}=scoreTemplate(t,rule,clean);
    if(score<=0){unmatched++;continue;}
    ranked.push({t,rule,score,matched});
  }
  ranked.sort((a,b)=>b.score-a.score||b.rule.priority-a.rule.priority||String(a.t.surface).localeCompare(String(b.t.surface)));
  const out=[];
  let used=0,truncated=false;
  for(const entry of ranked){
    if(out.length>=limit){truncated=true;break;}
    const capability={...capabilityOf(entry.t,entry.rule),matched:entry.matched};
    const bytes=new TextEncoder().encode(JSON.stringify(capability)).length;
    const cap=Math.min(budget,entry.rule.budget||budget);
    if(out.length&&used+bytes>cap){truncated=true;continue;}
    if(!out.length&&bytes>cap){truncated=true;continue;}
    used+=bytes;out.push(capability);
  }
  return {items:out,total:out.length,considered:(items??[]).length,denied,unmatched,truncated,budget,role};
}

/** Short human-readable usage condition for one capability. */
export function describeCapability(cap){
  const when=[];
  if(cap.useWhen.scenes.length)when.push('场景：'+cap.useWhen.scenes.join('/'));
  if(cap.useWhen.intents.length)when.push('意图：'+cap.useWhen.intents.join('/'));
  if(cap.useWhen.keywords.length)when.push('关键词：'+cap.useWhen.keywords.join('/'));
  if(cap.parameter)when.push('参数：'+cap.parameter);
  return `${cap.id} · ${cap.label}${when.length?'（'+when.join('；')+'）':''}`;
}
