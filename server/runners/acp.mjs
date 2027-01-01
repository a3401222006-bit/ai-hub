import {acpChoice} from '../approvals.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import * as pool from './rpcpool.mjs'
import {read,writer,history} from '../talks.mjs'
import {after as dshUsage} from '../usage-dsh.mjs'

const kinds=new Set()
const kindOf=({agent})=>'acp:'+agent.id
const envOf=({agent,readOnly})=>readOnly&&agent.readOnlyEnv||undefined // 有的 AI 靠启动时的环境变量定只读，要另起进程
const keyOf=o=>JSON.stringify([o.cmd,[],o.cwd,...envOf(o)?[envOf(o)]:[],...o.permission==='ask'?['ask']:[]])
function login(agent){
  return new Error(agent.name+' 尚未登录'+(agent.login?'，请先运行 '+agent.login:'，请先登录再试'))
}
async function call(e,method,params){
  const timer=setTimeout(()=>{e.timeout=true;e.kill()},60000)
  try{
    const reply=await e.c.call(method,params)
    if(reply.authRequired){e.auth=true;throw login(e.agent)}
    return reply
  }
  catch(err){
    if(e.auth)throw login(e.agent)
    if(e.timeout)throw new Error('等待 '+method+' 超时，请检查命令和登录状态')
    throw err
  }finally{clearTimeout(timer)}
}
function open(o){
  const {agent,cmd,cwd}=o
  const kind=kindOf({agent})
  kinds.add(kind)
  return pool.open(kind,{cmd,args:[],cwd,permission:o.permission==='ask'?'ask':undefined,env:envOf(o),idleMs:300000,init:async e=>{
    e.agent=agent
    const kill=e.kill
    e.kill=()=>{
      if(e.closing)return
      e.closing=true
      e.p.end()
      if(e.turn?.stopped)return kill()
      const timer=setTimeout(kill,300)
      e.p.exited.then(()=>clearTimeout(timer))
    }
    // 共享 rpc 只转交 message，登录错误还要看原始编号。
    e.p.onMessage(m=>{
      if(m.error?.code===-32000||m.error?.data?.authRequired||/auth[_ ]?required|authentication required/i.test(m.error?.message))e.auth=true
    })
    const r=await call(e,'initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'ai-hub',version:'1'}})
    if(r.protocolVersion!==1)throw new Error('ACP 协议版本不兼容，需要 1，对方返回 '+r.protocolVersion)
    e.caps=r.agentCapabilities??{}
    e.dsh=r.agentInfo?.name==='deepseek-harness-acp'
    if(r.agentCapabilities?.authRequired)throw login(agent)
  }})
}
export async function warm(o){
  const kind=kindOf(o),key=keyOf(o)
  if(!pool.has(kind,e=>e.key===key))await pool.prewarm(kind,key,()=>open(o),o.signal)
}
export const release=({nativeId,cwd})=>Promise.all([...kinds].map(k=>pool.drop(k,e=>e.sessions.has(nativeId)||e.cwd===cwd)))
export const close=()=>Promise.all([...kinds].map(k=>pool.closeAll(k)))

const option=(s,category)=>s.configOptions?.find(x=>x.category===category)
function choices(s,category){
  const c=option(s,category)
  const list=c?c.options.flatMap(x=>x.options??[x]):category==='model'?s.models?.availableModels:s.modes?.availableModes
  const efforts=category==='model'&&option(s,'thought_level')?choices(s,'thought_level').map(x=>x.raw).filter(x=>/^[a-z]{1,10}$/.test(x)):[]
  return (list??[]).map(x=>{
    const raw=x.value??x.modelId??x.id
    return {id:category==='model'?plain(raw):raw,raw,name:x.name??raw,efforts}
  })
}
// 有的编号是 ["a","b"] 这种，界面和存档只认普通写法，发回去时再换成原样
const plain=v=>/^\w[\w.:[\]/@-]{0,79}$/.test(v)?v:String(v).replace(/[^\w.:@/-]+/g,'/').replace(/^\W+|\W+$/g,'').slice(0,80)
const current=(s,k)=>option(s,k)?.currentValue??(k==='mode'?s.modes?.currentModeId:s.models?.currentModelId)
async function set(e,s,k,value){
  const sessionId=s.sessionId,c=option(s,k)
  if(c){
    const r=await call(e,'session/set_config_option',{sessionId,configId:c.id,value})
    if(r.configOptions){
      s.configOptions=r.configOptions
      if(current(s,k)!==value)throw new Error('切换'+(k==='mode'?'模式':k==='model'?'模型':'思考强度')+'失败，请检查说明文件')
    }else c.currentValue=value
  }else await call(e,'session/set_'+k,{sessionId,[k+'Id']:value})
}
async function configure(e,s,o){
  const {readOnly,model,effort,agent}=o
  if(model||s.changedModel){
    const wanted=model?choices(s,'model').find(x=>x.id===model||x.raw===model)?.raw??model:s.initialModel
    if(!wanted)throw new Error('无法恢复默认模型，请新建会话')
    if(model||choices(s,'model').some(x=>x.raw===wanted)){ // 原来的默认模型可能已经不在名单里了，那就留着现在这个
      await set(e,s,'model',wanted)
      s.changedModel=!!model
    }
  }
  const level=option(s,'thought_level')&&(effort||s.initialEffort)
  if(level&&level!==current(s,'thought_level')&&choices(s,'thought_level').some(x=>x.raw===level))await set(e,s,'thought_level',level)
  const modes=choices(s,'mode')
  const safe=agent.readOnlyMode??['plan','read-only','readonly','read_only','ask'].map(id=>modes.find(x=>x.id.toLowerCase()===id)?.id).find(Boolean)
  if(readOnly&&!safe&&!agent.readOnlyEnv)throw new Error('该 AI 不支持只读模式')
  if(readOnly&&!safe)return
  const normal=modes.find(x=>['default','normal'].includes(x.id.toLowerCase()))?.id
  if(o.approve&&!normal&&modes.length&&/yolo|bypass|auto|full/i.test(current(s,'mode')))throw new Error('无法确认该 AI 的批准模式。')
  const mode=readOnly?safe:o.approve?normal:agent.writeMode??s.initialMode
  if(mode&&(readOnly||agent.writeMode||s.wasReadOnly||current(s,'mode')!==mode))await set(e,s,'mode',mode)
  else if(!mode&&s.wasReadOnly)throw new Error('无法恢复可写模式，请填写 writeMode')
  s.wasReadOnly=!!readOnly
}
async function setup(e,o){
  const {home,agent,nativeId,cwd}=o
  const cached=e.sessions.get(nativeId)
  if(cached)return {s:cached}
  const old=nativeId?read(home,agent.id,nativeId):{rows:[]}
  const params={cwd,mcpServers:[]}
  const method=e.caps.loadSession?'session/load':e.caps.sessionCapabilities?.resume?'session/resume':null
  let s,prefix=''
  if(old.session&&method){
    try{s={...await call(e,method,{...params,sessionId:old.session}),sessionId:old.session}}
    catch(err){if(e.auth||e.closing||e.dead)throw err}
  }
  const fresh=!s
  if(!s){
    s=await call(e,'session/new',params)
    if(!s.sessionId)throw new Error('没有收到会话编号，请检查登录状态')
    const past=history(old.rows,24000).map(x=>(x.role==='user'?'用户：':'助手：')+x.content).join('\n')
    if(past)prefix='以下是之前的对话：\n'+past.slice(-24000)+'\n\n现在的问题：\n'
  }
  s.initialMode=current(s,'mode')
  s.initialModel=current(s,'model')
  s.initialEffort=current(s,'thought_level')
  return {s,prefix,fresh}
}
export async function models(o){
  const {signal}=o
  signal?.throwIfAborted()
  const cwd=o.cwd??fs.mkdtempSync(path.join(os.tmpdir(),'ai-hub-models-'))
  let e
  const abort=()=>e?.kill()
  try{
    e=await open({...o,cwd})
    signal?.addEventListener('abort',abort,{once:true})
    signal?.throwIfAborted()
    await e.ready
    const s=await call(e,'session/new',{cwd,mcpServers:[]})
    o.capabilities && Object.assign(o.capabilities,{canImage:!!e.caps.promptCapabilities?.image})
    return choices(s,'model').map(({raw,...x})=>x)
  }finally{
    signal?.removeEventListener('abort',abort)
    if(e){e.kill();await e.p.exited}
    if(!o.cwd)fs.rmSync(cwd,{recursive:true,force:true,maxRetries:5})
  }
}
function updates(e,t,s,o,w){
  const tools=new Map()
  t.request=async({method,params})=>{
    const p=params??{}
    if(method!=='session/request_permission')return {error:{code:-32601,message:'not supported'}}
    let choice
    if(p.sessionId===s.sessionId&&!t.stopped){
      const options=Array.isArray(p.options)?p.options.filter(Boolean):[]
      choice=o.approve?await acpChoice(p,o):o.readOnly?options.find(x=>/^reject/.test(x.kind)):
        options.find(x=>x.kind==='allow_once')??options.find(x=>x.kind==='allow_always')
      if(o.readOnly)o.live?.denied?.()
    }
    return {result:{outcome:choice?{outcome:'selected',optionId:choice.optionId}:{outcome:'cancelled'}}}
  }
  t.notify=(method,p)=>{
    if(method!=='session/update'||p.sessionId!==s.sessionId||t.failure)return
    try{
      const u=p.update,k=u.sessionUpdate
      if(k==='agent_message_chunk'||k==='agent_thought_chunk')w.chunk(k==='agent_message_chunk'?'text':'thinking',u.content?.text)
      if(k==='config_option_update')s.configOptions=u.configOptions
      if(k==='tool_call'||k==='tool_call_update'){
        w.flush()
        const key=u.toolCallId
        if(!tools.has(key)){
          const id=randomUUID(),name=u.title||u.kind||'工具'
          tools.set(key,id)
          w.put({type:'tool',id,name,input:u.rawInput??null})
          o.live?.tool?.(name,'')
        }
        if(['completed','failed','cancelled'].includes(u.status)){
          const output=u.rawOutput??u.content?.map(x=>x.content?.text??x.text).filter(Boolean).join('\n')??''
          w.put({type:'result',tool:tools.get(key),status:u.status==='completed'?'done':'error',output})
          tools.delete(key)
        }
      }
      if(u.usage||k==='usage_update'&&u.used==null)t.usage=u.usage??u
    }catch(err){t.failure=err;e.kill()}
  }
  return tools
}
function prompt(e,t,s,o,w,parts){
  const sessionId=s.sessionId,tools=updates(e,t,s,o,w)
  const began=Date.now()
  let timer
  function stop(){
    if(t.stopped||e.turn!==t||e.dead)return
    t.stopped=true
    e.c.notify('session/cancel',{sessionId})
    timer=setTimeout(t.proxy.kill,5000)
  }
  const done=(async()=>{
    let result
    try{
      const r=await e.c.call('session/prompt',{sessionId,prompt:parts})
      if(r.authRequired)throw login(o.agent)
      result=t.stopped||t.killed||r.stopReason==='cancelled'?{status:'interrupted'}:r.stopReason==='end_turn'?{status:'done'}:
        {status:'error',error:o.agent.name+' 提前停止：'+r.stopReason}
      t.usage=r.usage??t.usage
    }catch(err){
      result=t.stopped||t.killed?{status:'interrupted'}:{status:'error',error:e.auth?login(o.agent).message:err.message}
    }
    clearTimeout(timer)
    try{
      if(t.failure)throw t.failure
      w.flush()
      for(const tool of tools.values())w.put({type:'result',tool,status:'error',output:'工具未完成'})
      const u=t.usage
      if(u&&(u.inputTokens!=null||u.input_tokens!=null||u.input!=null)){
        const cache=u.cachedReadTokens??u.cachedInputTokens??u.cached_input_tokens??u.cache??0
        w.put({type:'usage',id:w.id,model:o.model||plain(current(s,'model')||''),input:Math.max(0,(u.inputTokens??u.input_tokens??u.input)-cache),cache,output:u.outputTokens??u.output_tokens??u.output??0})
      }else if(e.dsh)(await dshUsage(sessionId,began)).forEach((r,i)=>w.put({type:'usage',id:w.id+':'+i,...r}))
    }catch(err){result={status:'error',error:err.message}}
    result=w.finish(result)
    t.end()
    if(result.status==='error'||e.dead||e.drop)e.kill()
    else pool.give(e)
    return result
  })()
  return {steer:()=>false,stop,kill:t.proxy.kill,done}
}
export async function run(o){
  const {agent,images=[],nativeId,home,onProc}=o
  const kind=kindOf(o),key=keyOf(o)
  const e=pool.take(kind,x=>x.key!==key?0:x.sessions.has(nativeId)?2:1)??await pool.adopt(kind,key)??await open(o)
  const t=pool.mkTurn(e,{stopped:false})
  try{
    if(nativeId)await pool.drop(kind,x=>x!==e&&x.sessions.has(nativeId)) // 换只读或可写时，旧进程先放开这个会话
    t.request=({method})=>method==='session/request_permission'?{result:{outcome:{outcome:'cancelled'}}}:{error:{code:-32601,message:'not supported'}}
    onProc?.(t.proxy)
    await e.ready
    const {s,prefix='',fresh}=await setup(e,o)
    await configure(e,s,o)
    let text=o.text
    const parts=[]
    if(e.caps.promptCapabilities?.image){
      for(const p of images)parts.push({type:'image',mimeType:p.type,data:fs.readFileSync(p.path,'base64')})
    }else if(images.length)text=[text,'【图片】',...images.map(p=>p.path),'【图片到此】'].join('\n')
    parts.unshift({type:'text',text:prefix+text})
    const w=writer(o)
    if(fresh)w.put({type:'session',session:s.sessionId})
    e.sessions.set(w.nativeId,s)
    w.put({type:'user',id:w.id,text})
    return prompt(e,t,s,o,w,parts)
  }catch(err){
    t.end();e.kill();await e.p.exited
    throw err
  }
}
