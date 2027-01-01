import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import {makeEnv,writeFile,writeLines,claudePath,startApp,rawRequest} from './helper.mjs'

const inner=u=>rawRequest(+u.port,{path:u.pathname+'?inner=1',headers:{'Sec-Fetch-Dest':'iframe'}})

async function preview(t,level){
  const env=makeEnv()
  const cwd=path.join(env.root,'work')
  if(level!=null)t.mock.method(os,'homedir',()=>path.join(cwd,...Array(level).fill('child')))
  const html='<!doctype html><html><head><meta charset="gbk"></head><body>abc</body></html>'
  const put=(name,bytes)=>writeFile(path.join(cwd,name),bytes)
  put('网页.html',html)
  put('中文.mp4','0123456789')
  for(const name of ['.env.local','KEY.PEM','id_rsa.pub','.npmrc','id_ed25519','credentials.json','a/server.key','.git/config','.ENV','nested/.env'])put(name,'secret')
  writeLines(claudePath(env.sourceHome,'p','view.jsonl'),[
    {type:'user',uuid:'u',cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:'看网页'}}
  ])
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  const id=(await app.req({path:'/api/threads'})).json().threads[0].id
  const view=async name=>(await app.req({path:'/api/threads/'+id+'/file?path='+encodeURIComponent(name)})).json()
  if(level!=null)return {view}
  const u=new URL((await view('网页.html')).url)
  const prefix=u.pathname.slice(0,u.pathname.lastIndexOf('/')+1)
  const get=(file,opts)=>rawRequest(+u.port,{path:prefix+file,...opts})
  return {app,u,view,get,put,html,close:async()=>{await app.close();app=null}}
}

import {Preview} from '../server/preview.mjs'

test('端口分配失败后同一文件夹可以重试',async()=>{
  const preview=new Preview(null,()=>false),box={root:'a'}
  let calls=0
  preview.place=async()=>{throw Error(String(++calls))}
  await assert.rejects(preview.url(box,'a'),/1/)
  await assert.rejects(preview.url(box,'a'),/2/)
})

test('网页保留开头和编码，注入选取脚本，安全头、令牌、Host 和关服',async t=>{
  const {app,u,html,close}=await preview(t)
  const request=opts=>rawRequest(+u.port,{path:u.pathname,...opts})
  const r=await request()
  assert.equal(r.status,200)
  assert.ok(r.text.startsWith(html))
  assert.match(r.text,/hub:'pick'/)
  assert.match(r.text,/pick-cancel/)
  assert.equal(r.headers['cache-control'],'no-store')
  assert.equal(r.headers['x-content-type-options'],'nosniff')
  assert.equal(r.headers['referrer-policy'],'no-referrer')
  const csp=(await app.req({path:'/'})).headers['content-security-policy']
  assert.ok(csp.includes('frame-src http://127.0.0.1:* http://localhost:* https:'))
  assert.ok(csp.includes("frame-ancestors 'none'"))
  assert.equal((await request({path:'/wrong/index.html'})).status,404)
  assert.equal((await request({headers:{Host:'localhost:'+u.port}})).status,403)
  assert.equal((await request({method:'POST'})).status,405)
  await close()
  await assert.rejects(request(),e=>['ECONNREFUSED','ECONNRESET'].includes(e.code))
})

test('放开的无 BOM 双字节网页能读到选取脚本',async t=>{
  const {put,view}=await preview(t)
  const html='<!doctype html><p>中文</p>'
  for(const encoding of ['utf-16le','utf-16be']){
    const bytes=Buffer.from(html,'utf16le')
    put('宽.html',encoding==='utf-16le'?bytes:bytes.swap16())
    const r=await fetch((await view('宽.html')).url)
    const text=new TextDecoder(encoding).decode(await r.arrayBuffer())
    assert.ok(text.startsWith(html+"<script>"),encoding)
    assert.equal(r.headers.get('content-type'),'text/html; charset='+encoding)
  }
})

test('中文名、媒体类型、范围和只读请求',async t=>{
  const {get,view}=await preview(t)
  const name=encodeURIComponent('中文.mp4')
  assert.equal((await view('中文.mp4')).kind,'video')
  for(const [range,status,body] of [['bytes=2-4',206,'234'],['bytes=8-',206,'89'],['bytes=-2',206,'89'],['bytes=10-',416,''],['bytes=3-1',416,'']]){
    const r=await get(name,{headers:{Range:range}})
    assert.equal(r.status,status)
    assert.equal(r.text,body)
    assert.ok(r.headers['content-range'].endsWith('/10'))
  }
  const head=await get(name,{method:'HEAD'})
  assert.equal(head.text,'')
  assert.equal(head.headers['content-type'],'video/mp4')
  assert.equal(head.headers['content-length'],'10')
})

test('拒绝隐私文件和各种越界路径',async t=>{
  const {get}=await preview(t)
  for(const name of ['.env.local','KEY.PEM','id_rsa.pub','.npmrc','id_ed25519','credentials.json','a/server.key','.git/config','.ENV','nested/.env','../x','%2e%2e/x','%5c%5c%3f%5cC%3A','x%3Astream','NUL','a%20/x','a./x','ID_RSA~1','%00','%ff','%2fetc']){
    assert.equal((await get(name)).status,403,name)
  }
})
test('每个文件夹单独端口，别的端口认不出这边的令牌',async t=>{
  const env=makeEnv(),ids=[]
  for(const name of ['甲','乙']){
    const cwd=path.join(env.root,name)
    writeFile(path.join(cwd,'a.html'),'<p>'+name)
    writeLines(claudePath(env.sourceHome,'p',name+'.jsonl'),[{type:'user',uuid:name,cwd,timestamp:'2026-01-01T00:00:00Z',message:{content:name}}])
  }
  let app
  t.after(async()=>{await app?.close();env.cleanup()})
  app=await startApp(env)
  for(const x of (await app.req({path:'/api/threads'})).json().threads)
    ids.push(new URL((await app.req({path:'/api/threads/'+x.id+'/file?path=a.html'})).json().url))
  assert.notEqual(ids[0].port,ids[1].port)
  assert.equal((await rawRequest(+ids[0].port,{path:ids[1].pathname})).status,404)
  assert.equal((await rawRequest(+ids[1].port,{path:ids[1].pathname})).status,200)
})

test('隔离地址：照跑脚本，断网，只给网页，猜不出放开的地址',async t=>{
  const {view,html}=await preview(t)
  const v=await view('网页.html'),full=new URL(v.url),safe=new URL(v.safe)
  const token=u=>u.pathname.split('/')[1]
  assert.notEqual(token(full),token(safe))
  const get=(u,path=u.pathname)=>rawRequest(+u.port,{path})
  const outer=await get(safe),policy=outer.headers['content-security-policy']
  assert.ok(policy.includes("default-src 'none'; frame-src "+safe.origin+";"))
  assert.match(policy,/script-src 'nonce-[^']+'/)
  assert.match(outer.text,/<iframe sandbox="allow-scripts allow-forms allow-modals"/)
  assert.ok(!outer.text.includes(html))
  assert.equal((await get(safe,safe.pathname+'?inner=1')).status,403)
  const r=await inner(safe),csp=r.headers['content-security-policy']
  assert.equal(r.status,200)
  assert.match(csp,/^sandbox allow-scripts allow-forms allow-modals;/)
  assert.doesNotMatch(csp,/allow-same-origin|127\.0\.0\.1|'self'/)
  assert.match(csp,/default-src 'none'/)
  assert.equal(r.headers['content-type'],'text/html; charset=utf-8')
  // 排版声明还在最前面，我们那段紧跟着它，网页自己的内容一个字不少
  assert.ok(r.text.startsWith('<!doctype html><script>'))
  assert.ok(r.text.includes(html.slice('<!doctype html>'.length)))
  assert.ok(!r.text.includes(token(full)))
  assert.equal((await get(safe,'/'+token(safe)+'/'+encodeURIComponent('中文.mp4'))).status,403)
  assert.equal((await get(safe,'/'+token(safe)+'/.env.local')).status,403)
  assert.equal((await get(full)).headers['content-security-policy'],undefined)
})

test('隔离地址：各种编码都读对，注释里写的编码不算',{timeout:20000},async t=>{
  const {view,put}=await preview(t)
  const utf16=Buffer.from('<!doctype html><p>中文</p>','utf16le')
  const gbk=(head='')=>Buffer.concat([Buffer.from('<!doctype html>'+head+'<p>'),Buffer.from('d6d0cec4','hex'),Buffer.from('</p>')])
  const files={
    '自定义属性.html':'<!doctype html><meta data-charset="gbk"><meta charset="utf-8"><p>中文</p>',
    '注释.html':'<!doctype html><!-- 旧版 charset=gbk --><meta charset="utf-8"><p>中文</p>','没写.html':'<!doctype html><p>中文</p>',
    'le.html':utf16,'be.html':Buffer.from(utf16).swap16(),'lebom.html':Buffer.concat([Buffer.from([255,254]),utf16]),
    'gbk.html':gbk(),'gbk2.html':gbk('<meta http-equiv="Content-Type" content="text/html; charset=gb2312">')
  }
  for(const [name,data] of Object.entries(files)){
    put(name,data)
    const u=new URL((await view(name)).safe),r=await inner(u)
    assert.equal(r.headers['content-type'],'text/html; charset=utf-8',name)
    assert.ok(r.text.startsWith('<!doctype html><script>'),name)
    assert.ok(r.text.includes('<p>中文</p>'),name)
  }
})

test('隔离地址：开头的注释再长再多，也找得到排版声明，不会卡住',{timeout:20000},async t=>{
  const {view,put}=await preview(t)
  const get=async(name,data)=>{
    put(name,data)
    const u=new URL((await view(name)).safe)
    return (await inner(u)).text
  }
  const long='<!--'+'x'.repeat(9000)+'-->\n<!doctype html>'
  assert.ok((await get('a.html',long+'<p>a</p>')).startsWith(long+'<script>'))
  assert.ok((await get('b.html','<!---->'.repeat(500)+'<p>b</p>')).startsWith('<script>'))
})

test('隔离网页的存储替身：点属性、方法、枚举、defineProperty 看到的是同一份',async t=>{
  const {view}=await preview(t)
  const u=new URL((await view('网页.html')).safe)
  const code=/<script>([\s\S]*?)<\/script>/.exec((await inner(u)).text)[1]
  const window={},box=vm.createContext({window,document:{},addEventListener(){},parent:{}})
  vm.runInContext(code,box)
  for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebTransport']){
    assert.equal(window[key],undefined)
    assert.throws(()=>Object.defineProperty(window,key,{value:class{}}),TypeError)
  }
  const s=window.localStorage
  s.setItem('a',1); s.b=2
  Object.defineProperty(s,'c',{value:3})
  assert.deepEqual([s.a,s.getItem('b'),s.getItem('c'),s.length,s.getItem('没有'),s.missing],['1','2','3',3,null,undefined])
  assert.deepEqual(Object.keys(s),['a','b','c'])
  assert.ok('a' in s&&delete s.a&&!('a' in s))
  assert.equal(s.key(0),'b')
  s.removeItem('b')
  s.clear()
  assert.equal(s.length,0)
  assert.equal(window.sessionStorage.length,0)
})

test('隔离网页写入和更新 cookie 时保留其他设置',async t=>{
  const {view}=await preview(t)
  const r=await inner(new URL((await view('网页.html')).safe))
  const document={}
  vm.runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(r.text)[1],{window:{},document,addEventListener(){}})
  document.cookie='theme=dark; Path=/'
  document.cookie='lang=zh'
  document.cookie='theme=light'
  assert.equal(document.cookie,'theme=light; lang=zh')
  document.cookie='theme=; Max-Age=0'
  assert.equal(document.cookie,'lang=zh')
})

test('用户文件夹和上级目录不给运行网页',async t=>{
  for(const level of [0,1,2]){
    const {view}=await preview(t,level)
    const file=await view('网页.html')
    assert.equal(file.kind,'html')
    assert.equal(file.url,undefined)
    assert.equal(file.safe,undefined)
  }
})
