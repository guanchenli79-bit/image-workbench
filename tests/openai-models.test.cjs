'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {CHANNELS,requestBase,normalizeBase,channelFor,providerFor}=require('../src/channels.cjs');
const {syncImageModels,imageListFromModels}=require('../src/providers.cjs');
const {officialSpec,officialSize,officialQuality,officialCatalog}=require('../src/openai-models.cjs');
const {resolveSize}=require('../src/sizing.cjs');

const base='https://api.openai.com';
const key='mock-only-non-live-key';
const credentials={baseUrl:base+'/v1',apiKey:key};
const directory=ids=>({object:'list',data:ids.map(id=>({id,object:'model',owned_by:'openai'}))});

test('渠道三始终指向官方 HTTPS，复用原有 /v1 自定义配置，不接受错误域名、端口或前缀',()=>{
  assert.deepEqual(CHANNELS.map(c=>[c.id,c.label]),[['one','渠道一'],['two','渠道二'],['three','渠道三']]);
  assert.equal(requestBase({channelId:'three',baseUrl:'https://example.invalid'}),base);
  for(const value of [base,base+'/',base+'/v1/',base+'/v1/models',base+'/v1/images/generations',base+'/v1/images/edits']){
    const canonical=normalizeBase(value);
    assert.equal(canonical,base);
    assert.equal(channelFor(canonical).id,'three');
    assert.equal(providerFor(canonical),'openai');
    assert.equal(requestBase({channelId:'custom',baseUrl:value}),base);
  }
  for(const bad of ['http://api.openai.com',base+':8443/v1',base+'/proxy/v1',base+'/v2',base+'/v1/foo',base+'?api_key=secret',base+'#frag','https://user:pass@api.openai.com/v1'])
    assert.throws(()=>normalizeBase(bad));
  for(const relay of ['https://api.openai.com.example.invalid','https://sub.api.openai.com','https://api-openai.com']){
    assert.equal(providerFor(relay),'openai-compatible');
    assert.equal(channelFor(relay),undefined);
  }
  assert.equal(requestBase({channelId:'one'}),'https://grsaiapi.com');
  assert.equal(requestBase({channelId:'two'}),'https://ark.cn-beijing.volces.com/api/v3');
});

test('渠道三模型同步仅发一次官方 GET，忽略外部目录覆盖，按账号返回范围去重分类，快照保留',async()=>{
  const requests=[];
  const ids=['gpt-image-1-mini','gpt-image-2.5-flare-2026-08-01','gpt-image-2.5-flare','gpt-image-2','gpt-image-2',
    'gpt-image-2-vip','gpt-image-unknown','chatgpt-image-latest','dall-e-3','text-model','video-model','relay/gpt-image-2'];
  const result=await syncImageModels({...credentials,modelsPath:'/fake/models',imageApiBase:'https://relay.invalid'},async(url,options)=>{
    requests.push({url,options});
    return Response.json(directory(ids));
  });
  assert.equal(requests.length,1);
  const [{url,options}]=requests;
  assert.equal(url,base+'/v1/models');
  assert.equal(options.method||'GET','GET');
  assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer '+key);
  assert.equal(options.body,undefined);
  assert.ok(!JSON.stringify(result).includes(key));
  assert.equal(result.provider,'openai');
  assert.equal(result.authVerified,true);
  assert.deepEqual(result.models.map(m=>m.id),['gpt-image-2.5-flare','gpt-image-2','gpt-image-1-mini','gpt-image-2.5-flare-2026-08-01']);
  assert.match(result.models.at(-1).label,/2026-08-01/);
  assert.ok(result.models.every(m=>m.adapter==='openai-official'&&m.refs&&m.maxRefs===10));
  assert.deepEqual(new Set(result.unsupportedModels),new Set(['gpt-image-2-vip','gpt-image-unknown','chatgpt-image-latest','dall-e-3']));
  assert.equal(result.unsupportedCount,4);
  assert.deepEqual(imageListFromModels(directory(['text-model']),'openai').models,[]);
  assert.deepEqual(officialCatalog([]),[]);
});

test('密钥缺失、非预期网关、拒绝访问或无效响应均不探测其他路径，不显示返回的密钥片段',async()=>{
  let hits=0;
  const noCall=async()=>{hits++;throw Error('Unexpected request');};
  await assert.rejects(syncImageModels({...credentials,apiKey:''},noCall),/Key/);
  await assert.rejects(syncImageModels({...credentials,baseUrl:base+'/gateway/v1'},noCall));
  await assert.rejects(syncImageModels({...credentials,apiKey:key+'\r\nX: secret'},noCall),error=>!error.message.includes(key));
  await assert.rejects(syncImageModels(credentials,async()=>{throw Error('Bad header '+key);}),error=>!error.message.includes(key));
  assert.equal(hits,0);
  for(const status of [401,403,404,429,500,200]){
    let count=0;
    const sync=syncImageModels(credentials,async(url)=>{
      assert.equal(url,base+'/v1/models');
      count++;
      return Response.json({error:{message:'Do not echo '+key}},{status});
    });
    await assert.rejects(sync,error=>!error.message.includes(key));
    assert.equal(count,1);
  }
});

test('兼容渠道不套用官方规则，保留自定义路径及原有模型协议',async()=>{
  const relay='https://api.openai.com.example.invalid/proxy/v1';
  const result=await syncImageModels({baseUrl:relay,apiKey:'relay-only'},async(url,options)=>{
    assert.equal(url,relay+'/models');
    assert.equal(options.headers.Authorization,'Bearer relay-only');
    return Response.json(directory(['gpt-image-1.5','gpt-image-2.5-flare']));
  });
  assert.equal(result.provider,'openai-compatible');
  assert.equal(result.imageApiBase,relay);
  assert.deepEqual(result.models.map(m=>m.adapter),['legacy-images']);
  assert.equal(officialQuality(result.models[0],'max'),undefined);
  assert.equal(imageListFromModels(directory(['gpt-image-2-vip']),'geeknow').models[0].adapter,'images');
});

test('GPT Image 2 系列 13 种比例 × 3 个档位保持精确比例、16 像素步长和官方总像素上限',()=>{
  const ratios=['1:1','16:9','9:16','4:3','3:4','3:2','2:3','5:4','4:5','21:9','9:21','2:1','1:2'];
  for(const id of ['gpt-image-2','gpt-image-2.5-flare','gpt-image-2.5-sunburst','gpt-image-2.6-flare','gpt-image-2.6-sunburst','gpt-image-2.5-flare-2026-08-01']){
    const model=officialSpec(id);
    assert.deepEqual(new Set(model.ratios),new Set(ratios));
    assert.deepEqual(model.resolutions,['1K','2K','4K']);
    assert.equal(model.defaultResolution,'1K');
    assert.equal(officialQuality(model),'auto');
    if(id==='gpt-image-2'){
      assert.deepEqual(model.qualities,['auto','low','medium','high']);
      assert.throws(()=>officialQuality(model,'xhigh'));
    }else{
      assert.deepEqual(model.qualities,['auto','low','medium','high','xhigh','max']);
      assert.equal(officialQuality(model,'max'),'max');
    }
    for(const ratio of ratios){
      let previousPixels=0;
      for(const tier of model.resolutions){
        const result=resolveSize(model,ratio,'',null,tier);
        const [a,b]=ratio.split(':').map(Number);
        const [w,h]=result.size.split('x').map(Number);
        const trace=[id,ratio,tier,result.size].join(' ');
        assert.equal(result.ratio,ratio,trace);
        assert.equal(result.size,officialSize(id,tier,ratio),trace);
        assert.equal(w*b,h*a,trace);
        assert.ok(w%16===0&&h%16===0,trace);
        assert.ok(Math.max(w,h)<=3840&&Math.max(w,h)<=3*Math.min(w,h),trace);
        assert.ok(w*h>=655360&&w*h<=8294400&&w*h>previousPixels,trace);
        previousPixels=w*h;
      }
    }
    assert.equal(officialSize(id,'4K','1:1'),'2880x2880');
    assert.equal(officialSize(id,'4K','16:9'),'3840x2160');
    assert.equal(resolveSize(model,'auto','横屏',{width:1080,height:1920},'4K').size,'2160x3840');
    assert.throws(()=>resolveSize(model,'1:1','',null,'8K'));
    assert.throws(()=>officialSize(id,'2K','10:1'));
  }
});

test('GPT Image 1 系列与日期版本仅使用三种推荐尺寸和四档质量，拒绝其他型号',()=>{
  const expected={'1:1':'1024x1024','3:2':'1536x1024','2:3':'1024x1536'};
  for(const id of ['gpt-image-1','gpt-image-1-mini','gpt-image-1.5','gpt-image-1.5-2025-12-16']){
    const model=officialSpec(id);
    assert.deepEqual(model.resolutions,['default']);
    assert.deepEqual(model.ratios,Object.keys(expected));
    assert.deepEqual(model.qualities,['auto','low','medium','high']);
    assert.throws(()=>officialQuality(model,'max'));
    for(const [ratio,size] of Object.entries(expected))assert.equal(resolveSize(model,ratio).size,size);
    assert.throws(()=>officialSize(id,'default','16:9'));
    assert.throws(()=>officialSize(id,'4K','1:1'));
  }
  for(const bad of ['gpt-image-2-vip','gpt-image-2.5','gpt-image-1.5-test','dall-e-3','fake/gpt-image-2','gpt-image-2-20261231',null])
    assert.equal(officialSpec(bad),null);
});
