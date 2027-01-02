import test from 'node:test'
import assert from 'node:assert/strict'
import {ask,clean,guess} from '../server/suggest.mjs'
import {Chat} from '../server/chat.mjs'
import {open} from '../server/db.mjs'
import {api} from '../server/http.mjs'
import {makeEnv,rawRequest,writeFile,waitUntil} from './helper.mjs'
import http from 'node:http'
import path from 'node:path'
import fs from 'node:fs'

function setup(t){
  const env=makeEnv(),db=open(env.home),cmd=[process.execPath,'-e','process.exit(1)','--']
  const chat=new Chat(db,{...env,cli:{codex:cmd},runners:{}})
  t.after(async()=>{if(!chat.closing)await chat.close();db.close();env.cleanup()})
  chat.register('t',{provider:'codex',text:'q'},env.root,Date.now())('n')
  db.prepare("INSERT INTO runs(id,thread_id,cwd,provider,status,started_at,ended_at,answer) VALUES('r','t',?,'codex','done',?,?,'a')").run(env.root,Date.now()-1000,Date.now())
  return chat
}
const request=chat=>chat.guess('t',{runId:'r'})
const idle=chat=>Promise.all([...chat.guesses].map(t=>t.done))

test('预热和发话共用建议开关，群聊、对比、定时、派活都关',async t=>{
  const c=setup(t),seen=[]
  c.runners.claude={warm:o=>seen.push(o.suggest)}
  for(const o of [{},{grp:{}},{compare:true},{scheduleId:'s'},{job:{}}])await c.warmUp({provider:'claude',...o})
  c.settings.patch({suggest:false})
  await c.warmUp({provider:'claude'})
  assert.deepEqual(seen,[true,false,false,false,false,false])
})
test('只猜最新两分钟内可发送的普通 GPT 会话，缺轮次也回 202',async t=>{
  const c=setup(t),db=c.db
  let calls=0
  c.guesser=async()=>{calls++;return '继续'}
  for(const b of [undefined,{}, {runId:'old'}])assert.deepEqual(await c.guess('t',b),[202,{}])
  for(const sql of ["UPDATE runs SET status='running'","UPDATE runs SET provider='claude'","UPDATE runs SET ended_at=ended_at-121000",
    "INSERT INTO quotas VALUES('w','codex','codex/10080m',90,NULL,1,'w')",
    "UPDATE runs SET review_id='j'","UPDATE natives SET origin='scheduled'","UPDATE natives SET origin='subagent'",
    "UPDATE natives SET state='missing'","UPDATE threads SET grp='{}'","UPDATE threads SET kind='compare'",
    "INSERT INTO runs(id,thread_id,cwd,status,started_at) VALUES('new','t','w','done',9999999999999)"]){
    db.exec('SAVEPOINT change')
    db.exec(sql)
    assert.deepEqual(await request(c),[202,{}])
    db.exec('ROLLBACK TO change; RELEASE change')
    assert.equal(calls,0,sql)
  }
  await request(c);await idle(c)
  assert.equal(c.suggestions.get('t').text,'继续')
  assert.equal(calls,1)
})
test('失败和缓存淘汰都不重猜，五分钟后清理尝试记录',async t=>{
  const c=setup(t)
  let calls=0
  c.guesser=async()=>{calls++;throw Error('failed')}
  c.guessed.set('old',Date.now()-300001)
  await Promise.all([request(c),request(c)]);await idle(c)
  assert.equal(c.guessed.has('old'),false)
  assert.equal(c.suggestions.size,0)
  c.suggested('t','r','继续')
  for(let i=0;i<51;i++)c.suggested(String(i),String(i),'继续')
  assert.equal(c.suggestions.has('t'),false)
  await request(c)
  assert.equal(calls,1)
})
test('HTTP 带上轮次才猜，关设置取消任务，关闭等待退出',async t=>{
  const c=setup(t),app=api(c.db,c,path.dirname(c.settings.file)),server=http.createServer(app.handle)
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  t.after(async()=>{server.close();await app.stop()})
  const call=(path,body,method='POST')=>rawRequest(server.address().port,{path,method,body,headers:{'x-ai-hub':'1'}})
  const signals=[]
  c.guesser=(cmd,q,a,ms,signal)=>new Promise(ok=>{
    signals.push(signal)
    signal.addEventListener('abort',()=>setTimeout(()=>ok('晚了'),20))
  })
  const url='/api/threads/t/guess'
  assert.equal((await call(url,{})).status,202)
  assert.equal(signals.length,0)
  assert.equal((await call(url,{runId:'r'})).status,202)
  assert.equal((await call('/api/settings',{suggest:false},'PATCH')).status,200)
  assert.equal(signals[0].aborted,true)
  await idle(c)
  c.settings.patch({suggest:true})
  c.db.exec("UPDATE runs SET id='r2'")
  await c.guess('t',{runId:'r2'})
  await c.close()
  assert.equal(signals[1].aborted,true)
  assert.equal(c.guesses.size,0)
  assert.equal(c.suggestions.size,0)
})
test('新一轮开始就取消同会话的猜测',async t=>{
  const c=setup(t)
  c.guesser=(cmd,q,a,ms,signal)=>new Promise(ok=>signal.addEventListener('abort',()=>ok('晚了')))
  await request(c)
  const [task]=c.guesses
  c.snaps.take=async()=>{throw Error('stop before runner')}
  await assert.rejects(c.start({threadId:'t',provider:'codex',cwd:c.sourceHome,text:'q'}))
  assert.ok(task.controller.signal.aborted)
  await task.done
  assert.equal(c.suggestions.size,0)
})
test('假进程在启动中或启动后取消，都等退出',async t=>{
  const env=makeEnv(),flag=path.join(env.root,'ready')
  t.after(()=>env.cleanup())
  const fake=writeFile(path.join(env.root,'fake.mjs'),"import fs from 'node:fs';fs.writeFileSync(process.argv[2],String(process.pid));setInterval(()=>{},1000)")
  for(const early of [true,false]){
    const a=new AbortController(),p=guess([process.execPath,fake,flag],'q','a',5000,a.signal)
    if(!early)await waitUntil(()=>fs.existsSync(flag))
    a.abort()
    assert.equal(await p,'')
    if(!early)assert.throws(()=>process.kill(Number(fs.readFileSync(flag)),0))
    fs.rmSync(flag,{force:true})
  }
})

test('只留一句能直接发的话，猜不准就当没有',()=>{
  assert.equal(clean('「继续做第二步」\n'),'继续做第二步')
  assert.equal(clean('想一想……\n先做第一个'),'先做第一个')
  for(const s of ['NONE','none.','','  ',undefined,'长'.repeat(81)])assert.equal(clean(s),'')
})
test('太长的问答只取头尾，不把整段都发出去',()=>{
  const p=ask('问'.repeat(5000),'头'+'答'.repeat(20000)+'尾')
  assert.ok(p.length<6500)
  assert.ok(p.includes('头')&&p.includes('尾\n</ai>'))
})
