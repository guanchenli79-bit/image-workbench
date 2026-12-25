(function(root){
  const names=new Map([['auto','自动'],['low','低'],['medium','中'],['high','高'],['xhigh','超高'],['max','最高']]);
  function qualityLabel(value){return names.get(value)||'';}
  function isLargeImageSize(size){
    const dimensions=/^(\d+)[x×](\d+)$/i.exec(size);
    return !!dimensions&&Number(dimensions[1])*Number(dimensions[2])>2560*1440;
  }
  function largeImageHint(model,size){
    if(model?.adapter!=='openai-official'||!isLargeImageSize(size))return '';
    return /^gpt-image-2\.5(?:-|$)/.test(model.id)?'实验大尺寸':'大尺寸消耗较高';
  }
  function qualityForModel(model,value){
    const allowed=Array.isArray(model?.qualities)?model.qualities:[];
    if(!allowed.length)return undefined;
    if(allowed.includes(value))return value;
    return allowed.includes(model.defaultQuality)?model.defaultQuality:allowed[0];
  }
  function resolveRecordParams(record,model,presets){
    const ratios=[record.actualRatio,record.presetId];
    const ratio=ratios.find(value=>presets.some(preset=>preset.id===value)&&(value==='auto'||!model.ratios?.length||model.ratios.includes(value)))||'auto';
    const options=model.resolutions||['default'];
    const resolution=options.find(value=>value.toUpperCase()===String(record.resolution||'').toUpperCase())||model.defaultResolution||options[0];
    const seconds=Array.isArray(model.seconds)&&model.seconds.some(value=>Number(value)===Number(record.seconds))?String(record.seconds):null;
    const quality=qualityForModel(model,record.quality);
    return {ratio,resolution,seconds,...(quality?{quality}:{})};
  }
  const helpers={resolveRecordParams,qualityForModel,qualityLabel,isLargeImageSize,largeImageHint};
  if(typeof module!=='undefined')module.exports=helpers;
  else Object.assign(root,helpers);
})(globalThis);
