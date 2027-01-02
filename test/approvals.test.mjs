import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil,waitRunDone} from './chat-helper.mjs'
import http from 'node:http'
import {Chat} from '../server/chat.mjs'
import {api} from '../server/http.mjs'
import {rawRequest} from './helper.mjs'
import {Approvals,permissionFor,liveSwitch} from '../server/approvals.mjs'
import {open} from '../server/db.mjs'

import {toolInfo,acpChoice} from '../server/approvals.mjs'

test('会话授权按改动路径、完整参数和 ACP 原始参数记',async()=>{
  const a=new Approvals(()=>{}),run={threadId:'t',id:'r',o:{provider:'claude'}}
  async function ask(data,expected){
    const p=a.ask(run,data)
    assert.equal(a.list().length,+expected)
    if(expected){
      assert.ok(!('scope' in a.list()[0]))
      a.resolve(a.list()[0].id,'allow-session')
    }
    await p
  }
  await ask(toolInfo('Edit',{file_path:'a',content:'1'}),true)
  await ask(toolInfo('Edit',{file_path:'a',content:'2'}),false)
  await ask(toolInfo('Edit',{file_path:'b',content:'2'}),true)
  await ask(toolInfo('Search',{path:'a',query:'x'}),true)
  await ask(toolInfo('Search',{path:'a',query:'y'}),true)
  const call=(id,q,expected)=>acpChoice({options:[{kind:'allow_once'}],toolCall:{id,kind:'search',rawInput:{q}}},{approve:data=>ask(data,expected)})
  await call(1,'x',true)
  await call(2,'x',false)
  await call(3,'y',true)
  const bare=(title,expected)=>acpChoice({options:[{kind:'allow_once'}],toolCall:{kind:'execute',title}},{approve:data=>ask(data,expected)})
  await bare('npm test',true)
  await bare('npm test',false)
  await bare('rm -rf x',true) // 没带参数时，批过一条不等于全放行
})

test('旧库和未记录的会话默认 ask',()=>{
  const env=makeEnv('hub-old-')
  try{
    const db=open(env.home)
    db.exec("INSERT INTO threads(id,machine) VALUES('old','m'); ALTER TABLE threads DROP COLUMN permission")
    db.close()
    const next=open(env.home)
    assert.equal(next.prepare('SELECT permission FROM threads').get().permission,'ask')
    next.close()
  }finally{env.cleanup()}
})

test('命令精确匹配，不能跨会话，停止清空并拒绝',async()=>{
  const a=new Approvals(()=>{})
  const run={threadId:'one',id:'turn',o:{provider:'claude'}}
  const request={tool:'Bash',command:'ls'}
  const first=a.ask(run,request)
  a.resolve(a.list()[0].id,'allow-session')
  assert.equal(await first,'allow-session')
  assert.equal(a.ask(run,request),'allow')
  const there=a.ask(run,{...request,cwd:'/别处'}) // 换了文件夹要再问
  a.resolve(a.list()[0].id,'deny')
  assert.equal(await there,'deny')
  const more=a.ask(run,{...request,command:'ls x'})
  const other={...run,threadId:'two',id:'other'}
  const second=a.ask(other,request)
  a.end(run)
  assert.equal(await more,'deny')
  assert.equal(a.list().length,1)
  a.end(other)
  assert.equal(await second,'deny')
})

for(const provider of ['claude','codex'])test(provider+' 原厂批准、拒绝、重复点击、切档和停止',async()=>{
  const env=makeEnv('hub-perm-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'project')
  fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)})
  const pending=async()=> (await app.req({path:'/api/approvals'})).json().items
  try{
    const res=await post(app,'/api/chats',{provider,cwd,text:'APPROVE_ME'})
    assert.equal(res.status,202,res.body)
    const {threadId}=res.json(),url='/api/threads/'+threadId
    let last
    const done=()=>waitUntil(async()=>{
      const {active,runs}= (await app.req({path:url+'/run'})).json()
      if(active||!runs[0]||runs[0].id===last)return
      last=runs[0].id
      return runs[0]
    },{label:'next completed run'})
    const send=async text=>assert.equal((await post(app,url+'/send',{text,force:true})).status,202)
    const decisions=()=>readLog(log).filter(x=>x.event==='decision')
    for(const [i,choice] of ['deny','allow','allow-session'].entries()){
      if(i)await send('APPROVE_ME')
      const item=await waitUntil(async()=> (await pending())[0],{label:'approval'})
      assert.equal(item.command,'echo <hello>')
      assert.equal(item.threadId,threadId)
      assert.equal(decisions().length,i)
      const endpoint='/api/approvals/'+item.id+'/resolve'
      assert.equal((await post(app,endpoint,{choice,command:'changed'})).status,400)
      assert.equal((await post(app,endpoint,{choice})).status,200)
      assert.equal((await post(app,endpoint,{choice})).status,409)
      await done()
      const r=decisions()[i].response
      if(provider==='claude'){
        assert.equal(r.request_id,'check')
        assert.equal(r.response.behavior,i?'allow':'deny')
        if(i)assert.deepEqual(r.response.updatedInput,{command:item.command})
      }else assert.equal(r.decision,i?'accept':'decline')
    }
    await send('APPROVE_ME')
    await done()
    assert.equal(decisions().length,4)
    const patch=async permission=>assert.equal((await app.req({method:'PATCH',path:url,headers:{'x-ai-hub':'1'},body:{permission}})).status,200)
    for(const mode of ['full','read','full']){
      await patch(mode)
      await send('hello')
      await done()
    }
    if(provider==='claude'){
      await send('APPROVE_ME ASK_QUESTION')
      await done()
      const reply=decisions().at(-1).response.response
      assert.equal(reply.behavior,'deny')
      assert.match(reply.message,/^问题已经显示给用户/)
    }
    await patch('ask')
    await send('APPROVE_ME')
    const again=await waitUntil(async()=> (await pending())[0],{label:'grant cleared'})
    assert.equal(again.threadId,threadId)
    assert.equal((await post(app,url+'/stop')).status,200)
    await done()
    assert.deepEqual(await pending(),[])
    const events=readLog(log)
    if(provider==='claude'){
      const args=events.filter(x=>x.event==='start').map(x=>x.args)
      assert.ok(args[0].includes('stdio')&&args[0].includes('default'))
      assert.ok(args.some(x=>x.includes('Read,Grep,Glob')))
      assert.ok(args.some(x=>x.includes('bypassPermissions')))
    }else{
      const opts=events.filter(x=>x.event==='sandbox').map(x=>x.params)
      assert.deepEqual(opts.map(x=>[x.sandbox,x.approvalPolicy]),[['read-only','on-request'],['danger-full-access','never'],['read-only','never'],['danger-full-access','never'],['read-only','on-request']])
    }
  }finally{await app.close();env.cleanup()}
})

test('默认只读，另开会话继承原档位',async t=>{
  const env=makeEnv(),app=await startApp(env,{cli:makeCli()})
  t.after(async()=>{await app.close();env.cleanup()})
  const settings=async defaultPermission=>assert.equal((await app.req({method:'PATCH',path:'/api/settings',headers:{'x-ai-hub':'1'},body:{defaultPermission}})).status,200)
  await settings('read')
  const cwd=path.join(env.root,'project')
  fs.mkdirSync(cwd)
  const created=await post(app,'/api/chats',{provider:'claude',cwd,text:'hello'})
  assert.equal(created.status,202,created.body)
  const parent=created.json().threadId
  const check=async id=>{
    await waitRunDone(app,id)
    assert.equal((await app.req({path:'/api/threads/'+id+'/items'})).json().thread.permission,'read')
  }
  await check(parent)
  await settings('ask')
  const branch=await post(app,'/api/threads/'+parent+'/branch',{provider:'claude',text:'hello'})
  assert.equal(branch.status,202,branch.body)
  await check(branch.json().threadId)
})

test('配对设备不能查看、批准、改档，socket 可以',async t=>{
  const env=makeEnv(),db=open(env.home),chat=new Chat(db,{...env,cli:{}})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  chat.register('local',{provider:'claude'},env.root,Date.now())('native')
  const run={threadId:'local',id:'r',o:{provider:'claude'}}
  const answer=chat.approvals.ask(run,{tool:'Bash',command:'pwd'})
  const item=chat.approvals.list()[0]
  // 两个入口共用同一个待批队列，避免重复启动定时器。
  chat.listen=()=>{}
  for(const remote of [true,false]){
    const options=remote?{gate:{token:'paired'}}:{socket:path.join(env.root,'hub.sock')}
    const handler=api(db,chat,env.home,options)
    const server=http.createServer(handler.handle)
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
    try{
      const headers={'x-ai-hub':'1',...remote?{'x-ai-hub-gate':'paired','x-ai-hub-base':'4810'}:{host:'localhost:4810'}}
      for(const [method,url,body] of [['GET','approvals'],['POST','approvals/'+item.id+'/resolve',{choice:'allow'}],['PATCH','threads/local',{permission:'read'}]]){
        const res=await rawRequest(server.address().port,{method,path:'/api/'+url,headers,body})
        assert.equal(res.status,remote?403:200,res.body)
      }
      assert.equal(chat.permission('local'),remote?'ask':'read')
    }finally{server.close();await handler.stop()}
  }
  assert.equal(await answer,'allow')
})

for(const provider of ['claude','codex'])test(provider+' 自动确认：命令行自己审，拿不准的仍来问；切回需确认就换人审',async()=>{
  const env=makeEnv(),log=path.join(env.root,'cli.log'),cwd=path.join(env.root,'work');fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)}),headers={'x-ai-hub':'1'}
  try{
    const {threadId:id}=(await post(app,'/api/chats',{provider,cwd,permission:'auto',text:'APPROVE_ME'})).json(),url='/api/threads/'+id
    const pending=async()=>(await app.req({path:'/api/approvals'})).json().items??[]
    const done=()=>waitUntil(async()=>!(await app.req({path:url+'/run'})).json().active,{label:'跑完'})
    const item=await waitUntil(async()=>(await pending())[0],{label:'来问'})
    await post(app,'/api/approvals/'+item.id+'/resolve',{choice:'deny'});await done()
    assert.equal((await app.req({method:'PATCH',path:url,headers,body:{permission:'ask'}})).status,200)
    assert.equal((await post(app,url+'/send',{text:'hello',force:true})).status,202);await done()
    const events=readLog(log)
    if(provider==='claude'){
      const modes=events.filter(x=>x.event==='start'&&x.args.includes('--permission-mode')).map(x=>x.args[x.args.indexOf('--permission-mode')+1])
      assert.equal(modes[0],'auto');assert.equal(modes.at(-1),'default');assert.ok(!modes.includes('bypassPermissions'))
    }else{
      const opts=events.filter(x=>x.event==='sandbox').map(x=>[x.params.sandbox,x.params.approvalPolicy,x.params.approvalsReviewer])
      assert.deepEqual(opts[0],['workspace-write','on-request','auto_review']);assert.deepEqual(opts.at(-1),['read-only','on-request','user'])
    }
  }finally{await app.close();env.cleanup()}
})
test('跑到一半改权限：放宽直接插话，收紧或只读才排队',()=>{
  for(const [running,now,want] of [['ask','ask',true],['ask','full',true],['auto','full',true],['ask','auto',true],['full','ask',false],['full','read',false],['auto','ask',false],['read','full',false],['plan','full',false]])
    assert.equal(liveSwitch(running,now),want,running+'→'+now)
})
for(const who of ['claude','codex','群聊'])test(who+' 跑到一半放开成完全权限：等批的马上放行，改回来又照问',async()=>{
  const provider=who==='群聊'?'claude':who,grp=who==='群聊'?{members:['claude','codex'],host:provider}:undefined
  const env=makeEnv(),log=path.join(env.root,'cli.log'),cwd=path.join(env.root,'work');fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)})
  try{
    const {threadId:id}=(await post(app,'/api/chats',{provider,grp,cwd,permission:'ask',text:'APPROVE_ME'})).json(),url='/api/threads/'+id
    const pending=async()=>(await app.req({path:'/api/approvals'})).json().items
    const idle=()=>waitUntil(async()=>!(await app.req({path:url+'/run'})).json().active,{label:'跑完'})
    const patch=permission=>app.req({method:'PATCH',path:url,headers:{'x-ai-hub':'1'},body:{permission}})
    await waitUntil(async()=>(await pending())[0],{label:'来问'})
    assert.equal((await patch('full')).status,200)
    await idle()
    assert.deepEqual(await pending(),[])
    const d=readLog(log).filter(x=>x.event==='decision')
    assert.equal(d.length,1);assert.match(JSON.stringify(d[0]),provider==='claude'?/"behavior":"allow"/:/"accept"/)
    await patch('ask')
    await post(app,url+'/send',{text:'APPROVE_ME',force:true})
    const item=await waitUntil(async()=>(await pending())[0],{label:'又来问'})
    await post(app,'/api/approvals/'+item.id+'/resolve',{choice:'deny'});await idle()
    if(grp)assert.equal((await patch('plan')).json().permission,'read')
  }finally{await app.close();env.cleanup()}
})
test('没有自带审核的几家，自动确认按需确认走',()=>{
  for(const [who,mode,want] of [['claude','auto','auto'],['codex','auto','auto'],['antigravity','auto','ask'],['别家','auto','ask'],['antigravity','full','full'],['claude',undefined,undefined]])
    assert.equal(permissionFor(who,mode),want)
})

for(const [kind,flags] of Object.entries({
  scheduled:{scheduleId:'s'},review:{reviewId:'r',round:1,readOnly:true},
  compare:{compare:'c'}
}))test(kind+' 不启动交互批准',async t=>{
  const env=makeEnv(),db=open(env.home),log=path.join(env.root,'log'),cli=makeCli(log)
  const chat=new Chat(db,{...env,cli})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const cwd=path.join(env.root,'project')
  fs.mkdirSync(cwd)
  for(const provider of ['claude','codex']){
    const threadId=provider
    const fresh=chat.register(threadId,{provider},cwd,Date.now())
    const run=await chat.start({threadId,provider,cmd:cli[provider],model:null,effort:null,pick:null,cwd,fresh,text:'hello',permission:'ask',...flags})
    await run.finished
  }
  const events=readLog(log)
  const starts=events.filter(x=>x.event==='start'&&x.provider==='claude')
  const sandboxes=events.filter(x=>x.event==='sandbox')
  assert.ok(starts.length&&sandboxes.length)
  assert.ok(starts.every(x=>!x.args.includes('stdio')))
  assert.ok(sandboxes.every(x=>x.params.approvalPolicy!=='on-request'))
})

test('切到完全权限时，网页上的点击和填字仍然等你点头',async()=>{
  const a=new Approvals(()=>{}),run={threadId:'t',id:'r',o:{provider:'claude',permission:'ask'}},done=[]
  for(const tool of ['Bash','panel_look','panel_click','panel_type'])a.ask(run,{tool,detail:tool,request:tool}).then(x=>done.push([tool,x]))
  a.open('t')
  await new Promise(setImmediate)
  assert.deepEqual(done,[['Bash','allow'],['panel_look','allow']])
  assert.deepEqual(a.list().map(x=>x.tool),['panel_click','panel_type'])
  a.end(run)
  assert.equal(await a.ask(run,{tool:'Bash',detail:''}),'deny')
})
