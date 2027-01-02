import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {Link,deadline} from '../server/link.mjs'
import {once,getEventListeners} from 'node:events'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {start} from '../server/main.mjs'
import {load,has,save} from '../server/keys.mjs'
import {makeEnv,writeFile,writeLines,claudePath,waitUntil as waitFor,rawRequest,openSse} from './helper.mjs'
const waitUntil=(fn,opts)=>waitFor(fn,{timeoutMs:30000,...opts})

const ip='127.0.0.1',addresses=()=>[ip]
const gate={port:0,addresses,allow:addr=>addr===ip,pollMs:25}
const write={'x-ai-hub':'1'}
const post=(port,path,body={},headers=write)=>rawRequest(port,{path,method:'POST',headers,body})
const portOf=app=>Number(new URL(app.url).port)
const get=async(port,path)=>(await rawRequest(port,{path})).json()

test('收到响应头后正文超时或中断，关闭请求并释放取消监听',async t=>{
  const server=http.createServer((req,res)=>{
    res.write('{')
    if(req.url==='/cut')setImmediate(()=>res.destroy())
  })
  server.listen(0,ip)
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const l=new Link({timeout:500},{id:'h123abc',target:ip+':'+server.address().port})
  l.ip=ip
  for(const url of ['/cut','/slow']){
    await assert.rejects(l.call(url))
    assert.equal(getEventListeners(l.signal,'abort').length,0)
  }
})

test('截止前完成会移除监听，外部取消和已取消的信号都能传下去',()=>{
  const parent=new AbortController()
  {
    using done=deadline(parent.signal,30000)
    assert.equal(done.signal.aborted,false)
    assert.equal(getEventListeners(parent.signal,'abort').length,1)
  }
  assert.equal(getEventListeners(parent.signal,'abort').length,0)
  using active=deadline(parent.signal,30000)
  parent.abort()
  assert.equal(active.signal.aborted,true)
  assert.equal(getEventListeners(parent.signal,'abort').length,0)
  using late=deadline(parent.signal,30000)
  assert.equal(late.signal.aborted,true)
})

test('旧凭证失效后按当前地址配对',async t=>{
  const env=makeEnv()
  t.after(()=>env.cleanup())
  const l=new Link({home:env.home,addresses,allow:()=>true,change(){}},{id:'h123abc',target:ip})
  await save(env.home,l.id,'d'+'a'.repeat(24)+'.'+'b'.repeat(43)+'@127.0.0.2')
  const seen=[]
  l.hello=async()=>{seen.push(l.ip);return false}
  l.pair=async()=>{seen.push(l.ip);throw Error()}
  await l.connect(false)
  assert.deepEqual(seen,['127.0.0.2',ip])
})

test('凭证一时读不出来，手动连接没配成也留着',async t=>{
  const env=makeEnv()
  t.after(()=>env.cleanup())
  fs.mkdirSync(path.join(env.home,'keys','link-h123abc.bin'),{recursive:true}) // 换成文件夹，哪个系统都读不出来
  const l=new Link({home:env.home,addresses,allow:()=>true,change(){}},{id:'h123abc',target:ip})
  let asked=0
  l.pair=async()=>{asked++;throw Error()}
  await l.connect(false)
  assert.equal(asked,1)
  assert.equal(has(env.home,'link-h123abc'),true)
})

test('只连指定的门，过滤重定向、Cookie 和分块回显的凭证，立即探活并关闭旧流',async t=>{
  const c=await client(t,{beat:60000,delays:[500]})
  const token=randomBytes(32).toString('base64url')
  const auth='d'+randomBytes(12).toString('hex')+'.'+token
  let hits=0,checks=0,closed=false,seen
  const server=http.createServer((req,res)=>{
    if(req.url==='/gate/hello'){
      checks++
      if(checks>1&&checks<5)return res.writeHead(503).end()
      return res.end(JSON.stringify({hub:true,ok:true}))
    }
    if(req.url==='/stream'){
      res.on('close',()=>closed=true)
      return res.write('ready')
    }
    if(req.url==='/trap')hits++
    seen=req.headers
    res.writeHead(302,{Location:'http://'+ip+':'+server.address().port+'/trap','Set-Cookie':'x=1',ETag:token})
    res.write(req.headers.authorization.slice(0,-10))
    setImmediate(()=>res.end(req.headers.authorization.slice(-10)))
  })
  server.listen(0,ip)
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const id=await c.add(ip+':'+server.address().port)
  await save(c.env.home,'link-'+id,auth+'@'+ip)
  await c.act('connect')
  const base=portOf(await c.state('connected'))
  const r=await rawRequest(base,{headers:{origin:'null',cookie:'x=1',authorization:'forged','x-ai-hub-base':'5000'}})
  assert.equal(r.status,302)
  assert.equal(hits,0)
  assert.equal(seen.origin,undefined)
  assert.equal(seen.cookie,undefined)
  assert.equal(seen.authorization==='Bearer '+auth,true)
  assert.equal(seen['x-ai-hub-base'],String(base))
  for(const name of ['location','set-cookie','etag'])assert.equal(r.headers[name],undefined)
  assert.ok(!r.text.includes(token))
  assert.equal((await rawRequest(base+1,{path:'/%2e%2e/%2e%2e/api/threads'})).status,403)
  const req=http.get({host:ip,port:base,path:'/stream'})
  const [res]=await once(req,'response')
  res.on('error',()=>{})
  await once(res,'data')
  for(let i=2;i<=4;i++){
    assert.equal((await c.act('poke')).status,200)
    await waitUntil(()=>checks>=i)
    if(i<4)await c.state('connected')
  }
  await c.state('retrying')
  await waitUntil(()=>closed&&res.destroyed)
  assert.equal(portOf(await c.state('connected')),base)
})

async function client(t,options={},old){
  const env=makeEnv(),file=path.join(env.home,'hosts.json')
  // SSH 测试也从第一组端口起步，两个进程可能同时探到它空着。
  const used=Object.fromEntries(Array.from({length:10},(_,i)=>[4810+i*10,'h000000']))
  writeFile(path.join(env.home,'host-ports.json'),JSON.stringify(used))
  if(old)writeFile(file,JSON.stringify(old))
  const link={addresses,allow:addr=>addr===ip,pollMs:30,delays:[150],...options}
  const launch=()=>start({...env,port:0,link,gate,cli:{}})
  let app=await launch(),id
  t.after(async()=>{await app.close();env.cleanup()})
  const port=()=>portOf(app)
  const hosts=async()=>(await get(port(),'/api/hosts')).hosts
  const act=action=>post(port(),'/api/hosts/'+id+'/'+action)
  const state=s=>waitUntil(async()=>(await hosts()).find(h=>h.id===id&&h.state===s),{label:s})
  const add=async target=>{
    const r=await post(port(),'/api/hosts',{kind:'hub',target})
    assert.equal(r.status,201,r.text)
    id=r.json().hosts.at(-1).id
    return id
  }
  const restart=async()=>{await app.close();app=await launch()}
  return {port,file,env,act,state,add,hosts,restart}
}
async function machines(t,options={}){
  const c=await client(t,options)
  const env=makeEnv(),cwd=path.join(env.root,'project')
  writeFile(path.join(cwd,'a.html'),'<p>远程网页</p>')
  writeFile(path.join(cwd,'b.png'),Buffer.from([1,2,3,4]))
  writeLines(claudePath(env.sourceHome,'p','link.jsonl'),[
    {type:'user',uuid:'u',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'preview'}},
    {type:'assistant',uuid:'w',cwd,timestamp:'2026-01-01T00:00:01Z',message:{role:'assistant',content:[{type:'tool_use',id:'w1',name:'mcp__visualize__show_widget',input:{title:'演示',widget_code:'<b>远程演示</b> sk-'+'a'.repeat(30)}}]}}
  ])
  const cli={claude:[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),'claude']}
  const app=await start({...env,port:0,gate,cli})
  t.after(async()=>{await app.close();env.cleanup()})
  const port=portOf(app)
  const devices=()=>get(port,'/api/devices')
  const device=async(body,id,action)=>{
    const r=await post(port,'/api/devices'+(id?'/'+id+'/'+action:''),body)
    assert.equal(r.status,200,r.text)
    return r.json()
  }
  await device({on:true})
  const target=await waitUntil(async()=>(await devices()).listening[0])
  const id=await c.add(target)
  const pair=async(action='approve')=>{
    await device({pairing:true})
    await c.act('connect')
    const h=await c.state('pairing')
    assert.match(h.code,/^\d{6}$/)
    const [p]=(await devices()).pending
    assert.equal(p.code,h.code)
    assert.equal(p.kind,'hub')
    await device({level:'full'},p.id,action)
    return p.id
  }
  return {...c,id,devices,device,pair,cwd}
}

test('两台总管核对配对码，代理会话、消息、事件和独立预览，重启后直接连接',async t=>{
  const {id,port,env,file,act,state,hosts,pair,cwd,restart}=await machines(t)
  await pair()
  const h=await state('connected'),base=portOf(h)
  assert.equal(h.kind,'hub')
  assert.equal(h.url,'http://'+ip+':'+base+'/')
  assert.ok(!('code' in h))
  assert.equal((await act('stop')).status,400)
  const auth=await load(env.home,'link-'+id)
  assert.ok(auth)
  const page=await rawRequest(base)
  assert.equal(page.status,200)
  const csp=page.headers['content-security-policy']
  assert.ok(csp.includes("frame-ancestors 'self' http://127.0.0.1:"+port()+' http://localhost:'+port()))
  assert.ok(csp.includes("default-src 'self'"))
  for(const text of [page.text,JSON.stringify(await hosts()),fs.readFileSync(file,'utf8')])assert.ok(!text.includes(auth.split('.')[1]))
  assert.equal(JSON.parse(fs.readFileSync(file))[0].kind,'hub')
  const req=(path,headers)=>rawRequest(base,{path,headers})
  assert.equal((await req('/',{host:'evil:'+base})).status,403)
  for(const site of ['cross-site','same-site']){
    for(const path of ['/api/threads','/%61pi%2fthreads','/x/../api/threads'])
      assert.equal((await req(path,{'sec-fetch-site':site})).status,403)
  }
  for(const headers of [{},{...write,origin:'null'},{...write,origin:'http://localhost:1'}])
    assert.equal((await post(base,'/api/chats',{},headers)).status,403)
  assert.equal((await req('/api/devices')).status,403)
  const events=await openSse(base)
  t.after(()=>events.close())
  const r=await post(base,'/api/chats',{provider:'claude',cwd,text:'WRITE'},{...write,origin:h.url.slice(0,-1)})
  assert.equal(r.status,202,r.text)
  const {threadId}=r.json()
  await events.nextEvent(e=>e.data.includes(threadId))
  const thread='/api/threads/'+threadId
  const done=n=>waitUntil(async()=>{
    const run=await get(base,thread+'/run')
    return !run.active&&run.runs.length===n&&run.runs.every(x=>x.status==='done')
  })
  events.close()
  await done(1)
  const previewId=await waitUntil(async()=>(await get(base,'/api/threads')).threads.find(x=>x.id!==threadId)?.id)
  assert.equal((await post(base,thread+'/send',{text:'再聊一轮'})).status,202)
  await done(2)
  for(const file of ['a.html','b.png']){
    const url=new URL((await get(base,'/api/threads/'+previewId+'/file?path='+file)).url)
    assert.equal(url.origin,'http://127.0.0.1:'+(base+1))
    const preview=headers=>rawRequest(base+1,{path:url.pathname,headers})
    assert.equal((await preview({host:ip+':'+base})).status,403)
    assert.equal((await post(base+1,url.pathname)).status,405)
    const full=await preview()
    assert.equal(full.status,200)
    if(file==='a.html')assert.match(full.text,/远程网页/)
    else{
      assert.equal(full.text,'\x01\x02\x03\x04')
      const range=await preview({range:'bytes=1-2'})
      assert.equal(range.status,206)
      assert.equal(range.text,'\x02\x03')
      assert.equal((await rawRequest(base+1,{path:url.pathname,method:'HEAD'})).status,200)
    }
  }
  // 里外两层的预览和演示：外层放行的地址要换成这边的，里层凭一次性口令进
  const {safe}=await get(base,'/api/threads/'+previewId+'/file?path=a.html')
  const shell=new URL(safe),outer=await rawRequest(base+1,{path:shell.pathname})
  assert.ok(outer.headers['content-security-policy'].includes('frame-src http://127.0.0.1:'+(base+1)+';'))
  const inner=dest=>rawRequest(base+1,{path:shell.pathname+'?inner=1',headers:{'sec-fetch-dest':dest}})
  assert.equal((await inner('document')).status,403)
  assert.match((await inner('iframe')).text,/远程网页/)
  const {items}=await get(base,'/api/threads/'+previewId+'/items')
  const demo='/api/items/'+items.find(x=>/show_widget/.test(x.toolName)).id+'/widget'
  const frame=await req(demo)
  assert.ok(frame.headers['content-security-policy'].includes('frame-src http://'+ip+':'+base+';'))
  assert.ok(frame.headers['content-security-policy'].includes("frame-ancestors 'self' "))
  const once=demo+'?inner='+/\)\("([0-9a-f]{32})"\)/.exec(frame.text)[1],cross={'sec-fetch-site':'cross-site','sec-fetch-dest':'iframe'}
  const code=await req(once,cross)
  assert.match(code.text,/远程演示/)
  assert.doesNotMatch(code.text,/sk-a/)
  assert.equal((await req(once,cross)).status,403,'口令只能用一次')
  assert.equal((await req(demo,cross)).status,403)
  // 两个后台共用命令行进程池，重启前让假命令行自行退出。
  assert.equal((await post(base,thread+'/send',{text:'CRASH'})).status,202)
  await waitUntil(async()=>{
    const run=await get(base,thread+'/run')
    return !run.active&&run.runs.some(x=>x.status==='error')
  })
  const list=async()=>rawRequest(port(),{path:'/api/hosts/'+id+'/threads'})
  const away=(await list()).json()
  assert.ok(away.threads.some(x=>x.id===previewId),'本机列得出那台的会话')
  assert.ok(!JSON.stringify(away).includes(auth.split('.')[1]))
  await restart()
  assert.equal(portOf(await state('connected')),base,'没断开过的，重开后自己连上')
  await act('disconnect')
  await assert.rejects(rawRequest(base))
  assert.equal((await list()).status,409)
  await restart()
  await wait(300)
  assert.equal((await hosts())[0].state,'off','自己断开的不会偷偷连回去')
  await act('connect')
  assert.equal(portOf(await state('connected')),base)
  await act('remove')
  assert.equal(has(env.home,'link-'+id),false)
  await assert.rejects(rawRequest(base+1))
})

test('未开放、拒绝配对、撤销设备后停止并清凭证',async t=>{
  const {act,state,pair,device,env,id}=await machines(t)
  await act('connect')
  assert.equal((await state('error')).message,'请先在那台电脑的 AI 总管中点击「添加设备」，然后重试')
  await pair('deny')
  assert.match((await state('error')).message,/拒绝|过期/)
  const remote=await pair()
  const base=portOf(await state('connected'))
  assert.ok(has(env.home,'link-'+id))
  await device({},remote,'remove')
  assert.equal((await act('poke')).status,200)
  assert.equal((await state('error')).message,'那台电脑已经移除了这台设备，请重新连接配对')
  assert.ok(!has(env.home,'link-'+id))
  await assert.rejects(rawRequest(base))
  await wait(200)
  await state('error')
  await save(env.home,'link-'+id,'d'+randomBytes(12).toString('hex')+'.'+randomBytes(32).toString('base64url'))
  await act('connect')
  await state('pairing')
  assert.ok(!has(env.home,'link-'+id))
  await act('disconnect')
  await state('off')
})

test('三次不通才重连，九个端口在重连时都还在',async t=>{
  let online=true
  const {act,state,pair}=await machines(t,{addresses:()=>online?[ip]:[],beat:60,delays:[300]})
  await pair()
  const base=portOf(await state('connected'))
  online=false
  await state('retrying')
  for(let i=0;i<=8;i++)assert.equal((await rawRequest(base+i)).status,502)
  online=true
  assert.equal(portOf(await state('connected')),base)
  assert.equal((await rawRequest(base)).status,200)
  await act('disconnect')
  for(let i=0;i<=8;i++)await assert.rejects(rawRequest(base+i))
})

test('旧名单、地址校验、没连 Tailscale、拒绝连接和超时',async t=>{
  let online=false
  const c=await client(t,{addresses:()=>online?[ip]:[],timeout:150},[{id:'h123abc',target:'me@box',base:4910}])
  assert.equal((await c.hosts())[0].kind,'ssh')
  assert.equal((await post(c.port(),'/api/hosts/h123abc/poke')).status,200)
  for(const target of ['http://box','user@box','box/dir','box:0','box:65536','1.2.3.500','box?x','-bad','a..b']){
    assert.equal((await post(c.port(),'/api/hosts',{kind:'hub',target})).status,400,target)
  }
  const server=http.createServer()
  server.listen(0,ip)
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  await c.add('localhost:'+server.address().port)
  const error=async()=>{
    await c.act('connect')
    return (await c.state('error')).message
  }
  assert.equal(await error(),'这台电脑的 Tailscale 未连接')
  online=true
  assert.match(await error(),/无响应/)
  server.close()
  server.closeAllConnections()
  assert.match(await error(),/未运行/)
})

test('只连 Tailscale 地址：填别的 IP，或名字解析到别处，一个字节都不发',async t=>{
  let hits=0
  const server=http.createServer((q,r)=>{hits++;r.end('{}')})
  server.on('connection',()=>hits++)
  server.listen(0,ip)
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const c=await client(t,{allow:undefined})
  for(const host of [ip,'localhost']){
    await c.add(host+':'+server.address().port)
    await c.act('connect')
    assert.match((await c.state('error')).message,/不是 Tailscale 地址/)
  }
  assert.equal(hits,0)
})

test('刚要占的端口被别的程序抢了，就换一组',async t=>{
  const r={signal:new AbortController().signal,h:{},servers:[],r:{}}
  const taken=http.createServer();taken.listen(0,ip);await once(taken,'listening')
  t.after(()=>{taken.close();for(const s of r.servers)s.close()})
  let n=0
  r.r.reserve=async h=>{h.base=n++?0:taken.address().port}
  // base 为 0 时九个都由系统挑，只看它有没有再试
  Object.defineProperty(r.h,'base',{set(v){this.v=v},get(){return this.v}})
  r.listen=Link.prototype.listen
  await r.listen().catch(()=>{})
  assert.ok(n>=2)
})
