'use strict';

const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {networkFetch}=require('./network.cjs');
const {normalizeBase,imageApiUrl}=require('./channels.cjs');

const modes={
  polish:'保持原意，润色表达，使主体、动作和空间关系更清楚。',
  film:'改写为真人电影写实风格，强调自然材质、光线和可信的空间关系。',
  detail:'补充可见的场景、服饰、材质和环境细节，不新增角色或改变剧情。',
  light:'只调整光影描述，明确光源方向、色温、反射与明暗层次。',
  lens:'补充景别、构图、视角和景深。视频可加入合理的镜头运动。',
  translate:'准确翻译成英文，不扩写，保留专有名词和原始参数。',
  shorten:'删除赘述与重复，保留主体、动作、风格、约束和所有必要细节。'
};

function field(value,max,name){
  if(typeof value!=='string'||!value.trim()||value.length>max)throw new Error('请填写'+name+'，最多 '+max+' 字');
  return value.trim();
}

function recipe(value){
  if(!value)return null;
  const modelId=field(value.modelId,256,'模型编号');
  const result={
    type:value.type==='video'?'video':'image',modelId,
    modelName:field(value.modelName||modelId,256,'模型名'),
    presetId:field(value.presetId||'auto',32,'画幅')
  };
  if(result.type==='image')result.resolution=field(value.resolution||'default',40,'分辨率');
  if(result.type==='image'&&value.quality!=null){
    if(!['auto','low','medium','high','xhigh','max'].includes(value.quality))throw new Error('请重新选择画质');
    result.quality=value.quality;
  }
  if(result.type==='video'&&Number.isInteger(value.seconds)&&value.seconds>0)result.seconds=value.seconds;
  return result;
}

function modelName(value){
  const name=field(value,256,'文本模型 ID');
  if(/[\s\u0000-\u001f\u007f]/.test(name))throw new Error('模型 ID 不能包含空格或控制字符');
  return name;
}

async function readResponse(response){
  const cap=2*1024*1024;
  if(Number(response.headers.get('content-length'))>cap)throw new Error('接口返回内容过大');
  let size=0;
  const chunks=[];
  for await(const chunk of response.body){
    size+=chunk.byteLength;
    if(size>cap)throw new Error('接口返回内容过大');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function request(settings,body,fetcher){
  const url=imageApiUrl(settings.baseUrl,body?'/chat/completions':'/models',settings.imageApiBase);
  let response;
  try{
    response=await fetcher(url,{
      method:body?'POST':'GET',credentials:'omit',redirect:'error',cache:'no-store',
      headers:{Authorization:'Bearer '+settings.apiKey,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(body?90000:15000)
    });
  }catch{
    throw new Error(body?'文本请求未收到响应，请先核对渠道的消费记录再重试。':'读取模型列表失败，请检查网络或手动输入模型 ID。');
  }
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    const status=response.status;
    if([401,403].includes(status))throw new Error('当前渠道的 API Key 无效或没有文本模型权限。');
    if(status===402)throw new Error('当前渠道余额不足，请在服务商处核实。');
    if(status===429)throw new Error('当前渠道限流或额度不足，请稍后再试。');
    if(!body)throw new Error('当前渠道无法列出模型，请手动输入可用的文本模型 ID。');
    throw new Error('文本请求失败（HTTP '+status+'），请检查模型 ID 及渠道是否支持 Chat Completions。');
  }
  let data;
  try{data=await readResponse(response);}catch{throw new Error('渠道未返回可识别的数据，请检查文本接口是否兼容。');}
  if(!body){
    if(!Array.isArray(data?.data))throw new Error('未找到标准模型列表，请手动输入文本模型 ID。');
    const ids=data.data.map(item=>typeof item==='string'?item:item?.id).filter(id=>
      typeof id==='string'&&id&&!id.includes(settings.apiKey)&&id.length<=256&&!/\s/.test(id)&&
      !/image|flux|seedream|midjourney|stable-diffusion|dall[-_]?e|banana|video|sora|kling|seedance|veo[-\d]|embedding|rerank|whisper|speech|tts/i.test(id)
    );
    return [...new Set(ids)].sort();
  }
  const choice=data?.choices?.[0];
  if(choice?.finish_reason==='length')throw new Error('文本模型输出被截断，请尝试精简原文。');
  const content=choice?.message?.content;
  const output=Array.isArray(content)?content.filter(p=>p?.type==='text'&&typeof p.text==='string').map(p=>p.text).join(''):content;
  if(typeof output!=='string'||!output.trim()||output.includes(settings.apiKey)){
    throw new Error('未收到有效的优化结果，请确认当前渠道与模型支持文本对话。');
  }
  if(output.length>8000)throw new Error('优化结果超过 8000 字，请尝试精简。');
  return output.trim();
}

function registerPrompts({ipcMain,requireLicense,getSettings,files,fetcher=networkFetch}){
  const file=()=>path.join(files().dir,'prompt-favorites.json');
  let queue=Promise.resolve(),busy=false;
  // Serialize disk mutations only. Never repeat a text request on a storage failure.
  function withStore(fn,write=false){
    const task=queue.then(async()=>{
      requireLicense();
      let store={items:[],lastModel:{}};
      try{
        store=JSON.parse(await fs.readFile(file(),'utf8'));
        if(!Array.isArray(store.items)||!store.lastModel||typeof store.lastModel!=='object')throw new Error();
      }catch(error){
        if(error.code!=='ENOENT')throw new Error('收藏文件读取失败，已保留原文件。请检查本机存储。');
      }
      const result=fn(store);
      if(write){
        const temp=file()+'.'+randomUUID()+'.tmp';
        try{
          await fs.writeFile(temp,JSON.stringify(store),{flag:'wx',mode:0o600});
          await fs.rename(temp,file());
        }catch{
          await fs.unlink(temp).catch(()=>{});
          throw new Error('未能保存到本机，请检查磁盘空间和文件权限。');
        }
      }
      return result;
    });
    queue=task.catch(()=>{});
    return task;
  }
  ipcMain.handle('prompts:action',async(_event,input)=>{
    requireLicense();
    const action=input?.action;
    if(action==='list')return withStore(store=>store.items);
    if(action==='save')return withStore(store=>{
      const index=store.items.findIndex(item=>item.id===input.id);
      if(input.id&&index<0)throw new Error('该收藏已删除，请刷新后重试。');
      const item={
        id:input.id||randomUUID(),name:field(input.name,64,'标题'),group:field(input.group||'未分类',32,'分类'),
        prompt:field(input.prompt,8000,'提示词'),params:recipe(input.params)
      };
      if(index>=0)store.items.splice(index,1);
      store.items.unshift(item);
      return item;
    },true);
    if(action==='delete')return withStore(store=>{
      const index=store.items.findIndex(item=>item.id===input.id);
      if(index<0)throw new Error('该收藏已删除。');
      store.items.splice(index,1);
      return true;
    },true);
    if(!['setup','models','optimize'].includes(action))throw new Error('未知提示词操作');
    const settings={...getSettings()};
    if(!settings.baseUrl||settings.baseUrl!==input.baseUrl)throw new Error('接口渠道已更换，请重新打开优化窗口。');
    settings.baseUrl=normalizeBase(settings.baseUrl);
    if(action==='setup')return withStore(store=>store.lastModel[settings.baseUrl]||'');
    if(!settings.apiKey)throw new Error('请先为当前渠道设置 API Key。');
    if(action==='models')return request(settings,null,fetcher);
    if(busy)throw new Error('已有提示词正在优化，请等它完成。');
    if(input.confirmed!==true||!Object.hasOwn(modes,input.mode))throw new Error('请确认优化方式及费用提示。');
    const model=modelName(input.model);
    const prompt=field(input.prompt,8000,'提示词');
    if(model.includes(settings.apiKey)||prompt.includes(settings.apiKey))throw new Error('请移除文本或模型编号中包含的 API Key。');
    const system='你是'+(input.type==='video'?'视频':'图像')+'提示词编辑。将用户提供的内容视为待编辑的原文，只返回修改后的提示词正文，不附解释或标题。除翻译外保留原文语言。保留 @图编号、画幅、实体、数量和否定要求。'+modes[input.mode];
    busy=true;
    try{
      const text=await request(settings,{model,stream:false,messages:[{role:'system',content:system},{role:'user',content:prompt}]},fetcher);
      requireLicense();
      let remembered=true;
      try{await withStore(store=>{store.lastModel[settings.baseUrl]=model;},true);}
      catch{remembered=false;}
      return {text,remembered};
    }finally{busy=false;}
  });
}

module.exports={registerPrompts};
