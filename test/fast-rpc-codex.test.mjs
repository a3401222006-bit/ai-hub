import { test, assert, fs, path, codex, home, n, sleep, alive, until, ctx, ask, finish, cmdOf } from './fast-rpc-helper.mjs'

test('codex：会话没载入的新进程换会话要重新 resume，已载入别的会话的进程不被拿去换会话',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'a'});await finish(a)
  const b=await ask('codex',c,{text:'b'});await finish(b) // 新会话：不能借 a 的进程（会让 a 一直占着写入权）
  assert.equal(c.pids().length,2)
  const a2=await ask('codex',c,{text:'a2',nativeId:a.id});await finish(a2)
  assert.equal(c.pids().length,2,'各回各的进程')
  assert.equal(c.count('thread/resume'),0)
})
test('codex：桌面版开着同一会话的原报错保留；放不开写入权的进程不留',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'a'});await finish(a)
  await codex.close()
  fs.writeFileSync(path.join(c.dir,'writer'),'')
  process.env.FAKE_WRITER=path.join(c.dir,'writer')
  try{
    await assert.rejects(ask('codex',c,{text:'b',nativeId:a.id}),e=>e.code==='open_elsewhere'&&e.status===409&&/ChatGPT 应用/.test(e.message))
    await until(()=>c.pids().every(p=>!alive(p)),'进程退出')
  }finally{delete process.env.FAKE_WRITER}
})
test('codex：release 关掉占着这个会话的空闲进程；正在跑的等这一轮完了再关',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'a'});await finish(a)
  const pid=c.pids()[0]
  codex.release({nativeId:a.id})
  await until(()=>!alive(pid),'空闲进程被放开')
  const b=await ask('codex',c,{text:'SLOW'})
  codex.release({nativeId:b.id})
  await sleep(150)
  const pid2=c.pids()[1]
  assert.ok(alive(pid2),'正在跑的不动')
  b.h.stop();await finish(b)
  await until(()=>!alive(pid2),'这一轮完了就关')
})
test('codex：只读问完接着可写，先放开占着这个会话的只读进程',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'a',readOnly:true});await finish(a)
  const old=c.events().filter(e=>e.ev==='start').at(-1).pid
  assert.ok(alive(old))
  const b=await ask('codex',c,{text:'b',nativeId:a.id})
  assert.equal(alive(old),false)
  await finish(b)
})
test('codex：同一会话迟到的旧轮开始和结束不能打断本轮',async()=>{
  const a=await ask('codex',ctx(),{text:'LATE_START'})
  assert.equal((await finish(a)).status,'done')
  assert.match(a.live.out,/LATE_START/)
})

test('codex：复用时 turn/start 回包前的旧轮通知不能串进来',async()=>{
  const c=ctx()
  const a=await ask('codex',c)
  await finish(a)
  const b=await ask('codex',c,{nativeId:a.id,text:'EARLY_OLD'})
  assert.equal((await finish(b)).status,'done')
  assert.doesNotMatch(b.live.out,/旧回答/)
  assert.match(b.live.out,/EARLY_OLD/)
})

test('codex：插话 steer 走当前这一轮',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'SLOW'})
  await until(()=>a.live.out.includes('slow'),'开始输出')
  assert.equal(await a.h.steer('more'),true)
  await until(()=>a.live.out.includes('steered:more'),'插话到达')
  a.h.stop();await finish(a)
  assert.equal(await a.h.steer('late'),false)
})
test('codex：只读的 mcp list 按 cmd+cwd 缓存，配置文件改过作废，列不出来不缓存也不启动',async()=>{
  const c=ctx()
  const ro=async(cwd=c.cwd,text='r')=>{const x=await ask('codex',c,{text,readOnly:true,cwd});await finish(x);return x}
  await ro();await codex.close()
  await ro();await codex.close()
  assert.equal(c.count('mcp-list'),1,'第二次用缓存')
  const cfg=path.join(home,'.codex','config.toml')
  fs.writeFileSync(cfg,'# changed\n')
  await ro();await codex.close()
  assert.equal(c.count('mcp-list'),2,'配置改过要重列')
  const other=path.join(c.dir,'work2');fs.mkdirSync(other)
  process.env.FAKE_MCP_FAIL=path.join(c.dir,'fail');fs.writeFileSync(process.env.FAKE_MCP_FAIL,'')
  try{
    await assert.rejects(ro(other))
    await assert.rejects(ro(other),'列不出来仍然不启动')
    assert.equal(c.count('mcp-list'),4,'失败的不缓存')
    assert.equal(c.pids().length,3,'失败时没有启动 app-server')
  }finally{fs.rmSync(process.env.FAKE_MCP_FAIL);delete process.env.FAKE_MCP_FAIL}
  await ro(other)
  assert.equal(c.count('mcp-list'),5)
})
test('codex：models 借空闲进程，不另起',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'a'});await finish(a)
  const l=await codex.models(cmdOf('codex',c))
  assert.deepEqual(l,[{id:'gpt-x',name:'GPT X',efforts:['low']}])
  assert.equal(c.pids().length,1)
  assert.equal(c.count('model/list'),1)
  const b=await ask('codex',c,{text:'b',nativeId:a.id});assert.equal((await finish(b)).status,'done')
  assert.equal(c.pids().length,1,'借完还回去，会话照样接着用')
})
test('codex：同一进程上一轮失败（turn failed）不再复用',async()=>{
  const c=ctx()
  const a=await ask('codex',c,{text:'FAIL'})
  const r=await finish(a);assert.equal(r.status,'error');assert.match(r.error,/fake fail/)
  await until(()=>!alive(c.pids()[0]),'失败的进程退出')
})
