import { test, assert, codex, agy, mods, until, ctx, ask, finish, cmdOf } from './fast-rpc-helper.mjs'

for(const kind of ['codex','agy'])test(kind+'：预热还没好就发话，直接接手，不另开进程',async()=>{
  const c=ctx(),w=mods[kind].warm({cmd:cmdOf(kind,c),cwd:c.cwd})
  await until(()=>c.pids().length,'预热的进程起来')
  const a=await ask(kind,c,{text:'a'});assert.equal((await finish(a)).status,'done')
  await w
  assert.equal(c.pids().length,1)
  const b=await ask(kind,c,{text:'b',nativeId:a.id});assert.equal((await finish(b)).status,'done')
  assert.equal(c.pids().length,1)
})
