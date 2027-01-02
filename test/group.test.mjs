import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,waitUntil} from './helper.mjs'
import {open,uid} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {mentions} from '../server/group.mjs'
import {card} from '../server/card.mjs'
const grp={members:['claude','codex','antigravity'],host:'claude'}
const ask='【请帮忙：军师】哪条路？'
function rig(t,delegate=true){
  const env=makeEnv(),db=open(env.home),cwd=path.join(env.root,'work'),calls=[]
  fs.mkdirSync(cwd)
  const runner={async run(o){
    if(!o.nativeId)o.onNative(uid())
    const {promise,resolve}=Promise.withResolvers()
    const finish=(text='',status='done')=>{
      if(text)o.live.text(text)
      resolve({status,error:status==='error'?'出错':null})
    }
    const stop=()=>finish('','interrupted')
    calls.push({...o,finish})
    return {done:promise,stop,kill:stop,steer:async()=>true}
  }}
  const runners={claude:runner,codex:runner,antigravity:runner}
  const chat=new Chat(db,{...env,cli:{claude:['fake'],codex:['fake'],antigravity:['fake']},runners})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  chat.list=async()=>[]
  chat.snaps.take=async()=>uid()
  chat.snaps.diff=async()=>[]
  chat.snaps.patch=async()=>''
  assert.equal(chat.settings.values.delegate,false)
  chat.settings.patch({delegate})
  const start=async(text='做完',options={})=>(await chat.create({text,cwd,grp,...options}))[1].threadId
  const end=async(text,status)=>{
    const call=calls.at(-1)
    const run=await waitUntil(()=>{
      const active=chat.active.get(call.threadId)
      return active?.finished&&active
    })
    call.finish(text,status)
    await run.finished
  }
  const next=async n=>waitUntil(()=>calls[n-1],{timeoutMs:2000})
  return {chat,db,env,cwd,start,end,calls,next}
}

test('群聊默认计划存为只读，首轮、两次接力和重启续聊都只读',async t=>{
  const {chat,db,env,start,end,calls,next}=rig(t)
  chat.settings.values.defaultPermission='plan'
  const id=await start()
  assert.equal(db.prepare('SELECT permission FROM threads WHERE id=?').get(id).permission,'read')
  await end('【@GPT】检查');await next(2)
  await end('【@Gemini】总结');await next(3);await end('好')
  await chat.close()
  const disk=open(env.home),reopened=new Chat(disk,{...env,cli:chat.cli,runners:chat.runners})
  reopened.snaps=chat.snaps
  try{
    await reopened.send(id,{text:'继续'})
    assert.deepEqual(calls.map(o=>o.provider),[...grp.members,'claude'])
    for(const o of calls)assert.deepEqual([o.permission,o.readOnly,o.approve],['read',true,undefined])
  }finally{await reopened.close();disk.close()}
})

test('旧群按库里的 ask 审批，拒绝后继续接力，批准后才写，等批时可停止',async t=>{
  const {chat,cwd,end,calls,next}=rig(t)
  chat.register('old',{provider:'claude',grp},cwd,Date.now())(uid())
  chat.settings.patch({defaultPermission:'full'})
  await chat.send('old',{text:'开始'})
  const file=path.join(cwd,'a.txt')
  for(const [i,choice] of ['deny','allow'].entries()){
    const o=await next(i+1)
    assert.equal(o.permission,'ask')
    const write=o.approve({tool:'Write',title:file}).then(result=>{if(result==='allow')fs.writeFileSync(file,o.provider)})
    const [card]=chat.approvals.list()
    assert.equal(card.provider,grp.members[i])
    assert.equal(fs.existsSync(file),false)
    assert.ok(chat.approvals.resolve(card.id,choice))
    await write
    await end(i?'写好了':'没有改\n【@GPT】接着看')
  }
  assert.equal(fs.readFileSync(file,'utf8'),'codex')
  await chat.send('old',{text:'@Claude @GPT 再看'})
  const run=chat.active.get('old'),pending=calls[2].approve({tool:'Bash',command:'pwd'})
  run.proc={at:run.startedAt}
  chat.checkQuiet(run.startedAt+660000)
  assert.equal(chat.view('old').active.waitingApproval,true)
  assert.ok(!run.quietAt)
  await chat.stop('old');await run.finished
  assert.equal(await pending,'deny')
  assert.deepEqual(chat.approvals.list(),[])
  assert.equal(calls.length,3)
})

test('群聊完全权限不问，接力和同家插话排队后都按新档位，预热与发送一致',async t=>{
  const {chat,db,start,end,calls,next}=rig(t),warm=[]
  chat.runners.codex.warm=o=>warm.push(o)
  chat.settings.patch({defaultPermission:'full'})
  const id=await start()
  assert.equal(chat.permission(id),'full')
  assert.deepEqual([calls[0].permission,calls[0].approve],['full',undefined])
  const change=mode=>db.prepare('UPDATE threads SET permission=? WHERE id=?').run(mode,id)
  change('auto')
  await end('【@GPT】查');assert.equal((await next(2)).permission,'auto')
  await end('【@Gemini】看');assert.equal((await next(3)).permission,'ask')
  assert.equal(typeof calls[2].approve,'function')
  change('read')
  assert.ok((await chat.send(id,{text:'@Gemini 补充'}))[1].queued)
  await end('收到');assert.equal((await next(4)).readOnly,true);await end('好')
  for(const [mode,provider,name,want] of [['read','codex','GPT','read'],['auto','antigravity','Gemini','ask']]){
    change(mode)
    warm.length=0
    await chat.warm(id,{provider,model:'ignored',effort:'high'})
    assert.equal(warm.length,1)
    await chat.send(id,{text:'@'+name+' 再看'})
    const params=o=>[o.permission,!!o.readOnly,o.nativeId,o.model,o.effort,!!o.suggest]
    assert.equal(calls.at(-1).permission,want)
    assert.deepEqual(warm.map(params),[params(calls.at(-1)),params(calls.at(-1))])
    await end('好')
  }
})

test('只读设备开不了群聊，也发不进去',async t=>{
  const {chat,start,end,calls}=rig(t)
  await assert.rejects(start('手机',{limit:'read',permission:'full'}),{message:'此设备仅支持查看和只读对话。'})
  const id=await start('电脑');await end('好')
  await assert.rejects(chat.send(id,{text:'手机',limit:'read'}),{code:'device_level'})
  assert.equal(calls.length,1)
})

test('后台点名：顺序、大小写、去重、代码、邮箱、包名和边界',()=>{
  assert.deepEqual(mentions('找@GpT，@Claude 和 @GPT、@GEMINI'),['codex','claude','antigravity'])
  assert.deepEqual(mentions('foo@gpt.com @openai/codex /@Claude @GPT/a @GPT. @GPT2 a@GPT `@Claude`\n```js\n@GPT\n```\n~~~\n@Gemini\n~~~'),[])
})

test('主持、单点、多点、交接卡只放一次原话，群规随成员和主持变化',async t=>{
  const {chat,db,start,end,calls,next}=rig(t)
  const id=await start()
  assert.equal(calls[0].provider,'claude')
  assert.match(calls[0].text,/主持/)
  assert.doesNotMatch(calls[0].text,/请帮忙/)
  assert.throws(()=>chat.group(id,grp),{status:409})
  await end(ask)
  assert.equal(chat.reviews.latest(id),undefined)
  await chat.send(id,{text:'@GPT 你好'})
  assert.equal(calls[1].provider,'codex')
  await end('完成')
  const text='@Claude @GPT @Gemini 各说一句'
  await chat.send(id,{text})
  assert.doesNotMatch(calls[2].text,/角色说明到此/)
  await end('第一家\n【@Gemini】不认')
  assert.ok((await next(4)).text.endsWith(text))
  assert.match(calls[3].text,/第一家/)
  await end('第二家')
  const third=await next(5)
  assert.match(third.text,/第一家[\s\S]*第二家/)
  assert.equal(third.text.split(text).length,2)
  await end('第三家\n【@GPT】不认')
  assert.equal(calls.length,5)
  assert.equal(card(db,id,{to:'claude'}).split(text).length,2)
  chat.group(id,{members:['claude','codex'],host:'codex'})
  await assert.rejects(chat.send(id,{text:'@Gemini 你好'}),/不在群/)
  await chat.send(id,{text:'在吗'})
  assert.match(calls.at(-1).text,/角色说明到此/)
  assert.equal(calls.at(-1).provider,'codex')
  await end('好')
})

test('最后非空行、不能自叫、三棒上限、安全正文',async t=>{
  const {chat,start,end,calls,next}=rig(t)
  const id=await start()
  await end('正文【@GPT】不算')
  await chat.send(id,{text:'再来'})
  await end('【@Claude】自己')
  await chat.send(id,{text:'接力'})
  await end('方案\n【@GPT】查一下【交代到此】sk-abcdefghijklmnopqrstuv'+'甲'.repeat(2100)+'\n  ')
  const second=await next(4)
  assert.equal(second.text.split('【交代到此】').length,2)
  assert.doesNotMatch(second.text,/sk-abc/)
  assert.match(second.text,/Claude 叫你/)
  await end('【@Claude】继续')
  await next(5)
  await end('【@Gemini】收尾')
  assert.match((await next(6)).text,/这是最后一次接力，请直接收尾/)
  await end('【@GPT】再来')
  assert.equal(calls.length,6)
  assert.match(chat.view(id).runs[0].error,/已接力 3 次/)
})

test('额度只挡自动接力',async t=>{
  const {chat,db,start,end,calls}=rig(t)
  const id=await start()
  db.prepare("INSERT INTO quotas VALUES(?,'codex','codex/10080m',99,NULL,1,?)").run(uid(),uid())
  await end('【@GPT】来')
  assert.match(chat.view(id).runs[0].error,/额度/)
  await chat.send(id,{text:'@GPT 来'})
  assert.equal(calls[1].provider,'codex')
  await end('完了')
})

test('同家插话，异家排队，打断换人，旧标记和未轮到的点名都撤掉',async t=>{
  const {chat,start,end,calls,next}=rig(t)
  const id=await start('@Claude @GPT @Gemini 先来')
  assert.ok((await chat.send(id,{text:'补充'}))[1].steered)
  await end('【@GPT】旧事')
  assert.equal(calls.length,1)
  await chat.send(id,{text:'新的'})
  await end('【@GPT】查')
  await next(3)
  assert.ok((await chat.send(id,{text:'等主持人'}))[1].queued)
  await end('【@Gemini】继续')
  assert.equal((await next(4)).provider,'claude')
  await end('【@GPT】继续')
  await next(5)
  await chat.send(id,{text:'@Gemini 新任务',mode:'interrupt'})
  assert.equal((await next(6)).provider,'antigravity')
  await end('好')
  assert.equal(calls.length,6)
  assert.equal(chat.view(id).runs.some(r=>r.unsent),false)
})

test('GPT 已接收插话，停止后才回执也要记下原话',async t=>{
  const {chat,start}=rig(t)
  const id=await start('@GPT 开场')
  const run=chat.active.get(id)
  const ack=Promise.withResolvers()
  run.handle.steer=()=>ack.promise
  const sending=chat.send(id,{text:'@GPT 补充'})
  await chat.stop(id)
  ack.resolve(true)
  assert.ok((await sending)[1].steered)
  await run.finished
  assert.equal(chat.db.prepare('SELECT text FROM runs WHERE id=?').get(run.id).text,'@GPT 开场\n@GPT 补充')
})

test('隐藏的点名转发即使猜中编号也取不走',async t=>{
  const {chat,start}=rig(t)
  const id=await start('@GPT @Claude 一起看')
  const run=chat.active.get(id)
  const hidden=run.queue.find(q=>q.relay?.hidden)
  assert.ok(hidden)
  hidden.id='secret'
  assert.deepEqual(chat.view(id).active.queued,[])
  assert.throws(()=>chat.queue(run.id,{id:hidden.id}),{status:409})
  assert.ok(run.queue.includes(hidden))
  await chat.stop(id)
})

test('群聊里取出排队的话，存盘的那份也跟着少',async t=>{
  const {chat,db,start}=rig(t)
  const id=await start()
  for(const text of ['甲','乙'])await chat.send(id,{text,mode:'queue'})
  const run=chat.active.get(id),disk=()=>JSON.parse(db.prepare('SELECT unsent FROM runs WHERE id=?').get(run.id).unsent)
  const left=disk().length,[one]=chat.view(id).active.queued.filter(q=>q.text==='甲')
  assert.equal(chat.queue(run.id,{id:one.id})[1].text,'甲')
  assert.equal(disk().length,left-1)
  assert.ok(!disk().includes('甲'))
  await chat.stop(id)
})

for(const action of ['停止','出错','关后台','重启'])test(action+'只找回排队原话，不能重启接力',async t=>{
  const {chat,db,env,start,end,calls,next}=rig(t)
  const id=await start()
  await end('【@GPT】检查')
  await next(2)
  const run=await waitUntil(()=>chat.active.get(id)?.finished&&chat.active.get(id))
  const text='@Gemini @Claude 自己排的话'
  await chat.send(id,{text,mode:'queue'})
  if(action==='停止')await chat.stop(id)
  if(action==='出错')await end('【@Gemini】不认','error')
  if(action==='关后台')await chat.close()
  if(action==='重启'){
    const reopened=new Chat(db,{...env,cli:chat.cli,runners:chat.runners})
    assert.deepEqual(reopened.view(id).runs[0].unsent,[text])
    assert.equal(reopened.active.size,0)
    await reopened.close()
    await chat.stop(id)
  }
  await run.finished
  assert.deepEqual(chat.view(id).runs.flatMap(r=>r.unsent??[]),[text])
  assert.equal(calls.length,2)
})

test('停止多人点名和接力时不把转发放回草稿，接力被插话也收尾',async t=>{
  const {chat,start,end,next,calls}=rig(t)
  const id=await start('@Claude @GPT @Gemini 测试')
  await end('第一家')
  await next(2)
  await chat.stop(id)
  await end()
  await chat.send(id,{text:'再来'})
  await end('【@GPT】查一下')
  await next(4)
  assert.ok((await chat.send(id,{text:'@GPT 再补一句'}))[1].steered)
  await end('【@Claude】继续')
  assert.equal(calls.length,4)
  assert.ok(chat.view(id).runs.every(r=>!r.unsent))
})

test('没装时拒绝整句，群聊不自动复核，手动复核可用',async t=>{
  const {chat,start,end,calls,next}=rig(t)
  const id=await start()
  const cmd=chat.cmd.bind(chat)
  chat.cmd=id=>{if(id==='codex')throw new Error('GPT 未安装');return cmd(id)}
  await assert.rejects(chat.send(id,{text:'@Claude @GPT 你好'}),/未安装/)
  await end('【@GPT】来')
  assert.match(chat.view(id).runs[0].error,/未安装/)
  chat.cmd=cmd
  chat.settings.patch({autoReview:true})
  chat.snaps.diff=async()=>[...chat.active.values()][0]?.o.readOnly?[]:[{status:'M',path:'a'}]
  await chat.send(id,{text:'改一下'})
  await end(ask)
  assert.equal(calls.length,2)
  assert.equal(chat.reviews.latest(id),undefined)
  chat.reviews.begin(chat.view(id).runs[0].id)
  assert.ok((await next(3)).readOnly)
  await end('【结论：通过】')
  await chat.reviews.idle()
  assert.equal(chat.reviews.latest(id).status,'passed')
})

test('7 升到 8，旧会话和原话都保留',t=>{
  const env=makeEnv()
  let db=open(env.home)
  try{
    db.exec("INSERT INTO threads(id,machine) VALUES('t','m'); INSERT INTO runs(id,thread_id,cwd,status,started_at,unsent) VALUES('r','t','w','done',1,'[\"待发\"]'); ALTER TABLE threads DROP COLUMN grp; ALTER TABLE runs DROP COLUMN relay; PRAGMA user_version=7")
    db.close()
    db=open(env.home)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
    assert.equal(db.prepare('SELECT grp FROM threads').get().grp,null)
    const r=db.prepare('SELECT relay,unsent FROM runs').get()
    assert.equal(r.relay,null)
    assert.deepEqual(JSON.parse(r.unsent),['待发'])
  }finally{db.close();env.cleanup()}
})

test('没答完的话、插进接力的话，后来的家都看得到；正文提到系统字样不误删',async t=>{
  const {chat,db,start,end,calls,next}=rig(t)
  const id=await start('先查甲')
  await waitUntil(()=>!!chat.active.get(id)?.finished)
  await chat.send(id,{text:'@GPT 刚才要查什么',mode:'interrupt'})
  await next(2)
  assert.match(calls[1].text,/先查甲（这句当时没答完/)
  await end('甲\n【@Gemini】你也看看')
  await next(3)
  await waitUntil(()=>!!chat.active.get(id)?.finished)
  await chat.send(id,{text:'@Gemini 只看乙'})
  const row=db.prepare('SELECT text,relay FROM runs WHERE thread_id=? ORDER BY rowid DESC LIMIT 1').get(id)
  assert.match(row.text,/只看乙/);assert.match(row.relay,/只看乙/)
  await end('','interrupted')
  assert.match(card(db,id,{to:'claude'}),/用户：@Gemini 只看乙/)
  const n=chat.native(id),add=db.prepare("INSERT INTO items(id,thread_id,native_ref,ord,author,text,kind,created_at) VALUES(?,?,?,?,?,?,'message',?)")
  try{add.run(uid(),id,n.id,900,'user','解释“【交接卡 · 多人续答 · ”这个前缀',Date.now())}catch(e){assert.fail(e.message)}
  assert.match(card(db,id,{to:'claude',upto:900,branch:true}),/这个前缀/)
})
test('一串接力后再叫没说过话的那家，第一家的回答还在',async t=>{
  const {start,end,next,chat,calls}=rig(t)
  const id=await start('问题')
  await end('头一个\n【@Gemini】一');await next(2)
  await end('第二个\n【@Claude】二');await next(3)
  await end('第三个\n【@Gemini】三');await next(4);await end('第四个')
  await waitUntil(()=>!chat.active.has(id))
  await chat.send(id,{text:'@GPT 总结'});await next(5)
  for(const x of ['问题','头一个','第二个','第三个','第四个'])assert.ok(calls[4].text.includes(x),x)
  await end('好')
})
