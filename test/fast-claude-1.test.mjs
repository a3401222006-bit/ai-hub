import { work, test, assert, fs, claude, fileOf, cmd, starts, logs, alive, until, turn } from './fast-claude-helper.mjs'

test('迟到的建议跨轮丢弃，上一轮没出建议也只少一次，仍复用',async()=>{
  const got=[]
  let nativeId
  const send=async text=>{
    const r=await turn({text,nativeId,suggest:true,onSuggest:t=>got.push([text,t])})
    nativeId=r.id
    assert.equal((await r.handle.done).status,'done')
  }
  await send('NONE');await send('SECOND')
  assert.ok(await until(()=>got.length===1))
  await send('NONE');await send('PAIR')
  assert.ok(await until(()=>got.length===2))
  await send('NONE');await send('only');await send('last')
  assert.ok(await until(()=>got.some(([t])=>t==='last')))
  assert.deepEqual(got,[['SECOND','接着问 SECOND'],['PAIR','new'],['last','接着问 last']])
  assert.equal(starts().length,1)
})
test('建议开关改变时重新握手，预热与发送复用同一配置',async()=>{
  const a=await turn({text:'a',suggest:true});await a.handle.done
  const nativeId=a.id
  await claude.warm({cmd,cwd:work,nativeId,suggest:false})
  await (await turn({text:'b',nativeId,suggest:false})).handle.done
  await (await turn({text:'c',nativeId,suggest:true})).handle.done
  assert.equal(starts().length,3)
  assert.equal(logs('ctl').filter(x=>x.s==='initialize').length,2)
})

test('多轮：第二、三句复用同一个进程，不再启动',async()=>{
  const a=await turn({text:'一'});assert.equal((await a.handle.done).status,'done')
  const t0=Date.now()
  const b=await turn({text:'二',nativeId:a.id});assert.equal((await b.handle.done).status,'done')
  const c=await turn({text:'三',nativeId:a.id});assert.equal((await c.handle.done).status,'done')
  assert.equal(starts().length,1)
  assert.deepEqual(logs('user').map(x=>x.text),['一','二','三'])
  assert.deepEqual(b.blocks,['echo:二'])
  assert.ok(Date.now()-t0<1000,'无插话时 done 不该等宽限')
})
test('会话文件被别处写过：不复用，--resume 起新进程，老的退出',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const old=starts()[0].pid
  fs.appendFileSync(fileOf(a.id),'{"外部":1}\n')
  const b=await turn({text:'二',nativeId:a.id});assert.equal((await b.handle.done).status,'done')
  assert.equal(starts().length,2)
  assert.ok(starts()[1].args.includes('--resume')&&starts()[1].args.includes(a.id))
  assert.ok(await until(()=>!alive(old)))
})
test('查上下文时别处追加了对话，下一句重新恢复会话',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const opts={cmd,cwd:work,nativeId:a.id}
  assert.equal((await claude.inspectContext(opts))?.totalTokens,42)
  const b=await turn({...opts,text:'二'})
  assert.equal((await b.handle.done).status,'done')
  assert.equal(starts().length,2)
  assert.ok(starts()[1].args.includes('--resume'))
})
test('只改 mtime 也算被改过',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const t=new Date(Date.now()+5000);fs.utimesSync(fileOf(a.id),t,t)
  await (await turn({text:'二',nativeId:a.id})).handle.done
  assert.equal(starts().length,2)
})
test('插话：轮中插话并入同一轮，只有一个 result',async()=>{
  const a=await turn({text:'HOLD'})
  await until(()=>a.blocks.length)
  assert.equal(a.handle.steer('补充 FINISH'),true)
  assert.equal((await a.handle.done).status,'done')
  assert.ok(a.blocks.join('').includes('[steer:补充 FINISH]'))
  const b=await turn({text:'下一句',nativeId:a.id});await b.handle.done
  assert.deepEqual(b.blocks,['echo:下一句']) // 没有串进上一轮的尾巴
  assert.equal(starts().length,2) // 插过话的进程不留：分不清后面还有没有它的回答
})
test('插话被 CLI 单独开成第二轮：done 要等到第二个 result，回答不漏、不算到下一轮',async()=>{
  const a=await turn({text:'HOLD'})
  await until(()=>a.blocks.length)
  assert.equal(a.handle.steer('SPLIT FINISH'),true)
  const r=await a.handle.done
  assert.equal(r.status,'done')
  assert.ok(a.blocks.join('').includes('second-turn'),'第二轮的回答要在这一轮里')
  const b=await turn({text:'下一句',nativeId:a.id});await b.handle.done
  assert.deepEqual(b.blocks,['echo:下一句'])
  assert.equal(starts().length,2) // 插过话的进程不留：分不清后面还有没有它的回答
})
test('立即发送：打断手上这一步，插进来的话在同一轮里答；没插过话不动',async()=>{
  const a=await turn({text:'HOLD'})
  await until(()=>a.blocks.length)
  assert.equal(a.handle.hurry(),false)
  a.handle.steer('LATER')
  assert.equal(a.handle.hurry(),true)
  assert.equal(a.handle.hurry(),false) // 连点不会再打断一次
  assert.equal((await a.handle.done).status,'done')
  assert.ok(a.blocks.join('').includes('read-now'))
  const b=await turn({text:'HOLD'})
  await until(()=>b.blocks.length)
  b.handle.steer('已经读过了');b.handle.hurry()
  assert.equal((await b.handle.done).status,'interrupted')
})
