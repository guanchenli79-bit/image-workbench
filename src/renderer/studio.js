'use strict';

const iconPaths={
  batch:'M3 4h7v7H3ZM14 4h7v7h-7ZM3 15h7v6H3ZM14 18h7M17.5 14.5v7',
  folder:'M3 6q0-2 2-2h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2ZM3 10h18',
  star:'m12 2 3 6 6.8 1-4.9 4.8 1.2 6.8-6.1-3.2-6.1 3.2 1.2-6.8L2.2 9 9 8Z',
  image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 5-6 4 4 M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  video:'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM16 10l6-4v12l-6-4',
  history:'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  down:'M6 9l6 6 6-6',left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',
  wall:'M5 4h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 15l5-5 3 3 4-5 6 6 M10 21h4',
  moon:'M20.8 14A9 9 0 1 1 10 3.2 8 8 0 0 0 20.8 14Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  update:'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 16V8m-3 3 3-3 3 3',
  compare:'M12 2v20M8 5H5q-2 0-2 2v10q0 2 2 2h3M16 5h3q2 0 2 2v10q0 2-2 2h-3',
  expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  shrink:'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
  quote:'M4 6h6v7q0 5-6 6v-3q3-1 3-4H4ZM14 6h6v7q0 5-6 6v-3q3-1 3-4h-3Z',
  addImage:'M12 3H5q-2 0-2 2v14q0 2 2 2h14q2 0 2-2v-7M3 17l5-5 4 4 4-5 5 5M18 2v7m-3.5-3.5h7',
  copy:'M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2ZM3 16V5q0-2 2-2h11',
  save:'M4 15v4q0 2 2 2h12q2 0 2-2v-4M12 3v12M7 10l5 5 5-5',
  out:'M6 18 18 6M6 6h12v12',
  timer:'M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0M10 2h4M12 10v4l3 1M18 8l2-2',
  reset:'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  plus:'M5 12h14M12 5v14',minus:'M5 12h14',close:'M6 6l12 12M6 18 18 6',
  sync:'M3 5v5h5M3 10a9 9 0 0 1 17-2M21 19v-5h-5m5 0a9 9 0 0 1-17 2',
  layers:'M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  spark:'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6',
  swap:'M3 8h18l-4-4M21 16H3l4 4'
};
function studioIcon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.classList.add('studio-icon');
  path.setAttribute('d',iconPaths[name]);
  svg.append(path);
  return svg;
}
for(const el of document.querySelectorAll('[data-icon]'))el.replaceWith(studioIcon(el.dataset.icon));

let manualCheck=false;
let canvasZoom,previewZoom;
let chosenKey=null;
let renderedKey=null;
let newestId=null;
let galleryEntries=[];
let filteredRecords=[];
const markedRecords=new Set();

function element(tag,className,text){
  const el=document.createElement(tag);
  if(className)el.className=className;
  if(text!=null)el.textContent=text;
  return el;
}
function onAction(id,action){
  const button=$(id);
  button.addEventListener('click',async()=>{
    if(button.dataset.busy)return;
    button.dataset.busy='true';
    try{await action();}
    catch(error){toast(errorMessage(error));}
    finally{delete button.dataset.busy;}
  });
}

function zoomControl(stage,scaleButton){
  let scale=1,x=0,y=0,drag=null;
  function apply(){
    const img=stage.querySelector('img:not(.halo)');
    if(img){
      const limitX=img.clientWidth*(scale-1)/2;
      const limitY=img.clientHeight*(scale-1)/2;
      x=Math.max(-limitX,Math.min(limitX,x));
      y=Math.max(-limitY,Math.min(limitY,y));
      img.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
      img.draggable=scale===1&&img.classList.contains('generated-image');
    }
    stage.classList.toggle('zoomed',scale>1);
    scaleButton.textContent=Math.round(100*scale)+'%';
    if(scaleButton.id==='resetZoom')scaleButton.hidden=scale===1;
  }
  function adjust(factor,dx=0,dy=0){
    const next=Math.min(8,Math.max(1,scale*factor));
    x=dx+(x-dx)*next/scale;
    y=dy+(y-dy)*next/scale;
    scale=next;
    apply();
  }
  function reset(){scale=1;x=y=0;drag=null;apply();}
  stage.addEventListener('wheel',event=>{
    if(!stage.querySelector('img:not(.halo)'))return;
    event.preventDefault();
    const box=stage.getBoundingClientRect();
    adjust(Math.exp(-Math.sign(event.deltaY)*.2),event.clientX-box.left-box.width/2,event.clientY-box.top-box.height/2);
  },{passive:false});
  stage.addEventListener('pointerdown',event=>{
    if(scale===1||event.target.tagName!=='IMG'||event.button!==0)return;
    drag={x:event.clientX-x,y:event.clientY-y};
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove',event=>{
    if(!drag)return;
    x=event.clientX-drag.x;
    y=event.clientY-drag.y;
    apply();
  });
  stage.addEventListener('lostpointercapture',()=>{drag=null;});
  scaleButton.addEventListener('click',reset);
  return {adjust,reset};
}

function isWorking(record){return ['queued','submitting','pending'].includes(record.status);}
function availableImage(item){
  return item?.record.type==='image'&&item.url&&item.record.status==='complete'&&item.record.expiresAt>Date.now();
}
function currentEntry(){return galleryEntries.find(item=>item.key===chosenKey);}
function describe(record){
  return [record.modelName,record.actualRatio,record.resolution!=='default'&&record.resolution,
    record.type==='image'&&qualityLabel(record.quality)&&qualityLabel(record.quality)+'画质',
    record.type==='video'&&record.seconds&&record.seconds+' 秒'].filter(Boolean).join(' · ');
}
function updateTime(){
  for(const node of document.querySelectorAll('[data-expiry]')){
    const remaining=Number(node.dataset.expiry)-Date.now();
    const minutes=Math.ceil(remaining/60000);
    node.classList.toggle('urgent',minutes<=15);
    node.textContent=remaining<=0?'已过期':minutes<=1?'剩余不到 1 分钟':
      '剩余 '+(minutes>=60?Math.floor(minutes/60)+' 小时 ':'')+(minutes%60?minutes%60+' 分钟':'');
  }
}
function setTime(node,record){
  if(record.status==='complete'&&record.expiresAt)node.dataset.expiry=record.expiresAt;
  else{
    delete node.dataset.expiry;
    node.classList.remove('urgent');
    node.textContent=statusLabel(record);
  }
}
function renderStage(){
  const item=currentEntry();
  const record=item?.record;
  const hasImage=availableImage(item);
  const canPlay=record?.type==='video'&&item.url;
  const content=$('artContent');
  $('artMeta').hidden=!record;
  $('artActions').hidden=!record;
  $('prevArt').hidden=$('nextArt').hidden=galleryEntries.length<2;
  $('compareArt').disabled=!hasImage||galleryEntries.filter(availableImage).length<2;
  $('enlargeArt').disabled=!hasImage;
  $('saveArt').disabled=!hasImage&&!canPlay;
  const saved=record?.savedIndices?.includes(item.index);
  $('saveLabel').textContent=saved?'已保存':record?.type==='video'?'保存视频':'保存原图';
  $('saveArt').classList.toggle('is-saved',!!saved);
  $('favoriteArt').hidden=!hasImage&&!canPlay;
  $('againArt').hidden=!record?.prompt||isWorking(record)||productionUI.recoverable(record);
  $('againArt').lastChild.textContent=record?.type==='video'?'再来一条':'再来一张';
  $('retryTask').hidden=!productionUI.recoverable(record);
  $('retryTask').textContent=record?.retryUntil>Date.now()?'重试下载':'重新查询';
  $('copyArt').title=hasImage?'复制图像':'复制提示词';
  $('copyPixels').hidden=$('referenceArt').hidden=!hasImage;
  $('quoteArt').disabled=$('copyWords').disabled=!record?.prompt;
  $('copyArt').disabled=!hasImage&&!record?.prompt;
  if(record){
    $('artDetail').textContent=describe(record)+(record.media.length>1?' · '+(item.index+1)+' / '+record.media.length:'');
    $('artDetail').title=record.prompt||'';
    setTime($('artTime'),record);
    updateTime();
  }
  const nextKey=hasImage||canPlay?item.url:null;
  if(nextKey&&renderedKey===nextKey)return;
  renderedKey=nextKey;
  content.replaceChildren();
  if(hasImage||canPlay){
    if(hasImage){
      const halo=element('img','halo');
      halo.src=item.url;halo.alt='';halo.draggable=false;
      content.append(halo);
    }
    const media=mediaElement(record,item.index);
    media.addEventListener('error',()=>{
      if(content.contains(media))content.replaceChildren(element('p','empty','作品读取失败，请检查文件是否已过期'));
    });
    content.append(media);
  }else{
    const empty=element('div','stage-message');
    empty.append(studioIcon(!record?'image':isWorking(record)?'spark':'history'));
    empty.append(element('strong','',record?statusLabel(record):'在这里查看你的作品'));
    if(!record)empty.append(element('span','','填写右侧提示词，开始第一次创作'));
    else{
      if(isWorking(record)&&record.status!=='queued')empty.append(progressElement(record));
      const detail=record.error||record.lastPollError||record.prompt;
      if(detail)empty.append(element('p','',detail));
    }
    content.append(empty);
  }
  canvasZoom?.reset();
}
function chooseArt(key){
  chosenKey=key;
  $('artStage').querySelector('.finish-progress')?.remove();
  closeCopy();
  for(const thumb of $('recentList').children){
    const active=thumb.dataset.key===key;
    thumb.setAttribute('aria-pressed',String(active));
    if(active)thumb.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
  }
  renderStage();
}
function stepArt(direction){
  const index=galleryEntries.findIndex(item=>item.key===chosenKey);
  if(galleryEntries.length)chooseArt(galleryEntries[(index+direction+galleryEntries.length)%galleryEntries.length].key);
}
function renderStrip(){
  const list=$('recentList');
  const oldPosition=list.scrollLeft;
  const visible=galleryEntries.filter((item,i)=>i<24||isWorking(item.record)||item.key===chosenKey);
  const fragment=document.createDocumentFragment();
  for(const {record,index,key,url} of visible){
    const thumb=element('button','shot');
    thumb.dataset.key=key;
    thumb.title=(record.prompt||record.modelName)+' · '+statusLabel(record);
    thumb.setAttribute('aria-label',thumb.title);
    thumb.setAttribute('aria-pressed',String(key===chosenKey));
    if(url&&record.type==='image'){
      const img=mediaElement(record,index);
      img.loading='lazy';
      thumb.append(img);
    }else if(record.status==='queued'){
      thumb.append(element('span','','排队中'));
    }else if(isWorking(record)){
      thumb.append(element('span','',record.progress?Math.min(99,Math.round(record.progress))+'%':'处理中'));
      thumb.append(progressElement(record));
    }else if(record.type==='video'&&url)thumb.append(studioIcon('video'));
    else thumb.append(element('span','',statusLabel(record)));
    thumb.addEventListener('click',()=>chooseArt(key));
    fragment.append(thumb);
  }
  if(!visible.length)fragment.append(element('span','hint','最近生成的图片和视频会显示在这里'));
  list.replaceChildren(fragment);
  list.scrollLeft=oldPosition;
}
function renderHistory(){
  const oldEntry=currentEntry();
  galleryEntries=state.history.flatMap(record=>{
    const results=record.status==='complete'&&record.media?.length?record.media:[null];
    return results.map((url,index)=>({record,index,url,key:record.id+':'+index}));
  });
  const first=galleryEntries[0];
  const fresh=first?.record.id!==newestId;
  if(!currentEntry()||fresh&&first&&isWorking(first.record)&&(!oldEntry||oldEntry.record.id===newestId)){
    chosenKey=first?.key||null;
    closeCopy();
  }
  newestId=first?.record.id;
  productionUI.queueStats();
  const pending=state.history.filter(isWorking).length;
  $('taskSummary').textContent=pending?pending+' 个任务进行中':'';
  if($('imagePreviewDialog').open&&$('imagePreview').src.startsWith('workbench-media:')&&
     !galleryEntries.some(item=>item.url===$('imagePreview').src))$('imagePreviewDialog').close();
  if($('compareDialog').open)refreshCompare();
  renderStage();
  renderStrip();
  if(fresh&&chosenKey===first?.key)$('recentList').scrollLeft=0;
  if(oldEntry&&isWorking(oldEntry.record)&&currentEntry()?.record.status==='complete'){
    const completion=progressElement(currentEntry().record);
    completion.classList.add('finish-progress');
    $('artStage').append(completion);
    setTimeout(()=>completion.remove(),850);
  }
  if(!$('historyView').hidden)renderLibrary();
}

function matchesFilters(record){
  const query=$('searchHistory').value.toLowerCase().trim();
  if(query&&![record.prompt,record.modelId,record.modelName,formatDate(record.createdAt),new Date(record.createdAt).toLocaleDateString('sv-SE')].join(' ').toLowerCase().includes(query))return false;
  if($('unsavedOnly').checked&&!(record.status==='complete'&&record.media.some((_,i)=>!record.savedIndices?.includes(i))))return false;
  const model=$('historyModel').value;
  const period=$('historyDate').value;
  const status=$('historyStatus').value;
  if(model&&model!==record.modelId)return false;
  if(status&&(status==='working'?!isWorking(record):record.status!==status))return false;
  if(period){
    const start=new Date();
    start.setHours(0,0,0,0);
    if(period!=='today')start.setDate(start.getDate()-Number(period)+1);
    if(record.createdAt<start.getTime())return false;
  }
  return true;
}
function selectedImages(){
  return galleryEntries.filter(item=>markedRecords.has(item.record.id)&&availableImage(item));
}
function updateSelection(){
  const count=markedRecords.size;
  $('saveSelected').lastChild.textContent=$('unsavedOnly').checked?'只存未保存':'批量保存';
  $('selectAll').disabled=!filteredRecords.length;
  $('selectAll').checked=!!count&&count===filteredRecords.length;
  $('selectAll').indeterminate=count>0&&count<filteredRecords.length;
  $('selectedCount').textContent=count?'已选 '+count+' 条':filteredRecords.length+' 条任务';
  $('saveSelected').disabled=!filteredRecords.some(r=>markedRecords.has(r.id)&&r.status==='complete'&&r.media.length);
  $('deleteSelected').disabled=!count;
  $('compareSelected').disabled=selectedImages().length<2;
  for(const input of $('historyFullList').querySelectorAll('input[type=checkbox]')){
    input.checked=markedRecords.has(input.value);
  }
}
function renderLibrary(){
  const saved=$('historyModel').value;
  const names=new Map(state.history.map(record=>[record.modelId,record.modelName||record.modelId]));
  $('historyModel').replaceChildren(new Option('全部模型',''));
  for(const [id,name] of names)$('historyModel').add(new Option(name,id));
  if(names.has(saved))$('historyModel').value=saved;
  filteredRecords=state.history.filter(matchesFilters);
  const allowed=new Set(filteredRecords.map(r=>r.id));
  for(const id of markedRecords)if(!allowed.has(id))markedRecords.delete(id);
  $('clearHistoryButton').disabled=!state.history.length;
  const fragment=document.createDocumentFragment();
  for(const record of filteredRecords){
    const card=element('article','history-card');
    const check=element('input');
    check.type='checkbox';
    check.value=record.id;
    check.setAttribute('aria-label','选择 '+(record.prompt||record.modelName));
    check.addEventListener('change',()=>{
      if(check.checked)markedRecords.add(record.id);
      else markedRecords.delete(record.id);
      updateSelection();
    });
    const preview=element('div','history-preview');
    if(!appendRecordMedia(preview,record))preview.append(element('span','hint',statusLabel(record)));
    for(const img of preview.querySelectorAll('img')){
      img.loading='lazy';
      img.title='双击放大 · 拖到上方作为参考图';
    }
    const body=element('div','history-copy');
    const summary=element('div','line');
    const time=element('small','');
    setTime(time,record);
    summary.append(check,element('strong','',record.modelName),time);
    const caption=element('p','',record.prompt);
    caption.title=record.prompt;
    body.append(summary,caption,element('small','hint',[formatDate(record.createdAt),record.actualSize,qualityLabel(record.quality)&&qualityLabel(record.quality)+'画质'].filter(Boolean).join(' · ')));
    if(isWorking(record)&&record.status!=='queued')body.append(progressElement(record));
    if(record.error||record.lastPollError&&isWorking(record))body.append(element('div','failure',record.error||record.lastPollError));
    if(record.prompt||record.status==='complete'){
      const actions=recordActions(record,'保存');
      if(record.status==='complete'){
        const open=element('button','','画布');
        open.title='在画布上查看';
        open.onclick=()=>{
          chooseArt(record.id+':0');
          setView(record.type==='video'?'video':'image');
        };
        actions.prepend(open);
      }
      body.append(actions);
    }
    card.append(preview,body);
    fragment.append(card);
  }
  if(!filteredRecords.length)fragment.append(element('div','empty','没有符合条件的历史任务'));
  $('historyFullList').replaceChildren(fragment);
  updateSelection();
  updateTime();
}
function compareOptions(){
  return galleryEntries.filter(availableImage);
}
function refreshCompare(left=$('compareA').value,right=$('compareB').value){
  const items=compareOptions();
  if(items.length<2){
    $('compareDialog').close();
    toast('请选择两张未过期的图片');
    return false;
  }
  for(const id of ['compareA','compareB']){
    const options=items.map(({record,index,key},i)=>{
      const name=[i+1,formatDate(record.createdAt),record.modelName,record.prompt?.slice(0,30)].join(' · ');
      return new Option(name+(record.media.length>1?' · 第 '+(index+1)+' 张':''),key);
    });
    $(id).replaceChildren(...options);
  }
  const a=items.find(item=>item.key===left)||items[0];
  const b=items.find(item=>item.key===right&&item!==a)||items.find(item=>item!==a);
  $('compareA').value=a.key;
  $('compareB').value=b.key;
  $('leftImage').src=a.url;
  $('rightImage').src=b.url;
  productionUI.diff(a.record,b.record);
  return true;
}
function openCompare(entries){
  if(!refreshCompare(entries[0]?.key,entries[1]?.key))return;
  productionUI.resetCompare();
  $('compareSlider').value=50;
  $('compareStage').style.setProperty('--split','50%');
  $('compareDialog').showModal();
  $('compareSlider').focus();
}
function closeCopy(){
  $('copyMenu').hidden=true;
  $('copyOptions').setAttribute('aria-expanded','false');
  $('quoteMenu').hidden=true;$('quoteOptions').setAttribute('aria-expanded','false');
}
function bindStudio(){
  canvasZoom=zoomControl($('artStage'),$('resetZoom'));
  previewZoom=zoomControl($('previewStage'),$('previewScale'));
  $('previewZoomIn').onclick=()=>previewZoom.adjust(1.25);
  $('previewZoomOut').onclick=()=>previewZoom.adjust(.8);
  $('prevArt').onclick=()=>stepArt(-1);
  $('nextArt').onclick=()=>stepArt(1);
  $('recentList').addEventListener('wheel',event=>{
    if(!event.deltaY||event.shiftKey)return;
    event.preventDefault();
    $('recentList').scrollLeft+=event.deltaY;
  },{passive:false});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape')closeCopy();
    if($('creationView').hidden||!$('activationScreen').hidden||document.querySelector('dialog[open]')||
      event.target.closest('input,select,textarea,video,[role=combobox],[role=listbox]'))return;
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
      event.preventDefault();
      stepArt(event.key==='ArrowLeft'?-1:1);
    }
  });
  $('enlargeArt').onclick=()=>{
    const item=currentEntry();
    if(availableImage(item))showImagePreview(item.url,item.record.prompt);
  };
  $('compareArt').onclick=()=>openCompare([currentEntry()]);
  $('compareSelected').onclick=()=>openCompare(selectedImages());
  $('swapCompare').onclick=()=>refreshCompare($('compareB').value,$('compareA').value);
  $('compareA').onchange=()=>refreshCompare();
  $('compareB').onchange=()=>{
    const b=$('compareB').value;
    const a=$('compareA').value===b?compareOptions().find(item=>item.key!==b)?.key:$('compareA').value;
    refreshCompare(a,b);
  };
  $('compareSlider').oninput=event=>$('compareStage').style.setProperty('--split',event.target.value+'%');
  $('closeCompare').onclick=()=>$('compareDialog').close();
  $('compareDialog').onclose=()=>{
    $('leftImage').removeAttribute('src');
    $('rightImage').removeAttribute('src');
  };
  $('copyArt').onclick=()=>{(availableImage(currentEntry())?$('copyPixels'):$('copyWords')).click();};
  $('copyOptions').onclick=()=>{
    $('quoteMenu').hidden=true;
    $('copyMenu').hidden=!$('copyMenu').hidden;
    $('copyOptions').setAttribute('aria-expanded',String(!$('copyMenu').hidden));
  };
  document.addEventListener('click',event=>{if(!event.target.closest('.copy-control,.quote-control'))closeCopy();});
  onAction('copyWords',async()=>{
    closeCopy();
    await window.workbench.copyPrompt(currentEntry().record.id);
    toast('提示词已复制');
  });
  onAction('copyPixels',async()=>{
    closeCopy();
    const {record,index}=currentEntry();
    await window.workbench.copyImage(record.id,index);
  });
  onAction('quoteArt',()=>quoteRecord(currentEntry().record));
  onAction('saveArt',()=>{
    const {record,index}=currentEntry();
    return saveMedia(record,index);
  });
  onAction('referenceArt',async()=>{
    const {record,index}=currentEntry();
    if(!currentModel()?.refs)throw new Error('请先选择支持参考图的模型');
    if(state.references.length>=(currentModel().maxRefs||10))throw new Error('已达到当前模型的参考图上限');
    await appendReferences(await window.workbench.addGeneratedReference(record.id,index));
    toast('已添加为参考图');
  });
  onAction('resetForm',async()=>{
    if((state.references.length||$('promptInput').value)&&!window.confirm('重置当前提示词、参考图和创作参数？'))return;
    productionUI.captureUndo();
    state.references=[];
    $('promptInput').value='';
    $('promptCount').textContent='0 / 8000';
    state.presetId='auto';
    if(currentModel()){
      delete state.resolutionsByModel[currentModel().id];
      delete state.qualitiesByModel[currentModel().id];
    }
    renderModels();
    formUI.refresh();
    $('promptInput').focus();
  });
  onAction('checkVersion',async()=>{
    if(['downloading','ready','available'].includes(state.update.state))return $('updateDialog').showModal();
    manualCheck=true;
    try{
      toast('正在检查更新…');
      const result=await window.workbench.checkUpdates();
      if(state.update.state==='idle')toast(result.message);
      if(state.update.state==='error')toast(state.update.message||'检查更新失败');
    }finally{manualCheck=false;}
  });
  for(const id of ['historyDate','historyModel','historyStatus','unsavedOnly']){
    $(id).onchange=()=>{
      markedRecords.clear();
      $('historyFullList').scrollTop=0;
      renderLibrary();
    };
  }
  $('searchHistory').oninput=$('historyDate').onchange;
  $('selectAll').onchange=()=>{
    markedRecords.clear();
    if($('selectAll').checked)for(const record of filteredRecords)markedRecords.add(record.id);
    updateSelection();
  };
  onAction('saveSelected',async()=>{
    const eligible=filteredRecords.filter(r=>markedRecords.has(r.id)&&r.status==='complete'&&r.media.length);
    const skipped=markedRecords.size-eligible.length;
    const result=await window.workbench.saveMany(eligible.map(record=>record.id),$('unsavedOnly').checked);
    if(result)toast('已保存 '+result.saved+' 个文件'+(result.failed?'，'+result.failed+' 个文件保存失败':'')+(skipped?'，跳过 '+skipped+' 条无成品任务':''));
  });
  onAction('deleteSelected',async()=>{
    const result=await window.workbench.removeHistory([...markedRecords]);
    if(result.cleared)toast('已删除 '+result.count+' 条历史任务');
  });
  setInterval(updateTime,15000);
}
