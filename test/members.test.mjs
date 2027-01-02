import {visibleRole,optionalInstalls} from '../web/settings.js'
import {find} from '../server/cli.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,waitUntil,startApp} from './helper.mjs'
import {open,uid} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
const ask='【请帮忙：军师】哪条路？'
function rig(t,missing=['antigravity']){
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
  for(const id of missing)chat.cli[id]=null
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  chat.list=async()=>[]
  chat.snaps.take=async()=>uid()
  chat.snaps.diff=async()=>[]
  chat.snaps.patch=async()=>''
  assert.equal(chat.settings.values.delegate,false)
  chat.settings.patch({delegate:true})
  const start=async(text='做完',provider='claude')=>(await chat.create({text,cwd,provider}))[1].threadId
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
  return {chat,cwd,start,end,calls,next}
}

const all=['claude','codex','antigravity']
test('web roles and optional installs',()=>{
  const original={provider:'codex',model:'example',effort:'high',prompt:'review',readOnly:true}
  assert.deepEqual(visibleRole(original,['antigravity']),{...original,provider:'antigravity',model:'',effort:''})
  assert.equal(visibleRole(original,all),original)
  const missing={id:'claude',state:'bad',loggedIn:null},login={id:'codex',state:'bad',version:'1',loggedIn:false}
  const items=[missing,login,{id:'git',state:'bad'}]
  assert.equal(optionalInstalls(items,all).size,0)
  const installed={id:'antigravity',state:'warn',version:'2',loggedIn:null}
  assert.equal(optionalInstalls([...items,installed],all).size,0)
  assert.deepEqual([...optionalInstalls([...items,{...installed,loggedIn:true}],all)],[missing])
})
test('members and effective roles',async t=>{
  const {chat}=rig(t)
  assert.deepEqual(chat.members(),all.slice(0,2))
  assert.throws(()=>chat.cmd('antigravity'),{code:'no_cli'})
  chat.settings.values.roles.advise.provider='antigravity'
  const saved=structuredClone(chat.settings.values.roles)
  assert.deepEqual(chat.role('advise'),{...saved.advise,provider:'claude',model:'',effort:''})
  chat.cli.antigravity=['fake']
  await chat.options()
  assert.deepEqual(chat.role('advise'),saved.advise)
  assert.deepEqual(chat.settings.values.roles,saved)
  chat.cli={claude:null,codex:null,antigravity:null}
  assert.deepEqual(chat.members(true),all)
})

test('AI_HUB_ONLY filters PATH',t=>{
  const env=makeEnv(),before={...process.env}
  t.after(()=>{process.env=before;env.cleanup()})
  const exe=path.join(env.root,process.platform==='win32'?'codex.exe':'codex')
  fs.writeFileSync(exe,'',{mode:0o755})
  process.env.PATH=env.root
  process.env.AI_HUB_ONLY='claude'
  assert.equal(find('codex'),undefined)
  process.env.AI_HUB_ONLY='claude, codex'
  assert.deepEqual(find('codex'),[exe])
})

test('quotas, options and fresh health',async t=>{
  const env=makeEnv(),fake=[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),'claude']
  const cli={claude:fake,codex:null,antigravity:null,git:null}
  const app=await startApp(env,{cli})
  t.after(async()=>{await app.close();env.cleanup()})
  const get=async path=>(await app.req({path,headers:{'x-ai-hub':'1'}})).json()
  const q=await get('/api/quotas')
  assert.ok(Array.isArray(q.quotas))
  assert.deepEqual(q.members,['claude'])
  assert.deepEqual((await get('/api/options')).members,['claude'])
  cli.claude=null
  await get('/api/health?fresh=1')
  assert.deepEqual((await get('/api/quotas')).members,all)
})

test('one member runs a missing role without delegation or automatic review',async t=>{
  const {chat,cwd,calls,end}=rig(t,['codex','antigravity'])
  chat.settings.patch({autoReview:true})
  chat.snaps.diff=async()=>[{status:'M',path:'a'}]
  Object.assign(chat.settings.values.roles.do,{provider:'codex',model:'gpt-6.2-sol',effort:'medium'})
  const saved=structuredClone(chat.settings.values.roles.do)
  const [, {threadId}]=await chat.create({text:'go',cwd,provider:'codex',role:'do',model:saved.model,effort:saved.effort})
  const call=calls[0]
  assert.equal(call.provider,'claude')
  assert.equal(call.model,null)
  assert.equal(call.effort,null)
  assert.ok(call.text.includes(saved.prompt))
  assert.equal(chat.active.get(threadId).canAsk,false)
  assert.doesNotMatch(call.text,/【请帮忙：/)
  await end(ask)
  await chat.reviews.idle()
  assert.equal(chat.reviews.latest(threadId),undefined)
  assert.deepEqual(chat.settings.values.roles.do,saved)
})

test('missing default helper chooses another member',async t=>{
  const {start,end,next}=rig(t)
  await start()
  await end(ask)
  const helper=await next(2)
  assert.equal(helper.provider,'codex')
  assert.equal(helper.readOnly,true)
  await end('','error')
})

test('missing custom helper keeps the material private',async t=>{
  const {chat,start,end,calls}=rig(t)
  const roles=structuredClone(chat.settings.values.roles)
  roles.decide.provider='antigravity'
  chat.settings.patch({roles})
  const id=await start()
  await end('【请帮忙：拍板】选哪条？')
  await chat.reviews.idle()
  assert.match(chat.reviews.latest(id).note,/未安装/)
  assert.equal(calls.length,1)
})

