import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {makeEnv,waitUntil} from './helper.mjs'
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {api} from '../server/http.mjs'
function rig(t,{runner}){
  const env=makeEnv(),db=open(env.home),cwd=path.join(env.root,'work')
  fs.mkdirSync(cwd);fs.writeFileSync(path.join(cwd,'a.txt'),'one\n')
  const chat=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli:{claude:['fake'],codex:['fake'],antigravity:['fake']},runners:{claude:runner,codex:runner,antigravity:runner}})

  const app=api(db,chat),server=createServer(app.handle)
  clearTimeout(chat.firstClean)
  t.after(async()=>{app.stop();await chat.close();server.close();server.closeAllConnections?.();db.close();env.cleanup()})
  return new Promise(ok=>server.listen(0,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port
    const req=async(p,body,headers={'x-ai-hub':'1'})=>{
      const r=await fetch(url+'/api/'+p,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)})
      return {status:r.status,body:await r.json().catch(()=>null)}
    }
    ok({db,cwd,chat,req})
  }))
}

test('从 6 升到 7，重开仍能用',t=>{
  const env=makeEnv()
  t.after(()=>env.cleanup())
  let db=open(env.home)
  db.exec('ALTER TABLE runs DROP COLUMN unsent; ALTER TABLE reviews DROP COLUMN kind; ALTER TABLE reviews DROP COLUMN question; ALTER TABLE reviews DROP COLUMN role; PRAGMA user_version=6')
  db.close()
  for(let i=0;i<2;i++){
    db=open(env.home)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
    db.prepare('SELECT unsent FROM runs')
    db.prepare('SELECT kind,question,role FROM reviews')
    db.close()
  }
})

async function start(t){
  const turns=[]
  const runner={async run({nativeId,onNative}){
    if(!nativeId)onNative('n')
    const {promise,resolve}=Promise.withResolvers()
    turns.push(resolve)
    return {done:promise,stop(){},steer:async()=>false}
  }}
  const ctx=await rig(t,{runner})
  const {chat,cwd,req}=ctx
  chat.snaps.take=async()=>null
  const {threadId:id}=(await req('chats',{cwd,provider:'claude',text:'一',model:'sonnet'})).body
  const send=(text,mode='queue')=>req('threads/'+id+'/send',{text,mode})
  const finish=async status=>{
    const run=chat.active.get(id)
    turns.shift()({status})
    await run.finished
    if(chat.active.has(id))await waitUntil(()=>turns.length)
    return chat.view(id).runs.find(r=>r.id===run.id)
  }
  return {...ctx,id,send,finish}
}
test('普通接力快照写完前，数据库能恢复，当前界面不显示退回',async t=>{
  const {db,chat,send,id,finish}=await start(t)
  const gate=Promise.withResolvers(),waiting=Promise.withResolvers()
  chat.snaps.take=()=>{waiting.resolve();return gate.promise}
  const old=chat.active.get(id)
  await send('二')
  await send('三')
  const handoff=finish('done')
  try{
    await waiting.promise
    const prev=db.prepare('SELECT unsent FROM runs WHERE id=?')
    assert.deepEqual(JSON.parse(prev.get(old.id).unsent),['二','三'])
    assert.equal(chat.view(id).runs.find(r=>r.id===old.id).unsent,undefined)
    gate.resolve(null)
    await handoff
    assert.equal(prev.get(old.id).unsent,null)
    assert.deepEqual(chat.active.get(id).queue.map(q=>q.text),['三'])
    await finish('done')
    await finish('done')
  }finally{gate.resolve(null)}
})

test('停止保留队列、遮住密钥，清空检查请求头',async t=>{
  const {req,id,send,finish}=await start(t)
  await send('sk-abcdefghijklmnopqr')
  await req('threads/'+id+'/stop',{})
  const r=await finish('interrupted')
  assert.deepEqual(r.unsent,['[已遮住]'])
  const url='runs/'+r.id+'/unsent/clear'
  assert.equal((await req(url,{},{})).status,403)
  assert.equal((await req(url,{},{'x-ai-hub':'1',origin:'https://bad.test'})).status,403)
  assert.deepEqual((await req(url,{key:'甲'})).body.unsent,['[已遮住]'])
  assert.deepEqual((await req(url,{key:'甲'})).body.unsent,['[已遮住]']) // 回信丢了，同一个窗口能再领
  const cleared=(await req('threads/'+id+'/run')).body.runs[0]
  assert.ok(!('unsent' in cleared))
  assert.equal(cleared.error,null)
  assert.deepEqual((await req(url,{})).body.unsent,[]) // 另一个窗口晚一步，领不到第二遍
})
test('出错保留排队的话，只看最新的五小时额度',async t=>{
  const {db,send,finish,id,chat}=await start(t)
  const resetsAt=Date.now()+60000
  const add=db.prepare("INSERT INTO quotas VALUES(?,'claude','claude/300m',?,?,?,?)")
  add.run('a',99,resetsAt,1,'a')
  await send('二')
  const r=await finish('error')
  assert.deepEqual(r.unsent,['二'])
  assert.ok(!r.error.includes('二'))
  assert.deepEqual(r.quota,{resetsAt})
  add.run('b',100,Date.now()-1,2,'b')
  assert.equal(chat.view(id).runs[0].quota,undefined)
})
test('连续打断只找回被替换的那句',async t=>{
  const {send,finish}=await start(t)
  await send('二','interrupt')
  await send('三','interrupt')
  assert.deepEqual((await finish('interrupted')).unsent,['二'])
  await finish('done')
})

test('还没写入就启动失败，响应带回排队的话',async t=>{
  const {chat,req,cwd,db}=await rig(t,{runner:{}})
  const gate=Promise.withResolvers()
  chat.snaps.take=()=>gate.promise
  const first=req('chats',{cwd,provider:'claude',text:'一'})
  const id=await waitUntil(()=>chat.active.keys().next().value)
  assert.equal((await req('threads/'+id+'/send',{text:'二',mode:'queue'})).status,202)
  gate.reject(Error('坏了'))
  const r=await first
  assert.equal(r.status,502)
  assert.deepEqual(r.body.unsent,['二'])
  assert.equal(db.prepare('SELECT count(*) n FROM runs').get().n,0)
})

test('排队的那句正在启动时按停止或关后台，它和后面的都能找回',async t=>{
  for(const how of ['stop','close','given']){
    const gate=Promise.withResolvers(),first=Promise.withResolvers();let n=0,chat,id
    const ctx=await rig(t,{runner:{async run({onNative}){
      if(!n++){onNative('n');return {done:first.promise,stop(){},kill(){},steer:async()=>false}}
      await gate.promise
      if(how==='given'){chat.other=()=>{throw Error('磁盘满')};return {done:new Promise(()=>{}),stop(){},kill(){}}}
      throw Error('没起来')
    }}})
    chat=ctx.chat
    chat.snaps.take=async()=>null
    const {req,cwd,db}=ctx
    id=(await req('chats',{cwd,provider:'claude',text:'一',model:'sonnet'})).body.threadId
    for(const text of ['二','三'])await req('threads/'+id+'/send',{text,mode:'queue'})
    first.resolve({status:'done'})
    await waitUntil(()=>n===2)
    let closing
    if(how==='stop')await req('threads/'+id+'/stop',{})
    if(how==='close')closing=chat.close()
    gate.resolve()
    if(closing)await closing
    await waitUntil(()=>!chat.active.has(id))
    const all=db.prepare('SELECT unsent,sent FROM runs WHERE thread_id=? ORDER BY rowid').all(id)
    assert.deepEqual(all.flatMap(r=>JSON.parse(r.unsent??'[]')).sort(),how==='given'?['三']:['三','二'],how)
    if(how==='given')assert.equal(all[1].sent,1) // 已经送到的不能叫人重发
  }
})
test('结果没存成：排队的话还在，换人也退回去',async t=>{
  const {db,send,finish,id,chat}=await start(t)
  await send('二')
  const real=db.prepare.bind(db);let bad=true,backs=0
  const back=chat.back.bind(chat);chat.back=x=>{backs++;return back(x)}
  db.prepare=q=>{if(bad&&q.includes('after_ref=?')){bad=false;throw Object.assign(Error('满'),{code:'FULL'})}return real(q)}
  const r=await finish('error')
  assert.deepEqual(r.unsent,['二'])
  assert.equal(r.status,'error')
  assert.equal(backs,1)
})
test('被取代的那句已经领走，接力再失败也不会冒出第二遍',async t=>{
  const gate=Promise.withResolvers(),first=Promise.withResolvers();let n=0
  const {chat,req,cwd,db}=await rig(t,{runner:{async run({onNative}){
    if(!n++){onNative('n');return {done:first.promise,stop(){},kill(){},steer:async()=>false}}
    await gate.promise;throw Error('没起来')
  }}})
  chat.snaps.take=async()=>null
  const {threadId:id,runId}=(await req('chats',{cwd,provider:'claude',text:'一',model:'sonnet'})).body
  const real=db.prepare.bind(db);db.prepare=q=>{if(n===1&&chat.active.size===1&&q.startsWith('INSERT INTO runs')&&chat.active.get(id)?.id!==runId)throw Error('满');return real(q)}
  for(const text of ['二','三'])await req('threads/'+id+'/send',{text,mode:'interrupt'})
  const {promise:slow,resolve:release}=Promise.withResolvers()
  chat.snaps.take=async()=>{await slow;return null}
  first.resolve({status:'interrupted'})
  await waitUntil(()=>chat.active.has(id)&&chat.active.get(id).id!==runId)
  assert.deepEqual((await req('runs/'+runId+'/unsent/clear',{key:'a'})).body.unsent,['二'])
  release();gate.resolve()
  await waitUntil(()=>!chat.active.has(id))
  assert.deepEqual(JSON.parse(real('SELECT unsent FROM runs WHERE id=?').get(runId).unsent),['三'])
})
