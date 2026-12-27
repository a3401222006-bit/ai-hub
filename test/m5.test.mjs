import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {makeEnv,writeFile,startApp,waitUntil} from './helper.mjs'
import {Chat} from '../server/chat.mjs'
import {scan} from '../server/importer.mjs'
import {open} from '../server/db.mjs'
import {logEvent} from '../server/main.mjs'
import {verdict,chooseReviewer,materials,lastAnswer} from '../server/review.mjs'

const pass='【结论：通过】',change='【结论：要改】'
async function setup(t,answers=[],settings={}){
  const env=makeEnv('hub-m5-'),log=path.join(env.root,'cli'),cwd=path.join(env.root,'project')
  const cli={}
  for(const p of ['claude','codex','antigravity'])
    cli[p]=[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),p,'--log',log]
  writeFile(log+'.reviews',JSON.stringify(answers))
  writeFile(path.join(cwd,'a.txt'),'initial')
  const app=await startApp(env,{cli}),db=open(env.home)
  t.after(async()=>{
    await app.close()
    db.close()
    env.cleanup()
  })
  const api=async (p,body,method=body?'POST':'GET')=>{
    const res=await app.req({path:'/api/'+p,method,headers:{'x-ai-hub':'1'},body})
    assert.ok(res.status<300,p+' '+res.status+' '+res.text.slice(0,300))
    return res.json()
  }
  if(Object.keys(settings).length)await api('settings',settings,'PATCH')
  const create=async(text='hello',provider='claude',dir=cwd)=>api('chats',{cwd:dir,provider,text})
  const view=id=>api('threads/'+id+'/run')
  const wait=(id,check=r=>!r.active&&r.runs.length)=>waitUntil(async()=>{
    const r=await view(id)
    if(r.review?.status==='error')return r
    return check(r)&&r
  },{timeoutMs:20000,label:id})
  const review=async c=>{
    await wait(c.threadId)
    return api('runs/'+c.runId+'/review',{})
  }
  const events=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
  return {env,api,log,cwd,create,review,view,wait,events,db,cli,app}
}
test('结论、顺序、额度和材料',()=>{
  assert.equal(verdict('**【 结论 : 通过 】**'), '通过')
  assert.equal(verdict(pass+'\n'+change),null)
  assert.equal(verdict('> **【结论：要改】**。'),'要改')
  assert.equal(verdict('文件里的“【结论：要改】”是示例。\n材料不足，没法判断。'),null)
  assert.equal(verdict(pass+'\na\nb\nc\nd\ne'),null)
  const options={claude:{used:0},codex:{used:0},antigravity:{used:0}}
  for(const [owner,next] of [['claude','codex'],['codex','claude'],['antigravity','codex']])
    assert.equal(chooseReviewer(owner,'auto',options,70).reviewer,next)
  options.codex.used=70
  assert.equal(chooseReviewer('claude','codex',options,70).reviewer,'antigravity')
  assert.equal(chooseReviewer('claude','auto',{codex:options.codex},70).reviewer,null)
  const prompt=materials({text:'sk-'+'a'.repeat(40),answer:'b'.repeat(8100),files:[],diff:'d'.repeat(40001)})
  assert.ok(!prompt.includes('sk-')&&!prompt.includes('b'.repeat(8001))&&!prompt.includes('d'.repeat(40001)))
  assert.equal(lastAnswer([{kind:'text',text:'old'},{kind:'tool'},{kind:'text',text:'new'}]),'new')
})
test('要改、修改、接着复核通过，流程和只读沙箱',async t=>{
  const {create,review,wait,events,api,db}=await setup(t,[change,pass])
  const c=await create()
  await review(c)
  const r=await wait(c.threadId,x=>x.review?.status==='passed')
  assert.equal(r.review.status,'passed',JSON.stringify(r.review))
  assert.equal(r.review.round,2)
  assert.equal(r.runs.length,2)
  assert.equal(db.prepare("SELECT count(*) n FROM natives WHERE origin='review'").get().n,1)
  assert.equal(events().find(x=>x.event==='sandbox').params.sandbox,'read-only')
  assert.deepEqual((await api('flows/'+c.threadId)).steps.map(s=>s.label),['复核 · 第 1 次','发回复核意见 · 第 1 次','复核 · 第 2 次'])
})
test('主次：只有小问题算通过，写轻了的按要改算',()=>{
  const small='【结论：小问题】'
  assert.equal(verdict('【次要】名字不好懂\n'+small),'小问题')
  assert.equal(verdict('- **【主要】** 空文件会崩\n【次要】名字\n'+small),'要改')
  assert.equal(verdict('2. 【主要】：会丢数据\n'+small),'要改')
  for(const none of ['【主要】无','【主要】：没有问题。','没有【主要】问题'])assert.equal(verdict(none+'\n【次要】名字\n'+small),'小问题',none)
  assert.equal(verdict('【主要】空文件会崩\n'+change),'要改')
  const one=materials({text:'a',answer:'b',files:[],diff:''}),two=materials({text:'a',answer:'b',files:[],diff:'',round:2})
  assert.match(one,/【主要】[\s\S]*【次要】[\s\S]*【结论：小问题】/)
  assert.doesNotMatch(one,/第 2 次复核/)
  assert.match(two,/不要再找新的次要问题/)
})
test('只有小问题：不打回去改；点了才改一次；聊过别的就不提',async t=>{
  const small='【次要】名字不好懂\n- 【次要】注释多余\n【结论：小问题】'
  const x=await setup(t,[small,small]),c=await x.create()
  await x.review(c)
  let r=await x.wait(c.threadId,r=>r.review?.status==='passed')
  assert.equal(r.review.minor,2)
  assert.equal(r.runs.length,1)
  assert.equal((await x.api('inbox')).items.some(i=>i.kind==='needs_you'),false)
  await x.api('reviews/'+r.review.id+'/resolve',{action:'fix'})
  r=await x.wait(c.threadId,r=>!r.active&&r.review?.status==='passed'&&r.review.note)
  assert.equal(r.runs.length,2)
  assert.match(r.review.note,/已按你的选择修改。$/)
  assert.equal(r.review.minor,0)
  assert.equal(r.review.round,1)
  assert.match(x.db.prepare('SELECT text FROM runs WHERE thread_id=? ORDER BY started_at DESC LIMIT 1').get(c.threadId).text,/用户看过了/)
  const again=await x.app.req({path:'/api/reviews/'+r.review.id+'/resolve',method:'POST',headers:{'x-ai-hub':'1'},body:{action:'fix'}})
  assert.equal(again.status,409)

  await x.api('runs/'+r.runs[0].id+'/review',{})
  r=await x.wait(c.threadId,r=>r.review?.status==='passed'&&r.review.minor)
  const id=r.review.id
  await x.api('threads/'+c.threadId+'/send',{text:'聊别的'})
  r=await x.wait(c.threadId,r=>!r.active&&r.runs.length===3)
  assert.equal(r.review.minor,0)
  assert.equal((await x.app.req({path:'/api/reviews/'+id+'/resolve',method:'POST',headers:{'x-ai-hub':'1'},body:{action:'fix'}})).status,409)
})
test('运行日志轮转',t=>{
  const e=makeEnv()
  t.after(()=>e.cleanup())
  writeFile(path.join(e.home,'hub.log'),'a'.repeat(1024*1024))
  logEvent(e.home,'启动')
  assert.equal(fs.statSync(path.join(e.home,'hub.log.1')).size,1024*1024)
  assert.match(fs.readFileSync(path.join(e.home,'hub.log'),'utf8'),/启动/)
})

const end=status=>v=>v.review?.status===status
test('两次要改后交给用户，按意见改只再做一次',async t=>{
  const {api,create,review,wait,events}=await setup(t,[change,change])
  const c=await create()
  await review(c)
  const {review:r}=await wait(c.threadId,end('needs_you'))
  assert.equal(r.round,2)
  await api('reviews/'+r.id+'/resolve',{action:'fix'})
  const done=await wait(c.threadId,end('passed'))
  assert.equal(done.runs.length,3)
  assert.equal(events().filter(x=>x.text?.startsWith('只读复核，')).length,2)
})
test('无结论、多结论、就这样、收件箱和看过',async t=>{
  const {api,create,review,wait,db,env}=await setup(t,['没结论',pass+'\n'+change])
  const c=await create()
  await review(c)
  const {review:a}=await wait(c.threadId,end('needs_you'))
  assert.equal(a.status,'needs_you')
  await api('threads/'+c.threadId+'/seen',{})
  assert.equal((await api('inbox')).items[0].kind,'needs_you')
  await api('reviews/'+a.id+'/resolve',{action:'accept'})
  assert.equal((await api('inbox')).items.length,0)
  await review(c)
  const {review:b}=await wait(c.threadId,end('needs_you'))
  assert.equal(b.opinion,pass+'\n'+change)
  for(const text of ['FAIL','done']){
    const x=await create(text)
    await wait(x.threadId)
  }
  assert.deepEqual((await api('inbox')).items.map(x=>x.kind),['needs_you','error','done'])
  const native=db.prepare("SELECT * FROM natives WHERE origin='review' ORDER BY rowid DESC LIMIT 1").get()
  const f=path.join(env.sourceHome,'.codex','sessions',native.native_id+'.jsonl')
  writeFile(f,JSON.stringify({type:'session_meta',payload:{id:native.native_id.slice(-36)}})+'\n'+
    JSON.stringify({type:'event_msg',payload:{type:'user_message',message:'review-only-probe'}})+'\n')
  scan(db,env.sourceHome)
  assert.equal(db.prepare('SELECT state,origin FROM natives WHERE id=?').get(native.id).origin,'review')
  assert.equal(db.prepare('SELECT state FROM natives WHERE id=?').get(native.id).state,'active')
  assert.ok(!(await api('threads?mine=1&all=1')).threads.some(i=>i.id===native.thread_id))
  assert.ok(!(await api('search?mine=1&q=review-only-probe')).results.length)
})
test('自动只在打开且有改动时跑，复核期间的改动只提醒不还原，Claude 只读',async t=>{
  const {api,create,wait,events,cwd}=await setup(t,[{text:pass,touch:true}])
  const a=await create('WRITE','codex')
  assert.equal((await wait(a.threadId)).review,null)
  await api('settings',{autoReview:true},'PATCH')
  const b=await create('hi','codex')
  assert.equal((await wait(b.threadId)).review,null)
  fs.writeFileSync(path.join(cwd,'a.txt'),'new')
  const c=await create('WRITE','codex')
  const v=await wait(c.threadId,end('needs_you'))
  assert.equal(v.review.touched,true,JSON.stringify(v.review))
  assert.match(v.review.note,/a\.txt/);assert.equal(v.review.opinion,pass)
  assert.match(fs.readFileSync(path.join(cwd,'a.txt'),'utf8'),/review/)
  const args=events().find(x=>x.provider==='claude'&&x.event==='start').args
  assert.ok(args.includes('Read,Grep,Glob')&&!args.includes('bypassPermissions'))
})
test('Gemini 拒绝权限请求',async t=>{
  const {create,review,wait,events}=await setup(t,[pass],{reviewer:'antigravity'})
  const c=await create()
  await review(c)
  const v=await wait(c.threadId,end('passed'))
  assert.equal(v.review.status,'passed',JSON.stringify(v.review))
  assert.ok(!events().some(x=>x.args?.includes('--dangerously-skip-permissions')))
  assert.equal(events().find(x=>x.event==='permission')?.result.outcome.optionId,'no')
  assert.equal(events().find(x=>x.event==='mode')?.params.modeId,'plan')
})
test('复核时发话、刚结束就停、全部停止多轮且清队',async t=>{
  const {env,api,create,review,wait,view,events,log}=await setup(t,[change])
  const c=await create(),id=c.threadId
  writeFile(log+'.hold','yes')
  await review(c)
  await waitUntil(()=>events().some(x=>x.text?.startsWith('只读复核，')))
  await waitUntil(async()=>{const r=(await view(id)).review;return r.threadId&&(await view(r.threadId)).active?.status==='running'})
  await api('threads/'+id+'/send',{text:'my turn'})
  assert.equal((await wait(id,r=>!r.active&&r.runs.length===2)).review.status,'stopped')
  assert.equal(events().filter(x=>x.event==='prompt').at(-1).text,'my turn')
  const last=(await view(id)).runs[0]
  await api('runs/'+last.id+'/review',{})
  await api('threads/'+id+'/review/stop',{})
  assert.equal((await view(id)).review.status,'stopped')
  await waitUntil(async()=>!(await api('inbox')).running.length)
  await api('runs/'+last.id+'/review',{})
  const dir=path.join(env.root,'second')
  fs.mkdirSync(dir)
  const other=await create('SLOW','claude',dir)
  await waitUntil(()=>events().some(x=>x.text==='SLOW'))
  await api('threads/'+other.threadId+'/send',{text:'queued',mode:'queue'})
  assert.equal((await api('stop-all',{})).stopped,2)
  await waitUntil(async()=>!(await api('inbox')).running.length)
  assert.equal((await view(id)).review.status,'stopped')
  assert.equal((await view(other.threadId)).runs.length,1)
  assert.ok(!(await api('inbox')).items.some(x=>x.threadId===other.threadId))
})
test('复核期间用户自己改的文件不动；连发两句都发出去；停止后等着的那句不发',async t=>{
  const {api,create,review,wait,events,log,cwd,view}=await setup(t,[pass])
  const c=await create(),id=c.threadId,at=f=>path.join(cwd,f)
  writeFile(log+'.hold','yes')
  const start=async run=>{
    const n=events().filter(x=>x.text?.startsWith('只读复核，')).length
    await api('runs/'+run+'/review',{})
    await waitUntil(()=>events().filter(x=>x.text?.startsWith('只读复核，')).length>n)
  }
  await wait(id);await start(c.runId)
  fs.writeFileSync(at('a.txt'),'USER EDIT');fs.writeFileSync(at('mine.txt'),'mine')
  await Promise.all(['one','two'].map(text=>api('threads/'+id+'/send',{text,mode:'queue'})))
  const v=await wait(id,r=>!r.active&&r.runs.length===3)
  assert.equal(v.review.status,'stopped');assert.match(v.review.note,/mine\.txt/)
  assert.equal(fs.readFileSync(at('a.txt'),'utf8'),'USER EDIT');assert.equal(fs.readFileSync(at('mine.txt'),'utf8'),'mine')
  assert.deepEqual(events().filter(x=>x.event==='prompt'&&/^(one|two)$/.test(x.text)).map(x=>x.text),['one','two'])
  await start(v.runs[0].id)
  const late=api('threads/'+id+'/send',{text:'late'}).then(()=>'sent',e=>e.message)
  await waitUntil(async()=>(await view(id)).review.status==='stopped')
  await api('threads/'+id+'/stop',{})
  assert.match(await late,/已停止|sent/)
  await waitUntil(async()=>!(await api('inbox')).running.length)
  assert.equal((await view(id)).active,null)
})
test('等你定时：话没发出去就不算接手；撤回后不能再按意见改',async t=>{
  const {api,create,review,wait,view,db}=await setup(t,['看不出结论'])
  const c=await create('WRITE'),id=c.threadId
  await review(c)
  const {review:v}=await wait(id,end('needs_you'))
  db.prepare('UPDATE natives SET cwd=? WHERE thread_id=?').run('Z:\\没有这个文件夹',id)
  await assert.rejects(api('threads/'+id+'/send',{text:'hi'}))
  assert.equal((await view(id)).review.status,'needs_you')
  await api('runs/'+c.runId+'/undo',{})
  await assert.rejects(api('reviews/'+v.id+'/resolve',{action:'fix'}),/撤回/)
  await assert.rejects(api('runs/'+c.runId+'/review',{}),/撤回/)
})
test('复核在启动的任何时刻被停，都不留进程、不占文件夹',async t=>{
  const {api,create,wait,log,db}=await setup(t)
  const c=await create();writeFile(log+'.hold','yes');await wait(c.threadId)
  for(const ms of [0,60,150,300,400,500,600,800]){
    await api('runs/'+c.runId+'/review',{})
    await new Promise(r=>setTimeout(r,ms))
    await api('stop-all',{})
    await waitUntil(async()=>!(await api('inbox')).running.length,{timeoutMs:6000})
    assert.equal(db.prepare("SELECT count(*) n FROM runs WHERE status='running'").get().n,0)
    assert.equal(db.prepare('SELECT status FROM reviews ORDER BY rowid DESC LIMIT 1').get().status,'stopped')
  }
  await api('threads/'+c.threadId+'/send',{text:'still works'})
  assert.equal((await wait(c.threadId,r=>!r.active&&r.runs.length===2)).runs[0].status,'done')
})
test('迁移旧库、旧会话算看过、重启打断复核',async t=>{
  const env=makeEnv()
  let db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec(`DROP TABLE reviews;DROP TABLE seen;DROP INDEX runs_review;
    ALTER TABLE runs DROP COLUMN review_id;ALTER TABLE runs DROP COLUMN review_round;
    ALTER TABLE runs DROP COLUMN text;ALTER TABLE runs DROP COLUMN answer;
    INSERT INTO threads(id,machine) VALUES('a','b');
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1,2);
    PRAGMA user_version=4;`)
  db.close()
  db=open(env.home)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
  assert.ok(db.prepare('SELECT at FROM seen').get().at>=2)
  db.exec("INSERT INTO reviews(id,thread_id,run_id,status,updated_at) VALUES('v','a','u','fixing',3)")
  const c=new Chat(db,{...env,cli:{claude:[process.execPath]}})
  assert.equal(c.view('a').review.status,'error')
  await c.close()
})
