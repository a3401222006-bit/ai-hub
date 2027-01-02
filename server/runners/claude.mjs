import {toolInfo} from '../approvals.mjs'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {launch} from '../cli.mjs'

function user(text,images=[]){
  const content=images.map(pic=>({type:'image',source:{type:'base64',media_type:pic.type,data:fs.readFileSync(pic.path,'base64')}}))
  if(text)content.push({type:'text',text})
  return {type:'user',message:{role:'user',content}}
}
const brief=i=>String(i?.command??i?.file_path??i?.pattern??i?.description??i?.query??'').split('\n')[0].slice(0,160)

// 常驻进程：一轮答完（result）后进程留着，下一句直接写进去，省掉命令行启动（钩子、读会话文件）的几秒。
// 只读和可写绝不共用；cmd、cwd、权限、effort 不同不复用；会话文件被别处写过不复用。
export const LIMITS={idleMs:5*60e3,max:3,grace:1500,stopMs:5000,modelMs:3000}
const all=new Set()  // 所有活着的进程（忙的和空闲的）
const idle=new Set() // 空闲的，按放入顺序，最旧的在前

// 会话文件：先按文件夹名编码找，找不到（超长路径会被改写）再扫一遍
const projects=()=>path.join(process.env.AI_HUB_SOURCE_HOME||os.homedir(),'.claude','projects')
function sessionFile(cwd,id){
  const f=path.join(projects(),cwd.replace(/[^a-zA-Z0-9]/g,'-'),id+'.jsonl')
  if(fs.existsSync(f))return f
  try{for(const d of fs.readdirSync(projects())){const g=path.join(projects(),d,id+'.jsonl');if(fs.existsSync(g))return g}}catch{}
}
// 大小+mtime；没起过一轮的进程（warm）CLI 启动后会 touch 一下 mtime，所以只比大小（jsonl 只追加，内容变了大小必变）
function sig(e){
  const f=e.nativePath||sessionFile(e.cwd,e.nativeId)
  try{const s=fs.statSync(f);return e.turned?s.size+':'+s.mtimeMs:String(s.size)}catch{return ''}
}
const asks=o=>['ask','plan','auto'].includes(o.permission)
const spawnArgs=(o,id,resume)=>['-p','--input-format','stream-json','--output-format','stream-json','--include-partial-messages','--verbose',
  ...o.readOnly?['--tools','Read,Grep,Glob','--strict-mcp-config']:asks(o)?['--permission-mode',o.permission==='ask'?'default':o.permission,'--permission-prompt-tool','stdio']:['--permission-mode','bypassPermissions'],...!resume&&o.forkFrom?['--resume',o.forkFrom.parent,'--fork-session','--resume-session-at',o.forkFrom.uuid,'--session-id',id]:[resume?'--resume':'--session-id',id],...o.model?['--model',o.model]:[],...o.effort?['--effort',o.effort]:[],
  ...o.panel?['--mcp-config',JSON.stringify({mcpServers:{[o.panel.name]:{type:'http',url:o.panel.url,headers:{Authorization:o.panel.auth}}}}),'--allowedTools','mcp__'+o.panel.name]:[]]

async function spawnEntry(o,id,resume){
  const p=await launch(o.cmd,spawnArgs(o,id,resume).concat(o.inspectOnly?['--no-session-persistence']:[]),o.cwd)
  const e={p,cmd:JSON.stringify(o.cmd),cwd:o.cwd,ask:asks(o)&&o.permission,readOnly:!!o.readOnly,panel:o.panel?.auth,suggest:!!o.suggest,model:o.model,effort:o.effort,nativeId:id,turned:false,turn:null,sig:'',timer:null,dead:false,pending:new Map()}
  all.add(e)
  p.exited.then(()=>{e.dead=true;all.delete(e);idle.delete(e);clearTimeout(e.timer)})
  p.onMessage(m=>{
    if(m.type==='control_response'){const f=e.pending.get(m.response?.request_id??m.request_id);if(f){e.pending.delete(m.response.request_id??m.request_id);f(m.response)}return}
    if(m.type==='prompt_suggestion'){
      // 没有轮次标识，跨轮的第一条宁可丢掉。若只有本轮出了建议，也算收过了。
      if(e.ambiguous){e.ambiguous=false;e.waiting=false;return}
      e.onSuggest?.(m.suggestion)
      e.onSuggest=null
      e.waiting=false
      return
    }
    if(e.turn)return e.turn(m)
    if(o.inspectOnly&&m.type==='result'&&!m.num_turns)return // 恢复会话时报一声「后台任务没做完」，会带出一条空的结束
    if(['result','assistant','stream_event'].includes(m.type))p.kill() // 空闲时自己开了一轮（比如后台任务通知）：状态不明，不再复用
  })
  if(o.suggest)p.send({type:'control_request',request_id:randomUUID(),request:{subtype:'initialize',promptSuggestions:true}}) // 走握手，不加命令行参数：旧版不认识会忽略，加参数会直接起不来
  return e
}
function park(e){ // 放进空闲池
  e.turn=null
  e.sig=sig(e)
  idle.add(e)
  resetIdle(e)
  while(idle.size>LIMITS.max)for(const old of idle){old.p.kill();idle.delete(old);break}
}
function resetIdle(e){
  clearTimeout(e.timer)
  e.timer=setTimeout(()=>e.p.kill(),LIMITS.idleMs);e.timer.unref()
}
const same=(e,o,id)=>!e.dead&&e.nativeId===id&&e.cmd===JSON.stringify(o.cmd)&&e.cwd===o.cwd&&e.ask===(asks(o)&&o.permission)&&e.readOnly===!!o.readOnly&&e.panel===o.panel?.auth&&e.effort===o.effort&&e.suggest===!!o.suggest
// 取一个能用的空闲进程；同一会话有但不能用的，关掉（免得两个进程写同一个文件）
async function claim(o,id){
  await spawning.get(id) // 正在备的那个等它备好，别再开第二个
  for(const e of [...idle]){
    if(e.dead||e.nativeId!==id)continue
    idle.delete(e);clearTimeout(e.timer)
    if(o.nativePath)e.nativePath=o.nativePath
    if(!same(e,o,id)||sig(e)!==e.sig){e.p.kill();continue}
    if(e.model!==o.model){ // 换模型：用 set_model 在线切，不行就换新进程
      if(!o.model){e.p.kill();continue}
      const rid=randomUUID()
      const r=await new Promise(ok=>{
        e.pending.set(rid,ok);setTimeout(()=>ok(null),LIMITS.modelMs).unref()
        e.p.send({type:'control_request',request_id:rid,request:{subtype:'set_model',model:o.model}})
      })
      e.pending.delete(rid)
      if(r?.subtype!=='success'||e.dead||sig(e)!==e.sig){e.p.kill();continue}
      e.model=o.model
    }
    return e
  }
}

const spawning=new Map()
let gen=0
export async function warm(o){
  try{
    if(!o.nativeId||[...idle].some(e=>same(e,o,o.nativeId)&&e.model===o.model)||spawning.has(o.nativeId))return
    for(const e of idle)if(e.nativeId===o.nativeId){idle.delete(e);e.p.kill()}
    const g=gen,p=spawnEntry(o,o.nativeId,true).then(e=>g!==gen||o.signal?.aborted?e.p.kill():park(e),()=>{}).finally(()=>spawning.delete(o.nativeId)) // 备的时候总管要关或用户点了停止，就不留
    spawning.set(o.nativeId,p);await p
  }catch{}
}
export async function release({nativeId,cwd}){
  await Promise.allSettled(spawning.values())
  await Promise.all([...idle].filter(e=>e.nativeId===nativeId||e.cwd===cwd).map(e=>{idle.delete(e);e.p.kill();return e.p.exited}))
}
export const contextSignature=o=>sig({...o,turned:true})

export async function inspectContext(o){
  const id=o.nativeId,g=gen,deadline=Date.now()+20000
  if(spawning.has(id)||[...all].some(e=>e.nativeId===id&&!idle.has(e)))return
  const pooled=[...idle].find(e=>e.nativeId===id&&!e.dead&&sig(e)===e.sig)
  const e=pooled??await spawnEntry({...o,readOnly:true,inspectOnly:true,suggest:false},id,true)
  if(pooled)clearTimeout(e.timer)
  async function ask(subtype){
    const rid=randomUUID()
    let timer
    try{
      const reply=new Promise(resolve=>{
        e.pending.set(rid,resolve)
        timer=setTimeout(()=>resolve(null),Math.max(0,deadline-Date.now()))
        e.p.send({type:'control_request',request_id:rid,request:{subtype}})
      })
      const r=await Promise.race([reply,e.p.exited.then(()=>null)])
      if(r?.subtype==='success')return r.response??{}
    }finally{clearTimeout(timer);e.pending.delete(rid)}
  }
  try{
    if(g!==gen)return
    if(!pooled&&!await ask('initialize'))return
    return await ask('get_context_usage')
  }finally{
    if(!pooled&&!e.dead){
      e.p.end()
      const force=setTimeout(()=>e.p.kill(),100)
      e.p.exited.then(()=>clearTimeout(force))
    }else if(idle.has(e))resetIdle(e) // 只续期，别把查询期间别处写入的内容算进已读
  }
}

export async function close(){
  gen++
  await Promise.allSettled(spawning.values())
  const ps=[...all].map(e=>(e.p.kill(),e.p.exited))
  idle.clear()
  await Promise.all(ps)
}

export const isSession=id=>typeof id==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)

export async function run(o){
  const {text,onNative,onProc,live}=o
  const id=o.nativeId??randomUUID()
  if(!o.nativeId)onNative(id)
  let e=o.nativeId?await claim(o,id):null
  let reused=!!e
  if(!e)e=await spawnEntry(o,id,!!o.nativeId)
  e.nativePath=o.nativePath
  onProc(e.p)
  const message=async previous=>{
    let prefix=''
    if(o.repair&&!e.turned)try{prefix=await o.repair()}catch{}
    const all=o.slash&&prefix?text+'\n\n'+prefix.trim():prefix+text
    if(!previous)return user(all,o.images)
    const msg=user(all)
    msg.message.content.unshift(...previous.message.content.filter(c=>c.type==='image'))
    return msg
  }
  const sent=[await message()]
  let result,hurried=0,cutting=false,stopped=false,got=false,over,graceT,stopT
  const done=new Promise(r=>over=r)
  const end=()=>{clearTimeout(graceT);clearTimeout(stopT);e.turn=null;over?.();over=null}
  const settle=()=>{ // result 之后：插话可能让 CLI 紧接着再开一轮，等一小会儿；没有插话就立刻结束
    clearTimeout(graceT)
    if(sent.length>1&&!stopped)graceT=setTimeout(finishTurn,LIMITS.grace)
    else finishTurn()
  }
  const finishTurn=()=>{
    clearTimeout(graceT)
    if(!e.dead&&(!result?.is_error||stopped)&&result&&sent.length===1){ // 插过话的不留：分不清后面还会不会有它的回答，留着会串进下一句
      e.turned=true;park(e)} // 出错的进程不留（停止造成的除外）
    else e.p.kill()
    end()
  }
  const onMsg=m=>{
    if(m.type==='control_request'&&m.request?.subtype==='can_use_tool'){
      got=true
      const entry=e,{tool_name:tool,input={}}=m.request
      const reply=choice=>{
        if(entry.dead)return
        const response=choice==='deny'||stopped||entry.turn!==onMsg
          ?{behavior:'deny',message:tool==='ExitPlanMode'?'The plan is now shown to the user, who will decide whether to go ahead. Stop here: end this turn with one short sentence in the user\'s language saying the plan is ready.':interactive?'问题已经显示给用户，先停在这里，等用户下一句回答。':'用户未批准这次操作。'}:{behavior:'allow',updatedInput:input}
        entry.p.send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response}})
      }
      const interactive=['AskUserQuestion','ExitPlanMode'].includes(tool)
      Promise.resolve(!interactive&&o.approve?o.approve(toolInfo(tool,input,o.cwd)):'deny').then(reply,()=>reply('deny')).catch(()=>{})
      return
    }
    if(m.parent_tool_use_id)return // 子 agent 的细节不进主对话
    got=true
    if(result&&m.type!=='result'&&m.type!=='rate_limit_event'&&!(m.type==='system'&&m.subtype!=='init')){ // result 之后又有动静：插话开了新一轮，继续等它的 result
      result=null;cutting=false;clearTimeout(graceT)
    }
    if(m.type==='stream_event'){
      const ev=m.event
      if(ev.type==='message_start')live.ask?.() // 又去问了一次模型：之前插的话这时才带上
      if(ev.type==='content_block_start'&&ev.content_block.type==='text')live.begin()
      if(ev.type==='content_block_delta'&&ev.delta.type==='text_delta')live.text(ev.delta.text)
    }else if(m.type==='assistant'){
      for(const b of m.message.content)if(b.type==='tool_use'){live.tool(b.name,brief(b.input));if(b.name==='ExitPlanMode'&&b.input?.plan){live.begin();live.text(b.input.plan);live.begin()}}
        else if(o.slash&&m.message.model==='<synthetic>'&&b.type==='text'){live.begin();live.text(b.text)} // 命令的结果不是一点点吐的
    }else if(m.type==='result'){
      e.waiting=e.suggest&&Date.now()
      e.onSuggest=o.onSuggest
      result=m
      settle()
    }
  }
  const attach=()=>{
    const pe=e
    pe.turn=onMsg
    pe.ambiguous=!!pe.waiting&&Date.now()-pe.waiting<10000 // 建议一般 1 秒内到，过了 10 秒不会再是上一轮的
    pe.waiting=false
    pe.onSuggest=null
    pe.p.exited.then(()=>{
      if(pe.turn!==onMsg)return
      if(reused&&!got&&!stopped){ // 复用的进程在出声前就死了：换新进程重发，不把错误甩给用户
        reused=false // 只重来一次
        spawnEntry(o,id,true).then(async n=>{
          e=n;onProc(n.p)
          n.nativePath=o.nativePath
          if(o.repair)sent[0]=await message(sent[0])
          if(stopped){n.p.kill();return n.p.exited.then(end)} // 重开的空当里点了停止：不发了
          attach();for(const msg of sent)n.p.send(msg)
        },()=>end())
        return
      }
      end()
    })
  }
  attach()
  e.p.send(sent[0])
  return {
    steer(t,images){
      if(stopped||e.dead||!e.turn)return false
      if(result)return false // 已经答完，这句走排队，别赶在关进程前塞进去
      const msg=user(t,images)
      sent.push(msg);e.p.send(msg);return true
    },
    hurry(){ // 插过的话不等当前这一步：打断它，命令行会接着读那句，还在这一轮里
      if(stopped||e.dead||e.turn!==onMsg||result||sent.length<2||hurried===sent.length)return false // 同一句只催一次，再打断就打断它的回答了
      hurried=sent.length;cutting=true
      e.p.send({type:'control_request',request_id:randomUUID(),request:{subtype:'interrupt'}})
      return true
    },
    stop(){
      if(stopped||over===null||e.turn!==onMsg&&!e.dead)return // 已经停过，或这一轮早完了：别碰后面那一轮
      stopped=true
      if(e.dead)return
      e.p.send({type:'control_request',request_id:randomUUID(),request:{subtype:'interrupt'}})
      stopT=setTimeout(()=>{if(e.turn===onMsg)e.p.kill()},LIMITS.stopMs);stopT.unref()
    },
    kill:()=>e.p.kill(),
    done:done.then(()=>stopped||cutting&&result?.is_error?{status:'interrupted'}:!result||result.is_error
      ?{status:'error',error:result?.result||result?.errors?.join('\n')||e.p.errorText()||'Claude 没有返回结果就退出了'}:{status:'done'})
  }
}
