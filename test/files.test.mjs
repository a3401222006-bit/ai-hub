import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,writeFile,writeLines,claudePath,codexPath,startApp,rawRequest} from './helper.mjs'
import {open} from '../server/db.mjs'
import {Snapshots} from '../server/snapshot.mjs'
import {Chat} from '../server/chat.mjs'
import {panel} from '../server/files.mjs'

async function project(t,extra=[],answer='**已完成**\n\n下一段'){
  const env=makeEnv()
  const cwd=path.join(env.root,'中文项目')
  const put=(name,data)=>writeFile(path.join(cwd,name),data)
  put('中文.txt','旧文')
  const use=(name,input)=>({type:'tool_use',id:name,name,input})
  writeLines(claudePath(env.sourceHome,'work','test.jsonl'),[
    {type:'user',uuid:'u',promptId:'p',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'编辑文件'}},
    {type:'assistant',uuid:'a',cwd,timestamp:'2026-01-01T00:00:01Z',message:{content:[
      use('Edit',{file_path:path.join(cwd,'中文.txt'),old_string:'原文',new_string:'旧文'}),
      use('TodoWrite',{todos:[{content:'改字',status:'completed'}]}),
      ...extra,
      {type:'text',text:answer}
    ]}}
  ])
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  const req=(action,body)=>app.req({path:'/api/threads/'+id+'/'+action,...body&&{method:'POST',headers:{'x-ai-hub':'1'},body}})
  return {env,cwd,id,put,req}
}

test('操作记录对比按行拆开 Windows 换行',async t=>{
  const {req}=await project(t,[{type:'tool_use',id:'win',name:'Edit',input:{file_path:'win.txt',old_string:'a\r\nb\r\n',new_string:'c\r\n'}}])
  const [r]=(await req('changes')).json().changes
  const d=(await req('diff?run='+r.runId+'&path=win.txt')).json()
  assert.deepEqual(d.hunks[0].lines,[['-','a'],['-','b'],['+','c']])
})

test('操作记录里的 ./ 路径归到同一文件，缺路径的编辑跳过',async t=>{
  const {req}=await project(t,[
    {type:'tool_use',id:'again',name:'Edit',input:{file_path:'./中文.txt',old_string:'旧文',new_string:'新文'}},
    {type:'tool_use',id:'missing',name:'Edit',input:{old_string:'甲',new_string:'乙'}}
  ])
  const [r]=(await req('changes')).json().changes
  assert.deepEqual(r.files,[{path:'中文.txt',status:'edit',add:2,del:2}])
})

test('改动摘要保留文件名里的下划线',async t=>{
  const {req}=await project(t,[],'改了 `user_name.js`')
  const [r]=(await req('changes')).json().changes
  assert.equal(r.summary,'改了 user_name.js')
})

test('一条编辑记录的内容格式不对，仍能看同轮其他文件',async t=>{
  const {req}=await project(t,[{type:'tool_use',id:'bad',name:'Edit',input:{file_path:'bad.txt',new_string:123}}])
  const [r]=(await req('changes')).json().changes
  assert.deepEqual(r.files,[{path:'中文.txt',status:'edit',add:1,del:1}])
})

test('列目录、找文件、中文名、从操作记录还原改动和任务',async t=>{
  const {put,req}=await project(t)
  put('资料/中文说明.md','你好')
  put('node_modules/中文.md','跳过')
  const list=(await req('files?dir=')).json()
  assert.equal(list.files[0].dir,true)
  assert.ok(list.files.find(f=>f.name==='node_modules').quiet)
  assert.deepEqual(list.files.find(f=>f.name==='中文.txt').changed,['claude'])
  let found // 找文件最多花 300 毫秒，电脑正忙时可能没找全，没找全就再找
  for(let i=0;i<20&&(!found||found.truncated);i++)found=(await req('find?q='+encodeURIComponent('中说'))).json()
  assert.equal(found.results[0].path,'资料/中文说明.md')
  const [r]=(await req('changes')).json().changes
  assert.equal(r.summary,'已完成')
  assert.equal(r.source,'tools')
  assert.deepEqual(r.files,[{path:'中文.txt',status:'edit',add:1,del:1}])
  const d=(await req('diff?run='+r.runId+'&path='+encodeURIComponent('中文.txt'))).json()
  assert.deepEqual(d.hunks[0].lines,[['-','原文'],['+','旧文']])
  assert.deepEqual((await req('tasks')).json().items,[{text:'改字',status:'done'}])
})

test('保存保留编码、换行、字节顺序标记，旧版本不能覆盖',async t=>{
  const {put,req}=await project(t)
  for(const [name,bytes,want] of [
    ['u.txt',Buffer.from('\ufeff中\r\n','utf8'),Buffer.from('\ufeff文\r\n')],
    ['w.txt',Buffer.from('\ufeff中\r\n','utf16le'),Buffer.from('\ufeff文\r\n','utf16le')],
    ['b.txt',Buffer.from('\ufeff中\r\n','utf16le').swap16(),Buffer.from('\ufeff文\r\n','utf16le').swap16()],
    ['g.txt',Buffer.from('d6d00d0a','hex'),Buffer.from('cec40d0a','hex')]
  ]){
    const f=put(name,bytes)
    const view=(await req('file?path='+name)).json()
    assert.equal(view.text,'中\r\n')
    const body={path:name,text:'文\n',hash:view.hash}
    assert.equal((await req('file',body)).status,200)
    assert.deepEqual(fs.readFileSync(f),want)
    assert.equal((await req('file',body)).status,409)
  }
  put('big',Buffer.alloc(2097153,65))
  const big=(await req('file?path=big')).json()
  assert.equal(big.truncated,true)
  assert.equal((await req('file',{path:'big',hash:big.hash,text:'x'})).status,403)
  assert.equal((await req('file',{path:'missing',text:'x'})).status,404)
})

test('同一项目有会话正在动文件，保存返回 409',async t=>{
  const {env,cwd,req,id}=await project(t)
  const view=(await req('file?path='+encodeURIComponent('中文.txt'))).json()
  const db=open(env.home)
  const chat=Object.assign(Object.create(Chat.prototype),{sourceHome:env.sourceHome,folders:new Set()})
  const files=panel(db,chat,env.home)
  const unlock=chat.lock(cwd)
  try{
    const result=await files.handle(id,'file',null,{path:view.path,hash:view.hash,text:'编辑'},(status,data)=>({status,data}))
    assert.equal(result.status,409)
    assert.equal(result.data.message,'AI 正在修改文件，请等它停止后再保存')
  }finally{unlock();await files.stop();db.close()}
})

test('打开前被换成别的文件，拒绝读取和覆盖',async t=>{
  const {req,put}=await project(t)
  const target=put('race.txt','旧字')
  const {hash}= (await req('file?path=race.txt')).json()
  const openFile=fs.promises.open
  let swap=false
  const real=fs.realpathSync.native(target)
  t.mock.method(fs.promises,'open',async function(file,...args){
    if(swap&&file===real){
      swap=false
      fs.renameSync(target,target+'.old')
      fs.writeFileSync(target,'换过了')
    }
    return openFile(file,...args)
  })
  for(const body of [undefined,{path:'race.txt',hash,text:'覆盖'}]){
    swap=true
    const res=await req(body?'file':'file?path=race.txt',body)
    assert.equal(res.status,403)
    assert.ok(!res.text.includes('换过了'))
    assert.equal(fs.readFileSync(target,'utf8'),'换过了')
    fs.unlinkSync(target)
    fs.renameSync(target+'.old',target)
  }
})

test('拒绝越界、设备、短名、数据流、目录联接和硬链接',async t=>{
  const {req,cwd,env,put}=await project(t)
  const outside=writeFile(path.join(env.root,'other','x.txt'),'秘密')
  for(const file of ['../other/x.txt','..\\other','/a','C:foo','C:\\x','\\\\server\\x','\\\\?\\C:\\x','x:stream','x.','a /x','a./x','NUL.txt','con','COM1','lpt²','foo~1.txt','x\0','a//b','.. /x']){
    assert.equal((await req('file?path='+encodeURIComponent(file))).status,403,file)
    assert.equal((await req('file',{path:file,text:'a'})).status,403,file)
    assert.equal((await req('files?dir='+encodeURIComponent(file))).status,403,file)
  }
  fs.linkSync(outside,path.join(cwd,'hard.txt'))
  assert.equal((await req('file?path=hard.txt')).status,403)
  await t.test('目录联接',async t=>{
    try{fs.symlinkSync(path.dirname(outside),path.join(cwd,'link'),'junction')}
    catch(e){return t.skip('沙箱里建不了目录联接，'+e.code)}
    assert.equal((await req('file?path=link/x.txt')).status,403)
    assert.equal((await req('files?dir=link')).status,403)
    assert.equal(fs.readFileSync(outside,'utf8'),'秘密')
  })
})

test('Codex 大改动只截断对比，清单统计全部行',async t=>{
  const env=makeEnv()
  const cwd=path.join(env.root,'code')
  const target=writeFile(path.join(cwd,'a.js'),'新')
  const event=payload=>({type:'event_msg',timestamp:'2026-01-02T00:00:01Z',payload})
  writeLines(codexPath(env.sourceHome,'work.jsonl'),[
    {type:'session_meta',timestamp:'2026-01-02T00:00:00Z',payload:{cwd,source:'cli'}},
    event({type:'task_started',turn_id:'round'}),
    event({type:'item_completed',item:{type:'UserMessage',id:'u',text:'修改'}}),
    event({type:'item_completed',item:{type:'FileChange',id:'f',changes:[
      {path:target,kind:{type:'update'},diff:'@@ -1 +1,5001 @@\n-旧\n'+'+新\n'.repeat(5001)}
    ]}})
  ])
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  const get=async action=>(await app.req({path:'/api/threads/'+id+'/'+action})).json()
  const [r]=(await get('changes')).changes
  assert.deepEqual(r.files,[{path:'a.js',status:'edit',add:5001,del:1}])
  const d=await get('diff?run='+r.runId+'&path=a.js')
  assert.equal(d.truncated,true)
  assert.equal(d.hunks[0].lines.length,5000)
})

test('Codex 改动和计划，长记录从原文件只读补齐',async t=>{
  const env=makeEnv()
  const cwd=path.join(env.root,'code')
  const target=writeFile(path.join(cwd,'a.js'),'新')
  const event=payload=>({type:'event_msg',timestamp:'2026-01-02T00:00:01Z',payload})
  const log=writeLines(codexPath(env.sourceHome,'work.jsonl'),[
    {type:'session_meta',timestamp:'2026-01-02T00:00:00Z',payload:{cwd,source:'cli'}},
    event({type:'task_started',turn_id:'round'}),
    event({type:'item_completed',item:{type:'UserMessage',id:'u',text:'修改'}}),
    event({type:'item_completed',item:{type:'FileChange',id:'f',changes:[
      {path:target,kind:{type:'update'},diff:'@@ -3 +3 @@\n-原\n+'+'新'.repeat(4100)},
      {path:path.join(cwd,'b.js'),kind:{type:'update'},diff:'-旧\n+const marker = "@@"'}
    ]}}),
    event({type:'item_completed',item:{type:'FunctionCallOutput',id:'p',arguments:JSON.stringify({plan:[{step:'核对',status:'in_progress'}]})}}),
    event({type:'item_completed',item:{type:'FunctionCallOutput',id:'skip',status:'declined',arguments:JSON.stringify({plan:[{step:'发布',status:'completed'}]})}})
  ])
  const original=fs.readFileSync(log)
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  const get=async action=>(await app.req({path:'/api/threads/'+id+'/'+action})).json()
  const [r]=(await get('changes')).changes
  assert.deepEqual(r.files,[{path:'a.js',status:'edit',add:1,del:1},{path:'b.js',status:'edit',add:1,del:1}])
  assert.equal((await get('diff?run='+r.runId+'&path=a.js')).hunks[0].oldStart,3)
  assert.deepEqual((await get('tasks')).items,[{text:'核对',status:'doing'}])
  assert.deepEqual(fs.readFileSync(log),original)
})

test('影子仓库的增删、中文对比、历史图片和行数上限',async t=>{
  const {req,cwd,env,id,put}=await project(t)
  const snaps=new Snapshots(path.join(env.home,'snapshots'),env.sourceHome)
  put('图.png',Buffer.from([0,1,2]))
  put('gone.txt','a\n')
  const before=await snaps.take(cwd)
  put('图.png',Buffer.from([0,2,3]))
  put('中文.txt','新文\n')
  put('new.txt','一\n'.repeat(5100))
  fs.unlinkSync(path.join(cwd,'gone.txt'))
  const after=await snaps.take(cwd)
  const db=open(env.home)
  try{
    db.prepare("INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,before_ref,after_ref,answer) VALUES('r',?,?,'done',1e13,1e13+1,'claude',?,?,'完成')").run(id,cwd,before,after)
  }finally{db.close()}
  const r=(await req('changes')).json().changes[0]
  assert.equal(r.source,'snapshot')
  assert.equal(r.canUndo,true)
  assert.deepEqual(r.files.find(x=>x.path==='中文.txt'),{path:'中文.txt',status:'edit',add:1,del:1})
  assert.equal(r.files.find(x=>x.path==='gone.txt').status,'gone')
  const diff=async f=>(await req('diff?run=r&path='+encodeURIComponent(f))).json()
  assert.equal((await diff('中文.txt')).hunks[0].lines[0][1],'旧文')
  const big=await diff('new.txt')
  assert.equal(big.truncated,true)
  assert.equal(big.hunks[0].lines.length,5000)
  const img=await diff('图.png')
  for(const [side,bytes] of [['before','\0\x01\x02'],['after','\0\x02\x03']]){
    const u=new URL(img[side])
    assert.equal((await rawRequest(+u.port,{path:u.pathname})).text,bytes)
  }
})

test('快照没了，改动页从操作记录还原，不整页报错',async t=>{
  const {req,cwd,env,id,put}=await project(t)
  const snaps=new Snapshots(path.join(env.home,'snapshots'),env.sourceHome)
  const before=await snaps.take(cwd)
  put('中文.txt','新文\n')
  const after=await snaps.take(cwd)
  const db=open(env.home)
  try{
    db.prepare("INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,before_ref,after_ref,answer) VALUES('r',?,?,'done',1e13,1e13+1,'claude',?,?,'完成')").run(id,cwd,before,after)
  }finally{db.close()}
  fs.rmSync(path.join(env.home,'snapshots'),{recursive:true,force:true})
  const r=await req('changes')
  assert.equal(r.status,200)
  assert.equal(r.json().changes.find(x=>x.runId==='r').source,'tools')
})

test('删除任务后，没返回编号的新任务保留已有任务',async t=>{
  const env=makeEnv(),cwd=path.join(env.root,'tasks')
  writeFile(path.join(cwd,'a.txt'),'a')
  const create=(id,subject)=>({type:'tool_use',id,name:'TaskCreate',input:{subject}})
  writeLines(claudePath(env.sourceHome,'work','tasks.jsonl'),[
    {type:'user',uuid:'u',promptId:'p',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'做'}},
    {type:'assistant',uuid:'a',cwd,timestamp:'2026-01-01T00:00:01Z',message:{content:[
      create('1','一'),create('2','二'),
      {type:'tool_use',id:'3',name:'TaskUpdate',input:{taskId:'1',status:'deleted'}},
      create('4','三')
    ]}}
  ])
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  assert.deepEqual((await app.req({path:'/api/threads/'+id+'/tasks'})).json().items.map(x=>x.text),['二','三'])
})

test('桌面版清单的「往前一步」接在上一份后面算',async t=>{
  const env=makeEnv(),cwd=path.join(env.root,'plan')
  writeFile(path.join(cwd,'a.txt'),'a')
  const use=(id,input)=>({type:'tool_use',id,name:'mcp__ccd_turn__update_plan',input})
  writeLines(claudePath(env.sourceHome,'work','plan.jsonl'),[
    {type:'user',uuid:'u',promptId:'p',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'做'}},
    {type:'assistant',uuid:'a',cwd,timestamp:'2026-01-01T00:00:01Z',message:{content:[
      use('1',{items:[{content:'一',status:'in_progress'},{content:'二',status:'pending'},{content:'三',status:'pending'}]}),
      use('2',{advance:true}),use('3',{done:[2],start:3})
    ]}}
  ])
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  assert.deepEqual((await app.req({path:'/api/threads/'+id+'/tasks'})).json().items.map(x=>x.status),['done','done','doing'])
})
test('桌面版清单的「收尾」算全做完',async t=>{
  const env=makeEnv(),cwd=path.join(env.root,'planend')
  writeFile(path.join(cwd,'a.txt'),'a')
  const use=(id,input)=>({type:'tool_use',id,name:'mcp__ccd_turn__update_plan',input})
  writeLines(claudePath(env.sourceHome,'work','planend.jsonl'),[
    {type:'user',uuid:'u',promptId:'p',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'做'}},
    {type:'assistant',uuid:'a',cwd,timestamp:'2026-01-01T00:00:01Z',message:{content:[
      use('1',{items:[{content:'一',status:'in_progress'},{content:'二',status:'pending'},{content:'三',status:'pending'}]}),
      use('2',{advance:true}),use('3',{done:[2],start:3}),{type:'tool_use',id:'4',name:'mcp__ccd_turn__wrap_up',input:{recap:'好'}}
    ]}}
  ])
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  assert.deepEqual((await app.req({path:'/api/threads/'+id+'/tasks'})).json().items.map(x=>x.status),['done','done','done'])
})

test('一份文件里两种换行混着，只给看，不让存',async t=>{
  const {put,req}=await project(t)
  put('mix.sh','a\r\nb\nc\n')
  const f=(await req('file?path=mix.sh')).json()
  assert.equal(f.mixed,true)
  assert.equal((await req('file',{path:'mix.sh',hash:f.hash,text:'x'})).status,403)
})
