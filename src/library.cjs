'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {prepareGeneratedReference} = require('./references.cjs');

const mediaName = name => typeof name==='string' && path.basename(name)===name &&
  !/[\\/:*?"<>|\x00-\x1f]/.test(name) && /\.(png|jpe?g|webp|mp4)$/i.test(name);
const validId = id => typeof id==='string' && /^[a-f0-9-]{36}$/.test(id);
const validProject = value => String(value??'').replace(/[\x00-\x1f]/g,'').trim().slice(0,40);
function snapshot(record) {
  // Do not persist the endpoint, credentials, input files, raw API response or task URLs.
  const out={};
  for(const key of ['type','modelId','modelName','prompt','presetId','resolution','quality','actualRatio','actualSize','seconds','createdAt','completedAt']){
    if(['string','number'].includes(typeof record[key]))out[key]=record[key];
  }
  out.referenceCount=Array.isArray(record.referenceIds)?record.referenceIds.length:Number(record.referenceCount)||0;
  return out;
}
function filename(record,index,ext,project){
  const date=new Date();
  const stamp=[date.getFullYear(),date.getMonth()+1,date.getDate(),'-',date.getHours(),date.getMinutes(),date.getSeconds()]
    .map(n=>n==='-'?n:String(n).padStart(2,'0')).join('');
  const prefix=validProject(project).replace(/[\\/:*?"<>|.]/g,'_').slice(0,24)||'画境';
  const model=String(record.modelId||'').replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,44);
  const ratio=String(record.actualRatio||'').replace(/[^0-9]/g,'x').slice(0,12);
  return [prefix,stamp,model,ratio].filter(Boolean).join('-')+'-'+String(index+1).padStart(2,'0')+'-'+randomUUID().slice(0,8)+ext;
}
function createLibrary({ipcMain,dialog,shell,getWindow,requireLicense,availableMedia,files,getRecords,
                        persistRecords,emit,nativeImage,storeReferences}) {
  let state,tail=Promise.resolve();
  const indexPath=()=>path.join(files().dir,'works-library-v1.json');
  // Serialize settings, index writes and duplicate checks, including simultaneous task completions.
  function queue(action){
    const next=tail.then(async()=>{requireLicense();await load();return action();});
    tail=next.catch(()=>{});
    return next;
  }
  async function load(){
    if(state)return;
    let data;
    try{data=JSON.parse(await fs.readFile(indexPath(),'utf8'));}
    catch(error){
      if(error.code!=='ENOENT')throw new Error('作品索引无法读取，已保护原文件，请检查本机存储');
      data={version:1,folder:'',project:'',automatic:false,items:[]};
    }
    if(data?.version!==1||typeof data.folder!=='string'||!Array.isArray(data.items)||
       data.items.some(item=>!validId(item?.uid)||!item.record||!mediaName(item.name)||typeof item.directory!=='string')){
      throw new Error('作品索引异常，已停止写入，请检查本机存储');
    }
    state=data;
  }
  async function commit(changes){
    const next={...state,...changes};
    const file=indexPath(),tmp=file+'.'+randomUUID()+'.tmp';
    try{
      await fs.writeFile(tmp,JSON.stringify(next),{encoding:'utf8',flag:'wx',mode:0o600});
      await fs.rename(tmp,file);
    }catch{
      await fs.rm(tmp,{force:true}).catch(()=>{});
      throw new Error('作品索引写入失败，请检查本机剩余空间和权限');
    }
    state=next;
  }
  function lookup(uid){
    const item=state.items.find(i=>i.uid===uid);
    if(!item)throw new Error('作品不存在，请刷新后重试');
    return item;
  }
  function same(item,id,index){return item.sourceId===id&&item.index===index;}
  function markSaved(id,index){
    const record=getRecords().find(r=>r.id===id);
    if(!record||!Number.isInteger(index)||index<0||index>=record.files?.length)return false;
    if(!Array.isArray(record.savedIndices))record.savedIndices=[];
    if(record.savedIndices.includes(index))return false;
    record.savedIndices.push(index);
    return true;
  }
  async function saved(id,index){
    if(markSaved(id,index))await persistRecords();
  }
  function settings(){
    return {folder:state.folder,project:state.project,automatic:state.automatic===true,byDay:!!state.byDay,
      projects:[...new Set([state.project,...state.items.map(item=>item.project)].filter(Boolean))]};
  }
  function list(){
    return {...settings(),items:state.items.map(({uid,sourceId,index,name,savedAt,project,favorite,record})=>({
      uid,sourceId,index,name,savedAt,project,favorite,record:snapshot(record),url:'workbench-media://library/'+uid
    }))};
  }
  async function directory(folder){
    if(!folder||!path.isAbsolute(folder)||/^\\\\/.test(folder))throw new Error('请先选择本机保存文件夹');
    const real=await fs.realpath(folder).catch(()=>null);
    if(!real||/^\\\\/.test(real)||!(await fs.stat(real)).isDirectory())throw new Error('保存目录不可用，请重新选择本机文件夹');
    const temporary=await fs.realpath(files().media).catch(()=>path.resolve(files().media));
    const rel=path.relative(temporary,real);
    if(!rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)))throw new Error('请在临时文件夹以外选择保存位置');
    return real;
  }
  async function checkedFile(item){
    const base=await directory(item.directory);
    if(path.relative(item.directory,base)!==''||!mediaName(item.name))throw new Error('作品目录已更改');
    const file=path.join(base,item.name);
    const info=await fs.lstat(file).catch(()=>null);
    if(!info?.isFile()||info.isSymbolicLink())throw new Error('文件已移动、删除或暂时不可用，请检查原保存目录');
    return file;
  }
  async function chooseFolder(){
    const answer=await dialog.showOpenDialog(getWindow(),{title:'选择画境作品保存位置',properties:['openDirectory','createDirectory'],
      ...(state.folder?{defaultPath:state.folder}:{})});
    if(answer.canceled||!answer.filePaths?.[0])return false;
    requireLicense();
    const folder=await directory(answer.filePaths[0]);
    await commit({folder});
    return true;
  }
  function entry(record,index,file,favorite=false){
    return {uid:randomUUID(),sourceId:record.id,index,name:path.basename(file),directory:path.dirname(file),
      project:state.project,favorite,savedAt:Date.now(),record:snapshot(record)};
  }
  async function amend(uid,changes){
    const item=lookup(uid);
    await commit({items:state.items.map(i=>i===item?{...i,...changes}:i)});
  }
  async function archive(id,index,{favorite=false,saveAs=false,automatic=false}={}){
    const {record,file}=availableMedia(id,index);
    if(!mediaName(path.basename(file)))throw new Error('不支持保存此文件格式');
    const ext=path.extname(file).toLowerCase();
    const day=state.byDay?new Date().toLocaleDateString('sv-SE'):'';
    if(!saveAs){
      const known=state.items.filter(item=>same(item,id,index)&&(favorite||(item.directory===path.join(state.folder,day)&&item.project===state.project)));
      for(const item of known){
        if(!await checkedFile(item).catch(()=>null))continue;
        if(favorite&&!item.favorite)await amend(item.uid,{favorite:true});
        await saved(id,index);
        return true;
      }
    }
    const name=filename(record,index,ext,state.project);
    let dest;
    if(saveAs){
      const answer=await dialog.showSaveDialog(getWindow(),{title:'作品另存为',defaultPath:path.join(state.folder||'',name),
        filters:[{name:record.type==='video'?'视频':'图片',extensions:[ext.slice(1)]}]});
      if(answer.canceled||!answer.filePath)return false;
      const base=await directory(path.dirname(answer.filePath));
      const target=path.basename(answer.filePath);
      if(!mediaName(target)||path.extname(target).toLowerCase()!==ext)throw new Error('请保留原文件格式 '+ext);
      dest=path.join(base,target);
    }else{
      if(!state.folder&&(automatic||!await chooseFolder()))return false;
      let dir=await directory(state.folder);
      if(day){
        const sub=path.join(dir,day);
        await fs.mkdir(sub,{recursive:true});
        if(await directory(sub)!==sub)throw new Error('保存位置指向其他目录，请重新选择');
        dir=sub;
      }
      dest=path.join(dir,name);
    }
    requireLicense();
    const source=availableMedia(id,index);
    if(source.file!==file)throw new Error('作品已更改，请刷新后保存');
    try{
      await fs.copyFile(source.file,dest,fs.constants.COPYFILE_EXCL);
    }catch(error){
      if(error.code==='EEXIST')throw new Error('同名文件已存在，请另选文件名，原文件未覆盖');
      if(error.code==='ENOSPC')throw new Error('磁盘空间不足，请更换保存目录');
      throw new Error('保存失败，请检查文件是否过期、保存目录及写入权限');
    }
    try{await commit({items:[entry(record,index,dest,favorite),...state.items]});}
    catch{throw new Error('文件已保存至 '+dest+'，作品索引未能更新，请检查可用空间');}
    await saved(id,index);
    return true;
  }
  function saveResult(id,index){return queue(()=>archive(id,index));}
  async function autoSave(record){
    try{
      await queue(async()=>{
        if(!state.automatic||!state.folder||record.status!=='complete')return;
        for(let i=0;i<record.files.length;i++){
          if(!getRecords().includes(record))return;
          await archive(record.id,i,{automatic:true});
        }
      });
    }catch(error){
      emit('app:notice','自动保存未完成，请及时手动保存。'+error.message);
    }
  }
  // Called only by the main process after a batch export, never with a renderer-supplied path.
  async function indexBatch(copied){
    if(!copied?.length)return;
    try{
      await queue(async()=>{
        const additions=[];
        for(const {id,index,file} of copied){
          const record=getRecords().find(r=>r.id===id);
          if(!record||!mediaName(path.basename(file)))continue;
          const item=entry(record,index,file);
          item.directory=await directory(item.directory);
          await checkedFile(item);
          additions.push(item);
        }
        if(additions.length)await commit({items:[...additions,...state.items]});
      });
    }catch{emit('app:notice','已导出的文件仍保存在所选文件夹，部分作品未能加入索引');}
  }
  async function action(input){
    switch(input?.action){
      case 'list':return list();
      case 'settings':return settings();
      case 'choose':return await chooseFolder()?settings():null;
      case 'configure':{
        const automatic=input.automatic===true;
        if(automatic&&!state.folder&&!await chooseFolder())return null;
        if(automatic)await directory(state.folder);
        await commit({automatic,byDay:input.byDay===true,project:validProject(input.project)});
        return settings();
      }
      case 'favorite':return archive(input.id,input.index,{favorite:true});
      case 'saveAs':return archive(input.id,input.index,{saveAs:true});
      case 'star':await amend(input.uid,{favorite:input.value===true});return true;
      case 'classify':await amend(input.uid,{project:validProject(input.project)});return true;
      case 'remove':{
        const item=lookup(input.uid);
        const answer=await dialog.showMessageBox(getWindow(),{type:'question',title:'从我的作品移除',
          message:'从作品列表移除这条记录？',detail:'保留原文件，只移除本机的收藏和参数记录。',buttons:['取消','移除'],defaultId:0,cancelId:0});
        if(answer.response!==1)return false;
        requireLicense();
        await commit({items:state.items.filter(i=>i!==item)});
        return true;
      }
      case 'show':shell.showItemInFolder(await checkedFile(lookup(input.uid)));return true;
      case 'folder':{
        const error=await shell.openPath(await directory(state.folder));
        if(error)throw new Error('无法打开目录，请检查保存设置');
        return true;
      }
      case 'reference':{
        const item=lookup(input.uid);
        if(item.record.type!=='image')throw new Error('仅图片可作参考');
        const file=await checkedFile(item);
        if((await fs.stat(file)).size>32*1024*1024)throw new Error('图片过大，无法加入参考');
        const prepared=prepareGeneratedReference(item.name,await fs.readFile(file),nativeImage);
        requireLicense();
        return storeReferences([{name:prepared.name,bytes:prepared.buffer}]);
      }
      default:throw new Error('未知的作品操作');
    }
  }
  ipcMain.handle('library:action',(_,input)=>queue(()=>action(input)));

  async function serve(request,net){
    try{
      requireLicense();
      const url=new URL(request.url);
      const uid=url.pathname.slice(1);
      if(url.hostname!=='library'||!validId(uid))return new Response('Not found',{status:404});
      await load();
      const file=await checkedFile(lookup(uid));
      requireLicense();
      const range=request.headers.get('range');
      const headers=range&&/^bytes=\d*-\d*$/.test(range)?{Range:range}:{};
      return await net.fetch(pathToFileURL(file).toString(),{headers});
    }catch{return new Response('Not found',{status:404});}
  }
  return {markSaved,saveResult,indexBatch,autoSave,serve};
}
module.exports={createLibrary};
