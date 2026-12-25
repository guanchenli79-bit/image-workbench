'use strict';
const {Blob}=require('node:buffer');
const {networkFetch}=require('./network.cjs');
const {MAX_REFERENCE_BYTES,MAX_REFERENCES}=require('./references.cjs');

const ROOT='https://api.openai.com';
const LIMIT=32*1024*1024;
const MAX_JSON=Math.ceil(LIMIT/3)*4+1024*1024;
const EXTENSIONS=new Map([['image/png','png'],['image/jpeg','jpg'],['image/webp','webp']]);
const STANDARD=['auto','low','medium','high'];
const EXTRA=[...STANDARD,'xhigh','max'];

function dimensions(model,size){
  if(size==='auto')return;
  if(!/^\d{1,4}x\d{1,4}$/.test(size))throw new Error('请选择当前模型支持的图像尺寸');
  if(/^gpt-image-1/.test(model)){
    if(!['1024x1024','1536x1024','1024x1536'].includes(size))throw new Error('该模型仅支持 1024×1024、1536×1024 或 1024×1536');
    return;
  }
  const [w,h]=size.split('x').map(Number);
  if(w%16||h%16||Math.max(w,h)>3840||Math.max(w,h)>3*Math.min(w,h)||w*h<655360||w*h>8294400)
    throw new Error('该画幅与分辨率组合不受支持，请调整尺寸');
}

function prepare(settings,input,model,sizing,refs){
  // Credentials may go only to the first-party Images endpoints, regardless of a saved imageApiBase.
  if(![ROOT,ROOT+'/',ROOT+'/v1',ROOT+'/v1/'].includes(settings.baseUrl))
    throw new Error('接口地址与所选图像渠道不匹配，请重新选择渠道三');
  if(!settings.apiKey||!/^[\x21-\x7e]+$/.test(settings.apiKey))throw new Error('请检查渠道三的 API Key');
  const id=model.id;
  if(!/^gpt-image-(?:1(?:\.5|-mini)?|2(?:\.[56]-(?:flare|sunburst))?)(?:-\d{4}-\d{2}-\d{2})?$/.test(id))
    throw new Error('渠道三不支持此模型，请同步模型列表');
  if(typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>8000)
    throw new Error('请填写 1 到 8000 字的提示词');
  const quality=input.quality??'auto';
  const options=/^gpt-image-2\.[56]-/.test(id)?EXTRA:STANDARD;
  if(!options.includes(quality)||!model.qualities?.includes(quality))throw new Error('该模型不支持所选质量等级，请重新选择');
  dimensions(id,sizing.size);
  const params={model:id,prompt:input.prompt.trim(),size:sizing.size,quality,n:1,output_format:'png'};
  const limit=Math.min(16,MAX_REFERENCES,model.maxRefs??MAX_REFERENCES);
  if(!Array.isArray(refs)||refs.length>limit)throw new Error('此模型最多支持 '+limit+' 张参考图');
  if(!refs.length)return {url:ROOT+'/v1/images/generations',body:JSON.stringify(params)};
  const body=new FormData();
  for(const [key,value] of Object.entries(params))body.append(key,String(value));
  for(const [i,ref] of refs.entries()){
    const ext=EXTENSIONS.get(ref?.mime);
    if(!ext||!ref.buffer?.length||ref.buffer.length>MAX_REFERENCE_BYTES)
      throw new Error('请检查第 '+(i+1)+' 张参考图，仅支持 10 MB 以内的 PNG、JPEG、WebP');
    // Use anonymous filenames and preserve the user's reference order, including the primary image.
    body.append(refs.length===1?'image':'image[]',new Blob([ref.buffer],{type:ref.mime}),'ref-'+(i+1)+'.'+ext);
  }
  return {url:ROOT+'/v1/images/edits',body};
}

function message(status,error){
  const detail=[error?.code,error?.type,error?.message].join(' ');
  if(status===401||/invalid_api_key/.test(detail))return '渠道三的 API Key 无效或已失效，请核对密钥与项目';
  if(/organization.*verif|verif.*organization/i.test(detail))return '该模型需要验证组织，请在 API 平台完成组织验证后再使用';
  if(status===402||/insufficient_quota|billing_hard_limit|billing_not_active|quota exceeded/i.test(detail))
    return '渠道三的 API 额度不足或尚未开通计费，请在 API 平台检查余额及项目限额';
  if(/moderation_blocked|content_policy_violation|safety system/i.test(detail))return '渠道安全检查未通过，请调整提示词或参考图';
  if(/model_not_found|model_not_supported/i.test(detail))return '该项目无此模型权限或模型已停用，请同步后选择其他模型';
  if(status===403)return '当前项目没有图像调用权限，请检查模型访问权限和组织验证状态';
  if(status===429)return '当前请求过于频繁或超过渠道限额，请降低并发数并检查配额';
  if(status===413)return '上传内容过大，请减少参考图或缩小单张文件';
  if(status>=500)return '渠道三服务暂时异常，请先核对调用记录，避免重复生成';
  if(status===404)return '图像接口或所选模型不可用，请检查渠道模型列表';
  if(status===400||status===422){
    if(error?.param==='quality')return '渠道不支持该质量档，请选择自动或更低的质量等级';
    if(error?.param==='size')return '渠道不支持该尺寸，请检查画幅和分辨率';
    if(/^image/.test(error?.param||''))return '渠道无法读取参考图，请核对文件格式、大小与数量';
    return '图像请求参数未通过校验，请检查模型、尺寸、质量与参考图';
  }
  return '渠道三返回异常，未能获得图片，请核对调用记录';
}

async function parse(response){
  const limit=response.ok?MAX_JSON:64*1024;
  const tooLarge=()=>new Error('图片响应超过本机缓存上限，请核对本次调用记录');
  if(Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel().catch(()=>{});
    throw tooLarge();
  }
  let length=0;
  const chunks=[];
  if(response.body){
    for await(const chunk of response.body){
      length+=chunk.byteLength;
      if(length>limit)throw tooLarge();
      chunks.push(chunk);
    }
  }
  let data;
  try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
  if(!response.ok||data?.error){
    // Never pass server-provided text to persistent history. API errors may include key fragments.
    throw new Error(message(response.status,data?.error)+'（HTTP '+response.status+'）');
  }
  const b64=data?.data?.[0]?.b64_json;
  if(typeof b64!=='string'||!b64||b64.length>Math.ceil(LIMIT/3)*4||b64.length%4===1||
      /[^A-Za-z0-9+/=]/.test(b64)||/=/.test(b64.slice(0,-2))||Buffer.byteLength(b64,'base64')>LIMIT||
      !Buffer.from(b64.slice(0,12),'base64').subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    throw new Error('渠道三未返回有效的 PNG 图片，请先检查本次调用记录再决定是否重试');
  return {kind:'complete',items:[{b64,mime:'image/png'}]};
}

async function generateOfficialImage(settings,input,model,sizing,references=[],fetcher=networkFetch){
  const {url,body:payload}=prepare(settings,input,model,sizing,references);
  const headers={Authorization:'Bearer '+settings.apiKey,Accept:'application/json'};
  let body=payload;
  if(typeof payload==='string')headers['Content-Type']='application/json';
  else {
    // Electron and the proxy fallback use different FormData implementations.
    // Encode once, so both transports get the same multipart boundary and bytes.
    const request=new Request(url,{method:'POST',body:payload});
    headers['Content-Type']=request.headers.get('content-type');
    body=new Uint8Array(await request.arrayBuffer());
  }
  let response;
  try{
    response=await fetcher(url,{method:'POST',headers,body,credentials:'omit',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(600000)});
  }catch{
    throw new Error('渠道三连接中断或请求超时，请核对调用记录再决定是否重试');
  }
  return parse(response);
}

module.exports={generateOfficialImage};
