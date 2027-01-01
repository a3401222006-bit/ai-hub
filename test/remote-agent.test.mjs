import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import {EventEmitter} from 'node:events'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {makeEnv,writeFile} from './helper.mjs'
import {start as hub} from '../server/main.mjs'
import {ask,plist,clean,start,quit} from '../server/remote-agent.mjs'
import {Preview} from '../server/preview.mjs'

const sock=dir=>process.platform==='win32'?'\\\\.\\pipe\\hub-'+randomBytes(6).toString('hex'):path.join(dir,'hub.sock')
const get=(socketPath,url,headers={})=>new Promise((resolve,reject)=>http.get({socketPath,path:url,headers},res=>{
  let text='';res.on('data',d=>{text+=d}).on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}))
}).on('error',reject))

test('远程模式只听套接字，只认本机地址，没有机器管理',async t=>{
  const env=makeEnv(),socket=sock(env.root)
  const app=await hub({home:env.home,sourceHome:env.sourceHome,socket,cli:{}})
  t.after(async()=>{await app.close();env.cleanup()})
  const hello=await ask(socket,'/api/hello?n=1')
  assert.equal(hello.busy,false)
  assert.match(hello.proof,/^[a-f0-9]{64}$/)
  assert.equal((await get(socket,'/api/hello?n=1',{host:'evil.com:4810'})).status,403)
  assert.equal((await get(socket,'/api/hosts',{host:'127.0.0.1:4810'})).status,404)
  const page=await get(socket,'/',{host:'127.0.0.1:4810'})
  assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/)
  const list=JSON.parse((await get(socket,'/api/dirs?path='+encodeURIComponent(env.root+path.sep),{host:'127.0.0.1:4810'})).text).dirs
  assert.deepEqual(list,[env.home,env.sourceHome])
})
test('本机模式有机器管理，没有远程专用的目录查询',async t=>{
  const env=makeEnv(),app=await hub({port:0,home:env.home,sourceHome:env.sourceHome,cli:{}})
  t.after(async()=>{await app.close();env.cleanup()})
  assert.deepEqual(await (await fetch(app.url+'/api/hosts')).json(),{hosts:[]})
  assert.equal((await fetch(app.url+'/api/dirs?path=/')).status,404)
  const post=(url,body)=>fetch(app.url+url,{method:'POST',headers:{'x-ai-hub':'1','content-type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await post('/api/hosts',{target:'-oProxyCommand=x'})).status,400)
  const res=await post('/api/hosts',{target:'mac'})
  assert.equal(res.status,201)
  assert.equal((await res.json()).hosts[0].state,'off')
})
test('拉起、沿用、停掉远程后台',async t=>{
  const env=makeEnv(),socket=sock(env.root),base=path.join(env.root,'r'),root=path.dirname(import.meta.dirname),app=path.join(base,'app','0123456789ab')
  fs.mkdirSync(app,{recursive:true})
  for(const d of ['server','web']){
    const from=path.join(root,d),to=path.join(app,d)
    try{fs.symlinkSync(from,to,'junction')}catch(e){
      if(e.code!=='EPERM')throw e
      fs.cpSync(from,to,{recursive:true})
    }
  }
  t.after(async()=>{await quit(socket);env.cleanup()})
  const go=(dir,parent)=>start({base,app:dir,socket,parent,platform:'linux'})
  assert.deepEqual(await go(app,4777),{ok:true,version:'0123456789ab',outdated:false,plain:false})
  assert.deepEqual(await go(app,4888),{ok:true,version:'0123456789ab',outdated:false,plain:false})
  assert.equal(fs.readFileSync(path.join(base,'run','parents'),'utf8'),'4888\n4777')
  assert.equal(await quit(socket),true)
  assert.equal(await ask(socket,'/api/hello?n=1'),null)
})
test('远程后台进程创建失败时立即结束等待',async t=>{
  const env=makeEnv(),base=env.root,app=path.join(base,'app','0123456789ab')
  t.after(env.cleanup)
  const launch=()=>{
    const child=new EventEmitter()
    child.unref=()=>{}
    process.nextTick(()=>child.emit('error',Error('spawn EAGAIN')))
    return child
  }
  const before=Date.now()
  const result=await start({base,app,socket:sock(base),platform:'linux',launch})
  assert.equal(result.ok,false)
  assert.ok(Date.now()-before<10000)
})
test('旧版本只删放久了又没在用的',t=>{
  const env=makeEnv(),old=new Date(Date.now()-8*86400000)
  t.after(env.cleanup)
  for(const n of ['aaaaaaaaaaaa','bbbbbbbbbbbb','cccccccccccc','别的'])fs.mkdirSync(path.join(env.root,n))
  for(const n of ['aaaaaaaaaaaa','bbbbbbbbbbbb','别的'])fs.utimesSync(path.join(env.root,n),old,old)
  clean(env.root,['aaaaaaaaaaaa'])
  assert.deepEqual(fs.readdirSync(env.root).filter(n=>n.length===12).sort(),['aaaaaaaaaaaa','cccccccccccc'])
  assert.ok(fs.existsSync(path.join(env.root,'别的')))
})
test('Mac 启动文件里的特殊符号会转义',()=>{
  const text=plist(['/a b/node','x&<y>'],{PATH:'/usr/bin'},'/c','/l')
  assert.match(text,/<string>x&amp;&lt;y&gt;<\/string>/)
  assert.match(text,/<key>PATH<\/key><string>\/usr\/bin<\/string>/)
})
test('远程预览：八个固定位置，第九个顶掉最早的，换人时清掉网页数据',async t=>{
  const env=makeEnv(),dir=process.platform==='win32'?sock()+'-p':env.root,at=n=>process.platform==='win32'?dir+n:path.join(dir,'p'+n+'.sock')
  const preview=new Preview(x=>x,()=>false,dir)
  t.after(async()=>{await preview.stop();env.cleanup()})
  const box=i=>({root:'r'+i,open:async()=>{throw Error()}})
  const urls=[]
  for(let i=1;i<=9;i++)urls.push(new URL(await preview.url(box(i),'a.txt',async()=>Buffer.from('n'+i),4810)))
  assert.deepEqual(urls.map(u=>Number(u.port)),[4811,4812,4813,4814,4815,4816,4817,4818,4811])
  assert.equal((await get(at(1),urls[0].pathname,{host:'127.0.0.1:4811'})).status,404)
  const wrong=await get(at(1),urls[8].pathname,{host:'127.0.0.1:4812'})
  assert.equal(wrong.status,403)
  const first=await get(at(1),urls[8].pathname,{host:'127.0.0.1:4811'})
  assert.equal(first.headers['clear-site-data'],'"storage"')
  assert.equal((await get(at(1),urls[8].pathname,{host:'127.0.0.1:4811'})).headers['clear-site-data'],undefined)
})
