const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createProductionQueue,reconcileInterrupted}=require('../src/production.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(execute){
  const records=[],events=[],submitted=[];
  const queue=createProductionQueue({
    getRecords:()=>records,persist:async()=>{},notice:info=>events.push(info),
    prepare:value=>{if(!value)throw Error('missing');return {record:{id:value}};},
    submit:async({record})=>{submitted.push(record.id);await execute(record);}
  });
  return {queue,records,events,submitted};
}
test('排队前整批校验，数量和并发越界时不发出请求',async()=>{
  const {queue,records,submitted}=setup(()=>{});
  await assert.rejects(queue.add(['1',null],2),/第 2/);
  await assert.rejects(queue.add(Array(101).fill('a'),2));
  await assert.rejects(queue.add(['1'],5));
  assert.deepEqual(records,[]);assert.deepEqual(submitted,[]);
});
test('并发计入异步任务，暂停后完成不加单，取消只移除未发出的请求',async()=>{
  const {queue,records,submitted}=setup(record=>{record.status='pending';});
  await queue.add(['A','B','C','D'],2);await tick();
  assert.deepEqual(submitted,['A','B']);
  await queue.control('pause');
  records[0].status='complete';queue.pump();await tick();assert.equal(submitted.length,2);
  await queue.control('resume');await tick();assert.deepEqual(submitted,['A','B','C']);
  await queue.control('cancel');records[1].status='complete';queue.pump();
  await tick();assert.equal(submitted.length,3);assert.equal(records[3].status,'cancelled');
});
test('提交失败后暂停且不会自动重发，查询失败不重复扣费',async()=>{
  const {queue,records,submitted}=setup(r=>{if(r.id==='A')throw new Error('模拟失败');r.status='pending';});
  await queue.add(['A','B','C'],1);await tick();
  assert.equal(records[0].status,'failed');assert.equal(queue.state().paused,true);
  await queue.control('resume');await tick();assert.deepEqual(submitted,['A','B']);
  records[1].status='failed';queue.stopOnFailure(records[1]);queue.pump();
  await tick();assert.deepEqual(submitted,['A','B']);assert.equal(queue.state().paused,true);
});
test('重启恢复任务编号、下载票据，未发出的排队任务不重新生成',()=>{
  const list=[{status:'submitting',taskId:'job'},{status:'queued'},{status:'submitting'},
    {status:'submitting',downloadTicket:'test',retryUntil:Date.now()+5000},{status:'complete'}];
  assert.ok(reconcileInterrupted(list));
  assert.deepEqual(list.map(x=>x.status),['pending','cancelled','failed','failed','complete']);
  assert.match(list[2].error,/扣费/);assert.match(list[3].error,/重试下载/);
  assert.equal(reconcileInterrupted(list),false);
});
