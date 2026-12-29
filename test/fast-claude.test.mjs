// Claude 常驻进程：用自写的假命令行验证复用、插话、停止、会话文件、死进程、只读隔离、空闲上限、close
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import * as claude from '../server/runners/claude.mjs'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'fast-claude-'))
const src=path.join(root,'src'),work=path.join(root,'work'),log=path.join(root,'log.jsonl'),fake=path.join(root,'fake.mjs')
fs.mkdirSync(work,{recursive:true})
process.env.AI_HUB_SOURCE_HOME=src
process.env.FAKEC_LOG=log
process.env.FAKEC_DIR=root
const projDir=path.join(src,'.claude','projects',work.replace(/[^a-zA-Z0-9]/g,'-'))
fs.mkdirSync(projDir,{recursive:true})
const fileOf=id=>path.join(projDir,id+'.jsonl')

// 假命令行：常驻，按行读 user / control_request
fs.writeFileSync(fake,`
import fs from 'node:fs'
import readline from 'node:readline'
const a=process.argv.slice(2)
const val=k=>a[a.indexOf(k)+1]
const id=val('--resume')??val('--session-id')
const file=${JSON.stringify(projDir)}+'/'+id+'.jsonl'
const L=o=>fs.appendFileSync(process.env.FAKEC_LOG,JSON.stringify({pid:process.pid,...o})+'\\n')
const out=o=>process.stdout.write(JSON.stringify(o)+'\\n')
const text=t=>{out({type:'stream_event',event:{type:'content_block_start',content_block:{type:'text'}}});out({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:t}}})}
const res=(o={})=>out({type:'result',subtype:'success',is_error:false,result:'ok',...o})
const bump=()=>fs.appendFileSync(file,'{"x":1}\\n')
L({ev:'start',args:a})
if(a.includes('--resume')){setTimeout(()=>{try{const t=new Date();fs.utimesSync(file,t,t)}catch{}},150)} // 真命令行启动后会 touch 一下
let busy=null,suggest=false,model=val('--model')
const rl=readline.createInterface({input:process.stdin})
rl.on('close',()=>process.exit(0))
rl.on('line',line=>{
  const m=JSON.parse(line)
  if(m.type==='control_request'){
    const s=m.request.subtype
    L({ev:'ctl',s,model:m.request.model})
    if(s==='initialize'){suggest=m.request.promptSuggestions;out({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{}}});return}
    if(s==='interrupt'){
      if(process.env.FAKEC_NOINTR)return
      if(busy){const b=busy;clearInterval(busy.t);busy=null;bump();res({is_error:true,subtype:'error_during_execution',result:'interrupted'})
        if(b.msgs.some(x=>x.includes('LATER')))setTimeout(()=>{out({type:'system',subtype:'init'});text('read-now');bump();res()},40)} // 打断后接着读插进来的话
    }else if(s==='set_model'){
      if(fs.existsSync(process.env.FAKEC_DIR+'/noset'))out({type:'control_response',response:{subtype:'error',request_id:m.request_id,error:'no'}})
      else{model=m.request.model;out({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{model}}})}
    }
    return
  }
  const t=m.message.content.map(c=>c.text).join('')
  L({ev:'user',text:t,model})
  if(busy){ // 轮中插话
    busy.msgs.push(t)
    text('[steer:'+t+']')
    if(t.includes('FINISH')){
      clearInterval(busy.t);const b=busy;busy=null;bump();res()
      if(b.msgs.some(x=>x.includes('SPLIT')))setTimeout(()=>{out({type:'system',subtype:'init'});text('second-turn');bump();res({result:'second'})},40) // CLI 把插话单独开一轮
    }
    return
  }
  if(t.includes('DIEALWAYS'))process.exit(1)
  if(t.includes('DIEONCE')&&!fs.existsSync(process.env.FAKEC_DIR+'/died')){fs.writeFileSync(process.env.FAKEC_DIR+'/died','1');process.exit(1)}
  out({type:'system',subtype:'init'})
  if(t.includes('SLOW')||t.includes('HOLD')){text('start');busy={msgs:[t],t:setInterval(()=>text('.'),30)};return}
  if(t==='SECOND')out({type:'prompt_suggestion',suggestion:'late'})
  text('echo:'+t);bump();res()
  if(t==='NONE')return
  if(t==='only'){out({type:'prompt_suggestion',suggestion:'only'});return}
  if(t==='PAIR'){out({type:'prompt_suggestion',suggestion:'late'});out({type:'prompt_suggestion',suggestion:'new'});return}
  if(suggest)setTimeout(()=>out({type:'prompt_suggestion',suggestion:'接着问 '+t}),30)
})
`)
const cmd=[process.execPath,fake]
const starts=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.ev==='start'):[]
const logs=ev=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.ev===ev):[]
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}}
const until=async(f,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await new Promise(r=>setTimeout(r,20))}return false}
const L0=Object.assign({},claude.LIMITS)

function turn(o){ // 发一轮，返回 {live文字,handle,id}
  const blocks=[]
  let id=o.nativeId
  const live={begin(){blocks.push('')},text(t){if(!blocks.length)blocks.push('');blocks[blocks.length-1]+=t},tool(){}}
  return claude.run({cmd,cwd:work,onNative:i=>{id=i;fs.writeFileSync(fileOf(i),'{"s":1}\n')},onProc:()=>{},live,...o}).then(handle=>({handle,blocks,get id(){return id}}))
}
test.beforeEach(async()=>{fs.rmSync(path.join(root,'noset'),{force:true});await claude.close();fs.rmSync(log,{force:true});Object.assign(claude.LIMITS,L0);for(const k of Object.keys(process.env))if(k.startsWith('FAKEC_')&&!['FAKEC_LOG','FAKEC_DIR'].includes(k))delete process.env[k]})
test.after(async()=>{await claude.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5})})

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
