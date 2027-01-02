import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import {createHash} from 'node:crypto'
import {Update,newer,pickRelease,unzip,modeOf,assetName,tryOut,keepOldName} from '../server/update.mjs'
test('退出时中断还没报端口的试开进程',{timeout:30000},async t=>{
  const {root,home}=setup(t),stop=new AbortController()
  const node=path.join(root,'runtime',process.platform==='win32'?'node.exe':'node')
  if(process.platform==='darwin')fs.symlinkSync(process.execPath,node)
  else fs.copyFileSync(process.execPath,node)
  fs.mkdirSync(path.join(root,'server'))
  fs.writeFileSync(path.join(root,'server','main.mjs'),"setInterval(()=>{},1000)")
  const trial=tryOut(root,home,60000,stop.signal)
  setTimeout(()=>stop.abort(),150)
  await assert.rejects(trial)
  assert.equal(fs.existsSync(home),false)
})

test('Linux 更新只启动一次，启动失败能重试',async t=>{
  const {make}=setup(t),u=make({platform:'linux'})
  u.state='ready'
  u.home=path.join(u.home,'missing')
  assert.equal(u.apply(),true)
  assert.equal(u.apply(),false)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(u.apply(),true)
})

const sha=b=>createHash('sha256').update(b).digest('hex')
// 一个小 zip；名字里用反斜杠，和 .NET 打出来的一样
function zip(files){
  const body=[],dir=[]
  let at=0
  for(const [name,text] of Object.entries(files)){
    const n=Buffer.from(name),data=Buffer.from(text),packed=zlib.deflateRawSync(data),h=Buffer.alloc(30),c=Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50);h.writeUInt16LE(8,8);h.writeUInt32LE(packed.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(n.length,26)
    c.writeUInt32LE(0x02014b50);c.writeUInt16LE(8,10);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(at,42)
    body.push(h,n,packed);dir.push(c,n)
    at+=30+n.length+packed.length
  }
  const d=Buffer.concat(dir),e=Buffer.alloc(22),count=Object.keys(files).length
  e.writeUInt32LE(0x06054b50);e.writeUInt16LE(count,8);e.writeUInt16LE(count,10);e.writeUInt32LE(d.length,12);e.writeUInt32LE(at,16)
  return Buffer.concat([...body,d,e])
}
const good=v=>zip({['GluB\\package.json']:JSON.stringify({version:v}),['GluB\\runtime\\node.exe']:'n',['GluB\\server\\main.mjs']:'m',['GluB\\GluB.exe']:'新'})
const page='https://github.com/a3401222006-bit/ai-hub/releases/download/v'
const release=(v,b,more={})=>({tag_name:'v'+v,draft:false,prerelease:false,assets:[{name:assetName(v,'win32'),size:b.length,digest:'sha256:'+sha(b),browser_download_url:page+v+'/'+assetName(v,'win32'),...more}]})
function setup(t,{version='1.0.0',git=false,...more}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hub-up-')),home=path.join(root,'home')
  fs.mkdirSync(path.join(root,'runtime'));fs.mkdirSync(home)
  fs.writeFileSync(path.join(root,'runtime','node.exe'),'')
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version}))
  if(git)fs.writeFileSync(path.join(root,'.git'),'gitdir: x')
  const seen=[],make=o=>{
    const u=new Update({root,home,platform:'win32',firstMs:1e8,trial:async()=>{},emit:v=>seen.push(v),...more,...o})
    t.after(()=>u.close())
    return u
  }
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return {root,home,seen,make}
}
const serve=(v,b,more)=>async url=>new Response(url.startsWith('https://api.')?JSON.stringify(release(v,b,more)):b)

test('试开时请求退出也要有超时',async t=>{
  const {root,home}=setup(t),node=path.join(root,'runtime',process.platform==='win32'?'node.exe':'node')
  if(process.platform==='darwin')fs.symlinkSync(process.execPath,node) // Homebrew 的 node 离开原位就找不到自己的库
  else fs.copyFileSync(process.execPath,node)
  fs.mkdirSync(path.join(root,'server'))
  fs.writeFileSync(path.join(root,'server','main.mjs'),"console.log('http://127.0.0.1:12345')")
  const timer=globalThis.setTimeout
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,ms===10000?30:ms,...args))
  let aborted=false
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(!url.endsWith('/api/quit'))return new Response('GluB')
    await new Promise(resolve=>{
      const timer=setTimeout(resolve,1000)
      init.signal?.addEventListener('abort',()=>{aborted=true;clearTimeout(timer);resolve()})
    })
    throw Error()
  })
  await tryOut(root,home)
  assert.ok(aborted)
})

test('下载遇到错误状态码就停止接收响应',async t=>{
  const {make}=setup(t),u=make({send:serve('1.1.0',good('1.1.0'))})
  await u.check()
  let stopped=false
  u.send=async()=>new Response(new ReadableStream({cancel(){stopped=true}}),{status:503})
  await u.download()
  assert.equal(stopped,true)
})

test('复查断网时保留已知新版和下载入口',async t=>{
  const {make}=setup(t),u=make({send:serve('1.1.0',good('1.1.0'))})
  await u.check()
  u.send=async()=>{throw Error('断网')}
  await u.check()
  assert.equal(u.view().state,'available')
  assert.ok(u.view().error)
})

test('回退后隔天仍能自动找到下一版',async t=>{
  const {make}=setup(t)
  let now=1e12
  const u=make({now:()=>now,send:serve('1.1.0',good('1.1.0'))})
  u.save({failed:'1.1.0'})
  await u.tick()
  now+=86400001
  u.send=serve('1.2.0',good('1.2.0'))
  await u.tick()
  assert.equal(u.view().latest,'1.2.0')
  assert.equal(u.view().state,'ready')
})

test('版本号按数字比，怪的一律不算新',()=>{
  assert.ok(newer('0.10.0','0.9.9'))
  assert.ok(!newer('0.2.0','0.2.0')&&!newer('0.1.9','0.2.0'))
  for(const v of ['1.0','v2.0.0','9.9.9-beta','../9.9.9','',null])assert.ok(!newer(v,'0.2.0'))
})
test('发布页回来的地址、校验值、大小不合格，就不给下载',()=>{
  const b=good('1.1.0'),pick=more=>pickRelease(release('1.1.0',b,more),'win32').asset
  assert.equal(pick().sha256,sha(b))
  for(const more of [{browser_download_url:'https://example.com/x.zip'},{browser_download_url:page+'1.0.0/'+assetName('1.1.0','win32')},{digest:null},{digest:'sha256:zz'},{size:0},{size:1e12},{name:'x.zip'}])
    assert.equal(pick(more),null)
  for(const d of [null,{},{tag_name:'latest'},{...release('1.1.0',b),draft:true},{...release('1.1.0',b),prerelease:true}])assert.throws(()=>pickRelease(d,'win32'))
})
test('安装包里想往外写的文件会被拦下',async t=>{
  const {root}=setup(t),f=path.join(root,'x.zip'),out=path.join(root,'out')
  for(const name of ['a/../../evil.txt','a\\..\\..\\evil.txt','a/C:/evil.txt','a//evil:stream']){
    fs.writeFileSync(f,zip({[name]:'坏'}))
    await assert.rejects(unzip(f,out))
  }
  assert.ok(!fs.existsSync(path.join(root,'evil.txt')))
})
test('自动：查到新版就下好、核对、试开，等着换；重开后还认得',async t=>{
  const {root,make,seen}=setup(t),b=good('1.1.0'),tried=[]
  const u=make({send:serve('1.1.0',b),trial:async s=>tried.push(fs.readFileSync(path.join(s,'GluB.exe'),'utf8'))})
  await u.tick()
  assert.equal(u.view().state,'ready')
  assert.deepEqual(tried,['新'])
  assert.ok(seen.some(v=>v.state==='downloading'))
  assert.deepEqual(fs.readdirSync(path.join(root,'.update')).sort(),['ready.json','stage','state.json'])
  assert.equal(make().view().state,'ready')
  fs.writeFileSync(path.join(root,'package.json'),'{"version":"1.1.0"}') // 换上之后，剩下的自己清掉
  assert.equal(make().view().state,'idle')
  await new Promise(r=>setTimeout(r,300))
  assert.ok(!fs.existsSync(path.join(root,'.update','stage')))
})
test('一天只查一次；关了自动更新就完全不联网',async t=>{
  const {make}=setup(t)
  let asked=0,on=false,now=1e12
  const u=make({auto:()=>on,now:()=>now,send:async()=>{asked++;return new Response(JSON.stringify(release('1.0.0',Buffer.from('x'))))}})
  await u.tick();assert.equal(asked,0)
  on=true
  await u.tick();await u.tick();assert.equal(asked,1)
  now+=86400001
  await u.tick();assert.equal(asked,2)
  assert.equal(u.view().state,'idle')
})
test('包被改过、版本对不上、试开失败：都丢掉，不会换',async t=>{
  const b=good('1.1.0')
  for(const [send,trial] of [[serve('1.1.0',b,{digest:'sha256:'+'0'.repeat(64)})],[serve('1.1.0',good('1.0.5'))],[serve('1.1.0',b.subarray(0,50))],[serve('1.1.0',b),async()=>{throw Error('x')}]]){
    const {root,make}=setup(t),u=make({send,...trial&&{trial}})
    await u.check();await u.download()
    assert.equal(u.view().state,'available')
    assert.ok(u.view().error)
    assert.ok(!fs.existsSync(path.join(root,'.update','ready.json'))&&!fs.existsSync(path.join(root,'.update','stage'))&&!fs.existsSync(path.join(root,'.update','package.part')))
  }
})
test('退回过的那一版不再自动下，自己点才再试',async t=>{
  const {root,make}=setup(t),b=good('1.1.0')
  fs.mkdirSync(path.join(root,'.update'))
  fs.writeFileSync(path.join(root,'.update','state.json'),'{"failed":"1.1.0"}')
  const u=make({send:serve('1.1.0',b)})
  assert.equal(u.view().failed,'1.1.0') // 一打开就说上次没更新成
  await u.tick()
  assert.equal(u.view().state,'available')
  assert.equal(u.view().failed,'1.1.0')
  await u.download()
  assert.equal(u.view().state,'ready')
  assert.equal(u.view().failed,null)
})
test('git 装的只告诉有新版，不下载、不往文件夹里写',async t=>{
  const {root,make}=setup(t,{git:true}),u=make({send:serve('1.1.0',good('1.1.0'))})
  assert.equal(modeOf(root,'win32'),'git')
  await u.check();await u.download()
  assert.equal(u.view().state,'available')
  assert.ok(!fs.existsSync(path.join(root,'.update')))
})
test('换到一半时后台不碰那些文件；连不上时说清楚',async t=>{
  const {root,make}=setup(t),up=path.join(root,'.update')
  fs.mkdirSync(path.join(up,'stage'),{recursive:true})
  fs.writeFileSync(path.join(up,'swap.json'),'{}')
  const u=make({send:async()=>{throw Error('断网')}})
  await u.check()
  assert.match(u.view().error,/连接 GitHub 失败/)
  assert.equal(u.view().state,'idle')
  assert.ok(fs.existsSync(path.join(up,'stage')))
})

test('改名以后，老版本升级时补一份旧名字的程序，新装的没有',t=>{
  const top=fs.mkdtempSync(path.join(os.tmpdir(),'hub-name-')),stage=path.join(top,'.update','stage')
  t.after(()=>fs.rmSync(top,{recursive:true,force:true}))
  fs.mkdirSync(stage,{recursive:true})
  fs.writeFileSync(path.join(stage,'GluB.exe'),'新')
  assert.equal(keepOldName(stage),false)
  fs.writeFileSync(path.join(top,'AI 总管.exe'),'旧')
  assert.equal(keepOldName(stage),true)
  assert.equal(fs.readFileSync(path.join(stage,'AI 总管.exe'),'utf8'),'新')
  fs.writeFileSync(path.join(top,'GluB.exe'),'新')
  assert.equal(keepOldName(top),false)
})
