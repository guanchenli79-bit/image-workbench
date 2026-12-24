'use strict';
const {randomUUID}=require('node:crypto');

// Persist the intent before submitting. Never reissue a POST on restart.
function reconcileInterrupted(records){
  let changed=false;
  for(const r of records){
    if(r.status==='queued'){
      r.status='cancelled';r.error='上次退出时尚未提交，可引用参数后重新创建';changed=true;
    }else if(r.status==='submitting'||(r.status==='pending'&&!r.taskId)){
      r.status=r.taskId?'pending':'failed';
      if(!r.taskId)r.error=r.downloadTicket&&r.retryUntil>Date.now()?'上次下载中断，请重试下载':'上次提交中断，未收到任务编号。请先在渠道核对是否扣费，避免重复生成';
      changed=true;
    }
  }
  return changed;
}

function createProductionQueue({getRecords,persist,prepare,submit,notice}){
  let waiting=[],paused=false,limit=2,writing=false;
  const launching=new Set();
  const state=()=>({paused,limit,waiting:waiting.filter(j=>getRecords().includes(j.record)).length});
  function update(){notice(state());}
  function pump(){
    const all=new Set(getRecords());
    waiting=waiting.filter(j=>all.has(j.record));
    if(!paused&&!writing){
      const occupied=new Set([...launching,...[...all].filter(r=>r.batchId&&['submitting','pending'].includes(r.status))]);
      while(waiting.length&&occupied.size<limit){
        const job=waiting.shift();
        const r=job.record;
        r.status='submitting';
        launching.add(r);occupied.add(r);
        Promise.resolve().then(async()=>{
          await persist();
          if(!getRecords().includes(r))return;
          await submit(job);
        }).catch(async error=>{
          if(!getRecords().includes(r))return;
          if(r.status==='submitting'){r.status='failed';r.error=error.message;}
          // Stop amplifying auth, balance and transport errors. No automatic POST retries.
          if(waiting.length){paused=true;notice({...state(),message:'提交异常，已暂停后续任务。请检查历史记录后再继续'});}
          await persist().catch(()=>{paused=true;});
        }).finally(()=>{launching.delete(r);pump();});
      }
    }
    update();
  }
  async function add(inputs,parallel){
    if(writing)throw new Error('请等待上一批任务加入队列');
    if(!Array.isArray(inputs)||!inputs.length||inputs.length>100)throw new Error('每批请提交 1 到 100 个生成请求');
    if(!Number.isInteger(parallel)||parallel<1||parallel>4)throw new Error('并发数请选择 1 到 4');
    if(waiting.length+inputs.length>150)throw new Error('等待任务较多，请稍后再试');
    const jobs=inputs.map((input,index)=>{
      try{return prepare(input);}catch(error){throw new Error('第 '+(index+1)+' 个请求：'+error.message);}
    });
    const id=randomUUID();
    jobs.forEach(({record},i)=>Object.assign(record,{batchId:id,batchNumber:i+1,status:'queued'}));
    writing=true;
    const rs=jobs.map(j=>j.record);
    getRecords().unshift(...rs);
    try{
      await persist();
      if(!waiting.length&&!getRecords().some(r=>r.batchId&&['pending','submitting'].includes(r.status)))limit=parallel;
      waiting.push(...jobs);
    }catch(error){
      for(const record of rs){
        const i=getRecords().indexOf(record);
        if(i>=0)getRecords().splice(i,1);
      }
      throw error;
    }finally{writing=false;pump();}
    return {id,count:jobs.length,...state()};
  }
  async function control(command,value){
    if(writing&&command!=='status')throw new Error('任务正在入队，请稍后再试');
    if(command==='status')return state();
    if(command==='pause')paused=true;
    else if(command==='resume')paused=false;
    else if(command==='limit'&&Number.isInteger(value)&&value>=1&&value<=4)limit=value;
    else if(command==='cancel'){
      for(const {record:r} of waiting){r.status='cancelled';r.error='已取消，未提交到渠道';}
      waiting=[];paused=false;await persist();
    }else throw new Error('未知队列操作');
    pump();return state();
  }
  function stopOnFailure(record){
    if(!record.batchId||record.status!=='failed'||!waiting.some(j=>j.record.batchId===record.batchId))return;
    paused=true;
    notice({...state(),message:'批次中有任务失败，已暂停排队。请检查历史后再继续'});
  }
  return {add,control,pump,state,stopOnFailure};
}
module.exports={createProductionQueue,reconcileInterrupted};
