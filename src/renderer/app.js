const $ = id => document.getElementById(id);
const state = {view:'image',presetId:'auto',modelId:'gpt-image-2-vip',resolutionId:null,resolutionsByModel:{},quality:undefined,qualitiesByModel:Object.create(null),references:[],imageModels:[],videoModels:[],presets:[],history:[],settings:null,activeSubmissions:0,lastSubmitAt:0,update:{state:'idle',version:null,percent:0},dismissedUpdateVersion:null,dismissedReadyVersion:null};
let toastTimer;
let sizeNoteRequest=0;
let workspaceBound=false;
let wallpaperOpacity=45;
const reducedWallpaperMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
function syncWallpaperPlayback(){
  const activation=$('activationWallpaperVideo');
  const workspace=$('workspaceWallpaperVideo');
  for(const [video,visible] of [[activation,!$('activationScreen').hidden],[workspace,!$('workspaceWallpaper').hidden&&wallpaperOpacity>0]]){
    if(!video.hidden&&visible&&!document.hidden&&!reducedWallpaperMotion.matches)video.play().catch(()=>{});
    else video.pause();
  }
}
function setWallpaperOpacity(value){
  const parsed=Number(value);
  wallpaperOpacity=Number.isFinite(parsed)?Math.max(0,Math.min(100,Math.round(parsed))):45;
  document.documentElement.style.setProperty('--workspace-wallpaper-opacity',String(wallpaperOpacity/100));
  $('wallpaperOpacity').value=String(wallpaperOpacity);
  $('wallpaperOpacityValue').value=`${wallpaperOpacity}%`;
  $('wallpaperToggle').title='壁纸不透明度 '+wallpaperOpacity+'%';
  localStorage.setItem('workbench-wallpaper-opacity',String(wallpaperOpacity));
  syncWallpaperPlayback();
}
function applyWallpaper(wallpaper){
  if(!wallpaper)return;
  for(const prefix of ['activation','workspace']){
    const video=$(`${prefix}WallpaperVideo`);const image=$(`${prefix}WallpaperImage`);
    if(wallpaper.kind==='image'){
      image.src=wallpaper.url;image.hidden=false;video.hidden=true;video.pause();
    }else{
      image.hidden=true;image.removeAttribute('src');video.hidden=false;
      const source=$(`${prefix}WallpaperSource`);
      if(source.getAttribute('src')!==wallpaper.url){source.type=wallpaper.url.toLowerCase().endsWith('.webm')?'video/webm':'video/mp4';source.src=wallpaper.url;video.load();}
    }
  }
  syncWallpaperPlayback();
}
function renderModelSync(){
  if(!state.settings)return;
  const settings=state.settings;
  const model=currentModel();
  const count=currentModels().filter(item=>item.adapter!=='unsupported').length;
  $('modelCount').textContent=count+' 个可选模型';
  $('modelSyncStatus').textContent=!settings.hasKey?'请先保存当前渠道的 API Key。':
    state.view==='video'&&model?.adapter==='unsupported'?'当前渠道的视频接口待适配。':
    state.view==='image'&&model?.adapter==='managed-image'?'接口规则版本 '+settings.ruleRevision+' · 尺寸与参考图参数已同步。':
    settings.syncedAt?'上次同步 '+new Date(settings.syncedAt).toLocaleString('zh-CN')+
      (settings.unsupportedCount?' · '+settings.unsupportedCount+' 个模型待适配':''):
    count?'点击「同步模型」可刷新列表。':'当前渠道没有可用模型，请同步模型。';
  $('modelSyncStatus').title=$('modelSyncStatus').textContent;
  $('generateButton').disabled=!model||model.adapter==='unsupported'||settings.supported===false;
}
function applyModelSnapshot(snapshot){
  const sameChannel=state.settings?.baseUrl===snapshot.settings.baseUrl;
  state.settings=snapshot.settings;
  state.imageModels=snapshot.imageModels;
  state.videoModels=snapshot.videoModels;
  if(!sameChannel){
    state.modelId=state.settings.selectedModels?.[state.view]||null;
    state.resolutionsByModel={};
    state.qualitiesByModel=Object.create(null);
  }else if(!currentModels().some(model=>model.id===state.modelId)){
    state.modelId=state.settings.selectedModels?.[state.view]||null;
  }
  renderConnection();
  renderModels();
}

let latestLicense;
let activationBusy=false;
let announcementRevision=0;
let displayedAnnouncement=null;
function showActivation(license){
  formUI.closePopup();
  closeSmoothSelect();
  for(const viewer of document.querySelectorAll('.viewer[open]'))viewer.close();
  document.querySelector('.app-shell').hidden=true;
  $('workspaceWallpaper').hidden=true;
  $('activationScreen').hidden=false;
  syncWallpaperPlayback();
  const status=license.status;
  const ready=license.active;
  const checking=status==='checking';
  const awaiting=status==='pending';
  const serviceError=!license.active&&(status==='approved'||license.message?.startsWith('审批服务暂不可用'));
  $('activationTitle').textContent=awaiting?'等待管理员审批':'开启你的创作空间';
  $('activationIntro').textContent=ready?'已批准的设备，点击登录即可进入工作台。':
    awaiting?'批准后这里会自动出现登录按钮。':
    checking||serviceError?'正在核验这台设备的使用权限。':'用用户名和密码注册这台设备。';
  $('machineCodeValue').textContent=license.machineCode||'机器码读取失败';
  $('copyMachineCode').disabled=!license.machineCode;
  $('activationForm').hidden=ready||awaiting||checking||serviceError;
  $('activationLogin').hidden=!ready;
  $('activationSubmit').disabled=activationBusy||!license.machineCode;
  $('activationLogin').disabled=activationBusy;
  $('activationRefresh').hidden=!awaiting&&!serviceError;
  $('activationRefresh').disabled=activationBusy;
  $('activationSubmit').textContent=activationBusy?'正在提交…':'提交注册';
  $('activationLogin').textContent=activationBusy?'正在核验…':'登录';
  const message=$('activationMessage');
  message.textContent=license.message||'';
  message.className='activation-message';
}
function showWorkspace(){
  $('activationScreen').hidden=true;
  $('workspaceWallpaper').hidden=false;
  document.querySelector('.app-shell').hidden=false;
  syncWallpaperPlayback();
}
function updateLicense(status){
  latestLicense=status;
  if(!status.loggedIn&&!activationBusy)showActivation(status);
}
function errorMessage(error){
  return String(error?.message||error).replace(/^Error invoking remote method '[^']+': Error: /,'');
}
async function withActivation(action){
  if(activationBusy)return;
  activationBusy=true;
  if(latestLicense)showActivation(latestLicense);
  let failure='';
  try{await action();}
  catch(error){failure=errorMessage(error);}
  finally{
    activationBusy=false;
    if(!$('activationScreen').hidden&&latestLicense)showActivation(latestLicense);
    if(failure){
      $('activationMessage').textContent=failure;
      $('activationMessage').className='activation-message error';
    }
  }
}
function renderAnnouncement(item){
  displayedAnnouncement=item;
  const dialog=$('announcementDialog');
  if(!item){if(dialog.open)dialog.close();return;}
  closeSmoothSelect();
  $('announcementTitle').textContent=item.title;
  $('announcementBody').textContent=item.content;
  $('announcementBody').scrollTop=0;
  $('announcementTime').textContent=new Date(item.publishedAt).toLocaleString('zh-CN');
  $('announcementTime').dateTime=item.publishedAt;
  $('announcementMessage').textContent='';
  if(!dialog.open)dialog.showModal();
}
function bindActivation(){
  window.workbench.onWallpaper(applyWallpaper);
  window.workbench.onUpdate(data=>{
    renderUpdate(data);
    if(data.state==='ready'&&$('activationScreen').hidden)toast('新版本 '+data.version+' 已下载，可选择重启安装');
  });
  $('announcementDialog').addEventListener('close',()=>{if($('activationScreen').hidden)renderUpdate(state.update);});
  window.workbench.onLicense(updateLicense);
  window.workbench.onAnnouncement(item=>{announcementRevision++;renderAnnouncement(item);});
  $('announcementDialog').addEventListener('cancel',event=>event.preventDefault());
  $('readAnnouncement').addEventListener('click',async()=>{
    const id=displayedAnnouncement?.id;
    if(!id)return;
    const button=$('readAnnouncement');
    button.disabled=true;
    const revision=announcementRevision;
    try{
      const next=await window.workbench.readAnnouncement(id);
      if(announcementRevision===revision)renderAnnouncement(next);
    }catch(error){$('announcementMessage').textContent=errorMessage(error);}
    finally{button.disabled=false;}
  });
  $('copyMachineCode').addEventListener('click',async()=>{
    try{await window.workbench.copyMachineCode();$('activationMessage').textContent='机器码已复制';}
    catch(error){$('activationMessage').textContent=errorMessage(error);}
  });
  $('activationRefresh').addEventListener('click',()=>withActivation(async()=>updateLicense(await window.workbench.refreshApplication())));
  $('activationLogin').addEventListener('click',()=>withActivation(async()=>{
    const init=await window.workbench.login();
    if(!init.license.loggedIn||latestLicense&&!latestLicense.active)throw new Error('请重新核验设备状态');
    latestLicense=init.license;
    initializeWorkspace(init);
  }));
  $('activationForm').addEventListener('submit',event=>{
    event.preventDefault();
    void withActivation(async()=>{
      const status=await window.workbench.submitApplication({username:$('applicantUsername').value,password:$('applicantPassword').value});
      $('applicantPassword').value='';
      updateLicense(status);
    });
  });
}
function initializeWorkspace(init){
  state.presets=init.presets;
  state.history=init.history;
  $('checkVersion').title='检查更新 · v'+init.version;
  if(!workspaceBound)formUI.bind();
  applyModelSnapshot(init);
  renderHistory();
  if(!workspaceBound){bindEvents();workspaceBound=true;formUI.restoreDraft(state.view);}
  showWorkspace();
  renderUpdate(state.update);
}

function setTheme(theme){
  const chosen=theme==='dark'?'dark':'light';
  document.documentElement.dataset.theme=chosen;
  localStorage.setItem('workbench-theme',chosen);
  const button=$('themeToggle');
  button.replaceChildren(studioIcon(chosen==='dark'?'sun':'moon'));
  button.title=chosen==='dark'?'切换浅色模式':'切换深色模式';
  button.setAttribute('aria-pressed',String(chosen==='dark'));
}
setTheme(localStorage.getItem('workbench-theme'));
setWallpaperOpacity(localStorage.getItem('workbench-wallpaper-opacity')??18);
document.addEventListener('visibilitychange',syncWallpaperPlayback);
reducedWallpaperMotion.addEventListener('change',syncWallpaperPlayback);

function renderUpdate(data){
  const previousVersion=state.update.version;
  state.update={...state.update,...data};
  if(data.version&&data.version!==previousVersion&&!('notes' in data))state.update.notes='';
  const status=state.update;
  const button=$('updateButton');
  const dialog=$('updateDialog');
  const action=$('updateActionButton');
  const title=$('updateTitle');
  const description=$('updateDescription');
  $('updateNotesText').parentElement.hidden=status.state==='error';
  $('updateNotesText').textContent=status.notes||'此次更新说明暂未获取，请到 GitHub Releases 查看。';
  if(status.state==='current'){button.hidden=true;if(manualCheck)toast('当前已是最新版本');manualCheck=false;return;}
  if(status.state==='checking'||status.state==='idle')return;
  manualCheck=false;
  button.hidden=false;
  action.disabled=status.state==='downloading';
  if(status.state==='available'){
    button.textContent=`更新至 v${status.version}`;
    title.textContent=`发现新版本 v${status.version}`;
    description.textContent='新版本已发布。点击下载更新，或选择稍后再说；当前工作不会被打断。';
    action.textContent='下载更新';
    if($('activationScreen').hidden&&!$('announcementDialog').open&&!dialog.open&&state.dismissedUpdateVersion!==status.version)dialog.showModal();
  }else if(status.state==='downloading'){
    button.textContent=`下载更新 ${status.percent||0}%`;
    title.textContent='正在下载更新';
    description.textContent=`下载进度 ${status.percent||0}%。你可以关闭此窗口并继续创作。`;
    action.textContent='下载中…';
  }else if(status.state==='ready'){
    button.textContent=`安装 v${status.version}`;
    title.textContent=`v${status.version} 已准备就绪`;
    description.textContent='点击“重启并安装”立即更新。你也可以稍后手动更新，关闭应用不会自动安装。';
    action.textContent='重启并安装';
    if($('activationScreen').hidden&&!$('announcementDialog').open&&!dialog.open&&state.dismissedReadyVersion!==status.version)dialog.showModal();
  }else if(status.state==='error'){
    button.textContent='更新遇到问题';
    title.textContent='更新未完成';
    description.textContent=status.message||'请检查网络后重试。';
    action.textContent='重新检查';
  }
}

function toast(message) { const el=$('toast'); el.textContent=message;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),3800); }
function formatDate(value) { return new Date(value).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function currentModels() { return state.view==='video'?state.videoModels:state.imageModels; }
function currentModel() { return currentModels().find(m=>m.id===state.modelId)||currentModels()[0]; }
const smoothSelects=new Map();
let openSmoothSelect=null;
function closeSmoothSelect(restoreFocus=false){
  if(!openSmoothSelect)return;
  const item=openSmoothSelect;openSmoothSelect=null;
  item.menu.classList.remove('is-open');item.trigger.setAttribute('aria-expanded','false');
  if(restoreFocus)item.trigger.focus();
}
function positionSmoothSelect(item){
  const rect=item.trigger.getBoundingClientRect();
  const below=innerHeight-rect.bottom-12;const above=rect.top-12;
  const model=item.select.id==='modelSelect';
  const up=below<(model?390:210)&&above>below;
  const height=Math.max(100,Math.min(model?405:320,up?above:below));
  item.menu.style.left=`${Math.max(8,Math.min(rect.left,innerWidth-rect.width-8))}px`;
  item.menu.style.width=`${rect.width}px`;
  item.menu.style.maxHeight=`${height}px`;
  item.menu.style.top=up?'auto':`${rect.bottom+7}px`;
  item.menu.style.bottom=up?`${innerHeight-rect.top+7}px`:'auto';
  item.menu.style.transformOrigin=up?'bottom center':'top center';
}
function openSelect(item){
  if(openSmoothSelect===item){closeSmoothSelect();return;}
  closeSmoothSelect();openSmoothSelect=item;
  positionSmoothSelect(item);
  item.menu.classList.add('is-open');item.trigger.setAttribute('aria-expanded','true');
  if(item.menu.onShow){item.menu.onShow();return;}
  const selected=item.menu.querySelector('[aria-selected="true"]')||item.menu.querySelector('.smooth-select-option');
  selected?.scrollIntoView({block:'nearest'});
}
function moveSmoothFocus(item,key){
  const options=Array.from(item.menu.querySelectorAll('.smooth-select-option:not(:disabled)'));
  if(!options.length)return;
  let index=options.indexOf(document.activeElement);
  if(index<0)index=options.findIndex(option=>option.getAttribute('aria-selected')==='true');
  if(key==='Home')index=0;else if(key==='End')index=options.length-1;
  else index=(index+(key==='ArrowUp'?-1:1)+options.length)%options.length;
  options[index].focus();options[index].scrollIntoView({block:'nearest'});
}
function syncSmoothSelect(id){
  const select=$(id);let item=smoothSelects.get(id);
  if(!item){
    const wrap=select.parentElement;wrap.classList.add('smooth-select-wrap');
    select.classList.add('smooth-select-native');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
    const trigger=document.createElement('button');trigger.type='button';trigger.className='smooth-select-trigger';trigger.setAttribute('role','combobox');trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
    const label=document.createElement('span');label.className='smooth-select-label';const arrow=document.createElement('span');arrow.className='smooth-select-arrow';arrow.append(studioIcon('down'));trigger.append(label,arrow);wrap.append(trigger);
    const menu=document.createElement('div');menu.id=`${id}Menu`;menu.className='smooth-select-menu';menu.setAttribute('role','listbox');menu.setAttribute('aria-label',select.getAttribute('aria-label')||'选择选项');document.body.append(menu);
    trigger.setAttribute('aria-controls',menu.id);
    item={select,trigger,label,menu};smoothSelects.set(id,item);
    trigger.addEventListener('click',()=>openSelect(item));
    trigger.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();if(openSmoothSelect!==item)openSelect(item);moveSmoothFocus(item,event.key);}else if(event.key==='Escape'){closeSmoothSelect();}});
    menu.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();moveSmoothFocus(item,event.key);}else if(event.key==='Escape'||event.key==='Tab'){closeSmoothSelect(event.key==='Escape');}});
  }
  if(openSmoothSelect===item)closeSmoothSelect();
  item.menu.replaceChildren();
  const appendOption=option=>{
    const button=document.createElement('button');button.type='button';button.className='smooth-select-option';button.textContent=option.textContent;button.dataset.value=option.value;button.setAttribute('role','option');button.setAttribute('aria-selected',String(option.value===select.value));button.tabIndex=-1;button.disabled=option.disabled;
    button.addEventListener('click',()=>{select.value=option.value;closeSmoothSelect();select.dispatchEvent(new Event('change',{bubbles:true}));syncSmoothSelect(id);item.trigger.focus();});
    if(id==='ratioGrid')formUI.ratioOption(button,option.value);
    item.menu.append(button);
  };
  for(const child of select.children){
    if(child.tagName==='OPTGROUP'){
      const heading=document.createElement('div');heading.className='smooth-select-group';heading.textContent=child.label;item.menu.append(heading);
      for(const option of child.children)appendOption(option);
    }else if(child.tagName==='OPTION')appendOption(child);
  }
  if(id==='modelSelect')formUI.modelMenu(item.menu);
  const chosen=select.selectedOptions[0];
  item.label.textContent=chosen?.textContent||'请选择';
  item.trigger.setAttribute('aria-label',`${select.getAttribute('aria-label')||'选择选项'}：${item.label.textContent}`);
  item.trigger.disabled=select.disabled||!select.options.length;
}
document.addEventListener('click',event=>{if(openSmoothSelect&&!openSmoothSelect.trigger.contains(event.target)&&!openSmoothSelect.menu.contains(event.target))closeSmoothSelect();});
window.addEventListener('resize',()=>{if(openSmoothSelect)positionSmoothSelect(openSmoothSelect);});
document.addEventListener('scroll',()=>{if(openSmoothSelect)positionSmoothSelect(openSmoothSelect);},true);
let keyInfoRevision=0;
let channelBusy=false;
let channelHasKey=false;
let presetBeforeAdvanced='';
function channelInput(){
  return $('advancedChannel').open?
    {channelId:'custom',baseUrl:$('baseUrlInput').value.trim()}:{channelId:$('channelSelect').value};
}
function resetChannelKey(){
  $('apiKeyInput').value='';
  $('apiKeyInput').type='password';
  $('toggleKey').textContent='显示';
  $('keyStoredRow').hidden=true;
  $('keyEditor').hidden=false;
  channelHasKey=false;
  $('clearKeyButton').disabled=true;
}
function showChannelKey({hasKey,keyTail}){
  channelHasKey=hasKey;
  $('keyStoredRow').hidden=!hasKey;
  $('keyEditor').hidden=hasKey;
  $('keyStoredNote').textContent=hasKey?'已保存 · 尾号 '+keyTail:'';
  $('clearKeyButton').disabled=!hasKey||channelBusy;
}
async function inspectChannelKey(){
  const revision=++keyInfoRevision;
  const input=channelInput();
  if(!input.channelId||input.channelId==='custom'&&!input.baseUrl)return;
  try{
    const info=await window.workbench.keyInfo(input);
    if(revision===keyInfoRevision&&$('settingsDialog').open&&!$('apiKeyInput').value)showChannelKey(info);
  }catch{}
}
function updateChannelPicker(){
  const custom=$('advancedChannel').open;
  $('baseUrlInput').disabled=!custom||channelBusy;
  $('baseUrlInput').required=custom;
  $('channelSelect').required=!custom;
  $('channelSelect').disabled=channelBusy;
  if(custom)$('channelSelect').value='';
  $('presetKeyHint').hidden=custom||$('channelSelect').value!=='three';
}
function channelFailure(input,error){
  const message=errorMessage(error);
  if(input.channelId!=='three')return message;
  if(/401|403|拒绝|权限/.test(message))return '无法读取渠道三的模型列表。请检查 API Key 所属项目及读取模型列表的权限。';
  if(/429/.test(message))return '请求过于频繁或可用额度不足，请检查计费和限额后再试。';
  if(/超时|网络|无法连接|fetch failed|timeout/i.test(message))return '无法连接渠道三，请检查网络或系统代理后再试。';
  return message;
}
function openChannelSettings(){
  const dialog=$('settingsDialog');
  if(dialog.open)return;
  const select=$('channelSelect');
  select.replaceChildren();
  const placeholder=new Option('请选择渠道','');
  placeholder.disabled=true;
  placeholder.hidden=true;
  select.add(placeholder);
  for(const {id,label} of state.settings.channels)select.add(new Option(label,id));
  const custom=state.settings.channelId==='custom';
  const configuredCustom=custom&&state.settings.hasKey;
  $('advancedChannel').open=configuredCustom;
  $('baseUrlInput').value=state.settings.customBaseUrl;
  presetBeforeAdvanced=custom?state.settings.channels[0]?.id||'':state.settings.channelId;
  select.value=configuredCustom?'':presetBeforeAdvanced;
  $('channelMessage').textContent='';
  resetChannelKey();
  updateChannelPicker();
  dialog.showModal();
  void inspectChannelKey();
}
async function withChannelForm(task){
  if(channelBusy)return;
  const input={...channelInput(),apiKey:$('apiKeyInput').value};
  if(!input.channelId||input.channelId==='custom'&&!input.baseUrl){
    $('channelMessage').textContent='请选择渠道或填写自定义接口地址。';
    return;
  }
  channelBusy=true;
  keyInfoRevision++;
  updateChannelPicker();
  const controls=[$('saveChannel'),$('verifyKeyButton'),$('clearKeyButton'),$('editKey'),$('apiKeyInput')];
  for(const button of controls)button.disabled=true;
  $('channelMessage').textContent='正在处理…';
  try{await task(input);}
  catch(error){$('channelMessage').textContent=channelFailure(input,error);}
  finally{
    channelBusy=false;
    for(const button of controls)button.disabled=false;
    $('clearKeyButton').disabled=!channelHasKey;
    updateChannelPicker();
  }
}
function bindChannelSettings(){
  $('settingsButton').addEventListener('click',openChannelSettings);
  $('closeSettingsDialog').addEventListener('click',()=>{if(!channelBusy)$('settingsDialog').close();});
  $('settingsDialog').addEventListener('cancel',event=>{if(channelBusy)event.preventDefault();});
  $('settingsDialog').addEventListener('close',()=>{keyInfoRevision++;resetChannelKey();});
  const selectionChanged=()=>{
    $('channelMessage').textContent='';
    resetChannelKey();
    updateChannelPicker();
    void inspectChannelKey();
  };
  $('channelSelect').addEventListener('change',()=>{
    presetBeforeAdvanced=$('channelSelect').value;
    $('advancedChannel').open=false;
    selectionChanged();
  });
  $('advancedChannel').querySelector('summary').addEventListener('click',event=>{
    event.preventDefault();
    if(channelBusy)return;
    const advanced=$('advancedChannel');
    if(advanced.open)$('channelSelect').value=presetBeforeAdvanced;
    else presetBeforeAdvanced=$('channelSelect').value||presetBeforeAdvanced;
    advanced.open=!advanced.open;
    selectionChanged();
    if(advanced.open)$('baseUrlInput').focus();
  });
  $('baseUrlInput').addEventListener('input',()=>{
    keyInfoRevision++;
    resetChannelKey();
  });
  $('baseUrlInput').addEventListener('change',()=>void inspectChannelKey());
  $('editKey').addEventListener('click',()=>{
    $('keyEditor').hidden=false;
    $('apiKeyInput').focus();
  });
  $('toggleKey').addEventListener('click',()=>{
    const field=$('apiKeyInput');
    field.type=field.type==='password'?'text':'password';
    $('toggleKey').textContent=field.type==='password'?'显示':'隐藏';
  });
  $('settingsForm').addEventListener('submit',event=>{
    event.preventDefault();
    void withChannelForm(async input=>{
      const result=await window.workbench.saveSettings(input);
      applyModelSnapshot(result);
      if(result.syncError){
        resetChannelKey();
        showChannelKey(result.settings);
        $('channelMessage').textContent='设置已保存，模型目录读取失败。'+channelFailure(input,result.syncError)+
          (result.settings.managedModelCount?'。管理端配置的模型仍可选择。':'');
        return;
      }
      if(!result.imageModels.length){
        resetChannelKey();
        showChannelKey(result.settings);
        $('channelMessage').textContent=result.settings.unsupportedCount?
          '地址和 Key 已保存。该接口返回的 '+result.settings.unsupportedCount+' 个生图模型待适配。':
          result.settings.channelId==='three'?'已保存 Key，当前项目没有可用的图像模型。请核查模型访问权限后重新同步。':
          '地址和 Key 已保存。模型列表中没有可调用的绘图模型。';
        return;
      }
      $('settingsDialog').close();
      toast('设置已保存，已同步 '+result.imageModels.length+' 个可选模型');
    });
  });
  $('verifyKeyButton').addEventListener('click',()=>withChannelForm(async input=>{
    const result=await window.workbench.verifySettings(input);
    if(!result.modelCount){
      $('channelMessage').textContent=input.channelId==='three'?'已连接，但未找到可用的图像模型。请检查当前项目的模型访问权限。':'已读取模型列表，暂无已适配的绘图模型。';
      return;
    }
    $('channelMessage').textContent=result.authVerified?
      'Key 可读取模型列表，找到 '+result.modelCount+' 个已适配模型。':
      '已读取 '+result.modelCount+' 个公开模型。Key 的生成权限会在实际生成时核验。';
  }));
  $('clearKeyButton').addEventListener('click',()=>withChannelForm(async input=>{
    const result=await window.workbench.saveSettings({...input,apiKey:'',clearKey:true});
    applyModelSnapshot(result);
    resetChannelKey();
    $('channelMessage').textContent='已清除该渠道的 API Key。';
  }));
}

function renderConnection() {
  const el=$('connectionPill');
  el.classList.toggle('connected',state.settings.hasKey);
  el.lastChild.textContent=' '+(state.settings.hasKey?state.settings.channelLabel:'设置接口渠道');
  $('settingsButton').title='接口渠道 · '+state.settings.channelLabel+(state.settings.hasKey?' · Key 已保存':' · 未设置 Key');
}
function renderModels() {
  const models=currentModels();const select=$('modelSelect');select.replaceChildren();
  for(const family of [...new Set(models.map(m=>m.family))]) {
    const group=document.createElement('optgroup');group.label=family;
    for(const model of models.filter(m=>m.family===family)){const option=document.createElement('option');option.value=model.id;option.textContent=model.label;group.append(option);}select.append(group);
  }
  if(state.view==='image'&&state.settings.unsupportedModels?.length){
    const group=document.createElement('optgroup');
    group.label='待适配';
    for(const id of state.settings.unsupportedModels){
      const option=new Option(id+' · 待适配',id);
      option.disabled=true;
      group.append(option);
    }
    select.append(group);
  }
  if(!models.some(m=>m.id===state.modelId))state.modelId=models[0]?.id;
  select.value=state.modelId;
  syncSmoothSelect('modelSelect');
  const model=currentModel();
  renderReferenceHint();
  smoothSelects.get('modelSelect').trigger.title=model?.description||model?.label||'请同步模型';
  const seconds=$('secondsSelect');
  const priorDuration=Number(seconds.value);
  seconds.replaceChildren();
  if(state.view==='video')for(const n of model?.seconds||[]){const o=document.createElement('option');o.value=n;o.textContent=n;seconds.append(o);}
  if(state.view==='video'&&model?.seconds?.includes(priorDuration))seconds.value=String(priorDuration);
  $('secondsLabel').hidden=state.view!=='video';
  if(state.view==='video')syncSmoothSelect('secondsSelect');
  renderRatios();
  renderResolutions();
  renderQuality();
  updateSizeNote();
  renderModelSync();
  formUI.queueDraft();
  window.updateEstimate?.();
}
function renderResolutions(){
  const section=$('resolutionSection');section.hidden=state.view!=='image';
  $('videoResolvedSize').hidden=state.view!=='video';
  $('resolvedSize').hidden=state.view==='video';
  if(state.view!=='image')return;
  const model=currentModel();const options=model?.resolutions||(model?['default']:[]);
  const saved=state.resolutionsByModel[model?.id];
  state.resolutionId=options.includes(saved)?saved:(model?.defaultResolution||options[0]);
  if(model)state.resolutionsByModel[model.id]=state.resolutionId;
  const select=$('resolutionSelect');select.replaceChildren();
  for(const resolution of options){const option=document.createElement('option');option.value=resolution;option.textContent=resolution==='default'?'模型默认':resolution;select.append(option);}
  select.value=state.resolutionId;
  syncSmoothSelect('resolutionSelect');
}
function renderQuality(){
  const model=state.view==='image'?currentModel():null;
  const options=model?.qualities||[];
  const select=$('qualitySelect');
  if(openSmoothSelect?.select===select)closeSmoothSelect();
  select.replaceChildren();
  $('qualitySection').hidden=!options.length;
  state.quality=qualityForModel(model,state.qualitiesByModel[model?.id]);
  if(!options.length)return;
  state.qualitiesByModel[model.id]=state.quality;
  for(const id of options)select.add(new Option(qualityLabel(id)||id,id));
  select.value=state.quality;
  syncSmoothSelect('qualitySelect');
  smoothSelects.get('qualitySelect').trigger.title='画质越高，生成时间和费用可能越高';
}
function renderRatios() {
  const grid=$('ratioGrid');grid.replaceChildren();
  const model=currentModel();
  const options=model&&model.adapter!=='unsupported'?state.presets.filter(preset=>preset.id==='auto'||(!model.defaultSizing&&model.ratios.includes(preset.id))):[];
  if(!options.some(preset=>preset.id===state.presetId))state.presetId='auto';
  for(const preset of options){
    const option=document.createElement('option');option.value=preset.id;
    option.textContent=preset.id==='auto'?(model.qualities?.length?'自动识别':'auto · 自动识别'):preset.label;
    grid.append(option);
  }
  grid.value=state.presetId;
  syncSmoothSelect('ratioGrid');
}
function referenceDimensions(){return state.references[0]?{width:state.references[0].width,height:state.references[0].height}:null;}
async function updateSizeNote() {
  const model=currentModel();
  const [w,h]=state.presetId.split(':').map(Number);
  $('ratioShape').style.transform=w&&h?'scale('+Math.min(1,w/h)+','+Math.min(1,h/w)+')':'';
  const request=++sizeNoteRequest;const view=state.view;
  if(!model||model.adapter==='unsupported'){
    formUI.sizeHint(null);
    $('resolvedSize').classList.remove('large-output');
    $('resolvedSize').title='';
    $('resolvedSize').textContent=$('videoResolvedSize').textContent='实际提交尺寸：—';
    return;
  }
  try{const result=await window.workbench.resolveSize({modelId:model.id,presetId:state.presetId,resolutionId:state.view==='image'?state.resolutionId:undefined,prompt:$('promptInput').value,referenceDimensions:referenceDimensions()});
    if(!result||request!==sizeNoteRequest)return;
    formUI.sizeHint(result);
    const label=model.defaultSizing?'输出尺寸由接口决定':result.size?`实际提交尺寸：${result.size} · 比例 ${result.ratio}`:`实际提交比例：${result.ratio}`;
    const target=view==='video'?$('videoResolvedSize'):$('resolvedSize');
    const hint=largeImageHint(model,result.size);
    target.classList.toggle('large-output',!!hint);
    target.textContent=label+(hint?' · '+hint:result.adjusted?'（已按模型能力适配）':'');
    target.title=hint?'大尺寸生成可能更慢，费用以渠道账单为准。':'';
  }catch{}
}
function renderReferenceHint(){formUI.referenceHint();}
function renderReferences(){renderReferenceHint();formUI.cards();}
async function appendReferences(found,view=state.view){await formUI.add(found,null,view);}
async function addDroppedReferences(fileList){
  const view=state.view;
  const files=Array.from(fileList);
  if(!files.length)return;
  const issue=formUI.referenceIssue(currentModel(),state.references.length+files.length);
  if(issue)throw new Error(issue);
  const inputs=[];
  for(const file of files){
    if(!/\.(png|jpe?g|webp)$/i.test(file.name))throw new Error('参考图仅支持 PNG、JPG、WEBP 格式');
    if(!file.size||file.size>10*1024*1024)throw new Error(file.name+' 必须小于 10 MB 且不能为空');
    inputs.push({name:file.name,bytes:new Uint8Array(await file.arrayBuffer())});
  }
  const found=await window.workbench.addReferences(inputs);
  await appendReferences(found,view);
  toast('已添加 '+found.length+' 张参考图');
}
function setView(view) {
  closeSmoothSelect();
  formUI.closePopup();
  const history=view==='history';
  const changed=!history&&state.view!==view;
  if(changed||history)formUI.saveDraft();
  if(changed)state.modelId=state.settings.selectedModels?.[view]||null;
  if(!history)state.view=view;
  document.querySelectorAll('.nav-item').forEach(button=>{
    button.classList.toggle('active',button.dataset.view===view);
    button.setAttribute('aria-pressed',String(button.dataset.view===view));
  });
  closeCopy();
  $('creationView').hidden=history;
  document.querySelector('.canvas-pane').hidden=history;
  $('historyView').hidden=!history;
  if(history){
    $('artContent').querySelector('video')?.pause();
    renderHistory();
    return;
  }
  $('historyFullList').replaceChildren();
  $('formTitle').textContent=view==='video'?'视频创作':'图像创作';
  $('promptInput').placeholder=view==='video'?'描述场景、动作和镜头运动……':'描述你想创作的画面、风格与细节……';
  updateGenerateLabel();
  if(changed)formUI.restoreDraft(view);
  else renderModels();
  renderHistory();
}
function updateGenerateLabel(){
  const n=window.productionUI?.count()||1;
  const text=state.activeSubmissions?'继续生成 · '+state.activeSubmissions+' 个提交中':state.view==='video'?'生成视频':n>1?'生成 '+n+' 次':'生成图像';
  $('generateButton').querySelector('span').textContent=text;
}
function statusLabel(record){return {queued:'排队中',cancelled:'已取消',submitting:'提交中',pending:Number(record.progress)>0?`生成中 ${Math.min(99,Math.round(Number(record.progress)))}%`:'生成中',complete:'已完成',failed:'生成失败',expired:'已过期'}[record.status]||record.status;}
function showImagePreview(src,alt,kind='生成图片'){previewZoom.reset();const dialog=$('imagePreviewDialog');$('imagePreview').src=src;$('imagePreview').alt=alt||kind;$('imagePreviewTitle').textContent=`${kind} · ${alt||'图片预览'}`;if(!dialog.open)dialog.showModal();}
const GENERATED_IMAGE_DRAG='application/x-huajing-generated-image';
function mediaElement(record,index=0){if(record.status!=='complete'||!record.media?.[index])return null;const el=document.createElement(record.type==='video'?'video':'img');el.src=record.media[index];if(record.type==='video'){el.controls=true;el.preload='metadata';}else{el.alt=record.prompt;el.classList.add('zoomable-image','generated-image');el.title='双击放大 · 拖到参考图区域直接引用';el.draggable=true;el.addEventListener('dblclick',()=>showImagePreview(el.src,el.alt));el.addEventListener('dragstart',event=>{event.dataTransfer.setData(GENERATED_IMAGE_DRAG,JSON.stringify({id:record.id,index}));event.dataTransfer.effectAllowed='copy';if(!$('historyView').hidden)$('historyReferenceDrop').hidden=false;});el.addEventListener('dragend',()=>{$('historyReferenceDrop').hidden=true;$('historyReferenceDrop').classList.remove('drag-active');$('referenceRow').classList.remove('drag-active');});}return el;}
function appendRecordMedia(host,record){const count=record.type==='image'?record.media?.length||0:Math.min(record.media?.length||0,1);if(!count)return false;const gallery=document.createElement('div');gallery.className='record-media-gallery';if(count>1)gallery.classList.add('multiple');for(let i=0;i<count;i++)gallery.append(mediaElement(record,i));host.append(gallery);return true;}
function progressElement(record){if(!['submitting','pending','complete'].includes(record.status))return null;const progress=Number(record.progress);const known=record.status==='complete'||(record.status==='pending'&&Number.isFinite(progress)&&progress>0);const percent=record.status==='complete'?100:known?Math.min(99,Math.max(1,Math.round(progress))):0;const box=document.createElement('div');box.className=`task-progress${known?'':' task-progress-indeterminate'}${record.status==='complete'?' task-progress-complete':''}`;box.setAttribute('role','progressbar');box.setAttribute('aria-label',record.type==='video'?'视频生成进度':'图片生成进度');if(known)box.setAttribute('aria-valuenow',String(percent));box.setAttribute('aria-valuemin','0');box.setAttribute('aria-valuemax','100');const label=document.createElement('div');label.className='task-progress-label';label.innerHTML=`<span>${record.status==='complete'?'生成完成':record.status==='submitting'?'正在提交':'正在生成'}</span><span>${known?`${percent}%`:'处理中'}</span>`;const track=document.createElement('div');track.className='task-progress-track';const fill=document.createElement('span');fill.className='task-progress-fill';if(known)fill.style.width=`${percent}%`;track.append(fill);box.append(label,track);return box;}
function recordActionIcon(kind){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
  const path=document.createElementNS('http://www.w3.org/2000/svg','path');
  path.setAttribute('d',kind==='copy'?'M8 7h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm8 0V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1':'M4 11V7a3 3 0 0 1 3-3h3v5H7v2a3 3 0 0 1-3 3Zm10 0V7a3 3 0 0 1 3-3h3v5h-3v2a3 3 0 0 1-3 3Z');
  svg.append(path);return svg;
}
function recordButton(label,kind,action){
  const button=document.createElement('button');button.type='button';button.className='record-action-button';
  button.title=kind==='quote'?'引用提示词并恢复创作参数':'复制这条任务的提示词';
  button.setAttribute('aria-label',button.title);
  button.append(recordActionIcon(kind),document.createTextNode(label));
  button.addEventListener('click',async()=>{button.disabled=true;try{await action();}catch(error){toast(error.message||'操作失败');}finally{button.disabled=false;}});
  return button;
}
function recordActions(record,saveLabel){
  const actions=document.createElement('div');actions.className='record-actions';
  if(record.status==='complete')record.media?.forEach((_,i)=>{
    const button=document.createElement('button');button.type='button';button.textContent=record.media.length>1?`${saveLabel} ${i+1}`:saveLabel;
    if(record.savedIndices?.includes(i))button.textContent='✓ 已保存'+(record.media.length>1?' '+(i+1):'');
    button.addEventListener('click',()=>saveMedia(record,i));actions.append(button);
  });
  if(record.prompt){
    const end=document.createElement('div');end.className='record-actions-end';
    end.append(recordButton('引用','quote',()=>quoteRecord(record)),recordButton('复制','copy',async()=>{await window.workbench.copyPrompt(record.id);toast('已复制该任务的提示词');}));
    if(productionUI.recoverable(record)){
      const retry=element('button','link',record.retryUntil>Date.now()?'重试下载':'重新查询');
      retry.onclick=()=>productionUI.recover(record);
      end.append(retry);
    }
    actions.append(end);
  }
  return actions;
}
async function quoteRecord(record,mode='all'){
  const prompt=String(mode==='all'&&record.promptTemplate||record.prompt||'');
  if(mode!=='params'&&!prompt.trim())throw new Error('这条任务没有可引用的提示词');
  if(mode==='prompt'){
    if(!$('historyView').hidden)setView(state.view);
    productionUI.captureUndo();
    $('promptInput').value=prompt;
    formUI.refresh();$('promptInput').focus();
    toast('已填入提示词，保留当前设置与参考图');
    return;
  }
  const type=record.type==='video'?'video':'image';
  const cross=record.baseUrl&&record.baseUrl!==state.settings.baseUrl;
  if(cross&&!window.confirm('引用这条记录会切换到原渠道 '+new URL(record.baseUrl).hostname+'。不会自动提交。是否继续？'))return;
  let restored=[],missing=false;
  if(mode==='all'&&record.referenceIds?.length){
    try{restored=await productionUI.hydrate(record.referenceIds);}
    catch{
      missing=true;
      if(!window.confirm('原参考图已失效，是否仅恢复提示词和参数？请在生成前补充参考图。'))return;
    }
  }
  const previousBase=state.settings.baseUrl;
  const oldView=state.view;
  setView(type);
  productionUI.captureUndo(previousBase,oldView);
  if(cross){
    const snapshot=await window.workbench.saveSettings({baseUrl:record.baseUrl});
    applyModelSnapshot(snapshot);
  }
  if(mode==='all')$('promptInput').value=prompt;
  if(mode==='all'||cross)state.references=restored;
  const model=currentModels().find(item=>item.id===record.modelId&&item.adapter!=='unsupported');
  if(model){
    state.modelId=model.id;
    const p=resolveRecordParams(record,model,state.presets);
    state.presetId=p.ratio;
    if(type==='image')state.resolutionsByModel[model.id]=p.resolution;
    if(type==='image'&&p.quality)state.qualitiesByModel[model.id]=p.quality;
    renderModels();
    if(type==='video'&&p.seconds){$('secondsSelect').value=p.seconds;syncSmoothSelect('secondsSelect');}
  }
  formUI.refresh();
  toast(!model?'原模型不可用，请检查当前模型和渠道':missing?'已恢复参数，请重新添加参考图':mode==='params'?'已引用参数，保留当前提示词':'已引用提示词和创作参数');
  $('promptInput').scrollIntoView({behavior:'smooth',block:'center'});
  $('promptInput').focus({preventScroll:true});
}
function saveMedia(record,index){return libraryUI.save(record,index);}
async function doGenerate(){
  if(!state.settings.hasKey){openChannelSettings();return;}
  try{
    const input={...formUI.snapshot(),baseUrl:state.settings.baseUrl};
    formUI.validate(input);
    await productionUI.submit(input);
  }catch(error){toast(errorMessage(error));}
}
function bindEvents(){bindStudio();productionUI.bind();document.querySelectorAll('.nav-item').forEach(b=>b.addEventListener('click',()=>setView(b.dataset.view)));$('allHistoryButton').addEventListener('click',()=>setView('history'));
  $('expandPromptButton').addEventListener('click',()=>{const wrap=document.querySelector('.prompt-input-wrap');const expanded=wrap.classList.toggle('expanded');const button=$('expandPromptButton');button.setAttribute('aria-expanded',String(expanded));button.setAttribute('aria-label',expanded?'收起提示词输入框':'展开提示词输入框');button.title=expanded?'收起提示词输入框':'展开提示词输入框';button.replaceChildren(studioIcon(expanded?'shrink':'expand'));$('promptInput').focus();if(expanded)requestAnimationFrame(()=>$('promptInput').scrollIntoView({block:'center',behavior:'smooth'}));});
  $('closeImagePreview').addEventListener('click',()=>$('imagePreviewDialog').close());
  $('imagePreviewDialog').addEventListener('click',event=>{if(event.target===$('imagePreviewDialog'))$('imagePreviewDialog').close();});
  $('imagePreviewDialog').addEventListener('close',()=>{$('imagePreview').removeAttribute('src');});
  $('clearHistoryButton').addEventListener('click',async()=>{try{const result=await window.workbench.clearHistory();if(result.cleared){state.history=await window.workbench.history();renderHistory();toast(`已清空 ${result.count} 条历史任务`);}}catch(error){toast(error.message);}});
  $('themeToggle').addEventListener('click',()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark'));
  $('wallpaperToggle').addEventListener('click',()=>{const panel=$('wallpaperPopover');panel.hidden=!panel.hidden;$('wallpaperToggle').setAttribute('aria-expanded',String(!panel.hidden));});
  $('wallpaperOpacity').addEventListener('input',event=>setWallpaperOpacity(event.target.value));
  document.addEventListener('click',event=>{if(!event.target.closest('.wallpaper-control')){$('wallpaperPopover').hidden=true;$('wallpaperToggle').setAttribute('aria-expanded','false');}});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'){$('wallpaperPopover').hidden=true;$('wallpaperToggle').setAttribute('aria-expanded','false');}});
  $('updateButton').addEventListener('click',()=>$('updateDialog').showModal());
  $('closeUpdateDialog').addEventListener('click',()=>$('updateDialog').close());
  $('updateLaterButton').addEventListener('click',()=>$('updateDialog').close());
  $('updateDialog').addEventListener('close',()=>{if(state.update.state==='available')state.dismissedUpdateVersion=state.update.version;if(state.update.state==='ready')state.dismissedReadyVersion=state.update.version;});
  $('updateActionButton').addEventListener('click',async()=>{const status=state.update.state;try{if(status==='available'){renderUpdate({state:'downloading',percent:0});await window.workbench.downloadUpdate();}else if(status==='ready')await window.workbench.installUpdate();else if(status==='error')await window.workbench.checkUpdates();}catch(error){renderUpdate({state:'error',message:error.message});toast(error.message);}});
  window.workbench.onNotice(toast);
  window.workbench.onReferencesExpired(formUI.expired);
  $('promptInput').addEventListener('input',()=>{
    $('promptCount').textContent=$('promptInput').value.length+' / 8000';
    updateSizeNote();
  });
  $('modelSelect').addEventListener('change',e=>{
    state.modelId=e.target.value;
    state.settings.selectedModels={...state.settings.selectedModels,[state.view]:state.modelId};
    void window.workbench.rememberModel({baseUrl:state.settings.baseUrl,type:state.view,modelId:state.modelId}).catch(error=>toast(errorMessage(error)));
    renderModels();
    formUI.remember();
  });
  $('ratioGrid').addEventListener('change',e=>{
    state.presetId=e.target.value;
    updateSizeNote();formUI.queueDraft();window.updateEstimate?.();
  });
  $('secondsSelect').addEventListener('change',()=>{
    formUI.queueDraft();window.updateEstimate?.();
  });
  $('resolutionSelect').addEventListener('change',e=>{
    state.resolutionId=e.target.value;
    state.resolutionsByModel[currentModel().id]=e.target.value;
    updateSizeNote();formUI.queueDraft();window.updateEstimate?.();
  });
  $('qualitySelect').addEventListener('change',e=>{
    const model=currentModel();
    if(state.view!=='image'||!model?.qualities?.includes(e.target.value))return;
    state.quality=e.target.value;
    state.qualitiesByModel[model.id]=state.quality;
    formUI.queueDraft();window.updateEstimate?.();
  });
  $('addReference').addEventListener('click',async()=>{
    const view=state.view;
    try{await appendReferences(await window.workbench.chooseReferences(),view);}
    catch(e){toast(errorMessage(e));}
  });
  const dropzone=$('referenceRow');
  const historyDrop=$('historyReferenceDrop');
  const hasGeneratedImage=event=>Array.from(event.dataTransfer?.types||[]).includes(GENERATED_IMAGE_DRAG);
  async function addDraggedGeneratedImage(event){
    const payload=JSON.parse(event.dataTransfer.getData(GENERATED_IMAGE_DRAG));
    if(!payload || typeof payload.id!=='string' || !Number.isInteger(payload.index))throw new Error('无法识别拖入的生成图片');
    if(!$('historyView').hidden)setView('image');
    if(!currentModel()?.refs)throw new Error('当前模型不支持参考图，请先切换支持参考图的模型');
    if(state.references.length>=(currentModel().maxRefs||10))throw new Error('已达到当前模型的参考图上限');
    const view=state.view;
    const found=await window.workbench.addGeneratedReference(payload.id,payload.index);
    await appendReferences(found,view);
    toast('已将生成图片添加为参考图');
  }
  for(const target of [dropzone,historyDrop]){
    target.addEventListener('dragover',event=>{if(!hasGeneratedImage(event))return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';target.classList.add('drag-active');});
    target.addEventListener('dragleave',event=>{if(!target.contains(event.relatedTarget))target.classList.remove('drag-active');});
    target.addEventListener('drop',async event=>{if(!hasGeneratedImage(event))return;event.preventDefault();event.stopPropagation();target.classList.remove('drag-active');historyDrop.hidden=true;try{await addDraggedGeneratedImage(event);}catch(error){toast(error.message||'添加参考图失败');}});
  }
  document.addEventListener('dragover',event=>{if(!hasGeneratedImage(event))return;event.preventDefault();event.dataTransfer.dropEffect='none';});
  document.addEventListener('drop',event=>{if(hasGeneratedImage(event)){event.preventDefault();historyDrop.hidden=true;}});
  const hasDraggedFiles=event=>Array.from(event.dataTransfer?.types||[]).includes('Files');
  document.addEventListener('dragover',event=>{if(hasGeneratedImage(event)||!hasDraggedFiles(event))return;event.preventDefault();const allowed=$('activationScreen').hidden&&!$('announcementDialog').open&&!$('compareDialog').open&&!$('creationView').hidden&&currentModel()?.refs&&!$('settingsDialog').open&&!$('updateDialog').open&&!$('imagePreviewDialog').open;event.dataTransfer.dropEffect=allowed?'copy':'none';dropzone.classList.toggle('drag-active',!!allowed);});
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget)dropzone.classList.remove('drag-active');});
  document.addEventListener('drop',async event=>{if(hasGeneratedImage(event)||!hasDraggedFiles(event))return;event.preventDefault();dropzone.classList.remove('drag-active');if(!$('activationScreen').hidden||$('announcementDialog').open||$('compareDialog').open||$('creationView').hidden||$('settingsDialog').open||$('updateDialog').open||$('imagePreviewDialog').open)return;try{await addDroppedReferences(event.dataTransfer.files);}catch(error){toast(error.message);}});
  $('generateButton').addEventListener('click',doGenerate);
  bindChannelSettings();
  $('syncModelsButton').addEventListener('click',async()=>{const button=$('syncModelsButton');button.disabled=true;button.querySelector('span').textContent='同步中…';try{const result=await window.workbench.syncModels();applyModelSnapshot(result);toast('已同步 '+result.imageModels.length+' 个生图模型'+(result.settings.unsupportedCount?'；'+result.settings.unsupportedCount+' 个需要适配':''));}catch(error){toast('模型目录读取失败：'+error.message+(state.settings.managedModelCount?'。管理端配置的模型仍可选择。':''));}finally{button.disabled=false;button.querySelector('span').textContent='同步模型';}});
  window.workbench.onModels(snapshot=>{applyModelSnapshot(snapshot);});
  window.workbench.onModelSyncError(error=>toast('自动同步模型失败：'+error));
  window.workbench.onHistory(data=>{state.history=data;renderHistory();});
}
async function boot(){
  bindActivation();
  const revision=announcementRevision;
  try{
    const init=await window.workbench.init();
    applyWallpaper(init.wallpaper);
    $('activationVersion').textContent='画境工作台 v'+init.version;
    if(init.license.loggedIn)initializeWorkspace(init);
    else if(!latestLicense)updateLicense(init.license);
    if(announcementRevision===revision)renderAnnouncement(init.announcement);
  }catch(error){
    $('activationMessage').textContent='启动失败：'+errorMessage(error);
    $('activationMessage').className='activation-message error';
  }
}
boot();
