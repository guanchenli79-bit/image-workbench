'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generateOfficialImage}=require('../src/openai-request.cjs');
const {generateImage}=require('../src/api.cjs');

const baseUrl='https://api.openai.com';
const settings={apiKey:'mock-credential-not-for-network',baseUrl,imageApiBase:'https://example.invalid/v1'};
const model={id:'gpt-image-2.5-sunburst',adapter:'openai-official',maxRefs:10,qualities:['auto','low','medium','high','xhigh','max']};
const input={prompt:'晨光',quality:'xhigh'};
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9khz4AAAAASUVORK5CYII=';
const ref={name:'本机私密文件.png',mime:'image/png',buffer:Buffer.from(png,'base64')};
const size={size:'1024x1024'};
const complete=()=>Response.json({data:[{b64_json:png}],output_format:'png'});

test('渠道三文生图只请求官方 Images API，按型号传原始尺寸和质量，不走中转',async()=>{
  const ids=['gpt-image-1','gpt-image-1-mini','gpt-image-1.5','gpt-image-2','gpt-image-2.5-sunburst','gpt-image-2.5-flare','gpt-image-2.6-flare'];
  for(const id of ids){
    const modern=id.includes('flare')||id.includes('sunburst');
    const quality=modern?'max':'high';
    const pixels=modern?'3840x2160':'1536x1024';
    const calls=[];
    const result=await generateOfficialImage({...settings,baseUrl:baseUrl+'/v1/'},{...input,quality},{...model,id},{size:pixels},[],async(url,options)=>{
      calls.push({url,options});
      return complete();
    });
    assert.equal(calls.length,1);
    const [{url,options}]=calls;
    assert.equal(url,baseUrl+'/v1/images/generations');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.headers.Authorization,'Bearer '+settings.apiKey);
    assert.equal(options.headers['Content-Type'],'application/json');
    assert.deepEqual(JSON.parse(options.body),{model:id,prompt:'晨光',quality,size:pixels,n:1,output_format:'png'});
    assert.deepEqual(result,{kind:'complete',items:[{mime:'image/png',b64:png}]});
  }
});

test('渠道三单图和多图编辑直接提交 multipart 原始字节，保序且不外传文件名',async()=>{
  for(const refs of [[ref],[ref,{name:'other.jpg',mime:'image/jpeg',buffer:Buffer.from([255,216,255,217])},ref]]){
    let query;
    await generateOfficialImage(settings,input,model,size,refs,async(url,options)=>{query={url,options};return complete();});
    const {url,options}=query;
    assert.equal(url,baseUrl+'/v1/images/edits');
    assert.equal(options.method,'POST');
    assert.match(options.headers['Content-Type'],/^multipart\/form-data; boundary=/);
    const direct=new (require('undici').Request)(url,options);
    const desktop=new Request(url,options);
    assert.deepEqual(await direct.arrayBuffer(),await desktop.clone().arrayBuffer());
    const form=await desktop.formData();
    const files=form.getAll(refs.length===1?'image':'image[]');
    assert.equal(files.length,refs.length);
    for(const [index,item] of refs.entries()){
      assert.equal(files[index].type,item.mime);
      assert.notEqual(files[index].name,item.name);
      assert.deepEqual(Buffer.from(await files[index].arrayBuffer()),item.buffer);
    }
    assert.equal(form.get('model'),model.id);
    assert.equal(form.get('quality'),'xhigh');
    assert.equal(form.get('size'),'1024x1024');
    assert.equal(form.get('prompt'),'晨光');
    assert.equal(form.has('response_format'),false);
    assert.equal(form.has('input_fidelity'),false);
  }
});

test('渠道三地址、引用数量、旧模型质量和非标准尺寸在发出请求前拦截',async()=>{
  let sent=0;
  const fetcher=async()=>{sent++;return complete();};
  for(const url of ['http://api.openai.com','https://example.invalid','https://api.openai.com/redirect','https://api.openai.com.example.invalid']){
    await assert.rejects(generateOfficialImage({...settings,baseUrl:url},input,model,size,[],fetcher),/地址/);
  }
  // Confirm the real dispatcher blocks cross-endpoint use without any live request.
  await assert.rejects(generateImage({...settings,baseUrl:'https://example.invalid'},input,model,size,[ref]),/地址/);
  await assert.rejects(generateOfficialImage(settings,input,{...model,id:'gpt-image-2'},size,[],fetcher),/质量/);
  await assert.rejects(generateOfficialImage(settings,input,{...model,qualities:['auto']},size,[],fetcher),/质量/);
  await assert.rejects(generateOfficialImage(settings,input,{...model,id:'gpt-image-2-vip'},size,[],fetcher),/模型/);
  await assert.rejects(generateOfficialImage(settings,{prompt:'test'},{...model,id:'gpt-image-1'},{size:'2048x2048'},[],fetcher),/1024/);
  for(const size of ['5000x1000','1000x1000','1024x512','2048x512','3840x3840','3840×2160']){
    await assert.rejects(generateOfficialImage(settings,input,model,{size},[],fetcher),/尺寸|分辨率/);
  }
  await assert.rejects(generateOfficialImage(settings,input,model,size,Array(11).fill(ref),fetcher),/参考图/);
  await assert.rejects(generateOfficialImage(settings,input,model,size,[{...ref,mime:'text/html'}],fetcher),/参考图/);
  assert.equal(sent,0);
});

test('渠道三计费、组织验证、安全及权限错误不暴露密钥，不重发，不接受外部下载链接',async()=>{
  for(const [status,code,message] of [
    [401,'invalid_api_key','密钥'],[403,'verification','组织'],[429,'insufficient_quota','额度'],
    [429,'rate_limit_exceeded','频繁'],[400,'content_policy_violation','安全'],[404,'model_not_found','模型']
  ]){
    let sent=0;
    await assert.rejects(generateOfficialImage(settings,input,model,size,[],async()=>{
      sent++;
      return Response.json({error:{code,message:settings.apiKey}},{status});
    }),e=>e.message.includes(message)&&!e.message.includes(settings.apiKey));
    assert.equal(sent,1);
  }
  for(const data of [{data:[{url:'https://example.invalid/media'}]},{data:[{b64_json:'PGh0bWw+'}]},{data:[]}]){
    await assert.rejects(generateOfficialImage(settings,input,model,size,[],async()=>Response.json(data)),/有效/);
  }
  await assert.rejects(generateOfficialImage(settings,input,model,size,[],async()=>{throw Error(settings.apiKey);}),e=>e.message.includes('记录')&&!e.message.includes(settings.apiKey));
});
