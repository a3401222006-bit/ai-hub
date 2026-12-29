import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {makeEnv,writeFile,writeLines,claudePath,startApp,rawRequest} from './helper.mjs'

async function preview(t){
  const env=makeEnv()
  const cwd=path.join(env.root,'work')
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
  const u=new URL((await view('网页.html')).url)
  const prefix=u.pathname.slice(0,u.pathname.lastIndexOf('/')+1)
  const get=(file,opts)=>rawRequest(+u.port,{path:prefix+file,...opts})
  return {app,u,view,get,html,close:async()=>{await app.close();app=null}}
}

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
  const r=await get(safe),csp=r.headers['content-security-policy']
  assert.equal(r.status,200)
  assert.match(csp,/^sandbox allow-scripts allow-forms allow-modals;/)
  assert.doesNotMatch(csp,/allow-same-origin|127\.0\.0\.1|'self'/)
  assert.match(csp,/default-src 'none'/)
  assert.equal(r.headers['content-type'],'text/html; charset=gbk')
  // 排版声明还在最前面，我们那段紧跟着它，网页自己的内容一个字不少
  assert.ok(r.text.startsWith('<!doctype html><script>'))
  assert.ok(r.text.includes(html.slice('<!doctype html>'.length)))
  assert.ok(!r.text.includes(token(full)))
  assert.equal((await get(safe,'/'+token(safe)+'/'+encodeURIComponent('中文.mp4'))).status,403)
  assert.equal((await get(safe,'/'+token(safe)+'/.env.local')).status,403)
  assert.equal((await get(full)).headers['content-security-policy'],undefined)
})
