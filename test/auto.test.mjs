import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,writeFile,waitUntil} from './helper.mjs'
import {start} from '../server/main.mjs'
import {auto,tier,latestQuota,quotaUsed} from '../server/auto.mjs'
import {Chat} from '../server/chat.mjs'
import {open} from '../server/db.mjs'


test('额度取两窗口未过期的较高值，同一时间取后写的，Antigravity 按 Gemini 窗口读',t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  const add=db.prepare("INSERT INTO quotas VALUES(?,'antigravity','gemini/300m',?,0,1,?)")
  add.run('a',10,'a')
  add.run('b',20,'b')
  assert.equal(latestQuota(db,'antigravity','300m').used_pct,20)
  assert.equal(quotaUsed(db,'antigravity'),20)
  assert.equal(quotaUsed(db,'codex'),null)
  db.exec("INSERT INTO quotas VALUES('w','codex','codex/10080m',88,10,1,'w')")
  assert.equal(quotaUsed(db,'codex',9),88)
  db.exec("INSERT INTO quotas VALUES('h','codex','codex/300m',30,20,1,'h')")
  assert.equal(quotaUsed(db,'codex',9),88)
  assert.equal(quotaUsed(db,'codex',10),30)
  assert.equal(quotaUsed(db,'codex',20),null)
})

const features={difficulty:2.1,stakes:1,kindConfidence:1,difficultyConfidence:1}
const secret='sk-abcdefghijklmnopqrstuv1234567890'
const long='请帮我把这一段程序修改得更好读一些'
function isolate(t){
  const env=makeEnv(),saved={...process.env}
  process.env.MODEL_TRIAGE_ROUTER=path.join(env.root,'router.mjs')
  process.env.TYPESAFE_API_KEY='test-key-should-stay-local'
  t.after(()=>{
    for(const k of ['MODEL_TRIAGE_ROUTER','TYPESAFE_API_KEY']){
      if(saved[k]===undefined)delete process.env[k]
      else process.env[k]=saved[k]
    }
  })
  return env
}

test('Claude 缺少路由文件仍能按本地规则选档',async t=>{
  const env=isolate(t),db=open(env.home)
  delete process.env.TYPESAFE_API_KEY
  t.after(()=>{db.close();env.cleanup()})
  const chat={db,list:async()=>[{id:'sonnet'},{id:'opus'}],settings:{values:{lowQuota:80}}}
  const pick=await auto(chat,{provider:'claude',threadId:'x',text:'翻译'})
  assert.equal(pick.model,'sonnet')
  assert.match(pick.pick.reason,/本地/)
})

test('分类前遮住 JSON 密码里转义引号后的内容',async t=>{
  const env=isolate(t),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  let seen
  const chat={db,classify:text=>{seen=text;return features},list:async()=>[{id:'opus'}],settings:{values:{lowQuota:70}}}
  await auto(chat,{threadId:'t',provider:'claude',text:JSON.stringify({password:'abc"hiddenPart',note:'保留'})})
  assert.match(seen,/保留/)
  assert.doesNotMatch(seen,/hiddenPart/)
})

test('三家档位、低置信度和安全保底',async t=>{
  const c=opts=>tier('claude',{...features,...opts})
  assert.deepEqual([0.9,1,2,2.8,3.5].map(difficulty=>c({difficulty})).map(x=>[x.model,x.effort]),
    [['sonnet','low'],['sonnet','medium'],['opus','low'],['opus','high'],['opus','xhigh']])
  assert.equal(c({difficulty:4,kindConfidence:0.3}).effort,'low')
  assert.equal(c({difficulty:0,difficultyConfidence:0.1,stakes:1.6}).effort,'high')
  const env=isolate(t),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  writeFile(process.env.MODEL_TRIAGE_ROUTER,`
    export const ROUTES=[{model:'a',effort:'low'},{model:'b',effort:'high'}]
    export const GEMINI_ROUTES=[{model:'gemini-4-neon-high'}]
    export const triage=()=>ROUTES[1],geminiTier=()=>null
    export async function classifyWithJev(text,{key,timeout}){
      if(key!==process.env.TYPESAFE_API_KEY||timeout!==8)throw Error()
      return {difficulty:2,stakes:1}
    }
  `)
  const chat={db,list:async()=>[{id:'b'},{id:'gemini-4-neon-high'}],settings:{values:{lowQuota:70}}}
  const pick=provider=>auto(chat,{threadId:'x',text:long,provider})
  assert.equal((await pick('codex')).effort,'high')
  assert.equal((await pick('antigravity')).model,'gemini-4-neon-high')
  chat.list=async()=>[]
  assert.equal((await pick('codex')).model,null)
})

test('只升不降、短句不分类、额度优先但不破安全保底',async t=>{
  const env=isolate(t),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec("INSERT INTO threads(id,machine) VALUES('t','m'); INSERT INTO runs(id,thread_id,provider,cwd,status,model,effort,started_at) VALUES('r','t','claude','w','done','opus','high',1),('other','t','codex','w','done','b','low',2); INSERT INTO runs(id,thread_id,provider,cwd,status,model,effort,started_at,sent) VALUES('failed','t','claude','w','error','sonnet','low',3,0)")
  let calls=0
  const chat={db,classify:()=>{calls++;return features},list:async()=>[{id:'opus'}],settings:{values:{lowQuota:70}}}
  const pick=text=>auto(chat,{threadId:'t',provider:'claude',text})
  assert.equal((await pick('继续')).effort,'high')
  assert.equal(calls,0)
  assert.equal((await pick(long)).effort,'high')
  db.prepare("INSERT INTO quotas VALUES('q','claude','claude/300m',82,NULL,1,'q')").run()
  const lower=await pick(long)
  assert.equal(lower.effort,'low')
  assert.match(lower.pick.reason,/82%/)
  chat.classify=()=>({...features,stakes:1.6})
  assert.equal((await pick(long)).effort,'high')
  chat.classify=()=>features
  db.exec('UPDATE quotas SET resets_at=1')
  assert.equal((await pick(long)).effort,'high')
})

test('接着聊原应用里的会话：原来用 Opus 就不换成 Sonnet，原来用 Sonnet 照常按难度升',async t=>{
  const env=isolate(t),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec("INSERT INTO threads(id,machine) VALUES('t','m'); INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES('n','t','claude','app','x','m',2)")
  const use=(at,model)=>db.prepare("INSERT INTO usage(key,native_ref,at,model) VALUES(?,'n',?,?)").run('k'+at,at,model)
  let f={...features,difficulty:1}
  const chat={db,classify:()=>f,list:async()=>[{id:'opus'},{id:'sonnet'}],settings:{values:{lowQuota:70}}}
  const pick=async text=>{const {model,effort}=await auto(chat,{threadId:'t',provider:'claude',text});return model+' '+effort}
  assert.equal(await pick(long),'sonnet medium')
  use(1,'claude-opus-5-6')
  assert.equal(await pick(long),'opus low')
  assert.equal(await pick('继续'),'opus low')
  f={...features,difficulty:3}
  assert.equal(await pick(long),'opus high')
  use(2,'claude-sonnet-5-6')
  assert.equal(await pick(long),'opus high')
  f={...features,difficulty:1}
  assert.equal(await pick(long),'sonnet medium')
})

test('Claude 固定档：不看难度、不分类、额度紧也不换；别家照旧',async t=>{
  const env=isolate(t),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.prepare("INSERT INTO quotas VALUES('q','claude','claude/300m',95,NULL,1,'q')").run()
  const chat={db,classify:()=>{throw Error('不该分类')},list:async()=>[{id:'opus'}],settings:{values:{lowQuota:70,claudePick:'fixed'}}}
  const pick=()=>auto(chat,{threadId:'t',provider:'claude',text:long})
  const r=await pick()
  assert.deepEqual([r.model,r.effort],['opus','medium'])
  assert.match(r.pick.reason,/固定/)
  chat.list=async()=>[]
  assert.equal((await pick()).model,null)
})

test('自动轮次遮住密钥，排队到开跑时才判断，手选清空理由，分类失败也能发送',async t=>{
  const env=isolate(t),cwd=path.join(env.root,'work'),seen=[]
  fs.mkdirSync(cwd)
  const classify=text=>{
    seen.push(text)
    if(seen.length>1)throw Error(process.env.TYPESAFE_API_KEY)
    return features
  }
  const app=await start({...env,port:0,cli:{claude:[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),'claude']},classify})
  t.after(async()=>{await app.close();env.cleanup()})
  await fetch(app.url+'/api/settings',{method:'PATCH',headers:{'x-ai-hub':'1'},body:'{"claudePick":"auto"}'}) // 这里测的是按难度选
  const req=async(p,body)=>{
    const r=await fetch(app.url+'/api/'+p,{method:body?'POST':'GET',headers:{'x-ai-hub':'1'},body:JSON.stringify(body)})
    const data=await r.json()
    assert.ok(r.ok,JSON.stringify(data))
    return data
  }
  const {threadId}=await req('chats',{provider:'claude',cwd,auto:true,model:'?',text:'SLOW '+secret+' '+process.env.TYPESAFE_API_KEY})
  const base='threads/'+threadId+'/',view=()=>req(base+'run')
  assert.equal((await view()).active.model,'opus')
  await req(base+'send',{mode:'queue',text:long,model:'sonnet',effort:'medium'})
  await req(base+'send',{mode:'queue',text:long,auto:true})
  assert.equal(seen.length,1)
  await req(base+'send',{mode:'steer',text:'FINISH',auto:true})
  await waitUntil(async()=>{const v=await view();return !v.active&&v.runs.length===3})
  const {runs}=await view()
  assert.deepEqual(runs.map(r=>[r.model,r.pick!==null]),[['sonnet',true],['sonnet',false],['opus',true]])
  assert.ok(runs.every(r=>r.status==='done'))
  assert.equal(seen.length,2)
  for(const s of [secret,process.env.TYPESAFE_API_KEY]){
    assert.ok(!JSON.stringify(seen).includes(s))
    assert.ok(!JSON.stringify(runs).includes(s))
    assert.ok(!JSON.stringify(await req('settings')).includes(s))
  }
  assert.match(seen[0],/已遮住/)
})

test('Claude 菜单带版本号，取最近真用过的那版，没用过就不写',t=>{
  const env=isolate(t),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec("INSERT INTO threads(id,machine) VALUES('t','m'); INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES('n','t','claude','app','x','m',2)")
  const v=f=>Chat.prototype.version.call({db},f)
  for(const [at,m] of [[1,'claude-opus-5-5'],[2,'claude-opus-5-6'],[3,'claude-haiku-4-5-20251001'],[4,'claude-sonnet-6']])
    db.prepare("INSERT INTO usage(key,native_ref,at,model) VALUES(?,'n',?,?)").run('k'+at,at,m)
  assert.deepEqual(['opus','haiku','sonnet','fable'].map(v),[' 5.6',' 4.5',' 6',''])
})
