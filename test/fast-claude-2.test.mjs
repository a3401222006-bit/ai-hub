import { fake, work, test, assert, claude, cmd, starts, until, turn } from './fast-claude-helper.mjs'

test('result 之后 steer 返回 false',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  assert.equal(a.handle.steer('晚了'),false)
})
test('停止：interrupt 后进程正常给 result 就留着复用，下一句能答',async()=>{
  const a=await turn({text:'HOLD'});await until(()=>a.blocks.length)
  a.handle.stop()
  assert.equal((await a.handle.done).status,'interrupted')
  const b=await turn({text:'接着',nativeId:a.id});assert.equal((await b.handle.done).status,'done')
  assert.deepEqual(b.blocks,['echo:接着'])
  assert.equal(starts().length,1)
})
test('停了又停：旧的那次停止不会在期限后杀掉下一轮',async()=>{
  claude.LIMITS.stopMs=600
  const a=await turn({text:'HOLD'});await until(()=>a.blocks.length)
  a.handle.stop();a.handle.stop()
  assert.equal((await a.handle.done).status,'interrupted')
  const b=await turn({text:'HOLD',nativeId:a.id});await until(()=>b.blocks.length)
  a.handle.stop()
  await new Promise(r=>setTimeout(r,900))
  assert.equal(starts().length,1);b.handle.stop()
  assert.equal((await b.handle.done).status,'interrupted')
})
test('备到一半就关：不留进程',async()=>{
  const a=await turn({text:'一'});await a.handle.done;await claude.close()
  const w=claude.warm({cmd:[process.execPath,fake],cwd:work,nativeId:a.id})
  await claude.close();await w
  assert.ok(await until(()=>starts().every(x=>{try{process.kill(x.pid,0);return false}catch{return true}})),"有残留进程")
})
test('停止：不响应就在期限后 kill，下一句起新进程',async()=>{
  process.env.FAKEC_NOINTR='1';claude.LIMITS.stopMs=300
  const a=await turn({text:'HOLD'});await until(()=>a.blocks.length)
  const t=Date.now();a.handle.stop()
  assert.equal((await a.handle.done).status,'interrupted')
  assert.ok(Date.now()-t<2000)
  delete process.env.FAKEC_NOINTR
  const b=await turn({text:'接着',nativeId:a.id});assert.equal((await b.handle.done).status,'done')
  assert.equal(starts().length,2)
})
