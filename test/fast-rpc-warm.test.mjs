import { test, assert, codex, agy, mods, until, ctx, ask, finish, cmdOf } from './fast-rpc-helper.mjs'

import {Chat} from '../server/chat.mjs'

test('计划模式预热和发送都按只读启动，Claude 走自己的计划模式',async()=>{
  const seen=[]
  for(const provider of ['codex','antigravity','claude']){
    const chat=Object.assign(Object.create(Chat.prototype),{
      active:new Map(),native:()=>({provider,cwd:'p'}),reason:()=>null,forRole:b=>b,settings:{values:{customRoles:[]}},
      permission:()=> 'plan',compares:{idOf:()=>null},cwdOf:async()=> 'p',cmd:()=>[],warmUp:(o,m,e,readOnly)=>seen.push(!!readOnly)
    })
    await chat.warm('a',{})
  }
  assert.deepEqual(seen,[true,true,false])
})

for(const kind of ['codex','agy'])test(kind+'：右侧栏有无分进程，换钥匙复用预热',async()=>{
  const c=ctx(),panel={name:'hub',url:'http://localhost/',auth:'a'}
  const a=await ask(kind,c,{text:'a'})
  await finish(a)
  await mods[kind].warm({cmd:cmdOf(kind,c),cwd:c.cwd,panel})
  const b=await ask(kind,c,{nativeId:a.id,panel:{...panel,auth:'b'}})
  assert.equal((await finish(b)).status,'done')
  assert.equal(c.pids().length,2)
})

for(const kind of ['codex','agy'])test(kind+'：预热还没好就发话，直接接手，不另开进程',async()=>{
  const c=ctx(),w=mods[kind].warm({cmd:cmdOf(kind,c),cwd:c.cwd})
  await until(()=>c.pids().length,'预热的进程起来')
  const a=await ask(kind,c,{text:'a'});assert.equal((await finish(a)).status,'done')
  await w
  assert.equal(c.pids().length,1)
  const b=await ask(kind,c,{text:'b',nativeId:a.id});assert.equal((await finish(b)).status,'done')
  assert.equal(c.pids().length,1)
})
