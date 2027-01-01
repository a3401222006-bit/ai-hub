import http from 'node:http'
import {start} from '../server/main.mjs'
import {api} from '../server/http.mjs'
import {Chat} from '../server/chat.mjs'
import {rawRequest} from './helper.mjs'
import {fs,path,test,assert,open,makeEnv,waitUntil,makeCli,readLog} from './chat-helper.mjs'

const ip='127.0.0.1'
async function app(t,level){
  const env=makeEnv(),log=path.join(env.root,'cli.log'),cwd=path.join(env.root,'work')
  fs.mkdirSync(cwd)
  const srv=await start({home:env.home,sourceHome:env.sourceHome,port:0,cli:makeCli(log),gate:{port:0,addresses:()=>[ip],allow:a=>a===ip,pollMs:25}})
  t.after(async()=>{await srv.close();env.cleanup()})
  const local=Number(new URL(srv.url).port)
  const pc=(url,body,method=body?'POST':'GET')=>rawRequest(local,{method,path:'/api/'+url,headers:{'x-ai-hub':'1'},body})
  await pc('devices',{on:true})
  const port=await waitUntil(async()=>Number((await pc('devices')).json().listening[0]?.split(':')[1]))
  await pc('devices',{pairing:true})
  const pair=(await rawRequest(port,{method:'POST',path:'/gate/pair',body:{name:'手机',kind:'browser'}})).json()
  assert.equal((await pc('devices/'+pair.id+'/approve',{})).status,400,'不选权限不能同意')
  assert.equal((await pc('devices/'+pair.id+'/approve',{level})).status,200)
  const r=await rawRequest(port,{method:'POST',path:'/gate/pair/'+pair.id,body:{secret:pair.secret}})
  const headers={Cookie:r.headers['set-cookie'][0].split(';')[0],Origin:'http://'+ip+':'+port,'x-ai-hub':'1'}
  const phone=(url,body,method=body?'POST':'GET',more={})=>rawRequest(port,{method,path:'/api/'+url,headers:{...headers,...more},body})
  const run=id=>waitUntil(async()=>{const x=(await pc('threads/'+id+'/run')).json();return !x.active&&x.runs.length&&x},{label:'跑完'})
  const starts=()=>readLog(log).filter(x=>x.event==='start'&&x.args?.includes('--input-format')).map(x=>x.args.includes('Read,Grep,Glob')?'read':'write')
  return {pc,phone,port,id:pair.id,cwd,run,starts}
}

test('只看：能看，什么都发不出去；自己改请求头也没用',async t=>{
  const {pc,phone,cwd,run}=await app(t,'view')
  const {threadId:id}=(await pc('chats',{provider:'claude',cwd,text:'hello'})).json()
  await run(id)
  assert.equal((await phone('state')).json().level,'view')
  assert.equal((await phone('threads/'+id+'/items')).status,200)
  assert.equal((await phone('approvals')).status,403)
  for(const [url,body,method] of [['threads/'+id+'/send',{text:'x'}],['threads/'+id+'/stop',{}],['chats',{provider:'claude',cwd,text:'x'}],
    ['attachments',{}],['threads/batch',{ids:[id],action:'delete'}],['threads/'+id,{pinned:true},'PATCH'],['stop-all',{}],['settings',{density:'compact'},'PATCH']]){
    const r=await phone(url,body,method,{'x-ai-hub-level':'full','x-ai-hub-gate':'x'})
    assert.equal(r.status,403,url)
    assert.match(r.text,/只能看/)
  }
})

test('只读聊：在能改文件的会话里说话，这一句也只读；电脑上照旧',async t=>{
  const {pc,phone,cwd,run,starts}=await app(t,'chat')
  const {threadId:id}=(await pc('chats',{provider:'claude',cwd,text:'hello',permission:'full'})).json()
  await run(id)
  assert.deepEqual([...new Set(starts())],['write'])
  const before=starts().length
  assert.equal((await phone('threads/'+id+'/send',{text:'手机说'})).status,202)
  await waitUntil(async()=>(await pc('threads/'+id+'/run')).json().runs.length>=2)
  await run(id)
  assert.ok(starts().slice(before).includes('read'),'手机这一轮只读')
  assert.equal((await pc('threads/'+id+'/items')).json().thread.permission,'full','会话自己的档位不变')
  const made=await phone('chats',{provider:'claude',cwd,text:'hi',permission:'ask',tree:true})
  assert.equal(made.status,202,made.text)
  await run(made.json().threadId)
  assert.equal((await pc('threads/'+made.json().threadId+'/items')).json().thread.permission,'read')
  for(const [url,body,method] of [['threads/'+id+'/branch',{provider:'claude',text:'x'}],['threads/'+id+'/warm',{}],['threads/'+id+'/file?path=a',{text:'x'}],
    ['runs/x/undo',{}],['compares',{}],['threads/batch',{ids:[id],action:'delete'}],['threads/'+id,{permission:'full'},'PATCH'],['worktrees/clean',{}]])
    assert.equal((await phone(url,body,method)).status,403,url)
})

test('只读聊：电脑上那轮能改文件时不能插话，做完才行',async t=>{
  const {pc,phone,cwd,run}=await app(t,'chat')
  const {threadId:id}=(await pc('chats',{provider:'claude',cwd,text:'SLOW',permission:'ask'})).json()
  await waitUntil(async()=>(await pc('threads/'+id+'/run')).json().active)
  for(const mode of ['steer','queue','interrupt']){
    const r=await phone('threads/'+id+'/send',{text:'插话',mode})
    assert.equal(r.status,409,r.text)
  }
  assert.equal((await phone('threads/'+id+'/stop',{})).status,200)
  await run(id)
})

test('改权限当场断开，之后按新的来；图标不用配对就能取，别的不行',async t=>{
  const {pc,phone,port,id}=await app(t,'full')
  assert.equal((await phone('approvals')).status,200)
  assert.equal((await pc('devices/'+id+'/level',{level:'root'})).status,400)
  assert.equal((await pc('devices/'+id+'/level',{level:'view'})).status,200)
  assert.equal((await phone('approvals')).status,403)
  assert.equal((await phone('devices/'+id+'/level',{level:'full'})).status,403)
  for(const file of ['phone.webmanifest','phone-180.png','phone-512.png'])
    assert.equal((await rawRequest(port,{path:'/'+file})).status,200,file)
  for(const file of ['app.js','icon.svg','api/state'])assert.equal((await rawRequest(port,{path:'/'+file})).status,401,file)
})

test('完全控制能批准一次，不能一口气全放行；没带权限的按只看算',async t=>{
  const env=makeEnv(),db=open(env.home),chat=new Chat(db,{...env,cli:{}})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  chat.register('a',{provider:'claude'},env.root,Date.now())('native')
  const answer=chat.approvals.ask({threadId:'a',id:'r',o:{provider:'claude'}},{tool:'Bash',command:'pwd'}),item=chat.approvals.list()[0]
  const handler=api(db,chat,env.home,{gate:{token:'paired'}}),server=http.createServer(handler.handle)
  await new Promise(ok=>server.listen(0,ip,ok))
  t.after(async()=>{server.close();await handler.stop()})
  const go=(choice,level)=>rawRequest(server.address().port,{method:'POST',path:'/api/approvals/'+item.id+'/resolve',body:{choice},
    headers:{'x-ai-hub':'1','x-ai-hub-gate':'paired',...level&&{'x-ai-hub-level':level}}})
  for(const level of [undefined,'view','chat','root'])assert.equal((await go('allow',level)).status,403)
  assert.equal((await go('allow-session','full')).status,403)
  assert.equal((await go('allow','full')).status,200)
  assert.equal(await answer,'allow')
})
