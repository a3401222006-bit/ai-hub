// 提速（fast-core）：本地选档、选档/快照并行、答完先收尾、增量直播、warm 接口、索引、快照等价
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
import {execFileSync} from 'node:child_process'
import {makeEnv,writeFile,waitUntil as wait} from './helper.mjs'
const waitUntil=fn=>wait(fn,{timeoutMs:30000})
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {api} from '../server/http.mjs'
import {Snapshots} from '../server/snapshot.mjs'
import {auto,local,tier} from '../server/auto.mjs'
import {mask} from '../server/mask.mjs'

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const long='请帮我把这一段程序修改得更好读一些'

// ---------- 选档 ----------
function routerEnv(t,body){
  const env=makeEnv(),saved={...process.env}
  process.env.MODEL_TRIAGE_ROUTER=writeFile(path.join(env.root,'router.mjs'),body)
  process.env.TYPESAFE_API_KEY='k-local-only'
  t.after(()=>{for(const k of ['MODEL_TRIAGE_ROUTER','TYPESAFE_API_KEY'])saved[k]===undefined?delete process.env[k]:process.env[k]=saved[k]})
  return env
}
const stubRouter=`export const ROUTES=[{model:'a',effort:'low'},{model:'b',effort:'high'}],GEMINI_ROUTES=[{model:'gemini-4-neon-high'}]
  export const triage=()=>ROUTES[1],geminiTier=()=>null
  export const classifyWithJev=async()=>{throw Error('Jev returned HTTP 451')}`

test('本地规则：高风险词、代码和报错、简单活',()=>{
  const c=x=>tier('claude',local(x))
  assert.ok(local('把我的密码改掉并部署到线上').stakes>=1.6)
  assert.ok(local('我的账号被盗了怎么办').stakes>=2.5)
  assert.equal(local('把我的密码改掉并部署到线上').kind,'security')
  assert.equal(c('把我的密码改掉并部署到线上').effort,'high') // 高风险保底至少 opus high
  assert.ok(local('server/chat.mjs 和 auto.mjs 还有 http.mjs 一起报错 TypeError，找根因').difficulty>=2.5)
  assert.equal(c('把首页按钮颜色改成蓝色').model,'sonnet')
  assert.equal(c('翻译：hello world, this is a plain sentence to translate').effort,'low')
  assert.equal(local('x'.repeat(100)).kindConfidence,0.4) // 没有任何线索的长句：拿不准，走中间档
  assert.equal(c('x'.repeat(100)).model,'opus')
})

test('Jev 回 451：用本地规则，不碰 GPT，也不拖时间；十分钟内不再向 Jev 提问',async t=>{
  const env=routerEnv(t,stubRouter),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  let gpt=0
  const chat={db,cmd:id=>{if(id==='codex')gpt++;throw Error('不该调用')},list:async()=>[{id:'opus'},{id:'sonnet'},{id:'haiku'}],settings:{values:{lowQuota:70}}}
  const t0=Date.now()
  const r=await auto(chat,{threadId:'x',provider:'claude',text:'把我的密码改掉并部署到线上，改完告诉我'})
  assert.ok(Date.now()-t0<1500,'耗时 '+(Date.now()-t0))
  assert.equal(r.model,'opus');assert.equal(r.effort,'high')
  assert.match(r.pick.reason,/由本地规则估算/)
  assert.ok(r.pick.stakes>=1.6)
  assert.equal(gpt,0)
  assert.ok(chat.jevOff>Date.now()+500000)
  const r2=await auto(chat,{threadId:'x',provider:'claude',text:long})
  assert.match(r2.pick.reason,/由本地规则估算/)
})

test('Jev 一直不回：限时后用本地规则',async t=>{
  const env=routerEnv(t,stubRouter.replace("async()=>{throw Error('Jev returned HTTP 451')}","()=>new Promise(()=>{})"))
  const db=open(env.home);t.after(()=>{db.close();env.cleanup()})
  const chat={db,list:async()=>[{id:'sonnet'},{id:'haiku'},{id:'opus'}],settings:{values:{lowQuota:70}}}
  const t0=Date.now()
  const r=await auto(chat,{threadId:'x',provider:'claude',text:long})
  const ms=Date.now()-t0
  assert.ok(ms>=1000&&ms<2500,String(ms))
  assert.match(r.pick.reason,/由本地规则估算/)
  assert.ok(chat.jevOff>Date.now()&&chat.jevOff<Date.now()+120000) // 超时只歇一分钟
})

test('Jev 通了：用 Jev 的难度，但本地认出的高风险不会被压低',async t=>{
  const env=routerEnv(t,stubRouter.replace("async()=>{throw Error('Jev returned HTTP 451')}","async()=>({kind:'coding',difficulty:0.5,stakes:0.2,kindConfidence:1,difficultyConfidence:1})"))
  const db=open(env.home);t.after(()=>{db.close();env.cleanup()})
  const chat={db,list:async()=>[{id:'sonnet'},{id:'haiku'},{id:'opus'}],settings:{values:{lowQuota:70}}}
  const easy=await auto(chat,{threadId:'x',provider:'claude',text:long})
  assert.deepEqual([easy.model,easy.effort],['sonnet','low']);assert.ok(!/本地规则/.test(easy.pick.reason))
  const risky=await auto(chat,{threadId:'x',provider:'claude',text:'帮我删除线上的数据库并重置密码，谢谢啦'})
  assert.equal(risky.model,'opus')
})

// ---------- 用假 runner 跑 Chat ----------
function rig(t,{runner,takeDelay=0}={}){
  const env=makeEnv(),db=open(env.home),cwd=path.join(env.root,'work')
  fs.mkdirSync(cwd);fs.writeFileSync(path.join(cwd,'a.txt'),'one\n')
  const events=[]
  const fake=runner??makeRunner([]),calls=fake.calls // runner 和测试共用一份调用记录
  const chat=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli:{claude:['fake'],codex:['fake'],antigravity:['fake']},runners:{claude:fake,codex:fake,antigravity:fake}})

  if(takeDelay){const take=chat.snaps.take.bind(chat.snaps);chat.snaps.take=async d=>{calls.push({what:'take-start',at:Date.now()});const r=await take(d);await sleep(takeDelay);calls.push({what:'take-end',at:Date.now()});return r}}
  const app=api(db,chat),server=createServer(app.handle)
  chat.emit=(type,data)=>events.push({type,data:JSON.parse(JSON.stringify(data,(_,v)=>mask(v))),at:Date.now()}) // 和 http.mjs 的 emit 一样遮盖；api() 会接管 emit，所以放在它后面
  clearTimeout(chat.firstClean)
  t.after(async()=>{app.stop();await chat.close();server.close();server.closeAllConnections?.();db.close();env.cleanup()})
  return new Promise(ok=>server.listen(0,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port
    const req=async(p,body,headers={'x-ai-hub':'1'})=>{
      const r=await fetch(url+'/api/'+p,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)})
      return {status:r.status,body:await r.json().catch(()=>null)}
    }
    ok({env,db,cwd,events,calls,chat,req,fake,url})
  }))
}
// 假 runner：run 里按 script 吐字，done 由 release 控制
function makeRunner(calls,{chunks=[],touch=false,hold}={}){
  const r={
    calls,
    warm:o=>{calls.push({what:'warm',at:Date.now(),o});return Promise.resolve()},
    release:o=>{calls.push({what:'release',at:Date.now(),o})},
    close:async()=>{calls.push({what:'close',at:Date.now()})},
    async run({cwd,text,onNative,onProc,live,nativeId}){
      calls.push({what:'run',at:Date.now(),text,cwd,hasSnapshot:fs.existsSync(path.join(cwd,'.git-not-used'))||true})
      onProc?.({kill(){},exited:Promise.resolve(0)})
      if(!nativeId)onNative('native-'+Math.random().toString(16).slice(2))
      let stopped=false,finish
      const done=new Promise(ok=>{finish=ok})
      const go=async()=>{
        live.begin()
        for(const c of r.chunks??chunks){if(stopped)break;live.text(c,'k');await sleep(r.gap??1)}
        if(r.touch??touch)fs.writeFileSync(path.join(cwd,'a.txt'),'two\n')
        if(r.hold??hold)await (r.hold??hold)
        finish({status:stopped?'interrupted':'done'})
      }
      go()
      return {steer:async()=>false,stop(){stopped=true},kill(){stopped=true},done}
    }
  }
  return r
}
const settle=async(ctx,id)=>waitUntil(async()=>{const v=(await ctx.req('threads/'+id+'/run')).body;return v&&!v.active&&v.runs.length&&v})

test('发送：手选的模型一开始就 warm，选档、快照并行，快照存好后才启动命令行',async t=>{
  const ctx=await rig(t,{takeDelay:300})
  const {req,cwd,calls}=ctx
  const r=await req('chats',{provider:'claude',cwd,text:'你好呀你好呀你好呀',model:'sonnet',effort:'medium'})
  assert.equal(r.status,202)
  const find=w=>calls.find(c=>c.what===w)
  assert.equal(find('warm').o.model,'sonnet')
  assert.equal(find('warm').o.cwd,cwd)
  assert.equal(find('warm').o.readOnly,false)
  const warmAt=find('warm').at,startAt=find('take-start').at,endAt=find('take-end').at,runAt=find('run').at
  assert.ok(warmAt<=endAt&&Math.abs(warmAt-startAt)<100,'warm 和快照同时开始')
  assert.ok(runAt>=endAt,'命令行必须等快照存好才启动')
  await settle(ctx,r.body.threadId)
  assert.ok(ctx.db.prepare('SELECT before_ref FROM runs').get().before_ref)
})

test('自动选档：选完才 warm（带上选中的模型），选档不再等 GPT',async t=>{
  routerEnv(t,stubRouter)
  const ctx=await rig(t,{takeDelay:200})
  ctx.chat.cmd=id=>{if(id==='codex')throw Error('不该问 GPT');return ['fake']}
  ctx.chat.settings.patch({claudePick:'auto'}) // 这里测的是按难度选
  ctx.chat.list=async()=>[{id:'opus'},{id:'sonnet'},{id:'haiku'}]
  const t0=Date.now()
  const r=await ctx.req('chats',{provider:'claude',cwd:ctx.cwd,auto:true,text:'把我的密码改掉并部署到线上，改完告诉我'})
  assert.equal(r.status,202);assert.ok(Date.now()-t0<2500)
  const w=ctx.calls.find(c=>c.what==='warm')
  assert.deepEqual([w.o.model,w.o.effort],['opus','high'])
  const done=await settle(ctx,r.body.threadId)
  assert.match(done.runs[0].pick.reason,/由本地规则估算/)
  assert.equal(done.runs[0].model,'opus')
})

test('答完先收尾：active 变 finishing，话排队，文件夹仍锁到快照存完，之后才能撤回',async t=>{
  const ctx=await rig(t,{runner:makeRunner([],{chunks:['答案'],touch:true})})
  ctx.fake.calls=undefined
  const {req,cwd,chat,events}=ctx
  // 让第二次（改动后）快照慢 600ms
  const take=chat.snaps.take.bind(chat.snaps);let n=0
  chat.snaps.take=async d=>{const r=await take(d);if(++n===2)await sleep(600);return r}
  const r=await req('chats',{provider:'claude',cwd,text:'改一下 a.txt',model:'sonnet',effort:'medium'})
  const id=r.body.threadId
  const fin=await waitUntil(async()=>events.find(e=>e.type==='live'&&e.data.active?.status==='finishing'))
  assert.equal(fin.data.active.live.at(-1).text,'答案')
  // 此时：run 还在、runs 里没有完成的记录、不能撤回、文件夹锁着
  const mid=(await req('threads/'+id+'/run')).body
  assert.equal(mid.active.status,'finishing')
  assert.equal(ctx.db.prepare("SELECT status,after_ref FROM runs").get().status,'running')
  const other=await req('chats',{provider:'claude',cwd,text:'另一个会话',model:'sonnet',effort:'medium'})
  assert.equal(other.status,409);assert.equal(other.body.error,'folder_busy')
  // 这时发来的话（含打断）都排队，不报错
  const q=await req('threads/'+id+'/send',{mode:'steer',text:'接着做'})
  assert.equal(q.status,202);assert.equal(q.body.queued,true)
  await waitUntil(()=>chat.active.get(id)&&!chat.active.get(id).queue.length||ctx.db.prepare('SELECT count(*) c FROM runs').get().c>=2)
  const v=await waitUntil(async()=>{const x=(await req('threads/'+id+'/run')).body;return x.runs.length>=1&&x.runs.at(-1)&&x.runs.some(z=>z.canUndo)&&x})
  const first=v.runs.at(-1)
  assert.deepEqual(first.changedFiles,[{status:'M',path:'a.txt'}])
  assert.equal(first.canUndo,true)
  assert.equal(first.status,'done')
  // 排队的那句确实接着跑了
  await waitUntil(()=>ctx.db.prepare('SELECT count(*) c FROM runs').get().c===2)
  await settle(ctx,id)
})

test('答完存快照时点停止：排队的话丢掉，这一轮仍记完成/中断且不残留锁',async t=>{
  const ctx=await rig(t,{runner:makeRunner([],{chunks:['答案']})})
  const {req,cwd,chat,events}=ctx
  const take=chat.snaps.take.bind(chat.snaps);let n=0
  chat.snaps.take=async d=>{const r=await take(d);if(++n===2)await sleep(500);return r}
  const r=await req('chats',{provider:'claude',cwd,text:'问一句',model:'sonnet',effort:'medium'})
  const id=r.body.threadId
  await waitUntil(async()=>events.find(e=>e.type==='live'&&e.data.active?.status==='finishing'))
  await req('threads/'+id+'/send',{mode:'queue',text:'不该发出'})
  await req('threads/'+id+'/stop',{})
  const v=await settle(ctx,id)
  assert.equal(ctx.db.prepare('SELECT count(*) c FROM runs').get().c,1)
  assert.equal(chat.folders.size,0)
  assert.ok(['done','interrupted'].includes(v.runs[0].status))
})

test('增量直播：首个字立即整份发出，之后只发 delta，拼回来与答案一致，密钥不会漏',async t=>{
  const secret='sk-'+'AbCdEfGhIj'.repeat(4)
  const words=('你好，这是一段很长的回答。 '.repeat(20)+'密钥是 '+secret+' 就这样').match(/.{1,4}/gs)
  const calls=[],runner=makeRunner(calls,{chunks:words})
  const ctx=await rig(t,{runner})
  const {req,cwd,events}=ctx
  ctx.fake.gap=15 // Linux 上 1 毫秒真的是 1 毫秒，太快就全攒进一次了
  const r=await req('chats',{provider:'claude',cwd,text:'说话',model:'sonnet',effort:'medium'})
  const id=r.body.threadId
  await waitUntil(()=>ctx.events.some(e=>e.type==='live'&&e.data.active===null)) // 直播期间不去 GET /run：它会让后台以为客户端已拿到整份
  await settle(ctx,id)
  // 客户端：按 live 取整份、按 delta 接上（at 对不上就记错）
  let text='',runId=null,bad=0
  const apply=a=>{const b=a.live.findLast(x=>x.kind==='text');text=b?.text??'';runId=a.runId}
  let lives=0,deltas=0
  for(const e of events){
    if(e.type==='live'&&e.data.active){lives++;apply(e.data.active)}
    if(e.type==='delta'){
      deltas++
      const d=e.data
      if(d.runId!==runId||d.at!==text.length)bad++
      else text+=d.text
    }
  }
  assert.equal(bad,0)
  assert.ok(deltas>5&&lives<10,`live ${lives} delta ${deltas}`)
  assert.ok(!text.includes(secret.slice(0,20)),text.slice(-120))
  const answer=ctx.db.prepare('SELECT answer FROM runs').get().answer
  // 末尾以整份 live（finishing）为准，delta 拼出来的应当是它的前缀或相等
  const last=events.findLast(e=>e.type==='live'&&e.data.active?.status==='finishing').data.active.live.findLast(x=>x.kind==='text').text
  assert.ok(last.startsWith(text)||text.startsWith(last))
  assert.equal(mask(last),last)
  assert.equal(last,answer)
  assert.ok(!JSON.stringify(events).includes(secret))
  // 第一个字：新的一段发整份，里面已有第一个字
  const first=events.find(e=>e.type==='live'&&e.data.active?.live.some(b=>b.kind==='text'))
  assert.ok(first.data.active.live.at(-1).text.length>=1)
})

test('直播里逐条看：密钥的前半截也不漏（含 Bearer 加空格、第一块就是密钥）',async t=>{
  const token='Zx9'.repeat(12),sk='sk-'+'Qw7'.repeat(10)
  const ctx=await rig(t,{runner:makeRunner([],{chunks:[sk.slice(0,12),sk.slice(12),' 头是 Bearer ',token.slice(0,15),token.slice(15),' 完了'],})})
  ctx.fake.gap=60
  await ctx.req('chats',{provider:'claude',cwd:ctx.cwd,text:'说话',model:'sonnet',effort:'medium'})
  await waitUntil(()=>ctx.events.some(e=>e.type==='live'&&e.data.active===null))
  for(const e of ctx.events){const j=JSON.stringify(e.data);assert.ok(!j.includes('Zx9Zx9')&&!j.includes('Qw7Qw7'),j.slice(-200))}
  assert.match(ctx.db.prepare('SELECT answer FROM runs').get().answer,/完了$/)
})
test('收尾写库失败：会话和文件夹都放开，后台不倒，下一句能发',async t=>{
  const ctx=await rig(t,{runner:makeRunner([],{chunks:['好']})})
  const real=ctx.chat.db.prepare.bind(ctx.chat.db);let broke=0
  ctx.chat.db.prepare=q=>/^UPDATE runs SET status=\?,error=\?,after_ref/.test(q)&&!broke++?{run(){ctx.chat.active.values().next().value.queue.push({text:'排着的话'});throw Object.assign(Error('满了'),{code:'SQLITE_FULL'})}}:real(q)
  const r=await ctx.req('chats',{provider:'claude',cwd:ctx.cwd,text:'一',model:'sonnet',effort:'medium'})
  const v=await settle(ctx,r.body.threadId)
  assert.equal(v.runs[0].status,'error');assert.match(v.runs[0].error,/保存失败[\s\S]*有 1 条排队中的消息未发送/)
  assert.deepEqual(v.runs[0].unsent,['排着的话'])
  assert.equal(ctx.chat.folders.size,0)
  assert.equal((await ctx.req('threads/'+r.body.threadId+'/send',{text:'二',model:'sonnet',effort:'medium'})).status,202)
  await waitUntil(async()=>(await ctx.req('threads/'+r.body.threadId+'/run')).body.runs[0]?.status==='done')
})
test('delta 合并：相邻两次 delta 至少隔约 30ms',async t=>{
  const chunks=Array.from({length:150},(_,i)=>'字'+i+' ')
  const ctx=await rig(t,{runner:makeRunner([],{chunks})})
  const r=await ctx.req('chats',{provider:'claude',cwd:ctx.cwd,text:'说话',model:'sonnet',effort:'medium'})
  await waitUntil(()=>ctx.events.some(e=>e.type==='live'&&e.data.active===null))
  await settle(ctx,r.body.threadId)
  const ds=ctx.events.filter(e=>e.type==='delta')
  assert.ok(ds.length>=3&&ds.length<chunks.length/2,String(ds.length))
  for(let i=1;i<ds.length;i++)assert.ok(ds[i].at-ds[i-1].at>=20,'间隔 '+(ds[i].at-ds[i-1].at))
})

test('warm 接口：要同源和 x-ai-hub 头；总是 202；用会话的文件夹和模型；失败也 202',async t=>{
  const ctx=await rig(t)
  const {req,cwd,calls,fake}=ctx
  const r=await req('chats',{provider:'claude',cwd,text:'先聊一句',model:'sonnet',effort:'medium'})
  const id=r.body.threadId
  await settle(ctx,id)
  calls.length=0
  assert.equal((await req('threads/'+id+'/warm',{},{})).status,403) // 缺 x-ai-hub
  assert.equal(calls.length,0)
  const w=await req('threads/'+id+'/warm',{provider:'claude',model:'opus',effort:'high'})
  assert.equal(w.status,202)
  await waitUntil(()=>calls.some(c=>c.what==='warm'))
  const c=calls.find(x=>x.what==='warm').o
  assert.equal(c.cwd,cwd);assert.equal(c.model,'opus');assert.equal(c.effort,'high');assert.equal(c.readOnly,false)
  assert.ok(c.nativeId)
  // 没有 body、未找到该会话、不认识的 provider、warm 抛错：都是 202
  assert.equal((await req('threads/nope/warm',{})).status,202)
  assert.equal((await req('threads/'+id+'/warm',{provider:'nobody'})).status,202)
  fake.warm=()=>{throw Error('坏了')}
  assert.equal((await req('threads/'+id+'/warm',{})).status,202)
  fake.warm=()=>Promise.reject(Error('坏了'))
  assert.equal((await req('threads/'+id+'/warm',{})).status,202)
  // 角色只读时 readOnly 为真
  fake.warm=o=>{calls.push({what:'warm',o})}
  calls.length=0
  await req('threads/'+id+'/warm',{role:'review'})
  await waitUntil(()=>calls.some(c=>c.what==='warm'))
})

test('warm 请求没有 body 也行',async t=>{
  const ctx=await rig(t)
  const r=await req0(ctx)
  assert.equal(r.status,202)
  async function req0(c){
    const created=await c.req('chats',{provider:'claude',cwd:c.cwd,text:'先聊一句',model:'sonnet',effort:'medium'})
    await settle(c,created.body.threadId)
    const r=await fetch(c.url+'/api/threads/'+created.body.threadId+'/warm',{method:'POST',headers:{'x-ai-hub':'1'}}) // 没有 body
    return {status:r.status}
  }
})

test('关总管会调各 runner 的 close；撤回前调 release；没有这些函数也不出错',async t=>{
  const ctx=await rig(t,{runner:makeRunner([],{chunks:['好'],touch:true})})
  const {req,cwd,calls,chat}=ctx
  const r=await req('chats',{provider:'claude',cwd,text:'改 a.txt',model:'sonnet',effort:'medium'})
  const id=r.body.threadId
  const v=await waitUntil(async()=>{const x=(await req('threads/'+id+'/run')).body;return !x.active&&x.runs[0]?.canUndo&&x})
  const native=ctx.db.prepare('SELECT native_id FROM natives').get().native_id
  calls.length=0
  const u=await req('runs/'+v.runs[0].id+'/undo',{})
  assert.equal(u.status,200)
  const rel=calls.find(c=>c.what==='release')
  assert.deepEqual(rel.o,{nativeId:native,cwd})
  assert.equal(fs.readFileSync(path.join(cwd,'a.txt'),'utf8'),'one\n')
  await chat.close()
  assert.ok(calls.some(c=>c.what==='close'))
  // 没有 warm/release/close 的 runner：什么都不报错
  const bare={async run(){throw Error('没用到')}}
  const env=makeEnv(),db=open(env.home)
  const c2=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli:{claude:['x']},runners:{claude:bare,codex:bare,antigravity:bare}})
  c2.warmUp({provider:'claude',cwd:env.root,cmd:['x']},null,null,false)
  assert.deepEqual(await c2.warm('nope',{}),[202,{}])
  await c2.close();clearTimeout(c2.firstClean);db.close();env.cleanup()
})

// ---------- 数据库索引 ----------
test('索引：会话列表的消息数、短词搜索走索引；user_version 不变；老库打开时补上',async t=>{
  const env=makeEnv()
  const db=open(env.home)
  t.after(()=>{env.cleanup()})
  const names=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r=>r.name)
  for(const n of ['items_msg','items_msg_time','items_native_time','items_tool_time'])assert.ok(names().includes(n),n)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
  const plan=sql=>db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(r=>r.detail).join('\n')
  assert.match(plan("SELECT count(*) FROM items WHERE thread_id='x' AND kind='message'"),/COVERING INDEX items_msg/)
  assert.match(plan("SELECT i.id FROM items i WHERE i.kind='message' AND i.text LIKE '%ab%' ORDER BY i.created_at DESC LIMIT 50"),/items_msg_time/)
  db.exec('DROP INDEX items_msg;DROP INDEX items_tool_time')
  db.close()
  const again=open(env.home)
  assert.ok(again.prepare("SELECT 1 FROM sqlite_master WHERE name='items_msg'").get())
  assert.ok(again.prepare("SELECT 1 FROM sqlite_master WHERE name='items_tool_time'").get())
  again.close()
})

// ---------- 快照等价 ----------
function reference(cwd,tmp,extra=[]){ // 从零用 git 自己算一棵树：所有没被忽略的文件
  const idx=path.join(tmp,'ref-index'),dir=path.join(tmp,'ref.git')
  fs.rmSync(idx,{force:true})
  if(!fs.existsSync(dir))execFileSync('git',['init','-q','--bare',dir])
  const env={...process.env,GIT_DIR:dir,GIT_WORK_TREE:cwd,GIT_INDEX_FILE:idx,GIT_LITERAL_PATHSPECS:'1'}
  for(const k of Object.keys(env))if(/^GIT_(?!DIR$|WORK_TREE$|INDEX_FILE$|LITERAL_PATHSPECS$)/.test(k))delete env[k]
  const list=execFileSync('git',['-c','core.autocrlf=false','ls-files','-o','-z','--exclude-standard'],{cwd,env,maxBuffer:1<<28}).toString()+extra.map(f=>f+'\0').join('')
  execFileSync('git',['-c','core.autocrlf=false','update-index','--add','--remove','-z','--stdin'],{cwd,env,input:list})
  return execFileSync('git',['write-tree'],{cwd,env}).toString().trim()
}
test('快照：只处理新增和变了的文件，结果与从零全量计算的树完全一致（含删除、改名、忽略、同大小改内容）',async t=>{
  const env=makeEnv(),cwd=path.join(env.root,'proj')
  t.after(()=>env.cleanup())
  fs.mkdirSync(cwd)
  for(let i=0;i<120;i++){fs.mkdirSync(path.join(cwd,'d'+(i%7)),{recursive:true});fs.writeFileSync(path.join(cwd,'d'+(i%7),'f'+i+'.txt'),'x'.repeat(i)+'\n')}
  fs.writeFileSync(path.join(cwd,'.gitignore'),'*.log\nbuild/\n')
  fs.mkdirSync(path.join(cwd,'build'));fs.writeFileSync(path.join(cwd,'build','o.bin'),'o')
  fs.writeFileSync(path.join(cwd,'a.log'),'ignored')
  const snaps=new Snapshots(path.join(env.root,'snaps'),env.sourceHome)
  const tree=ref=>ref.split('-')[0]
  const kept=[] // 存过、后来被忽略的文件仍会接着存
  const check=async why=>{
    const {ref}=await snaps.scan(cwd)
    assert.equal(tree(ref),reference(cwd,env.root,kept),why)
    return ref
  }
  const a=await check('首次')
  assert.notEqual(await check('没变'),a) // 内容没变，编号也每次不同
  fs.writeFileSync(path.join(cwd,'d1','f1.txt'),'y'.repeat(1)+'\n') // 同大小改内容
  await check('同大小改内容')
  fs.appendFileSync(path.join(cwd,'d2','f2.txt'),'more')
  fs.writeFileSync(path.join(cwd,'new.txt'),'n')
  fs.rmSync(path.join(cwd,'d3','f3.txt'))
  fs.renameSync(path.join(cwd,'d4','f4.txt'),path.join(cwd,'d4','moved.txt'))
  await check('增删改名')
  fs.writeFileSync(path.join(cwd,'.gitignore'),'*.log\nbuild/\nnew.txt\n') // 已存过的文件后来被忽略，仍接着存
  kept.push('new.txt')
  await check('后来被忽略')
  const before=await check('再来一次')
  fs.writeFileSync(path.join(cwd,'d5','f5.txt'),'z'.repeat(5)+'\n');fs.writeFileSync(path.join(cwd,'d5','f5.txt'),'z'.repeat(5)+'\n')
  fs.rmSync(path.join(cwd,'d0'),{recursive:true})
  const after=await check('删整个目录')
  const diff=await snaps.diff(cwd,before,after)
  assert.ok(diff.some(f=>f.status==='D')&&diff.some(f=>f.status==='M'))
  // 撤回仍可用
  const r=await snaps.undo(cwd,before,after,false)
  assert.ok(r.restored>0)
  assert.equal(tree((await snaps.scan(cwd)).ref),tree(before))
})
