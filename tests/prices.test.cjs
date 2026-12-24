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
