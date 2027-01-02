import {inspectContext,contextSignature} from './runners/claude.mjs'

const pending=new Map(),cache=new Map()
const count=x=>Number.isFinite(x)&&x>0?Math.round(x):0
const sort=(a,b)=>b.tokens-a.tokens
function scale(rows,total){
  const sum=rows.reduce((s,r)=>s+r.tokens,0)
  let acc=0,last=0
  return rows.map(r=>{
    acc+=r.tokens
    const next=Math.round(acc*total/(sum||1))
    const tokens=next-last
    last=next
    return {...r,tokens}
  }).filter(r=>r.tokens).sort(sort)
}
const ids={system_prompt:'system',system_tools:'systools',custom_agents:'agents',memory_files:'memory',mcp_tools:'mcp',skills:'skills'}
export function breakdown(r){
  if(!Array.isArray(r?.categories)||!Number.isFinite(r.totalTokens))return
  const totals=new Map()
  const add=(id,n)=>totals.set(id,(totals.get(id)||0)+count(n))
  const b=r.messageBreakdown??{}
  const weights=[{id:'chat',tokens:count(b.assistantMessageTokens)+count(b.userMessageTokens)},
    {id:'tools',tokens:count(b.toolCallTokens)+count(b.toolResultTokens)},{id:'attach',tokens:count(b.attachmentTokens)}]
  let messages=0
  for(const c of r.categories)if(c?.kind==='used'){
    if(c.id==='messages')messages+=count(c.tokens)
    else add(Object.hasOwn(ids,c.id)?ids[c.id]:'other',c.tokens)
  }
  const split=scale(weights,messages)
  if(!split.length)add('other',messages)
  for(const p of split)add(p.id,p.tokens)
  const raw=weights.reduce((s,p)=>s+p.tokens,0)
  const ratio=raw?messages/raw:0
  const top=(Array.isArray(b.toolCallsByType)?b.toolCallsByType:[]).filter(Boolean).map(t=>({name:t.name,tokens:Math.round((count(t.callTokens)+count(t.resultTokens))*ratio)})).filter(t=>t.name&&t.tokens).sort(sort).slice(0,5)
  return {used:count(r.totalTokens),limit:count(r.maxTokens),exact:true,model:r.model??null,at:Date.now(),
    parts:Array.from(totals,([id,tokens])=>({id,tokens})).filter(p=>p.tokens).sort(sort),top,
    files:(r.memoryFiles??[]).filter(f=>f?.path).map(f=>({path:f.path,tokens:count(f.tokens)})).sort(sort),
    compactAt:r.isAutoCompactEnabled===false?null:r.autoCompactThreshold??null,compactedAt:r.lastCompactedAt??null}
}

export async function threadContext(db,id,chat,quick){
  if(quick)return readContext(db,id,chat,true)
  if(pending.has(id))return pending.get(id)
  const result=readContext(db,id,chat).finally(()=>pending.delete(id))
  pending.set(id,result)
  return result
}

async function readContext(db,id,chat,quick){
  const P=s=>db.prepare(s)
  const n=P('SELECT n.* FROM threads t LEFT JOIN natives n ON n.id=t.current_ref WHERE t.id=?').get(id)
  if(!n)return
  const turn=P('SELECT context_used used,context_limit "limit" FROM turns WHERE native_ref=? AND context_used IS NOT NULL ORDER BY started_at DESC,rowid DESC LIMIT 1').get(n.id)
  const busy=()=>chat.active?.has(id)||chat.sending?.has(id)
  if(!quick&&n.provider==='claude'&&!busy()&&n.state!=='missing'){
    const job=async()=>{
      const o={nativeId:n.native_id,nativePath:n.path,cwd:await chat.cwdOf(n),cmd:chat.cmd('claude')}
      if(busy())return
      const sig=contextSignature(o)
      if(sig&&cache.get(n.id)?.sig===sig)return cache.get(n.id).data
      const data=breakdown(await inspectContext(o))
      if(data&&sig&&sig===contextSignature(o)){
        if(cache.size>=100)cache.delete(cache.keys().next().value)
        cache.set(n.id,{sig,data})
      }
      return data
    }
    const data=await job().catch(()=>null)
    if(data)return data
  }
  const mark=P(`SELECT ord,created_at FROM items WHERE thread_id=? AND native_ref=? AND
    ((kind='notice' AND text='上下文已压缩') OR
     (author='user' AND (text LIKE 'This session is being continued from a previous conversation%'
       OR text LIKE '<artifact-content-authored-by-others/>%This session is being continued from a previous conversation%')))
    ORDER BY ord DESC LIMIT 1`).get(id,n.id)
  const rows=P(`SELECT CASE kind WHEN 'tool' THEN 'tools' WHEN 'notice' THEN 'attach' WHEN 'unknown' THEN 'other' ELSE 'chat' END id,
    tool_name name,sum(length(coalesce(text,''))+length(coalesce(tool_input,''))+length(coalesce(tool_output,''))) chars,
    sum(octet_length(coalesce(text,''))+octet_length(coalesce(tool_input,''))+octet_length(coalesce(tool_output,''))) bytes
    FROM items WHERE thread_id=? AND native_ref=? AND ord>? GROUP BY 1,2`).all(id,n.id,mark?.ord??-1)
  const totals=new Map()
  for(const row of rows){
    row.tokens=(row.chars+1.5*(row.bytes-row.chars))/4
    totals.set(row.id,(totals.get(row.id)||0)+row.tokens)
  }
  const sum=rows.reduce((s,r)=>s+r.tokens,0),used=turn?.used??Math.round(sum)
  const top=rows.filter(r=>r.id==='tools'&&r.name).sort(sort).slice(0,5).map(r=>({name:r.name,tokens:Math.round(r.tokens*used/(sum||1))}))
  if(!sum)totals.set('other',1)
  return {used,limit:turn?.limit??null,model:P('SELECT model FROM usage WHERE native_ref=? AND model IS NOT NULL ORDER BY at DESC LIMIT 1').get(n.id)?.model??null,at:Date.now(),exact:false,
    parts:scale(Array.from(totals,([id,tokens])=>({id,tokens})),used),top,files:[],compactAt:null,compactedAt:mark?.created_at??null}
}
