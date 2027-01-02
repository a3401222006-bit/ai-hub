import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {Gate} from '../server/gate.mjs'
import {Preview} from '../server/preview.mjs'
import {start} from '../server/main.mjs'
import {makeEnv,writeFile,writeLines,claudePath,waitUntil as waitFor,rawRequest,openSse} from './helper.mjs'
const waitUntil=(fn,opts)=>waitFor(fn,{timeoutMs:30000,...opts})

const ip='127.0.0.1',minute=60000
const options={port:0,addresses:()=>[ip],allow:addr=>addr===ip,pollMs:25}
const write={'x-ai-hub':'1'}
const post=(port,path,body,headers={})=>rawRequest(port,{method:'POST',path,body,headers})
const portOf=view=>Number(view.listening[0]?.split(':')[1])
async function fixture(t,opts={},raw){
  const env=makeEnv(),file=path.join(env.home,'devices.json')
  if(raw)fs.writeFileSync(file,raw)
  const gate=new Gate({home:env.home,...options,...opts})
  t.after(()=>{gate.close();env.cleanup()})
  const act=(body,id,action)=>gate.request(id,action,body)
  const listen=async()=>{
    assert.equal(act({on:true})[0],200)
    return waitUntil(()=>portOf(gate.view()))
  }
  return {gate,act,listen,file,env}
}
const pair=(port,kind='hub',name='我的电脑')=>post(port,'/gate/pair',{kind,name})
const poll=(port,{id,secret})=>post(port,'/gate/pair/'+id,{secret})
async function connect(port,act,kind='hub',level='full'){
  const p=await pair(port,kind)
  assert.equal(p.status,200,p.text)
  const data=p.json()
  assert.equal((await act({level},data.id,'approve'))[0],200)
  const r=await poll(port,data)
  assert.equal(r.status,200)
  const headers=kind==='hub'?{Authorization:'Bearer '+data.id+'.'+r.json().token}:{Cookie:r.headers['set-cookie'][0].split(';')[0]}
  return {headers,id:data.id,r,data}
}
test('默认关闭，只听指定地址，核对来源和 Host，网卡变化时重新监听',async t=>{
  let ips=['0.0.0.0','192.168.1.2','100.128.0.1'],allowed=false
  const {gate,act}=await fixture(t,{addresses:()=>ips,allow:()=>allowed})
  assert.equal(gate.view().on,false)
  assert.deepEqual(gate.view().listening,[])
  assert.equal(act({pairing:true})[0],400)
  act({on:true})
  assert.ok(gate.view().error)
  ips.push(ip)
  const port=await waitUntil(()=>portOf(gate.view()))
  assert.deepEqual(gate.view().listening,[ip+':'+port])
  const hello=headers=>rawRequest(port,{path:'/gate/hello',headers})
  assert.equal((await hello()).status,403)
  allowed=true
  for(const Host of ['localhost:'+port,ip,ip+':1'])assert.equal((await hello({Host})).status,403)
  assert.deepEqual((await hello()).json(),{hub:true})
  const page=await rawRequest(port)
  assert.match(page.text,/Add device/)
  assert.match((await rawRequest(port,{headers:{'accept-language':'zh-CN,zh;q=0.9'}})).text,/添加设备/)
  assert.equal((await pair(port)).status,403)
  assert.equal((await poll(port,{id:'x',secret:'x'})).status,403)
  ips=[]
  await waitUntil(()=>!gate.view().listening.length)
  await assert.rejects(hello())
  ips=[ip]
  await waitUntil(()=>portOf(gate.view()))
})
test('不同地址同时最多等三台，关配对后全部失效',{skip:process.platform==='darwin'&&'Mac 默认只有 127.0.0.1'},async t=>{
  const {gate,act,listen}=await fixture(t,{allow:addr=>addr.startsWith('127.')})
  const port=await listen()
  act({pairing:true})
  function from(n){
    return new Promise((resolve,reject)=>{
      const req=http.request({host:ip,port,localAddress:'127.0.0.'+n,method:'POST',path:'/gate/pair'},res=>{
        res.resume()
        resolve(res.statusCode)
      })
      req.on('error',reject)
      req.end(JSON.stringify({name:'电脑'+n,kind:'hub'}))
    })
  }
  for(let i=1;i<=3;i++)assert.equal(await from(i),200)
  assert.equal(await from(4),429)
  assert.equal(gate.view().pending.length,3)
  act({pairing:false})
  assert.deepEqual(gate.view().pending,[])
  assert.equal(await from(4),403)
})
test('损坏的设备名单保持关闭并保留原文',async t=>{
  for(const raw of ['{oops','{"on":true,"devices":[{}]}']){
    const {gate,file,act}=await fixture(t,{},raw)
    assert.equal(gate.view().on,false)
    assert.ok(gate.view().error)
    assert.equal(act({on:true})[0],500)
    assert.equal(fs.readFileSync(file,'utf8'),raw)
  }
})
test('配对码、拒绝、过期、每个地址等待和每小时次数限制',async t=>{
  let time=100
  const {gate,act,listen}=await fixture(t,{now:()=>time})
  const port=await listen()
  act({pairing:true})
  const page=await rawRequest(port)
  assert.match(page.text,/Device name/)
  assert.match(page.headers['content-security-policy'],/script-src 'nonce-/)
  assert.ok(!page.headers['content-security-policy'].includes('unsafe-inline'))
  assert.equal((await pair(port,'other')).status,400)
  assert.equal((await pair(port,'hub',' ')).status,400)
  const p=(await pair(port)).json()
  assert.match(p.code,/^\d{6}$/)
  assert.equal(gate.view().pending[0].code,p.code)
  assert.ok(!JSON.stringify(gate.view()).includes(p.secret))
  assert.equal((await pair(port)).status,429)
  assert.equal((await poll(port,{...p,secret:'bad'})).status,403)
  assert.equal((await poll(port,p)).json().pending,true)
  act({},p.id,'deny')
  assert.equal((await poll(port,p)).status,403)
  const other=(await pair(port)).json()
  time+=5*minute
  assert.equal(act({},other.id,'approve')[0],404)
  assert.equal((await poll(port,other)).status,403)
  for(let i=0;i<8;i++){
    const p=(await pair(port)).json()
    assert.equal(act({},p.id,'deny')[0],200)
  }
  assert.equal((await pair(port)).status,429)
  time+=5*minute
  assert.equal((await pair(port)).status,403)
  assert.equal(gate.view().pairingUntil,0)
  time+=60*minute
  act({pairing:true})
  assert.equal((await pair(port)).status,200)
})
test('每次只发一份凭证，十台封顶，重启仍认得，关掉后作废',async t=>{
  let time=100
  const {gate,act,file,env,listen}=await fixture(t,{now:()=>time,version:'test'})
  const port=await listen()
  act({pairing:true})
  const {headers,r,data}=await connect(port,act)
  const {token}=r.json()
  assert.equal(Buffer.from(token,'base64url').length,32)
  assert.equal((await poll(port,data)).status,403)
  const disk=fs.readFileSync(file,'utf8')
  assert.ok(!disk.includes(token)&&!disk.includes(data.secret))
  assert.ok(disk.includes(createHash('sha256').update(token).digest('hex')))
  if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600)
  assert.ok(!JSON.stringify(gate.view()).includes('hash'))
  const hello=(port,headers)=>rawRequest(port,{path:'/gate/hello',headers})
  time+=1000
  assert.deepEqual((await hello(port,headers)).json(),{hub:true,version:'test',ok:true})
  assert.equal(gate.view().devices[0].lastAt,time)
  for(const Authorization of ['bad','Bearer bad',headers.Authorization+'x',headers.Authorization+'.x']){
    const bad=await hello(port,{Authorization})
    assert.equal(bad.status,401)
    assert.deepEqual(bad.json(),{error:'unpaired'})
  }
  for(let i=0;i<9;i++)await connect(port,act)
  time+=61*minute
  act({pairing:true})
  assert.equal((await pair(port)).status,409)
  gate.close()
  const next=new Gate({home:env.home,...options})
  t.after(()=>next.close())
  const p=await waitUntil(()=>portOf(next.view()))
  assert.equal((await hello(p,headers)).status,200)
  assert.equal(next.view().pairingUntil,0)
  next.request(null,null,{on:false})
  next.request(null,null,{on:true})
  const again=await waitUntil(()=>portOf(next.view()))
  assert.equal((await hello(again,headers)).status,401)
})

async function app(t){
  const env=makeEnv(),cwd=path.join(env.root,'work')
  writeFile(path.join(cwd,'a.html'),'<p>hello</p>')
  writeLines(claudePath(env.sourceHome,'p','gate.jsonl'),[
    {type:'user',uuid:'u',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'预览'}},
    {type:'assistant',uuid:'w',cwd,timestamp:'2026-01-01T00:00:01Z',message:{role:'assistant',content:[{type:'tool_use',id:'w1',name:'show_widget',input:{widget_code:'<b>演示</b>'}}]}}
  ])
  const srv=await start({home:env.home,sourceHome:env.sourceHome,port:0,gate:options})
  t.after(async()=>{await srv.close();env.cleanup()})
  const local=Number(new URL(srv.url).port)
  const view=async()=>(await rawRequest(local,{path:'/api/devices'})).json()
  const act=async(body,id,action)=>{
    const r=await post(local,'/api/devices'+(id?'/'+id+'/'+action:''),body,write)
    return [r.status,r.json()]
  }
  assert.equal((await view()).on,false)
  const events=await openSse(local)
  t.after(()=>events.close())
  await act({on:true})
  const port=await waitUntil(async()=>portOf(await view()))
  await act({pairing:true})
  await events.nextEvent(e=>e.event==='devices'&&JSON.parse(e.data).pairingUntil)
  const hub=await connect(port,act)
  const browser=await connect(port,act,'browser')
  return {local,port,act,hub,browser,view}
}
test('后台 SSE 只向本机推配对码，远程仍能看到会话变化',async t=>{
  const {local,port,act,hub}=await app(t)
  const id=await waitUntil(async()=>(await rawRequest(local,{path:'/api/threads'})).json().threads[0]?.id)
  const events=await openSse(port,{headers:hub.headers})
  t.after(()=>events.close())
  await act({pairing:false})
  await act({pairing:true})
  const p=(await pair(port)).json()
  const r=await rawRequest(port,{method:'PATCH',path:'/api/threads/'+id,headers:{...hub.headers,...write},body:{pinned:true}})
  assert.equal(r.status,200)
  const event=await events.nextEvent(e=>e.event==='devices'||JSON.parse(e.data).threadId===id)
  assert.notEqual(event.event,'devices')
  assert.ok(!event.data.includes(p.code))
})
test('浏览器 Cookie、Origin 和跨站检查，Bearer 拒绝 Origin，禁止接口和变形路径',async t=>{
  const {port,hub,browser,view}=await app(t)
  const origin='http://'+ip+':'+port
  const req=(path,headers,method='GET')=>rawRequest(port,{path,headers,method})
  const cookie=browser.headers
  assert.match(browser.r.headers['set-cookie'][0],/HttpOnly; SameSite=Strict/)
  assert.deepEqual(browser.r.json(),{ok:true})
  const token=cookie.Cookie.split('.')[1]
  assert.equal(Buffer.from(token,'base64url').length,32)
  assert.ok(!JSON.stringify(await view()).includes(token))
  assert.equal((await req('/gate/hello',{Authorization:'Bearer '+cookie.Cookie.split('=')[1]})).status,401)
  assert.equal((await poll(port,browser.data)).status,403)
  assert.equal((await req('/',cookie)).status,200)
  assert.equal((await req('/api/state',cookie)).status,200)
  for(const site of ['cross-site','same-site'])assert.equal((await req('/api/state',{...cookie,'sec-fetch-site':site})).status,403)
  for(const headers of [cookie,{...cookie,...write},{...cookie,Origin:origin},{...cookie,...write,Origin:'null'}])
    assert.equal((await req('/api/state',headers,'POST')).status,403)
  assert.equal((await req('/api/state',{...cookie,...write,Origin:origin},'POST')).status,405)
  assert.equal((await req('/api/state',{...hub.headers,Origin:origin})).status,403)
  assert.equal((await req('/gate/hello',{Cookie:'ai_hub=bad'})).status,401)
  assert.equal((await req('/api/state',{Cookie:'ai_hub='+hub.headers.Authorization.slice(7)})).status,401)
  assert.equal((await req('/api/agents',{...hub.headers,...write})).status,200)
  for(const method of ['PATCH','PUT','DELETE'])assert.equal((await req('/api/agents',{...hub.headers,...write},method)).status,403)
  for(const route of ['quit','hello','update','update/apply','devices','devices/x/approve','hosts','hosts/x/remove','terminal','open','agents','agents/x/key']){
    for(const path of ['/api/'+route,'//api//'+route,'/x/../api/'+route,'/api/%2e/'+route,'/%61pi%2F'+route,'/API/'+route.toUpperCase(),'/api\\'+route,'/api/%5C'+route]){
      const r=await req(path+'?x=1',{...hub.headers,...write},'POST')
      assert.equal(r.status,403,path)
      assert.match(r.text,/此项只能在那台电脑上修改/)
    }
    if(!route.startsWith('agents'))assert.equal((await req('/api/'+route,cookie)).status,403)
  }
  assert.equal((await view()).devices.length,2)
})
test('远程不能留下长期生效的东西，看和界面偏好照常，本机不受影响',async t=>{
  const {local,port,hub}=await app(t)
  const go=(p,method,path,body)=>rawRequest(p,{method,path:'/api/'+path,body,headers:p===port?{...hub.headers,...write}:write})
  for(const [method,path,body] of [['POST','schedules',{}],['POST','schedules/x/run',{}],['PATCH','schedules/x',{}],['POST','schedules/x/resume',{}],
    ['POST','memory',{}],['PATCH','memory/x',{}],['POST','memory/x/restore',{}],['POST','bark',{url:'https://example.com'}],['POST','bark/test',{}],
    ['PATCH','settings',{delegate:true}],['PATCH','settings',{density:'compact',claudePick:'auto'}]]){
    const r=await go(port,method,path,body)
    assert.equal(r.status,403,path+r.text)
    assert.match(r.text,/此项只能在那台电脑上修改/)
  }
  assert.equal((await go(port,'PATCH','settings',{density:'compact'})).status,200)
  for(const path of ['settings','schedules'])assert.equal((await go(port,'GET',path)).status,200)
  assert.equal((await go(port,'GET','settings')).headers['cache-control'],'no-store')
  assert.equal((await go(local,'PATCH','settings',{delegate:true})).status,200)
})
test('本机伪造 base 无效，hub 经独立位置预览，Cookie 不能借预览执行脚本',async t=>{
  const {local,port,hub,browser}=await app(t)
  const id=await waitUntil(async()=>(await rawRequest(port,{path:'/api/threads',headers:hub.headers})).json().threads[0]?.id)
  const file='/api/threads/'+id+'/file?path=a.html'
  const url=async(port,headers)=>new URL((await rawRequest(port,{path:file,headers})).json().url)
  const fake={'x-ai-hub-base':'4810','x-ai-hub-gate':'fake'}
  const localUrl=await url(local,{})
  assert.equal((await url(local,fake)).href,localUrl.href)
  for(const base of ['65530','4811','4800','1e4','-4810'])assert.equal((await url(port,{...hub.headers,'x-ai-hub-base':base})).href,localUrl.href)
  const remote=await url(port,{...hub.headers,...fake})
  assert.equal(remote.port,'4811')
  assert.equal(remote.pathname,localUrl.pathname)
  const path='/preview/1'+remote.pathname
  const r=await rawRequest(port,{path,headers:hub.headers})
  assert.equal(r.status,200)
  assert.match(r.text,/hello/)
  assert.equal((await rawRequest(port,{path,headers:browser.headers})).status,403)
  assert.equal((await rawRequest(port,{path:'/%70review%2f1'+remote.pathname,headers:browser.headers})).status,403)
  for(const slot of [0,2,9])assert.equal((await rawRequest(port,{path:'/preview/'+slot+remote.pathname,headers:hub.headers})).status,404)
})

test('八个预览位置保持稳定，第九个文件夹接替最久没看的位置',async t=>{
  const preview=new Preview(x=>x,()=>false)
  t.after(()=>preview.stop())
  const url=async root=>new URL(await preview.url({root},'a.html',null,4810))
  const ports=new Set()
  for(let slot=1;slot<=8;slot++){
    assert.equal((await url(slot)).port,String(4810+slot))
    ports.add(preview.port(slot))
  }
  assert.equal(ports.size,8)
  assert.equal((await url(1)).port,'4811')
  assert.equal((await url(9)).port,'4812')
  assert.equal(preview.port(9),undefined)
  assert.equal((await url(3)).port,'4813')
})

async function proxy(t,handle){
  const server=http.createServer(handle)
  server.listen(0,ip)
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const {act,listen}=await fixture(t,{hub:()=>server.address().port})
  const port=await listen()
  act({pairing:true})
  return {port,act,...await connect(port,act)}
}
test('规整路径、请求头白名单、过滤 Set-Cookie，请求体和回复双向流动',async t=>{
  let seen
  const {port,headers}=await proxy(t,(req,res)=>{
    seen={headers:req.headers,path:req.url}
    res.setHeader('Set-Cookie','fake=1')
    req.pipe(res)
  })
  const allowed={accept:'text/plain','content-type':'text/plain','content-length':'6',range:'bytes=1-2',
    'last-event-id':'9','x-ai-hub':'1','if-none-match':'a'}
  const req=http.request({host:ip,port,path:'/x/%2e%2e//api/%73tate?a=1?2',method:'POST',
    headers:{...headers,...allowed,cookie:'a=2','x-ai-hub-gate':'forged','x-ai-hub-base':'4811','x-forwarded-for':'bad',referer:'bad'}})
  req.on('error',()=>{})
  t.after(()=>req.destroy())
  const response=once(req,'response')
  req.write('abc')
  const [res]=await response
  assert.equal(res.headers['set-cookie'],undefined)
  assert.equal(seen.path,'/api/state?a=1?2')
  for(const [k,v] of Object.entries(allowed))assert.equal(seen.headers[k],v)
  assert.notEqual(seen.headers['x-ai-hub-gate'],'forged')
  for(const k of ['authorization','cookie','x-forwarded-for','referer','x-ai-hub-base'])assert.equal(seen.headers[k],undefined)
  const chunks=res[Symbol.asyncIterator]()
  assert.equal(String((await chunks.next()).value),'abc')
  req.end('def')
  assert.equal(String((await chunks.next()).value),'def')
  assert.equal((await chunks.next()).done,true)
})
test('SSE 即时转发，移除、关门和客户端离开都断开对应的流',async t=>{
  let closed=0
  const {port,act,id,headers}=await proxy(t,(req,res)=>{
    res.on('close',()=>closed++)
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    res.write('event: ready\ndata: 1\n\n')
  })
  async function stream(headers){
    const req=http.get({host:ip,port,path:'/api/events',headers})
    const [res]=await once(req,'response')
    res.on('error',()=>{})
    assert.match(String((await once(res,'data'))[0]),/event: ready/)
    return res
  }
  const a=await stream(headers),b=await stream(headers)
  const other=await connect(port,act)
  const c=await stream(other.headers)
  b.destroy()
  await waitUntil(()=>closed===1)
  act({},id,'remove')
  await waitUntil(()=>a.destroyed&&closed===2)
  assert.equal(c.destroyed,false)
  assert.equal((await rawRequest(port,{path:'/gate/hello',headers})).status,401)
  act({on:false})
  await waitUntil(()=>c.destroyed&&closed===3)
})

test('手机上看演示：外层放行手机用的地址，里层没有 Cookie 也凭一次性口令进',async t=>{
  const {port,browser}=await app(t),req=(path,headers={})=>rawRequest(port,{path,headers:{...browser.headers,...headers}})
  const thread=await waitUntil(async()=>(await req('/api/threads')).json().threads[0]?.id)
  const item=await waitUntil(async()=>(await req('/api/threads/'+thread+'/items')).json().items.find(x=>x.toolName==='show_widget')?.id)
  const path='/api/items/'+item+'/widget',outer=await req(path)
  assert.ok(outer.headers['content-security-policy'].includes('frame-src http://'+ip+':'+port+';'))
  const once=path+'?inner='+/\)\("([0-9a-f]{32})"\)/.exec(outer.text)[1],bare=path=>rawRequest(port,{path})
  assert.match((await bare(once)).text,/演示/)
  for(const p of [once,path,path+'?inner=x','/api/threads?inner='+'a'.repeat(32)])assert.ok([401,403].includes((await bare(p)).status),p)
})

test('手机取网页和列表时压缩，没说能解压的、实时推送和别的电脑不压；存过的文件不重发',async t=>{
  const {port,browser,hub}=await app(t),zip={'accept-encoding':'gzip, br'}
  const req=(path,headers)=>rawRequest(port,{path,headers})
  for(const path of ['/app.js','/api/threads']){
    assert.equal((await req(path,{...browser.headers,...zip})).headers['content-encoding'],'gzip',path)
    assert.equal((await req(path,browser.headers)).headers['content-encoding'],undefined)
    assert.equal((await req(path,{...hub.headers,...zip})).headers['content-encoding'],undefined)
  }
  const page=await req('/',browser.headers),src=/src="(\/entry\.js\?v=[0-9a-f]{12})"/.exec(page.text)[1]
  const full=await req(src,browser.headers),etag=full.headers.etag
  assert.match(full.headers['cache-control'],/immutable/)
  assert.doesNotMatch((await req('/entry.js?v=0',browser.headers)).headers['cache-control'],/immutable/,'指纹对不上的不能长期存')
  const again=await req('/entry.js',{...browser.headers,'if-none-match':etag})
  assert.deepEqual([again.status,again.text],[304,''])
  const map=JSON.parse(/<script type="importmap">(.+?)<\/script>/.exec(page.text)[1]).imports
  assert.equal((await req(map['/app.js'],browser.headers)).status,200)
  const hash=createHash('sha256').update(JSON.stringify({imports:map})).digest('base64')
  assert.ok(page.headers['content-security-policy'].includes("'sha256-"+hash+"'"))
})
