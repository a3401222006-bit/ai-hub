import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {spawn} from 'node:child_process'
import {gunzipSync} from 'node:zlib'
import {setTimeout as wait} from 'node:timers/promises'
import {Remotes} from '../server/remote.mjs'

async function until(fn){
  const end=Date.now()+15000 // 全套一起跑时机器很忙
  while(Date.now()<end){
    const result=fn()
    if(result)return result
    await wait(15)
  }
  assert.fail('等不到 '+fn)
}
async function fixture(t,initial={},raw){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'hub-ssh-'))
  const file=name=>path.join(home,name)
  const write=(name,data)=>fs.writeFileSync(file(name),data)
  const scenario=o=>write('scenario.json',JSON.stringify(o))
  scenario(initial)
  for(const dir of ['server','web'])fs.mkdirSync(file(dir))
  write('server/a.mjs','你好')
  write('web/index.html','hello')
  write('web/.hidden','secret')
  write('package.json','{}')
  if(raw)write('hosts.json',raw)
  const events=[],live=new Set()
  const r=new Remotes({home,root:home,ssh:[process.execPath,path.resolve(import.meta.dirname,'fake-ssh.mjs'),home],
    delays:[25],beat:40,emit:v=>events.push(v.hosts[0]?.state),spawn(bin,args,opts){
      assert.equal(opts.windowsHide,true)
      assert.ok(!opts.shell)
      const child=spawn(bin,args,opts)
      live.add(child)
      child.once('close',()=>live.delete(child))
      return child
    }})
  t.after(async()=>{
    await r.close()
    assert.equal(live.size,0)
    fs.rmSync(home,{recursive:true,force:true})
  })
  const calls=()=>fs.existsSync(file('calls'))?fs.readFileSync(file('calls'),'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
  const host=()=>r.view().hosts[0]
  const state=s=>until(()=>host()?.state===s&&host())
  const act=(action,body)=>r.request(host().id,action,body)
  const add=()=>r.request(null,null,{target:'me@box',port:2222})
  return {r,events,live,file,write,scenario,calls,host,state,act,add}
}
function untar(file){
  const b=gunzipSync(fs.readFileSync(file)),files={}
  const str=(i,n)=>b.toString('utf8',i,i+n).split('\0')[0]
  for(let i=0;b[i];){
    const name=[str(i+345,155),str(i,100)].filter(Boolean).join('/')
    const size=parseInt(str(i+124,12),8)
    assert.equal(str(i+257,6),'ustar')
    assert.equal(parseInt(str(i+100,8),8),0o644)
    assert.equal(parseInt(str(i+136,12),8),0)
    files[name]=str(i+512,size)
    i+=512+Math.ceil(size/512)*512
  }
  return files
}
test('端口记录写失败时重启后也没有添加失败的机器',async t=>{
  const {r,add,file}=await fixture(t)
  fs.mkdirSync(file('host-ports.json'))
  await assert.rejects(add)
  assert.deepEqual(new Remotes({home:r.home}).view().hosts,[])
})

test('拒绝危险地址和不合法的字段',async t=>{
  const {r}=await fixture(t)
  for(const target of ['-oProxyCommand=evil','a b','a;b','a\nb','a'.repeat(201)]){
    await assert.rejects(r.request(null,null,{target}),{status:400})
  }
  for(const fields of [{port:0},{port:65536},{port:1.2},{name:'a\nb'},{name:'字'.repeat(21)}]){
    await assert.rejects(r.request(null,null,{target:'box',...fields}),{status:400})
  }
})
test('安装记录没存成，下次缺程序时仍要确认',async t=>{
  const {r,add,act,state,scenario,file}=await fixture(t,{info:{app:'no'}})
  await add()
  const rows=fs.readFileSync(file('hosts.json'))
  fs.writeFileSync(file('hosts.json'),'[')
  await act('connect',{install:true})
  assert.match((await state('error')).message,/机器名单/)
  fs.writeFileSync(file('hosts.json'),rows)
  scenario({info:{app:'no'}})
  await act('connect')
  await until(()=>!['checking','starting'].includes(r.view().hosts[0].state))
  assert.equal(r.view().hosts[0].state,'confirm')
})

test('确认后安装，核对打包内容、版本和 SSH 参数',async t=>{
  const {scenario,calls,state,act,add,write,file,r,live}=await fixture(t,{info:{node:'',app:'no'}})
  const long='web/'+'a'.repeat(80)
  fs.mkdirSync(file(long))
  write(long+'/index-long-name.html','长路径')
  await add()
  await act('connect')
  await act('connect')
  assert.deepEqual((await state('confirm')).need,{node:true,app:true})
  assert.deepEqual(calls().map(x=>x.step),['probe'])
  await act('connect',{install:true})
  assert.ok((await state('connected')).outdated)
  assert.deepEqual(calls().map(x=>x.step),['probe','probe','node','upload','start','tunnel'])
  assert.deepEqual(untar(file('app.tgz')),{'server/a.mjs':'你好','web/index.html':'hello','package.json':'{}',[long+'/index-long-name.html']:'长路径'})
  for(const {args,step} of calls()){
    const pos=args.indexOf('--')
    const fixed=['BatchMode=yes','ConnectTimeout=15','ServerAliveInterval=15','ServerAliveCountMax=3','ForwardAgent=no','ForwardX11=no','PermitLocalCommand=no','ControlMaster=no','ControlPath=none','RemoteCommand=none','RequestTTY=no']
    assert.deepEqual(args.slice(0,25),['-T',...fixed.flatMap(x=>['-o',x]),'-p','2222'])
    assert.equal(args[pos+1],'me@box')
    if(step==='tunnel'){
      assert.equal(args.filter(x=>x==='-L').length,9)
      assert.ok(args.includes('ExitOnForwardFailure=yes'))
      assert.match(args[pos-1],/^127\.0\.0\.1:\d+:\/Users\/me\/\.ai-hub-remote\/run\/p8\.sock$/)
    }else if(step!=='upload')assert.equal(args.at(-1),'sh -s')
  }
  await act('stop')
  await state('off')
  assert.equal(calls().at(-1).step,'stop')
  scenario({info:{app:'no'}})
  write('server/a.mjs','变了')
  await act('connect')
  await state('connected')
  const versions=calls().filter(x=>x.step==='upload').map(x=>x.args.at(-1).match(/([a-f0-9]{12})\/\.ok/)[1])
  assert.equal(new Set(versions).size,2)
  await r.close()
  assert.equal(live.size,0)
})
test('首次失败停下，连上后断线再探测，指纹和登录错误停下',async t=>{
  const {add,act,state,calls,scenario,events,live}=await fixture(t,{error:'Connection refused'})
  await add()
  await act('connect')
  await state('error')
  await wait(60)
  assert.equal(calls().length,1)
  scenario({})
  await act('connect')
  await state('connected')
  for(const child of live)child.kill()
  await until(()=>events.filter(s=>s==='connected').length===2)
  assert.ok(events.includes('retrying'))
  scenario({error:'Permission denied (publickey)'})
  for(const child of live)child.kill()
  await state('error')
  const attempts=calls().length
  await wait(80)
  assert.equal(calls().length,attempts)
  for(const error of ['Host key verification failed','REMOTE HOST IDENTIFICATION HAS CHANGED\nHost key verification failed','Permission denied (publickey)']){
    scenario({error})
    await act('disconnect')
    await act('connect')
    const h=await state('error')
    if(error.startsWith('Host'))assert.equal(h.fix,'ssh -p 2222 me@box')
    else if(error.startsWith('REMOTE'))assert.equal(h.fix,'')
    else assert.match(h.fix,/ssh-keygen|me@box/)
    const count=calls().length
    await wait(65)
    assert.equal(calls().length,count)
  }
})
test('手动断开再连，首次被拒就停下',async t=>{
  const {add,act,state,host,scenario}=await fixture(t)
  await add()
  await act('connect')
  await state('connected')
  await act('disconnect')
  scenario({error:'Connection refused'})
  await act('connect')
  await until(()=>['error','retrying'].includes(host().state))
  assert.equal(host().state,'error')
})
test('断开能中止安装，移除后名单为空',async t=>{
  const {add,act,state,calls,r,live}=await fixture(t,{info:{app:'no'},hang:'upload'})
  await add()
  await act('connect',{install:true})
  await until(()=>calls().some(x=>x.step==='upload'))
  await act('disconnect')
  await until(()=>!live.size)
  await state('off')
  await act('remove')
  assert.deepEqual(r.view(),{hosts:[]})
})
test('SSH 超时后跳板还占着管道也能结束',async t=>{
  const {r}=await fixture(t)
  const child=new EventEmitter()
  child.stdin=new PassThrough()
  child.stdout=new PassThrough()
  child.stderr=new PassThrough()
  child.kill=()=>{
    child.emit('exit',null,'SIGKILL')
    child.stdout.once('close',()=>child.emit('close',null))
  }
  r.run=()=>child
  try{
    const job=r.command({target:'box'},new AbortController().signal,'',10)
    await assert.rejects(Promise.race([job,wait(300,null,{ref:false})]),/等了太久/)
  }finally{child.emit('close',null)}
})
test('名单损坏时保留原文',async t=>{
  const {r,add,file}=await fixture(t,{},'{oops')
  assert.deepEqual(r.view(),{hosts:[]})
  await assert.rejects(add(),{status:500})
  assert.equal(fs.readFileSync(file('hosts.json'),'utf8'),'{oops')
})
test('转发端口占用时换一组并记住',async t=>{
  const {add,file,act,state}=await fixture(t)
  await add()
  const base=()=>JSON.parse(fs.readFileSync(file('hosts.json')))[0].base
  const first=base(),server=net.createServer()
  await new Promise((resolve,reject)=>server.once('error',reject).listen(first+8,'127.0.0.1',resolve))
  t.after(()=>server.close())
  await act('connect')
  const h=await state('connected')
  assert.notEqual(base(),first)
  assert.equal(h.url,'http://127.0.0.1:'+base()+'/')
})
test('切回旧端口时名单保存失败，旧端口仍不能转给别的机器',async t=>{
  const {r,add,file,act,write}=await fixture(t)
  await add()
  const rows=()=>JSON.parse(fs.readFileSync(file('hosts.json')))
  const first=rows()[0].base,server=net.createServer()
  await new Promise((resolve,reject)=>server.once('error',reject).listen(first,'127.0.0.1',resolve))
  const h=r.hosts.get(rows()[0].id)
  try{await r.reserve(h)}finally{server.close()}
  const saved=rows()
  const busy=net.createServer()
  await new Promise((resolve,reject)=>busy.once('error',reject).listen(h.base,'127.0.0.1',resolve))
  t.after(()=>busy.close())
  write('hosts.json','[')
  await assert.rejects(r.reserve(h),/机器名单/)
  write('hosts.json',JSON.stringify(saved))
  await act('remove')
  await add()
  assert.notEqual(rows()[0].base,first)
})
test('加载名单时跳过坏记录，保留合法机器',async t=>{
  const row={id:'h123abc',target:'box',name:'机器',base:4810,port:null,installed:true}
  const {r}=await fixture(t,{},JSON.stringify([null,{...row,target:'-x'},{...row,port:90000},row]))
  assert.deepEqual(r.view().hosts.map(x=>x.id),[row.id])
})
test('隧道还在、远程后台没了时会重新去拉起',async t=>{
  const {add,act,state,calls,write,file}=await fixture(t)
  await add()
  await act('connect')
  await state('connected')
  write('dead','')
  await until(()=>calls().filter(x=>x.step==='start').length>1)
  fs.rmSync(file('dead'))
  await state('connected')
})
test('移除的机器用过的端口不转给下一台',async t=>{
  const {add,act,file}=await fixture(t)
  const base=()=>JSON.parse(fs.readFileSync(file('hosts.json')))[0].base
  await add()
  const first=base()
  await act('remove')
  await add()
  assert.notEqual(base(),first)
})
test('连接后关闭会回收隧道，旧流程不能重试',async t=>{
  const {add,act,state,r,calls,live}=await fixture(t)
  await add()
  await act('connect')
  await state('connected')
  assert.equal(live.size,1)
  await r.close()
  assert.equal(live.size,0)
  await state('off')
  await wait(80)
  assert.equal(calls().length,3)
})
