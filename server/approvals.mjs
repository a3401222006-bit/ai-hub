import path from 'node:path'
import {uid} from './db.mjs'

export const modes=['ask','read','full','plan','auto']
// 自动确认：命令行自己审每一步，只有 Claude、GPT 有；换成别家时按「需确认」走
export const permissionFor=(provider,permission)=>permission==='auto'&&!['claude','codex'].includes(provider)?'ask':permission

// 一轮跑到一半改了权限：往宽里改不用等下一轮，话照样插得进去；往严里改、或本轮只读，要等下一轮
export const liveSwitch=(running,now)=>running===now||now==='full'&&['ask','auto'].includes(running)||running==='ask'&&now==='auto'

export class Approvals {
  pending=new Map()
  grants=new Map()
  constructor(emit){this.emit=emit}
  list(){return Array.from(this.pending.values(),x=>x.item)}
  ask(run,data){
    if(run.stopped||run.closed||run.exited||run.cancel)return 'deny'
    const {threadId,id:runId,o:{provider}}=run
    const {scope,...visible}=data
    const item={...visible,id:uid(),threadId,runId,provider,at:Date.now()}
    // 换了文件夹，同一条命令做的可能是另一回事，要再问
    const key=JSON.stringify([provider,item.tool,item.request!=null?'':path.resolve(item.cwd??''),item.command!=null?['command',item.command]:item.request!=null?['request',item.request]:scope??['input',item.detail]])
    if(this.grants.get(threadId)?.has(key))return 'allow'
    return new Promise(resolve=>{
      this.pending.set(item.id,{item,key,run,resolve})
      run.quietAt=null
      run.approval??=item
      this.emit('run',{threadId,quiet:runId})
      this.emit('approvals',{threadId})
    })
  }
  resolve(id,choice){
    const entry=this.pending.get(id)
    if(!entry)return false
    const {run,item,key,resolve}=entry
    if(choice==='allow-session'){
      if(!this.grants.has(item.threadId))this.grants.set(item.threadId,new Set())
      this.grants.get(item.threadId).add(key)
    }
    this.pending.delete(id)
    run.approval=this.list().find(x=>x.runId===item.runId)
    if(!run.approval)run.approvalEnd=Date.now()
    resolve(choice)
    this.emit('approvals',{threadId:item.threadId})
    this.emit('run',{threadId:item.threadId})
    return true
  }
  // 放开成完全权限：已经摆着等批的也一起放行。点网页、往网页里填字除外，完全权限下这两样本来也要问
  open(threadId){
    for(const [id,x] of this.pending)if(x.item.threadId===threadId&&liveSwitch(x.run.o.permission,'full')&&!x.run.o.reviewId&&!['panel_click','panel_type'].includes(x.item.tool))this.resolve(id,'allow')
  }
  end(run){
    run.closed=true
    for(const [id,x] of this.pending)if(x.run===run)this.resolve(id,'deny')
  }
}

export function toolInfo(tool,input,cwd,title){
  const command=input.command??input.cmd
  const path=input.file_path??input.path
  const diff=input.old_string!=null||input.content!=null?{before:input.old_string??'',after:input.new_string??input.content}:undefined
  return {tool,title:title||path||tool,cwd,detail:JSON.stringify(input,null,2),diff,
    scope:path&&/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)?['file',path]:['input',input],
    ...command!=null&&{command:typeof command==='string'?command:JSON.stringify(command)}}
}

export const acpServers=p=>p?[{type:'http',name:p.name,url:p.url,headers:[{name:'Authorization',value:p.auth}]}]:[]
// 同名的接过一次以后，agy 会在名字后面加一截编号
export const ownTool=p=>p.toolCall?.name==='call_mcp_tool'&&/^ai-hub(_[0-9a-f]{8})?$/.test(p.toolCall.rawInput?.ServerName)&&/^panel_\w+$/.test(p.toolCall.rawInput.ToolName)&&!!p.options?.some(x=>x.kind==='allow_once')

export async function acpChoice(params,o){
  const options=Array.isArray(params.options)?params.options.filter(Boolean):[]
  const once=options.find(x=>x.kind==='allow_once')
  const call=params.toolCall??{}
  const reject=options.find(x=>x.kind==='reject_once')
  if(!once||!call.title&&!call.rawInput)return reject
  const info=toolInfo(call.kind||call.title||'ACP',call.rawInput??{},o.cwd,call.title)
  info.detail=JSON.stringify(call,null,2)
  // 没带参数的，批准按它写明的内容记，不然批一次就等于全放行
  if(!Object.keys(call.rawInput??{}).length)info.scope=['call',call.title,call.locations,call.content]
  return await o.approve(info)==='deny'?reject:once
}
