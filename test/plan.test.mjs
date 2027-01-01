import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil,waitRunDone} from './chat-helper.mjs'
import {writeLines,codexPath} from './helper.mjs'

for(const provider of ['claude','codex','antigravity'])test(provider+' 计划模式：只出计划，点头后换成别的权限接着做',async()=>{
  const env=makeEnv('hub-plan-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'p')
  fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)})
  const patch=(id,body)=>app.req({path:'/api/threads/'+id,method:'PATCH',headers:{'x-ai-hub':'1','content-type':'application/json'},body:JSON.stringify(body)})
  try{
    const made=(await post(app,'/api/chats',{provider,cwd,permission:'plan',text:'PLAN_ME'})).json(),id=made.threadId??made.id
    const run=await waitRunDone(app,id)
    assert.equal(run.status??run.runs?.[0]?.status,'done')
    const first=readLog(log)
    assert.ok(!fs.existsSync(path.join(cwd,'b.txt')))
    if(provider==='claude'){
      const args=first.find(x=>x.event==='start').args
      assert.equal(args[args.indexOf('--permission-mode')+1],'plan')
      assert.equal(first.find(x=>x.event==='decision').response.response.behavior,'deny')
    }else if(provider==='codex'){
      assert.equal(first.find(x=>x.event==='prompt').mode.mode,'plan')
      assert.equal(first.find(x=>x.event==='sandbox').params.sandbox,'read-only')
    }else assert.match(first.find(x=>x.event==='prompt').text,/^【计划模式】[\s\S]*【计划模式到此】\n\nPLAN_ME/)
    const changed=await patch(id,{permission:'ask'})
    assert.equal(changed.status,200)
    await post(app,'/api/threads/'+id+'/send',{text:'照做'})
    const go=await waitUntil(()=>readLog(log).filter(x=>x.event==='prompt').find(x=>/照做/.test(x.text)),{label:'第二轮'})
    await waitRunDone(app,id)
    assert.doesNotMatch(go.text,/计划模式/)
    if(provider==='claude'){const args=readLog(log).filter(x=>x.event==='start').at(-1).args;assert.equal(args[args.indexOf('--permission-mode')+1],'default')}
    if(provider==='codex')assert.ok(!go.mode||go.mode.mode==='default')
  }finally{await app.close();env.cleanup()}
})

test('记录里的计划单独成一条消息，全文不截断，不算没做完的工具',async()=>{
  const env=makeEnv('hub-plan-in-'),cwd=path.join(env.root,'w'),long='第一步\n'.repeat(1500);fs.mkdirSync(cwd)
  const at=i=>new Date(Date.now()-60000+i*1000).toISOString(),ev=(i,payload)=>({timestamp:at(i),type:'event_msg',payload})
  writeLines(codexPath(env.sourceHome,'rollout-2026-01-01T00-00-00-11111111-1111-4111-8111-111111111111.jsonl'),[
    {timestamp:at(0),type:'session_meta',payload:{id:'11111111-1111-4111-8111-111111111111',cwd,source:'vscode'}},
    ev(1,{type:'task_started',turn_id:'t'}),ev(2,{type:'item_completed',turn_id:'t',item:{type:'UserMessage',id:'u',content:[{type:'text',text:'出计划'}]}}),
    ev(3,{type:'item_completed',turn_id:'t',item:{type:'Plan',id:'p',text:long}}),ev(4,{type:'task_complete',turn_id:'t'})])
  const s='22222222-2222-4222-8222-222222222222',base={sessionId:s,cwd}
  writeLines(path.join(env.sourceHome,'.claude','projects','p',s+'.jsonl'),[
    {...base,type:'user',uuid:'a',timestamp:at(1),message:{role:'user',content:'出计划'}},
    {...base,type:'assistant',uuid:'b',timestamp:at(2),message:{role:'assistant',content:[{type:'tool_use',id:'x',name:'ExitPlanMode',input:{plan:long}}]}},
    {...base,type:'user',uuid:'c',timestamp:at(3),message:{role:'user',content:[{type:'tool_result',tool_use_id:'x',is_error:true,content:'no'}]}}])
  const app=await startApp(env,{})
  try{
    const list=await waitUntil(async()=>{const r=(await app.req({path:'/api/threads?all=1'})).json().threads;return r.length===2&&r},{label:'导入'})
    for(const t of list){
      const plan=(await app.req({path:'/api/threads/'+t.id+'/items'})).json().items.filter(x=>x.toolName==='plan')
      assert.deepEqual(plan.map(x=>[x.kind,x.author,x.text.trim()===long.trim(),x.toolStatus]),[['message',t.provider,true,null]])
    }
  }finally{await app.close();env.cleanup()}
})
