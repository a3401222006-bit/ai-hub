import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {StringDecoder} from 'node:string_decoder'
import {setTimeout as sleep} from 'node:timers/promises'
import {launch,rpc,childEnv} from '../cli.mjs'
import * as pool from './rpcpool.mjs'
import {HubError} from '../snapshot.mjs'

const input=(text,images=[])=>[...text?[{type:'text',text}]:[],...images.map(pic=>({type:'localImage',path:pic.path}))]
const hello={clientInfo:{name:'ai-hub',title:'AI Hub',version:'0.2.0'}}
// 外部工具（MCP）不受只读沙箱限制，复核时全关掉；列不出来就不启动
async function listOff(cmd,cwd){
  const off=['--disable','plugins']
  const {stdout}=await promisify(execFile)(cmd[0],[...cmd.slice(1),...off,'mcp','list','--json'],{cwd,windowsHide:true,timeout:20000,env:await childEnv()})
  for(const {name} of JSON.parse(stdout)){
    if(!/^[\w-]+$/.test(name))throw new Error('无法关闭外部工具「'+name+'」，未启动复核')
    off.push('-c','mcp_servers.'+name+'.enabled=false')
  }
  return process.platform==='win32'?['--enable','prefer_mxc',...off]:off
}
// 列外部工具要跑一次 mcp list，很慢：按 cmd+cwd 缓存，codex 配置文件改过（或超过 30 分钟）就作废；列不出来不缓存
const cache=new Map()
const configs=cwd=>{ // childEnv 会去掉 CODEX_HOME，所以命令行读的总是默认目录
  const l=[path.join(os.homedir(),'.codex','config.toml')]
  for(let d=path.resolve(cwd);;d=path.dirname(d)){l.push(path.join(d,'.codex','config.toml'));if(d===path.dirname(d))break} // 上级文件夹里的配置也算数
  return l.map(f=>{try{return fs.statSync(f).mtimeMs}catch{return 0}}).join()
}
export function readOnlyArgs(cmd,cwd){
  const k=JSON.stringify([cmd,cwd]),v=cache.get(k),s=configs(cwd)
  if(v&&v.s===s&&Date.now()-v.at<1800000)return v.p
  const p=listOff(cmd,cwd)
  cache.set(k,{p,s,at:Date.now()})
  p.catch(()=>{if(cache.get(k)?.p===p)cache.delete(k)})
  return p
}
const IDLE=15000 // 空闲时尽快把写入权还给桌面版
const open=(cmd,args,cwd,key)=>pool.open('codex',{cmd,args,cwd,key,idleMs:IDLE,init:async e=>{await e.c.call('initialize',{...hello,capabilities:{experimentalApi:true}});e.c.notify('initialized')}})
const keyOf=(cmd,args,cwd,panel)=>JSON.stringify([cmd,args,cwd,!!panel])
const gated=p=>p==='ask'||p==='auto'
const argsOf=async(cmd,cwd,readOnly,permission)=>['app-server',...readOnly||gated(permission)?await readOnlyArgs(cmd,cwd):[],...!readOnly&&gated(permission)?['-c','approval_policy="on-request"','-c','approvals_reviewer="'+(permission==='auto'?'auto_review':'user')+'"']:[]]
// 取空闲进程：已经载入这个会话的最好，其次是还没载入会话的；会话文件被别处改过的进程不能用
async function grab(key,want,o){
  for(;;){
    const e=pool.take('codex',x=>x.key!==key?0:want&&x.thread===want?2:!x.thread?1:0)
    if(!e)return pool.adopt('codex',key)
    await e.settled
    if(e.closing)continue // 等的时候进程已经没了
    const back=e.thread&&(e.model&&!o.model||e.effort&&!o.effort) // 指定过模型或强度，现在要用默认：在线切不回去，换新进程
    if(!e.thread||!back&&pool.stamp(e.file)===e.stamp)return e
    e.kill();await e.p.exited // 退干净了才能重新接这个会话，不然还占着写入权
  }
}
// 提前备好进程（只握手，不碰会话，不花额度）；失败静默
export async function warm({cmd,cwd,nativeId,readOnly,permission,panel,signal}){
  try{
    const args=await argsOf(cmd,cwd,readOnly,permission),key=keyOf(cmd,args,cwd,panel),want=nativeId?.slice(-36)
    if(pool.has('codex',x=>x.key===key&&(!x.thread||x.thread===want)))return
    await pool.prewarm('codex',key,()=>open(cmd,args,cwd,key),signal)
  }catch{}
}
export const release=({nativeId,cwd})=>pool.drop('codex',e=>e.thread&&e.thread===nativeId?.slice(-36)||e.cwd===cwd)
const following=new Set()
export async function close(){
  await Promise.all([...following].map(h=>{h.kill();return h.done}))
  await pool.closeAll('codex')
}

const elsewhere=message=>new HubError(409,'open_elsewhere',message)
async function queued(e,t,{want:threadId,nativePath,text,images,live,queueMs=90000}){
  const blocked=()=>elsewhere('请先在 ChatGPT 应用中关闭此会话，再返回继续对话。')
  if(!nativePath)throw blocked()
  let pos=(await fs.promises.stat(nativePath)).size
  if(t.killed)throw new Error('已停止')
  t.proxy.kill=()=>{t.killed=true}
  const clientUserMessageId=randomUUID()
  const result=await e.c.call('thread/queue/add',{threadId,input:input(text,images),clientUserMessageId}).catch(err=>{
    if(/method not found|unknown (variant|method)|unsupported method|not supported|unrecognized|not implemented|-32601/i.test(err.message))throw blocked()
    throw err
  })
  const queuedSubmissionId=result.queuedSubmission?.id,until=Date.now()+queueMs
  if(!queuedSubmissionId)throw blocked()
  const decoder=new StringDecoder(),buf=Buffer.alloc(65536),abort=new AbortController()
  let tail='',turn,stopping=false,taken=false,lastMessage=''
  live.tool('桌面版正在回复','此会话正在 ChatGPT 应用中打开，当前使用该应用的模型和权限')
  const release=()=>{
    taken=true;t.end();e.p.end()
    const timer=setTimeout(e.kill,1000)
    e.p.exited.then(()=>clearTimeout(timer))
  }
  const stop=()=>{stopping=true;abort.abort()}
  t.exit=t.proxy.kill=stop
  if(t.killed)stop()
  const handle={desktop:true,steer:()=>false,stop,kill:stop}
  following.add(handle)
  handle.done=follow().catch(err=>({status:'error',error:err.message})).finally(()=>{
    following.delete(handle)
    if(!taken)release()
  })
  return handle

  function line(s){
    let row
    try{row=JSON.parse(s)}catch{return}
    const p=row.payload
    if(!p||p.thread_id&&p.thread_id!==threadId)return
    if(row.type==='event_msg'){
      if(!turn&&p.type==='item_completed'&&p.item?.type==='UserMessage'&&p.item.client_id===clientUserMessageId){
        turn=p.turn_id
        if(!taken)release()
      }
      if(!turn||p.turn_id!==turn)return
      if(p.type==='turn_aborted')return {status:'interrupted'}
      if(p.type==='task_complete'){
        if(p.last_agent_message&&p.last_agent_message!==lastMessage)live.text(p.last_agent_message)
        return {status:'done'}
      }
    }
    if(!turn||row.type!=='response_item'||p.turn_id&&p.turn_id!==turn)return
    if(p.type==='message'&&p.role==='assistant'){
      lastMessage=''
      for(const b of p.content??[])if(b.type==='output_text'){live.text(b.text,p.id);lastMessage+=b.text}
    }else if(['function_call','custom_tool_call'].includes(p.type))live.tool(p.name,String(p.arguments??p.input??'').slice(0,160))
  }
  async function follow(){
    const f=await fs.promises.open(nativePath)
    try{
      for(;;){
        if(!taken&&(stopping||Date.now()>=until)){
          const timer=setTimeout(e.kill,5000)
          const {deleted}=await e.c.call('thread/queue/delete',{threadId,queuedSubmissionId}).finally(()=>clearTimeout(timer))
          if(deleted)return stopping?{status:'interrupted',sent:false}:{status:'error',sent:false,error:'桌面版未接收此消息，已移出队列且未发送。'}
          release() // 删不掉是刚被取走了，等它写进文件
        }
        if(stopping)return {status:'error',error:'本轮正在 ChatGPT 应用中运行，请前往该应用停止'}
        const {bytesRead}=await f.read(buf,0,buf.length,pos)
        pos+=bytesRead
        if(bytesRead)t.at=Date.now() // 桌面版在答时进程已经放掉了，动静只在文件里
        if(!bytesRead){await sleep(300,null,{signal:abort.signal}).catch(()=>{});continue}
        const lines=(tail+decoder.write(buf.subarray(0,bytesRead))).split('\n')
        tail=lines.pop()
        for(const s of lines){
          const end=line(s)
          if(end)return end
        }
      }
    }finally{await f.close()}
  }
}

export async function run(o){
  const {cmd,cwd,readOnly,nativeId,model,effort,onProc}=o
  const args=await argsOf(cmd,cwd,readOnly,o.permission),key=keyOf(cmd,args,cwd,o.panel),want=nativeId?.slice(-36)
  if(want)await pool.drop('codex',x=>x.key!==key&&x.thread===want) // 只读换可写时，空闲的旧进程还占着写入权
  let e=await grab(key,want,{model,effort}),reused=!!e
  for(;;){
    e??=await open(cmd,args,cwd,key)
    const t=pool.mkTurn(e,{thread:e.thread,stopped:false})
    onProc(t.proxy)
    try{await e.ready;return await begin(e,t,{...o,want})}
    catch(err){
      t.end()
      if(reused&&e.dead&&!t.killed&&!t.heard){e=null;reused=false;continue} // 复用的进程一点动静没有就死了：换新的重来。有过动静就不重发，免得同一件事做两遍
      e.kill()
      throw err
    }
  }
}
async function begin(e,t,o){
  const {cwd,readOnly,nativeId,want,text,images,model,effort,onNative,live}=o
  if(o.slash&&!want)throw new HubError(400,'bad_request','该 AI 在此会话中尚未发言，暂无可压缩内容。')
  let turn,finish,early=[],begun
  const finished=new Promise(r=>finish=r)
  const halt=()=>e.c.call('turn/interrupt',{threadId:t.thread,turnId:turn}).catch(()=>{})
  t.exit=()=>finish(t.stopped?{status:'interrupted'}:{status:'error',error:e.p.errorText()||'Codex 意外退出'})
  const changes=new Map()
  t.request=async({method,params:p={}})=>{
    const command=method==='item/commandExecution/requestApproval'
    const file=method==='item/fileChange/requestApproval'
    const permissions=method==='item/permissions/requestApproval'
    if(method==='item/tool/requestUserInput')return {result:{answers:Object.fromEntries((p.questions??[]).map(x=>[x.id,{answers:['No picker is available here. Write the question and its options in your reply, in the user\'s language, then end this turn and wait for the answer.']}]))}}
    if(!command&&!file&&!permissions)return {error:{code:-32601,message:'not supported'}}
    const item=changes.get(p.itemId)
    const info={tool:method,title:command?'Shell':item?.changes?.map(x=>x.path).join(', ')||p.grantRoot||method,
      cwd:p.cwd??cwd,detail:JSON.stringify({request:p,item},null,2)}
    if(permissions)info.request=p
    if(command)info.command=p.command??item?.command
    if(file&&item?.changes?.length)info.scope=['files',item.changes.map(x=>x.path).sort()]
    const valid=o.approve&&!t.stopped&&p.threadId===t.thread&&(!turn||p.turnId===turn)&&(!command||info.command)
    const yes=valid&&await o.approve(info)!=='deny'&&!t.stopped
    if(permissions)return {result:{permissions:yes?p.permissions:{},scope:'turn'}}
    return {result:{decision:yes?'accept':'decline'}}
  }
  t.notify=(method,m)=>{

    if(/^(turn|item)\//.test(method))t.heard=true
    if(m.threadId&&t.thread&&m.threadId!==t.thread)return // 子 agent 的事件
    if(early&&/^(turn|item)\//.test(method)){ // 等回包确认轮号，旧轮的开始也可能迟到
      early.push([method,m])
      if(method==='turn/started')begun?.(m.turn.id)
      return
    }
    if(method==='turn/completed'||method==='turn/started'?turn&&m.turn.id!==turn:m.turnId&&turn&&m.turnId!==turn)return // 上一轮的尾巴
    if(method==='turn/started'&&t.stopped)halt()
    if(method==='item/agentMessage/delta')live.text(m.delta,m.itemId)
    if(method==='item/plan/delta')live.text(m.delta,m.itemId)
    if(method==='item/started'){
      const i=m.item
      if(o.approve&&i.id)changes.set(i.id,i)
      if(i.type==='commandExecution')live.tool('运行命令',String(i.command).split('\n')[0].slice(0,160))
      else if(i.type==='fileChange')live.tool('编辑文件',(i.changes??[]).map(x=>path.basename(x.path)).join('、'))
      else if(i.type==='mcpToolCall')live.tool(i.server==='ai-hub'?'mcp__ai-hub__'+i.tool:i.tool??'工具','')
      else if(i.type==='webSearch')live.tool('搜索网页',i.query??'')
      else if(i.type==='imageGeneration')live.tool('生成图片','')
      else if(i.type==='contextCompaction')live.tool('压缩之前的对话','')
    }
    if(method==='turn/completed')finish(m.turn.status==='completed'?{status:'done'}:m.turn.status==='interrupted'?{status:'interrupted'}:{status:'error',error:m.turn.error?.message??'GPT 本轮回复失败'})
  }
  if(!(want&&e.thread===want)){ // 进程里还没有这个会话：接旧的或新建
    const opts={cwd,approvalPolicy:o.approve?'on-request':'never',sandbox:readOnly||o.approve&&o.permission!=='auto'?'read-only':o.approve?'workspace-write':'danger-full-access',...o.approve&&{approvalsReviewer:o.permission==='auto'?'auto_review':'user'}, // 明说谁来审：不说就会用上次或用户配置里的
      ...model&&{model},
      ...o.panel&&{config:{mcp_servers:{[o.panel.name]:{url:o.panel.url,http_headers:{Authorization:o.panel.auth},tool_timeout_sec:600,default_tools_approval_mode:'approve'}}}}}
    const r=nativeId?await e.c.call('thread/resume',{threadId:want,...opts}).catch(err=>{
      if(!/active writer/i.test(err.message))throw err
      if(o.slash)throw elsewhere('此会话正在 ChatGPT 应用中打开，请在那边执行压缩，或先关闭后再操作。')
      if(o.approve)throw elsewhere('此会话正在 ChatGPT 应用中打开，无法在修改前向你确认。请先在那边关闭，或将权限切换为「完全权限」。')
      if(readOnly||o.reviewId)throw elsewhere('ChatGPT 应用无法保证只读模式，请先在那边关闭此会话后再继续。')
      return null
    }):await e.c.call('thread/start',opts)
    if(!r){
      t.heard=true
      t.notify=null
      return queued(e,t,o)
    }
    t.thread=e.thread=r.thread.id;e.file=r.thread.path;e.model=e.base=r.model;e.mode=r.collaborationMode?.mode
    if(!nativeId){
      if(!r.thread.path)throw new Error('Codex 未提供会话文件路径')
      onNative(path.basename(r.thread.path,'.jsonl'))
    }
  }
  if(o.slash){ // 压缩的回包里没有轮号，从「开始了」的通知里认
    early=[]
    const started=new Promise(ok=>{begun=ok})
    await e.c.call('thread/compact/start',{threadId:t.thread})
    let timer
    turn=await Promise.race([started,finished.then(()=>null),new Promise(ok=>{timer=setTimeout(ok,30000,null)})])
    clearTimeout(timer)
    if(!turn)throw new Error('Codex 未开始压缩')
  }else{
    // 计划模式会记在会话里，离开时要明说；平常不带，免得盖掉用户自己的设置
    const mode=o.permission==='plan'?'plan':e.mode==='plan'?'default':null,use=model||e.model||e.base // base：没指定模型时它自己用的那个
    if(mode==='plan'&&!use)throw new Error('codex did not report a model for plan mode')
    const s=await e.c.call('turn/start',{threadId:t.thread,input:input(text,images),...model&&{model},...effort&&{effort},
      ...mode&&use&&{collaborationMode:{mode,settings:{model:use,reasoning_effort:effort||null,developer_instructions:null}}}})
    if(mode&&use)e.mode=mode
    turn=s.turn.id
  }
  const l=early;early=null
  for(const [method,m] of l)t.notify(method,m)
  e.model=model;e.effort=effort
  return {
    async steer(x,pics){try{await e.c.call('turn/steer',{threadId:t.thread,expectedTurnId:turn,input:input(x,pics)});return true}catch{return false}},
    stop(){
      if(t.stopped||e.turn!==t)return // 已经停过，或这一轮早完了：别碰后面那一轮
      t.stopped=true;halt()
      t.timer=setTimeout(t.proxy.kill,5000) // 正常收尾了进程可以接着用，5 秒没反应才杀
      t.timer.unref()
    },
    kill:t.proxy.kill,
    done:finished.then(r=>{
      clearTimeout(t.timer)
      if(r.status==='error'||e.dead||e.drop)e.kill()
      else{e.stamp=pool.stamp(e.file);pool.watch(e,e.file,s=>{e.stamp=s});pool.give(e)}
      t.end()
      return r
    })
  }
}
export async function models(cmd,signal){
  const e=pool.take('codex',x=>x.cmd===JSON.stringify(cmd)?1:0) // 借空闲进程，省一次启动
  if(e){
    const timer=setTimeout(e.kill,30000)
    try{return list(await e.c.call('model/list'))}catch(err){if(!e.dead)throw err}finally{clearTimeout(timer);pool.give(e)}
  }
  const p=await launch(cmd,['app-server'])
  const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
  const cancel=()=>{p.end();setTimeout(p.kill,1000).unref()}
  if(signal?.aborted)cancel()
  signal?.addEventListener('abort',cancel,{once:true})
  const timer=setTimeout(()=>p.kill(),30000)
  try{
    await c.call('initialize',hello)
    c.notify('initialized')
    return list(await c.call('model/list'))
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
    if(!signal?.aborted)p.end()
    const fallback=setTimeout(p.kill,1000)
    await p.exited
    clearTimeout(fallback)
  }
}
const list=r=>r.data.filter(m=>!m.hidden).map(m=>({id:m.model,name:m.displayName,efforts:m.supportedReasoningEfforts.map(e=>e.reasoningEffort)}))
