'use strict';

window.promptUI=(()=>{
  let dialog,title,panel,message,working=false;
  const call=(action,data={})=>window.workbench.prompts({action,...data});

  function node(tag,cls,text){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    return el;
  }
  function row(...items){
    const el=node('div','pf-row');
    el.append(...items);
    return el;
  }
  function line(label,...items){
    const el=node('label','pf-field');
    el.append(node('span','',label),...items);
    return el;
  }
  function input(value,maxLength,placeholder,tag='input'){
    const el=node(tag);
    el.value=value||'';
    el.maxLength=maxLength;
    el.placeholder=placeholder;
    el.spellcheck=false;
    el.autocomplete='off';
    return el;
  }
  function status(text='',error=false){
    message.textContent=text;
    message.classList.toggle('pf-error',error);
  }
  function showError(error){
    const text=errorMessage(error);
    if(dialog.open)status(text,true);else toast(text);
  }
  function button(label,action,cls=''){
    const el=node('button',cls,label);
    el.type='button';
    el.onclick=async()=>{
      if(el.disabled||working)return;
      el.disabled=true;
      try{await action();}catch(error){showError(error);}
      finally{el.disabled=false;}
    };
    return el;
  }
  function bind(){
    if(dialog)return;
    dialog=node('dialog','modal pf-dialog');
    title=node('h2');
    title.id='pfTitle';
    dialog.setAttribute('aria-labelledby',title.id);
    const close=button('×',()=>dialog.close(),'modal-close');
    close.setAttribute('aria-label','关闭');
    const head=node('header','modal-head');
    head.append(title,close);
    message=node('p','pf-status');
    message.setAttribute('role','status');
    panel=node('section','pf-panel');
    dialog.append(head,panel,message);
    dialog.addEventListener('cancel',event=>{if(working)event.preventDefault();});
    dialog.addEventListener('close',()=>{if(!dialog.open)panel.replaceChildren();});
    document.body.append(dialog);
  }
  function show(label,kind){
    bind();
    title.textContent=label;
    dialog.dataset.page=kind;
    panel.replaceChildren();
    status();
    if(!dialog.open)dialog.showModal();
  }
  function paramsNow(){
    const model=currentModel();
    if(!model||model.adapter==='unsupported')return null;
    return {type:state.view,modelId:model.id,modelName:model.label,presetId:state.presetId,
      resolution:state.resolutionId,...(state.view==='image'&&state.quality?{quality:state.quality}:{}),seconds:Number($('secondsSelect').value)};
  }
  function details(params){
    return [params.modelName||params.modelId,params.presetId==='auto'?'自动画幅':params.presetId,
      params.type==='video'?(params.seconds?params.seconds+' 秒':''):params.resolution==='default'?'模型默认':params.resolution,
      qualityLabel(params.quality)&&qualityLabel(params.quality)+'画质'].filter(Boolean).join(' · ');
  }
  function groupsOf(items){
    return [...new Set(items.map(item=>item.group))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  }

  function editor(items,item,goBack){
    show(item?'编辑收藏':'收藏提示词','editor');
    const original=item?.prompt||$('promptInput').value.trim();
    const name=input(item?.name||original.replace(/\s+/g,' ').slice(0,22),64,'给提示词取个名字');
    const group=input(item?.group,32,'选择或输入新分类');
    const options=node('datalist');
    options.id='pfCategories';
    for(const value of new Set([...groupsOf(items),'人物定妆','场景设计','道具设计','镜头语言','未分类']))options.append(new Option(value,value));
    group.setAttribute('list',options.id);
    const prompt=input(original,8000,'输入要保留的提示词','textarea');
    const params=item?.params||paramsNow();
    const keep=node('input');
    keep.type='checkbox';
    keep.disabled=!params;
    keep.checked=!!item?.params;
    const choice=node('label','pf-choice');
    choice.append(keep,node('span','',params?'一并收藏'+(item?.params?'原有':'当前')+'参数　'+details(params):'当前模型不可用，仅收藏文字'));
    const note=node('p','pf-note','只保存在本机，不保存参考图和接口凭据。使用时请核对提示词中的图片编号。');
    const save=button(item?'保存修改':'加入收藏',async()=>{
      if(!name.value.trim()){name.focus();return status('请输入标题。',true);}
      if(!prompt.value.trim()){prompt.focus();return status('请输入提示词。',true);}
      working=true;
      try{
        const saved=await call('save',{id:item?.id,name:name.value.trim(),group:group.value.trim(),prompt:prompt.value,params:keep.checked?params:null});
        if(goBack)goBack([saved,...items.filter(other=>other.id!==saved.id)],'已保存到本机');
        else{dialog.close();toast('已加入提示词收藏夹');}
      }finally{working=false;}
    },'pf-primary');
    const footer=row(button(goBack?'返回收藏夹':'取消',()=>goBack?goBack(items):dialog.close()),save);
    footer.classList.add('pf-end');
    panel.append(row(line('标题',name),line('分类',group)),options,line('提示词',prompt),choice,note,footer);
    (original?name:prompt).focus();
  }

  function list(items,query='',group='',notice=''){
    show('提示词收藏夹','list');
    status(notice);
    const queryBox=input(query,200,'搜索标题、分类或提示词');
    queryBox.type='search';
    queryBox.setAttribute('aria-label','搜索收藏');
    const filter=node('select');
    filter.setAttribute('aria-label','按分类筛选');
    const groups=groupsOf(items);
    filter.append(new Option('全部分类',''),...groups.map(key=>new Option(key,key)));
    if(groups.includes(group))filter.value=group;
    const cards=node('div','pf-cards');
    const back=(next,text)=>list(next,queryBox.value,filter.value,text);
    const add=button('＋ 新建',()=>editor(items,null,(next,text)=>list(next,'','',text)),'pf-primary');
    panel.append(row(queryBox,filter,add),cards);
    function render(){
      const words=queryBox.value.trim().toLowerCase();
      const matches=items.filter(item=>(!filter.value||item.group===filter.value)&&
        [item.name,item.group,item.prompt,item.params?.modelName].some(value=>value?.toLowerCase().includes(words)));
      cards.replaceChildren();
      if(!matches.length)cards.append(node('p','pf-empty',items.length?'没有匹配的收藏，试试其他关键词。':'还没有收藏。点击「新建」保存常用提示词。'));
      for(const item of matches){
        const card=node('article','pf-card');
        const name=node('strong','',item.name);
        const tag=node('span','pf-tag',item.group);
        const content=node('p','pf-copy',item.prompt);
        const use=async mode=>{
          dialog.close();
          await quoteRecord({...item.params,prompt:item.prompt},mode);
        };
        const edit=button('编辑',()=>editor(items,item,back));
        const remove=button('删除',async()=>{
          if(!window.confirm('从本机收藏夹删除「'+item.name+'」？'))return;
          working=true;
          try{
            await call('delete',{id:item.id});
            items=items.filter(other=>other.id!==item.id);
            back(items,'已删除');
          }finally{working=false;}
        },'pf-remove');
        const wordsOnly=button(item.params?'只用提示词':'使用提示词',()=>use('prompt'),item.params?'':'pf-accent');
        wordsOnly.classList.add('pf-spacer');
        const actions=row(edit,remove,wordsOnly);
        card.append(row(name,tag),content);
        if(item.params){
          card.append(node('p','pf-note',details(item.params)));
          actions.append(button('引用整套参数',()=>use('all'),'pf-accent'));
        }
        card.append(actions);
        cards.append(card);
      }
    }
    queryBox.oninput=filter.onchange=render;
    render();
    queryBox.focus();
  }
  async function browse(collect){
    bind();
    if(dialog.open||working)return;
    try{
      const items=await call('list');
      if(dialog.open||document.querySelector('dialog[open]')||!$('activationScreen').hidden)return;
      if(collect)editor(items);else list(items);
    }catch(error){showError(error);}
  }

  const choices=[
    ['polish','保持原意润色'],['film','电影写实'],['detail','补充细节'],['light','优化光影'],
    ['lens','镜头语言'],['translate','翻译为英文'],['shorten','精简']
  ];
  async function optimize(){
    bind();
    if(dialog.open||working)return;
    const original=$('promptInput').value;
    if(!original.trim()){toast('请先输入要优化的提示词');$('promptInput').focus();return;}
    const {baseUrl,channelLabel,hasKey}=state.settings;
    if(!hasKey){toast('请先为当前渠道设置 API Key');return;}
    const type=state.view;
    show('AI 提示词优化','optimize');
    const model=input('',256,'输入当前渠道的文本模型 ID');
    const select=node('select');
    select.setAttribute('aria-label','选择候选模型');
    select.hidden=true;
    select.onchange=()=>{if(select.value)model.value=select.value;};
    const load=button('读取模型',async()=>{
      status('正在读取当前渠道的候选模型…');
      const ids=await call('models',{baseUrl});
      if(!model.isConnected)return;
      select.replaceChildren(new Option('选择候选模型',''),...ids.map(id=>new Option(id,id)));
      select.hidden=!ids.length;
      status(ids.length?'请选择支持文本对话的模型。列表仅供参考，以渠道实际权限为准。':'未发现候选模型，请手动输入文本模型 ID。');
    });
    const setup=row(line('文本模型 · '+(channelLabel||'当前渠道'),model),select,load);
    setup.classList.add('pf-setup');
    const modes=node('div','pf-row pf-modes');
    let mode=choices[0][0];
    for(const [key,label] of choices){
      const choice=button(label,()=>{
        mode=key;
        for(const el of modes.children)el.setAttribute('aria-pressed',String(el===choice));
      });
      choice.setAttribute('aria-pressed',String(mode===key));
      modes.append(choice);
    }
    const before=input(original,8000,'','textarea');
    before.readOnly=true;
    const after=input('',8000,'优化后的文字会出现在这里，可以再编辑后使用。','textarea');
    after.readOnly=true;
    const notice=node('p','pf-note pf-warn','点击「开始优化」将向当前渠道的文本模型提交原文和优化要求，可能产生额外费用。不会上传参考图，也不会生成图片或视频。');
    const accept=button('替换提示词',()=>{
      if(!after.value.trim())return status('优化结果不能为空。',true);
      const field=$('promptInput');
      if(state.view!==type||field.value!==original)return status('原提示词或创作模式已变化，请先复制建议再关闭窗口。',true);
      field.value=after.value.trim();
      field.dispatchEvent(new Event('input',{bubbles:true}));
      dialog.close();
      field.focus();
      toast('已替换提示词');
    },'pf-primary');
    accept.disabled=true;
    const run=button('开始优化',async()=>{
      if(!model.value.trim()){model.focus();return status('请指定文本模型 ID，或先读取模型。',true);}
      if(after.value&&!window.confirm('重新优化会覆盖右侧建议，并可能再次产生费用。继续吗？'))return;
      working=true;
      const active=[...modes.children,model,select,load,accept,dialog.querySelector('.modal-close')];
      active.forEach(item=>item.disabled=true);
      after.readOnly=true;
      status('正在优化，请稍候…');
      try{
        const result=await call('optimize',{baseUrl,type,model:model.value.trim(),mode,prompt:original,confirmed:true});
        after.value=result.text;
        run.textContent='重新优化';
        status(result.remembered?'已生成建议。核对后点击「替换提示词」，或关闭窗口保留原文。':'已生成建议，本机未能记住文本模型。');
      }finally{
        working=false;
        active.forEach(item=>item.disabled=false);
        accept.disabled=after.readOnly=!after.value;
      }
    },'pf-accent');
    const footer=row(run,accept);
    footer.classList.add('pf-end');
    panel.append(setup,modes,row(line('待发送原文',before),line('优化建议',after)),notice,footer);
    model.focus();
    try{
      const last=await call('setup',{baseUrl});
      if(!model.value&&model.isConnected)model.value=last;
    }catch(error){if(model.isConnected)showError(error);}
  }
  return {bind,collect:()=>browse(true),open:()=>browse(false),optimize};
})();
