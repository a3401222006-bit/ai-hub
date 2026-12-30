import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil,waitRunDone} from './chat-helper.mjs'
import {Approvals} from '../server/approvals.mjs'
import {open} from '../server/db.mjs'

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
  let stage='start'
  const timeout=setTimeout(()=>{console.error(provider,stage,readLog(log).slice(-2));process.exit(1)},45000)
  const app=await startApp(env,{cli:makeCli(log)})
  const pending=async()=> (await app.req({path:'/api/approvals'})).json().items
  try{
    stage="create"
    const res=await post(app,'/api/chats',{provider,cwd,text:'APPROVE_ME'})
    assert.equal(res.status,202,res.body)
    const {threadId}=res.json(),url='/api/threads/'+threadId
    const send=async text=>assert.equal((await post(app,url+'/send',{text,force:true})).status,202)
    const decisions=()=>readLog(log).filter(x=>x.event==='decision')
    for(const [i,choice] of ['deny','allow','allow-session'].entries()){
      if(i)await send('APPROVE_ME')
      stage="approval "+i
      const item=await waitUntil(async()=> (await pending())[0],{label:'approval'})
      assert.equal(item.command,'echo <hello>')
      assert.equal(item.threadId,threadId)
      assert.equal(decisions().length,i)
      const endpoint='/api/approvals/'+item.id+'/resolve'
      assert.equal((await post(app,endpoint,{choice,command:'changed'})).status,400)
      assert.equal((await post(app,endpoint,{choice})).status,200)
      assert.equal((await post(app,endpoint,{choice})).status,409)
      stage="done "+i
      await waitRunDone(app,threadId,i+1)
      const r=decisions()[i].response
      if(provider==='claude'){
        assert.equal(r.request_id,'check')
        assert.equal(r.response.behavior,i?'allow':'deny')
        if(i)assert.deepEqual(r.response.updatedInput,{command:item.command})
      }else assert.equal(r.decision,i?'accept':'decline')
    }
    await send('APPROVE_ME')
    await waitRunDone(app,threadId,4)
    assert.equal(decisions().length,4)
    const patch=async permission=>assert.equal((await app.req({method:'PATCH',path:url,headers:{'x-ai-hub':'1'},body:{permission}})).status,200)
    for(const [i,mode] of ['read','full'].entries()){
      await patch(mode)
      await send('hello')
      await waitRunDone(app,threadId,5+i)
    }
    const events=readLog(log)
    if(provider==='claude'){
      const args=events.filter(x=>x.event==='start').map(x=>x.args)
      assert.ok(args[0].includes('stdio')&&args[0].includes('default'))
      assert.ok(args.some(x=>x.includes('Read,Grep,Glob')))
      assert.ok(args.at(-1).includes('bypassPermissions'))
    }else{
      const opts=events.filter(x=>x.event==='sandbox').map(x=>x.params)
      assert.deepEqual(opts.map(x=>[x.sandbox,x.approvalPolicy]),[['read-only','untrusted'],['read-only','never'],['danger-full-access','never']])
    }
  }finally{console.log(provider,stage);await app.close();env.cleanup();clearTimeout(timeout)}
})
