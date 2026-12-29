import { test, assert, path, writeFile, waitUntil, strip, setup } from './m6-helper.mjs'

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
