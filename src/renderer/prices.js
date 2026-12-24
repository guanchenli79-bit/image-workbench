'use strict';

(function installPrices(root){
  const format='huajing.unit-prices.v1';
  const signature=(model,resolution)=>JSON.stringify([model,resolution||'default']);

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
        const key=signature(model.id,resolution);
        rows.set(key,{key,model:model.id,label:model.label||model.id,resolution});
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
    for(const {model,resolution,key} of rows)if(values.has(key))prices.push({model,resolution,price:parseUnit(values.get(key))});
    if(!prices.length)throw new Error('请先填写至少一项单价。');
    return JSON.stringify({format,channel:await endpointMark(baseUrl),currency:'CNY',unit:'request',prices},null,2);
  }
  async function importSheet(baseUrl,rows,source){
    if(source.length>2*1024*1024)throw new Error('单价文件请控制在 2 MB 内。');
    let data;
    try{data=JSON.parse(source.replace(/^\uFEFF/,''));}
    catch{throw new Error('无法读取 JSON，请使用画境导出的单价表。');}
    if(data?.format!==format||data.currency!=='CNY'||data.unit!=='request'||!Array.isArray(data.prices))throw new Error('请使用画境导出的每次请求人民币单价表。');
    if(data.channel!==await endpointMark(baseUrl))throw new Error('文件所属接口与当前渠道不一致，未导入。');
    const keys=new Set(rows.map(row=>row.key));
    const values=new Map();
    let skipped=0;
    for(const entry of data.prices){
      if(typeof entry?.model!=='string'||!entry.model||typeof entry.resolution!=='string'||!entry.resolution||typeof entry.price!=='number')throw new Error('文件包含无效单价，请检查后导入。');
      const key=signature(entry.model,entry.resolution);
      if(!keys.has(key)){skipped++;continue;}
      if(values.has(key))throw new Error('文件包含重复的模型与分辨率，请去重后再导入。');
      values.set(key,parseUnit(entry.price));
    }
    if(!values.size)throw new Error('当前渠道未找到匹配的模型与分辨率。');
    return {values,skipped};
  }
  if(typeof module!=='undefined'&&typeof document==='undefined'){
    module.exports={parseUnit,buildRows,exportSheet,importSheet};
    return;
  }

  const keyOf=baseUrl=>'huajing.prices.v1.'+baseUrl;
  function read(baseUrl){
    try{
      const data=JSON.parse(localStorage.getItem(keyOf(baseUrl))||'[]');
      const values=new Map();
      for(const [key,price] of data){
        if(typeof key!=='string'||typeof price!=='number')continue;
        values.set(key,parseUnit(price));
      }
      return values;
    }catch{throw new Error('单价表读取失败。请检查本机存储。');}
  }
  function unit(modelId,resolutionId){
    if(!state.settings?.baseUrl||!modelId)return null;
    try{return read(state.settings.baseUrl).get(signature(modelId,resolutionId))??null;}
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
    const explain=el('p','price-note','按渠道实际报价填写单次请求的人民币价格。留空表示未知，0 表示免费。按量计费或一次返回多张时，预估可能存在偏差，最终以渠道账单为准。');
    const search=el('input','price-query');
    search.type='search';
    search.placeholder='搜索模型、模型 ID 或分辨率';
    search.setAttribute('aria-label','搜索模型和分辨率');
    const file=el('input');
    file.type='file';file.accept='.json,application/json';file.hidden=true;
    const tools=el('div','price-bar');
    const list=el('div','price-list');
    const footer=el('div','price-bar');
    const empty=el('p','price-empty','没有匹配的模型或分辨率');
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
      const amount=el('input');
      amount.type='text';
      amount.inputMode='decimal';
      amount.maxLength=15;
      amount.placeholder='未知';
      amount.setAttribute('aria-label',row.label+' '+resolution+' 元每次');
      amount.value=values.has(row.key)?String(values.get(row.key)):'';
      amount.oninput=()=>{
        changed=true;
        try{parseUnit(amount.value);amount.removeAttribute('aria-invalid');count();}
        catch(error){amount.setAttribute('aria-invalid','true');message(error.message,true);}
      };
      fields.set(row.key,amount);
      line.append(heading,el('span','price-resolution',resolution),amount,el('span','price-currency','元 / 次'));
      list.append(line);
    }
    list.append(empty);
    empty.hidden=true;
    search.oninput=()=>{
      const q=search.value.trim().toLowerCase();
      let visible=0;
      for(const row of rows){
        const line=fields.get(row.key).parentElement;
        line.hidden=![row.label,row.model,row.resolution,line.textContent].some(value=>value.toLowerCase().includes(q));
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
        if(!dialog.open||!window.confirm('填入 '+sheet.values.size+' 项单价？其中 '+overlap+' 项已有填写内容，跳过 '+sheet.skipped+' 项不匹配的型号。点击「保存单价」后才会生效。'))return;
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
