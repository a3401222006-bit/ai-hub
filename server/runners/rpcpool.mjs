// Codex / Antigravity 常驻进程池：一轮答完不退出，留着等下一句（省掉启动命令行和重新加载会话）。
// 规矩：一个进程同一时间只服务一轮；只读和可写、cmd、cwd 不同的进程绝不共用（key 里全有）；
// 空闲超时自动退，全局最多留 MAX 个空闲；进程死了从池里摘掉。
import fs from 'node:fs'
import {launch,rpc} from '../cli.mjs'

const MAX=3
const all=new Set()
const gens={}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
export const stamp=f=>{try{const s=fs.statSync(f);return s.size+':'+s.mtimeMs}catch{return null}}

// 起一个新进程，握手在 e.ready 里。e.turn 是「当前这一轮」，通知和请求都只发给它
export async function open(kind,{cmd,args,cwd,env,idleMs,init,permission,key}){
  const g=gens[kind]??=0
  const t0=Date.now(),p=await launch(cmd,args,cwd,env)
  if(process.env.AIHUB_RPC_TRACE)console.error(`[rpc] ${kind} spawn ${Date.now()-t0}ms`)
  const e={kind,cmd:JSON.stringify(cmd),args:JSON.stringify(args),key:key??JSON.stringify([cmd,args,cwd,...env?[env]:[],...permission?[permission]:[]]),idleMs,p,busy:true,closing:false,dead:false,turn:null,timer:null,idleAt:0,settled:Promise.resolve(),sessions:new Map()}
  e.cwd=cwd;all.add(e)
  const c=rpc(p,{onRequest:m=>e.turn?.request?.(m)??{error:{code:-32601,message:'not supported'}},onNotify:(m,x)=>e.turn?.notify?.(m,x)})
  e.c={notify:c.notify,call:async(m,x)=>{
    if(e.dead)throw new Error(p.errorText()||'命令行意外退出') // 进程已经死了就别再等一个永远不会来的回复
    const t=Date.now()
    try{return await c.call(m,x)}finally{if(process.env.AIHUB_RPC_TRACE)console.error(`[rpc] ${kind} ${m} ${Date.now()-t}ms`)}
  }}
  e.kill=()=>{e.closing=true;p.kill()}
  p.exited.then(()=>{e.dead=e.closing=true;all.delete(e);clearTimeout(e.timer);e.turn?.exit?.()})
  // 握手放到返回之后：调用方要先拿到进程交给 onProc（能取消），再等握手
  e.ready=(async()=>{
    try{
      await init(e)
      if(gens[kind]!==g)throw new Error('GluB 正在关闭')
    }catch(err){e.kill();throw err}
  })()
  e.ready.catch(()=>{})
  return e
}
// 取走一个空闲进程。want(e) 给分，越大越合适，0 表示不能用
export function take(kind,want){
  let best,top=0
  for(const e of all)if(e.kind===kind&&!e.busy&&!e.closing){
    const s=want(e)
    if(s>top){best=e;top=s}
  }
  if(best){best.busy=true;clearTimeout(best.timer)}
  return best
}
// 提前备进程。还没备好用户就发话了：由那一轮直接接手（adopt），不再另开一个；一分钟还没好就关掉
const warming=new Map()
export async function prewarm(kind,key,start,signal){
  const k=kind+key
  if(warming.has(k))return
  const w={taken:false,launched:start()};warming.set(k,w)
  let timer,quit
  try{
    const e=await w.launched
    quit=()=>{if(!w.taken)e.kill()} // 用户这时点了停止：还没备好的就关掉，可能是卡住了
    if(signal?.aborted)quit()
    signal?.addEventListener('abort',quit,{once:true})
    timer=setTimeout(()=>{if(!w.taken)e.kill()},60000);timer.unref()
    await e.ready
    if(!w.taken)give(e)
  }catch{}finally{
    clearTimeout(timer);signal?.removeEventListener('abort',quit)
    if(warming.get(k)===w)warming.delete(k)
  }
}
export async function adopt(kind,key){
  const w=warming.get(kind+key)
  if(!w)return
  w.taken=true;warming.delete(kind+key)
  const e=await w.launched.catch(()=>{})
  return e&&!e.closing?e:undefined
}
// 一轮答完（或用完）：放回空闲池，超过上限先关最旧的
export function give(e){
  if(e.closing)return
  if(e.drop)return e.kill() // 用着的时候有人要求放开（比如撤回）
  e.turn=null;e.busy=false
  e.idleAt=Date.now()
  clearTimeout(e.timer)
  e.timer=setTimeout(e.kill,Number(process.env.AIHUB_RPC_IDLE_MS)||e.idleMs) // 环境变量只给测试用
  e.timer.unref()
  const idle=[...all].filter(x=>!x.busy&&!x.closing).sort((a,b)=>a.idleAt-b.idleAt)
  for(const x of idle.slice(0,Math.max(0,idle.length-MAX)))x.kill()
}
// 会话文件在轮次结束后还会落盘，等它稳定了再记下大小和修改时间；下一轮复用前要等这一步
export function watch(e,file,done){
  const s=e.settled=(async()=>{
    let a=stamp(file)
    for(let i=0;i<10;i++){await sleep(100);const b=stamp(file);if(a===b)break;a=b}
    done(a)
  })()
  return s
}
export const has=(kind,f)=>[...all].some(e=>e.kind===kind&&!e.closing&&f(e)) // 含正在用的
export function closeAll(kind){
  gens[kind]=(gens[kind]??0)+1
  const starting=[...warming].filter(([k])=>k.startsWith(kind)).map(([,w])=>w.launched)
  return Promise.allSettled(starting).then(()=>{ // 正在启动的也等它冒出来再关，不留漏网的
    const l=[...all].filter(e=>e.kind===kind)
    for(const e of l)e.kill()
    return Promise.all(l.map(e=>e.p.exited))
  }).then(()=>{})
}
// 放开占着某个会话（或文件夹）的进程，等空闲的退干净；正在用的等用完再关
export function drop(kind,has){
  const l=[...all].filter(e=>e.kind===kind&&has(e)),idle=l.filter(e=>!e.busy)
  for(const e of l)if(e.busy)e.drop=true;else e.kill()
  return Promise.all(idle.map(e=>e.p.exited))
}
// 给 chat 的「进程」：kill 只杀这一轮所在的进程；exited 在这一轮用完进程时就算完
export function mkTurn(e,extra){
  let over
  const released=new Promise(r=>over=r)
  const t={killed:false,released,
    end(){if(e.turn===t)e.turn=null;over()},
    proxy:{
      get at(){return Math.max(e.p.at,t.at??0)},
      kill(){if(e.turn===t){t.killed=true;e.kill()}},
      exited:Promise.race([e.p.exited,released]),
      errorText:()=>e.p.errorText()
    },...extra}
  e.turn=t
  return t
}
