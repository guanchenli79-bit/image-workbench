'use strict';
(() => {
  const api=(action,fields={})=>window.workbench.library({action,...fields});
  const byId=id=>document.getElementById(id);
  const label=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  let gallery,options,screen,cache,selected=null,saveTarget,filter='all',refreshId=0;
  const media=(item,controls=false)=>{
    const video=item.record.type==='video';
    const node=document.createElement(video?'video':'img');
    if(video){node.preload=controls?'metadata':'none';node.controls=controls;node.muted=!controls;}
    else {node.alt=item.record.prompt?.slice(0,80)||'已保存图片';node.loading=controls?'eager':'lazy';}
    node.draggable=false;
    node.onerror=()=>{
      if(!node.isConnected)return;
      node.replaceWith(label('span','文件已移动或不可用','lib-missing'));
    };
    node.src=item.url;
    return node;
  };
  function message(text){
    const active=options?.open?options:gallery?.open?gallery:null;
    if(!active){toast(text);return;}
    const node=active.querySelector('.lib-message');
    node.textContent=text;
    clearTimeout(node.timeout);
    node.timeout=setTimeout(()=>{node.textContent='';},4800);
  }
  async function run(action,button){
    if(button?.disabled)return;
    if(button)button.disabled=true;
    try{return await action();}
    catch(error){message(errorMessage(error));}
    finally{if(button)button.disabled=false;}
  }
  function handle(id,action){
    const node=byId(id);
    node.onclick=()=>run(action,node);
  }
  function target(record,index){
    if(!record?.id)return null;
    return {id:record.id,index:index??0};
  }
  async function save(record,index=0){
    return run(async()=>{
      const done=await window.workbench.saveResult(record.id,index);
      if(done)message('已保存到本机，可在「我的作品」查看');
      return done;
    });
  }
  async function favorite(record,index=0){
    return run(async()=>{
      const done=await api('favorite',target(record,index));
      if(done)message('已收藏并保存原文件，可在「我的作品」查看');
      return done;
    });
  }
  function updateOptions(data,initial){
    byId('libFolder').textContent=data.folder||'首次保存时选择本机文件夹';
    byId('libFolder').title=data.folder;
    byId('libChange').textContent=data.folder?'更换目录':'选择目录';
    byId('libReveal').hidden=!data.folder;
    byId('libProjects').replaceChildren(...data.projects.map(name=>new Option(name,name)));
    if(initial){
      byId('libAutomatic').checked=!!data.automatic;
      byId('libByDay').checked=!!data.byDay;
      byId('libNewProject').value=data.project;
    }
  }
  async function settings(record,index){
    return run(async()=>{
      const item=record?.id?{record,index}:currentEntry();
      saveTarget=item?.record?.status==='complete'?target(item.record,item.index):null;
      byId('libSaveAs').hidden=!saveTarget||gallery.open;
      updateOptions(await api('settings'),true);
      options.querySelector('.lib-message').textContent='';
      if(byId('activationScreen').hidden&&!options.open)options.showModal();
    });
  }
  async function open(){
    return run(async()=>{
      selected=null;
      filter='all';
      byId('libQuery').value='';
      byId('libFilter').value='';
      await reload();
      gallery.querySelector('.lib-message').textContent='';
      if(byId('activationScreen').hidden&&!gallery.open)gallery.showModal();
    });
  }
  async function reload(){
    const request=++refreshId;
    const data=await api('list');
    if(request!==refreshId)return;
    cache=data;
    const chooser=byId('libFilter'),previous=chooser.value;
    chooser.replaceChildren(new Option('全部项目',''),new Option('未分类','none'),
      ...cache.projects.map(project=>new Option(project,'project:'+project)));
    if(Array.from(chooser.options).some(o=>o.value===previous))chooser.value=previous;
    byId('libProjects').replaceChildren(...cache.projects.map(name=>new Option(name,name)));
    render();
  }
  function refresh(){
    if(gallery?.open)return run(reload);
  }
  function matches(item){
    const project=byId('libFilter').value;
    if(project&&(project==='none'?!!item.project:'project:'+item.project!==project))return false;
    if(filter==='stars'&&!item.favorite)return false;
    if(['image','video'].includes(filter)&&filter!==item.record.type)return false;
    const text=byId('libQuery').value.trim().toLocaleLowerCase();
    return !text||[item.project,item.name,item.record.prompt,item.record.modelName,item.record.modelId]
      .join(' ').toLocaleLowerCase().includes(text);
  }
  function current(){return cache?.items.find(item=>item.uid===selected);}
  function select(item){
    selected=item?.uid||null;
    for(const node of byId('libGrid').children)node.setAttribute('aria-pressed',String(node.dataset.uid===selected));
    const preview=byId('libPreview');
    byId('libInspector').hidden=!item;
    byId('libBody').classList.toggle('lib-empty',!item);
    if(!item){preview.replaceChildren();return;}
    const record=item.record;
    if(preview.dataset.uid!==item.uid||!preview.firstElementChild){
      preview.replaceChildren(media(item,true));
      preview.dataset.uid=item.uid;
    }
    byId('libLike').textContent=item.favorite?'★ 已收藏':'☆ 收藏';
    byId('libLike').setAttribute('aria-pressed',String(!!item.favorite));
    byId('libModel').textContent=[record.modelName||record.modelId,record.actualRatio,record.resolution!=='default'&&record.resolution,record.quality&&qualityLabel(record.quality)+'画质',record.seconds?record.seconds+' s':''].filter(Boolean).join(' · ');
    byId('libDate').textContent=new Date(item.savedAt).toLocaleString('zh-CN',{hour12:false});
    byId('libWords').textContent=record.prompt||'无提示词';
    byId('libClass').value=item.project||'';
    byId('libQuote').disabled=!record.prompt;
    byId('libReference').hidden=record.type!=='image';
  }
  function enlarge(item){
    if(!item)return;
    byId('libPreview').querySelector('video')?.pause();
    byId('libFull').replaceChildren(media(item,true));
    if(!screen.open)screen.showModal();
  }
  function render(){
    const visible=cache.items.filter(matches);
    byId('libCount').textContent=visible.length+' 件';
    byId('libEmpty').hidden=!!visible.length;
    byId('libEmpty').textContent=cache.items.length?'没有符合条件的作品，试试其他关键词或项目。':'在创作画布点击「收藏」或「保存原图」，就能在这里随时找到作品。';
    for(const button of gallery.querySelectorAll('[data-lib-filter]'))button.setAttribute('aria-pressed',String(button.dataset.libFilter===filter));
    const nodes=document.createDocumentFragment();
    for(const item of visible){
      const tile=label('button',null,'lib-tile');
      tile.dataset.uid=item.uid;
      const pic=label('span',null,'lib-thumb');
      if(item.record.type==='video')pic.append(studioIcon('video'),label('small','视频'));
      else pic.append(media(item));
      if(item.favorite)pic.append(label('span','★','lib-star'));
      const line=label('span',item.project||'未分类','lib-card-caption');
      line.append(label('small',item.record.modelName||item.record.modelId));
      tile.title=item.record.prompt||item.name;
      tile.append(pic,line);
      tile.onclick=()=>select(item);
      tile.ondblclick=()=>enlarge(item);
      nodes.append(tile);
    }
    byId('libGrid').replaceChildren(nodes);
    select(visible.find(item=>item.uid===selected)||visible[0]);
  }
  function makeDialog(id,title,contents){
    const dialog=label('dialog',null,'lib-dialog');
    dialog.id=id;
    dialog.setAttribute('aria-label',title);
    // Only static markup lives in this template. Library values are rendered with textContent.
    dialog.innerHTML=contents;
    dialog.querySelector('[data-lib-close]').onclick=()=>dialog.close();
    for(const el of dialog.querySelectorAll('[data-lib-icon]'))el.replaceWith(studioIcon(el.dataset.libIcon));
    for(const event of ['dragover','drop'])dialog.addEventListener(event,e=>{e.preventDefault();e.stopPropagation();});
    document.body.append(dialog);
    return dialog;
  }
  function bind(){
    if(gallery)return;
    gallery=makeDialog('worksLibrary','我的作品',`
      <header><h2>我的作品</h2><span id="libCount"></span><span class="lib-spacer"></span>
        <button id="libSettings"><i data-lib-icon="save"></i>保存设置</button>
        <button class="lib-close" data-lib-close aria-label="关闭我的作品"><i data-lib-icon="close"></i></button>
      </header>
      <div class="lib-tools">
        <div class="lib-tabs"><button data-lib-filter="all">全部</button><button data-lib-filter="stars">收藏</button>
        <button data-lib-filter="image">图像</button><button data-lib-filter="video">视频</button></div>
        <select id="libFilter" aria-label="按项目筛选"></select>
        <input id="libQuery" aria-label="搜索作品" type="search" placeholder="搜索提示词、模型、项目或文件名">
      </div>
      <div id="libBody">
        <div class="lib-results"><div id="libGrid"></div><p id="libEmpty"></p></div>
        <aside id="libInspector">
          <div id="libPreview"></div>
          <div class="lib-row"><span id="libModel"></span><button id="libZoom" aria-label="放大查看"><i data-lib-icon="expand"></i></button></div>
          <div class="lib-row"><time id="libDate"></time><button id="libLike"></button></div>
          <p id="libWords"></p>
          <div class="lib-row"><input id="libClass" aria-label="调整作品项目" placeholder="输入项目名" maxlength="40" list="libProjects"><button id="libClassify">归类</button></div>
          <div class="lib-row"><button class="lib-primary" id="libQuote"><i data-lib-icon="quote"></i>引用参数</button>
            <button id="libReference"><i data-lib-icon="addImage"></i>作参考</button></div>
          <div class="lib-row"><button id="libLocate"><i data-lib-icon="out"></i>定位文件</button><button id="libRemove" title="保留本机文件，仅移除记录">从列表移除</button></div>
        </aside>
      </div>
      <footer><span class="lib-message" role="status"></span><span>本机原文件不受两小时清理影响。移动或删除原文件会影响预览。</span></footer>`);
    options=makeDialog('libSettingsDialog','保存设置',`
      <header><h2>保存设置</h2><span class="lib-spacer"></span><button class="lib-close" data-lib-close aria-label="关闭保存设置"><i data-lib-icon="close"></i></button></header>
      <div class="lib-options">
        <div class="lib-row"><strong>本机保存位置</strong><button id="libReveal">打开目录</button></div>
        <div class="lib-row"><span id="libFolder"></span><button id="libChange"></button></div>
        <p>更换目录立即生效，已保存的文件留在原处。</p>
        <label for="libNewProject">当前项目</label>
        <input id="libNewProject" list="libProjects" maxlength="40" placeholder="选择已有项目或输入新名称，留空则不分类">
        <label class="lib-auto"><input type="checkbox" id="libByDay">按保存日期建立子文件夹</label>
        <label class="lib-auto"><input type="checkbox" id="libAutomatic">自动保存新完成的图片和视频</label>
        <p>开启后，原文件会自动写入所选文件夹。提示词和生成参数只记录在本机作品库。</p>
        <div class="lib-row"><button id="libSaveAs"><i data-lib-icon="save"></i>当前作品另存为</button><span class="lib-spacer"></span>
          <button class="lib-primary" id="libApply">保存设置</button></div>
        <span class="lib-message" role="status"></span>
      </div>`);
    screen=makeDialog('libViewer','查看原文件','<div id="libFull"></div><button class="lib-close" data-lib-close aria-label="关闭预览"><i data-lib-icon="close"></i></button>');
    const projects=label('datalist');
    projects.id='libProjects';
    document.body.append(projects);
    screen.onclose=()=>byId('libFull').replaceChildren();
    gallery.onclose=()=>{
      ++refreshId;
      byId('libPreview').replaceChildren();
      byId('libGrid').replaceChildren();
      cache=null;
    };
    new MutationObserver(()=>{
      if(!byId('activationScreen').hidden)for(const dialog of [screen,options,gallery])if(dialog.open)dialog.close();
    }).observe(byId('activationScreen'),{attributes:true,attributeFilter:['hidden']});
    byId('libFilter').onchange=byId('libQuery').oninput=render;
    for(const node of gallery.querySelectorAll('[data-lib-filter]'))node.onclick=()=>{filter=node.dataset.libFilter;render();};
    byId('libPreview').ondblclick=()=>enlarge(current());
    handle('libZoom',()=>enlarge(current()));
    handle('libSettings',()=>settings());
    handle('libReveal',()=>api('folder'));
    handle('libChange',async()=>{
      const data=await api('choose');
      if(data)updateOptions(data,false);
    });
    handle('libApply',async()=>{
      const data=await api('configure',{project:byId('libNewProject').value,byDay:byId('libByDay').checked,automatic:byId('libAutomatic').checked});
      if(!data)return;
      options.close();
      await refresh();
      message(data.automatic?'已开启自动保存':'保存设置已更新');
    });
    handle('libSaveAs',async()=>{
      if(saveTarget&&await api('saveAs',saveTarget)){options.close();message('已另存到指定位置');}
    });
    handle('libLike',async()=>{
      const item=current();
      await api('star',{uid:item.uid,value:!item.favorite});
      await reload();
    });
    handle('libClassify',async()=>{
      await api('classify',{uid:selected,project:byId('libClass').value});
      await reload();
      message('项目分类已更新');
    });
    handle('libLocate',()=>api('show',{uid:selected}));
    handle('libRemove',async()=>{if(await api('remove',{uid:selected}))await reload();});
    handle('libQuote',async()=>{
      const item=current();
      const original=state.history.find(record=>record.id===item.sourceId);
      if(item.record.referenceCount&&!original?.referenceIds?.length&&
         !window.confirm('原作品使用了 '+item.record.referenceCount+' 张参考图。作品库只保留成品，是否先恢复提示词和参数，再自行补图？'))return;
      gallery.close();
      await quoteRecord(original||{...item.record,id:item.sourceId});
    });
    handle('libReference',async()=>{
      const model=currentModel();
      if(!model?.refs)throw new Error('请先选择支持参考图的模型');
      if(state.references.length>=(model.maxRefs||10))throw new Error('已达到当前模型的参考图上限');
      await appendReferences(await api('reference',{uid:selected}));
      gallery.close();
      if(!byId('historyView').hidden)setView(state.view);
      toast('已将本机作品添加为参考图');
    });
  }
  window.libraryUI={bind,open,save,favorite,settings,refresh};
})();
