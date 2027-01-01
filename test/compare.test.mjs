import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdirSync,rmdirSync,writeFileSync} from 'node:fs'
import {scan} from '../server/importer.mjs'
import {makeEnv,waitUntil,writeLines,claudePath} from './helper.mjs'
import {open,uid} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {api} from '../server/http.mjs'

const providers=['claude','codex','antigravity']
async function rig(t,before=()=>{}){
  const env=makeEnv(),db=open(env.home),calls=[]
  const runner={async run(o){
    await before(o)
    const nativeId=o.nativeId||uid()
    if(!o.nativeId)o.onNative(nativeId)
    const {promise,resolve}=Promise.withResolvers()
    function finish(text='',status='done'){
      if(text)o.live.text(text)
      resolve({status})
    }
    const stop=()=>finish('','interrupted')
    calls.push({...o,nativeId,finish})
    return {done:promise,stop,kill:stop}
  }}
  const chat=new Chat(db,{...env,cli:Object.fromEntries(providers.map(p=>[p,['fake']])),runners:Object.fromEntries(providers.map(p=>[p,runner]))})
  chat.settings.patch({autoPick:false})
  const app=api(db,chat),server=createServer(app.handle)
  t.after(async()=>{
    app.stop()
    server.close()
    server.closeAllConnections()
    await chat.close()
    db.close()
    env.cleanup()
  })
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  const req=async(route,body)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{headers:{'x-ai-hub':'1'},method:body?'POST':'GET',body:JSON.stringify(body)})
    const data=await r.json()
    return {status:r.status,...data}
  }
  const question={cwd:env.root,text:'怎么做',providers}
  const create=async()=>{
    const r=await req('compares',question)
    assert.equal(r.status,202,JSON.stringify(r))
    return 'compares/'+r.id
  }
  return {chat,db,req,calls,question,create,env}
}

test('重试换掉的会话重新导入也不露出来，选中的那家能搜到',async t=>{
  const {env,db,chat,req,calls,create}=await rig(t)
  const url=await create()
  await waitUntil(()=>calls.length===3)
  const [old,b,c]=calls
  old.finish('不完整','error')
  b.finish('已完成')
  await waitUntil(()=>!chat.active.has(old.threadId)&&!chat.active.has(b.threadId))
  await req(url+'/retry',{provider:old.provider})
  await waitUntil(()=>calls.length===4)
  const next=calls.at(-1)
  next.finish('新答案')
  await waitUntil(()=>!chat.active.has(next.threadId))
  for(const o of [old,next]){
    writeLines(claudePath(env.sourceHome,'work',o.nativeId+'.jsonl'),[
      {type:'user',uuid:uid(),timestamp:'2026-01-01T00:00:01.000Z',message:{role:'user',content:'同题测试'}}
    ])
  }
  scan(db,env.sourceHome)
  const list=async()=> (await req('threads?all=1')).threads.map(x=>x.id)
  const search=async()=> (await req('search?q='+encodeURIComponent('同题'))).results.map(x=>x.threadId)
  assert.deepEqual(await list(),[])
  assert.deepEqual(await search(),[])
  assert.equal((await req('threads/'+old.threadId+'/send',{text:'继续'})).status,409)
  assert.equal((await req('threads/'+next.threadId+'/group',{})).status,409)
  assert.equal((await req('inbox')).items.length,0)
  assert.equal((await req(url+'/pick',{provider:next.provider})).threadId,next.threadId)
  await waitUntil(()=>!chat.active.has(c.threadId))
  assert.deepEqual(await list(),[next.threadId])
  assert.deepEqual(await search(),[next.threadId])
  assert.equal((await req(url+'/pick',{provider:b.provider})).threadId,b.threadId)
  assert.equal((await req('inbox')).items.length,0)
})

test('校验、并行只读、选定和接着聊',async t=>{
  const {chat,db,req,calls,question,create}=await rig(t)
  for(const change of [{providers:[]},{providers:['claude']},{providers:['claude','claude']},{providers:['x','codex']},{text:''},{images:['..']},{cwd:'x'}])
    assert.equal((await req('compares',{...question,...change})).status,400)
  let snapshots=0
  chat.snaps.take=async()=>{snapshots++;return null}
  const url=await create()
  await waitUntil(()=>calls.length===3)
  assert.equal(chat.folders.size,0)
  assert.ok(calls.every(o=>o.readOnly&&o.cwd===question.cwd))
  assert.deepEqual(calls.map(o=>[o.provider,/不要写实施计划/.test(o.text)]),[['claude',false],['codex',false],['antigravity',true]])
  const [a,b]=calls
  assert.equal((await req(url+'/pick',{provider:a.provider})).status,409)
  assert.equal((await req('threads/'+b.threadId+'/send',{text:'继续'})).status,409)
  assert.equal((await req('threads/'+b.threadId+'/run')).canSend,false)
  a.finish('好'.repeat(200001))
  await waitUntil(()=>!chat.active.has(a.threadId))
  assert.equal((await req(url)).members[0].answer.length,200001)
  for(let i=0;i<2;i++)assert.equal((await req(url+'/pick',{provider:a.provider})).threadId,a.threadId)
  await waitUntil(()=>!chat.active.size)
  assert.equal(snapshots,0)
  assert.equal((await req('compares')).compares.length,0)
  assert.equal((await req('compares?all=1')).compares.length,1)
  assert.equal((await req('threads/'+a.threadId+'/run')).canSend,true)
  assert.equal((await req('threads/'+a.threadId+'/send',{text:'继续'})).status,202)
  assert.ok(!calls.at(-1).readOnly)
  assert.doesNotMatch(calls.at(-1).text,/实施计划/)
  assert.ok(snapshots)
  assert.equal(db.prepare('SELECT count(*) n FROM runs WHERE before_ref IS NOT NULL').get().n,0)
})

test('启动中停止、重试连点、单家失败和收件箱',async t=>{
  const gate=Promise.withResolvers()
  const {chat,req,calls,create}=await rig(t,async o=>{
    if(o.provider==='claude')await gate.promise
    if(o.provider==='codex')throw Error('没登录')
  })
  try{
    const url=await create()
    const first=await req(url)
    assert.equal(first.members[0].status,'starting')
    assert.equal(first.members[1].status,'error')
    assert.equal((await req(url+'/stop',{provider:'claude'})).status,200)
    gate.resolve()
    await waitUntil(()=>calls.length===2&&chat.active.size===1)
    assert.equal((await req('inbox')).items.length,0)
    calls.find(c=>c.provider==='antigravity').finish('回答')
    await waitUntil(()=>!chat.active.size)
    assert.equal((await req('inbox')).items.length,1)
    const now=await req(url)
    assert.equal(now.members[0].status,'interrupted')
    assert.equal((await req('inbox')).items.length,1) // 只是读一遍不算看过
    assert.equal((await req(url+'/seen',{})).status,400)
    assert.equal((await req(url+'/seen',{at:now.updatedAt})).status,200)
    assert.equal((await req('inbox')).items.length,0)
    const retries=await Promise.all([1,2].map(()=>req(url+'/retry',{provider:'claude'})))
    assert.deepEqual(retries.map(x=>x.status).sort(),[202,409])
    assert.notEqual((await req(url)).members[0].threadId,first.members[0].threadId)
    await req('stop-all',{})
    await waitUntil(()=>!chat.active.size)
  }finally{gate.resolve()}
})

test('答完只提醒一次，停下的那家有内容也能选，藏着时不能复核',async t=>{
  const {chat,db,req,calls,create}=await rig(t),ended=[],emit=chat.emit
  chat.emit=(type,d)=>{if(type==='compare'&&d.ended)ended.push(d.id);emit(type,d)}
  const url=await create()
  await waitUntil(()=>calls.length===3)
  const [a,b,c]=calls
  a.live.text('先看文件。','1');a.live.tool('读取文件','a.txt');a.live.text('写到一半','2')
  await req(url+'/stop',{provider:a.provider})
  b.finish('已完成')
  await waitUntil(()=>chat.active.size===1)
  assert.equal(ended.length,0)
  c.finish('','error')
  await waitUntil(()=>!chat.active.size)
  assert.deepEqual(ended,[url.split('/')[1]])
  assert.equal((await req('inbox')).items[0].kind,'done')
  assert.equal((await req(url)).members[0].answer,'先看文件。\n\n写到一半')
  const run=db.prepare('SELECT id FROM runs WHERE thread_id=?').get(b.threadId).id
  assert.equal((await req('runs/'+run+'/review',{})).status,409)
  assert.equal((await req(url+'/pick',{provider:a.provider})).threadId,a.threadId)
  assert.equal((await req('threads/'+a.threadId+'/run')).canSend,true)
})

test('带图的能重试；看过一会儿再选也能马上接着聊；按旧回答点的不算',async t=>{
  const {chat,db,req,calls,question,env}=await rig(t),id=uid()
  mkdirSync(env.home+'/attachments',{recursive:true})
  writeFileSync(env.home+'/attachments/'+id+'.png','x')
  const url='compares/'+(await req('compares',{...question,images:[id]})).id
  await waitUntil(()=>calls.length===3)
  const [a,b]=calls
  assert.equal(a.images[0].type,'image/png')
  a.finish('','error');b.finish('已完成')
  await waitUntil(()=>chat.active.size===1)
  const seen=await req(url)
  assert.deepEqual(seen.images,[id])
  assert.equal((await req(url+'/retry',{provider:a.provider,threadId:a.threadId})).status,202)
  await waitUntil(()=>calls.length===4)
  assert.equal(calls[3].images[0].type,'image/png')
  assert.equal((await req(url+'/stop',{provider:a.provider,threadId:a.threadId})).status,409)
  db.prepare('UPDATE runs SET ended_at=ended_at-60000 WHERE thread_id=?').run(b.threadId)
  db.prepare('UPDATE threads SET updated_at=updated_at-60000 WHERE id=?').run(b.threadId)
  assert.equal((await req(url+'/pick',{provider:b.provider,threadId:b.threadId})).status,200)
  await waitUntil(()=>!chat.active.size)
  const sent=await req('threads/'+b.threadId+'/send',{text:'继续'})
  assert.equal(sent.status,202,sent.message)
})

test('工作目录已删时重试保留原回答',async t=>{
  const {chat,req,calls,question,create,env}=await rig(t)
  question.cwd=env.root+'/work'
  mkdirSync(question.cwd)
  const url=await create()
  await waitUntil(()=>calls.length===3)
  for(const c of calls)c.finish('已有回答','interrupted')
  await waitUntil(()=>!chat.active.size)
  assert.equal((await req(url)).members[0].answer,'已有回答')
  rmdirSync(question.cwd)
  const retry=await req(url+'/retry',{provider:'claude'})
  assert.equal((await req(url)).members[0].answer,'已有回答')
  assert.equal(retry.status,400)
})

test('结果没存成时不会一直显示在跑，能重试',async t=>{
  const {chat,db,req,calls,create}=await rig(t),url=await create()
  await waitUntil(()=>calls.length===3)
  for(const c of calls)c.finish('已完成')
  await waitUntil(()=>!chat.active.size)
  db.prepare("UPDATE runs SET status='running',answer=NULL WHERE thread_id=?").run(calls[0].threadId)
  const r=await req(url)
  assert.equal(r.members[0].status,'error');assert.match(r.members[0].error,/保存失败/);assert.equal(r.running,false)
  assert.equal((await req(url+'/retry',{provider:r.members[0].provider})).status,202)
})

test('旧库升级，重开时没有领到编号的也能重试',t=>{
  const env=makeEnv()
  let db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec('DROP TABLE compare_members; DROP TABLE compares; PRAGMA user_version=8')
  db.close()
  db=open(env.home)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
  db.exec("INSERT INTO compares VALUES('x','问','[]','w',1,NULL); INSERT INTO compare_members VALUES('x','codex','y',NULL,NULL,0)")
  db.close()
  db=open(env.home)
  const c=new Chat(db,env)
  assert.match(c.compares.list()[0].members[0].status,/error/)
  return c.close()
})
