import test from 'node:test'
import assert from 'node:assert/strict'
import {resetCards,readers} from '../server/quota.mjs'
import {read as readBalance} from '../server/balance.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {makeEnv,writeFile,waitUntil as waitFor,rawRequest} from './helper.mjs'
const waitUntil=(fn,opts)=>waitFor(fn,{timeoutMs:30000,...opts})
import {open,uid} from '../server/db.mjs'
import {Agents,resolveCommand} from '../server/agents.mjs'
import {Chat} from '../server/chat.mjs'
import {api} from '../server/http.mjs'
import {chooseReviewer} from '../server/review.mjs'

const spec={id:'demo',name:'小白',kind:'acp',command:[process.execPath,'--version']}
const result=(readonly=true)=>({steps:['start','reply','stop','resume','readonly'].map(id=>({id,name:id,ok:id!=='readonly'||readonly,message:''})),canReadOnly:readonly,models:[]})
function setup(t,options={}){
  const env=makeEnv(),events=[]
  const agents=new Agents(env.home,{check:async()=>result(),emit:(...args)=>events.push(args),...options})
  const file=path.join(agents.dir,'demo.json')
  const update=s=>writeFile(file,JSON.stringify(s))
  if(!options.keys)t.after(async()=>{await agents.close();env.cleanup()})
  const allow=async()=>agents.request('demo','allow',{hash:agents.get('demo').hash})
  const check=async()=>{
    await agents.request('demo','check',{})
    await agents.jobs.get('demo')?.done
  }
  return {env,agents,file,update,allow,check,events}
}

test('刚添加就删掉说明目录，列表也要清空',t=>{
  const {agents}=setup(t)
  agents.add({spec})
  fs.renameSync(agents.dir,agents.dir+'-old')
  assert.deepEqual(agents.list().map(a=>a.id),[])
})

test('换网址删除旧密钥时，不能同时给旧网址存新密钥',async t=>{
  const {agents,update,allow,env}=setup(t,{keys:{has:()=>true,drop:async()=>{},save:async()=>{}}})
  t.after(async()=>{await agents.close();env.cleanup()})
  const api={id:'demo',name:'测试',kind:'openai',model:'test',baseUrl:'https://old.example'}
  update(api)
  await allow()
  update({...api,baseUrl:'https://new.example'})
  const pending=allow()
  update(api)
  const saving=agents.request('demo','key',{key:'new'})
  await pending
  await assert.rejects(saving,{status:409})
})

test('换参数重新允许后，第一次点自检就检查新命令',async t=>{
  const {agents,update,allow}=setup(t,{check:({signal})=>new Promise(resolve=>{
    signal.addEventListener('abort',()=>resolve(result()))
  })})
  update(spec)
  await allow()
  await agents.request('demo','check',{})
  update({...spec,command:[process.execPath,'--help']})
  await allow()
  agents.check=async()=>result()
  const [,{agent}]=await agents.request('demo','check',{})
  assert.equal(agent.busy,true)
  await agents.jobs.get('demo')?.done
  assert.equal(agents.get('demo').state,'ready')
})

test('说明文件逐字段检查，坏文件和坏状态不影响其他家',t=>{
  const {env,agents,file,update}=setup(t)
  for(const patch of [{id:'ab'},{id:'claude'},{id:'jev'},{id:'x'},{id:'../ab'},{id:'UP'},{name:'x\nz'},{name:'x'.repeat(21)},
    {kind:'unknown'},{command:'prog'},{command:[]},{command:['xx',null]},{command:Array(21).fill('x')},{command:['./a']},
    {command:['a\0']},{readOnlyMode:true},{color:'red'},{about:'a'.repeat(41)},{other:1},{model:'x'},{login:[]},{home:42}]){
    update({...spec,...patch})
    const a=agents.get('demo')
    assert.equal(a.state,'bad',JSON.stringify(patch))
    assert.ok(a.message)
  }
  for(const baseUrl of ['http://remote.test','https://u:p@example.org','http://localhost.evil','https://example.org?','https://example.org#','file:///a']){
    assert.throws(()=>agents.add({spec:{id:'url',name:'URL',kind:'openai',baseUrl,model:'x'}}),/baseUrl/)
  }
  writeFile(file,'{')
  assert.equal(agents.get('demo').state,'bad')
  writeFile(file,' '.repeat(16385))
  assert.match(agents.get('demo').message,/16/)
  writeFile(path.join(agents.dir,'xx.json'),'{')
  update(spec)
  writeFile(agents.file,'{')
  assert.deepEqual(new Agents(env.home).list().map(a=>a.state).sort(),['bad','needs_allow'])
  update({...spec,command:['no-such-ai-123456']})
  assert.equal(agents.get('demo').state,'missing')
})

test('npm 包装器只取真实入口，参数按原样传递',t=>{
  const {env}=setup(t),shim=path.join(env.root,'a.cmd'),js=path.join(env.root,'a b.cjs')
  writeFile(js,'')
  writeFile(shim,'@"%dp0%\\node.exe" "%dp0%\\a b.cjs" %*')
  assert.deepEqual(resolveCommand([shim,'& echo 1']),[process.execPath,js,'& echo 1'])
  writeFile(shim,'echo 不执行')
  assert.equal(resolveCommand([shim]),undefined)
})

test('允许绑定完整命令，自检去重，改命令丢弃晚到的结果，关闭等退出',async t=>{
  let count=0,stopped=false
  const gate=Promise.withResolvers()
  const {agents,allow,update,events}=setup(t,{async check({signal,onStep}){
    count++
    onStep(result().steps[0])
    if(count===1)await gate.promise
    else await new Promise(ok=>signal.addEventListener('abort',()=>setImmediate(()=>{stopped=true;ok()})))
    return result()
  }})
  const a=agents.add({spec})
  await assert.rejects(agents.request('demo','check',{}),{status:409})
  await allow()
  const run=()=>agents.request('demo','check',{})
  await Promise.all([run(),run()])
  assert.equal(count,1)
  assert.equal(agents.get('demo').check.steps.length,1)
  update({...spec,command:[process.execPath,'--help']})
  gate.resolve()
  await agents.jobs.get('demo').done
  assert.equal(agents.get('demo').state,'needs_allow')
  await assert.rejects(agents.request('demo','allow',{hash:a.hash}),{status:409})
  await allow()
  await run()
  await agents.close()
  assert.equal(stopped,true)
  assert.ok(events.every(([type,data])=>type==='agents'&&data.id==='demo'))
})

async function rig(t,balance){
  const vault=new Map(),calls=[],secret='test-value-never-returned'
  const at=(home,id)=>(path.basename(home)==='balance'?'balance/':'')+id
  const keys={has:(h,id)=>vault.has(at(h,id)),save:(h,id,k)=>vault.set(at(h,id),k),drop:(h,id)=>vault.delete(at(h,id)),load:(h,id)=>vault.get(at(h,id))}
  const {env,agents,file,update}=setup(t,{keys,...balance&&{balance},check:async({agent})=>result(agent.readOnlyMode==='safe')})
  const runner={models:async()=>[{id:'manual',name:'手选',efforts:[]}],async run(o){
    calls.push(o)
    if(!o.nativeId)o.onNative(uid())
    o.live.text('好的')
    return {done:Promise.resolve({status:'done'}),steer:()=>false,stop(){},kill(){}}
  }}
  const db=open(env.home),cli={claude:['fake'],codex:null,antigravity:null}
  const chat=new Chat(db,{...env,agents,cli,runners:{claude:runner,acp:runner,openai:runner}})
  chat.snaps.take=async()=>uid()
  chat.snaps.diff=async()=>[]
  const app=api(db,chat),server=createServer(app.handle)
  t.after(async()=>{
    await app.stop()
    server.close()
    server.closeAllConnections()
    await chat.close()
    db.close()
    env.cleanup()
  })
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  const req=async(route='',body,status=200,headers={'x-ai-hub':'1'})=>{
    const res=await rawRequest(server.address().port,{method:body?'POST':'GET',path:'/api/'+route,body,headers})
    assert.equal(res.text.includes(secret),false)
    assert.equal(res.status,status,res.text.slice(0,200))
    return res.json()
  }
  const add=async(spec)=>{
    const {agent}=await req('agents',{spec},201)
    await req('agents/'+spec.id+'/allow',{hash:agent.hash})
    await req('agents/'+spec.id+'/check',{},202)
    await waitUntil(()=>agents.get(spec.id)?.state==='ready')
  }
  return {chat,calls,agents,req,add,vault,secret,file,update,cwd:env.root}
}

test('加预设、允许、存删密钥和自检，接口与状态文件不泄密',async t=>{
  const {req,agents,secret,vault}=await rig(t)
  await req('agents',undefined,403,{})
  await req('agents',{preset:'deepseek'},403,{})
  await req('agents',{spec:{...spec,key:secret}},400)
  const {agent}=await req('agents',{preset:'deepseek'},201)
  await req('agents',{preset:'deepseek'},409)
  assert.equal(agent.state,'needs_allow')
  const {hash}=agent
  const route='agents/deepseek/'
  await req(route+'allow',{hash:'wrong'},409)
  assert.equal((await req(route+'allow',{hash})).agent.state,'needs_key')
  assert.equal((await req(route+'key',{key:secret})).agent.state,'needs_check')
  assert.ok((await req(route+'check',{},202)).agent.busy)
  await waitUntil(()=>agents.get('deepseek').state==='ready')
  assert.equal((await req('agents')).agents[0].canReadOnly,true)
  assert.ok(!fs.readFileSync(agents.file,'utf8').includes(secret))
  assert.equal((await req(route+'key',{key:''})).agent.state,'needs_key')
  assert.equal(vault.size,0)
  await req(route+'key',{key:secret})
  await req(route+'remove',{})
  assert.equal(vault.size,0)
  assert.ok(fs.existsSync(path.join(agents.dir,'removed','deepseek.json')))
})

test('未允许时不能收余额密钥，改命令后也不能自动查余额',async t=>{
  const used=[]
  const {agents,req,secret}=await rig(t,async(id,key)=>{used.push(key);return []})
  const dsh={...spec,id:'dsh'}
  const a=agents.add({spec:dsh})
  await req('agents/dsh/balance',{key:secret},409)
  assert.equal(used.length,0)
  await req('agents/dsh/allow',{hash:a.hash})
  await req('agents/dsh/balance',{key:secret})
  writeFile(path.join(agents.dir,'dsh.json'),JSON.stringify({...dsh,command:[process.execPath]}))
  await agents.refreshBalances()
  assert.equal(used.length,1)
})

test('查余额：先查成再存，密钥不外泄，只发给官方地址，移除一起删',async t=>{
  let answer=()=>[{unit:'¥',left:12.345}]
  const used=[]
  const {req,add,agents,vault,secret}=await rig(t,async(id,key)=>{used.push([id,key]);return answer()})
  await add({...spec,id:'dsh',name:'DeepSeek'})
  const route='agents/dsh/balance',now=async()=>(await req('quotas')).meters.dsh.balance
  assert.deepEqual(await now(),{own:true,hasKey:false})
  await req(route,{key:secret},403,{})
  for(const key of [1,'a b','密钥','x'.repeat(301)])await req(route,{key},400)
  assert.equal(used.length,0)
  answer=()=>{throw Object.assign(new Error('密钥无效或已过期。'),{known:true})}
  assert.equal((await req(route,{key:secret},400)).message,'密钥无效或已过期。')
  answer=()=>{throw new Error(secret)}
  await req(route,{key:secret},500)
  assert.equal(vault.size,0)
  answer=()=>[{unit:'¥',left:12.345}]
  await req(route,{key:secret})
  assert.equal(vault.get('balance/dsh'),secret)
  assert.equal((await now()).rows[0].left,12.345)
  // 先查的后回来，不能盖掉新的
  let slow
  answer=()=>new Promise(ok=>{slow=ok})
  const first=agents.refreshBalances()
  await waitUntil(()=>slow)
  answer=()=>[{unit:'¥',left:12.345}]
  await agents.refreshBalances()
  slow([{unit:'¥',left:99}])
  await first
  assert.equal((await now()).rows[0].left,12.345)
  answer=()=>{throw new Error(secret)}
  await agents.refreshBalances()
  assert.deepEqual([(await now()).rows[0].left,(await now()).error],[12.345,'余额查询失败，请稍后重试。'])
  await req(route,{key:''})
  assert.deepEqual([vault.size,await now()],[0,{own:true,hasKey:false}])
  answer=()=>[{unit:'¥',left:1}]
  await req(route,{key:secret})
  await req('agents/dsh/remove',{})
  assert.equal(vault.size,0)

  const calls=[],reply=(status,body)=>async(url,init)=>{calls.push([url,init.headers.Authorization,init.redirect]);return new Response(typeof body==='string'?body:JSON.stringify(body),{status})}
  const info=(currency,total_balance)=>({currency,total_balance})
  assert.deepEqual(await readBalance('dsh','k',reply(200,{balance_infos:[info('CNY','8.50'),info('USD','0.00')]})),[{unit:'¥',left:8.5}])
  assert.deepEqual(await readBalance('dsh','k',reply(200,{balance_infos:[info('CNY','0'),info('USD','0')]})),[{unit:'¥',left:0}])
  assert.deepEqual(calls[0],['https://api.deepseek.com/user/balance','Bearer k','error'])
  for(const bad of ['x',{},{balance_infos:[]},{balance_infos:[info('CNY','')]},{balance_infos:[info('XXX','1')]},{balance_infos:[null]}])await assert.rejects(readBalance('dsh','k',reply(200,bad)),/无法识别/)
  await assert.rejects(readBalance('dsh','k',reply(401,'')),/密钥无效/)
  await assert.rejects(readBalance('dsh','k',async()=>{throw new Error('k')}),/连接 DeepSeek 失败/)
})

test('GPT 重置卡：没卡不发请求，断网重试用同一个编号，用完换新编号',async t=>{
  const {chat,req}=await rig(t),calls=[]
  const query=chat.quotas,read=readers.codex
  chat.cmd=()=>['codex'];chat.quotas=async()=>{}
  t.after(()=>{readers.codex=read})
  let answer=async()=>'reset'
  const use=(cmd,key,id)=>{calls.push([key,id]);return answer()}
  await assert.rejects(chat.useReset('a',use),/不可用/)
  await req('quotas/reset',{creditId:'a'},403,{})
  for(const creditId of [1,'',null])await req('quotas/reset',{creditId},400)
  assert.equal((await req('quotas/reset',{creditId:'a'},409)).error,'no_card')
  chat.resetCards=resetCards({availableCount:3,credits:[{id:'b',status:'available',expiresAt:20},{id:'a',status:'available',expiresAt:10,title:' 卡 '},{id:'x',status:'redeemed',expiresAt:1}]})
  assert.deepEqual(chat.resetCards.list.map(c=>[c.id,c.title,c.expiresAt]),[['a','卡',10000],['b',null,20000]])
  assert.equal((await req('quotas')).resetCards.count,3)
  await assert.rejects(chat.useReset('x',use),/不可用/)
  await assert.rejects(chat.useReset(undefined,use),/不可用/)
  assert.equal(calls.length,0)
  answer=async()=>{throw new Error('无响应')}
  await assert.rejects(chat.useReset('a',use),/无法确认/)
  await assert.rejects(chat.useReset('b',use),/上一张/) // 结果不明时不许换一张
  let done
  answer=()=>new Promise(ok=>{done=ok})
  const slow=chat.useReset('a',use)
  await assert.rejects(chat.useReset('b',use),/正在使用重置卡/)
  done('reset')
  assert.equal(await slow,'reset')
  assert.equal(calls[0][0],calls[1][0])
  assert.deepEqual([chat.resetCards.count,chat.resetCards.list.map(c=>c.id)],[2,['b']]) // 没刷新也先划掉
  const stale=resetCards({availableCount:3,credits:['a','b'].map(id=>({id,status:'available'}))})
  let back
  readers.codex=()=>new Promise(ok=>{back=()=>ok(Object.assign([],{cards:stale}))})
  const late=query.call(chat,['codex'])
  await new Promise(r=>setTimeout(r,5));chat.resetDone=Date.now();back();await late
  assert.equal(chat.resetCards.count,2) // 晚到的旧查询不能把用掉的卡写回来
  await assert.rejects(chat.useReset('a',use),/不可用/)
  assert.equal(calls.length,2)
  answer=async()=>'nothingToReset'
  assert.equal(await chat.useReset('b',use),'nothingToReset')
  assert.equal(chat.resetCards.count,2)
  assert.notEqual(calls[1][0],calls[2][0])
  answer=async()=>{throw new Error('Method not found')}
  await assert.rejects(chat.useReset('b',use),/版本过旧/)
  assert.equal(resetCards(null),null)
  assert.deepEqual(resetCards({availableCount:0}),{count:0,list:null})
})

test('单聊、群里按显示名点名、同题对比，换命令与移除后拒绝发送',async t=>{
  const {req,chat,agents,calls,add,cwd,update}=await rig(t)
  const input={...spec,readOnlyMode:'safe'}
  await add(input)
  assert.deepEqual((await req('quotas')).members,['claude','demo'])
  chat.list=async id=>id==='demo'?[{id:'manual'}]:[]
  assert.equal((await req('options')).providers.at(-1).id,'demo')
  const b={cwd,text:'好',provider:'demo',model:'manual',auto:true,cmd:['wrong']}
  const {threadId}=await req('chats',b,202)
  await waitUntil(()=>!chat.active.size)
  assert.deepEqual(calls[0].cmd,[process.execPath,'--version'])
  assert.equal(calls[0].agent.name,spec.name)
  assert.equal(calls[0].home,agents.home)
  assert.equal(calls[0].auto,false)
  assert.equal(calls[0].model,'manual')
  await req('chats',{cwd,text:'@小白 说说',grp:{members:['claude','demo'],host:'claude'}},202)
  await waitUntil(()=>!chat.active.size)
  assert.equal(calls[1].provider,'demo')
  await req('compares',{cwd,text:'比较',providers:['claude','demo']},202)
  await waitUntil(()=>!chat.active.size)
  assert.ok(calls.some(o=>o.provider==='demo'&&o.compare&&o.readOnly))
  update({...input,command:[process.execPath,'--help']})
  await req('threads/'+threadId+'/send',{text:'继续'},409)
  await req('agents/demo/remove',{})
  assert.equal((await req('threads/'+threadId+'/run')).runs.length,1)
  await req('threads/'+threadId+'/send',{text:'继续'},409)
  assert.equal(calls.length,4)
})

test('未通过只读步骤的只能执行，保存的角色在运行时回退',async t=>{
  const {chat,req,cwd,add}=await rig(t)
  await add(spec)
  const roles=structuredClone(chat.settings.values.roles)
  for(const key of ['advise','review','do'])roles[key].provider='demo'
  assert.ok(chat.settings.patch({roles}))
  assert.equal(chat.role('advise').provider,'claude')
  assert.equal(chat.role('review').provider,'claude')
  assert.equal(chat.role('do').provider,'demo')
  assert.equal(chat.settings.values.roles.review.provider,'demo')
  assert.equal(chooseReviewer('claude','auto',{demo:{canReadOnly:false,used:0}},70).reviewer,null)
  const r=await req('compares',{cwd,text:'问题',providers:['claude','demo']},400)
  assert.match(r.message,/小白.*只读/)
})
test('换了网址，旧密钥删掉、要重新填；没允许前不收密钥；网络共享路径不收',async t=>{
  const {req,agents,secret,vault}=await rig(t)
  const route='agents/deepseek/'
  const {agent}=await req('agents',{preset:'deepseek'},201)
  await req(route+'key',{key:secret},409)
  await req(route+'allow',{hash:agent.hash})
  await req(route+'key',{key:secret})
  const file=path.join(agents.dir,'deepseek.json'),d=JSON.parse(fs.readFileSync(file,'utf8'))
  fs.writeFileSync(file,JSON.stringify({...d,baseUrl:'https://other.example/v1'},null,1))
  const now=agents.get('deepseek')
  assert.equal(now.state,'needs_allow');assert.equal(now.hasKey,false)
  assert.equal((await req(route+'allow',{hash:now.hash})).agent.state,'needs_key')
  assert.equal(vault.size,0)
  vault.set('deepseek','old') // 密钥在、却没记下是给哪个网址的：允许时一样删掉
  fs.writeFileSync(file,JSON.stringify({...d,baseUrl:'http://127.0.0.1:9'}))
  assert.equal((await req(route+'allow',{hash:agents.get('deepseek').hash})).agent.hasKey,false)
  assert.equal(vault.size,0)
  await req('agents',{spec:{id:'share',name:'S',kind:'acp',command:['\\\\server\\a\\x.exe']}},400)
})
test('桌面软件自带的命令行交给系统 cmd，特殊符号不收；只读变量要检查',{skip:process.platform!=='win32'},t=>{
  const {env,agents}=setup(t),shim=path.join(env.root,'dsh.cmd')
  writeFile(shim,'@echo off\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"%~dp0..\\App.exe" "%~dp0cli.js" %*')
  const r=resolveCommand([shim,'--profile','acp'])
  assert.match(r[0],/System32\\cmd\.exe$/i)
  assert.deepEqual(r.slice(1),['/d','/c',shim,'--profile','acp'])
  assert.equal(resolveCommand([shim,'a&calc']),undefined)
  const add=readOnlyEnv=>agents.add({spec:{...spec,readOnlyEnv}})
  for(const bad of [{},{PATH:'x'},{NODE_OPTIONS:'x'},{A_B:'x y'},{a:'x'},'x'])assert.throws(()=>add(bad),{status:400})
  assert.deepEqual(add({A_B:'read-only'}).readOnlyEnv,{A_B:'read-only'})
})
