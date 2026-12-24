const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const {createLibrary}=require('../src/library.cjs');

async function setup(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'huajing-library-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const media=path.join(dir,'temporary-media');
  const folder=path.join(dir,'chosen');
  await fs.mkdir(media);
  await fs.mkdir(folder);
  const record={id:'record-id',type:'image',modelId:'test',modelName:'测试模型',prompt:'青山',actualRatio:'3:2',
    baseUrl:'https://example.com/?key=secret',apiKey:'secret',taskId:'secret',files:['a.png','b.png'],status:'complete'};
  const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
  for(const name of record.files)await fs.writeFile(path.join(media,name),bytes);
  const ctx={dir,folder,media,record,bytes,persisted:0,dialogs:0,notices:[],records:[record],chosen:folder};
  ctx.boot=()=>{
    ctx.library=createLibrary({
      ipcMain:{handle(name,handler){
        assert.equal(name,'library:action');
        ctx.invoke=(action,fields={})=>handler(null,{action,...fields});
      }},
      requireLicense(){if(ctx.locked)throw new Error('locked');},
      dialog:{
        showOpenDialog:async()=>{ctx.dialogs++;return {canceled:!ctx.chosen,filePaths:[ctx.chosen]};},
        showSaveDialog:async()=>({canceled:!ctx.rename,filePath:ctx.rename}),
        showMessageBox:async()=>({response:ctx.confirm?1:0})
      },
      shell:{showItemInFolder:file=>{ctx.located=file;},openPath:()=>''},
      getWindow:()=>null,files:()=>({dir,media}),getRecords:()=>ctx.records,
      availableMedia:(id,index)=>{
        if(!ctx.records.includes(record)||record.id!==id||!record.files[index])throw new Error('expired');
        return {record,file:path.join(media,record.files[index])};
      },
      persistRecords:async()=>{ctx.persisted++;},emit:(_,msg)=>ctx.notices.push(msg),
      storeReferences:inputs=>inputs
    });
  };
  ctx.serve=url=>ctx.library.serve({url,headers:new Headers({Range:'bytes=0-1'})},{fetch:(uri,{headers})=>{
    assert.equal(headers.Range,'bytes=0-1');
    return fs.readFile(fileURLToPath(uri));
  }});
  ctx.boot();
  return ctx;
}

test('收藏原图独立于历史，重启后可浏览、分类、引用。索引不含接口详情',async t=>{
  const c=await setup(t);
  assert.equal(await c.invoke('favorite',{id:c.record.id,index:0}),true);
  assert.deepEqual(c.record.savedIndices,[0]);
  assert.equal(c.persisted,1);
  c.records=[];
  await fs.rm(c.media,{recursive:true});
  c.boot();
  const {items:[item]}=await c.invoke('list');
  assert.equal(item.favorite,true);
  assert.equal(item.record.prompt,'青山');
  assert.equal(item.record.actualRatio,'3:2');
  assert.equal(JSON.stringify(item).includes(c.folder),false);
  assert.equal((await fs.readFile(path.join(c.dir,'works-library-v1.json'),'utf8')).includes('secret'),false);
  assert.deepEqual(await c.serve(item.url),c.bytes);
  const [ref]=await c.invoke('reference',{uid:item.uid});
  assert.deepEqual(ref.bytes,c.bytes);
  await c.invoke('classify',{uid:item.uid,project:'短剧'});
  await c.invoke('star',{uid:item.uid,value:false});
  const updated=(await c.invoke('list')).items[0];
  assert.equal(updated.favorite,false);
  assert.equal(updated.project,'短剧');
  await c.invoke('show',{uid:item.uid});
  assert.equal(path.dirname(c.located),c.folder);
  assert.equal(await c.invoke('remove',{uid:item.uid}),false);
  c.confirm=true;
  assert.equal(await c.invoke('remove',{uid:item.uid}),true);
  assert.deepEqual(await fs.readFile(c.located),c.bytes);
  assert.equal((await c.serve(item.url)).status,404);
});

test('初始不自动保存，选目录可取消，并发和自动保存不重复写同一作品',async t=>{
  const c=await setup(t);
  await c.library.autoSave(c.record);
  assert.equal(c.dialogs,0);
  assert.equal(c.record.savedIndices,undefined);
  c.chosen=null;
  assert.equal(await c.library.saveResult(c.record.id,0),false);
  assert.equal(await c.invoke('configure',{automatic:true}),null);
  c.chosen=c.folder;
  await c.invoke('configure',{automatic:true,project:'测试项目'});
  c.boot();
  await Promise.all([c.library.autoSave(c.record),c.library.saveResult(c.record.id,0),c.invoke('favorite',{id:c.record.id,index:0})]);
  assert.deepEqual(c.record.savedIndices,[0,1]);
  assert.equal(c.dialogs,3);
  assert.equal((await fs.readdir(c.folder)).length,2);
  const list=await c.invoke('list');
  assert.equal(list.items.length,2);
  assert.equal(list.items[0].project,'测试项目');
  assert.equal(list.items.filter(i=>i.favorite).length,1);
});

test('另存为和批量索引保留原文件，拒绝覆盖、临时目录与任意路径读取',async t=>{
  const c=await setup(t);
  const input={id:c.record.id,index:0};
  c.chosen=c.media;
  await assert.rejects(c.library.saveResult(input.id,0),/临时文件夹/);
  c.rename=path.join(c.folder,'new.png');
  await c.invoke('saveAs',input);
  await assert.rejects(c.invoke('saveAs',input),/同名文件/);
  assert.deepEqual(await fs.readFile(c.rename),c.bytes);
  c.rename=path.join(c.folder,'file.exe');
  await assert.rejects(c.invoke('saveAs',input),/原文件格式/);
  await assert.rejects(c.invoke('show',{uid:'../../file'}),/作品不存在/);
  const batch=path.join(c.folder,'batch.png');
  await fs.writeFile(batch,c.bytes);
  await c.library.indexBatch([{...input,index:1,file:batch}]);
  assert.equal(c.library.markSaved(input.id,1),true);
  assert.equal(c.library.markSaved(input.id,1),false);
  const data=await c.invoke('list');
  assert.equal(data.items.length,2);
  await fs.unlink(batch);
  assert.equal((await c.serve(data.items[0].url)).status,404);
  c.locked=true;
  assert.equal((await c.serve(data.items[1].url)).status,404);
  await assert.rejects(c.invoke('list'),/locked/);
});

test('目录不可用时自动保存不会把生成任务改为失败，损坏的作品索引不会被覆盖',async t=>{
  const c=await setup(t);
  await c.invoke('configure',{automatic:true});
  await fs.rmdir(c.folder);
  await c.library.autoSave(c.record);
  assert.equal(c.notices.length,1);
  assert.equal(c.record.status,'complete');
  assert.equal(c.record.savedIndices,undefined);
  const index=path.join(c.dir,'works-library-v1.json');
  await fs.writeFile(index,'broken');
  c.boot();
  await assert.rejects(c.invoke('configure',{automatic:false}),/作品索引/);
  assert.equal(await fs.readFile(index,'utf8'),'broken');
});

test('按日分目录后仍可快速保存并识别重复作品',async t=>{
  const c=await setup(t);
  await c.invoke('configure',{automatic:true,project:'项目A',byDay:true});
  await c.library.autoSave(c.record);
  await c.library.saveResult(c.record.id,0);
  const day=new Date().toLocaleDateString('sv-SE');
  const saved=await fs.readdir(path.join(c.folder,day));
  assert.equal(saved.length,2);
  assert.ok(saved.every(name=>name.includes('test-3x2')));
  assert.equal((await c.invoke('list')).items.length,2);
});
