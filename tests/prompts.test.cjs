'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {registerPrompts}=require('../src/prompts.cjs');

const baseUrl='https://example.invalid/openai';
const apiKey='dummy-test-credential';
const idea={action:'optimize',baseUrl,type:'image',prompt:'保留 @图1 钴蓝色海水',mode:'film',model:'text-small',confirmed:true};

async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'huajing-prompt-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const state={settings:{baseUrl,apiKey},requests:[],licensed:true};
  let handle;
  registerPrompts({
    ipcMain:{handle:(channel,fn)=>{assert.equal(channel,'prompts:action');handle=fn;}},
    requireLicense(){if(!state.licensed)throw new Error('请先登录');},
    getSettings:()=>state.settings,files:()=>({dir}),
    async fetcher(url,options){
      state.requests.push({url,options});
      if(!state.respond)throw new Error('Request was not expected');
      return state.respond(url,options);
    }
  });
  state.call=payload=>handle(null,payload);
  state.file=path.join(dir,'prompt-favorites.json');
  return state;
}

test('收藏保存、编辑、删除和并发写入，不持久化图片、密钥或未选择的参数',async t=>{
  const f=await fixture(t);
  const input={action:'save',name:'人物',prompt:'写实人物',group:'主角',apiKey,references:['photo']};
  const params={type:'image',modelId:'image-test',presetId:'9:16',resolution:'2K',apiKey,referenceIds:['private-2']};
  const [a,b]=await Promise.all([f.call(input),f.call({...input,name:'场景',params})]);
  assert.notEqual(a.id,b.id);
  assert.equal(a.params,null);
  assert.equal(b.params.resolution,'2K');
  assert.equal((await f.call({action:'list'})).length,2);
  await f.call({...input,id:a.id,name:'航海员'});
  await f.call({action:'delete',id:b.id});
  const items=await f.call({action:'list'});
  assert.equal(items.length,1);
  assert.equal(items[0].name,'航海员');
  assert.doesNotMatch(await fs.readFile(f.file,'utf8'),/credential|photo|private-2|apiKey/);
  await assert.rejects(f.call({...input,prompt:' '.repeat(3)}),/提示词/);
  await assert.rejects(f.call({...input,prompt:'文'.repeat(8001)}),/8000/);
  assert.equal(f.requests.length,0);
  f.licensed=false;
  await assert.rejects(f.call({action:'list'}),/登录/);
});

test('仅在用户确认后调用当前渠道，文本优化不发送参考图，成功后分渠道记忆模型',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.call({...idea,confirmed:false}),/确认/);
  await assert.rejects(f.call({...idea,baseUrl:'https://other.invalid'}),/更换/);
  await assert.rejects(f.call({...idea,mode:'constructor'}),/确认/);
  assert.equal(f.requests.length,0);
  f.respond=()=>Response.json({choices:[{message:{content:'清晰的海面'}}]});
  assert.equal((await f.call({...idea,references:['private-photo']})).text,'清晰的海面');
  const {url,options}=f.requests[0];
  assert.equal(url,baseUrl+'/v1/chat/completions');
  assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer '+apiKey);
  assert.doesNotMatch(options.body,/private-photo|credential/);
  assert.equal(JSON.parse(options.body).messages[1].content,idea.prompt);
  assert.equal(await f.call({action:'setup',baseUrl}),idea.model);
  const ark='https://ark.cn-beijing.volces.com/api/v3';
  f.settings.baseUrl=ark;
  assert.equal(await f.call({action:'setup',baseUrl:ark}),'');
  await f.call({...idea,baseUrl:ark});
  assert.equal(f.requests[1].url,ark+'/chat/completions');
  assert.doesNotMatch(await fs.readFile(f.file,'utf8'),/credential|清晰的海面/);
});

test('文本模型目录过滤非文本模型；接口异常不重提、不回显凭据',async t=>{
  const f=await fixture(t);
  f.respond=()=>Response.json({data:[{id:'text-small'},{id:'seedream-5'},'text-small','gpt-image-2',apiKey]});
  assert.deepEqual(await f.call({action:'models',baseUrl}),['text-small']);
  assert.equal(f.requests[0].url,baseUrl+'/v1/models');
  f.respond=()=>Response.json({error:{message:apiKey}},{status:403});
  await assert.rejects(f.call(idea),e=>!e.message.includes(apiKey)&&e.message.includes('权限'));
  f.respond=()=>{throw new Error(apiKey);};
  await assert.rejects(f.call(idea),e=>!e.message.includes(apiKey)&&e.message.includes('核对'));
  assert.equal(f.requests.length,3);
  assert.equal(await f.call({action:'setup',baseUrl}),'');
});

test('提示词优化禁止并发重复请求，拒绝覆盖损坏的收藏文件',async t=>{
  const f=await fixture(t);
  let resolve;
  f.respond=()=>new Promise(yes=>{resolve=yes;});
  const first=f.call(idea);
  await assert.rejects(f.call(idea),/正在优化/);
  await fs.writeFile(f.file,'corrupt');
  resolve(Response.json({choices:[{message:{content:'优化结果'}}]}));
  assert.deepEqual(await first,{text:'优化结果',remembered:false});
  assert.equal(f.requests.length,1);
  assert.equal(await fs.readFile(f.file,'utf8'),'corrupt');
});
