'use strict';

(function installPrices(root){
  const format='huajing.unit-prices.v1';
  const qualityFormat='huajing.unit-prices.v2';
  // Older requests omitted quality, which selects the API's automatic quality.
  // Only auto shares the legacy key. Explicit quality tiers never inherit a price.
  function signature(model,resolution,quality){
    const key=[model,resolution||'default'];
    if(quality&&quality!=='auto')key.push(quality);
    return JSON.stringify(key);
  }

  function parseUnit(value){
    if(typeof value!=='string'&&typeof value!=='number')throw new Error('单价格式不正确');
    const text=String(value).trim();
    if(!text)return null;
    if(!/^(?:\d+|\d*\.\d{1,6})$/.test(text)||Number(text)>1000000)throw new Error('请输入 0 至 1000000 的单价，最多 6 位小数。留空表示未知。');
    return Number(text);
  }
  function buildRows(models){
    const rows=new Map();
    for(const model of models){
      if(!model?.id||model.adapter==='unsupported')continue;
      for(const resolution of model.resolutions?.length?model.resolutions:['default']){
        for(const quality of model.qualities?.length?model.qualities:[undefined]){
          const key=signature(model.id,resolution,quality);
          rows.set(key,{key,model:model.id,label:model.label||model.id,resolution,quality});
        }
      }
    }
    return [...rows.values()];
  }
  async function endpointMark(baseUrl){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(baseUrl));
    return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');
  }
  async function exportSheet(baseUrl,rows,values){
    const prices=[];
    for(const {model,resolution,quality,key} of rows)if(values.has(key))prices.push({model,resolution,quality,price:parseUnit(values.get(key))});
    if(!prices.length)throw new Error('请先填写至少一项单价。');
    const version=prices.some(item=>item.quality)?qualityFormat:format;
    return JSON.stringify({format:version,channel:await endpointMark(baseUrl),currency:'CNY',unit:'request',prices},null,2);
  }
  async function importSheet(baseUrl,rows,source){
    if(source.length>2*1024*1024)throw new Error('单价文件请控制在 2 MB 内。');
    let data;
    try{data=JSON.parse(source.replace(/^\uFEFF/,''));}
    catch{throw new Error('无法读取 JSON，请使用画境导出的单价表。');}
    if(![format,qualityFormat].includes(data?.format)||data.currency!=='CNY'||data.unit!=='request'||!Array.isArray(data.prices))throw new Error('请使用画境导出的每次请求人民币单价表。');
    if(data.channel!==await endpointMark(baseUrl))throw new Error('文件所属接口与当前渠道不一致，未导入。');
    const keys=new Map(rows.map(row=>[row.key,row]));
    const values=new Map();
    let skipped=0;
    for(const entry of data.prices){
      if(typeof entry?.model!=='string'||!entry.model||typeof entry.resolution!=='string'||!entry.resolution||typeof entry.price!=='number')throw new Error('文件包含无效单价，请检查后导入。');
      if(entry.quality!==undefined&&(data.format!==qualityFormat||typeof entry.quality!=='string'||!entry.quality.trim()))throw new Error('单价表的画质字段无效。');
      const key=signature(entry.model,entry.resolution,entry.quality);
      const row=keys.get(key);
      if(!row||(data.format===qualityFormat&&entry.quality!==row.quality)){skipped++;continue;}
      if(values.has(key))throw new Error('文件包含重复的价格档位，请去重后再导入。');
      values.set(key,parseUnit(entry.price));
    }
    if(!values.size)throw new Error('当前渠道没有匹配的价格档位，请检查模型、分辨率和画质。');
    return {values,skipped};
  }
  if(typeof module!=='undefined'&&typeof document==='undefined'){
    module.exports={parseUnit,buildRows,exportSheet,importSheet};
    return;
  }

  const keyOf=baseUrl=>'huajing.prices.v1.'+baseUrl;
  let cache;
  function read(baseUrl){
    try{
      const raw=localStorage.getItem(keyOf(baseUrl))||'[]';
      if(cache?.baseUrl===baseUrl&&cache.raw===raw)return cache.values;
      const data=JSON.parse(raw);
      const values=new Map();
      for(const [key,price] of data){
        if(typeof key!=='string'||typeof price!=='number')continue;
        values.set(key,parseUnit(price));
      }
      cache={baseUrl,raw,values};
      return values;
    }catch{throw new Error('单价表读取失败。请检查本机存储。');}
  }
  function unit(modelId,resolutionId,quality){
    if(!state.settings?.baseUrl||!modelId)return null;
    const tier=quality??state.imageModels?.find(model=>model.id===modelId)?.defaultQuality;
    try{return read(state.settings.baseUrl).get(signature(modelId,resolutionId,tier))??null;}
    catch{return null;}
  }

  function el(tag,cls,label){
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(label!=null)node.textContent=label;
    return node;
  }
  function open(){
    if(document.getElementById('priceDialog'))return;
    const {baseUrl,channelLabel}=state.settings;
    const rows=buildRows(state.imageModels);
    if(!rows.length)return toast('请先同步当前渠道的图像模型。');
    let values;
    try{values=read(baseUrl);}catch(error){toast(error.message);return;}
    const dialog=el('dialog','modal price-dialog');
    dialog.id='priceDialog';
    dialog.setAttribute('aria-labelledby','priceTitle');
    const info=el('p','price-info');
    info.setAttribute('role','status');
    let changed=false;
    function message(text,fail=false){
      info.textContent=text;
      info.classList.toggle('price-error',fail);
    }
    function checkChannel(){
      if(state.settings.baseUrl!==baseUrl)throw new Error('接口已切换，请关闭窗口后重新打开。');
    }
    function button(label,task,cls=''){
      const node=el('button',cls,label);
      node.type='button';
      node.onclick=async()=>{
        if(node.disabled)return;
        node.disabled=true;
        try{await task();}
        catch(error){message(errorMessage(error),true);}
        finally{node.disabled=false;}
      };
      return node;
    }
    function close(){
      if(!changed||window.confirm('放弃尚未保存的单价修改？'))dialog.close();
    }
    const header=el('header','modal-head');
    const title=el('h2',null,'费用预估 · '+(channelLabel||'当前渠道'));
    title.id='priceTitle';
    const dismiss=button('×',close,'modal-close');
    dismiss.setAttribute('aria-label','关闭');
    header.append(title,dismiss);
    const withQuality=rows.some(row=>row.quality);
    const explain=el('p','price-note',withQuality?
      '请按模型、分辨率和画质填写每次请求的人民币估价。留空表示未知。渠道可能按输入和输出的 Token 数量计费，参考图也会影响费用。预估仅供参考，以实际账单为准。':
      '按渠道实际报价填写单次请求的人民币价格。留空表示未知，0 表示免费。按量计费或一次返回多张时，预估可能存在偏差，最终以渠道账单为准。');
    const search=el('input','price-query');
    search.type='search';
    search.placeholder=withQuality?'搜索模型、分辨率或画质':'搜索模型、模型 ID 或分辨率';
    search.setAttribute('aria-label',search.placeholder);
    const file=el('input');
    file.type='file';file.accept='.json,application/json';file.hidden=true;
    const tools=el('div','price-bar');
    const list=el('div','price-list');
    list.classList.toggle('with-quality',withQuality);
    const footer=el('div','price-bar');
    const empty=el('p','price-empty','没有匹配的价格档位');
    const fields=new Map();

    function count(){
      const total=rows.filter(row=>fields.get(row.key).value.trim()).length;
      message('已填写 '+total+' / '+rows.length+' 项 · 仅保存在本机');
    }
    for(const row of rows){
      const line=el('label','price-entry');
      const heading=el('span','price-model');
      heading.append(el('strong',null,row.label));
      if(row.label!==row.model)heading.append(el('small',null,row.model));
      const resolution=row.resolution==='default'?'模型默认':row.resolution;
      const quality=row.quality?(root.qualityLabel?.(row.quality)||row.quality):'';
      const amount=el('input');
      amount.type='text';
      amount.inputMode='decimal';
      amount.maxLength=15;
      amount.placeholder='未知';
      amount.setAttribute('aria-label',[row.label,resolution,quality,'元每次'].filter(Boolean).join(' '));
      amount.value=values.has(row.key)?String(values.get(row.key)):'';
      amount.oninput=()=>{
        changed=true;
        try{parseUnit(amount.value);amount.removeAttribute('aria-invalid');count();}
        catch(error){amount.setAttribute('aria-invalid','true');message(error.message,true);}
      };
      fields.set(row.key,amount);
      line.append(heading,el('span','price-resolution',resolution));
      if(withQuality)line.append(el('span','price-quality',quality||'—'));
      line.append(amount,el('span','price-currency','元 / 次'));
      list.append(line);
    }
    list.append(empty);
    empty.hidden=true;
    search.oninput=()=>{
      const terms=search.value.trim().toLowerCase().split(/\s+/);
      let visible=0;
      for(const row of rows){
        const line=fields.get(row.key).parentElement;
        const text=[row.label,row.model,row.resolution,row.quality,line.textContent].join(' ').toLowerCase();
        line.hidden=!terms.every(term=>text.includes(term));
        if(!line.hidden)visible++;
      }
      empty.hidden=!!visible;
      list.scrollTop=0;
    };
    function pending(){
      checkChannel();
      const next=new Map(values);
      for(const {key,label} of rows){
        const field=fields.get(key);
        try{
          const value=parseUnit(field.value);
          if(value===null)next.delete(key);else next.set(key,value);
        }catch(error){
          search.value='';search.oninput();field.focus();
          throw new Error(label+' · '+error.message);
        }
      }
      return next;
    }
    const save=button('保存单价',()=>{
      const entries=[...pending()];
      try{localStorage.setItem(keyOf(baseUrl),JSON.stringify(entries));}
      catch{throw new Error('未能保存，请检查本机存储空间。');}
      dialog.close();
      window.updateEstimate?.();
      toast('已更新当前渠道的单价');
    },'price-save');
    const exportButton=button('导出 JSON',async()=>{
      const json=await exportSheet(baseUrl,rows,pending());
      checkChannel();
      const link=el('a');
      link.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));
      link.download='画境单价表-'+new Date().toISOString().slice(0,10)+'.json';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      message('已请求导出当前表格，不包含 API Key 和接口地址。');
    });
    file.onchange=async()=>{
      const selected=file.files[0];
      file.value='';
      if(!selected)return;
      try{
        if(selected.size>2*1024*1024)throw new Error('单价文件请控制在 2 MB 内。');
        const sheet=await importSheet(baseUrl,rows,await selected.text());
        checkChannel();
        const overlap=[...sheet.values.keys()].filter(key=>fields.get(key).value.trim()).length;
        if(!dialog.open||!window.confirm('填入 '+sheet.values.size+' 项单价？其中 '+overlap+' 项已有填写内容，跳过 '+sheet.skipped+' 项不匹配的档位。点击「保存单价」后才会生效。'))return;
        for(const [key,value] of sheet.values){
          fields.get(key).value=String(value);
          fields.get(key).removeAttribute('aria-invalid');
        }
        changed=true;
        search.value='';search.oninput();
        message('已填入 '+sheet.values.size+' 项，请核对后保存。');
      }catch(error){message(errorMessage(error),true);}
    };
    tools.append(search,file,button('导入 JSON',()=>file.click()),exportButton);
    footer.append(info,button('取消',close),save);
    dialog.append(header,explain,tools,list,footer);
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.append(dialog);
    dialog.showModal();
    count();search.focus();
  }
  root.prices={unit,open};
})(globalThis);
