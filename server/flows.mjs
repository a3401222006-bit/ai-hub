import {changed,searchTerm} from './changed.mjs'
import {strip} from './card.mjs'
import {mask} from './mask.mjs'
import {widgetText} from '../web/widget-markers.js'
// 「AI 之间」：从会话记录里现算谁派给了谁。规则见 SPEC.md。
const GPT='mcp__gpt__ask_gpt',GEM='mcp__gemini__ask_gemini',JEV='mcp__jev__ask_jev'
const TOOLS=[GPT,GEM,JEV,'Agent','Task']
const KIND={review:'复核',code:'写代码',coding:'写代码',plan:'出方案',debug:'查错',factual:'查事实',knowledge:'查事实',mechanical:'日常事务',language:'写作',reasoning:'推理',security:'安全',copy:'文案'}
const SAID=/\bsession: ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/g
const AGY=/\bagy(\.exe)?["']?\s+(-p|--print|--prompt|--mode|--model|--conversation|-r)\b/
const UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const flat=s=>strip(s).replace(/\s+/g,'')
const cut=s=>s==null||s===''?null:s.length>3000?mask(s).slice(0,3000)+'…':s // 先遮再截，截断的半个密钥认不出来
// 入参超过 4000 字时库里只有开头，不是完整 JSON，要能从半截里取字段
function field(json,key){
  try{
    const value=JSON.parse(json)[key]
    return typeof value==='string'?value:undefined
  }catch{}
  const m=(json??'').match(new RegExp('"'+key+'"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)'))
  if(!m)return
  try{return JSON.parse('"'+m[1].replace(/\\u[0-9a-f]{0,3}$/i,'')+'"')}catch{return m[1]}
}
function plain(out){
  try{const v=JSON.parse(out);if(Array.isArray(v))return v.map(b=>b.text??'').join('\n')}catch{}
  const m=(out??'').match(/^\[\{"type":"text","text":"((?:[^"\\]|\\.)*)/)
  if(m)try{return JSON.parse('"'+m[1].replace(/\\u[0-9a-f]{0,3}$/i,'')+'"')}catch{}
  return out??''
}
function gate(text){
  const m=text.match(/^\[jev: ([^\]\n]*)\]/m)
  if(!m)return null
  const verdict=/^pass/i.test(m[1])?'pass':/^check/i.test(m[1])?'check':/^fail/i.test(m[1])?'fail':'none'
  return {verdict,text:m[1].replace(/^(pass|check|fail)\s*\|?\s*/i,'')}
}
export function flows(db){
  const P=s=>db.prepare(s)
  let cache,key
  const old=new Map() // 早就结束的会话查一次就够
  function scripted(k){
    if(old.has(k.native_id))return old.get(k.native_id)
    const text=strip(k.first).split(/["\\\n]/)[0].slice(0,80).trim()
    const c=text.length<8?null:P(`SELECT id,thread_id,native_ref,native_key,tool_name name,tool_status status,tool_input input,tool_output output,created_at at FROM items
      WHERE kind='tool' AND tool_name IN ('Bash','PowerShell','Write') AND created_at BETWEEN ? AND ? AND instr(tool_input,?)>0 ORDER BY created_at DESC LIMIT 1`).get(k.started-600000,k.started+5000,text)??null
    if(Date.now()-k.started>900000)old.set(k.native_id,c)
    return c
  }
  const changes=changed(db),info=new Map(),tools=new Map()
  const details=P(`SELECT (SELECT min(created_at) FROM items WHERE thread_id=? AND native_ref=?) started,
    CASE WHEN ?='app' AND ?!='antigravity' THEN NULL ELSE
      (SELECT text FROM items WHERE thread_id=? AND native_ref=? AND author='user' AND kind='message' ORDER BY ord LIMIT 1) END first`)
  const cols='n,id,thread_id,native_ref,native_key,tool_name name,tool_status status,tool_input input,tool_output output,created_at at'
  const direct=P(`SELECT ${cols} FROM items INDEXED BY items_tool WHERE kind='tool' AND tool_name IN (${TOOLS.map(()=>'?')}) AND (? IS NULL OR thread_id=?)`)
  const shell=P(`SELECT ${cols} FROM items INDEXED BY items_agy WHERE tool_name IN ('Bash','PowerShell') AND instr(tool_input,'agy')>0 AND (? IS NULL OR thread_id=?)`)
  // 命令的返回里写着 GPT 会话编号的：题目放在文件里时，只有这里能认出是谁派的
  const told=new Map(),tells=w=>P(`SELECT ${cols} FROM items WHERE kind='tool' AND tool_name IN ('Bash','PowerShell') AND ${w} AND instr(tool_output,'session: ')>0`)
  const allTold=tells('1'),someTold=tells('thread_id=?')
  const sources=P(`SELECT v.id,t.current_ref,v.thread_id,v.provider,v.origin,v.native_id,v.parent_native_id,t.title,t.project,t.updated_at,
      v.origin!='review' AND EXISTS(SELECT 1 FROM runs WHERE thread_id=v.thread_id) mine
      FROM natives v JOIN threads t ON t.id=v.thread_id`)
  sources.setReturnArrays(true)
  function build(){
    const ids=changes()
    if(!ids){info.clear();tools.clear()}
    const natives=[],byThread=new Map(),byRef=new Map()
    const dirty=new Set(ids)
    for(const [id,current_ref,thread_id,provider,origin,native_id,parent_native_id,title,project,updated_at,mine] of sources.all()){
      const n={id,current_ref,thread_id,provider,origin,native_id,parent_native_id,title,project,updated_at,mine}
      natives.push(n)
      if(id===current_ref)byThread.set(thread_id,n)
      byRef.set(id,n)
      const prev=info.get(n.id)
      if(!prev||prev.thread_id!==n.thread_id||prev.origin!==n.origin||prev.provider!==n.provider||dirty.has(n.thread_id)){
        const {started,first}=details.get(thread_id,id,origin,provider,thread_id,id)
        info.set(id,{thread_id,origin,provider,started,first,text:flat(first)})
        old.delete(n.native_id)
      }
      const row=info.get(n.id)
      n.started=row.started
      n.first=row.first
      n.text=row.text
    }
    for(const n of natives)if(n.id!==n.current_ref&&byThread.has(n.thread_id)){
      n.mine=true
      byThread.get(n.thread_id).mine=true
    }
    const byNative=new Map(natives.map(n=>[n.provider+'/'+(n.provider==='codex'?n.native_id.slice(-36):n.native_id),n]))
    const kids=natives.filter(n=>!n.mine&&(['ask_gpt','ask_gemini','subagent'].includes(n.origin)||['app','exec'].includes(n.origin)&&n.provider==='antigravity'))
    if(!ids)told.clear()
    for(const c of ids?ids.flatMap(id=>someTold.all(id)):allTold.all())for(const m of c.output.matchAll(SAID)){
      const had=told.get(m[1]);if(!had||c.n<had.n)told.set(m[1],{...c,output:''})
    }
    for(const id of ids??[null]){
      if(id!=null)tools.delete(id)
      for(const c of [...direct.all(...TOOLS,id,id),...shell.all(id,id).filter(c=>AGY.test(c.input))]){
        if(!tools.has(c.thread_id))tools.set(c.thread_id,[])
        const out=plain(c.output)
        const task=flat(field(c.input,c.name===GPT||c.name===GEM?'task':'prompt'))
        const session=c.name===GPT||c.name===GEM?out.match(new RegExp('session: ('+UUID+')'))?.[1]:out.match(/agentId: (\w+)/)?.[1]
        tools.get(c.thread_id).push({...c,out,task,session,shell:!TOOLS.includes(c.name)})
      }
    }
    const rows=[]
    for(const group of tools.values())rows.push(...group)
    // 先工具再命令，同组按写入顺序，刷新顺序不影响去重。
    rows.sort((a,b)=>a.shell-b.shell||a.n-b.n)
    // 从旧会话分出来的新会话会抄一份历史，同一次调用只算在最早停下的那个会话里
    const once=new Map()
    for(const c of rows){
      if(!byThread.has(c.thread_id))continue
      const key=byRef.get(c.native_ref)?.provider+'/'+c.native_key
      const old=once.get(key)
      if(!old||byThread.get(c.thread_id).updated_at<byThread.get(old.thread_id).updated_at)once.set(key,c)
    }
    const calls=[...once.values()].sort((a,b)=>a.at-b.at)
    const taken=new Map(),steps=new Map() // 子会话 → 调用；会话 → 派出去的活
    const add=(thread,step)=>{if(!steps.has(thread))steps.set(thread,[]);steps.get(thread).push(step)}
    const loose=[]
    for(const c of calls){
      const from=byRef.get(c.native_ref)??byThread.get(c.thread_id),out=c.out
      let kid
      if(c.name===JEV){add(c.thread_id,{call:c,out});continue}
      if(c.name===GPT||c.name===GEM){
        kid=c.session&&byNative.get((c.name===GPT?'codex/':'antigravity/')+c.session)
      }else if(c.name==='Agent'||c.name==='Task'){
        kid=c.session&&byNative.get('claude/'+from.native_id.split('/')[0]+'/agent-'+c.session)
      }else{loose.push({c,agy:true});continue}
      if(kid&&!kid.mine&&kid.origin!=='review'){taken.set(kid,c);add(c.thread_id,{call:c,out,kid})}
      else loose.push({c,out})
    }
    // 没有编号的，用派活原文对。派出去的活会排队，隔很久才开工也算
    for(const {c,out,agy} of loose)if(!agy){
      const want=c.name===GPT?'ask_gpt':c.name===GEM?'ask_gemini':'subagent'
      const text=c.task
      // 先整段比：几件活常用同一段开头，只比开头会认错。太长被截过的才退回比开头。
      const near=text.length>8?kids.filter(k=>k.origin===want&&!taken.has(k)&&k.started>c.at-60000&&k.started<c.at+3600000):[]
      const kid=near.find(k=>k.text.includes(text))??((c.input?.length??0)>=3900?near.find(k=>k.text.includes(text.slice(0,120))):null)
      if(kid)taken.set(kid,c)
      add(c.thread_id,{call:c,out,kid:kid||null})
    }
    // 命令行派的 agy：命令里要写着原话。光时间接近不算，免得藏起用户自己的会话
    for(const k of kids)if(!taken.has(k)&&k.provider==='antigravity'&&k.started!=null&&k.text){
      const hit=loose.findLast(x=>x.agy&&k.started-x.c.at>-5000&&k.started-x.c.at<90000&&(x.flat??=flat(field(x.c.input,'command')??x.c.input)).includes(k.text.slice(0,60)))
      if(hit){taken.set(k,hit.c);add(hit.c.thread_id,{call:{...hit.c,id:hit.c.id+':'+k.native_id},out:'',kid:k})}
    }
    // 用脚本派的 agy 和 GPT：那句话原样出现在 10 分钟内执行的命令或写的脚本里
    for(const k of kids)if(!taken.has(k)&&(k.provider==='antigravity'||k.origin==='ask_gpt')&&k.started!=null){
      const c=k.provider==='codex'&&told.get(k.native_id.slice(-36))||scripted(k)
      if(c&&byThread.has(c.thread_id)){taken.set(k,c);add(c.thread_id,{call:{...c,id:c.id+':'+k.native_id},out:'',kid:k})}
    }
    // 剩下的：原厂记了上级就挂过去，否则算没对上
    const unlinked=[]
    for(const k of kids)if(!taken.has(k)&&!['app','exec'].includes(k.origin)){
      const parent=k.parent_native_id&&byNative.get(k.provider+'/'+k.parent_native_id)
      const step={call:{native_ref:parent?.id,id:'k:'+k.thread_id,name:'',at:k.started,status:'done',input:''},out:'',kid:k}
      if(parent&&parent!==k)add(parent.thread_id,step);else unlinked.push(step)
      taken.set(k,step.call)
    }
    for(const r of P(`SELECT u.*,base.provider initiator,v.thread_id parent,v.reviewer,v.review_thread,v.kind,v.question FROM runs u
      JOIN reviews v ON v.id=u.review_id JOIN runs base ON base.id=v.run_id ORDER BY u.started_at,u.rowid`).all()){
      const kid=byThread.get(r.review_thread)
      if(!kid||!byThread.has(r.parent)||r.kind==='help'&&r.thread_id===r.parent)continue
      if(!kid.mine)taken.set(kid,true)
      const fix=r.thread_id===r.parent
      add(r.parent,{call:{id:r.id,at:r.started_at,status:r.status},kid:fix?null:kid,
        review:r,fix,to:fix?r.provider:r.reviewer})
    }
    for(const l of steps.values())l.sort((a,b)=>a.call.at-b.call.at)
    // 删掉的会话照样算派活关系，不然它派出去的会话会冒进左栏；只在列表和搜索里藏
    const deleted=new Set(P('SELECT thread_id FROM trash').all().map(r=>r.thread_id))
    return {byThread,byRef,steps,deleted,unlinked:unlinked.filter(s=>!deleted.has(s.kid.thread_id)),dispatched:new Set([...taken.keys()].map(k=>k.thread_id))}
  }
  const head=P('SELECT max(seq) s FROM events')
  const get=()=>{
    const now=head.get().s
    if(!cache||now!==key){cache=build();key=now}
    return cache
  }
  const target=s=>s.to??s.kid?.provider??(s.call.name===JEV?'jev':s.call.name===GPT?'codex':s.call.name===GEM?'antigravity':'claude')
  function shape(g,from,s,seen){
    const {call:c,out,kid}=s,to=target(s)
    const failed=c.status==='error'||c.status==='failed'
    const step={id:c.id,from:g.byRef.get(c.native_ref)?.provider??from,to,label:'',createdAt:c.at,ask:null,answer:null,jev:null,childThreadId:kid?.thread_id??null,status:failed?'error':'done',steps:[]}
    if(s.review){
      const r=s.review
      step.label=r.kind==='help'?'请求协助':(s.fix?'发回复核意见':'复核')+' · 第 '+r.review_round+' 次'
      step.from=s.fix?r.reviewer:r.initiator??from
      step.ask=r.kind==='help'?r.question:cut(strip(r.text))
      step.answer=cut(r.answer)
      if(c.status==='running')step.status='running'
      if(kid&&r.review_round===1&&!seen.has(kid.thread_id)){
        seen.add(kid.thread_id)
        step.steps=(g.steps.get(kid.thread_id)??[]).map(x=>shape(g,kid.provider,x,seen))
      }
      return step
    }
    if(to==='jev'){
      if(c.status==='running'&&Date.now()-c.at<3600000)step.status='running'
      let q={}
      try{q=JSON.parse(c.input)}catch{}
      step.label='判断'
      step.ask=cut(Object.values(q?.questions??{}).filter(x=>x!=null).map(x=>'- '+x.instructions).join('\n')||c.input)
      try{step.answer=cut(Object.entries(JSON.parse(out.split('\n[log:')[0]).answers).map(([k,v])=>`${k}：${v.noul??v.choice??v.score??JSON.stringify(v)}`).join('\n'))}catch{step.answer=cut(out)}
      return step
    }
    const tag=[],kind=field(c.input,c.name===GEM?'role':c.name===GPT?'kind':'subagent_type')
    if(c.name===GPT||c.name===GEM){
      if(KIND[kind])tag.push(KIND[kind])
      const m=out.match(/model: ([\w.-]+)(?: \| effort: (\w+))?/)
      if(m)tag.push(m[2]?m[1]+'/'+m[2]:m[1])
    }else if(kid?.origin==='subagent'||c.name==='Agent'||c.name==='Task'){tag.push('子 Agent');if(typeof kind==='string')tag.push(kind)}
    else if(c.name)tag.push('命令行委派')
    step.label=tag.join(' · ')
    step.jev=gate(out)
    const task=field(c.input,c.name===GPT||c.name===GEM?'task':'prompt')
    step.ask=cut(strip(task||kid?.first))
    const last=kid&&P("SELECT text,created_at FROM items WHERE thread_id=? AND kind='message' AND author=? ORDER BY ord DESC LIMIT 1").get(kid.thread_id,kid.provider)
    const later=/was moved to the background|^Async agent launched/.test(out)
    step.answer=cut(last?.text??(later?null:out.replace(/^(\[[^\n]*\]\n)+/,'').trim()))
    if(kid){
      const turn=kid.provider==='codex'&&P('SELECT status FROM turns t JOIN threads v ON v.current_ref=t.native_ref WHERE v.id=? ORDER BY t.started_at DESC LIMIT 1').get(kid.thread_id)?.status
      const quiet=Date.now()-kid.updated_at
      if(failed||turn==='interrupted')step.status='error'
      else if(turn?turn!=='done'&&quiet<600000:quiet<(last?60000:600000))step.status='running'
      if(!seen.has(kid.thread_id)&&seen.size<200){
        seen.add(kid.thread_id)
        step.steps=(g.steps.get(kid.thread_id)??[]).map(x=>shape(g,kid.provider,x,seen))
      }
    }else if(c.status==='running'&&Date.now()-c.at<3600000)step.status='running'
    return step
  }
  const LOST='无法识别任务委派方'
  // 对话里的一步派活 → 它开出来的会话。分支会话里抄来的那一步，认的是同一次调用
  function child(itemId){
    const i=P('SELECT i.native_key,v.provider FROM items i JOIN natives v ON v.id=i.native_ref WHERE i.id=?').get(itemId)
    if(!i)return
    const g=get()
    for(const l of g.steps.values())for(const {call:c,kid} of l)
      if(c.id===itemId||c.native_key===i.native_key&&g.byRef.get(c.native_ref)?.provider===i.provider)return kid?.thread_id??null
    return null
  }
  // 每个子会话只沿最近一次派活往上找，避免重复统计整棵子树
  function index(g){
    const parents=new Map(),children=new Map(),questions=[]
    for(const steps of g.steps.values())for(const s of steps)if(s.kid){
      const k=s.kid.thread_id,prev=parents.get(k)
      if(!prev||prev.call.at<=s.call.at)parents.set(k,s)
    }
    function visit(id,root,provider){
      for(const s of id==='unlinked'?g.unlinked:g.steps.get(id)??[]){
        const k=s.kid?.thread_id
        if(k&&(g.deleted.has(k)||children.has(k)||id!=='unlinked'&&parents.get(k)!==s))continue
        const from=s.review?(s.fix?s.review.reviewer:s.review.initiator??provider):g.byRef.get(s.call.native_ref)?.provider??provider
        const entry={...root,stepId:s.call.id,childThreadId:k??null,from,to:target(s)}
        if(k){
          children.set(k,entry)
          visit(k,root,s.kid.provider)
        }else{
          const step=shape(g,provider,s,new Set())
          questions.push({...entry,createdAt:step.createdAt,ask:step.ask,answer:step.answer})
        }
      }
    }
    for(const id of g.steps.keys())if(!g.dispatched.has(id)&&!g.deleted.has(id)){
      const t=g.byThread.get(id)
      visit(id,{flowId:id,flowTitle:t.title||'未命名',project:t.project||null},t.provider)
    }
    visit('unlinked',{flowId:'unlinked',flowTitle:LOST,project:null},'claude')
    return {children,questions}
  }
  function search(q,project=null){
    const term=Array.from(q?.trim()??'').slice(0,200).join('')
    if(!term||term.includes('\0'))return {results:[],more:false}
    const g=get(),{children,questions}=g.searchIndex??=index(g)
    const matches=r=>project===null||(r.project??'')===project
    const results=[],seen=new Map(),needle=term.toLowerCase()
    function add(entry,text,author,createdAt,itemId=null,ord=null){
      const safe=mask(widgetText(text??'')),lower=safe.toLowerCase()
      let pos=lower.indexOf(needle)
      if(pos<0)return
      const start=Math.max(0,pos-60)
      let hits=0
      while(pos>=0){hits++;pos=lower.indexOf(needle,pos+needle.length)}
      const prev=seen.get(entry)
      if(prev){
        prev.hits+=hits
        if(prev.createdAt>createdAt||prev.createdAt===createdAt&&prev.ord>=ord)return
      }
      const hit={itemId,ord,author,createdAt,snippet:safe.slice(start,start+Math.max(200,60+term.length))}
      if(prev)Object.assign(prev,hit)
      else{const row={...entry,...hit,hits};seen.set(entry,row);results.push(row)}
    }
    const [where,param]=searchTerm(db,term)
    const ids=[]
    for(const [id,entry] of children)if(matches(entry))ids.push(id)
    if(ids.length)for(const i of P(`SELECT id,thread_id,ord,author,text,created_at FROM items i
      WHERE i.kind='message' AND ${where} AND thread_id IN (SELECT value FROM json_each(?))`).iterate(param,JSON.stringify(ids))){
      add(children.get(i.thread_id),i.text,i.author,i.created_at,i.id,i.ord)
    }
    for(const {ask,answer,createdAt,...entry} of questions)if(matches(entry)){
      add(entry,answer,entry.to,createdAt)
      add(entry,ask,entry.from,createdAt)
    }
    results.sort((a,b)=>b.createdAt-a.createdAt)
    return {results:results.slice(0,50),more:results.length>50}
  }
  return {
    child,search,
    dispatched:()=>get().dispatched,
    list(){
      const g=get(),out=[]
      const row=(threadId,title,provider,l)=>({threadId,title,provider,project:g.byThread.get(threadId)?.project||null,updatedAt:Math.max(...l.map(s=>s.kid?.updated_at??s.call.at)),count:l.length,to:[...new Set(l.map(target))]})
      for(const [id,l] of g.steps)if(!g.dispatched.has(id)&&!g.deleted.has(id)){const t=g.byThread.get(id);out.push(row(id,t.title||'未命名',t.provider,l))}
      out.sort((a,b)=>b.updatedAt-a.updatedAt)
      if(g.unlinked.length)out.push(row('unlinked',LOST,'claude',g.unlinked))
      return out
    },
    one(id){
      const g=get()
      if(id==='unlinked')return {threadId:id,title:LOST,provider:'claude',steps:g.unlinked.slice().sort((a,b)=>a.call.at-b.call.at).slice(-200).map(s=>shape(g,'claude',s,new Set()))}
      const t=g.byThread.get(id)
      return t?{threadId:id,title:t.title||'未命名',provider:t.provider,steps:(g.steps.get(id)??[]).map(s=>shape(g,t.provider,s,new Set([id])))}:null
    }
  }
}
