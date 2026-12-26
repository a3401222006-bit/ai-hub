import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {makeEnv,writeFile,startApp,waitUntil} from './helper.mjs'
import {open} from '../server/db.mjs'
import {strip} from '../server/card.mjs'

async function setup(t){
  const env=makeEnv('hub-m6-'),log=path.join(env.root,'cli'),cwd=path.join(env.root,'project'),cli={}
  for(const p of ['claude','codex','antigravity'])cli[p]=[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),p,'--log',log]
  writeFile(path.join(cwd,'a.txt'),'initial')
  const app=await startApp(env,{cli}),db=open(env.home)
  t.after(async()=>{await app.close();db.close();env.cleanup()})
  const raw=(p,body,method=body?'POST':'GET')=>app.req({path:'/api/'+p,method,headers:{'x-ai-hub':'1'},body})
  const api=async(...a)=>{
    const r=await raw(...a)
    assert.ok(r.status<300,a[0]+' '+r.status+' '+r.text.slice(0,300))
    return r.json()
  }
  const idle=id=>waitUntil(async()=>{const r=await api('threads/'+id+'/run');return !r.active&&r},{timeoutMs:20000})
  const say=async(id,b)=>{await api('threads/'+id+'/send',b);return idle(id)}
  const prompts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.event==='prompt')
  const starts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.event==='start')
  const row=id=>db.prepare('SELECT v.provider,v.native_id,t.role,t.current_ref FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=?').get(id)
  const natives=id=>db.prepare('SELECT provider,native_id,role_key FROM natives WHERE thread_id=? ORDER BY rowid').all(id)
  const {threadId:id}=await api('chats',{cwd,provider:'claude',text:'WRITE 第一句'})
  await idle(id)
  return {cli,env,api,raw,idle,say,prompts,starts,row,natives,db,id,cwd}
}
test('换 AI 带整卡，换回来续原会话、只带增量卡',async t=>{
  const {say,prompts,starts,row,natives,id,api}=await setup(t)
  const first=row(id).native_id
  const r=await say(id,{provider:'codex',text:'第二句'})
  assert.deepEqual(r.runs.map(x=>x.provider),['codex','claude'])
  assert.equal(row(id).provider,'codex')
  const p=prompts().at(-1)
  assert.equal(p.provider,'codex')
  assert.match(p.text,/^【交接卡 · Claude → GPT】[\s\S]*第一句[\s\S]*a\.txt[\s\S]*【交接卡到此】\s+第二句$/)
  await say(id,{text:'第三句'})
  assert.equal(prompts().at(-1).text,'第三句') // 没换就不再带
  await say(id,{provider:'claude',text:'第四句'})
  const back=prompts().at(-1)
  assert.ok(back.text.includes('第二句')&&back.text.includes('第三句'))
  assert.match(back.text,/就问用户\n用户：第二句\n/) // 它自己答过的第一句不重复给（假命令行会把整段复述一遍，不能直接查有没有）
  assert.ok(natives(id).some(n=>n.native_id===first)&&starts().filter(s=>s.args.includes('--resume')).every(s=>s.args.includes(first))) // 常驻进程还在就不另起；另起也只能接回原来那条
  assert.equal(natives(id).length,2)
  await say(id,{provider:'claude',text:'第五句'})
  assert.equal(prompts().at(-1).text,'第五句')
  const card=await api('threads/'+id+'/card?provider=codex')
  assert.match(card.text,/就问用户\n用户：第四句\n[\s\S]*用户：第五句/)
})
test('换 AI 启动失败，什么都不变，也不留空会话',async t=>{
  const {raw,row,natives,id,api,say,prompts,cli}=await setup(t)
  const before=row(id)
  cli.codex=[process.execPath,'-e','process.exit(1)']
  assert.equal((await raw('threads/'+id+'/send',{provider:'codex',role:'do',text:'x'})).status,502)
  // 这家是会话已经建好、才在设模型时失败
  assert.equal((await raw('threads/'+id+'/send',{provider:'antigravity',role:'advise',model:'bad-model',text:'x'})).status,502)
  assert.deepEqual(row(id),before)
  assert.equal(natives(id).length,1)
  assert.equal((await api('threads/'+id+'/run')).canSend,true)
  assert.ok(!(await api('threads/'+id+'/card?provider=codex')).text.includes('用户：x')) // 没送到的话不算说过
  await say(id,{text:'继续'})
  assert.equal(prompts().at(-1).provider,'claude')
})
test('角色说明只在变了时发，只读角色真的只读，取消时说一声',async t=>{
  const {say,prompts,starts,row,id,api,db}=await setup(t)
  await say(id,{role:'review',provider:'claude',text:'看看'})
  assert.match(prompts().at(-1).text,/^【角色 · 复核】\n[\s\S]*【角色说明到此】\n\n看看$/)
  assert.ok(starts().at(-1).args.includes('Read,Grep,Glob'))
  assert.equal(row(id).role,'review')
  let r=await say(id,{text:'再看'})
  assert.equal(prompts().at(-1).text,'再看')
  assert.ok(starts().at(-1).args.includes('Read,Grep,Glob'))
  assert.equal(r.runs[0].role,'review')
  const {roles}=(await api('settings')).settings
  roles.review.prompt='新说明'
  await api('settings',{roles},'PATCH')
  await say(id,{text:'三看'})
  assert.match(prompts().at(-1).text,/新说明/)
  r=await say(id,{role:null,text:'动手'})
  assert.match(prompts().at(-1).text,/^【角色 · 无】[\s\S]*动手$/)
  assert.ok(!starts().at(-1).args.includes('Read,Grep,Glob'))
  assert.equal(r.runs[0].role,null)
  await say(id,{text:'又动手'})
  assert.equal(prompts().at(-1).text,'又动手')
  assert.equal(db.prepare('SELECT text FROM runs WHERE thread_id=? ORDER BY rowid DESC LIMIT 1 OFFSET 1').get(id).text,'动手')
})
test('正在跑时不能换，排队的话沿用角色',async t=>{
  const {api,raw,idle,id,prompts,starts}=await setup(t)
  await api('threads/'+id+'/send',{role:'review',text:'SLOW'})
  await waitUntil(async()=>(await api('threads/'+id+'/run')).active?.status==='running')
  for(const b of [{provider:'codex'},{role:null},{role:'do'}]){
    const r=await raw('threads/'+id+'/send',{text:'换',...b})
    assert.equal(r.json().error,'switch_busy')
  }
  await api('threads/'+id+'/send',{text:'排队的',mode:'queue',role:'review',provider:'claude'})
  await api('threads/'+id+'/send',{text:'打断的',mode:'interrupt'})
  await waitUntil(()=>prompts().some(p=>p.text==='排队的'),{timeoutMs:20000})
  await idle(id)
  assert.ok(starts().at(-1).args.includes('Read,Grep,Glob'))
})
test('另开会话：原会话不动，标题不带卡，有来处',async t=>{
  const {api,raw,idle,id,prompts,row,natives}=await setup(t)
  const before=row(id)
  const {threadId}=await api('threads/'+id+'/branch',{provider:'antigravity',role:'advise',text:'新方向'})
  await idle(threadId)
  assert.match(prompts().at(-1).text,/^【角色 · 军师】[\s\S]*【交接卡 · Claude → Gemini】[\s\S]*第一句[\s\S]*新方向$/)
  assert.equal(strip(prompts().at(-1).text),'新方向')
  assert.deepEqual(row(id),before)
  assert.equal(natives(id).length,1)
  assert.equal(row(threadId).role,'advise')
  assert.equal((await raw('threads/nope/branch',{provider:'claude',text:'x'})).status,404)
  for(const b of [{text:'x'},{provider:'claude',text:' '},{provider:'x',text:'x'},{provider:'claude',role:'x',text:'x'}])
    assert.equal((await raw('threads/'+id+'/branch',b)).status,400)
  assert.equal((await raw('threads/'+id+'/branch',{provider:'claude',text:'x',upto:'nope'})).status,409)
})
test('换过 AI 以后，复核找的是现在这家以外的，意见发回现在这家',async t=>{
  const {api,say,id,env,prompts,idle}=await setup(t)
  const r=await say(id,{provider:'codex',text:'WRITE 二'})
  writeFile(path.join(env.root,'cli.reviews'),JSON.stringify(['【结论：要改】','【结论：通过】']))
  await api('runs/'+r.runs[0].id+'/review',{})
  const v=await waitUntil(async()=>{const x=await api('threads/'+id+'/run');return !['reviewing','fixing'].includes(x.review.status)&&x},{timeoutMs:30000})
  await idle(id)
  assert.equal(v.review.status,'passed',JSON.stringify(v.review))
  assert.equal(v.review.reviewer,'claude')
  assert.ok(prompts().some(p=>p.provider==='codex'&&p.text.startsWith('【复核意见 · Claude')))
  assert.equal((await api('inbox')).items.length,1)
})

test('换回来时启动失败，前情下次还会带',async t=>{
  const {raw,say,id,cli,prompts,idle,row}=await setup(t)
  await say(id,{provider:'codex',text:'重要决定'})
  const good=cli.claude
  cli.claude=[process.execPath,'-e','process.exit(1)']
  await raw('threads/'+id+'/send',{provider:'claude',role:'decide',text:'坏'})
  await idle(id)
  assert.deepEqual([row(id).provider,row(id).role],['codex',null])
  cli.claude=good
  await say(id,{provider:'claude',text:'好'})
  assert.match(prompts().at(-1).text,/^【交接卡[\s\S]*重要决定[\s\S]*好$/)
})
test('换 AI 没成以后点按意见改，用的还是原来那轮的角色和模型',async t=>{
  const {api,raw,id,env,cli,idle,db}=await setup(t)
  writeFile(path.join(env.root,'cli.reviews'),JSON.stringify(['没结论']))
  await api('runs/'+db.prepare('SELECT id FROM runs').get().id+'/review',{})
  const v=await waitUntil(async()=>{const x=await api('threads/'+id+'/run');return x.review.status==='needs_you'&&x},{timeoutMs:20000})
  cli.codex=[process.execPath,'-e','process.exit(1)']
  await raw('threads/'+id+'/send',{provider:'codex',role:'do',model:'gpt-x',text:'换'})
  await api('reviews/'+v.review.id+'/resolve',{action:'fix'})
  await waitUntil(async()=>(await api('threads/'+id+'/run')).review.status==='passed',{timeoutMs:20000})
  const last=(await idle(id)).runs[0]
  assert.deepEqual([last.provider,last.role,last.model],['claude',null,null])
})
test('换过去还没答就被打断，接着那句也没成：退回原来的 AI 和角色',async t=>{
  const {api,raw,say,id,db,idle,row,prompts}=await setup(t)
  await say(id,{provider:'claude',role:'review',text:'只读着'})
  const was=row(id)
  await api('threads/'+id+'/send',{provider:'codex',role:'do',text:'SILENT 一'})
  await api('threads/'+id+'/send',{mode:'interrupt',model:'bad-model',text:'二'})
  await idle(id)
  await waitUntil(async()=>row(id).provider==='claude')
  assert.deepEqual(row(id),was)
  assert.deepEqual(JSON.parse(db.prepare('SELECT unsent FROM runs WHERE thread_id=? AND unsent IS NOT NULL').get(id).unsent),['二'])
  assert.deepEqual(db.prepare('SELECT DISTINCT sent FROM runs WHERE thread_id=? AND provider=?').all(id,'codex').map(r=>r.sent),[0])
  await say(id,{provider:'codex',role:'do',text:'三'})
  assert.match(prompts().at(-1).text,/^【角色 · 执行】[\s\S]*【交接卡[\s\S]*只读着[\s\S]*三$/)
})
