'use strict';

// Keep actual reference files in the main process. Only text/size preferences are persisted here.
(function installForm(root){
  const mention=/@(?:参考图|图片|图)(\d+)/g;
  function mentionsToPrompt(text,count){
    return text.replace(mention,(token,n)=>Number(n)>0&&Number(n)<=count?'第'+Number(n)+'张参考图':token);
  }
  function remapMentions(text,before,after){
    return text.replace(mention,(token,n)=>{
      const prior=before[Number(n)-1];
      if(!prior)return token;
      const index=after.findIndex(item=>item.id===prior.id);
      return index<0?'@缺失图'+n:'@图'+(index+1);
    });
  }
  function referenceLimit(model){
    return model?.refs?Math.min(10,model.maxRefs??10):0;
  }
  function referenceIssue(model,count){
    const limit=referenceLimit(model);
    if(count&&!limit)return '当前模型不支持参考图，请移除图片或切换模型';
    if(count>limit)return '当前模型最多支持 '+limit+' 张参考图，请移除 '+(count-limit)+' 张';
    if(!count&&model?.requiredRefs)return '该模型需要参考图';
    return '';
  }
  function validateInput(input,model){
    if(!model||model.adapter==='unsupported'||input.modelId!==model.id)throw new Error('请先选择可用模型');
    if(!input.prompt?.trim())throw new Error('请先填写提示词');
    if(input.prompt.length>8000)throw new Error('提示词超过 8000 字，请缩短后提交');
    const issue=referenceIssue(model,input.referenceIds?.length||0);
    if(issue)throw new Error(issue);
    if(/@(?:缺失图|参考图|图片|图)\d+/.test(input.prompt))throw new Error('提示词中引用的图片缺失，请重新插入 @ 引用或移除该标记');
    if(input.presetId!=='auto'&&(model.defaultSizing||!model.ratios.includes(input.presetId)))throw new Error('当前模型不支持此画幅，请重新选择');
    if(input.type==='image'&&!(model.resolutions||['default']).includes(input.resolutionId))throw new Error('当前模型不支持此分辨率，请重新选择');
    if(input.type==='image'&&model.qualities?.length&&!model.qualities.includes(input.quality))throw new Error('当前模型不支持此画质，请重新选择');
    if(input.type==='video'&&!model.seconds?.some(sec=>Number(sec)===Number(input.seconds)))throw new Error('当前模型不支持此时长，请重新选择');
  }
  function diskDraft(input){
    const {modelId,prompt,presetId,resolutionId,quality,seconds}=input;
    return {modelId,prompt,presetId,resolutionId,quality,seconds,referenceCount:input.references.length};
  }
  if(typeof module!=='undefined'&&typeof document==='undefined'){
    module.exports={mentionsToPrompt,remapMentions,referenceLimit,referenceIssue,validateInput,diskDraft};
    return;
  }

  function read(key,fallback){
    try{return JSON.parse(localStorage.getItem('huajing.form.'+key))??fallback;}catch{return fallback;}
  }
  function save(key,data){
    try{localStorage.setItem('huajing.form.'+key,JSON.stringify(data));}catch{/* Editing still works without disk storage. */}
  }
  function button(label,css='',title=''){
    const b=element('button',css,label);b.type='button';
    if(title){b.title=title;b.setAttribute('aria-label',title);}
    return b;
  }
  function snapshot(){
    const text=$('promptInput').value.trim();
    const prompt=mentionsToPrompt(text,state.references.length);
    return {type:state.view,modelId:currentModel()?.id,
      prompt,...(prompt!==text?{promptTemplate:text}:{}),
      presetId:state.presetId,resolutionId:state.view==='image'?state.resolutionId:undefined,
      ...(state.view==='image'&&state.quality?{quality:state.quality}:{}),
      referenceIds:state.references.map(r=>r.id),referenceDimensions:referenceDimensions(),
      ruleRevision:state.settings.ruleRevision,seconds:Number($('secondsSelect').value)};
  }
  function validate(input){
    const model=(input.type==='video'?state.videoModels:state.imageModels).find(m=>m.id===input.modelId);
    if(!state.settings.hasKey)throw new Error('请先保存当前渠道的 API Key');
    if(state.settings.supported===false&&model?.adapter!=='managed-image')throw new Error('当前渠道暂无可用模型，请先同步模型');
    validateInput(input,model);
  }
  function unusedReferences(ids){
    const other=drafts.get(state.view==='image'?'video':'image')?.references||[];
    return [...new Set(ids)].filter(id=>!other.some(r=>r.id===id)&&!window.productionUI?.protect?.(id));
  }

  // Image and video share only the channel. Restoring a draft never submits or changes credentials.
  const drafts=new Map();
  let draftTimer,ready=false,restoring=false;
  function saveDraft(){
    clearTimeout(draftTimer);
    if(!ready||restoring)return;
    const draft={modelId:state.modelId,prompt:$('promptInput').value,presetId:state.presetId,
      resolutionId:state.view==='image'?state.resolutionId:undefined,
      quality:state.view==='image'?state.quality:undefined,
      seconds:state.view==='video'?Number($('secondsSelect').value):undefined,
      references:state.references.slice()};
    drafts.set(state.view,draft);
    save('draft.'+state.view,diskDraft(draft));
  }
  function queueDraft(){
    if(!ready||restoring)return;
    clearTimeout(draftTimer);
    draftTimer=setTimeout(saveDraft,300);
  }
  function restoreDraft(view){
    if(view!==state.view)return;
    restoring=true;
    closePopup();
    const active=drafts.get(view);
    const stored=active||read('draft.'+view,{});
    const draft=stored&&typeof stored==='object'?stored:{};
    try{
      const model=currentModels().find(m=>m.id===draft.modelId);
      if(model)state.modelId=model.id;
      state.presetId=typeof draft.presetId==='string'?draft.presetId:'auto';
      if(view==='image'&&model&&model.resolutions?.includes(draft.resolutionId))state.resolutionsByModel[model.id]=draft.resolutionId;
      if(view==='image'&&model?.qualities?.includes(draft.quality))state.qualitiesByModel[model.id]=draft.quality;
      state.references=active?.references.slice()||[];
      $('promptInput').value=typeof draft.prompt==='string'?draft.prompt.slice(0,8000):'';
      $('promptCount').textContent=$('promptInput').value.length+' / 8000';
      renderReferences();
      renderModels();
      if(view==='video'&&currentModel()?.seconds?.includes(draft.seconds)){
        $('secondsSelect').value=String(draft.seconds);
        syncSmoothSelect('secondsSelect');
      }
      if(draft.referenceCount>0)toast('已恢复草稿，请重新添加 '+draft.referenceCount+' 张参考图');
      window.updateEstimate?.();
    }finally{restoring=false;ready=true;}
  }
  function refresh(){
    $('promptCount').textContent=$('promptInput').value.length+' / 8000';
    renderReferences();
    updateSizeNote();
    saveDraft();
    window.updateEstimate?.();
  }
  function remember(input){
    saveDraft();
    listAdd('recent',input?.modelId||state.modelId,input?.type||state.view);
  }
  function expired(ids){
    for(const [view,draft] of drafts){
      if(view===state.view)continue;
      const next=draft.references.filter(ref=>!ids.includes(ref.id));
      if(next.length===draft.references.length)continue;
      draft.prompt=remapMentions(draft.prompt,draft.references,next);
      draft.references=next;
      save('draft.'+view,diskDraft(draft));
    }
    const next=state.references.filter(ref=>!ids.includes(ref.id));
    if(next.length!==state.references.length)changeReferences(next);
    toast('部分参考图已过期，请检查提示词中的引用');
  }

  // Controls belonging to the existing smooth dropdown. Reuse its keyboard navigation.
  function listRead(name,view=state.view){
    const list=read(name+'.'+view,[]);
    return Array.isArray(list)?list.filter(v=>typeof v==='string'):[];
  }
  function listAdd(name,id,view=state.view){
    if(!id)return;
    save(name+'.'+view,[id,...listRead(name,view).filter(v=>v!==id)].slice(0,12));
  }
  function ratioOption(b,id){
    const [w,h]=id.split(':').map(Number);
    if(!w||!h){b.prepend(studioIcon('spark'));return;}
    const shape=element('i','ratio-sample');
    shape.style.transform='scale('+Math.min(1,w/h)+','+Math.min(1,h/w)+')';
    b.prepend(shape);
  }
  function modelMenu(menu){
    const rows=[];
    const models=new Map(currentModels().map(m=>[m.id,m]));
    const tools=element('div','model-tools');
    const search=element('input','model-search');
    search.type='search';
    search.placeholder='搜索模型或系列';
    search.autocomplete='off';
    search.setAttribute('aria-label','搜索模型');
    const tabs=element('div','model-filters');
    let filter='all';
    for(const [value,label] of [['all','全部'],['favorites','收藏'],['recent','最近']]){
      const b=button(label);
      b.dataset.filter=value;
      b.onclick=()=>{filter=value;show();};
      tabs.append(b);
    }
    tools.append(search,tabs);
    const list=element('div','form-model-list');
    const empty=element('p','form-empty');
    const options=Array.from(menu.querySelectorAll('.smooth-select-option'));
    for(const option of options){
      const id=option.dataset.value;
      const model=models.get(id);
      const family=model?.family||'待适配';
      const row=element('div','form-model-row');
      const title=option.textContent;
      const subtitle=element('small');
      option.replaceChildren(element('span','',title),subtitle);
      option.title=model?.description||id;
      row.append(option);
      if(model&&model.adapter!=='unsupported'){
        const star=button('☆','model-favorite');
        star.onclick=event=>{
          event.stopPropagation();
          const old=listRead('favorites');
          save('favorites.'+state.view,old.includes(id)?old.filter(v=>v!==id):[id,...old]);
          const top=menu.scrollTop;
          show();
          menu.scrollTop=top;
          if(star.isConnected)star.focus({preventScroll:true});
          else search.focus({preventScroll:true});
        };
        row.append(star);
      }
      rows.push({id,model,row,subtitle,family,keywords:[title,id,family].join(' ').toLowerCase()});
    }
    function show(){
      const favorites=listRead('favorites'),recent=listRead('recent');
      const selected=filter==='favorites'?favorites:filter==='recent'?recent:null;
      for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(filter===tab.dataset.filter));
      const parts=search.value.trim().toLowerCase().split(/\s+/);
      const visible=rows.filter(r=>(!selected||selected.includes(r.id))&&parts.every(p=>r.keywords.includes(p)));
      if(selected)visible.sort((a,b)=>selected.indexOf(a.id)-selected.indexOf(b.id));
      let family='';
      list.replaceChildren();
      for(const {row,model,id,subtitle,family:group} of visible){
        if(!selected&&group!==family){
          list.append(element('div','smooth-select-group',group));
          family=group;
        }
        const star=row.querySelector('.model-favorite');
        if(star){
          const yes=favorites.includes(id);
          star.textContent=yes?'★':'☆';
          star.title=yes?'取消收藏':'收藏模型';
          star.setAttribute('aria-label',star.title+' '+model.label);
          star.setAttribute('aria-pressed',String(yes));
          const limit=referenceLimit(model);
          const resolution=state.view==='image'?(model.resolutions||[]).filter(r=>r!=='default').join(' / '):(model.seconds||[]).join(' / ')+' 秒';
          const issue=referenceIssue(model,state.references.length);
          const sizing=(state.presetId!=='auto'&&!model.ratios?.includes(state.presetId))?'改用自动画幅':'';
          const label=limit?(model.requiredRefs?'需参考':'可参考')+' ≤ '+limit+' 张':'仅文本输入';
          subtitle.textContent=[issue||label,resolution,sizing].filter(Boolean).join(' · ');
          subtitle.classList.toggle('form-attention',!!(issue||sizing));
        }else subtitle.textContent='暂不可调用';
        list.append(row);
      }
      empty.hidden=visible.length>0;
      empty.textContent=search.value?'未找到匹配的模型':filter==='favorites'?'点模型右侧的 ☆ 可加入收藏':'还没有最近使用的模型';
      menu.scrollTop=0;
    }
    search.addEventListener('input',show);
    search.addEventListener('keydown',event=>{
      if(event.isComposing){event.stopPropagation();return;}
      if(['Home','End'].includes(event.key))event.stopPropagation();
      if(event.key==='Enter'){
        event.preventDefault();
        list.querySelector('.smooth-select-option:enabled')?.click();
      }
    });
    menu.replaceChildren(tools,list,empty);
    menu.onShow=()=>{
      filter='all';search.value='';show();search.focus({preventScroll:true});
    };
    show();
  }

  // Floating controls live outside the scrolling panel, so they cannot be clipped.
  let popup,mentionState,dragId;
  function closePopup(){
    popup?.remove();popup=null;mentionState=null;
    const input=$('promptInput');
    input.removeAttribute('aria-controls');
    input.removeAttribute('aria-activedescendant');
  }
  function positionPopup(el,anchor){
    document.body.append(el);
    popup=el;
    const rect=anchor.getBoundingClientRect();
    const top=rect.top-10,bottom=innerHeight-rect.bottom-10;
    const down=bottom>=el.offsetHeight||bottom>=top;
    el.style.maxHeight=Math.max(110,Math.min(310,down?bottom:top))+'px';
    el.style.top=(down?rect.bottom+5:rect.top-el.offsetHeight-5)+'px';
    el.style.left=Math.max(8,Math.min(rect.left,innerWidth-el.offsetWidth-8))+'px';
  }
  function insertMention(index,from,to){
    const prompt=$('promptInput');
    const token='@图'+(index+1)+' ';
    if(prompt.value.length+token.length-(to-from)>8000)return toast('提示词长度已达到上限');
    closePopup();
    prompt.setRangeText(token,from,to,'end');
    prompt.focus();
    prompt.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function showMentions(){
    closePopup();
    const input=$('promptInput'),caret=input.selectionStart;
    if(document.activeElement!==input||caret!==input.selectionEnd||!state.references.length||!currentModel()?.refs)return;
    const query=input.value.slice(0,caret).match(/@(?:图|图片|参考图)?(\d{0,2})$/);
    if(!query)return;
    const el=element('div','form-popup mention-popup');
    el.id='mentionChoices'; el.setAttribute('role','listbox');
    el.setAttribute('aria-label','插入参考图编号');
    state.references.forEach((r,i)=>{
      if(query[1]&&!String(i+1).startsWith(query[1]))return;
      const img=element('img');
      img.src=r.preview;img.alt='';
      const action=button('','mention-choice');
      action.id='mention-'+i;
      action.setAttribute('role','option');
      action.append(img,element('strong','','图'+(i+1)),element('span','',r.name));
      action.onmousedown=e=>e.preventDefault();
      action.onclick=()=>insertMention(i,caret-query[0].length,caret);
      el.append(action);
    });
    if(!el.childElementCount)return;
    mentionState={index:0};
    input.setAttribute('aria-controls',el.id);
    positionPopup(el,input);
    highlightMention(0);
  }
  function highlightMention(delta){
    const n=popup.childElementCount;
    mentionState.index=(mentionState.index+n+delta)%n;
    const selected=popup.children[mentionState.index];
    for(const item of popup.children)item.setAttribute('aria-selected',String(item===selected));
    $('promptInput').setAttribute('aria-activedescendant',selected.id);
    selected.scrollIntoView({block:'nearest'});
  }
  function changeReferences(next,keepNumbers=false){
    closePopup();
    if(!keepNumbers)$('promptInput').value=remapMentions($('promptInput').value,state.references,next);
    state.references=next;
    refresh();
  }
  function move(id,index){
    const next=state.references.slice();
    const from=next.findIndex(r=>r.id===id);
    if(from<0||from===index)return;
    next.splice(index,0,next.splice(from,1)[0]);
    changeReferences(next);
    $('referenceList').children[index]?.scrollIntoView({inline:'nearest',block:'nearest'});
  }
  async function remove(refs){
    const ids=refs.map(r=>r.id);
    try{
      changeReferences(state.references.filter(r=>!ids.includes(r.id)));
      await window.workbench.clearReferences(unusedReferences(ids));
    }catch(error){toast(errorMessage(error));}
  }
  async function decodeReferences(found){
    for(const ref of found){
      const img=new Image();
      img.src=ref.preview;
      try{await img.decode();}catch{throw new Error(ref.name+' 无法作为图片打开');}
      ref.width=img.naturalWidth;ref.height=img.naturalHeight;
    }
    return found;
  }
  async function add(found,replaceId=null,view=state.view){
    if(!found?.length)return;
    try{
      if(replaceId&&found.length!==1)throw new Error('替换时请选择一张图片');
      await decodeReferences(found);
      if(view!==state.view)throw new Error('已切换创作模式，请重新添加图片');
      const limitIssue=referenceIssue(currentModel(),state.references.length+found.length-(replaceId?1:0));
      if(limitIssue)throw new Error(limitIssue);
      if(replaceId){
        const index=state.references.findIndex(r=>r.id===replaceId);
        if(index<0)throw new Error('原参考图已移除，请重新添加');
        const next=state.references.slice();
        next[index]=found[0];
        changeReferences(next,true);
        await window.workbench.clearReferences(unusedReferences([replaceId]));
      }else{
        changeReferences([...state.references,...found],true);
        $('referenceList').lastElementChild?.scrollIntoView({inline:'nearest',block:'nearest'});
      }
    }catch(error){
      const extra=found.filter(r=>!state.references.some(kept=>kept.id===r.id));
      if(extra.length)await window.workbench.clearReferences(unusedReferences(extra.map(r=>r.id)));
      throw error;
    }
  }
  function referenceMenu(anchor,ref,index){
    closePopup();
    const el=element('div','form-popup reference-popup');
    const action=(label,fn,disabled=false)=>{
      const control=button(label);
      control.disabled=disabled;
      control.onclick=async()=>{
        closePopup();
        try{await fn();}catch(e){toast(errorMessage(e));}
      };
      el.append(control);
    };
    const input=$('promptInput');
    action('插入 @图'+(index+1),()=>insertMention(index,input.selectionStart,input.selectionEnd));
    action(index?'设为主图（移至首位）':'当前主图',()=>move(ref.id,0),!index);
    action('向左移动',()=>move(ref.id,index-1),!index);
    action('向右移动',()=>move(ref.id,index+1),index===state.references.length-1);
    action('替换图片…',async()=>add(await window.workbench.chooseReferences(),ref.id));
    action('查看大图',()=>showImagePreview(ref.preview,ref.name,'参考图'));
    action('移除',()=>remove([ref]));
    positionPopup(el,anchor);
    el.querySelector('button').focus({preventScroll:true});
  }
  function cards(){
    const host=$('referenceList');
    const previous=host.scrollLeft;
    host.replaceChildren();
    $('clearReferences').hidden=!state.references.length;
    $('addReference').disabled=state.references.length>=referenceLimit(currentModel());
    state.references.forEach((r,i)=>{
      const card=element('div','reference-card');
      const img=element('img');
      img.src=r.preview;img.alt=r.name;img.tabIndex=0;img.draggable=false;
      img.title='双击放大 · 拖动排序 · 右键替换或设为主图';
      img.setAttribute('role','button');
      img.setAttribute('aria-label','查看图'+(i+1)+' '+r.name);
      img.ondblclick=()=>showImagePreview(r.preview,r.name,'参考图');
      img.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();img.ondblclick();}};
      const tag=button(i?'图'+(i+1):'主图 1','ref-tag','插入 @图'+(i+1));
      tag.onclick=()=>insertMention(i,$('promptInput').selectionStart,$('promptInput').selectionEnd);
      const close=button('×','ref-close','移除图'+(i+1));
      close.onclick=()=>remove([r]);
      const more=button('···','ref-more','图'+(i+1)+' 操作');
      more.onclick=()=>referenceMenu(card,r,i);
      card.oncontextmenu=e=>{e.preventDefault();more.onclick();};
      card.draggable=true;
      card.ondragstart=e=>{
        closePopup();dragId=r.id;
        e.dataTransfer.setData('application/x-huajing-reference',r.id);
        e.dataTransfer.effectAllowed='move';
      };
      card.ondragover=e=>{
        if(!dragId)return;
        e.preventDefault();e.stopPropagation();
        e.dataTransfer.dropEffect='move';
        card.classList.toggle('ref-target',dragId!==r.id);
        const rect=host.getBoundingClientRect();
        if(e.clientX<rect.left+18)host.scrollLeft-=18;
        if(e.clientX>rect.right-18)host.scrollLeft+=18;
      };
      card.ondragleave=()=>card.classList.remove('ref-target');
      card.ondragend=()=>{dragId=null;for(const c of host.children)c.classList.remove('ref-target');};
      card.ondrop=e=>{
        if(!dragId)return;
        e.preventDefault();e.stopPropagation();
        const id=dragId;
        card.ondragend();move(id,i);
      };
      card.append(img,tag,more,close);
      host.append(card);
    });
    host.scrollLeft=previous;
    queueDraft();
  }
  function referenceHint(){
    const model=currentModel();
    const count=state.references.length,limit=referenceLimit(model);
    const issue=referenceIssue(model,count);
    const hint=$('referenceHint');
    hint.textContent=limit?(model.requiredRefs?'必填':'可选')+' · '+count+' / '+limit:
      count?'不支持 · 已添加 '+count+' 张':'此模型不支持参考图';
    hint.title=issue||'自动画幅优先参考主图，拖动可排序';
    hint.classList.toggle('form-attention',!!issue);
    $('addReference').disabled=count>=limit;
    if($('formProblem')){
      $('formProblem').hidden=!(issue&&count);
      $('formProblem').textContent=issue;
    }
  }
  function sizeHint(result){
    const el=$('ratioAdvice');
    if(!el)return;
    el.hidden=true;
    if(!result?.ratio)return;
    const suggested=result.promptRatio;
    const follow=state.presetId==='auto'&&state.references.length>0;
    if(!suggested||suggested===result.ratio||!/(?:\d\s*[:：]\s*\d|横屏|横版|竖版|纵向|竖屏|手机壁纸|portrait|landscape|vertical|方形|square)/i.test($('promptInput').value))return;
    const apply=button('改用 '+suggested,'link');
    apply.onclick=()=>{
      $('ratioGrid').value=suggested;
      $('ratioGrid').dispatchEvent(new Event('change',{bubbles:true}));
      syncSmoothSelect('ratioGrid');
    };
    const support=Array.from($('ratioGrid').options).some(option=>option.value===suggested);
    el.replaceChildren(element('span','',(follow?'跟随主图 ':'当前画幅 ')+result.ratio+' · 提示词 '+suggested));
    if(support)el.append(apply);
    else el.append(element('span','','模型不支持该比例'));
    el.hidden=false;
  }
  function bind(){
    const input=$('promptInput');
    const hint=$('referenceHint');
    const tools=element('div','inline ref-tools');
    const clear=button('清空','link','清空当前模式的参考图');
    clear.id='clearReferences';clear.hidden=true;
    clear.onclick=()=>{
      if(!state.references.length||!window.confirm('清空当前模式的全部参考图？'))return;
      void remove(state.references);
    };
    hint.replaceWith(tools);
    tools.append(hint,clear);
    const how=element('span','ref-tip','Ctrl+V 粘贴 · @ 引用');
    hint.closest('.line').querySelector('h3').after(how);
    const problem=element('p','form-attention hint');
    problem.id='formProblem';problem.hidden=true;
    $('referenceRow').after(problem);
    const advice=element('div','line');
    advice.id='ratioAdvice';advice.hidden=true;
    $('creationView').querySelector('.params').after(advice);
    document.addEventListener('paste',event=>{
      if(!$('activationScreen').hidden||$('creationView').hidden||document.querySelector('dialog[open]')||
        event.target.closest('input,select,[contenteditable=true]')||event.target.closest('textarea')&&event.target!==input)return;
      const files=Array.from(event.clipboardData?.files||[]).filter(file=>file.type.startsWith('image/'));
      if(!files.length)return;
      event.preventDefault();
      void addDroppedReferences(files).catch(e=>toast(errorMessage(e)));
    });
    input.addEventListener('input',event=>{queueDraft();if(!event.isComposing)showMentions();});
    input.addEventListener('keydown',event=>{
      if(!mentionState||event.isComposing)return;
      if(event.key==='ArrowDown'||event.key==='ArrowUp')highlightMention(event.key==='ArrowDown'?1:-1);
      else if(event.key==='Enter'||event.key==='Tab')popup.children[mentionState.index].click();
      else{if(['ArrowLeft','ArrowRight','Escape','Home','End'].includes(event.key))closePopup();return;}
      event.preventDefault();event.stopImmediatePropagation();
    },true);
    input.addEventListener('blur',()=>{if(mentionState)closePopup();});
    document.addEventListener('pointerdown',event=>{if(popup&&!popup.contains(event.target))closePopup();},true);
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closePopup();});
    document.querySelector('.fields').addEventListener('scroll',closePopup);
    window.addEventListener('resize',closePopup);
    window.addEventListener('pagehide',saveDraft);
    window.addEventListener('beforeunload',saveDraft);
  }
  root.formUI={snapshot,validate,remember,refresh,saveDraft,restoreDraft,queueDraft,bind,expired,unusedReferences,decodeReferences,mentionsToPrompt,
    add,cards,referenceHint,referenceIssue,modelMenu,ratioOption,sizeHint,closePopup};
})(globalThis);
