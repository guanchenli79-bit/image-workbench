'use strict';

// Presets follow the official Images API limits. K labels are tiers; for a
// non-16:9 4K canvas, preserve its aspect ratio within the 8,294,400 px cap.
const standard = {
  '1:1':'1024x1024', '3:2':'1536x1024', '2:3':'1024x1536'
};
const presets = {
  '1:1': ['1024x1024','2048x2048','2880x2880'],
  '16:9':['1536x864','2048x1152','3840x2160'],
  '4:3': ['1152x864','2048x1536','3264x2448'],
  '3:2': ['1536x1024','2112x1408','3504x2336'],
  '5:4': ['1200x960','2080x1664','3200x2560'],
  '21:9':['1568x672','2464x1056','3808x1632'],
  '2:1': ['1472x736','2304x1152','3840x1920']
};
for(const [ratio,sizes] of Object.entries(presets)){
  if(ratio==='1:1')continue;
  presets[ratio.split(':').reverse().join(':')]=sizes.map(s=>s.split('x').reverse().join('x'));
}
const tiers=['1K','2K','4K'];
const ratios=['1:1','16:9','9:16','4:3','3:4','3:2','2:3','5:4','4:5','21:9','9:21','2:1','1:2'];
const modelPattern=/^gpt-image-(1(?:\.5|-mini)?|2(?:\.[56]-(?:flare|sunburst))?)(-\d{4}-\d{2}-\d{2})?$/;
function officialSpec(id){
  const matched=typeof id==='string'&&modelPattern.exec(id);
  if(!matched)return null;
  const [,variant,snapshot]=matched;
  const custom=variant.startsWith('2');
  const extended=variant.startsWith('2.');
  const name=variant.replace(/-(\w)/,(_,c)=>' '+c.toUpperCase());
  const label='GPT Image '+name+(snapshot?' · '+snapshot.slice(1):'');
  return {
    id,label,family:'GPT Image',adapter:'openai-official',refs:true,maxRefs:10,
    ratios:custom?[...ratios]:Object.keys(standard),
    resolutions:custom?[...tiers]:['default'],defaultResolution:custom?'1K':'default',
    qualities:['auto','low','medium','high',...(extended?['xhigh','max']:[])],
    defaultQuality:'auto',
    description:'支持文生图与多图编辑。按实际用量计费，尺寸、画质和参考图均可能影响费用。'
  };
}
function officialSize(id,resolution,ratio){
  const spec=officialSpec(id);
  if(!spec||!spec.ratios.includes(ratio)||!spec.resolutions.includes(resolution))throw new Error('当前模型不支持该画幅或分辨率');
  return resolution==='default'?standard[ratio]:presets[ratio][tiers.indexOf(resolution)];
}
function officialQuality(model,value){
  if(model.adapter!=='openai-official')return undefined;
  const spec=officialSpec(model.id);
  const quality=value??'auto';
  if(!spec?.qualities.includes(quality))throw new Error('此模型不支持所选画质，请重新选择');
  return quality;
}
function officialCatalog(ids){
  const result=[...new Set(ids)].map(officialSpec).filter(Boolean);
  // Keep snapshots available, but present the current general aliases first.
  const order=['2.6-sunburst','2.6-flare','2.5-sunburst','2.5-flare','2','1.5','1','1-mini'];
  const score=m=>{
    const [,variant,date]=modelPattern.exec(m.id);
    return order.indexOf(variant)+(date?order.length:0);
  };
  return result.sort((a,b)=>score(a)-score(b)||b.id.localeCompare(a.id));
}
module.exports={officialSpec,officialSize,officialQuality,officialCatalog};
