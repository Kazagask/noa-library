// Built-in UI, not an Asset. The server remains the only authority.
export function renderV5Builtin(app, data, root) {
  const scope={campaignId:data.campaignId,worldlineId:data.worldlineId};
  let revision=data.revision;
  let busy=false;
  root.replaceChildren();
  const el=(tag,text,parent=root)=>{const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;};
  const title=el('h2','NOA · 世界大卡');
  const status=el('p','R'+revision+' · '+scope.campaignId+' / '+scope.worldlineId);
  const nav=el('div','');nav.style.cssText='display:flex;flex-wrap:wrap;gap:8px';
  const pane=el('section','');
  const button=(label,fn,parent=nav)=>{
    const b=el('button',label,parent);b.type='button';b.style.cssText='min-height:44px;max-width:100%;overflow-wrap:anywhere';
    b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await fn();}catch(e){status.textContent=String(e.message??e)+'；请刷新后重试';}finally{busy=false;b.disabled=false;}};return b;
  };
  const call=async(name,args)=>{
    const result=await app.callServerTool({name,arguments:args});
    const r=result?.structuredContent??JSON.parse(result?.content?.find(x=>x.type==='text')?.text??'null');
    if(!r||r.ok===false||result.isError)throw Error(r?.message??r?.code??'请求失败');
    return r.data??r;
  };
  const json=(value,parent=pane)=>{const pre=el('pre',JSON.stringify(value,null,2),parent);pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%';};
  const query=async(q,append=false)=>{
    const r=await call(q.tool,q.arguments);
    if(!append)pane.replaceChildren();
    if(r.revision!==undefined&&q.tool==='state_read')revision=r.revision;
    const state=q.tool==='state_read', args=q.arguments;
    if(state&&args.view==='list'){
      for(const item of r.items??[])button(item.name??item.id??item.key,()=>query({tool:'state_read',arguments:{...scope,section:args.section,view:'card',id:item.id??item.key,expectedRevision:revision}}),pane);
    }else if(state&&args.view==='card'){
      json(r.card);
      for(const x of r.unloaded??[])button('展开 '+x.path,()=>query(x.nextQuery),pane);
      if(r.refNextQuery)button('更多引用',()=>query(r.refNextQuery),pane);
      button('全部字段',()=>query({tool:'state_read',arguments:{...scope,section:args.section,...(args.section==='noa'?{}:{id:args.id}),view:'fields',path:'',expectedRevision:revision}}),pane);
      const path=el('input','',pane);path.placeholder='JSON Pointer，例如 /name';path.style.width='95%';
      const value=el('textarea','',pane);value.placeholder='新值（JSON）';value.style.width='95%';
      button('提交单字段修改',async()=>{
        if(!path.value.startsWith('/')||path.value.startsWith('/$ref'))throw Error('请输入可写字段路径');
        const desired=JSON.parse(value.value);
        if(!window.confirm('确认提交 '+path.value+'？'))return;
        const receipt=await call('state_commit',{...scope,expectedRevision:revision,idempotencyKey:'ui-'+crypto.randomUUID(),operations:[{op:'set',section:args.section,...(args.section==='noa'?{}:{id:args.id}),path:path.value,value:desired}]});
        revision=receipt.revision??receipt.appliedRevision??revision+1;
        await query({tool:'state_read',arguments:{...scope,section:args.section,...(args.section==='noa'?{}:{id:args.id}),view:'card',expectedRevision:revision}});
      },pane);
    }else if(state&&args.view==='fields'){
      for(const f of r.fields??[])button(f.path,()=>query({tool:'state_read',arguments:{...args,view:'value',path:f.path,cursor:undefined}}),pane);
    }else{
      json(Object.hasOwn(r,'value')?r.value:r);
      for(const item of r.items??[]){
        if(item.worldlineId===scope.worldlineId)button(item.worldlineId,()=>query({tool:'worldline_manage',arguments:{...scope,op:'worldlineCard'}}),pane);
        if(item.documentId)button(item.title??item.documentId,()=>query({tool:'worldline_manage',arguments:{...scope,op:'readSettingDocument',documentId:item.documentId,viewer:'gm',view:'value',path:''}}),pane);
      }
      for(const entry of Object.values(r.entries??{})){
        const next=entry?.nextQuery??entry;if(next?.tool&&next.arguments)button(entry.label??next.arguments.op??next.arguments.section,()=>query(next),pane);
      }
    }
    if(r.nextCursor)button('下一页',()=>query({...q,arguments:{...args,cursor:r.nextCursor}}),pane);
    status.textContent='R'+revision+' · '+scope.campaignId+' / '+scope.worldlineId;
  };
  const world=()=>query({tool:'worldline_manage',arguments:{...scope,op:'worldCard'}});
  button('世界',world);
  button('世界设定',()=>query({tool:'worldline_manage',arguments:{...scope,op:'listSettingDocuments',viewer:'gm'}}));
  button('世界线',()=>query({tool:'worldline_manage',arguments:{...scope,op:'listWorldlines'}}));
  for(const [section,label] of Object.entries({actors:'人物',factions:'势力',spaces:'空间',noa:'导演规则',clocks:'时间轴',schedules:'调度'}))
    button(label,()=>query({tool:'state_read',arguments:{...scope,section,view:section==='noa'?'card':'list',expectedRevision:revision}}));
  button('刷新',async()=>{const r=await call('ui_view',{...scope,surface:'v5'});revision=r.revision;await world();});
  title.textContent='NOA · '+scope.campaignId;
  world().catch(e=>{status.textContent=String(e.message??e);});
}
export const V5_BUILTIN_SOURCE=renderV5Builtin.toString();
