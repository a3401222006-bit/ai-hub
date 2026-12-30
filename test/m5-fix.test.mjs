import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {makeEnv,startApp} from './helper.mjs'
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {lastAnswer,materials,verdict} from '../server/review.mjs'

function setup(t){
  const env=makeEnv('hub-m5-fix-'),db=open(env.home)
  const chat=new Chat(db,{...env,cli:{claude:[process.execPath]}})
  chat.register('a',{provider:'claude',text:'hi'},env.root,1)('native')
  db.exec("INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1,2)")
  t.after(async()=>{
    await chat.close()
    db.close()
    env.cleanup()
  })
  return {chat,db,env}
}
const stopped={status:409,code:'stopped',message:'已停止，这句没有发出。'}
test('停止后插话失败也不能再排队，主动打断仍能接着发',async t=>{
  const {chat}=setup(t)
  const gate=Promise.withResolvers()
  const run={id:'u',threadId:'a',o:{permission:chat.permission('a')},status:'running',queue:[],handle:{steer:()=>gate.promise,stop(){}}}
  chat.active.set('a',run)
  t.after(()=>clearTimeout(run.timer))
  const p=chat.send('a',{text:'late'})
  await chat.stop('a')
  gate.resolve(false)
  chat.active.delete('a')
  await assert.rejects(p,stopped)
  assert.deepEqual(run.queue,[])
  run.status='running'
  chat.active.set('a',run)
  await chat.send('a',{text:'next',mode:'interrupt'})
  chat.active.delete('a')
  assert.equal(run.queue[0].text,'next')
})
for(const all of [false,true])test('查目录时拦住复核和发送，'+(all?'全部停止':'单独停止'),async t=>{
  const {chat}=setup(t)
  const gate=Promise.withResolvers()
  chat.cwdOf=()=>gate.promise
  chat.start=()=>assert.fail('停止后仍启动')
  const p=chat.send('a',{text:'late'})
  assert.deepEqual(chat.reviews.running(),['a'])
  assert.throws(()=>chat.reviews.begin('u'),{code:'review_conflict'})
  if(all)chat.reviews.stopAll()
  else await chat.stop('a')
  gate.resolve('here')
  await assert.rejects(p,stopped)
  assert.deepEqual(chat.reviews.running(),[])
})
test('复核退场后开始查目录，仍能全部停止',async t=>{
  const {chat}=setup(t)
  const gate=Promise.withResolvers()
  const entered=Promise.withResolvers()
  chat.reviews.jobs.set('a',{cancel:true,done:Promise.resolve().then(()=>chat.reviews.jobs.delete('a'))})
  chat.cwdOf=()=>{entered.resolve();return gate.promise}
  chat.start=()=>assert.fail('停止后仍启动')
  const p=chat.send('a',{text:'late'})
  await entered.promise
  chat.reviews.stopAll()
  gate.resolve('here')
  await assert.rejects(p,stopped)
})
test('长回答按末行判结论，材料和收件箱各自截短',t=>{
  const {chat,db}=setup(t)
  const answer=lastAnswer([{kind:'text',text:'sk-'+'a'.repeat(30)+' '+'字'.repeat(9000)+'\n【结论：通过】'}])
  assert.equal(verdict(answer),'通过')
  assert.ok(!answer.includes('sk-'))
  assert.match(materials({text:'hi',answer,files:[],diff:''}),/（已截断）/)
  db.prepare("UPDATE runs SET answer=? WHERE id='u'").run(answer)
  assert.equal(chat.reviews.inbox().items[0].text.length,200)
})
test('文件变化且复核报错，保留两条提醒，清掉旧意见和半截回答',async t=>{
  const {chat,db}=setup(t)
  db.exec("INSERT INTO reviews(id,thread_id,run_id,status,updated_at,opinion) VALUES('v','a','u','reviewing',3,'旧意见')")
  const j={row:chat.reviews.latest('a')}
  chat.start=o=>{
    const run={id:'u',o,finished:Promise.resolve()}
    chat.reviews.changed(run,'after',[{path:'mine.txt'}])
    db.exec("UPDATE runs SET status='error',error='模拟失败',answer='半截回答'")
    return run
  }
  await chat.reviews.turn(j,{threadId:'b'})
  const r=chat.view('a').review
  assert.equal(r.status,'needs_you')
  assert.match(r.note,/mine\.txt/)
  assert.match(r.note,/模拟失败/)
  assert.equal(r.opinion,null)
})
test('旧视图迟到只标记当时看到的结果，已读时间单调且不超过现在',async t=>{
  const env=makeEnv(),db=open(env.home)
  db.exec(`INSERT INTO threads(id,machine) VALUES('a','b');
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1,2)`)
  const app=await startApp(env,{cli:{claude:[process.execPath]}})
  t.after(async()=>{
    await app.close()
    db.close()
    env.cleanup()
  })
  const req=async(action,body)=>{
    const res=await app.req({path:'/api/threads/a/'+action,method:body?'POST':'GET',headers:{'x-ai-hub':'1'},body})
    assert.equal(res.status,200,res.text)
    return res.json()
  }
  const old=await req('run')
  db.exec("UPDATE runs SET ended_at=4")
  await req('seen',{at:old.seenAt})
  const seen=()=>db.prepare('SELECT at FROM seen').get().at
  assert.equal(seen(),2)
  db.exec("INSERT INTO reviews(id,thread_id,run_id,status,updated_at) VALUES('v','a','u','passed',6)")
  assert.equal((await req('run')).seenAt,6)
  await req('seen',{at:6})
  await req('seen',{at:2})
  assert.equal(seen(),6)
  await req('seen',{at:Number.MAX_SAFE_INTEGER})
  assert.ok(seen()>6&&seen()<=Date.now())
})
test('未捕获异常的标准错误和运行日志只含脱敏摘要',t=>{
  const env=makeEnv()
  t.after(()=>env.cleanup())
  const inject=`process.on('newListener',name=>{
    if(name==='uncaughtException')process.nextTick(()=>{throw Object.assign(new Error('对话正文'),{code:'sk-'+'x'.repeat(30)})})
  })`
  const r=spawnSync(process.execPath,['--no-warnings','--import','data:text/javascript,'+encodeURIComponent(inject),path.resolve(import.meta.dirname,'../server/main.mjs')],{
    env:{...process.env,AI_HUB_HOME:env.home,AI_HUB_SOURCE_HOME:env.sourceHome,AI_HUB_PORT:'0'},encoding:'utf8',timeout:10000
  })
  assert.equal(r.status,1,r.stderr)
  assert.match(r.stderr,/未捕获的错误 \[已遮住\]/)
  assert.doesNotMatch(r.stderr,/对话正文|sk-/)
  assert.ok(fs.readFileSync(path.join(env.home,'hub.log'),'utf8').includes(r.stderr.trim()))
})
