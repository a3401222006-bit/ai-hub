import { test, assert, fs, path, codex, agy, home, mods, n, sleep, alive, until, ctx, ask, finish, cmdOf } from './fast-rpc-helper.mjs'

for(const kind of ['codex']){
  const say=kind==='codex'?'codex':'agy'
  test(kind+'：同一个会话连问三句，只启动一次进程、只接一次会话',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});assert.equal((await finish(a)).status,'done')
    const b=await ask(kind,c,{text:'two',nativeId:a.id});assert.equal((await finish(b)).status,'done')
    const d=await ask(kind,c,{text:'three',nativeId:a.id});assert.equal((await finish(d)).status,'done')
    assert.equal(c.pids().length,1)
    assert.equal(c.count(kind==='codex'?'thread/resume':'session/load'),0,'同一会话不用重新接')
    assert.equal(c.count(kind==='codex'?'thread/start':'session/new'),1)
    assert.match(b.live.out,new RegExp(say+'\\[\\w+\\]:two'));assert.doesNotMatch(b.live.out,/one/)
    assert.match(d.live.out,/:three/);assert.doesNotMatch(d.live.out,/two/,'不串到上一轮')
  })
  test(kind+'：warm 备好进程后第一句不再启动；同时 warm 只起一个',async()=>{
    const c=ctx()
    const o={cmd:cmdOf(kind,c),cwd:c.cwd}
    await Promise.all([mods[kind].warm(o),mods[kind].warm(o)])
    assert.equal(c.pids().length,1)
    assert.equal(c.count('prompt'),0,'warm 不发提示词')
    assert.equal(c.count(kind==='codex'?'thread/start':'session/new'),0,'warm 不建会话')
    const a=await ask(kind,c);assert.equal((await finish(a)).status,'done')
    assert.equal(c.pids().length,1,'第一句用的就是备好的那个')
    await mods[kind].warm({...o,nativeId:a.id}) // 已经有空闲的就不再起（codex 的进程绑了会话，新会话要另起，所以带上 nativeId）
    assert.equal(c.pids().length,1)
  })
  test(kind+'：两个会话同时跑互不串音，别的会话/线程的事件不显示',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'SLOW'})
    const b=await ask(kind,c,{text:'bee LEAK'})
    assert.equal((await finish(b)).status,'done')
    assert.equal(c.pids().length,2)
    assert.match(b.live.out,/bee/);assert.doesNotMatch(b.live.out,/slow|LEAKED/)
    assert.doesNotMatch(a.live.out,/bee|LEAKED/)
    a.h.stop();assert.equal((await finish(a)).status,'interrupted')
  })
  test(kind+'：停止后进程正常收尾，接着问用同一个进程，5 秒的杀进程定时器不误杀',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'SLOW'})
    await until(()=>a.live.out.includes('slow'),'开始输出')
    a.h.stop()
    assert.equal((await finish(a)).status,'interrupted')
    const pid=c.pids()[0]
    const b=await ask(kind,c,{text:'again',nativeId:a.id})
    assert.equal((await finish(b)).status,'done');assert.match(b.live.out,/again/);assert.doesNotMatch(b.live.out,/slow/)
    assert.equal(c.pids().length,1)
    await sleep(5400)
    assert.ok(alive(pid),'停止的 5 秒定时器要在收尾后取消')
  })
  test(kind+'：停止后 5 秒没反应才杀进程，下一句换新进程',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'DEAF'})
    await until(()=>a.live.out.includes('deaf'),'开始输出')
    const t0=Date.now()
    a.h.stop()
    const r=await finish(a)
    assert.ok(Date.now()-t0>=4500&&Date.now()-t0<9000,'约 5 秒后才杀：'+(Date.now()-t0))
    assert.notEqual(r.status,'done')
    const pid=c.pids()[0]
    await until(()=>!alive(pid),'旧进程退出')
    const b=await ask(kind,c,{text:'next',nativeId:a.id});assert.equal((await finish(b)).status,'done')
    assert.equal(c.pids().length,2)
  })
  test(kind+'：会话文件在我们这一轮之后被别处写过，不复用进程，重新接会话',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    const file=kind==='codex'?fs.readdirSync(c.dir).map(f=>path.join(c.dir,f)).find(f=>path.basename(f).startsWith('rollout')):
      path.join(home,'.gemini','antigravity-cli','brain',a.id,'.system_generated','logs','transcript_full.jsonl')
    await sleep(300) // 等落盘稳定
    const b=await ask(kind,c,{text:'two',nativeId:a.id});await finish(b)
    assert.equal(c.pids().length,1,'没人动过就复用')
    await sleep(300)
    fs.appendFileSync(file,'别处写的一行\n')
    const d=await ask(kind,c,{text:'three',nativeId:a.id});assert.equal((await finish(d)).status,'done')
    assert.equal(c.pids().length,2,'被改过就换新进程')
    assert.equal(c.count(kind==='codex'?'thread/resume':'session/load'),1)
    await until(()=>!alive(c.pids()[0]),'旧进程退出')
  })
  test(kind+'：空闲的进程被外部杀了，下一句自动换新的，不报错',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    process.kill(c.pids()[0])
    await until(()=>!alive(c.pids()[0]),'进程退出')
    const b=await ask(kind,c,{text:'two',nativeId:a.id})
    assert.equal((await finish(b)).status,'done');assert.match(b.live.out,/two/)
    assert.equal(c.pids().length,2)
  })
  test(kind+'：一轮中途进程崩了是错误（不静默重试），下一句换新进程',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    const b=await ask(kind,c,{text:'CRASH',nativeId:a.id})
    const r=await finish(b)
    assert.equal(r.status,'error');assert.match(r.error,/fake crash|意外退出/)
    const d=await ask(kind,c,{text:'ok',nativeId:a.id});assert.equal((await finish(d)).status,'done')
  })
  test(kind+'：只读和可写绝不共用进程',async()=>{
    const c=ctx()
    const rw=await ask(kind,c,{text:'w1'});await finish(rw)
    const ro=await ask(kind,c,{text:'r1',readOnly:true});await finish(ro)
    assert.equal(c.pids().length,2,'只读不能用可写的进程')
    const rw2=await ask(kind,c,{text:'w2',nativeId:rw.id});await finish(rw2)
    const ro2=await ask(kind,c,{text:'r2',nativeId:ro.id,readOnly:true});await finish(ro2)
    assert.equal(c.pids().length,2,'各自复用各自的')
    if(kind==='codex'){
      const sb=c.events().filter(e=>e.ev==='thread/start').map(e=>e.sandbox)
      assert.deepEqual(sb,['danger-full-access','read-only'])
    }
    // 先有只读的空闲进程，可写的也不能拿去用
    await codex.close();await agy.close()
    const c2=ctx()
    const ro3=await ask(kind,c2,{text:'r',readOnly:true});await finish(ro3)
    const rw3=await ask(kind,c2,{text:'w'});await finish(rw3)
    assert.equal(c2.pids().length,2)
  })
  test(kind+'：空闲进程最多留 3 个，超了关最旧的',async t=>{
    const cs=[]
    process.env.AIHUB_RPC_IDLE_MS='60000' // 电脑忙时开 6 个可能超过 15 秒，别让超时先把它们关了
    t.after(()=>{delete process.env.AIHUB_RPC_IDLE_MS})
    for(let i=0;i<6;i++){
      const c=ctx();cs.push(c)
      process.env.FAKE_DIR=c.dir
      const x=await ask(kind,c,{text:'q'+i,cwd:path.join(c.dir,'work')});await finish(x)
    }
    const pids=cs.map(c=>c.pids()[0])
    await until(()=>pids.filter(alive).length<=3,'只剩 3 个空闲')
    assert.deepEqual(pids.map(alive),[false,false,false,true,true,true],'先关最旧的')
  })
  test(kind+'：空闲超时自动退',async()=>{
    process.env.AIHUB_RPC_IDLE_MS='300'
    try{
      const c=ctx()
      const a=await ask(kind,c);await finish(a)
      const pid=c.pids()[0]
      assert.ok(alive(pid))
      await until(()=>!alive(pid),'空闲超时后退出',3000)
    }finally{delete process.env.AIHUB_RPC_IDLE_MS}
  })
  test(kind+'：close() 结束全部进程（含正在跑的），进程真退了才返回；之后还能再用',async()=>{
    const c=ctx(),c2=ctx(),c3=ctx()
    const a=await ask(kind,c,{text:'idle'});await finish(a)
    const b=await ask(kind,c2,{text:'idle2'});await finish(b)
    const busy=await ask(kind,c3,{text:'SLOW'})
    await mods[kind].close()
    for(const x of [c,c2,c3])assert.ok(x.pids().every(p=>!alive(p)),'进程都退了')
    assert.equal((await finish(busy)).status,'error')
    const again=await ask(kind,c,{text:'back',nativeId:a.id});assert.equal((await finish(again)).status,'done')
  })
  test(kind+'：onProc 给的进程 kill 只影响这一轮，轮次结束后调用不误伤',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    const pid=c.pids()[0]
    a.proc.kill() // 这一轮早结束了，进程现在是空闲的，不能被它杀掉
    await sleep(200)
    assert.ok(alive(pid))
    a.h.kill()
    await sleep(200)
    assert.ok(alive(pid))
    const b=await ask(kind,c,{nativeId:a.id,text:'SLOW'})
    a.proc.kill();await sleep(200)
    assert.ok(alive(pid),'旧一轮的 kill 不能杀掉现在这一轮')
    b.h.kill()
    await until(()=>!alive(pid),'本轮的 kill 能杀')
  })
  test(kind+'：启动失败时进程被杀，不留在池里',async()=>{
    const c=ctx()
    await assert.rejects(ask(kind,c,{text:'x',nativeId:'rollout-2026-12-25T00-00-00-'+'0'.repeat(8)+'-0000-0000-0000-'+'0'.repeat(12)}),/not found/)
    const pid=c.pids()[0]
    await until(()=>!alive(pid),'失败的进程退出')
  })
}

for(const kind of ['agy']){
  const say=kind==='codex'?'codex':'agy'
  test(kind+'：同一个会话连问三句，只启动一次进程、只接一次会话',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});assert.equal((await finish(a)).status,'done')
    const b=await ask(kind,c,{text:'two',nativeId:a.id});assert.equal((await finish(b)).status,'done')
    const d=await ask(kind,c,{text:'three',nativeId:a.id});assert.equal((await finish(d)).status,'done')
    assert.equal(c.pids().length,1)
    assert.equal(c.count(kind==='codex'?'thread/resume':'session/load'),0,'同一会话不用重新接')
    assert.equal(c.count(kind==='codex'?'thread/start':'session/new'),1)
    assert.match(b.live.out,new RegExp(say+'\\[\\w+\\]:two'));assert.doesNotMatch(b.live.out,/one/)
    assert.match(d.live.out,/:three/);assert.doesNotMatch(d.live.out,/two/,'不串到上一轮')
  })
  test(kind+'：warm 备好进程后第一句不再启动；同时 warm 只起一个',async()=>{
    const c=ctx()
    const o={cmd:cmdOf(kind,c),cwd:c.cwd}
    await Promise.all([mods[kind].warm(o),mods[kind].warm(o)])
    assert.equal(c.pids().length,1)
    assert.equal(c.count('prompt'),0,'warm 不发提示词')
    assert.equal(c.count(kind==='codex'?'thread/start':'session/new'),0,'warm 不建会话')
    const a=await ask(kind,c);assert.equal((await finish(a)).status,'done')
    assert.equal(c.pids().length,1,'第一句用的就是备好的那个')
    await mods[kind].warm({...o,nativeId:a.id}) // 已经有空闲的就不再起（codex 的进程绑了会话，新会话要另起，所以带上 nativeId）
    assert.equal(c.pids().length,1)
  })
  test(kind+'：两个会话同时跑互不串音，别的会话/线程的事件不显示',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'SLOW'})
    const b=await ask(kind,c,{text:'bee LEAK'})
    assert.equal((await finish(b)).status,'done')
    assert.equal(c.pids().length,2)
    assert.match(b.live.out,/bee/);assert.doesNotMatch(b.live.out,/slow|LEAKED/)
    assert.doesNotMatch(a.live.out,/bee|LEAKED/)
    a.h.stop();assert.equal((await finish(a)).status,'interrupted')
  })
  test(kind+'：停止后进程正常收尾，接着问用同一个进程，5 秒的杀进程定时器不误杀',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'SLOW'})
    await until(()=>a.live.out.includes('slow'),'开始输出')
    a.h.stop()
    assert.equal((await finish(a)).status,'interrupted')
    const pid=c.pids()[0]
    const b=await ask(kind,c,{text:'again',nativeId:a.id})
    assert.equal((await finish(b)).status,'done');assert.match(b.live.out,/again/);assert.doesNotMatch(b.live.out,/slow/)
    assert.equal(c.pids().length,1)
    await sleep(5400)
    assert.ok(alive(pid),'停止的 5 秒定时器要在收尾后取消')
  })
  test(kind+'：停止后 5 秒没反应才杀进程，下一句换新进程',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'DEAF'})
    await until(()=>a.live.out.includes('deaf'),'开始输出')
    const t0=Date.now()
    a.h.stop()
    const r=await finish(a)
    assert.ok(Date.now()-t0>=4500&&Date.now()-t0<9000,'约 5 秒后才杀：'+(Date.now()-t0))
    assert.notEqual(r.status,'done')
    const pid=c.pids()[0]
    await until(()=>!alive(pid),'旧进程退出')
    const b=await ask(kind,c,{text:'next',nativeId:a.id});assert.equal((await finish(b)).status,'done')
    assert.equal(c.pids().length,2)
  })
  test(kind+'：会话文件在我们这一轮之后被别处写过，不复用进程，重新接会话',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    const file=kind==='codex'?fs.readdirSync(c.dir).map(f=>path.join(c.dir,f)).find(f=>path.basename(f).startsWith('rollout')):
      path.join(home,'.gemini','antigravity-cli','brain',a.id,'.system_generated','logs','transcript_full.jsonl')
    await sleep(300) // 等落盘稳定
    const b=await ask(kind,c,{text:'two',nativeId:a.id});await finish(b)
    assert.equal(c.pids().length,1,'没人动过就复用')
    await sleep(300)
    fs.appendFileSync(file,'别处写的一行\n')
    const d=await ask(kind,c,{text:'three',nativeId:a.id});assert.equal((await finish(d)).status,'done')
    assert.equal(c.pids().length,2,'被改过就换新进程')
    assert.equal(c.count(kind==='codex'?'thread/resume':'session/load'),1)
    await until(()=>!alive(c.pids()[0]),'旧进程退出')
  })
  test(kind+'：空闲的进程被外部杀了，下一句自动换新的，不报错',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    process.kill(c.pids()[0])
    await until(()=>!alive(c.pids()[0]),'进程退出')
    const b=await ask(kind,c,{text:'two',nativeId:a.id})
    assert.equal((await finish(b)).status,'done');assert.match(b.live.out,/two/)
    assert.equal(c.pids().length,2)
  })
  test(kind+'：一轮中途进程崩了是错误（不静默重试），下一句换新进程',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    const b=await ask(kind,c,{text:'CRASH',nativeId:a.id})
    const r=await finish(b)
    assert.equal(r.status,'error');assert.match(r.error,/fake crash|意外退出/)
    const d=await ask(kind,c,{text:'ok',nativeId:a.id});assert.equal((await finish(d)).status,'done')
  })
  test(kind+'：只读和可写绝不共用进程',async()=>{
    const c=ctx()
    const rw=await ask(kind,c,{text:'w1'});await finish(rw)
    const ro=await ask(kind,c,{text:'r1',readOnly:true});await finish(ro)
    assert.equal(c.pids().length,2,'只读不能用可写的进程')
    const rw2=await ask(kind,c,{text:'w2',nativeId:rw.id});await finish(rw2)
    const ro2=await ask(kind,c,{text:'r2',nativeId:ro.id,readOnly:true});await finish(ro2)
    assert.equal(c.pids().length,2,'各自复用各自的')
    if(kind==='codex'){
      const sb=c.events().filter(e=>e.ev==='thread/start').map(e=>e.sandbox)
      assert.deepEqual(sb,['danger-full-access','read-only'])
    }
    // 先有只读的空闲进程，可写的也不能拿去用
    await codex.close();await agy.close()
    const c2=ctx()
    const ro3=await ask(kind,c2,{text:'r',readOnly:true});await finish(ro3)
    const rw3=await ask(kind,c2,{text:'w'});await finish(rw3)
    assert.equal(c2.pids().length,2)
  })
  test(kind+'：空闲进程最多留 3 个，超了关最旧的',async t=>{
    const cs=[]
    process.env.AIHUB_RPC_IDLE_MS='60000' // 电脑忙时开 6 个可能超过 15 秒，别让超时先把它们关了
    t.after(()=>{delete process.env.AIHUB_RPC_IDLE_MS})
    for(let i=0;i<6;i++){
      const c=ctx();cs.push(c)
      process.env.FAKE_DIR=c.dir
      const x=await ask(kind,c,{text:'q'+i,cwd:path.join(c.dir,'work')});await finish(x)
    }
    const pids=cs.map(c=>c.pids()[0])
    await until(()=>pids.filter(alive).length<=3,'只剩 3 个空闲')
    assert.deepEqual(pids.map(alive),[false,false,false,true,true,true],'先关最旧的')
  })
  test(kind+'：空闲超时自动退',async()=>{
    process.env.AIHUB_RPC_IDLE_MS='300'
    try{
      const c=ctx()
      const a=await ask(kind,c);await finish(a)
      const pid=c.pids()[0]
      assert.ok(alive(pid))
      await until(()=>!alive(pid),'空闲超时后退出',3000)
    }finally{delete process.env.AIHUB_RPC_IDLE_MS}
  })
  test(kind+'：close() 结束全部进程（含正在跑的），进程真退了才返回；之后还能再用',async()=>{
    const c=ctx(),c2=ctx(),c3=ctx()
    const a=await ask(kind,c,{text:'idle'});await finish(a)
    const b=await ask(kind,c2,{text:'idle2'});await finish(b)
    const busy=await ask(kind,c3,{text:'SLOW'})
    await mods[kind].close()
    for(const x of [c,c2,c3])assert.ok(x.pids().every(p=>!alive(p)),'进程都退了')
    assert.equal((await finish(busy)).status,'error')
    const again=await ask(kind,c,{text:'back',nativeId:a.id});assert.equal((await finish(again)).status,'done')
  })
  test(kind+'：onProc 给的进程 kill 只影响这一轮，轮次结束后调用不误伤',async()=>{
    const c=ctx()
    const a=await ask(kind,c,{text:'one'});await finish(a)
    const pid=c.pids()[0]
    a.proc.kill() // 这一轮早结束了，进程现在是空闲的，不能被它杀掉
    await sleep(200)
    assert.ok(alive(pid))
    a.h.kill()
    await sleep(200)
    assert.ok(alive(pid))
    const b=await ask(kind,c,{nativeId:a.id,text:'SLOW'})
    a.proc.kill();await sleep(200)
    assert.ok(alive(pid),'旧一轮的 kill 不能杀掉现在这一轮')
    b.h.kill()
    await until(()=>!alive(pid),'本轮的 kill 能杀')
  })
  test(kind+'：启动失败时进程被杀，不留在池里',async()=>{
    const c=ctx()
    await assert.rejects(ask(kind,c,{text:'x',nativeId:'rollout-2026-12-25T00-00-00-'+'0'.repeat(8)+'-0000-0000-0000-'+'0'.repeat(12)}),/not found/)
    const pid=c.pids()[0]
    await until(()=>!alive(pid),'失败的进程退出')
  })
}
