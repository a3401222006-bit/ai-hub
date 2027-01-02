import {split} from './notes.mjs'
import {image,codexOutput,drawn} from '../output.mjs'
const str=x=>x==null?null:typeof x==='string'?x:JSON.stringify(x);
const ms=t=>t==null?null:typeof t==='number'?t:Date.parse(t)||null;
const txt=c=>typeof c==='string'?c:Array.isArray(c)?c.map(x=>/^(local_?image|image|input_image)$/i.test(x.type)?'[图片]':x.text??'').join(''):'';
const TOOLS=new Set(['CommandExecution','FileChange','McpToolCall','Extension','ImageView','SubAgentActivity','CollabAgentToolCall','DynamicToolCall','FunctionCallOutput','WebSearch']);

export default function codex(o,off,{S,add,res,turn,ign,unk,ctx,end,turnGet,n,quota,nid,uid}){const p=o.payload||{},t=ms(o.timestamp);if(o.type==='session_meta'){if(S.meta)return;S.meta=1; // 子 agent 文件里第二条是父会话的，只认第一条
      if(typeof p.cwd==='string')S.cwd=p.cwd
      S.skip=p.subagent_history_start_ordinal??0; if(p.source==='subagent'||p.source?.subagent) S.origin='subagent'; S.parent=p.parent_thread_id??null; return}
    if(S.line>=S.skip&&o.type==='response_item'&&/^(?:function|custom_tool)_call_output$/.test(p.type)&&Array.isArray(p.output)&&p.output.some(image)){
      const count=p.output.filter(image).length
      if(S.drew>=count){S.drew-=count;return ign('刚画的图')} // 画完又把同一张给自己看一遍
      const k=(p.call_id??'@'+off)+':pic' // 同一次调用另有一条 item_completed，分开记，免得互相盖掉
      add(k,'tool','codex',null,off,t,{name:'ImageView'})
      return res(k,p.output,'done',off)
    }
    if(S.line<S.skip || o.type!=='event_msg')return ign(o.type+'/'+(p.type??''));
    if(p.type==='task_started'){S.drew=0;turn(p.turn_id,t)}
    else if(p.type==='task_complete'||p.type==='turn_aborted'){const x=turnGet.get(n.id,p.turn_id);if(x)end.run(p.type==='turn_aborted'?'interrupted':'done',t,x.id)}
    else if(p.type==='token_count'){const i=p.info;if(i&&S.turn)ctx.run(i.last_token_usage?.total_tokens??null,i.model_context_window??null,S.turn);
      for(const w of['primary','secondary']){const r=p.rate_limits?.[w];if(!r)continue;const pool=(p.rate_limits.limit_id||'codex')+'/'+r.window_minutes+'m',v=r.used_percent+'@'+r.resets_at;
        if(S['q'+pool]!==v){S['q'+pool]=v;quota.run(uid(),'codex',pool,r.used_percent,r.resets_at?r.resets_at*1000:null,t??0,nid+':'+off+':'+w)}}}
    else if(p.type==='item_completed'){const x=p.item,k=x.id??'@'+off,T=x.type;
      if(T==='UserMessage'){const {said,notes}=split(txt(x.content)||x.text||'');if(notes.length)add(said?k+':s':k,'notice','system',notes.join('\n'),off,t);if(said||!notes.length)add(k,'message','user',said,off,t)}
      else if(T==='AgentMessage')add(k,'message','codex',txt(x.content)||x.text||'',off,t);
      else if(T==='Plan')x.text?add(k,'message','codex',x.text,off,t,{name:'plan'}):ign('空计划')
      else if(T==='Reasoning'){const s=str(x.summary_text??x.summary);s&&s!=='[]'?add(k,'thinking','codex',s,off,t):ign('空思考')}
      else if(drawn(x)){if(!x.failure)S.drew=(S.drew||0)+1;add(k,'tool','codex',null,off,t,{name:'generate_image',input:{prompt:x.revisedPrompt??''}});res(k,codexOutput(x),x.failure?'failed':x.status??'done',off)}
      else if(TOOLS.has(T)){add(k,'tool','codex',null,off,t,{name:T,input:x.command??x.changes??x.arguments??x.tool??x.path});res(k,codexOutput(x),x.status??'done',off)}
      else if(T==='ContextCompaction')add(k,'notice','system','上下文已压缩',off,t);else unk('item/'+T,off)}
    else ign('ev/'+p.type)}
