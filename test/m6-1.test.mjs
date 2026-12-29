import { test, assert, waitUntil, setup } from './m6-helper.mjs'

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
