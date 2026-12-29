import { work, test, assert, fs, randomUUID, claude, fileOf, cmd, starts, logs, alive, until, turn } from './fast-claude-helper.mjs'

test('空闲上限：最多留 max 个，超了关最旧的；空闲超时自己退',async()=>{
  claude.LIMITS.max=2
  const ids=[]
  for(const t of ['a','b','c']){const r=await turn({text:t});await r.handle.done;ids.push(r.id)}
  const pids=starts().map(s=>s.pid)
  assert.ok(await until(()=>!alive(pids[0])))
  assert.ok(alive(pids[1])&&alive(pids[2]))
  claude.LIMITS.idleMs=150
  const r=await turn({text:'d'});await r.handle.done
  assert.ok(await until(()=>!alive(starts().at(-1).pid)),'空闲超时没退')
})
test('warm：提前 --resume 起好，不发话；随后复用；启动后 touch 文件不算被改过',async()=>{
  const id=randomUUID();fs.writeFileSync(fileOf(id),'{"s":1}\n')
  await claude.warm({cmd,cwd:work,nativeId:id})
  await until(()=>starts().length)
  assert.equal(starts().length,1);assert.ok(starts()[0].args.includes('--resume'))
  assert.equal(logs('user').length,0)
  await new Promise(r=>setTimeout(r,400)) // 假命令行 150ms 后 touch
  const b=await turn({text:'问',nativeId:id});assert.equal((await b.handle.done).status,'done')
  assert.equal(starts().length,1)
  await claude.warm({cmd,cwd:work,nativeId:id}) // 已有就不重复起
  assert.equal(starts().length,1)
  await (await turn({text:'再问',nativeId:id})).handle.done
  assert.equal(starts().length,1)
})
test('warm：备好的进程没了，再点开会重新备',async()=>{
  const id=randomUUID();fs.writeFileSync(fileOf(id),'{"s":1}\n')
  await claude.warm({cmd,cwd:work,nativeId:id})
  assert.ok(await until(()=>starts().length===1)) // 等它真起来再收，不然来不及记
  await claude.release({nativeId:id})
  await claude.warm({cmd,cwd:work,nativeId:id})
  assert.ok(await until(()=>starts().length===2))
})
test('release 放开占用；close 返回时进程都退了',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const pid=starts()[0].pid
  claude.release({nativeId:a.id})
  assert.ok(await until(()=>!alive(pid)))
  const b=await turn({text:'二'});await b.handle.done
  const c=await turn({text:'HOLD'});await until(()=>c.blocks.length) // 一个忙、一个空闲
  const pids=starts().map(s=>s.pid)
  await claude.close()
  assert.ok(pids.every(p=>!alive(p)))
})
test('一个会话的停止/kill 不误伤别的会话的进程',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const b=await turn({text:'HOLD'});await until(()=>b.blocks.length)
  b.handle.kill()
  assert.equal((await b.handle.done).status,'error')
  assert.ok(alive(starts()[0].pid))
  await (await turn({text:'二',nativeId:a.id})).handle.done
  assert.equal(starts().length,2)
})
test('猜下一句：答完后才来也收得到，复用的进程交给当轮，没开就不握手',async()=>{
  const got=[]
  const a=await turn({text:'一',suggest:true,onSuggest:t=>got.push(['a',t])});assert.equal((await a.handle.done).status,'done')
  assert.ok(await until(()=>got.length===1))
  const b=await turn({text:'二',nativeId:a.id,suggest:true,onSuggest:t=>got.push(['b',t])});await b.handle.done
  assert.ok(await until(()=>got.length===2))
  assert.deepEqual(got,[['a','接着问 一'],['b','接着问 二']])
  assert.equal(starts().length,1)
  const c=await turn({text:'三'});await c.handle.done
  assert.equal(logs('ctl').filter(x=>x.s==='initialize').length,1)
})
