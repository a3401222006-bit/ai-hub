import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil} from './chat-helper.mjs'
import {open} from '../server/db.mjs'

import {Goals} from '../server/goals.mjs'

test('没有带目标的只读轮、计划轮暂停，后台轮与有排队的不动',()=>{
  const pauses=[],goals=Object.assign(Object.create(Goals.prototype),{
    chat:{permission:()=> 'ask'},row:()=>({status:'on'}),pause:(_,why)=>pauses.push(why)
  })
  for(const o of [{limit:'read'},{permission:'plan'},{reviewId:'r'},{scheduleId:'s'},{compare:true},{grp:{}}])
    goals.after({o,queue:[]},'done','')
  goals.after({o:{limit:'read'},queue:[{}]},'done','')
  assert.deepEqual(pauses,['stopped','plan'])
})

async function goal(t,answers,body={}){
  const env=makeEnv('hub-goal-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'p')
  fs.mkdirSync(cwd);fs.writeFileSync(log+'.goal',JSON.stringify(answers))
  let app=await startApp(env,{cli:makeCli(log)})
  t.after(async()=>{await app.close();env.cleanup()})
  const made=await post(app,'/api/chats',{provider:'claude',cwd,permission:'full',text:'把测试修到全过',goal:true,...body})
  assert.equal(made.status,202,made.text)
  const id=made.json().threadId
  const view=async()=>(await app.req({path:'/api/threads/'+id+'/run'})).json()
  return {env,log,cwd,id,view,app:()=>app,
    until:status=>waitUntil(async()=>{const r=await view();return r.goal?.status===status&&!r.active&&r},{label:'目标 '+status,timeoutMs:30000}),
    send:(b)=>post(app,'/api/threads/'+id+'/send',b),act:action=>post(app,'/api/threads/'+id+'/goal',{action}),
    script:a=>fs.writeFileSync(log+'.goal',JSON.stringify(a)),
    prompts:()=>readLog(log).filter(x=>x.event==='prompt').map(x=>x.text),
    restart:async between=>{await app.close();between();app=await startApp(env,{cli:makeCli(log)})}}
}
test('排着的新目标到接力才替换，上一轮的达成标记不结束新目标',async t=>{
  const flag=path.join(process.env.TEMP??process.env.TMP??'/tmp','goal-next-'+process.pid+'-'+Date.now())
  const g=await goal(t,['【目标达成】','【目标达成】'],{text:'WAIT:'+flag})
  await waitUntil(async()=>(await g.view()).active?.status==='running',{label:'旧目标开始',timeoutMs:30000,intervalMs:30})
  assert.equal((await g.send({goal:true,text:'新目标'})).status,202)
  assert.equal((await g.view()).goal.text,'WAIT:'+flag)
  fs.writeFileSync(flag,'ok')
  t.after(()=>fs.rmSync(flag,{force:true}))
  const r=await g.until('done')
  assert.equal(r.goal.text,'新目标')
  assert.equal(r.goal.rounds,1)
  assert.ok(g.prompts().at(-1).includes('新目标'))
})

for(const provider of ['claude','codex','antigravity'])test(provider+' 一轮接一轮，说达成就停；每轮都带着目标',async t=>{
  const g=await goal(t,['改了一半','又改了一些','跑过测试，全过\n\n**【目标达成】**'],{provider})
  const r=await g.until('done'),p=g.prompts()
  assert.equal(p.length,3)
  assert.ok(p.every(x=>/【目标模式】\n目标：把测试修到全过/.test(x)))
  assert.match(p[0],/【目标模式到此】\n\n把测试修到全过$/)
  assert.match(p[2],/【目标模式到此】\n\n(?:继续朝目标推进。|Continue working toward the goal.)$/)
  assert.deepEqual([r.goal.rounds,r.goal.max,r.goal.text],[3,10,'把测试修到全过'])
  const db=open(g.env.home),ref=db.prepare('SELECT current_ref r FROM threads WHERE id=?').get(g.id).r,add=db.prepare('INSERT INTO usage(key,native_ref,at,tok_new,tok_cache,tok_out) VALUES(?,?,?,?,?,?)')
  add.run('before',ref,1,500,0,500);add.run('now',ref,Date.now(),30,9000,12);db.close()
  assert.equal((await g.view()).goal.used,42,'只算定下目标之后新读的和写的')
  assert.equal((await g.act('clear')).status,200)
  assert.equal((await g.view()).goal,undefined)
})
test('要用户定就停下，回一句接着做；正文里提到标记不算',async t=>{
  const g=await goal(t,['写不写【目标达成】要看结果，先继续\n【目标达成】还没到','用哪个库？\n【等你决定】'])
  assert.equal((await g.until('ask')).goal.rounds,2)
  g.script(['好了\n【目标达成】'])
  assert.equal((await g.send({text:'用第一个'})).status,202)
  assert.equal((await g.until('done')).goal.rounds,3)
  assert.match(g.prompts().at(-1),/【目标模式到此】\n\n用第一个$/)
})
test('做满轮数先停，继续就再给 10 轮；没回话也停',async t=>{
  const g=await goal(t,Array(10).fill('还差一点'))
  let r=await g.until('paused')
  assert.deepEqual([r.goal.why,r.goal.rounds,g.prompts().length],['limit',10,10])
  g.script(['还差','【目标达成】'])
  assert.equal((await g.act('resume')).status,202)
  r=await g.until('done')
  assert.deepEqual([r.goal.rounds,r.goal.max],[12,20])
})
test('停止当场停，不再接着发；后台重开后也不自己接着花额度',async t=>{
  const env0=path.join(process.env.TEMP??'/tmp','goal-wait-'+process.pid)
  const g=await goal(t,['先做一点'],{text:'WAIT:'+env0})
  await waitUntil(async()=>(await g.view()).active?.status==='running',{label:'在跑'})
  await post(g.app(),'/api/threads/'+g.id+'/stop')
  const r=await g.until('paused'),n=g.prompts().length
  assert.equal(r.goal.why,'stopped')
  await new Promise(ok=>setTimeout(ok,400))
  assert.equal(g.prompts().length,n)
  await g.restart(()=>{const db=open(g.env.home);db.prepare("UPDATE goals SET status='on'").run();db.close()})
  assert.deepEqual([(await g.view()).goal.status,(await g.view()).goal.why],['paused','restart'])
  assert.equal(g.prompts().length,n)
})
test('计划模式、空目标不收；没发成不留下目标',async t=>{
  const g=await goal(t,['【目标达成】'])
  await g.until('done')
  const patch=b=>g.app().req({path:'/api/threads/'+g.id,method:'PATCH',headers:{'x-ai-hub':'1','content-type':'application/json'},body:JSON.stringify(b)})
  await patch({permission:'plan'})
  assert.equal((await g.send({text:'再来',goal:true})).status,400)
  assert.equal((await g.send({text:' ',goal:true})).status,400)
  assert.equal((await g.view()).goal.status,'done')
  assert.equal((await g.act('nope')).status,400)
})
