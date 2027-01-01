import {acpChoice,acpServers,ownTool} from '../approvals.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {launch,rpc} from '../cli.mjs'
import * as pool from './rpcpool.mjs'

const init={protocolVersion:1,clientCapabilities:{}}
const args=desktop=>['acp','--dangerously-skip-permissions',...desktop?['--app-data-dir','antigravity']:[]]
const IDLE=300000
const keyOf=(cmd,a,cwd,readOnly,panel)=>JSON.stringify([cmd,a,cwd,!!panel,...readOnly?['read']:[]]) // 只读的单独一个进程：切成 plan 后没有切回来
// 冷启动（约 3.5 秒）发生在第一次 session/list、load 或 new；握手后先 list 一次，后面的 load/new 就是几十毫秒（2026-12-25 实测）
// agy 每接一次总管的工具就在自己的文件夹里留一份说明，钥匙每次不同，越攒越多；一天前的清掉
function tidy(){
  for(const app of ['antigravity-cli','antigravity']){
    const dir=path.join(os.homedir(),'.gemini',app,'mcp')
    try{for(const n of fs.readdirSync(dir))if(/^ai-hub_[0-9a-f]{8}$/.test(n)&&Date.now()-fs.statSync(path.join(dir,n)).mtimeMs>86400000)fs.rmSync(path.join(dir,n),{recursive:true,force:true})}catch{}
  }
}
let tidied
const open=(cmd,a,cwd,readOnly,key,warmUp,then)=>pool.open('agy',{cmd,args:a,cwd,key,permission:readOnly?'read':undefined,idleMs:IDLE,init:async e=>{if(!process.env.AI_HUB_SOURCE_HOME&&!tidied)tidied=setTimeout(tidy,5000).unref();await e.c.call('initialize',init);if(warmUp)await e.c.call('session/list',{});await then?.(e)}})
// 会话文件：用来看我们上一轮之后有没有被别处写过
const fileOf=(id,desktop)=>{
  const dirs=(desktop?['antigravity','antigravity-cli']:['antigravity-cli','antigravity']).map(d=>path.join(process.env.AI_HUB_SOURCE_HOME||os.homedir(),'.gemini',d,'brain',id,'.system_generated','logs','transcript_full.jsonl'))
  return dirs.find(f=>fs.existsSync(f))??dirs[0]
}
const note=(e,id,desktop)=>{
  const s=e.sessions.get(id)
  s.file=fileOf(id,desktop);s.stamp=pool.stamp(s.file)
  return pool.watch(e,s.file,x=>{s.stamp=x})
}
// 空闲进程里载入过这个会话的最好，其次是任何同配置的（换会话比重启快）；会话文件被别处改过就不能再用这个进程接它
async function grab(key,id,model){
  for(;;){
    const e=pool.take('agy',x=>x.key!==key?0:id&&x.sessions.has(id)?2:1)
    if(!e)return pool.adopt('agy',key)
    await e.settled
    if(e.closing)continue
    const s=id&&e.sessions.get(id)
    if(!s||!(s.model&&!model)&&pool.stamp(s.file)===s.stamp)return e // 指定过模型又要用默认的，换新进程
    e.kill();await e.p.exited
  }
}
export async function warm({cmd,cwd,nativeId,desktop,readOnly,permission,panel,signal}){
  try{
    const a=readOnly||permission==='ask'?args(desktop).filter(x=>x!=='--dangerously-skip-permissions'):args(desktop),key=keyOf(cmd,a,cwd,readOnly,panel)
    if(pool.has('agy',x=>x.key===key&&(!nativeId||x.sessions.has(nativeId))))return
    await pool.prewarm('agy',key,()=>open(cmd,a,cwd,readOnly,key,true,async e=>{
      if(nativeId)try{await e.c.call('session/load',{sessionId:nativeId,cwd,mcpServers:acpServers(panel)});e.sessions.set(nativeId,{});note(e,nativeId,desktop)}catch{}
    }),signal)
  }catch{}
}
export const release=({nativeId,cwd})=>pool.drop('agy',e=>e.sessions.has(nativeId)||e.cwd===cwd)
export const close=()=>pool.closeAll('agy')

function prompt(text,images=[]){
  return images.length?[text,'【图片】',...images.map(p=>p.path),'【图片到此】'].filter(Boolean).join('\n'):text
}
export async function run({cmd,cwd,readOnly,approve,reviewId,help,nativeId,desktop,text,images,model,panel,onNative,onProc,live}){
  const a=readOnly||approve?args(desktop).filter(x=>x!=='--dangerously-skip-permissions'):args(desktop),key=keyOf(cmd,a,cwd,readOnly,panel)
  let e=await grab(key,nativeId,model),reused=!!e
  for(;;){
    e??=await open(cmd,a,cwd,readOnly,key)
    const t=pool.mkTurn(e,{stopped:false})
    onProc(t.proxy)
    try{await e.ready;return await begin(e,t,{cwd,readOnly,approve,reviewId,help,nativeId,desktop,text,images,model,panel,onNative,live})}
    catch(err){
      t.end()
      if(reused&&e.dead&&!t.killed&&!t.sent){e=null;reused=false;continue} // 复用的进程在发话前就死了：换新的重来
      e.kill()
      throw err
    }
  }
}
async function begin(e,t,{cwd,readOnly,approve,reviewId,help,nativeId,desktop,text,images,model,panel,onNative,live}){
  let ready=false,denied=false,spoke=false,id=nativeId
  t.request=async m=>{
    if(m.method!=='session/request_permission')return {error:{code:-32601,message:'not supported'}}
    if(m.params.sessionId&&m.params.sessionId!==id)return {result:{outcome:{outcome:'cancelled'}}} // 别的会话迟到的请求，一律不批
    if(panel&&ownTool(m.params))return {result:{outcome:{outcome:'selected',optionId:m.params.options.find(x=>x.kind==='allow_once').optionId}}} // 总管自己的工具，该不该问由总管定
    denied=true
    const o=m.params.options,yes=approve?await acpChoice(m.params,{approve,cwd}):readOnly?o.find(x=>/^reject/.test(x.kind)):o.find(x=>x.kind==='allow_once')??o.find(x=>/^allow/.test(x.kind))
    return {result:{outcome:yes?{outcome:'selected',optionId:yes.optionId}:{outcome:'cancelled'}}}
  }
  t.notify=(method,m)=>{
    if(method!=='session/update'||!ready||(m.sessionId&&m.sessionId!==id))return // 接旧会话时会先重放历史，不显示
    const u=m.update
    if(u.sessionUpdate==='agent_message_chunk'){spoke||=!!u.content?.text?.trim();live.text(u.content?.text??'')}
    if(u.sessionUpdate==='tool_call')live.tool(ownTool({toolCall:u,options:[{kind:'allow_once'}]})?'mcp__ai-hub__'+u.rawInput.ToolName:u.title??'工具','')
  }
  if(!(id&&e.sessions.has(id))){
    if(id)await e.c.call('session/load',{sessionId:id,cwd,mcpServers:acpServers(panel)})
    else{
      id=(await e.c.call('session/new',{cwd,mcpServers:acpServers(panel)})).sessionId
      t.sent=true;onNative(id) // 会话已经建了，再出错就不重来
    }
    e.sessions.set(id,{})
  }
  const s=e.sessions.get(id)
  if(readOnly)await e.c.call('session/set_mode',{sessionId:id,modeId:'plan'}) // 不切的话，它按用户设置直接就写（2026-12-25 实测），每轮都要切；切不成就算启动失败
  if(model&&s.model!==model){await e.c.call('session/set_model',{sessionId:id,modelId:model});s.model=model}
  ready=true
  t.sent=true
  const ask=x=>e.c.call('session/prompt',{sessionId:id,prompt:[{type:'text',text:x}]})
  text=prompt(text,images)
  const turn=ask(reviewId&&readOnly?text+'\n\n（此处无法运行终端命令，如需查看文件请使用读取文件工具。）':text)
    // 只读时权限一被拒，它整轮就结束、一个字不写（2026-12-25 实测），再让它直接写一次
    .then(r=>readOnly&&denied&&!spoke&&!t.stopped?ask('命令不能运行。不要再用工具，按已有材料直接'+(reviewId&&!help?'写复核意见和最后一行结论。':'回答。')):r)
    .then(r=>t.stopped||r.stopReason==='cancelled'?{status:'interrupted'}:r.stopReason==='end_turn'?{status:'done'}:{status:'error',error:'Gemini 提前停止：'+r.stopReason},
      err=>t.stopped?{status:'interrupted'}:{status:'error',error:err.message})
  return {
    steer:()=>false,
    stop(){
      if(t.stopped||e.turn!==t)return
      t.stopped=true;e.c.notify('session/cancel',{sessionId:id})
      t.timer=setTimeout(t.proxy.kill,5000) // 正常收尾了进程可以接着用，5 秒没反应才杀
      t.timer.unref()
    },
    kill:t.proxy.kill,
    done:turn.then(r=>{
      clearTimeout(t.timer)
      if(r.status==='error'||e.dead||e.drop)e.kill()
      else{note(e,id,desktop);pool.give(e)}
      t.end()
      return r
    })
  }
}
// 会话文件里不记文件夹，只能问它自己；先借空闲进程，结果缓存（文件夹不会变）
const folders=new Map()
const lookup=async(c,id)=>{
  let cursor
  do{
    const r=await c.call('session/list',cursor?{cursor}:{})
    const hit=r.sessions.find(s=>s.sessionId===id)
    if(hit)return hit.cwd||null
    cursor=r.nextCursor
  }while(cursor)
  return null
}
export async function folderOf(cmd,id,desktop,onProc){
  if(folders.has(id))return folders.get(id)
  const a=args(desktop),done=v=>{if(v)folders.set(id,v);return v}
  const e=pool.take('agy',x=>x.cmd===JSON.stringify(cmd)&&x.args===JSON.stringify(a)?1:0)
  if(e){
    let over
    const released=new Promise(r=>over=r)
    onProc({kill:e.kill,exited:Promise.race([e.p.exited,released]),errorText:()=>e.p.errorText()})
    const timer=setTimeout(e.kill,30000)
    try{return done(await lookup(e.c,id))}
    catch(err){if(!e.dead)throw err}
    finally{clearTimeout(timer);over();pool.give(e)}
  }
  const p=await launch(cmd,a)
  onProc(p)
  const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
  const timer=setTimeout(()=>p.kill(),30000)
  try{
    await c.call('initialize',init)
    return done(await lookup(c,id))
  }finally{clearTimeout(timer);p.kill()}
}
