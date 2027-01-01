import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil} from './chat-helper.mjs'
import {slashName,withCommand,refuse} from '../server/commands.mjs'
import {slashQuery,pickCommands} from '../web/slash.js'

test('认命令：只认最前面的一个词，路径不算',() => {
  assert.equal(slashName('/compact'),'compact')
  assert.equal(slashName('/anthropic-skills:pdf 看这个'),'anthropic-skills:pdf')
  for(const x of ['/usr/bin 里有什么','看 /compact','/','//x',undefined])assert.equal(slashName(x),undefined,x)
  assert.equal(withCommand('/pdf 看','说明\n'),'/pdf 看\n\n说明')
  assert.equal(withCommand('/compact','说明'),'/compact')
  assert.throws(()=>refuse('claude','/clear'),{status:400})
  refuse('codex','/clear');refuse('claude','/clearly')
})
test('打字筛选：开头对上的在前，常用的排前面',() => {
  assert.equal(slashQuery('/'),'');assert.equal(slashQuery('/co'),'co')
  for(const x of ['/co ','a /co','/a/b'])assert.equal(slashQuery(x),undefined,x)
  const list=['zeta','my:code','code-review','compact','pdf'].map(name=>({name,text:name==='pdf'?'PDF files':''}))
  assert.deepEqual(pickCommands(list,'co').map(c=>c.name),['compact','code-review','my:code'])
  assert.deepEqual(pickCommands(list,'').map(c=>c.name),['compact','code-review','my:code','pdf','zeta'])
  assert.deepEqual(pickCommands(list,'files').map(c=>c.name),['pdf'])
})
test('三家的命令清单；发命令时它在最前面，不认得的照普通话发',async()=>{
  const env=makeEnv('hub-slash-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'项目')
  fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)})
  try{
    const get=(q,h={'x-ai-hub':'1'})=>fetch(app.url+'/api/commands?'+q,{headers:h})
    const names=async p=>(await (await get('provider='+p+'&cwd='+encodeURIComponent(cwd))).json()).commands.map(c=>c.insert||c.name)
    assert.deepEqual(await names('claude'),['compact','code-review','pdf'])
    assert.deepEqual(await names('codex'),['compact','$documents'])
    assert.deepEqual(await names('antigravity'),['goal'])
    assert.equal((await get('provider=claude&cwd='+encodeURIComponent(cwd),{})).status,403)
    assert.equal((await get('provider=nope')).status,400)
    assert.deepEqual((await (await get('provider=claude&cwd=relative')).json()).commands,[])
    assert.equal(readLog(log).filter(x=>x.event==='prompt').length,0,'只问清单，没发话')
    const start=async text=>{
      const r=await post(app,'/api/chats',{provider:'claude',cwd,text}),id=r.json().threadId
      if(r.status!==202)return r
      await waitUntil(async()=>(await (await fetch(app.url+'/api/threads/'+id+'/run')).json()).runs?.[0]?.status==='done',{label:'答完'})
      return JSON.stringify(readLog(log).filter(x=>x.event==='prompt').at(-1))
    }
    assert.match(await start('/pdf 看这个'),/"\/pdf 看这个/)
    assert.match(await start('/tmp 里有什么'),/\/tmp 里有什么"/)
    assert.equal((await start('/clear')).status,400)
  }finally{await app.close();env.cleanup?.()}
})
test('GPT 的「/compact」走它的压缩接口，不当一句话发；没说过话的会话压不了',async()=>{
  const env=makeEnv('hub-squeeze-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'项目')
  fs.mkdirSync(cwd)
  const app=await startApp(env,{cli:makeCli(log)})
  try{
    const view=async id=>(await app.req({path:'/api/threads/'+id+'/run'})).json()
    const end=(id,n)=>waitUntil(async()=>{const r=await view(id);return !r.active&&r.runs?.length===n&&r.runs[0]},{label:'第 '+n+' 轮'})
    const seen=event=>readLog(log).filter(x=>x.event===event).length
    const id=(await post(app,'/api/chats',{provider:'codex',cwd,text:'hello'})).json().threadId
    assert.equal((await end(id,1)).status,'done')
    assert.equal((await post(app,'/api/threads/'+id+'/send',{text:'/compact'})).status,202)
    assert.equal((await end(id,2)).status,'done')
    assert.deepEqual([seen('compact'),seen('prompt')],[1,1])
    await post(app,'/api/threads/'+id+'/send',{text:'/compact 只留结论'})
    await end(id,3)
    assert.deepEqual([seen('compact'),seen('prompt')],[1,2],'带了别的话就照普通话发')
    const fresh=await post(app,'/api/chats',{provider:'codex',cwd,text:'/compact'})
    assert.equal(fresh.status,400,fresh.text)
    assert.equal(seen('compact'),1)
  }finally{await app.close();env.cleanup()}
})
