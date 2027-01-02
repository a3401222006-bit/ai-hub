import fs from 'node:fs'
import http from 'node:http'
import * as keys from '../keys.mjs'
import {read,history,writer} from '../talks.mjs'

const active=new Set()
class ClientError extends Error{}
export async function warm(){}
export async function release(){}
export async function close(){
  for(const p of active)p.kill()
  await Promise.all([...active].map(p=>p.exited))
}
async function client({home,keyHome=home,agent}){
  const base=agent.baseUrl.replace(/\/+$/,''),url=new URL(base)
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if((url.protocol!=='https:'&&!(local&&url.protocol==='http:'))||url.username||url.password||url.search||url.hash)throw new ClientError('请检查接口地址')
  const key=await keys.load(keyHome,agent.id)
  if(!key&&!local)throw new ClientError('请先填写密钥')
  const headers={'Content-Type':'application/json'}
  if(key)headers.Authorization='Bearer '+key
  return (route,signal,body)=>{
    // fetch 在调用时取得 dispatcher，马上恢复，避免改到总管的其他请求。
    const env=local?{...process.env,no_proxy:'*',NO_PROXY:'*'}:process.env
    const restore=http.setGlobalProxyFromEnv?.(env)
    try{return fetch(base+route,{headers,signal,redirect:'error',...body&&{method:'POST',body:JSON.stringify(body)}})}
    finally{restore?.()}
  }
}
export async function models(o){
  const {agent,signal}=o
  signal?.throwIfAborted()
  let ids=agent.models
  if(!ids?.length){
    const control=new AbortController(),cancel=()=>control.abort(signal.reason)
    const timer=setTimeout(()=>control.abort(),60000)
    signal?.addEventListener('abort',cancel,{once:true})
    try{
      const request=await client(o)
      control.signal.throwIfAborted()
      const r=await request('/models',control.signal)
      if(r.ok)ids=(await r.json()).data.map(x=>x.id).filter(x=>typeof x==='string'&&x)
      else await r.body?.cancel()
    }catch{signal?.throwIfAborted()}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
  }
  return [...new Set(ids?.length?ids:[agent.model])].map(id=>({id,name:id,efforts:[]}))
}
const errors={401:'密钥无效或已过期',403:'密钥无效或已过期',402:'余额不足',429:'请求过于频繁或额度已用完'}
async function stream(request,body,agent,signal,pulse,turn,images){
  let r=await request('/chat/completions',signal,{...body,stream_options:{include_usage:true}})
  if(r.status===400){
    await r.body?.cancel()
    r=await request('/chat/completions',signal,body)
  }
  if(!r.ok){
    await r.body?.cancel()
    return {status:'error',error:errors[r.status]??('请求失败（HTTP '+r.status+'）'+(images?'，该模型可能不支持图片':''))}
  }
  let pending='',finished=false
  function result(){
    const reason=finished==='length'?'Response truncated (length)':
      finished==='content_filter'?'Response blocked (content_filter)':null
    return reason?{status:'error',error:(agent.name||agent.id)+' 提前停止：'+reason}:{status:'done'}
  }
  function event(line){
    if(!line.startsWith('data:'))return
    const data=line.slice(5).trim()
    if(!data)return
    if(data==='[DONE]')return true
    const x=JSON.parse(data)
    if(x.error)throw new Error()
    const choice=x.choices?.[0],d=choice?.delta
    if(d?.reasoning_content)turn.chunk('thinking',d.reasoning_content)
    if(d?.content)turn.chunk('text',d.content)
    if(choice?.finish_reason)finished=choice.finish_reason
    if(x.usage){
      turn.flush()
      const u=x.usage,cache=u.prompt_tokens_details?.cached_tokens??u.prompt_cache_hit_tokens??0
      turn.put({type:'usage',id:turn.id,model:x.model??body.model,input:Math.max(0,(u.prompt_tokens??0)-cache),cache,output:u.completion_tokens??0})
    }
  }
  for await(const chunk of r.body.pipeThrough(new TextDecoderStream())){
    const lines=(pending+chunk).split(/\r?\n/)
    pending=lines.pop()
    if(pending.length>8e6)throw new Error()
    if(lines.some(l=>l.startsWith('data:')))pulse() // 只发空行、注释不算有进展
    for(const line of lines)if(event(line))return result()
  }
  if(event(pending)||finished)return result()
  throw new Error()
}
export async function run(o){
  const {agent,home,text,images=[],model,onProc}=o
  const control=new AbortController(),{signal}=control
  let stopped=false,timer,timeout=false,error=''
  const kill=()=>{stopped=true;control.abort()}
  const pulse=()=>{
    clearTimeout(timer)
    timer=setTimeout(()=>{timeout=true;control.abort()},120000)
  }
  const proc={kill,exited:null,errorText:()=>error}
  let made // 会话登记好（或没登记成）才交回句柄，不然调用的人会找不到这个会话
  const ready=new Promise(r=>{made=r})
  const done=(async()=>{
    let turn
    try{
      pulse()
      const request=await client(o)
      signal.throwIfAborted()
      const messages=o.nativeId?history(read(home,agent.id,o.nativeId).rows,60000):[]
      const content=images.length?[{type:'text',text},...images.map(p=>({type:'image_url',
        image_url:{url:'data:'+p.type+';base64,'+fs.readFileSync(p.path,'base64')}}))]:text
      messages.push({role:'user',content})
      turn=writer(o)
      turn.put({type:'user',id:turn.id,text})
      made()
      const result=await stream(request,{model:model||agent.model,messages,stream:true},agent,signal,pulse,turn,images.length)
      return turn.finish(stopped?{status:'interrupted'}:result)
    }catch(err){
      error=timeout?'2 分钟没有收到数据，请检查网络':err instanceof ClientError?err.message:
        images.length?'请求失败，该模型可能不支持图片':'连接中断或回复格式有误，请检查地址和网络'
      const result=stopped?{status:'interrupted'}:{status:'error',error}
      return turn?turn.finish(result):result
    }finally{clearTimeout(timer);control.abort();active.delete(proc)}
  })()
  proc.exited=done.then(r=>{error=r.error??''})
  active.add(proc)
  onProc?.(proc)
  await Promise.race([ready,done])
  return {steer:()=>false,stop:kill,kill,done}
}
