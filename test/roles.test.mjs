import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,waitUntil} from './helper.mjs'
import {open,uid} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {roleOf,roleName,Settings} from '../server/settings.mjs'
import {newRole,roleError,mergeCustom,preview,roleTitles,settings} from '../web/settings.js'

function rig(t){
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
  chat.settings.patch({customRoles:[sample]})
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
  return {chat,cwd,end,calls,next}
}

const sample={id:'c_1234abcz',name:'看稿',provider:'',model:'',effort:'',prompt:'只看这一篇',readOnly:true,off:false}

test('删除还在排队时点撤销，恢复删除前另一窗口写入的说明',()=>{
  const removal={id:sample.id,remove:true}
  const undo={id:sample.id,undo:sample,removal}
  const latest={...sample,prompt:'另一窗口刚保存的说明'}
  removal.previous=latest
  const deleted=mergeCustom([latest],removal)
  assert.deepEqual(preview(deleted,[{customChange:undo}],{}).customRoles,[latest])
})
const {id:role}=sample
test('角色字段、名称、数量和默认值',t=>{
  const env=makeEnv()
  t.after(()=>env.cleanup())
  const store=new Settings(env.home),{roles}=store.values
  assert.deepEqual(store.values.customRoles,[])
  assert.deepEqual(roles,settings.roles)
  for(const r of Object.values(roles))assert.deepEqual([r.provider,r.model,r.effort],['','',''])
  const patch=customRoles=>store.patch({customRoles})
  for(const change of [{id:'c_a'},{id:'c_ABCDEFGH'},{id:3},{off:1},{readOnly:null},{prompt:5},{prompt:'x'.repeat(2001)},
    {other:1},{provider:'unknown'},{model:'abc'},{effort:'high'},{name:null},{provider:'codex',model:'x y'}])
    assert.equal(patch([{...sample,...change}]),null)
  const {off,...partial}=sample
  for(const bad of [false,{},[partial],[sample,sample]])assert.equal(patch(bad),null)
  for(const name of [' ','拍板','普通','无','群规','同题对比','a\nb','a\rb','字'.repeat(13),...'【】:：·/@']){
    assert.ok(roleError(name,[]),name)
    assert.equal(patch([{...sample,name}]),null,name)
  }
  const many=Array.from({length:201},(_,n)=>({...sample,id:'c_'+String(n).padStart(8,'0'),name:'R'+n,off:n>=30}))
  assert.equal(patch(many),null)
  assert.equal(patch(many.slice(0,31).map(r=>({...r,off:false}))),null)
  assert.equal(patch([many[0],{...sample,name:' r0 '}]),null)
  assert.ok(patch(many.slice(0,200)))
  const full={...sample,name:'  ABC  ',prompt:'字'.repeat(2000)}
  assert.ok(patch([full]))
  assert.equal(new Settings(env.home).values.customRoles[0].name,'ABC')
  assert.ok(patch([{...sample,off:true,provider:'codex',model:'m'}, {...sample,id:'c_abcd1234'}]))
  assert.equal(roleOf(store.values,role),undefined)
  assert.equal(roleName(store.values,role),sample.name)
  assert.equal(store.values.customRoles[0].prompt,'')
  assert.equal(store.values.customRoles[0].provider,'')
  assert.ok(store.patch({customRoles:null}))
  assert.deepEqual(store.values.customRoles,[])
})

test('两个窗口的改动按编号合并，失败不串到下一笔，软删除能撤销',()=>{
  const add=newRole([sample],sample.name,'说明')
  assert.match(add.id,/^c_[a-z0-9]{8}$/)
  assert.equal(add.name,sample.name+'2')
  assert.ok(roleError('abc',[{...add,name:'ABC'}]))
  const list=mergeCustom([sample],{id:add.id,add}).customRoles
  const latest=mergeCustom(list,{id:role,change:{prompt:'另一个窗口'}})
  const change={customChange:{id:add.id,change:{name:'新名字'}}}
  const data=preview(latest,[change],{})
  assert.equal(data.customRoles[0].prompt,'另一个窗口')
  assert.equal(data.customRoles[1].name,'新名字')
  assert.equal(data.customRoles[1].prompt,'说明')
  const removed=mergeCustom(list,{id:role,remove:true})
  assert.equal(removed.customRoles[1].prompt,'')
  const undo=mergeCustom(removed.customRoles,{id:role,undo:sample})
  assert.deepEqual(undo.customRoles[1],sample)
  assert.deepEqual(mergeCustom([],{id:add.id,change:{prompt:'失败之后'}}).customRoles,[])
  const old=settings.customRoles
  try{
    settings.customRoles=removed.customRoles
    assert.equal(roleTitles()[role],undefined)
    assert.equal(roleTitles(true)[role],sample.name)
  }finally{settings.customRoles=old}
})

test('不指定 AI 时按请求选，续聊、预热、插话、排队和分支都只读',async t=>{
  const {chat,cwd,calls,end,next}=rig(t)
  const warm=[]
  chat.runners.codex.warm=o=>warm.push(o)
  const id=(await chat.create({cwd,role,provider:'codex',text:'一'}))[1].threadId
  assert.equal(calls[0].provider,'codex')
  assert.ok(calls[0].readOnly)
  assert.match(calls[0].text,/看稿/)
  assert.ok((await chat.send(id,{text:'中途补充'}))[1].steered)
  await chat.send(id,{mode:'queue',text:'排队'})
  await end('好')
  assert.ok((await next(2)).readOnly)
  await end('好')
  await chat.warm(id,{role})
  assert.ok(warm.length>=2&&warm.every(o=>o.readOnly))
  await chat.send(id,{text:'换家',provider:'claude',role})
  assert.equal(calls[2].provider,'claude')
  assert.ok(calls[2].readOnly)
  await end('好')
  await chat.branch(id,{text:'分支',provider:'codex',role})
  assert.ok(calls[3].readOnly)
  await end('好')
  await chat.create({cwd,role:'do',text:'默认'})
  assert.equal(calls[4].provider,chat.members()[0])
  await end('好')
})

test('排队后删掉角色，出队撤销说明；旧会话带着旧编号仍能发',async t=>{
  const {chat,cwd,calls,end,next}=rig(t)
  const id=(await chat.create({cwd,role,text:'一',provider:'codex'}))[1].threadId
  await end('好')
  const other=(await chat.branch(id,{text:'另一边',role,provider:'claude'}))[1].threadId
  await end('好')
  await chat.send(id,{text:'继续'})
  await chat.send(id,{mode:'queue',text:'下一句'})
  chat.settings.patch({customRoles:[{...sample,off:true}]})
  await end('好')
  assert.equal((await next(4)).role,null)
  assert.match(calls[3].text,/角色 · 无/)
  await end('好')
  await chat.send(other,{text:'继续',role})
  assert.equal(calls[4].role,null)
  await end('好')
  await assert.rejects(chat.create({text:'新开',cwd,role,provider:'codex'}),/未找到该角色/)
  await assert.rejects(chat.send(id,{text:'指定',role}),/未找到该角色/)
})

test('请自定义角色自动找另一家，只读回答，删掉后仍按原名发回',async t=>{
  const {chat,cwd,calls,end,next}=rig(t)
  chat.settings.patch({delegate:true,customRoles:[{...sample,readOnly:false}]})
  await chat.create({text:'原话',cwd,provider:'claude'})
  assert.match(calls[0].text,/看稿/)
  await end('【请帮忙：看稿】哪个更好？')
  const helper=await next(2)
  assert.notEqual(helper.provider,'claude')
  assert.ok(helper.readOnly)
  assert.match(helper.text,/只看这一篇/)
  chat.settings.patch({customRoles:[{...sample,off:true}]})
  await end('左边')
  assert.match((await next(3)).text,/看稿】/)
  await end('好')
})

test('还在存快照时角色被改成只读，这一轮就按只读启动',async t=>{
  const {chat,cwd,calls,end}=rig(t)
  chat.settings.patch({customRoles:[{...sample,readOnly:false}]})
  const gate=Promise.withResolvers()
  chat.snaps.take=()=>gate.promise
  const made=chat.create({cwd,role,provider:'codex',text:'一'})
  await waitUntil(()=>chat.active.size===1)
  chat.settings.patch({customRoles:[sample]})
  gate.resolve(uid())
  await made
  assert.equal(calls[0].readOnly,true)
  await end('好')
})
