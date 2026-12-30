import { test, assert, agy, alive, until, ctx, ask, finish, cmdOf } from './fast-rpc-helper.mjs'

test('agy：只读接桌面会话时，预热和直接启动都用桌面数据目录',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{desktop:true});await finish(a)
  await agy.close()
  const o={desktop:true,readOnly:true,nativeId:a.id}
  await agy.warm({...o,cmd:cmdOf('agy',c),cwd:c.cwd})
  await finish(await ask('agy',c,o))
  await agy.close()
  await finish(await ask('agy',c,o))
  await agy.close()
  assert.deepEqual(c.events().filter(e=>e.ev==='start').slice(1).map(e=>e.args),[
    ['acp','--app-data-dir','antigravity'],['acp','--app-data-dir','antigravity']
  ])
})

test('agy：换会话在同一进程里 load / new，重放的历史不显示',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'a1'});await finish(a)
  const b=await ask('agy',c,{text:'b1'});await finish(b) // 空闲进程里新建另一个会话
  assert.equal(c.pids().length,1)
  assert.equal(c.count('session/new'),2)
  const a2=await ask('agy',c,{text:'a2',nativeId:a.id});await finish(a2) // 换回旧会话要 load，会先重放
  assert.equal(c.pids().length,1)
  assert.equal(c.count('session/load'),0,'进程里还记着 a，不用 load')
  await agy.close()
  const a3=await ask('agy',c,{text:'a3',nativeId:a.id});await finish(a3)
  assert.equal(c.count('session/load'),1)
  assert.doesNotMatch(a3.live.out,/REPLAY/);assert.match(a3.live.out,/a3/)
  const b3=await ask('agy',c,{text:'b3',nativeId:b.id});await finish(b3) // 同进程换到另一个已有会话：load 一次，重放也不显示
  assert.equal(c.count('session/load'),2);assert.equal(c.pids().length,2)
  assert.doesNotMatch(b3.live.out,/REPLAY/);assert.match(b3.live.out,/b3/)
})
test('agy：只读每一轮都 set_mode plan，可写不切；权限被拒后再问一次',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'r1',readOnly:true});await finish(a)
  const b=await ask('agy',c,{text:'r2',readOnly:true,nativeId:a.id});await finish(b)
  assert.equal(c.count('session/set_mode'),2)
  assert.ok(c.events().filter(e=>e.ev==='session/set_mode').every(e=>e.params.modeId==='plan'))
  const w=await ask('agy',c,{text:'w1'});await finish(w)
  assert.equal(c.count('session/set_mode'),2)
  const d=await ask('agy',c,{text:'DENY please',readOnly:true,nativeId:a.id})
  const r=await finish(d)
  assert.equal(r.status,'done');assert.match(d.live.out,/retry-ok/)
  assert.equal(c.pids().length,2,'只读一个、可写一个')
})
test('agy：model 只在变了时 set_model；set_model 失败就是启动失败',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'m1',model:'fast'});await finish(a)
  const b=await ask('agy',c,{text:'m2',model:'fast',nativeId:a.id});await finish(b)
  const d=await ask('agy',c,{text:'m3',model:'slow',nativeId:a.id});await finish(d)
  assert.deepEqual(c.events().filter(e=>e.ev==='session/set_model').map(e=>e.params.modelId),['fast','slow'])
  await assert.rejects(ask('agy',c,{text:'m4',model:'bad-model',nativeId:a.id}),/no such model/)
})
test('agy：warm 提前 list 一次（冷启动的活在这里做），带 nativeId 时顺便接会话',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'a'});await finish(a)
  await agy.close()
  await agy.warm({cmd:cmdOf('agy',c),cwd:c.cwd,nativeId:a.id})
  assert.equal(c.count('session/list'),1);assert.equal(c.count('session/load'),1)
  const b=await ask('agy',c,{text:'b',nativeId:a.id});assert.equal((await finish(b)).status,'done')
  assert.equal(c.count('session/load'),1,'warm 已经接过')
  assert.equal(c.pids().length,2)
  assert.doesNotMatch(b.live.out,/REPLAY/)
})
test('agy：folderOf 借空闲进程并缓存，找不到不缓存',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'a'});await finish(a)
  const cmd=cmdOf('agy',c)
  let proc
  const f=await agy.folderOf(cmd,a.id,false,p=>{proc=p})
  assert.equal(f,c.cwd)
  assert.equal(c.pids().length,1,'借了空闲进程，没有另起')
  assert.equal(typeof proc.kill,'function');await proc.exited
  assert.equal(await agy.folderOf(cmd,a.id,false,()=>{}),c.cwd)
  assert.equal(c.count('session/list'),1,'第二次走缓存')
  assert.equal(await agy.folderOf(cmd,'nope',false,()=>{}),null)
  assert.equal(await agy.folderOf(cmd,'nope',false,()=>{}),null)
  assert.equal(c.count('session/list'),3,'null 不缓存')
  const b=await ask('agy',c,{text:'b',nativeId:a.id});assert.equal((await finish(b)).status,'done') // 借完还回去
  assert.equal(c.pids().length,1)
  await agy.close()
  assert.equal(await agy.folderOf(cmd,'other',false,()=>{}),null,'没有空闲进程时自己起一个，用完退出')
  await until(()=>c.pids().every(p=>!alive(p)),'临时进程退出')
})
test('agy：steer 不支持',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'a'});await finish(a)
  assert.equal(a.h.steer('x'),false)
})
