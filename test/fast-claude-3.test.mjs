import { fake, work, test, assert, fs, path, root, cmd, starts, logs, alive, until, turn } from './fast-claude-helper.mjs'

test('空闲时进程被外部杀掉：下一句自动换新进程',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  process.kill(starts()[0].pid)
  await until(()=>!alive(starts()[0].pid))
  const b=await turn({text:'二',nativeId:a.id});assert.equal((await b.handle.done).status,'done')
  assert.equal(starts().length,2)
})
test('复用的进程收到话就死、没出声：换新进程重发，不报错',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const b=await turn({text:'DIEONCE',nativeId:a.id});const r=await b.handle.done
  assert.equal(r.status,'done')
  assert.deepEqual(b.blocks,['echo:DIEONCE'])
  assert.equal(starts().length,2)
})
test('重发沿用已读的图片，临时文件消失也能答完',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const pic=path.join(root,'pic.png')
  fs.rmSync(path.join(root,'died'),{force:true})
  fs.writeFileSync(pic,'abc')
  let count=0
  const b=await turn({text:'DIEONCE',nativeId:a.id,images:[{path:pic,type:'image/png'}],
    repair:async()=>'补回',onProc(){if(++count===2)fs.unlinkSync(pic)}})
  assert.equal((await b.handle.done).status,'done')
  assert.equal(b.blocks[0],'echo:补回DIEONCE')
})
test('重开后又死：只重来一次就报错，不会一直重启',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const b=await turn({text:'DIEALWAYS',nativeId:a.id})
  assert.equal((await b.handle.done).status,'error')
  assert.equal(starts().length,2)
})
test('重开的空当里点停止：不重发，马上结束',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  let b;const seen=new Promise(ok=>{let n=0;turn({text:'DIEALWAYS',nativeId:a.id,onProc(p){if(++n===1)p.exited.then(()=>ok())}}).then(x=>b=x)})
  await seen;b.handle.stop()
  assert.equal((await b.handle.done).status,'interrupted')
  assert.equal(logs('user').filter(x=>x.text==='DIEALWAYS').length,1)
  assert.ok(await until(()=>starts().every(x=>!alive(x.pid))))
})
test('只读与可写不共用',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  const w=starts()[0].pid
  const b=await turn({text:'读',nativeId:a.id,readOnly:true});await b.handle.done
  assert.equal(starts().length,2)
  assert.ok(starts()[1].args.includes('Read,Grep,Glob')&&!starts()[1].args.includes('bypassPermissions'))
  assert.ok(await until(()=>!alive(w)),'同一会话的旧进程要关掉')
  const c=await turn({text:'写',nativeId:a.id});await c.handle.done
  assert.equal(starts().length,3)
  assert.ok(starts()[2].args.includes('bypassPermissions'))
  const d=await turn({text:'又读',nativeId:a.id,readOnly:true});await d.handle.done
  assert.equal(starts().length,4)
})
test('cmd、cwd 不同不复用',async()=>{
  const a=await turn({text:'一'});await a.handle.done
  await (await turn({text:'二',nativeId:a.id,cmd:[process.execPath,fake,'--extra']})).handle.done
  assert.equal(starts().length,2)
})
test('等换模型回执时别处追加了对话，用新模型重新恢复会话',async()=>{
  process.env.FAKEC_APPEND='1'
  const a=await turn({text:'一',model:'m1'});await a.handle.done
  const b=await turn({text:'二',nativeId:a.id,model:'m2'})
  assert.equal((await b.handle.done).status,'done')
  assert.equal(starts().length,2)
  assert.ok(starts()[1].args.includes('--resume'))
  assert.equal(logs('user').at(-1).model,'m2')
})
test('换模型：set_model 成功就复用；失败换新进程；effort 变了换新进程',async()=>{
  const a=await turn({text:'一',model:'m1'});await a.handle.done
  const b=await turn({text:'二',nativeId:a.id,model:'m2'});await b.handle.done
  assert.equal(starts().length,1)
  assert.deepEqual(logs('ctl').filter(x=>x.s==='set_model').map(x=>x.model),['m2'])
  assert.equal(logs('user').at(-1).model,'m2')
  fs.writeFileSync(path.join(root,'noset'),'1')
  const c=await turn({text:'三',nativeId:a.id,model:'m3'});assert.equal((await c.handle.done).status,'done')
  assert.equal(starts().length,2)
  assert.ok(starts()[1].args.includes('m3'))
  const d=await turn({text:'四',nativeId:a.id,model:'m3',effort:'high'});await d.handle.done
  assert.equal(starts().length,3)
})
