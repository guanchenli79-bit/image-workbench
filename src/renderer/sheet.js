'use strict';

// Local import only. No renderer/network access or Excel formula evaluation.
(function install(root){
  const MB=1024*1024,MAX_FILE=5*MB,MAX_PART=4*MB,MAX_TOTAL=16*MB;
  const fields=['prompt','modelId','presetId','resolutionId','count','quality'];
  const aliases=[
    ['提示词','提示语','正向提示词','画面描述','内容','描述','prompt','prompts'],
    ['模型','模型名','模型名称','模型id','model','modelid'],
    ['比例','画幅','画幅比例','宽高比','ratio','preset','presetid','aspectratio'],
    ['分辨率','清晰度','resolution','resolutionid','质量'],
    ['数量','张数','生成数量','出图数量','生成张数','次数','count','quantity','n'],
    ['画质','画质等级','quality']
  ];
  const normalize=v=>String(v??'').normalize('NFKC').trim();
  function key(text){
    const value=normalize(text).toLowerCase().replace(/[\s_-]/g,'');
    return fields[aliases.findIndex(group=>group.includes(value))];
  }
  const error=message=>{throw new Error(message);};
  function convert(input,{plain=false}={}){
    const rows=input.filter(row=>row.values.some(value=>String(value??'').trim()));
    if(!rows.length)error('未找到提示词，请检查文件内容');
    const header=Array.from(rows[0].values,key);
    const named=!plain&&header.includes('prompt');
    const mapping=named?header:fields;
    if(named){
      const labels=rows.shift().values;
      const known=header.filter(Boolean);
      if(known.length!==new Set(known).size)error('表头列名重复，请检查提示词、模型、比例、分辨率、数量、画质');
      const unknown=labels.find((name,i)=>String(name??'').trim()&&!header[i]);
      if(unknown)error('无法识别表头「'+String(unknown).slice(0,32)+'」，请使用提示词、模型、比例、分辨率、数量、画质');
    }else if(!plain&&header.filter(Boolean).length>1)error('缺少「提示词」表头，请检查列名');
    if(!rows.length)error('只有表头，请再填写至少一条提示词');
    const result=[];
    let total=0;
    for(const {values,row} of rows){
      const fail=msg=>error('第 '+row+' 行'+msg);
      const item={};
      values.forEach((raw,column)=>{
        const text=String(raw??'').trim();
        if(!text)return;
        const field=mapping[column];
        if(!field)fail('存在多余列，请检查分隔符或表头。含英文逗号的提示词请用双引号包围');
        if(text.startsWith('='))fail('包含公式，请改成纯文本或粘贴为值');
        if(field==='prompt'){
          if(text.length>8000)fail('提示词超过 8000 字');
          item.prompt=text;
        }else if(field==='modelId')item.modelId=text;
        else if(field==='count'){
          const rawCount=normalize(text);
          if(!/^[0-9]+(?:\.0+)?$/.test(rawCount)||!Number.isSafeInteger(Number(rawCount))||Number(rawCount)<1)
            fail('数量必须为正整数');
          item.count=Number(rawCount);
        }else if(field==='quality'){
          const value=normalize(text).toLowerCase();
          const names=new Map([['自动','auto'],['低','low'],['中','medium'],['高','high'],['超高','xhigh'],['最高','max']]);
          item.quality=names.get(value)||value;
          if(![...names.values()].includes(item.quality))fail('画质应为自动、低、中、高、超高或最高');
        }else if(field==='presetId'){
          const value=normalize(text).replace(/\s+/g,'').replace('∶',':');
          if(/^(?:auto|自动|自动识别)$/i.test(value))item.presetId='auto';
          else if(/^[1-9]\d*:[1-9]\d*$/.test(value))item.presetId=value;
          else fail('画幅比例格式不正确，请将表格列设为文本，例如 16:9');
        }else{
          const value=normalize(text);
          item.resolutionId=/^(默认|default)$/i.test(value)?'default':/^\d+(?:\.\d+)?k$/i.test(value)?value.toUpperCase():value;
        }
      });
      if(!item.prompt)fail('缺少提示词');
      total+=item.count??1;
      if(total>100)fail('使生成请求超过 100 个，请分批导入');
      result.push(item);
    }
    return result;
  }
  function csv(source,separator){
    const rows=[];
    let line=1,row=1,values=[],value='',quoted=false,ended=false;
    function cell(){
      if(values.length>=64)error('第 '+row+' 行列数过多，请检查分隔符');
      values.push(value);value='';ended=false;
    }
    function finish(){
      cell();
      if(values.some(s=>s.trim()))rows.push({row,values});
      if(rows.length>101)error('每批最多 100 个生成请求，请分批导入');
      values=[];row=line+1;
    }
    for(let i=0;i<source.length;i++){
      const ch=source[i];
      if(quoted){
        if(ch==='"'){
          if(source[i+1]==='"'){value+='"';i++;}
          else{quoted=false;ended=true;}
        }else{
          if(ch==='\n')line++;
          value+=ch;
        }
      }else if(ch===separator)cell();
      else if(ch==='\n'){finish();line++;}
      else if(ended){
        if(!/\s/.test(ch))error('第 '+line+' 行双引号后存在多余字符');
      }else if(ch==='"'&&value==='')quoted=true;
      else value+=ch;
      if(value.length>16000)error('第 '+row+' 行内容过长，提示词不能超过 8000 字');
    }
    if(quoted)error('第 '+row+' 行双引号未闭合');
    finish();
    return rows;
  }
  function textRows(text,format){
    const source=String(text??'').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    if(source.length>MAX_FILE)error('导入内容过大，请分批处理');
    if(source.includes('\0'))error('文本编码不正确，请另存为 UTF-8 后导入');
    if(format==='txt'||(format==='paste'&&!/[,\t]/.test(source))){
      const rows=[];
      let row=0;
      for(const match of source.matchAll(/[^\n]*(?:\n|$)/g)){
        row++;
        if(!match[0].trim())continue;
        rows.push({row,values:[match[0].trim()]});
        if(rows.length>101)error('每批最多 100 个生成请求，请分批导入');
      }
      return convert(rows,{plain:format==='txt'});
    }
    const first=source.match(/^[^\n]*\S[^\n]*/m)?.[0]||'';
    const delimiter=first.includes('\t')?'\t':',';
    return convert(csv(source,delimiter));
  }

  const utf8=new TextDecoder('utf-8',{fatal:true});
  function decode(bytes){
    try{return utf8.decode(bytes);}
    catch{error('无法读取文本编码，请另存为 UTF-8 后导入');}
  }
  function checksum(bytes){
    let crc=-1;
    for(const byte of bytes){
      crc^=byte;
      for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    return (crc^-1)>>>0;
  }

  // Minimal ZIP reader for OOXML. Never unpack to disk or follow relationships as URLs.
  function zip(bytes){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    const invalid=()=>error('Excel 文件损坏或格式不受支持，请重新另存为 .xlsx');
    let end=bytes.length-22;
    while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50)end--;
    if(end<Math.max(0,bytes.length-65557)||end+22+u16(end+20)!==bytes.length||u16(end+4)||u16(end+6))invalid();
    let offset=u32(end+16),total=0;
    const center=offset,n=u16(end+10),entries=new Map();
    if(n>160||n!==u16(end+8)||center+u32(end+12)!==end)invalid();
    for(let i=0;i<n;i++){
      if(offset+46>end||u32(offset)!==0x02014b50)invalid();
      const flags=u16(offset+8),method=u16(offset+10),crc=u32(offset+16),packed=u32(offset+20),size=u32(offset+24);
      const length=u16(offset+28),local=u32(offset+42);
      const name=decode(bytes.subarray(offset+46,offset+46+length));
      if(entries.has(name)||!name||/[:\\\x00]|^\//.test(name)||name.split('/').includes('..'))invalid();
      if(/(?:^|\/)(?:externalLinks|macrosheets|activeX|embeddings)\/|vbaProject|connections\.xml/i.test(name))
        error('请移除外部链接、宏或嵌入对象后导入');
      total+=size;
      if(total>MAX_TOTAL||size>MAX_PART)error('工作簿解压后过大，请只保留待导入的数据');
      if(flags&1||![0,8].includes(method)||local+30>center||u32(local)!==0x04034b50||
         u16(local+8)!==method||u16(local+6)!==flags)invalid();
      const start=local+30+u16(local+26)+u16(local+28);
      if(start+packed>center||decode(bytes.subarray(local+30,local+30+u16(local+26)))!==name)invalid();
      entries.set(name,{method,start,packed,size,crc});
      offset+=46+length+u16(offset+30)+u16(offset+32);
    }
    if(offset!==end)invalid();
    async function extract(name){
      const info=entries.get(name);
      if(!info)invalid();
      const {start,packed,method,size,crc}=info;
      const data=bytes.subarray(start,start+packed);
      let content=data;
      if(method===8){
        const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const reader=stream.getReader();
        content=new Uint8Array(size);
        let written=0;
        while(true){
          const {value,done}=await reader.read();
          if(done)break;
          if(written+value.length>size){await reader.cancel();invalid();}
          content.set(value,written);
          written+=value.length;
        }
        if(written!==size)invalid();
      }
      if(content.length!==size||checksum(content)!==crc)invalid();
      return decode(content);
    }
    return {entries,extract};
  }
  const all=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
  function parseXml(text){
    if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)||(text.match(/</g)||[]).length>55000)
      error('工作簿 XML 含外部声明或结构过于复杂');
    const doc=new DOMParser().parseFromString(text,'application/xml');
    if(!doc?.documentElement||all(doc,'parsererror').length)error('工作簿 XML 不完整，请重新另存');
    return doc;
  }
  const rich=node=>all(node,'t').filter(n=>n.parentNode.localName!=='rPh').map(n=>n.textContent).join('');
  function columnIndex(ref){
    if(!/^[A-Z]{1,3}[1-9]\d*$/i.test(ref))error('无法识别工作表列号');
    let result=0;
    for(const letter of ref.toUpperCase().match(/^[A-Z]+/)[0])result=result*26+letter.charCodeAt(0)-64;
    if(result>64)error('工作表超过 64 列，请仅保留需要导入的列');
    return result-1;
  }
  function extractRows(sheet,strings){
    if(all(sheet,'f').length||all(sheet,'hyperlink').length)
      error('Excel 含公式或外部链接，请先粘贴为值并移除链接');
    if(all(sheet,'mergeCell').length)error('请先取消合并单元格后导入');
    const rows=[];
    let length=0;
    for(const tr of all(sheet,'row')){
      const row=Number(tr.getAttribute('r'))||rows.length+1;
      const values=[];
      for(const cell of all(tr,'c')){
        const ref=cell.getAttribute('r');
        const index=ref?columnIndex(ref):values.length;
        if(index>=64||index in values)error('第 '+row+' 行列号异常');
        const type=cell.getAttribute('t'),raw=all(cell,'v')[0]?.textContent||'';
        let value=raw;
        if(type==='s'){
          if(!/^\d+$/.test(raw)||strings[Number(raw)]===undefined)error('第 '+row+' 行共享文本不存在');
          value=strings[Number(raw)];
        }else if(type==='inlineStr')value=rich(cell);
        else if(type&&!['n','str'].includes(type))error('第 '+row+' 行包含非文本或非数值单元格');
        length+=value.length;
        if(value.length>16000||length>MAX_FILE)error('第 '+row+' 行内容过大，请只保留待导入的数据');
        values[index]=value;
      }
      if(!values.some(value=>value.trim()))continue;
      if(/^(1|true)$/i.test(tr.getAttribute('hidden')))error('工作表有隐藏行，请仅保留需要生成的内容');
      rows.push({row,values});
      if(rows.length>101)error('每批最多 100 个生成请求，请分批导入');
    }
    return rows;
  }
  async function workbook(bytes){
    const {entries,extract}=zip(bytes);
    const xml=async name=>parseXml(await extract(name));
    const book=await xml('xl/workbook.xml');
    if(all(book,'externalReference').length)error('Excel 存在外部链接，请移除后再导入');
    let rels;
    for(const name of entries.keys()){
      if(!name.endsWith('.rels'))continue;
      const links=all(await xml(name),'Relationship');
      if(links.some(r=>/^external$/i.test(r.getAttribute('TargetMode'))||/^(?:[a-z]+:|\/\/)/i.test(r.getAttribute('Target'))))
        error('Excel 存在外部链接，请移除后再导入');
      if(name==='xl/_rels/workbook.xml.rels')rels=links;
    }
    if(!rels)error('无法定位 Excel 工作表');
    const strings=entries.has('xl/sharedStrings.xml')?all(await xml('xl/sharedStrings.xml'),'si').map(rich):[];
    const seen=new Set();
    let rows=[];
    for(const node of all(book,'sheet')){
      const id=Array.from(node.attributes).find(attr=>attr.localName==='id')?.value;
      const target=rels.find(r=>id&&r.getAttribute('Id')===id)?.getAttribute('Target');
      const name=target?.startsWith('/')?target.slice(1):'xl/'+target;
      if(!/^xl\/worksheets\/[a-zA-Z0-9_.-]+\.xml$/.test(name)||seen.has(name))error('请只保留普通数据工作表');
      seen.add(name);
      const next=extractRows(await xml(name),strings);
      if(!next.length)continue;
      if(rows.length||/hidden/i.test(node.getAttribute('state')))error('请将待导入内容放入单个可见工作表');
      rows=next;
    }
    return convert(rows);
  }
  async function read(file){
    if(!file||file.size>MAX_FILE)error('导入文件不能超过 5 MB');
    const ext=String(file.name||'').split('.').pop().toLowerCase();
    if(!['txt','csv','xlsx'].includes(ext))error('请选择 TXT、CSV 或 XLSX 文件');
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(bytes.length>MAX_FILE)error('导入文件不能超过 5 MB');
    if(ext==='xlsx'){
      try{return await workbook(bytes);}
      catch(e){
        if(e instanceof RangeError||e instanceof TypeError||e instanceof DOMException)error('Excel 格式不受支持，请另存为 .xlsx 或 CSV 后导入');
        throw e;
      }
    }
    let text;
    if(bytes[0]===255&&bytes[1]===254)text=new TextDecoder('utf-16le').decode(bytes);
    else if(bytes[0]===254&&bytes[1]===255)text=new TextDecoder('utf-16be').decode(bytes);
    else text=decode(bytes);
    return textRows(text,ext);
  }
  const api={parse:text=>textRows(text,'paste'),read};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.sheetImport=api;
})(globalThis);
