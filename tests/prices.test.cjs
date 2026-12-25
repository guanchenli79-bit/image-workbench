'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseUnit,buildRows,exportSheet,importSheet}=require('../src/renderer/prices.js');

const models=[
  {id:'dream',resolutions:['1K','4K'],key:'not-for-export'},
  {id:'unavailable',adapter:'unsupported'},
  {id:'dream',resolutions:['1K','4K']},
  {id:'test'}
];
const endpoint='https://example.invalid/user/project-A';

test('单价保留六位小数，空白为未知，拒绝负数、非数值和越界金额',()=>{
  assert.equal(parseUnit('0'),0);
  assert.equal(parseUnit('.123456'),0.123456);
  assert.equal(parseUnit('   '),null);
  for(const bad of ['-1','0.0000009','1e3','1元','Infinity',NaN,{},null,1000001])assert.throws(()=>parseUnit(bad));
});

test('金额表导出不含端点和凭据，导入校验渠道、单位与重复项',async()=>{
  const rows=buildRows(models);
  assert.equal(rows.length,3);
  assert.equal(rows[2].resolution,'default');
  const prices=new Map([[rows[0].key,0],[rows[1].key,0.356]]);
  const exported=await exportSheet(endpoint,rows,prices);
  assert.doesNotMatch(exported,/example\.invalid|project-A|not-for-export/);
  const result=await importSheet(endpoint,rows,exported);
  assert.deepEqual(result.values,prices);
  assert.equal(result.skipped,0);
  const subset=await importSheet(endpoint,rows.slice(1),exported);
  assert.equal(subset.skipped,1);
  await assert.rejects(importSheet('https://other.invalid',rows,exported),/不一致/);
  await assert.rejects(importSheet(endpoint,rows,exported.replace('CNY','USD')),/人民币/);
  const bad=JSON.parse(exported);
  bad.prices.push(bad.prices[0]);
  await assert.rejects(importSheet(endpoint,rows,JSON.stringify(bad)),/重复/);
});

const tiered={
  id:'gpt-image-2.5-sunburst',
  resolutions:['1K','2K','4K'],
  defaultQuality:'auto',
  qualities:['auto','low','medium','high','xhigh','max']
};

test('按分辨率和画质独立存取，旧表仅沿用自动画质，不覆盖其他档位',async()=>{
  const legacy=buildRows([{id:tiered.id,resolutions:['1K']}]);
  const old=await exportSheet(endpoint,legacy,new Map([[legacy[0].key,0.03]]));
  assert.equal(JSON.parse(old).format,'huajing.unit-prices.v1');
  assert.equal(JSON.parse(old).prices[0].quality,undefined);
  const rows=buildRows([tiered]);
  assert.equal(rows.length,18);
  const imported=await importSheet(endpoint,rows,old);
  assert.equal(imported.values.size,1);
  const find=(quality,res='1K')=>rows.find(r=>r.quality===quality&&r.resolution===res);
  assert.equal(imported.values.get(find('auto').key),0.03);
  assert.equal(imported.values.has(find('medium').key),false);
  imported.values.set(find('xhigh').key,0.12);
  imported.values.set(find('max','2K').key,0.24);
  const data=await exportSheet(endpoint,rows,imported.values);
  assert.equal(JSON.parse(data).format,'huajing.unit-prices.v2');
  assert.deepEqual((await importSheet(endpoint,rows,data)).values,imported.values);
  const subset=await importSheet(endpoint,rows.filter(r=>r.quality==='auto'),data);
  assert.deepEqual(subset, {skipped:2,values:new Map([[find('auto').key,0.03]])});
  await assert.rejects(importSheet(endpoint,legacy,data),/没有匹配/);
  const malformed=JSON.parse(data);
  malformed.prices[0].quality=null;
  await assert.rejects(importSheet(endpoint,rows,JSON.stringify(malformed)),/画质/);
});

test('界面计价不跨画质或渠道，刷新本机单价后立即生效',()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const state={settings:{baseUrl:endpoint},imageModels:[tiered]};
  let saved=JSON.stringify([
    [JSON.stringify([tiered.id,'1K']),0.11],
    [JSON.stringify([tiered.id,'1K','low']),0.02],
    [JSON.stringify([tiered.id,'4K','high']),0]
  ]);
  const ctx=vm.createContext({state,document:{},localStorage:{getItem:k=>k==='huajing.prices.v1.'+endpoint?saved:null}});
  vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/prices.js'),'utf8'),ctx);
  const {unit}=ctx.prices;
  assert.equal(unit(tiered.id,'1K'),0.11);
  assert.equal(unit(tiered.id,'1K','auto'),0.11);
  assert.equal(unit(tiered.id,'1K','low'),0.02);
  assert.equal(unit(tiered.id,'1K','high'),null);
  assert.equal(unit(tiered.id,'4K','high'),0);
  state.settings.baseUrl='https://other.invalid';
  assert.equal(unit(tiered.id,'1K'),null);
  state.settings.baseUrl=endpoint;
  assert.equal(unit(tiered.id,'1K'),0.11);
  saved='[]';
  assert.equal(unit(tiered.id,'1K'),null);
});
