import test from 'node:test'
import cp from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import {PassThrough} from 'node:stream'
import {EventEmitter} from 'node:events'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {makeEnv,waitUntil} from './helper.mjs'
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {api} from '../server/http.mjs'
import {cleanPictures} from '../server/attach.mjs'
import * as claude from '../server/runners/claude.mjs'
import * as codex from '../server/runners/codex.mjs'
import * as agy from '../server/runners/antigravity.mjs'
import {scan} from '../server/importer.mjs'
import {writeLines,claudePath,codexPath,antigravityPath} from './helper.mjs'
function rig(t,{runner}){
  const env=makeEnv(),db=open(env.home),cwd=path.join(env.root,'work')
  fs.mkdirSync(cwd);fs.writeFileSync(path.join(cwd,'a.txt'),'one\n')
  const chat=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli:{claude:['fake'],codex:['fake'],antigravity:['fake']},runners:{claude:runner,codex:runner,antigravity:runner}})

  const app=api(db,chat),server=createServer(app.handle)
  clearTimeout(chat.firstClean)
  t.after(async()=>{app.stop();await chat.close();server.close();server.closeAllConnections?.();db.close();env.cleanup()})
  return new Promise(ok=>server.listen(0,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port
    const req=async(p,body,headers={'x-ai-hub':'1'})=>{
      const r=await fetch(url+'/api/'+p,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)})
      return {status:r.status,body:await r.json().catch(()=>null)}
    }
    ok({db,cwd,chat,req,upload:(body,headers={'x-ai-hub':'1'})=>fetch(url+'/api/attachments',{method:'POST',headers,body}),get:id=>fetch(url+'/api/attachments/'+id)})
  }))
}

const png=Buffer.from('89504e470d0a1a0a','hex')
test('看文件头，核对来源、大小、编号和缩略图',async t=>{
  const {upload,get,req,cwd}=await rig(t,{runner:{}})
  for(const [data,type] of [[png,'png'],[Buffer.from('ffd8ff','hex'),'jpeg'],[Buffer.from('RIFF1234WEBP'),'webp'],[Buffer.from('GIF89a'),'gif']]){
    const r=await upload(data)
    assert.equal(r.status,201)
    const {id,size,type:mime}=await r.json()
    assert.equal(size,data.length)
    assert.equal(mime,'image/'+type)
    const thumb=await get(id)
    assert.equal(thumb.headers.get('content-type'),mime)
    assert.equal(thumb.headers.get('x-content-type-options'),'nosniff')
    assert.deepEqual(Buffer.from(await thumb.arrayBuffer()),data)
  }
  assert.equal((await upload(png,{})).status,403)
  assert.equal((await upload(png,{'x-ai-hub':'1',origin:'https://bad.test'})).status,403)
  assert.equal((await upload('假图',{'x-ai-hub':'1','content-type':'image/png','content-disposition':'attachment; filename=a.png'})).status,415)
  assert.equal((await upload(Buffer.alloc(10485761))).status,413)
  const key=(await (await upload(png)).json()).id
  assert.equal((await req('chats',{cwd,provider:'claude',images:Array(7).fill(key)})).status,400)
  assert.equal((await get(key+'.png')).status,404)
  for(const images of [['../a'],['..\\a'],['00000000-0000-74000-8000-000000000000'],null,'x']){
    assert.equal((await req('chats',{cwd,provider:'claude',images})).status,400)
  }
})

test('按编号取出排队的话，图片只给编号，剩余顺序不变',async t=>{
  const turns=[]
  const runner={async run(o){
    if(!o.nativeId)o.onNative('n'+turns.length)
    const {promise,resolve}=Promise.withResolvers()
    turns.push({o,resolve})
    return {done:promise,stop(){resolve({status:'interrupted'})},steer:()=>false}
  }}
  const {upload,chat,cwd,req,db}=await rig(t,{runner})
  chat.snaps.take=async()=>null
  const put=async()=>(await (await upload(png)).json()).id
  const a=await put(),b=await put(),c=await put()
  const {body,status:created}=await req('chats',{cwd,provider:'claude',images:[a],model:'sonnet'})
  assert.equal(created,202,JSON.stringify(body))
  const id=body.threadId,send=images=>req('threads/'+id+'/send',{images,mode:'steer'})
  assert.equal((await send(['../x'])).status,400)
  assert.ok((await send([b])).body.queued)
  const run=chat.active.get(id),url='runs/'+run.id+'/queue'
  const queued=async()=>(await req('threads/'+id+'/run')).body.active.queued
  const [first]=await queued()
  assert.ok(first.id)
  assert.deepEqual(first,{id:first.id,text:'[图片]',editable:true})
  await chat.send(id,{text:'下一句',mode:'queue'})
  const [same,next]=await queued()
  assert.deepEqual(same,first)
  assert.notEqual(next.id,first.id)
  assert.equal((await req(url,{id:'missing'})).status,409)
  assert.deepEqual(await req(url,{id:first.id}),{status:200,body:{text:'',attachments:[b]}})
  assert.equal((await req(url,{id:first.id})).status,409)
  assert.deepEqual(await queued(),[next])
  run.handle.stop=()=>{}
  await chat.send(id,{text:'先说',mode:'interrupt'})
  const jump=chat.view(id).active.queued[0]
  assert.equal(jump.text,'先说')
  assert.deepEqual(chat.queue(run.id,jump),[200,{text:'先说'}])
  turns[0].resolve({status:'interrupted'})
  await run.finished
  await waitUntil(()=>turns.length===2)
  assert.equal((await req(url,next)).status,409)
  assert.equal((await req('runs/'+chat.active.get(id).id+'/queue',next)).status,409)
  await send([c])
  const [pending]=await queued(),last=chat.active.get(id)
  await chat.stop(id)
  assert.equal((await req('runs/'+last.id+'/queue',pending)).status,409)
  await last.finished
  assert.equal(chat.view(id).runs.flatMap(r=>r.unsent??[]).length,1)
})

test('只发图再插话发图，结束后两句都能看到图片标记',async t=>{
  const {promise,resolve}=Promise.withResolvers()
  const runner={async run(o){
    o.onNative('n')
    return {done:promise,stop(){resolve({status:'interrupted'})},steer:()=>true}
  }}
  const {upload,chat,cwd,req}=await rig(t,{runner})
  chat.snaps.take=async()=>null
  const images=[(await (await upload(png)).json()).id]
  const {body:{threadId}}=await req('chats',{cwd,provider:'claude',images,model:'sonnet'})
  const run=chat.active.get(threadId)
  assert.ok((await req('threads/'+threadId+'/send',{images,mode:'steer'})).body.steered)
  resolve({status:'done'})
  await run.finished
  assert.equal(chat.db.prepare('SELECT text FROM runs WHERE id=?').get(run.id).text,'[图片]\n[图片]')
})

test('只发图、插话转排队、接力、找回和清理',async t=>{
  const turns=[]
  const runner={async run(o){
    if(!o.nativeId)o.onNative('n'+turns.length)
    const {promise,resolve}=Promise.withResolvers()
    turns.push({o,resolve})
    return {done:promise,stop(){resolve({status:'interrupted'})},steer:()=>false}
  }}
  const {upload,chat,cwd,req}=await rig(t,{runner})
  chat.snaps.take=async()=>null
  const put=async()=>(await (await upload(png)).json()).id
  const a=await put(),b=await put(),c=await put()
  const {body,status:created}=await req('chats',{cwd,provider:'claude',images:[a],model:'sonnet'})
  assert.equal(created,202,JSON.stringify(body))
  const id=body.threadId,send=images=>req('threads/'+id+'/send',{images,mode:'steer'})
  assert.equal((await send(['../x'])).status,400)
  assert.ok((await send([b])).body.queued)
  const dir=chat.attachDir
  for(const f of fs.readdirSync(dir))fs.utimesSync(path.join(dir,f),1,1)
  await cleanPictures(dir,0,chat.active)
  assert.equal(fs.readdirSync(dir).length,3)
  await cleanPictures(dir,1,chat.active)
  assert.deepEqual(fs.readdirSync(dir).sort(),[a+'.png',b+'.png'].sort())
  assert.ok(!fs.existsSync(path.join(dir,c+'.png')))
  const run=chat.active.get(id)
  turns[0].resolve({status:'done'})
  await run.finished
  await waitUntil(()=>turns.length===2)
  assert.equal(turns[1].o.images[0].path,path.join(dir,b+'.png'))
  const jump=await req('threads/'+id+'/send',{images:[a,b],mode:'interrupt'})
  assert.equal(jump.status,202)
  await waitUntil(()=>turns.length===3)
  assert.equal(turns[2].o.images.length,2)
  await send([a,b])
  const last=chat.active.get(id)
  turns[2].resolve({status:'error',error:'失败'})
  await last.finished
  assert.match(chat.view(id).runs.find(r=>r.id===last.id).unsent[0],/有 2 张图片需要重新粘贴/)
  const fork=await req('threads/'+id+'/branch',{images:[b],provider:'claude',model:'sonnet'})
  assert.equal(fork.status,202,JSON.stringify(fork.body))
  assert.equal(turns[3].o.images[0].path,path.join(dir,b+'.png'))
  const child=chat.active.get(fork.body.threadId)
  turns[3].resolve({status:'done'})
  await child.finished
  await cleanPictures(dir,1,chat.active)
  assert.deepEqual(fs.readdirSync(dir),[])
})

test('三家假进程收到的图片和会话读回',async t=>{
  const env=makeEnv(),cwd=env.root,file=path.join(cwd,'pic.png'),messages=[],procs=[]
  t.after(async()=>{
    for(const p of procs)p.emit('close',0)
    await Promise.all([claude.close(),codex.close(),agy.close()])
    t.mock.restoreAll()
    syncBuiltinESMExports()
    env.cleanup()
  })
  fs.writeFileSync(file,png)
  // 让真正的常驻进程代码走完握手和发消息，只替换最底下的管道。
  t.mock.method(cp,'spawn',()=>{
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()})
    const out=x=>p.stdout.write(JSON.stringify(x)+'\n')
    p.stdin.on('data',line=>setImmediate(()=>{
      const m=JSON.parse(line),{method,id}=m
      if(m.type==='user'||method==='turn/start'||method==='turn/steer'||method==='session/prompt')messages.push(m)
      if(m.type==='user'){
        if(messages.length===2)out({type:'result',result:'好'})
        return
      }
      if(id==null)return
      out({jsonrpc:'2.0',id,result:{thread:{id:'t',path:path.join(cwd,'t.jsonl')},turn:{id:'u'},sessionId:'s',stopReason:'end_turn'}})
      if(method==='turn/steer')out({method:'turn/completed',params:{threadId:'t',turn:{id:'u',status:'completed'}}})
    }))
    procs.push(p)
    p.stdin.on('end',()=>p.emit('close',0))
    return p
  })
  syncBuiltinESMExports()
  const images=[{path:file,type:'image/png'}]
  const grace=claude.LIMITS.grace
  t.after(()=>{claude.LIMITS.grace=grace})
  claude.LIMITS.grace=1
  for(const runner of [claude,codex,agy]){
    const h=await runner.run({cmd:['fake'],cwd,text:'',images,onNative(){},onProc(){},live:{}})
    assert.equal(await h.steer('再看',images),runner!==agy)
    assert.equal((await h.done).status,'done')
    procs.at(-1).emit('close',0)
  }
  const [a,extra,b,more,c]=messages
  assert.deepEqual(extra.message.content,[...a.message.content,{type:'text',text:'再看'}])
  assert.deepEqual(more.params.input,[{type:'text',text:'再看'},...b.params.input])
  assert.deepEqual(a.message.content,[{type:'image',source:{type:'base64',media_type:'image/png',data:png.toString('base64')}}])
  assert.deepEqual(b.params.input,[{type:'localImage',path:file}])
  assert.equal(c.params.prompt[0].text,'【图片】\n'+file+'\n【图片到此】')
  writeLines(claudePath(env.sourceHome,'work','a.jsonl'),[{...a,uuid:'u'}])
  writeLines(codexPath(env.sourceHome,'rollout-test.jsonl'),[{type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',content:[{type:'Image',url:'data:image/png;base64,'+png.toString('base64')}]}}}])
  writeLines(antigravityPath(env.sourceHome,'s'),[{type:'USER_INPUT',content:c.params.prompt[0].text}])
  const db=open(env.home)
  try{
    scan(db,env.sourceHome)
    const rows=db.prepare('SELECT text FROM items').all()
    assert.deepEqual(rows.map(r=>r.text),Array(3).fill('[图片]'))
    assert.ok(!JSON.stringify(db.prepare('SELECT cursor_state FROM natives').all()).includes(png.toString('base64')))
  }finally{db.close()}
})

