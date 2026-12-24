import {launch,rpc} from '../cli.mjs'

const init={protocolVersion:1,clientCapabilities:{}}
const args=desktop=>['acp','--dangerously-skip-permissions',...desktop?['--app-data-dir','antigravity']:[]]
export async function run({cmd,cwd,nativeId,desktop,text,model,onNative,onProc,live}){
  const p=await launch(cmd,args(desktop),cwd)
  onProc(p)
  let ready=false,stopped=false
  const c=rpc(p,{
    onRequest(m){ // 全程免确认：选「允许」
      if(m.method!=='session/request_permission')return {error:{code:-32601,message:'not supported'}}
      const o=m.params.options,yes=o.find(x=>x.kind==='allow_once')??o.find(x=>/^allow/.test(x.kind))
      return {result:{outcome:yes?{outcome:'selected',optionId:yes.optionId}:{outcome:'cancelled'}}}
    },
    onNotify(method,m){
      if(method!=='session/update'||!ready)return // 接旧会话时会先重放历史，不显示
      const u=m.update
      if(u.sessionUpdate==='agent_message_chunk')live.text(u.content?.text??'')
      if(u.sessionUpdate==='tool_call')live.tool(u.title??'工具','')
    }
  })
  let id=nativeId
  try{
    await c.call('initialize',init)
    if(id)await c.call('session/load',{sessionId:id,cwd,mcpServers:[]})
    else{
      id=(await c.call('session/new',{cwd,mcpServers:[]})).sessionId
      onNative(id)
    }
    if(model)await c.call('session/set_model',{sessionId:id,modelId:model})
  }catch(e){p.kill();throw e}
  ready=true
  const turn=c.call('session/prompt',{sessionId:id,prompt:[{type:'text',text}]})
    .then(r=>stopped||r.stopReason==='cancelled'?{status:'interrupted'}:r.stopReason==='end_turn'?{status:'done'}:{status:'error',error:'Gemini 提前停了：'+r.stopReason},
      e=>stopped?{status:'interrupted'}:{status:'error',error:e.message})
  return {
    steer:()=>false,
    stop(){stopped=true;c.notify('session/cancel',{sessionId:id});setTimeout(()=>p.kill(),5000).unref()},
    kill:p.kill,
    done:turn.then(async r=>{p.end();setTimeout(()=>p.kill(),3000).unref();await p.exited;return r})
  }
}
// 会话文件里不记文件夹，只能问它自己
export async function folderOf(cmd,id,desktop,onProc){
  const p=await launch(cmd,args(desktop))
  onProc(p)
  const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
  const timer=setTimeout(()=>p.kill(),30000)
  try{
    await c.call('initialize',init)
    let cursor
    do{
      const r=await c.call('session/list',cursor?{cursor}:{})
      const hit=r.sessions.find(s=>s.sessionId===id)
      if(hit)return hit.cwd||null
      cursor=r.nextCursor
    }while(cursor)
    return null
  }finally{clearTimeout(timer);p.kill()}
}
