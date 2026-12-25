'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {deflateRawSync,crc32}=require('node:zlib');
const {read,parse}=require('../src/renderer/sheet.js');

function local(name,data){return new File([data],name);}
function zip(entries,store){
  const contents=[],entriesData=[];
  let offset=0;
  for(const [name,xml] of Object.entries(entries)){
    const data=Buffer.from(xml),nameBytes=Buffer.from(name);
    const bytes=store?data:deflateRawSync(data);
    const head=Buffer.alloc(30),info=Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20,4);
    head.writeUInt16LE(store?0:8,8);
    head.writeUInt32LE(crc32(data),14);
    head.writeUInt32LE(bytes.length,18);
    head.writeUInt32LE(data.length,22);
    head.writeUInt16LE(nameBytes.length,26);
    info.writeUInt32LE(0x02014b50);
    head.copy(info,6,4,30);
    info.writeUInt32LE(offset,42);
    contents.push(head,nameBytes,bytes);
    entriesData.push(info,nameBytes);
    offset+=head.length+nameBytes.length+bytes.length;
  }
  const central=Buffer.concat(entriesData);
  const end=Buffer.alloc(22),n=Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(n,8);
  end.writeUInt16LE(n,10);
  end.writeUInt32LE(central.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...contents,central,end]);
}
function workbook(row,extras={},store=false){
  const entries={
    'xl/workbook.xml':'<workbook xmlns:r="urn:rels"><sheets><sheet name="数据" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml':'<sst><si><r><t>青</t></r><r><t>山</t></r></si></sst>',
    'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="2">'+row+'</row></sheetData></worksheet>',
    ...extras
  };
  return local('画境.xlsx',zip(entries,store));
}
function dom(t){
  const original=global.DOMParser;
  // Existing build dependency stands in for Chromium DOMParser in the Node test runtime only.
  global.DOMParser=require('@xmldom/xmldom').DOMParser;
  t.after(()=>{if(original)global.DOMParser=original;else delete global.DOMParser;});
}

test('TXT 按行保留逗号，CSV 处理多行引号与乱序表头，粘贴表格可不带表头',async()=>{
  assert.deepEqual(await read(local('a.txt','雪, 云\n\n夜, 星')), [{prompt:'雪, 云'},{prompt:'夜, 星'}]);
  assert.deepEqual(await read(local('a.CSV','\uFEFF数量,提示词,模型名,分辨率,画幅比例\r\n2,"雪, ""云""\n平视",test,2k,16：9')),
    [{count:2,prompt:'雪, "云"\n平视',modelId:'test',resolutionId:'2K',presetId:'16:9'}]);
  assert.deepEqual(parse('春风\t\t自动\t默认\t5\r\n晨雾\tgpt\t9:16'),
    [{prompt:'春风',count:5,presetId:'auto',resolutionId:'default'},{prompt:'晨雾',modelId:'gpt',presetId:'9:16'}]);
  assert.deepEqual(parse('12,model,,4K,100'),[{prompt:'12',modelId:'model',resolutionId:'4K',count:100}]);
});
test('数量非法、过量、漏填、未知列、乱码和公式全部停止导入',async()=>{
  for(const value of ['0','-1','2.1','5张','2e3'])assert.throws(()=>parse('提示词,数量\n图,'+value),/数量必须/);
  assert.throws(()=>parse('提示词,数量\n图,99\n鸟,2'),/100/);
  assert.throws(()=>parse('云\n'.repeat(101)),/100/);
  assert.throws(()=>parse('模型,提示词,数量\ngpt,,3'),/第 2 行缺少提示词/);
  assert.throws(()=>parse('提示词,数目,比例\n图,5,1:1'),/表头/);
  assert.throws(()=>parse('提示词,数量,张数\n图,3,4'),/重复/);
  assert.throws(()=>parse('云,model,0.3333,1K,2'),/比例格式/);
  assert.throws(()=>parse('云,model,1:1,1K,2,高,3'),/多余列/);
  assert.throws(()=>parse('=TODAY()'),/公式/);
  assert.throws(()=>parse('"云,3'),/双引号/);
  await assert.rejects(read(local('a.xls','')),/XLSX/);
  await assert.rejects(read(local('a.csv',Uint8Array.of(255,255,255))),/编码/);
  await assert.rejects(read({size:6*1024*1024}),/5 MB/);
});
test('XLSX 支持 DEFLATE 和未压缩条目、稀疏列、共享富文本与数字数量',async t=>{
  dom(t);
  const row='<c r="A2" t="s"><v>0</v></c><c r="C2" t="inlineStr"><is><t>4:3</t></is></c><c r="E2"><v>7</v></c>';
  for(const store of [true,false])assert.deepEqual(await read(workbook(row,{},store)),[{prompt:'青山',presetId:'4:3',count:7}]);
});
test('XLSX 不读取公式、外链、多个非空工作表、异常压缩包或超限 XML',async t=>{
  dom(t);
  const row='<c r="A2" t="s"><v>0</v></c>';
  await assert.rejects(read(workbook(row+'<c r="E2"><f>SUM(1,2)</f><v>3</v></c>')),/公式/);
  await assert.rejects(read(workbook(row,{'_rels/.rels':'<Relationships><Relationship TargetMode="External" Target="https://example.com"/></Relationships>'})),/外部链接/);
  await assert.rejects(read(workbook(row,{'xl/sharedStrings.xml':'<!DOCTYPE ss><sst></sst>'})),/外部声明/);
  await assert.rejects(read(workbook(row,{'xl/oversize.xml':'x'.repeat(4*1024*1024+1)})),/过大/);
  await assert.rejects(read(workbook(row,{
    'xl/workbook.xml':'<workbook xmlns:r="urn:rels"><sheets><sheet r:id="rId1"/><sheet r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row>'+row+'</row></sheetData></worksheet>'
  })),/单个可见工作表/);
  await assert.rejects(read(local('a.xlsx','damage')),/文件损坏/);
});

test('batch quality is optional, follows quantity and accepts named columns',()=>{
  assert.deepEqual(parse('森林,gpt-image-2,16:9,2K,3'),[{prompt:'森林',modelId:'gpt-image-2',presetId:'16:9',resolutionId:'2K',count:3}]);
  assert.equal(parse('山景,gpt-image-2,3:2,2K,2,高')[0].quality,'high');
  assert.deepEqual(parse('画质\t提示词\n超高\t小鹿\nMAX\t云'),[{prompt:'小鹿',quality:'xhigh'},{prompt:'云',quality:'max'}]);
  assert.throws(()=>parse('提示词,quality\n森林,ultra'),/画质/);
});
