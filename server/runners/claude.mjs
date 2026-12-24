import {randomUUID} from 'node:crypto'
import {launch} from '../cli.mjs'

const user=text=>({type:'user',message:{role:'user',content:[{type:'text',text}]}})
const brief=i=>String(i?.command??i?.file_path??i?.pattern??i?.description??i?.query??'').split('\n')[0].slice(0,160)
export async function run({cmd,cwd,readOnly,nativeId,text,model,effort,onNative,onProc,live}){
  const id=nativeId??randomUUID()
  if(!nativeId)onNative(id)
  const p=await launch(cmd,['-p','--input-format','stream-json','--output-format','stream-json','--include-partial-messages','--verbose',
    ...readOnly?['--tools','Read,Grep,Glob','--strict-mcp-config']:['--permission-mode','bypassPermissions'],nativeId?'--resume':'--session-id',id,...model?['--model',model]:[],...effort?['--effort',effort]:[]],cwd)
  onProc(p)
  let result,stopped=false,ending=false
  p.onMessage(m=>{
    if(m.parent_tool_use_id)return // 子 agent 的细节不进主对话
    if(m.type==='stream_event'){
      const e=m.event
      if(e.type==='content_block_start'&&e.content_block.type==='text')live.begin()
      if(e.type==='content_block_delta'&&e.delta.type==='text_delta')live.text(e.delta.text)
    }else if(m.type==='assistant'){
      for(const b of m.message.content)if(b.type==='tool_use')live.tool(b.name,brief(b.input))
    }else if(m.type==='result'){
      result=m
      ending=true
      p.end() // 已经写进去的插话会先处理完再退出
    }
  })
  p.send(user(text))
  return {
    steer(t){if(ending||stopped)return false;p.send(user(t));return true},
    stop(){
      stopped=true
      p.send({type:'control_request',request_id:randomUUID(),request:{subtype:'interrupt'}})
      setTimeout(()=>p.kill(),5000).unref()
    },
    kill:p.kill,
    done:p.exited.then(()=>stopped?{status:'interrupted'}:!result||result.is_error
      ?{status:'error',error:result?.result||result?.errors?.join('\n')||p.errorText()||'Claude 没有返回结果就退出了'}:{status:'done'})
  }
}
