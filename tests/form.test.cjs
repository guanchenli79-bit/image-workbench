'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const form=require('../src/renderer/form.js');
const {resolveRecordParams,qualityForModel,qualityLabel,isLargeImageSize,largeImageHint}=require('../src/renderer/record-params.js');
const {imageModels,videoModels}=require('../src/catalog.cjs');
const {autoRatio,promptRatio,resolveSize}=require('../src/sizing.cjs');

test('图序变化后 @ 引用仍指向同一张图，同图多次引用不改变上传次序',()=>{
  const before=[{id:'a'},{id:'b'},{id:'c'}];
  const after=[before[2],before[0],before[1]];
  const input='@图1 是主角，@参考图3 的天空，@图片1 的姿态。';
  const moved=form.remapMentions(input,before,after);
  assert.equal(moved,'@图2 是主角，@图1 的天空，@图2 的姿态。');
  assert.equal(form.mentionsToPrompt(moved,3),'第2张参考图 是主角，第1张参考图 的天空，第2张参考图 的姿态。');
  assert.equal(form.mentionsToPrompt('主角 @图10 / @图1',10),'主角 第10张参考图 / 第1张参考图');
  assert.equal(form.mentionsToPrompt('a@example.com  保留\n@文字',0),'a@example.com  保留\n@文字');
});
test('删除、过期和错误编号均不会静默引用到另一张图',()=>{
  const refs=[{id:'a'},{id:'b'}];
  const text=form.remapMentions('背景@图1，人物@图2',refs,refs.slice(1));
  assert.equal(text,'背景@缺失图1，人物@图1');
  const model=imageModels[0];
  const input={modelId:model.id,type:'image',presetId:'auto',referenceIds:['b'],resolutionId:'1K'};
  for(const prompt of [text,'@图2','@图0','@图10']){
    assert.throws(()=>form.validateInput({...input,prompt:form.mentionsToPrompt(prompt,1)},model),/图片缺失/);
  }
  assert.doesNotThrow(()=>form.validateInput({...input,prompt:form.mentionsToPrompt('@图1',1)},model));
});
test('校验参考图限制、模型画幅和分辨率、视频时长',()=>{
  const model={...imageModels[0],maxRefs:2,requiredRefs:true};
  const input={prompt:'白云',modelId:model.id,type:'image',presetId:'16:9',resolutionId:'1K',referenceIds:['a']};
  assert.doesNotThrow(()=>form.validateInput(input,model));
  assert.throws(()=>form.validateInput({...input,referenceIds:[]},model),/需要参考图/);
  assert.throws(()=>form.validateInput({...input,referenceIds:['a','b','c']},model),/最多支持 2/);
  assert.throws(()=>form.validateInput(input,{...model,refs:false}),/不支持参考图/);
  assert.throws(()=>form.validateInput({...input,presetId:'1:3'},model),/画幅/);
  assert.throws(()=>form.validateInput({...input,resolutionId:'8K'},model),/分辨率/);
  assert.equal(form.referenceLimit({...model,maxRefs:14}),10);
  assert.equal(form.referenceLimit({...model,maxRefs:0}),0);
  const video={...input,type:'video',modelId:videoModels[0].id,seconds:4};
  assert.doesNotThrow(()=>form.validateInput(video,videoModels[0]));
  assert.throws(()=>form.validateInput({...video,seconds:999},videoModels[0]),/时长/);
});
test('画质按模型能力校验，引用旧记录时降级为当前默认值，其他模型不传画质',()=>{
  const model={...imageModels[0],qualities:['low','medium','high','auto'],defaultQuality:'medium'};
  const input={prompt:'白云',modelId:model.id,type:'image',presetId:'auto',resolutionId:'1K',referenceIds:[]};
  assert.equal(qualityForModel(model,'high'),'high');
  assert.equal(qualityForModel(model,'max'),'medium');
  assert.equal(qualityForModel({...model,defaultQuality:'unknown'}),'low');
  assert.equal(qualityForModel({},'high'),undefined);
  assert.deepEqual(['auto','low','medium','high','xhigh','max',undefined].map(qualityLabel),['自动','低','中','高','超高','最高','']);
  assert.doesNotThrow(()=>form.validateInput({...input,quality:'high'},model));
  assert.throws(()=>form.validateInput({...input,quality:'xhigh'},model),/画质/);
  const presets=[{id:'auto'}];
  assert.equal(resolveRecordParams({...input,quality:'high'},model,presets).quality,'high');
  assert.equal(resolveRecordParams(input,model,presets).quality,'medium');
  assert.equal(resolveRecordParams({...input,quality:'xhigh'},model,presets).quality,'medium');
  assert.equal(Object.hasOwn(resolveRecordParams({...input,quality:'high'},imageModels[0],presets),'quality'),false);
});
test('大尺寸提示以总像素判断，等于阈值的图片无需提示',()=>{
  assert.equal(isLargeImageSize('2560x1440'),false);
  assert.equal(isLargeImageSize('1440×2561'),true);
  assert.equal(isLargeImageSize('2048x2048'),true);
  assert.equal(isLargeImageSize('auto'),false);
  assert.equal(isLargeImageSize(undefined),false);
  const official={id:'gpt-image-2.5-flare',adapter:'openai-official'};
  assert.equal(largeImageHint(official,'2560x1440'),'');
  assert.equal(largeImageHint(official,'3840x2160'),'实验大尺寸');
  assert.equal(largeImageHint({...official,id:'gpt-image-2.5-sunburst-2026-10-01'},'3840x2160'),'实验大尺寸');
  for(const id of ['gpt-image-2','gpt-image-2.6-sunburst','gpt-image-2.50']){
    assert.equal(largeImageHint({...official,id},'3840x2160'),'大尺寸消耗较高');
  }
  assert.equal(largeImageHint({...official,adapter:'managed-image'},'3840x2160'),'');
});
test('自动画幅保留主图优先级，明确比例覆盖风格词，冲突可由用户改选',()=>{
  assert.equal(promptRatio('电影感，2 ： 3'),'2:3');
  assert.equal(promptRatio('竖版海报'),'9:16');
  assert.equal(promptRatio('白云蓝天'),null);
  assert.equal(autoRatio('竖屏',{width:1536,height:1024}),'3:2');
  const args=['电影感，9:16',{width:1920,height:1080},'1K'];
  const result=resolveSize(imageModels[0],'auto',...args);
  assert.equal(result.ratio,'16:9');
  assert.equal(result.promptRatio,'9:16');
  assert.equal(resolveSize(imageModels[0],'9:16',...args).ratio,'9:16');
});
test('模式草稿独立恢复，磁盘不包含参考图，切换不触发生成，撤销或批量引用不误删',()=>{
  const storage=new Map();
  const fields={promptInput:{value:'',removeAttribute(){}},secondsSelect:{value:'4'},promptCount:{}};
  const image={...imageModels[0],qualities:['medium','high'],defaultQuality:'medium'},video=videoModels[0];
  const state={view:'image',imageModels:[image],videoModels:[video],modelId:image.id,
    presetId:'auto',resolutionId:'1K',resolutionsByModel:{},qualitiesByModel:{},references:[],settings:{hasKey:true}};
  const currentModels=()=>state.view==='video'?[video]:[image];
  const sandbox={
    document:{},state,$:id=>fields[id],currentModels,currentModel:()=>currentModels()[0],
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    window:{productionUI:{protect:id=>id==='undo'}},clearTimeout,
    referenceDimensions:()=>state.references[0]&&{width:state.references[0].width,height:state.references[0].height},
    renderReferences(){},renderModels(){state.quality=qualityForModel(currentModels()[0],state.qualitiesByModel[state.modelId]);},syncSmoothSelect(){},toast(){}
  };
  const run=()=>{
    vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/form.js'),'utf8'),sandbox);
    return sandbox.formUI;
  };
  const ui=run();
  ui.restoreDraft('image');
  assert.equal(state.quality,'medium');
  state.quality='high';
  fields.promptInput.value='@图1 的晚霞';
  state.references=[{id:'memoryOnly',preview:'data:image/png;base64,private',width:640,height:480}];
  state.presetId='4:3';
  ui.saveDraft();
  const request=ui.snapshot();
  ui.validate(request);
  assert.equal(request.promptTemplate,'@图1 的晚霞');
  assert.equal(request.prompt,'第1张参考图 的晚霞');
  assert.equal(request.referenceIds[0],'memoryOnly');
  assert.equal(request.referenceDimensions.width,640);
  assert.equal(request.quality,'high');
  assert.doesNotMatch([...storage.values()].join(''),/memoryOnly|base64|private/);
  state.view='video';state.modelId=video.id;
  ui.restoreDraft('video');
  assert.equal(Object.hasOwn(ui.snapshot(),'quality'),false);
  assert.equal(fields.promptInput.value,'');
  assert.equal(state.references.length,0);
  fields.promptInput.value='运镜';
  fields.secondsSelect.value='8';
  ui.saveDraft();
  assert.doesNotMatch(storage.get('huajing.form.draft.video'),/quality/);
  assert.equal(ui.unusedReferences(['memoryOnly','undo','spare']).join(','),'spare');
  state.view='image';
  ui.restoreDraft('image');
  assert.equal(fields.promptInput.value,'@图1 的晚霞');
  assert.equal(state.references[0].id,'memoryOnly');
  assert.equal(state.presetId,'4:3');
  assert.equal(state.quality,'high');
  state.qualitiesByModel={};state.quality=undefined;
  const afterRestart=run();
  afterRestart.restoreDraft('image');
  assert.equal(state.quality,'high');
  assert.equal(fields.promptInput.value,'@图1 的晚霞');
  assert.equal(state.references.length,0);
  assert.throws(()=>afterRestart.validate(afterRestart.snapshot()),/图片缺失/);
  state.view='video';
  fields.secondsSelect.value='4';
  afterRestart.restoreDraft('video');
  assert.equal(fields.promptInput.value,'运镜');
  assert.equal(fields.secondsSelect.value,'8');
});
