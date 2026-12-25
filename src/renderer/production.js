'use strict';
window.productionUI=(()=>{
  let undo=null,rows=[],queue={limit:2,paused:false,waiting:0},busy=false,base='',lastBatch='',quantity=1;
  const api=window.workbench;
  const money=n=>'¥'+Number(n.toFixed(6)).toLocaleString('zh-CN',{maximumFractionDigits:6,minimumFractionDigits:2});
  const count=()=>state.view==='image'?quantity:1;
  const protect=id=>!!undo?.refs.some(r=>r.id===id)||rows.some(row=>row.refs.some(r=>r.id===id));
  function release(refs){
    const ids=refs.map(r=>r.id).filter(id=>!state.references.some(r=>r.id===id)&&!protect(id));
    if(ids.length)api.clearReferences(formUI.unusedReferences(ids)).catch(()=>{});
  }
  function captureUndo(baseUrl=state.settings.baseUrl,oldView=state.view){
    const old=undo;
    undo={baseUrl,oldView,view:state.view,refs:state.references.slice(),input:formUI.snapshot(),text:$('promptInput').value};
    $('undoForm').hidden=false;
    if(old)release(old.refs);
  }
  async function hydrate(ids){
    const refs=await api.lookupReferences(ids,true);
    await formUI.decodeReferences(refs);
    return refs;
  }
  async function undoAction(){
    const prior=undo;
    if(!prior)return;
    const input=prior.input;
    if(prior.baseUrl!==state.settings.baseUrl){
      if(!confirm('撤销会切回之前的渠道，是否继续？'))return;
      applyModelSnapshot(await api.saveSettings({baseUrl:prior.baseUrl}));
    }
    setView(prior.view);
    const replaced=state.references;
    state.references=prior.refs;
    $('promptInput').value=prior.text;
    state.modelId=input.modelId;
    state.presetId=input.presetId;
    if(input.resolutionId)state.resolutionsByModel[input.modelId]=input.resolutionId;
    if(input.quality)state.qualitiesByModel[input.modelId]=input.quality;
    renderModels();
    if(input.seconds&&state.view==='video'){
      $('secondsSelect').value=String(input.seconds);syncSmoothSelect('secondsSelect');
    }
    undo=null;formUI.refresh();release(replaced);
    $('undoForm').hidden=true;
    if(prior.oldView!==prior.view)setView(prior.oldView);
    toast('已恢复编辑内容');
  }
  function estimate(inputs){
    let sum=0;
    for(const item of inputs){
      const unit=prices.unit(item.modelId,item.resolutionId,item.quality);
      if(unit==null)return null;
      sum+=unit;
    }
    return sum;
  }
  function updateEstimate(){
    if(!state.settings)return;
    $('orderOptions').hidden=state.view!=='image';
    if(state.view==='image'&&base&&base!==state.settings.baseUrl&&!rows.length)base='';
    const unit=prices.unit(state.modelId,state.resolutionId,state.quality);
    $('estimateCost').textContent=unit==null?'费用未知 · 设置单价':'预计 '+money(unit*count())+' ›';
    $('estimateCost').title='按本机配置的每次请求单价估算，实际费用以渠道账单为准。点击管理价格表';
    updateGenerateLabel();
    if($('batchDialog')?.open)summary();
  }
  function recoverable(record){
    return !!record&&['failed','pending'].includes(record.status)&&!!(record.taskId&&record.taskAdapter||record.retryUntil>Date.now());
  }
  const rechecking=new Set();
  async function recover(record){
    if(rechecking.has(record.id))return;
    rechecking.add(record.id);
    try{
      toast('正在查询原任务，不会重新生成');
      const status=await api.retry(record.id);
      toast(status==='complete'?'已取回原作品':status==='pending'?'原任务仍在进行中':'原任务未完成，请查看历史记录');
    }catch(error){toast(errorMessage(error));}
    finally{rechecking.delete(record.id);}
  }
  async function submit(input,repeat=false){
    const n=repeat?1:count();
    if(!Number.isInteger(n)||n<1||n>20)throw new Error('数量为 1 到 20 的整数');
    if(!repeat&&Date.now()-state.lastSubmitAt<600){toast('已接收上次请求，请稍候再点');return;}
    if(n>1){
      const cost=estimate(Array(n).fill(input));
      if(!confirm('向当前渠道提交 '+n+' 次请求，'+(cost===null?'单价未知，将按渠道计费':'预估 '+money(cost))+'。是否继续？'))return;
    }
    state.lastSubmitAt=Date.now();
    state.activeSubmissions++;updateGenerateLabel();
    try{
      if(n>1){
        const batch=await api.batch(Array(n).fill(input),queue.limit);
        lastBatch=batch.id;
        toast('已加入 '+n+' 个请求，可在批量创作中管理队列');
      }else{
        const result=await api.generate(input);
        toast(result.status==='cleared'?'任务已清除':result.status==='complete'?'生成完成':'任务已提交，可继续创作');
      }
      if(!repeat)formUI.remember(input);
    }finally{
      state.activeSubmissions--;updateGenerateLabel();
    }
  }
  async function again(){
    const record=currentEntry()?.record;
    if(!record)return;
    if(record.baseUrl!==state.settings.baseUrl)throw new Error('请先切换到该作品原渠道，再重新生成');
    if(!record.referenceIds&& !confirm('旧版记录没有保存参考图信息，将无参考图重新生成并计费，是否继续？'))return;
    if(record.referenceIds&&record.status==='failed'&&!confirm('这将新建付费请求，请先核对原任务账单。确认重新生成？'))return;
    const input={type:record.type,modelId:record.modelId,baseUrl:record.baseUrl,presetId:record.actualRatio||record.presetId||'auto',
      resolutionId:record.type==='image'?record.resolution:undefined,seconds:record.seconds,prompt:record.prompt,
      quality:record.quality??qualityForModel(state.imageModels.find(m=>record.type==='image'&&m.id===record.modelId)),
      referenceIds:record.referenceIds||[],promptTemplate:record.promptTemplate,referenceDimensions:record.referenceDimensions,ruleRevision:state.settings.ruleRevision};
    formUI.validate(input);
    if(input.referenceIds.length)await api.lookupReferences(input.referenceIds);
    const now=await api.resolveSize(input);
    if(record.actualSize&&now?.size!==record.actualSize)throw new Error('原尺寸已不受支持，请引用后手动确认新尺寸');
    await submit(input,true);
  }

  let zoom=1,dx=0,dy=0,origin=null;
  function drawCompare(){
    const stage=$('compareStage');
    const x=(zoom-1)*stage.clientWidth/2,y=(zoom-1)*stage.clientHeight/2;
    dx=Math.max(-x,Math.min(x,dx));dy=Math.max(-y,Math.min(y,dy));
    for(const img of [$('leftImage'),$('rightImage')])img.style.transform='translate('+dx+'px,'+dy+'px) scale('+zoom+')';
    stage.classList.toggle('pan-enabled',zoom>1);
    $('compareZoom').textContent=Math.round(zoom*100)+'%';
  }
  function resetCompare(){zoom=1;dx=dy=0;origin=null;drawCompare();}
  function diff(a,b){
    const left=describe(a),right=describe(b);
    const items=[['模型','modelId'],['比例','actualRatio'],['分辨率','resolution'],['画质','quality'],['尺寸','actualSize'],['提示词','prompt']];
    const fields=items.filter(([,key])=>a[key]!==b[key]).map(([label])=>label);
    const host=$('diffInfo');
    host.replaceChildren(element('span','',left),element('b','',fields.length?'差异 · '+fields.join(' / '):'参数与提示词一致'),element('span','',right));
    host.title=[a.actualSize,a.prompt,'↔',b.actualSize,b.prompt].filter(Boolean).join('\n');
  }
  function bindCompare(){
    const stage=$('compareStage');
    $('compareZoom').onclick=resetCompare;
    stage.addEventListener('wheel',e=>{
      e.preventDefault();
      const bounds=stage.getBoundingClientRect();
      const x=e.clientX-bounds.left-bounds.width/2,y=e.clientY-bounds.top-bounds.height/2;
      const next=Math.max(1,Math.min(8,zoom*Math.exp(-Math.sign(e.deltaY)*.22)));
      dx=x+(dx-x)*next/zoom;dy=y+(dy-y)*next/zoom;zoom=next;drawCompare();
    },{passive:false});
    stage.addEventListener('pointerdown',e=>{
      if(zoom===1||e.button!==0)return;
      const rect=stage.getBoundingClientRect();
      const split=rect.left+rect.width*Number($('compareSlider').value)/100;
      if(Math.abs(e.clientX-split)<=21)return;
      e.preventDefault();stage.setPointerCapture(e.pointerId);
      origin={x:e.clientX-dx,y:e.clientY-dy};
    },true);
    stage.onpointermove=e=>{if(origin){dx=e.clientX-origin.x;dy=e.clientY-origin.y;drawCompare();}};
    stage.onlostpointercapture=()=>{origin=null;};
  }
  const template=`
    <div class="batch-head"><div><h2>批量创作</h2><p id="batchChannel"></p></div>
      <button id="batchPrice">管理单价</button><button id="batchFolder">保存设置</button>
      <button id="closeBatch" aria-label="关闭">×</button></div>
    <div id="batchQueue" class="queue-panel">
      <div><strong id="queueStats"></strong><p id="lastStats"></p></div>
      <button id="pauseQueue">暂停排队</button><button id="stopQueue">取消排队</button>
    </div>
    <div class="batch-tools"><button id="newRow">＋ 添加一行</button><button id="importData">导入表格 / 粘贴</button>
      <button id="useCurrent">从图像表单添加</button><button id="resetRows">清空</button></div>
    <div id="batchInput" hidden>
      <p>TXT 每行一条，或粘贴 Excel 表格。列顺序为提示词、模型、比例、分辨率、数量、画质，除提示词外均可留空。画幅列请设为文本。</p>
      <textarea id="pasteRows" placeholder="例如，一只白鹭掠过山间湖面"></textarea>
      <div class="batch-tools"><button id="chooseRows">选择 XLSX / CSV / TXT</button>
      <input id="sheetFile" type="file" accept=".txt,.csv,.xlsx" hidden><button id="readRows">添加粘贴内容</button></div>
    </div>
    <div class="batch-scroll"><div class="order-head"><span>序号</span><span>提示词</span><span>图像模型</span><span>画幅</span><span>分辨率</span><span class="quality-title">画质</span><span class="count-title">次数</span><span class="ref-title">参考图</span><span></span></div>
      <div id="orderRows"></div></div>
    <div id="batchMessage" role="status"></div>
    <div class="batch-bottom"><label>队列并发 <select id="parallelism"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
      <span id="batchSummary"></span><button class="emphasis" id="beginBatch">加入队列</button></div>`;
  function choices(){return state.imageModels.filter(m=>m.adapter!=='unsupported');}
  function modelFor(id){return choices().find(m=>m.id===id);}
  function blank(item={}){
    const models=choices();
    const model=item.modelId?models.find(m=>m.id===item.modelId||m.label===item.modelId):
      models.find(m=>m.id===(state.view==='image'?state.modelId:state.settings.selectedModels?.image))||models[0];
    if(!model)throw new Error(item.modelId?'未找到模型 '+item.modelId:'当前渠道没有可用的图像模型');
    const presetId=item.presetId||'auto';
    const resolutionId=item.resolutionId||model.defaultResolution||model.resolutions?.[0]||'default';
    if(presetId!=='auto'&&(model.defaultSizing||!model.ratios.includes(presetId)))throw new Error(model.label+' 不支持画幅 '+presetId);
    if(!(model.resolutions||['default']).includes(resolutionId))throw new Error(model.label+' 不支持 '+resolutionId);
    const quality=qualityForModel(model,item.quality);
    if(item.quality&&item.quality!==quality)throw new Error(model.label+' 不支持画质 '+item.quality);
    return {modelId:model.id,presetId,resolutionId,quality,prompt:item.prompt||'',count:item.count||1,refs:item.refs||[]};
  }
  function summary(){
    if(!$('batchSummary'))return;
    const n=rows.reduce((total,row)=>total+(row.count||0),0);
    const known=rows.every(row=>prices.unit(row.modelId,row.resolutionId,row.quality)!=null);
    const cost=known?money(rows.reduce((v,r)=>v+prices.unit(r.modelId,r.resolutionId,r.quality)*r.count,0)):'单价未设置';
    $('batchSummary').textContent=!rows.length?'添加新行可继续创作':rows.length+' 行 · '+n+' 次请求 · '+(known?'预估 ':'')+cost;
    $('beginBatch').disabled=busy||n===0||n>100;
    $('beginBatch').textContent=n>100?'每批最多 100 次':busy?'正在加入…':'加入队列';
  }
  function warning(text=''){$('batchMessage').textContent=text;}
  function safe(action){
    return async(...args)=>{if(busy)return;warning();try{await action(...args);}catch(error){warning(errorMessage(error));}};
  }
  function makeSelect(name,opts,value,change){
    const select=element('select');
    select.setAttribute('aria-label',name);
    for(const item of opts)select.add(new Option(item.label||item.id,item.id));
    select.value=value;
    select.onchange=()=>{change(select.value);summary();};
    return select;
  }
  function paintRows(){
    $('batchDialog').classList.remove('results-mode');
    const showQuality=choices().some(model=>model.qualities?.length);
    $('batchDialog').classList.toggle('has-quality',showQuality);
    const host=$('orderRows');host.replaceChildren();
    rows.forEach((row,i)=>{
      const model=modelFor(row.modelId);
      const box=element('div','order-row');
      const prompt=element('textarea');
      prompt.placeholder='输入第 '+(i+1)+' 条提示词';
      prompt.value=row.prompt;prompt.maxLength=8000;
      prompt.oninput=()=>{row.prompt=prompt.value;};
      const modelInput=makeSelect('模型',choices(),row.modelId,id=>{
        const next=modelFor(id);
        row.modelId=id;
        row.quality=qualityForModel(next,row.quality);
        if(next.defaultSizing||!next.ratios.includes(row.presetId))row.presetId='auto';
        if(!next.resolutions?.includes(row.resolutionId))row.resolutionId=next.defaultResolution||next.resolutions?.[0]||'default';
        paintRows();
      });
      const ratios=['auto',...(model?.defaultSizing?[]:model?.ratios||[])].map(id=>({id,label:id==='auto'?'自动':id}));
      const ratio=makeSelect('比例',ratios,row.presetId,v=>row.presetId=v);
      const size=makeSelect('分辨率',(model?.resolutions||['default']).map(id=>({id,label:id==='default'?'默认':id})),row.resolutionId,v=>row.resolutionId=v);
      const quality=model?.qualities?.length?
        makeSelect('画质',model.qualities.map(id=>({id,label:qualityLabel(id)})),row.quality,v=>row.quality=v):element('span','','—');
      const n=element('input');n.type='number';n.min=1;n.max=100;n.value=row.count;
      n.oninput=()=>{row.count=Number(n.value);summary();};
      const images=element('div','row-refs');
      for(const ref of row.refs){
        const thumb=element('button');thumb.title='点击移除 '+ref.name;
        const pic=element('img');pic.src=ref.preview;pic.alt=ref.name;thumb.append(pic);
        thumb.onclick=()=>{row.refs=row.refs.filter(r=>r!==ref);release([ref]);paintRows();};
        images.append(thumb);
      }
      const add=element('button','add-row-ref','＋');
      add.disabled=!model?.refs||row.refs.length>=(model.maxRefs||10);
      add.title=model?.refs?'为本行添加参考图':'此模型不支持参考图';
      add.onclick=safe(async()=>{
        const refs=await api.chooseReferences();
        if(!refs.length)return;
        try{
          const issue=formUI.referenceIssue(model,row.refs.length+refs.length);
          if(issue)throw new Error(issue);
          await formUI.decodeReferences(refs);
        }catch(error){release(refs);throw error;}
        row.refs.push(...refs);paintRows();
      });
      images.append(add);
      const remove=element('button','delete-row','×');remove.title='移除这行';
      remove.onclick=()=>{rows.splice(i,1);release(row.refs);paintRows();};
      box.append(element('span','',String(i+1).padStart(2,'0')),prompt,modelInput,ratio,size);
      if(showQuality)box.append(quality);
      box.append(n,images,remove);
      host.append(box);
    });
    if(!rows.length)host.append(element('p','no-rows','点击「添加一行」或导入提示词，开始新的一批创作'));
    summary();
  }
  function addRows(items){
    if(!items.length)throw new Error('没有可导入的提示词');
    const converted=items.map((item,i)=>{
      try{return blank(item);}catch(error){throw new Error('第 '+(i+1)+' 行：'+error.message);}
    });
    const keep=rows.length===1&&!rows[0].prompt.trim()&&!rows[0].refs.length&&items[0].prompt?[]:rows;
    if(converted.length+keep.length>100)throw new Error('最多添加 100 行，请分批导入');
    rows=keep.concat(converted);
    $('batchInput').hidden=true;$('pasteRows').value='';
    paintRows();$('orderRows').lastElementChild?.scrollIntoView({block:'nearest'});
  }
  function resetRows(){
    const old=rows;rows=[];release(old.flatMap(r=>r.refs));paintRows();
  }
  function progressRows(selected){
    const host=$('orderRows');
    if(rows.length||!selected.length||!$('batchDialog').open)return;
    const showQuality=selected.some(record=>record.quality);
    $('batchDialog').classList.toggle('has-quality',showQuality);
    const fragment=document.createDocumentFragment();
    for(const r of selected){
      const item=element('div','order-row run-row');
      const name=element('span','row-prompt',r.prompt);
      name.title=r.error||r.prompt;
      const status=element('span','run-status',statusLabel(r));
      status.dataset.status=r.status;
      const locate=element('button','','查看');
      locate.onclick=()=>{
        $('batchDialog').close();
        chooseArt(r.id+':0');
        setView('image');
      };
      item.append(element('span','',String(r.batchNumber).padStart(2,'0')),name,element('span','',r.modelName),
        element('span','',r.actualRatio||'默认'),element('span','',r.resolution==='default'?'默认':r.resolution));
      if(showQuality)item.append(element('span','',qualityLabel(r.quality)||'—'));
      item.append(status,locate);
      fragment.append(item);
    }
    host.replaceChildren(fragment);
    $('batchDialog').classList.add('results-mode');
  }
  function queueStats(){
    if(!$('batchDialog'))return;
    const group=state.history.filter(r=>r.batchId);
    const active=group.filter(r=>['submitting','pending'].includes(r.status)).length;
    const last=lastBatch||group[0]?.batchId;
    const selected=group.filter(r=>r.batchId===last);
    const waiting=group.filter(r=>r.status==='queued').length;
    $('queueChip').hidden=!(active+waiting);
    $('queueChip').textContent=queue.paused?'暂停':String(active+waiting);
    $('batchQueue').hidden=!selected.length&&!queue.paused;
    progressRows(selected);
    $('queueStats').textContent=(queue.paused?'已暂停排队':'生成队列')+' · '+active+' 进行中 · '+waiting+' 等待';
    const total=status=>selected.filter(r=>r.status===status).length;
    $('lastStats').textContent='最近一批 '+selected.length+' 次 · 完成 '+total('complete')+' · 失败 '+total('failed')+' · 取消 '+total('cancelled');
    $('pauseQueue').disabled=!waiting&&!queue.paused;$('stopQueue').disabled=!waiting;
    $('pauseQueue').textContent=queue.paused?'继续提交':'暂停排队';
  }
  function receive(info){
    queue=info;
    $('parallelism').value=String(info.limit);
    if(info.message){toast(info.message);warning(info.message);}
    queueStats();
  }
  async function openBatch(){
    if(base&&base!==state.settings.baseUrl&&rows.length){
      if(!confirm('当前渠道已变化，是否清空旧渠道未提交的表单？已提交的任务不受影响。'))return;
      resetRows();
    }
    base=state.settings.baseUrl;
    $('batchChannel').textContent=state.settings.channelLabel+' · 图像创作 · 离开本页后队列继续运行';
    warning();receive(await api.queue('status'));
    if(!rows.length&&choices().length&&!state.history.some(r=>r.batchId&&isWorking(r)))rows.push(blank());
    if(!choices().length)warning('请先在接口渠道中保存 API Key 并同步图像模型');
    paintRows();$('batchDialog').showModal();queueStats();
  }
  async function startBatch(){
    if(base!==state.settings.baseUrl)throw new Error('渠道已改变，请重新打开批量创作');
    const requests=[];
    rows.forEach((row,i)=>{
      const first=row.refs[0];
      const input={baseUrl:base,modelId:row.modelId,presetId:row.presetId,resolutionId:row.resolutionId,quality:row.quality,
        type:'image',ruleRevision:state.settings.ruleRevision,referenceIds:row.refs.map(r=>r.id),
        referenceDimensions:first?{width:first.width,height:first.height}:null,
        prompt:formUI.mentionsToPrompt(row.prompt.trim(),row.refs.length),promptTemplate:row.prompt.trim()};
      try{
        if(!Number.isInteger(row.count)||row.count<1||row.count>100)throw new Error('生成次数应为 1 至 100 的整数');
        formUI.validate(input);
      }catch(error){throw new Error('第 '+(i+1)+' 行：'+error.message);}
      for(let j=0;j<row.count;j++)requests.push(input);
    });
    if(requests.length>100)throw new Error('每批不超过 100 次生成请求');
    if(!confirm($('batchSummary').textContent+'。提交后按渠道规则计费。暂停或取消只影响尚未提交的请求。确认加入队列？'))return;
    busy=true;summary();
    try{
      const result=await api.batch(requests,queue.limit);
      lastBatch=result.id;receive(result);
      resetRows();queueStats();
      warning('已加入 '+requests.length+' 个请求。可关闭窗口，在历史中查看作品。');
    }finally{busy=false;summary();}
  }
  function bind(){
    libraryUI.bind();promptUI.bind();bindCompare();
    const dialog=element('dialog','batch-dialog');
    dialog.id='batchDialog';dialog.setAttribute('aria-label','批量创作');
    dialog.innerHTML=template;document.body.append(dialog);
    dialog.onclose=()=>{if(rows.length===1&&!rows[0].prompt&&!rows[0].refs.length)rows=[];};
    api.onQueue(receive);
    api.onReferencesExpired(ids=>{
      if(undo?.refs.some(r=>ids.includes(r.id))){undo=null;$('undoForm').hidden=true;}
      if(rows.some(row=>row.refs.some(r=>ids.includes(r.id))))warning('有参考图已过期，请移除或更换');
    });
    onAction('batchButton',openBatch);
    onAction('libraryButton',()=>libraryUI.open());
    onAction('saveOptions',()=>libraryUI.settings());
    onAction('favoriteArt',()=>{const {record,index}=currentEntry();return libraryUI.favorite(record,index);});
    onAction('starPrompt',()=>promptUI.collect());
    onAction('browsePrompts',()=>promptUI.open());
    onAction('improvePrompt',()=>promptUI.optimize());
    onAction('estimateCost',()=>prices.open());
    onAction('undoForm',undoAction);
    onAction('againArt',again);
    onAction('retryTask',()=>recover(currentEntry().record));
    $('quoteOptions').onclick=()=>{
      const open=$('quoteMenu').hidden;
      closeCopy();$('quoteMenu').hidden=!open;$('quoteOptions').setAttribute('aria-expanded',String(open));
    };
    for(const [id,mode] of [['onlyPrompt','prompt'],['onlyParams','params'],['wholeQuote','all']]){
      onAction(id,()=>{closeCopy();return quoteRecord(currentEntry().record,mode);});
    }
    const buttons=$('batchCount').querySelectorAll('button');
    function setQuantity(n){
      quantity=n;
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.n===n)));
      updateEstimate();
    }
    for(const b of buttons)b.onclick=()=>{$('customCount').value='';setQuantity(+b.dataset.n);};
    $('customCount').oninput=e=>{if(e.target.validity.valid)setQuantity(Number(e.target.value||1));};
    $('customCount').onchange=e=>{
      if(!e.target.validity.valid){e.target.value='';setQuantity(1);toast('请填写 1 至 20 的整数');}
    };
    $('closeBatch').onclick=()=>dialog.close();
    $('newRow').onclick=safe(()=>addRows([{}]));
    $('batchPrice').onclick=safe(()=>prices.open());
    $('batchFolder').onclick=safe(()=>libraryUI.settings());
    $('useCurrent').onclick=safe(()=>{
      if(state.view!=='image')throw new Error('请先切换到图像创作再添加');
      addRows([{...formUI.snapshot(),prompt:$('promptInput').value,refs:state.references.slice()}]);
    });
    $('resetRows').onclick=safe(()=>{if(!rows.some(row=>row.prompt||row.refs.length)||confirm('清空尚未提交的表单？'))resetRows();});
    $('importData').onclick=()=>{$('batchInput').hidden=!$('batchInput').hidden;};
    $('readRows').onclick=safe(()=>addRows(sheetImport.parse($('pasteRows').value)));
    $('chooseRows').onclick=()=>$('sheetFile').click();
    $('sheetFile').onchange=safe(async e=>{
      const file=e.target.files[0];e.target.value='';
      if(file)addRows(await sheetImport.read(file));
    });
    $('beginBatch').onclick=safe(startBatch);
    $('parallelism').onchange=safe(async e=>receive(await api.queue('limit',Number(e.target.value))));
    $('pauseQueue').onclick=safe(async()=>receive(await api.queue(queue.paused?'resume':'pause')));
    $('stopQueue').onclick=safe(async()=>{
      if(confirm('取消所有尚未提交的排队请求？已提交的任务会继续。'))receive(await api.queue('cancel'));
    });
    updateEstimate();
  }
  window.updateEstimate=updateEstimate;
  return {bind,submit,captureUndo,protect,hydrate,count,diff,queueStats,resetCompare,recover,recoverable};
})();
