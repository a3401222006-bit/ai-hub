import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil} from './chat-helper.mjs'

test('侧边会话：只读，主会话正在干活也能问，不能单独开',async()=>{
  const env=makeEnv('hub-side-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'项目'),gate=path.join(env.root,'gate')
  fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)})
  try{
    const main=(await post(app,'/api/chats',{provider:'claude',cwd,permission:'full',text:'WAIT:'+gate})).json().threadId
    const get=p=>fetch(app.url+p,{headers:{'x-ai-hub':'1'}})
    const run=async id=>(await get('/api/threads/'+id+'/run')).json()
    await waitUntil(async()=>(await run(main)).active,{label:'主会话在跑'})
    assert.equal((await post(app,'/api/chats',{provider:'claude',cwd,side:true,text:'单独开'})).status,400)
    assert.equal((await post(app,'/api/threads/'+main+'/branch',{side:'yes',text:'乱填'})).status,400)
    const r=await post(app,'/api/threads/'+main+'/branch',{side:true,permission:'full',text:'顺便问一句'})
    assert.equal(r.status,202,JSON.stringify(r.json()))
    const id=r.json().threadId
    assert.ok((await run(main)).active,'主会话没被打断')
    await waitUntil(async()=>!(await run(id)).active&&(await run(id)).runs?.[0]?.status==='done',{label:'侧边答完'})
    const thread=(await (await get('/api/threads/'+id+'/items')).json()).thread
    assert.equal(thread.side,true)
    assert.equal(thread.permission,'read')
    assert.equal(thread.parent.id,main)
    const change=await fetch(app.url+'/api/threads/'+id,{method:'PATCH',headers:{'x-ai-hub':'1','content-type':'application/json'},body:'{"permission":"full"}'})
    assert.equal(change.status,400,'侧边会话改不成能写')
    const again=await post(app,'/api/threads/'+id+'/send',{text:'再问一句'})
    assert.equal(again.status,202,again.body)
    const args=readLog(log).filter(x=>x.event==='start').at(-1).args.join(' ')
    assert.match(args,/--permission-mode|--disallowedTools|--tools/)
    assert.doesNotMatch(args,/bypassPermissions|dangerously/)
    const page=await get('/?only='+id),whole=await get('/')
    assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'self'/)
    assert.match(whole.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  }finally{fs.writeFileSync(gate,'');await app.close();env.cleanup?.()}
})
