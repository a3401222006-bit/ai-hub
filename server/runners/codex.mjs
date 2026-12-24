import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {launch,rpc,childEnv} from '../cli.mjs'
import {HubError} from '../snapshot.mjs'

const input=text=>[{type:'text',text}]
const hello={clientInfo:{name:'ai-hub',title:'AI Hub',version:'0.2.0'}}
// 外部工具（MCP）不受只读沙箱限制，复核时全关掉；列不出来就不启动
export async function readOnlyArgs(cmd,cwd){
  const off=['--disable','plugins']
  const {stdout}=await promisify(execFile)(cmd[0],[...cmd.slice(1),...off,'mcp','list','--json'],{cwd,windowsHide:true,timeout:20000,env:await childEnv()})
  for(const {name} of JSON.parse(stdout)){
    if(!/^[\w-]+$/.test(name))throw new Error('关不掉外部工具「'+name+'」，没有启动复核')
    off.push('-c','mcp_servers.'+name+'.enabled=false')
  }
  return process.platform==='win32'?['--enable','prefer_mxc',...off]:off
}
export async function run({cmd,cwd,readOnly,nativeId,text,model,effort,onNative,onProc,live}){
  const p=await launch(cmd,['app-server',...readOnly?await readOnlyArgs(cmd,cwd):[]],cwd)
  onProc(p)
  let turn,thread,stopped=false,finish
  const finished=new Promise(r=>finish=r)
  const c=rpc(p,{
    onRequest:()=>({error:{code:-32601,message:'not supported'}}),
    onNotify(method,m){
      if(m.threadId&&thread&&m.threadId!==thread)return // 子 agent 的事件
      if(method==='turn/started'){turn=m.turn.id;if(stopped)halt()}
      if(method==='item/agentMessage/delta')live.text(m.delta,m.itemId)
      if(method==='item/started'){
        const i=m.item
        if(i.type==='commandExecution')live.tool('运行命令',String(i.command).split('\n')[0].slice(0,160))
        else if(i.type==='fileChange')live.tool('改文件',(i.changes??[]).map(x=>path.basename(x.path)).join('、'))
        else if(i.type==='mcpToolCall')live.tool(i.tool??'工具','')
        else if(i.type==='webSearch')live.tool('搜网页',i.query??'')
      }
      if(method==='turn/completed')finish(m.turn.status==='completed'?{status:'done'}:m.turn.status==='interrupted'?{status:'interrupted'}:{status:'error',error:m.turn.error?.message??'GPT 这一轮失败了'})
    }
  })
  const halt=()=>c.call('turn/interrupt',{threadId:thread,turnId:turn}).catch(()=>{})
  p.exited.then(()=>finish(stopped?{status:'interrupted'}:{status:'error',error:p.errorText()||'Codex 意外退出'}))
  try{
    await c.call('initialize',hello)
    c.notify('initialized')
    const opts={cwd,approvalPolicy:'never',sandbox:readOnly?'read-only':'danger-full-access',...model&&{model}}
    const r=nativeId?await c.call('thread/resume',{threadId:nativeId.slice(-36),...opts}):await c.call('thread/start',opts)
    thread=r.thread.id
    if(!nativeId){
      if(!r.thread.path)throw new Error('Codex 没有给出会话文件的位置')
      onNative(path.basename(r.thread.path,'.jsonl'))
    }
    const s=await c.call('turn/start',{threadId:thread,input:input(text),...model&&{model},...effort&&{effort}})
    turn??=s.turn.id
  }catch(e){
    p.kill()
    if(/active writer/.test(e.message))throw new HubError(409,'open_elsewhere','这个会话正在 Codex 桌面版里开着，一次只能一边写。先退出 Codex 桌面版，再回来接着聊。')
    throw e
  }
  return {
    async steer(t){try{await c.call('turn/steer',{threadId:thread,expectedTurnId:turn,input:input(t)});return true}catch{return false}},
    stop(){stopped=true;halt();setTimeout(()=>p.kill(),5000).unref()},
    kill:p.kill,
    done:finished.then(async r=>{p.end();setTimeout(()=>p.kill(),3000).unref();await p.exited;return r})
  }
}
export async function models(cmd,signal){
  const p=await launch(cmd,['app-server'])
  const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
  const cancel=()=>{p.end();setTimeout(p.kill,1000).unref()}
  if(signal?.aborted)cancel()
  signal?.addEventListener('abort',cancel,{once:true})
  const timer=setTimeout(()=>p.kill(),30000)
  try{
    await c.call('initialize',hello)
    c.notify('initialized')
    return (await c.call('model/list')).data.filter(m=>!m.hidden).map(m=>({id:m.model,name:m.displayName,efforts:m.supportedReasoningEfforts.map(e=>e.reasoningEffort)}))
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
    if(!signal?.aborted)p.end()
    const fallback=setTimeout(p.kill,1000)
    await p.exited
    clearTimeout(fallback)
  }
}
