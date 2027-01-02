import http from 'node:http'
import {start} from '../server/main.mjs'
import {api} from '../server/http.mjs'
import {Chat} from '../server/chat.mjs'
import {uid} from '../server/db.mjs'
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
    assert.match(r.text,/仅支持查看/)
  }
})

test('完全控制：能改会话权限、能用完全权限新建；默认权限仍只能在电脑上改',async t=>{
  const {pc,phone,cwd,run}=await app(t,'full')
  const {threadId:id}=(await pc('chats',{provider:'claude',cwd,text:'hello',permission:'ask'})).json()
  await run(id)
  for(const permission of ['full','auto','read','plan','ask']){
    const r=await phone('threads/'+id,{permission},'PATCH')
    assert.equal(r.status,200,r.text)
    assert.equal((await pc('threads/'+id+'/items')).json().thread.permission,permission)
  }
  const made=await phone('chats',{provider:'claude',cwd,text:'hi',permission:'full'})
  assert.equal(made.status,202,made.text)
  await run(made.json().threadId)
  assert.equal((await phone('settings',{defaultPermission:'full'},'PATCH')).status,403)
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
    const r=await phone('threads/'+id+'/send',{text:'中途补充',mode})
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

async function rig(t,settings={}){
  const env=makeEnv(),db=open(env.home),cwd=path.join(env.root,'work'),calls=[]
  fs.mkdirSync(cwd)
  const runner={async run(o){
    if(!o.nativeId)o.onNative(uid())
    const {promise,resolve}=Promise.withResolvers(),c={o,finish(text='好',status='done'){o.live.text(text);resolve({status})}}
    calls.push(c)
    const stop=()=>{c.stopped=true;resolve({status:'interrupted'})}
    return {done:promise,stop,kill:stop,steer:async()=>{c.steered=true;return true}}
  }}
  const names=['claude','codex','antigravity'],all=x=>Object.fromEntries(names.map(n=>[n,x]))
  const chat=new Chat(db,{...env,cli:all(['fake']),runners:all(runner)})
  chat.list=async()=>[];chat.snaps.take=async()=>uid();chat.snaps.diff=async()=>chat.changed??[];chat.snaps.patch=async()=>'diff'
  chat.settings.patch(settings)
  const handler=api(db,chat,env.home,{gate:{token:'T'}}),server=http.createServer(handler.handle)
  await new Promise(ok=>server.listen(0,ip,ok))
  t.after(async()=>{await chat.close();server.close();server.closeAllConnections();await handler.stop();db.close();env.cleanup()})
  const go=level=>(url,body)=>rawRequest(server.address().port,{method:body?'POST':'GET',path:'/api/'+url,body,headers:{'x-ai-hub':'1',...level&&{'x-ai-hub-gate':'T','x-ai-hub-level':level}}})
  return {chat,cwd,calls,pc:go(),phone:go('chat'),view:go('view'),full:go('full'),
    idle:id=>waitUntil(()=>!chat.active.has(id)&&!chat.reviews.jobs.has(id),{label:'空闲'}),
    call:async n=>{await waitUntil(()=>calls[n-1],{label:'第 '+n+' 轮'});await waitUntil(()=>[...chat.active.values()].every(r=>r.finished));return calls[n-1]}}
}
const begin=async(r,permission)=>{
  const id=(await r.pc('chats',{provider:'claude',cwd:r.cwd,text:'hi',permission})).json().threadId
  return [id,await r.call(1)]
}

test('手机那句不引出帮忙和自动复核；电脑上照旧',async t=>{
  const r=await rig(t,{delegate:true,autoReview:true}),[id,first]=await begin(r,'full')
  first.finish();await r.idle(id)
  await r.phone('threads/'+id+'/send',{text:'手机'})
  const mine=await r.call(2)
  assert.equal(mine.o.readOnly,true)
  assert.doesNotMatch(mine.o.text,/请帮忙/)
  r.chat.changed=[{path:'a.txt',status:'edit'}]
  mine.finish('好\n【请帮忙：军师】怎么改');await r.idle(id)
  assert.equal(r.calls.length,2)
  await r.pc('threads/'+id+'/send',{text:'电脑'});(await r.call(3)).finish('好\n【请帮忙：军师】怎么改')
  await r.call(4) // 电脑发的仍会去请
})

test('会话只读时，帮忙结果发回来那轮也只读',async t=>{
  const r=await rig(t,{delegate:true}),[id,first]=await begin(r,'read')
  first.finish('好\n【请帮忙：军师】怎么改');(await r.call(2)).finish('移除')
  const back=await r.call(3)
  assert.equal(back.o.threadId,id)
  assert.equal(back.o.readOnly,true)
  back.finish()
})

test('手机不打断正在改文件的复核轮，也不插进电脑的只读轮',async t=>{
  const r=await rig(t,{autoReview:true}),[id,first]=await begin(r,'full')
  r.chat.changed=[{path:'a.txt',status:'edit'}];first.finish()
  const look=await r.call(2)
  r.chat.changed=[]
  look.finish('【主要】坏了\n【结论：要改】')
  const fix=await r.call(3)
  for(const mode of ['steer','queue','interrupt'])assert.equal((await r.phone('threads/'+id+'/send',{text:'x',mode})).status,409)
  assert.ok(!fix.stopped)
  const r2=await rig(t),[id2,pc]=await begin(r2,'read')
  const sent=await r2.phone('threads/'+id2+'/send',{text:'x',mode:'steer'})
  assert.equal(sent.json().queued,true)
  assert.ok(!pc.steered)
  pc.finish()
  assert.equal((await r2.call(2)).o.panel,undefined)
})

test('只看和只读聊打不开密钥类文件，完全控制可以',async t=>{
  const r=await rig(t),[id,first]=await begin(r,'read')
  first.finish();await r.idle(id)
  fs.writeFileSync(path.join(r.cwd,'.env'),'DB_PASSWORD=x');fs.writeFileSync(path.join(r.cwd,'a.txt'),'x')
  for(const who of [r.view,r.phone]){
    assert.equal((await who('threads/'+id+'/file?path=.env')).status,403)
    assert.match((await who('threads/'+id+'/diff?run=x&path=.env')).text,/仅支持在电脑端查看/)
    assert.equal((await who('threads/'+id+'/file?path=a.txt')).status,200)
  }
  assert.equal((await r.full('threads/'+id+'/file?path=.env')).status,200)
})

test('复核等你决定时会话改成只读，点「改」会说明白，不假装改过',async t=>{
  const r=await rig(t,{autoReview:true}),[id,first]=await begin(r,'full')
  r.chat.changed=[{path:'a.txt',status:'edit'}];first.finish()
  const look=await r.call(2)
  r.chat.changed=[];look.finish('【主要】看情况\n【结论：请用户决定】')
  const row=await waitUntil(()=>{const x=r.chat.db.prepare('SELECT * FROM reviews').get();return x?.status==='needs_you'&&x},{label:'等你决定'})
  await r.idle(id)
  r.chat.db.prepare("UPDATE threads SET permission='read' WHERE id=?").run(id)
  const res=await r.pc('reviews/'+row.id+'/resolve',{action:'fix'})
  assert.equal(res.status,409)
  assert.match(res.text,/此会话为只读模式/)
  assert.equal(r.calls.length,2)
})

test('改前先问的会话：帮忙和复核的意见发回来那轮也先问，全放行不问',async t=>{
  for(const [permission,asks] of [['ask',true],['full',false]]){
    const r=await rig(t,{delegate:true}),[id,first]=await begin(r,permission)
    first.finish('好\n【请帮忙：军师】怎么改')
    const helper=await r.call(2)
    assert.equal(helper.o.readOnly,true)
    assert.equal(helper.o.approve,undefined)
    helper.finish('移除')
    const back=await r.call(3)
    assert.equal(back.o.threadId,id)
    assert.equal(back.o.readOnly,false)
    assert.equal(!!back.o.approve,asks)
    if(asks){
      const answer=back.o.approve({tool:'Bash',command:'rm a.txt'}),[item]=(await r.pc('approvals')).json().items
      assert.equal(item.threadId,id)
      assert.equal((await r.pc('approvals/'+item.id+'/resolve',{choice:'deny'})).status,200)
      assert.equal(await answer,'deny')
    }
    back.finish();await r.idle(id)
  }
  const r=await rig(t,{autoReview:true}),[id,first]=await begin(r,'ask')
  r.chat.changed=[{path:'a.txt',status:'edit'}];first.finish()
  const look=await r.call(2)
  r.chat.changed=[];look.finish('【主要】坏了\n【结论：要改】')
  const fix=await r.call(3)
  assert.ok(fix.o.approve)
  assert.equal((await r.pc('threads/'+id+'/stop',{})).status,200)
})
