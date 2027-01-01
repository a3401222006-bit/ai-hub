import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {makeEnv,startApp} from './helper.mjs'
import {Bark,address} from '../server/bark.mjs'
import {Settings} from '../server/settings.mjs'

const secret='privateDeviceSecret1234'
test('地址可以整条粘贴，也可以只填密钥，自建服务可以带目录',()=>{
  const target={server:'https://api.day.app',key:secret}
  assert.deepEqual(address(secret),target)
  assert.deepEqual(address('https://api.day.app/'+secret+'/标题/正文?group=abc'),target)
  assert.deepEqual(address('https://example.org/a/b/'+secret+'/'),{server:'https://example.org/a/b',key:secret})
  assert.deepEqual(address('https://example.org/'+secret+'/test'),{server:'https://example.org',key:secret}) // 带示例文字也要认对
  assert.equal(address('https://example.org/abc/test'),null) // 分不清就不收
  for(const value of ['http://example.org/'+secret,'http://127.0.0.1.example.org/key','https://example.org/','https://a:b@example.org/key','file:///key',null])
    assert.equal(address(value),null)
})

test('只连本机，接口、报错、设置和日志里都看不到密钥，删掉后不能试发',async t=>{
  const env=makeEnv(),requests=[]
  const server=createServer(async(req,res)=>{
    let body=''
    for await(const chunk of req)body+=chunk
    requests.push([req.method,req.url,JSON.parse(body)])
    res.end(JSON.stringify({code:400,message:secret}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const app=await startApp(env,{cli:{claude:[]}})
  t.after(async()=>{
    await app.close()
    server.close()
    server.closeAllConnections()
    env.cleanup()
  })
  const call=async(route,body,method=body?'POST':'GET',headers={})=>{
    const res=await app.req({path:'/api/'+route,body,method,headers:{'x-ai-hub':'1',...headers}})
    assert.ok(!res.text.includes(secret))
    return res
  }
  assert.equal((await call('bark')).json().ready,false)
  assert.equal((await call('bark',{key:secret},'POST',{origin:'https://bad.test'})).status,403)
  assert.equal((await call('bark',{key:'http://example.org/'+secret})).status,400)
  assert.equal((await call('bark',{key:'a'.repeat(70000)})).status,413)
  assert.equal((await call('bark',{key:secret})).json().tail,'1234')
  const key='http://127.0.0.1:'+server.address().port+'/phone/'+secret
  assert.equal((await call('bark',{key})).json().ready,true)
  assert.equal((await call('settings',{barkWhen:'always',quietFrom:'23:05'},'PATCH')).status,200)
  for(const bad of [{quietTo:'24:00'},{quietFrom:'1:20'},{bark:1},{barkEvents:'bad'},{key:secret}])
    assert.equal((await call('settings',bad,'PATCH')).status,400)
  assert.equal((await call('presence',{})).status,200)
  assert.equal((await call('bark/test',{})).json().last.ok,false)
  assert.equal(requests.length,1)
  assert.deepEqual(requests[0].slice(0,2),['POST','/phone/push'])
  assert.equal(requests[0][2].device_key,secret)
  assert.equal((await call('bark')).json().last.ok,false)
  await call('settings')
  for(const name of fs.readdirSync(env.home).filter(x=>x.endsWith('.log')||x==='settings.json'))
    assert.ok(!fs.readFileSync(path.join(env.home,name),'utf8').includes(secret))
  assert.equal((await call('bark',{key:''})).json().ready,false)
  assert.equal(fs.existsSync(path.join(env.home,'bark.json')),false)
  assert.equal((await call('bark/test',{})).status,400)
})

test('改为只推待处理和失败后，完成通知不再重试',async t=>{
  const {bark,add,step,sent}=rig(t,{},()=>false)
  add()
  await step()
  await step(20)
  bark.settings.patch({barkEvents:'wait'})
  await step(30)
  assert.equal(sent.length,1)
})

test('关闭再开启通知，跳过关闭前失败的重试',async t=>{
  const {bark,add,step,sent}=rig(t,{},()=>false)
  add()
  await step()
  await step(20)
  for(const enabled of [false,true]){
    bark.settings.patch({bark:enabled})
    bark.reset()
  }
  await step(30)
  assert.equal(sent.length,1)
})

function rig(t,options={},send=()=>true){
  const env=makeEnv(),settings=new Settings(env.home),items=[],sent=[]
  settings.values.language='zh-CN' // 文案按中文核对，别跟着系统语言变
  let time=new Date(2026,11,20,23,58).getTime(),online=true
  settings.patch({bark:true,...options})
  const create=()=>new Bark(env.home,settings,()=>items,()=>online,{
    now:()=>time,send:(url,data,signal)=>{sent.push(data);return send(url,data,signal)}
  })
  const bark=create()
  bark.save(secret)
  t.after(()=>{bark.stop();env.cleanup()})
  let next=0
  function add(kind='done',extra={}){
    items.push({threadId:String(++next),at:time,provider:'codex',kind,title:'整理计划',text:'秘密命令 cat secret.txt',...extra})
  }
  async function step(seconds=0){time+=seconds*1000;await bark.tick()}
  return {bark,create,step,items,sent,add,closeWindow:()=>{online=false}}
}

test('看过就不推，满 20 秒只推一次，重启跳过旧条目，正文只含标题',async t=>{
  const {bark,add,items,sent,step,create}=rig(t)
  add()
  await step()
  await step(19)
  assert.equal(sent.length,0)
  items.pop()
  await step(1)
  add()
  await step()
  await step(20)
  await step(100)
  assert.deepEqual(sent,[{device_key:secret,group:'AI 总管',title:'GPT 已完成',body:'整理计划'}])
  bark.stop()
  const restarted=create()
  await step(30)
  await restarted.tick()
  await step(30)
  await restarted.tick()
  assert.equal(sent.length,1)
  restarted.stop()
})

test('有窗口且两分钟内动过就不推，关掉最后一个窗口算离开',async t=>{
  const {bark,add,step,sent,closeWindow}=rig(t)
  bark.presence()
  add()
  await step()
  await step(20)
  assert.equal(sent.length,0)
  await step(80)
  add('error',{provider:'antigravity'})
  await step()
  await step(20)
  assert.equal(sent[0].title,'Gemini 失败')
  bark.presence()
  closeWindow()
  add('needs_you',{provider:'claude'})
  await step()
  await step(20)
  assert.equal(sent[1].title,'Claude 待你处理')
  assert.equal(sent[1].level,'timeSensitive')
})

test('安静时段跨零点，结束时只合并还没看的待处理事项',async t=>{
  const {add,items,step,sent}=rig(t,{quietFrom:'22:00',quietTo:'00:01'})
  for(const kind of ['done','error','needs_you','needs_you','needs_you'])add(kind)
  await step()
  await step(20)
  items.pop()
  await step(159)
  assert.equal(sent.length,0)
  await step(1)
  await step(60)
  assert.equal(sent.length,1)
  assert.equal(sent[0].title,'有 2 项待你查看')
  assert.equal(sent[0].level,'timeSensitive')
})

test('一分钟内四条合成一条',async t=>{
  const {add,step,sent}=rig(t)
  for(let i=0;i<4;i++)add()
  await step()
  await step(20)
  assert.equal(sent.length,1)
  assert.equal(sent[0].title,'有 4 项待你查看')
  assert.equal(sent[0].body,'')
})

test('陆续来的几条都等满二十秒再合并，看过的从里面拿掉',async t=>{
  const {add,step,items,sent}=rig(t)
  for(let i=0;i<5;i++){
    add()
    await step(2)
  }
  await step(12)
  assert.equal(sent.length,0)
  items.pop()
  await step(6)
  assert.equal(sent.length,1)
  assert.equal(sent[0].title,'有 4 项待你查看')
})

test('只推待处理和失败，同题对比不带提问',async t=>{
  const {add,step,sent,bark}=rig(t,{barkEvents:'wait',barkWhen:'always'})
  bark.presence()
  add()
  add('error',{compareId:'c',title:'问题内容'})
  await step()
  await step(20)
  assert.equal(sent.length,1)
  assert.equal(sent[0].title,'同题对比结果已生成')
  assert.equal(sent[0].body,'')
})

test('失败隔 30 秒只再试一次，错误里没有地址和密钥',async t=>{
  const {bark,step,add,sent}=rig(t,{},()=>{throw Error(secret)})
  add()
  await step()
  await step(20)
  await step(29)
  assert.equal(sent.length,1)
  await step(1)
  const last=bark.view().last
  assert.equal(last.ok,false)
  assert.ok(!JSON.stringify(last).includes(secret))
  await step(90)
  assert.equal(sent.length,2)
  assert.deepEqual(bark.view().last,last)
})

test('没发出去的半分钟里已经处理掉了，就不再补发',async t=>{
  const {step,add,sent,items}=rig(t,{barkWhen:'always'},()=>{throw Error('断网')})
  add('needs_you')
  await step()
  await step(20)
  assert.equal(sent.length,1)
  items.length=0
  await step(30)
  assert.equal(sent.length,1)
})
