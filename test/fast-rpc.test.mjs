// Codex / Antigravity 常驻进程：多轮复用、换会话、串音、停止、会话文件被改、进程死、只读隔离、空闲上限、close
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import * as codex from '../server/runners/codex.mjs'
import * as agy from '../server/runners/antigravity.mjs'

const FAKE=fileURLToPath(new URL('./fast-rpc-fake.mjs',import.meta.url))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'fast-rpc-'))
const home=path.join(root,'home')
fs.mkdirSync(path.join(home,'.codex'),{recursive:true})
process.env.USERPROFILE=process.env.HOME=home // 会话文件、配置文件都落在这里
const mods={codex,agy}
let n=0
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}}
async function until(f,what,ms=8000){
  const end=Date.now()+ms
  while(Date.now()<end){if(await f())return;await sleep(20)}
  assert.fail('等不到：'+what)
}
function ctx(){
  const dir=path.join(root,'t'+ ++n),cwd=path.join(dir,'work')
  fs.mkdirSync(cwd,{recursive:true})
  process.env.FAKE_DIR=dir
  const log=path.join(dir,'log.jsonl')
  fs.writeFileSync(log,'')
  const c={dir,cwd,log,
    events:()=>fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)),
    count:ev=>c.events().filter(e=>e.ev===ev).length,
    pids:()=>[...new Set(c.events().filter(e=>e.ev==='start').map(e=>e.pid))]}
  return c
}
// 发一轮，返回 {h,live,id,proc}；cmd 可以换另一份日志
async function ask(kind,c,o={}){
  const live={out:'',tools:[],begin(){},text(t){this.out+=t},tool(x){this.tools.push(x)}}
  const x={live,id:o.nativeId}
  process.env.FAKE_DIR=c.dir
  x.h=await mods[kind].run({cmd:[process.execPath,FAKE,kind,c.log],cwd:c.cwd,text:'hi',onNative:id=>{x.id=id},onProc:p=>{x.proc=p},live,...o})
  return x
}
const finish=async x=>(await x.h.done)
const cmdOf=(kind,c)=>[process.execPath,FAKE,kind,c.log]
test.afterEach(async()=>{await codex.close();await agy.close()})

for(const kind of ['codex','agy']){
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
    assert.ok(!alive(c.pids()[0]),'旧进程已经退出')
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
  test(kind+'：空闲进程最多留 4 个，超了关最旧的',async t=>{
    const cs=[]
    process.env.AIHUB_RPC_IDLE_MS='60000' // 电脑忙时开 6 个可能超过 15 秒，别让超时先把它们关了
    t.after(()=>{delete process.env.AIHUB_RPC_IDLE_MS})
    for(let i=0;i<6;i++){
      const c=ctx();cs.push(c)
      process.env.FAKE_DIR=c.dir
      const x=await ask(kind,c,{text:'q'+i,cwd:path.join(c.dir,'work')});await finish(x)
    }
    const pids=cs.map(c=>c.pids()[0])
    await until(()=>pids.filter(alive).length===4,'只剩 4 个空闲')
    assert.deepEqual(pids.map(alive),[false,false,true,true,true,true],'先关最旧的')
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
for(const kind of ['codex','agy'])test(kind+'：预热还没好就发话，直接接手，不另开进程',async()=>{
  const c=ctx(),w=mods[kind].warm({cmd:cmdOf(kind,c),cwd:c.cwd})
  await until(()=>c.pids().length,'预热的进程起来')
  const a=await ask(kind,c,{text:'a'});assert.equal((await finish(a)).status,'done')
  await w
  assert.equal(c.pids().length,1)
  const b=await ask(kind,c,{text:'b',nativeId:a.id});assert.equal((await finish(b)).status,'done')
  assert.equal(c.pids().length,1)
})
test('agy：steer 不支持',async()=>{
  const c=ctx()
  const a=await ask('agy',c,{text:'a'});await finish(a)
  assert.equal(a.h.steer('x'),false)
})
