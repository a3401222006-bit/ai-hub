import {kept} from './db.mjs'
// 工作状态台：统计三家现在在忙什么、谁在等谁、谁在等你，以及刚做完和没做成的事。
import path from 'node:path'
import {mask} from './mask.mjs'
import {widgetText} from '../web/widget-markers.js'
import {strip} from './card.mjs'

const ASK={mcp__gpt__ask_gpt:'codex',mcp__gemini__ask_gemini:'antigravity'}
const ASK_USER=new Set(['AskUserQuestion','ask_question'])
const MIN=60000

const clip=(s,n)=>{
  const arr=Array.from(s||'')
  return arr.length>n?arr.slice(0,Math.max(0,n-1)).join('')+'…':(s||'')
}
const flat=s=>typeof s==='string'?strip(s).replace(/\s+/g,''):''

function parseJson(raw){
  if(!raw||typeof raw!=='string')return null
  try{const v=JSON.parse(raw);return v&&typeof v==='object'?v:null}catch{}
  return null
}

// 入参截断到 4000 字时不是完整 JSON，按字段名兜底取文本
function field(raw,key){
  const o=parseJson(raw)
  if(o&&!Array.isArray(o)&&key in o)return o[key]
  const m=(raw??'').match(new RegExp('"'+key+'"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)'))
  if(!m)return null
  try{return JSON.parse('"'+m[1].replace(/\\u[0-9a-f]{0,3}$/i,'')+'"')}catch{return m[1]}
}

function activityOfTool(name){
  if(!name)return '思考中'
  if(ASK[name]||/ask_gpt|ask_gemini/i.test(name))return '已委派'
  if(/web|fetch|browser|url|搜网页|读网页|搜索网页|读取网页|操作浏览器|用浏览器|使用浏览器/i.test(name))return '搜索网页中'
  if(/^(Agent|Task|spawn_agent|wait_agent|CollabAgentToolCall|invoke_subagent|delegate)$/i.test(name)||/subagent|delegate/i.test(name))return '已委派'
  if(/^(TodoWrite|update_plan|update_focus|update_steps|TaskCreate|TaskUpdate|TaskList|EnterPlanMode|ExitPlanMode)$/i.test(name))return '思考中'
  if(/bash|shell|command|exec|powershell|terminal|write_stdin|运行命令|跑命令/i.test(name))return '运行命令中'
  if(/edit|write|patch|replace|filechange|改文件|写文件|编辑文件|写入文件/i.test(name))return '编辑文件'
  if(/read|grep|glob|view|list|search|find_by_name|读文件|看文件|搜索|找文件|看目录|看图片|读取文件|查看|查找文件/i.test(name))return '读取文件中'
  return '思考中'
}

function shortNote(act,raw){
  if(!raw)return ''
  const line=mask(String(raw)).split(/\r?\n/).map(s=>s.trim()).find(Boolean)||''
  if(!line)return ''
  if((act==='编辑文件'||act==='读取文件中')&&!/^https?:\/\//i.test(line)&&/[\\/]/.test(line)){
    const base=path.win32.basename(line.replace(/[\\/]+$/,''))
    if(base)return clip(base,40)
  }
  return clip(line.replace(/\s+/g,' '),40)
}

function toolNote(input,act){
  if(!input)return ''
  const o=parseJson(input)
  if(Array.isArray(o)){
    const names=o.map(c=>typeof c==='string'?c:c?.path).filter(Boolean).map(p=>path.win32.basename(String(p))).slice(0,3).join('、')
    return clip(mask(names),40)
  }
  if(o){
    if(Array.isArray(o.changes)&&o.changes.length){
      const names=o.changes.map(c=>c?.path).filter(Boolean).map(p=>path.win32.basename(String(p))).slice(0,3).join('、')
      return clip(mask(names),40)
    }
    for(const k of ['file_path','path','TargetFile','AbsolutePath','Path','DirectoryPath','command','CommandLine','cmd','query','url','Url','pattern','task','prompt','description']){
      if(typeof o[k]==='string'&&o[k].trim())return shortNote(act,o[k])
    }
  }
  for(const k of ['file_path','path','TargetFile','AbsolutePath','Path','DirectoryPath','command','CommandLine','cmd','query','url','Url','pattern','task','prompt','description']){
    const v=field(input,k)
    if(typeof v==='string'&&v.trim())return shortNote(act,v)
  }
  const s=String(input).trim()
  if(s&&!s.startsWith('{')&&!s.startsWith('['))return shortNote(act,s)
  return ''
}

function askQuestion(toolInput,liveDetail){
  const o=parseJson(toolInput)
  if(o&&!Array.isArray(o)){
    if(Array.isArray(o.questions)){
      const qs=o.questions.map(q=>typeof q==='string'?q:q?.question).filter(Boolean)
      if(qs.length)return clip(mask(qs.join('；')),300)
    }
    for(const k of ['question','prompt','message','text']){
      if(typeof o[k]==='string'&&o[k].trim())return clip(mask(o[k].trim()),300)
    }
  }
  const q=field(toolInput,'question')||field(toolInput,'prompt')
  if(typeof q==='string'&&q.trim())return clip(mask(q.trim()),300)
  if(liveDetail)return clip(mask(liveDetail),300)
  return '正在等你回答问题'
}

function stripMd(s){
  return s
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g,'$1')
    .replace(/^ {0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm,'')
    .replace(/(^|[^\w])_+([^_\n]+?)_+(?=[^\w]|$)/g,'$1$2')
    .replace(/[*`~]/g,'')
    .replace(/\s+/g,' ')
    .trim()
}

function firstSent(s){
  const m=/^(.+?(?:[。！？!?]|\.(?=\s|$)))/.exec(s)
  return clip((m?m[1]:s).trim(),80)
}

// 回答最后一段里的第一句（去 Markdown，≤80 字；末尾代码块等导致最后一段为空时退回前面第一句）
export function summary(text){
  const raw=mask(widgetText(String(text??''))).trim()
  if(!raw)return ''
  const noCode=raw.replace(/^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\1[ \t]*$|(?![\s\S]))/gm,'')
  const paras=noCode.split(/\r?\n[ \t]*\r?\n/)
    .map(p=>p.split(/\r?\n/).filter(l=>!/^\s*(?:[-*_]{3,}|\|?[\s:|-]+\|?)\s*$/.test(l)).join('\n'))
    .map(stripMd)
    .filter(Boolean)
  if(paras.length)return firstSent(paras.at(-1))
  const fallback=stripMd(raw.replace(/^ *(`{3,}|~{3,})[^\n]*$/gm,''))
  return fallback?firstSent(fallback):''
}

function liveActivity(run){
  if(run.status==='starting')return {activity:'正在启动',note:'',ask:null,askTo:null}
  if(run.status==='finishing'||run.status==='stopping')return {activity:'收尾中',note:'',ask:null,askTo:null}
  const last=(run.live||[]).at(-1)
  if(!last||last.kind==='user')return {activity:'思考中',note:'',ask:null,askTo:null}
  if(last.kind==='text')return {activity:last.text?.trim()?'正在生成回复':'思考中',note:'',ask:null,askTo:null}
  if(last.kind==='tool'){
    const raw=last.text||''
    const sep=raw.indexOf('：')
    const name=(sep>=0?raw.slice(0,sep):raw).trim()
    const detail=sep>=0?raw.slice(sep+1).trim():''
    if(ASK_USER.has(name))return {activity:'思考中',note:'',ask:{name,detail},askTo:null}
    const act=activityOfTool(name)
    return {activity:act,note:shortNote(act,detail),ask:null,askTo:ASK[name]||null}
  }
  return {activity:'思考中',note:'',ask:null,askTo:null}
}

function groupChain(db,run){
  const r=run.o?.relay
  if(!r||r.multi||!r.n||!r.from)return []
  const chain=[{provider:r.from},{provider:run.o.provider}]
  if(r.n>1){
    const prev=db.prepare('SELECT provider,relay FROM runs WHERE thread_id=? AND id!=? ORDER BY started_at DESC,rowid DESC LIMIT 5').all(run.threadId,run.id)
    let wantN=r.n-1,wantProv=r.from
    for(const row of prev){
      const pr=parseJson(row.relay)
      if(pr&&!pr.multi&&pr.n===wantN&&row.provider===wantProv&&pr.from){
        chain.unshift({provider:pr.from})
        wantProv=pr.from
        wantN--
        if(wantN<=0)break
      }
    }
  }
  return chain
}

// 谁在忙、谁在问谁、谁在等你回答。全部查询只走索引，不扫整张 items 表
export function activity(db,chat,now=Date.now()){
  const P=s=>db.prepare(s)
  const threadMeta=P(`SELECT t.id,t.title,t.project,v.provider,v.origin,v.native_id nativeId,v.parent_native_id parentNativeId
    FROM threads t LEFT JOIN natives v ON v.id=t.current_ref WHERE ${kept} AND t.id=?`)
  const latestItem=P('SELECT kind,author,tool_name toolName,tool_status toolStatus,tool_input toolInput,created_at at FROM items WHERE thread_id=? ORDER BY ord DESC LIMIT 1')
  const latestAsk=P("SELECT tool_status status FROM items WHERE thread_id=? AND kind='tool' AND tool_name=? AND created_at>=? ORDER BY ord DESC LIMIT 1")
  const firstUser=P("SELECT text FROM items WHERE thread_id=? AND kind='message' AND author='user' ORDER BY ord LIMIT 1")

  const compareThreads=new Set(),comparesOut=[]
  for(const c of chat?.compares?.list?.()??[]){
    if(!c.running)continue
    for(const m of c.members)compareThreads.add(m.threadId)
    const total=c.members.length
    const doneCount=c.members.filter(m=>!['starting','running'].includes(m.status)).length
    const activeMembers=c.members.filter(m=>['starting','running'].includes(m.status))
    const activeRuns=activeMembers.map(m=>chat.active?.get(m.threadId)).filter(Boolean)
    const since=Math.min(c.createdAt,...activeRuns.map(r=>r.startedAt))
    let act='正在启动',note=''
    if(activeRuns.some(r=>r.status!=='starting')){
      const infos=activeRuns.filter(r=>r.status!=='starting').map(liveActivity)
      const hit=infos.find(x=>x.activity==='正在生成回复')||infos.find(x=>x.activity!=='思考中'&&x.activity!=='正在启动')||infos[0]
      act=hit?.activity||'思考中'
      note=hit?.note||''
    }
    comparesOut.push({
      threadId:c.id,compareId:c.id,title:c.title||'同题对比',project:c.project||null,
      providers:c.members.map(m=>m.provider),activeProviders:activeMembers.map(m=>m.provider),
      finished:`${doneCount}/${total}`,activity:act,note,since,mine:true,queued:0,chain:[]
    })
  }

  const mineIds=new Set(compareThreads)
  const reviewRuns=new Map() // parentThreadId -> active run
  const jobs=chat?.reviews?.jobs??new Map()
  for(const [parentId,job] of jobs){
    mineIds.add(parentId)
    if(job.row?.review_thread)mineIds.add(job.row.review_thread)
    if(job.current)mineIds.add(job.current)
  }

  const candidates=new Map(),asking=[]
  for(const run of chat?.active?.values?.()??[]){
    mineIds.add(run.threadId)
    if(compareThreads.has(run.threadId))continue
    if(run.o?.reviewId&&run.o?.job?.row?.thread_id){
      reviewRuns.set(run.o.job.row.thread_id,run)
      continue
    }
    const meta=threadMeta.get(run.threadId)
    const title=meta?.title||Array.from((run.o?.text||'[图片]').replace(/\s+/g,' ').trim()).slice(0,40).join('')||'未命名'
    const project=meta?.project||(run.o?.cwd?path.basename(run.o.cwd):null)
    const la=liveActivity(run)
    const dbLast=latestItem.get(run.threadId)
    const dbAsk=dbLast&&dbLast.kind==='tool'&&ASK_USER.has(dbLast.toolName)&&dbLast.toolStatus==='running'&&dbLast.at>=run.startedAt-2000
    // 回答已入库时，实时记录可能还停在提问上
    const answered=la.ask&&['done','error'].includes(latestAsk.get(run.threadId,la.ask.name,run.startedAt)?.status)
    if(run.approval||(la.ask&&!answered)||dbAsk){
      asking.push({
        threadId:run.threadId,title,provider:run.o.provider,kind:'ask',
        text:run.approval?.title??askQuestion(dbAsk?dbLast.toolInput:null,la.ask?.detail),
        at:run.approval?.at??(dbAsk?dbLast.at:run.startedAt),outside:false
      })
      continue
    }
    candidates.set(run.threadId,{
      threadId:run.threadId,title,project,provider:run.o.provider,origin:meta?.origin??'app',
      nativeId:meta?.nativeId??null,parentNativeId:meta?.parentNativeId??null,
      activity:la.activity,note:la.note,since:run.startedAt,mine:true,
      queued:(run.queue||[]).filter(q=>!q.relay?.hidden).length,
      chain:groupChain(db,run),askTo:la.askTo,openAsk:null
    })
  }

  for(const [parentId,job] of jobs){
    const meta=threadMeta.get(parentId)
    const activeRun=reviewRuns.get(parentId)||chat?.active?.get(job.current)||chat?.active?.get(job.row?.review_thread)||chat?.active?.get(parentId)
    const la=activeRun?liveActivity(activeRun):{activity:'正在启动',note:'',ask:null,askTo:null}
    const owner=meta?.provider||null
    const reviewer=job.row?.reviewer||null
    const isFixing=job.row?.status==='fixing'
    const worker=activeRun?.o?.provider||(isFixing?owner:reviewer)||owner
    let chain=[]
    if(owner&&reviewer&&owner!==reviewer){
      chain=isFixing?[{provider:reviewer},{provider:owner}]:[{provider:owner},{provider:reviewer}]
    }
    candidates.set(parentId,{
      threadId:parentId,title:meta?.title||'未命名',project:meta?.project||null,
      provider:worker,origin:meta?.origin??'app',nativeId:meta?.nativeId??null,parentNativeId:null,
      activity:la.activity,note:la.note,since:activeRun?.startedAt??job.row?.updated_at??now,
      mine:true,queued:0,chain,askTo:null,openAsk:null
    })
  }

  // 正在等别家回话的派活（走 items_tool_time 索引），最长等 30 分钟
  const openAskByThread=new Map()
  for(const r of P(`SELECT i.thread_id id,i.ord,i.tool_name name,i.tool_input input,i.created_at at,
    t.title,t.project,n.provider,n.origin,n.native_id nativeId,n.parent_native_id parentNativeId,
    (SELECT started_at FROM turns v WHERE v.id=i.turn_id) turnStart
    FROM items i JOIN threads t ON t.id=i.thread_id JOIN natives n ON n.id=i.native_ref
    WHERE ${kept} AND i.kind='tool' AND i.tool_name IN (?,?) AND i.created_at>? AND i.tool_status='running'
    AND NOT EXISTS (SELECT 1 FROM items u WHERE u.thread_id=i.thread_id AND u.ord>i.ord AND u.kind='message' AND u.author='user')
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.rowid=(SELECT rowid FROM runs WHERE thread_id=i.thread_id ORDER BY started_at DESC,rowid DESC LIMIT 1)
      AND r.status!='running' AND r.ended_at>=i.created_at)
    ORDER BY i.created_at DESC`).all(...Object.keys(ASK),now-30*MIN)){
    if(compareThreads.has(r.id)||openAskByThread.has(r.id))continue
    openAskByThread.set(r.id,r)
  }

  // 不是总管发的（比如桌面版或命令行里正在跑的）：按最新一条记录和超时判断
  for(const r of P(`SELECT t.id,t.title,t.project,n.provider,n.origin,n.native_id nativeId,n.parent_native_id parentNativeId,
    i.kind,i.author,i.tool_name toolName,i.tool_status toolStatus,i.tool_input toolInput,i.created_at at,
    (SELECT started_at FROM turns v WHERE v.id=i.turn_id) turnStart
    FROM threads t
    JOIN natives n ON n.id=t.current_ref AND n.origin!='review'
    JOIN items i ON i.rowid=(SELECT rowid FROM items WHERE thread_id=t.id ORDER BY ord DESC LIMIT 1)
    WHERE ${kept} AND t.kind!='compare' AND t.updated_at>?
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.rowid=(SELECT rowid FROM runs WHERE thread_id=t.id ORDER BY started_at DESC,rowid DESC LIMIT 1)
      AND r.status!='running' AND r.ended_at>=i.created_at)`).all(now-10*MIN)){
    if(mineIds.has(r.id))continue
    const open=r.kind==='tool'&&r.toolStatus==='running'
    if(!(now-r.at<(open?10:2)*MIN&&(open||r.kind!=='message'||r.author==='user')))continue
    if(open&&ASK_USER.has(r.toolName)){
      openAskByThread.delete(r.id)
      asking.push({
        threadId:r.id,title:r.title||'未命名',provider:r.provider,kind:'ask',
        text:askQuestion(r.toolInput),at:r.at,outside:true
      })
      continue
    }
    const act=open?activityOfTool(r.toolName):'思考中'
    candidates.set(r.id,{
      threadId:r.id,title:r.title||'未命名',project:r.project||null,provider:r.provider,
      origin:r.origin,nativeId:r.nativeId,parentNativeId:r.parentNativeId,
      activity:act,note:open?toolNote(r.toolInput,act):'',since:r.turnStart??r.at,
      mine:false,queued:0,chain:[],askTo:open?ASK[r.toolName]||null:null,openAsk:null
    })
  }

  // 等别家回话可能超过 10 分钟，没进上面候选的补进来
  for(const [id,r] of openAskByThread){
    const existing=candidates.get(id)
    if(existing){existing.openAsk=r;continue}
    if(mineIds.has(id))continue
    candidates.set(id,{
      threadId:id,title:r.title||'未命名',project:r.project||null,provider:r.provider,
      origin:r.origin,nativeId:r.nativeId,parentNativeId:r.parentNativeId,
      activity:'已委派',note:toolNote(r.input,'已委派'),since:r.turnStart??r.at,
      mine:false,queued:0,chain:[],askTo:ASK[r.name]||null,openAsk:r
    })
  }

  // 把「谁派给谁」串成链：同一条派活只保留根任务一行，不重复占行
  const firstTextCache=new Map()
  const firstTextOf=id=>{
    if(!firstTextCache.has(id))firstTextCache.set(id,flat(firstUser.get(id)?.text||''))
    return firstTextCache.get(id)
  }
  const childOf=new Map(),parentOf=new Map()
  const list=[...candidates.values()]
  for(const p of list){
    const toProvider=p.openAsk?ASK[p.openAsk.name]:p.askTo
    if(!toProvider)continue
    const callAt=p.openAsk?.at??p.since
    const task=flat(field(p.openAsk?.input,'task')||field(p.openAsk?.input,'prompt')||'')
    const pool=list.filter(c=>c!==p&&!parentOf.has(c.threadId)&&!c.mine&&c.provider===toProvider)
    let hit=pool.find(c=>c.parentNativeId&&p.nativeId&&c.parentNativeId===p.nativeId)
    if(!hit&&task.length>=4){
      const near=pool.filter(c=>c.since>=callAt-60000&&c.since<=callAt+30*MIN)
      hit=near.find(c=>firstTextOf(c.threadId).includes(task))
      if(!hit)hit=near.find(c=>firstTextOf(c.threadId).includes(task.slice(0,60)))
    }
    if(!hit){
      const wantOrigin=toProvider==='codex'?'ask_gpt':'ask_gemini'
      hit=pool.filter(c=>c.origin===wantOrigin&&c.since>=callAt-60000&&c.since<=callAt+30*MIN)
        .sort((a,b)=>Math.abs(a.since-callAt)-Math.abs(b.since-callAt))[0]
    }
    if(hit){childOf.set(p.threadId,hit);parentOf.set(hit.threadId,p)}
  }
  // 同家子 agent 也归到父会话下，避免重复
  for(const c of list){
    if(parentOf.has(c.threadId)||!c.parentNativeId)continue
    const p=list.find(x=>x!==c&&x.nativeId===c.parentNativeId&&!childOf.has(x.threadId))
    if(p){childOf.set(p.threadId,c);parentOf.set(c.threadId,p)}
  }

  const runningRows=[]
  for(const root of list){
    if(parentOf.has(root.threadId))continue
    const nodes=[root],seen=new Set([root.threadId])
    let cur=root
    while(childOf.has(cur.threadId)){
      const next=childOf.get(cur.threadId)
      if(seen.has(next.threadId))break
      seen.add(next.threadId)
      nodes.push(next)
      cur=next
    }
    const leaf=nodes.at(-1)
    let chain=root.chain.slice()
    if(nodes.length>1){
      if(!chain.length)chain.push({provider:root.provider,...(root.title?{title:root.title}:{})})
      for(const n of nodes.slice(1)){
        if(chain.at(-1)?.provider!==n.provider)chain.push({provider:n.provider,...(n.title?{title:n.title}:{})})
      }
    }
    let provider=leaf.provider,act=leaf.activity,note=leaf.note
    const tailTo=leaf.openAsk?ASK[leaf.openAsk.name]:leaf.askTo
    if(tailTo&&tailTo!==leaf.provider&&!childOf.has(leaf.threadId)){
      if(!chain.length)chain.push({provider:leaf.provider,...(leaf.title?{title:leaf.title}:{})})
      chain.push({provider:tailTo})
      provider=tailTo
      act='已委派'
      note=leaf.openAsk?toolNote(leaf.openAsk.input,'已委派'):leaf.note
    }
    if(chain.length<=1)chain=[]
    runningRows.push({
      threadId:root.threadId,title:root.title,project:root.project,provider,
      activity:act,note,since:root.since,mine:root.mine,queued:root.queued,chain,
      ...nodes.length>1&&{members:nodes.map(n=>n.threadId)}
    })
  }

  const running=[...comparesOut,...runningRows].sort((a,b)=>b.since-a.since)
  return {running,asking}
}

export function board(db,chat,now=Date.now()){
  const {running,asking}=activity(db,chat,now)
  const inboxItems=chat?.reviews?.inbox?.().items??[]
  const getRun=db.prepare('SELECT answer,error,changed_files FROM runs WHERE id=?')
  const getReview=db.prepare('SELECT id,opinion FROM reviews WHERE thread_id=? ORDER BY rowid DESC LIMIT 1')
  const getCompareProviders=db.prepare('SELECT provider FROM compare_members WHERE compare_id=? ORDER BY ord')

  const waiting=[],done=[],failed=[]
  const fileCount=raw=>{try{return JSON.parse(raw||'[]').length}catch{return 0}}

  // 刚交卷只摆 20 条，先挑好再去取正文，攒了几千条没看也不慢
  const shown=new Set(inboxItems.filter(x=>x.kind==='done').sort((a,b)=>b.at-a.at).slice(0,20))
  for(const item of inboxItems){
    if(item.kind==='done'&&!shown.has(item))continue
    if(item.kind==='needs_you'){
      const rv=item.quiet?null:getReview.get(item.threadId)
      waiting.push({
        ...item,
        ...(rv?{reviewId:rv.id,canFix:Boolean(rv.opinion)}:{})
      })
    }else if(item.kind==='done'){
      const run=item.runId?getRun.get(item.runId):null
      const providers=item.compareId?getCompareProviders.all(item.compareId).map(r=>r.provider):undefined
      done.push({
        ...item,
        ...(providers?{providers}:{}),
        summary:summary(run?.answer||item.text),
        files:fileCount(run?.changed_files)
      })
    }else if(item.kind==='error'){
      const run=item.runId?getRun.get(item.runId):null
      const providers=item.compareId?getCompareProviders.all(item.compareId).map(r=>r.provider):undefined
      failed.push({
        ...item,
        ...(providers?{providers}:{}),
        summary:summary(item.text||run?.error||''),
        files:fileCount(run?.changed_files)
      })
    }
  }

  // 把 AI 提问合并进 waiting，避免同一会话既在 needs_you 又重复出现
  for(const a of asking){
    const at=waiting.findIndex(w=>w.threadId===a.threadId)
    if(at<0)waiting.push(a)
    else if(waiting[at].quiet)waiting[at]=a // 收件箱只知道它停着，这里知道它在等什么
  }

  waiting.sort((a,b)=>b.at-a.at)
  done.sort((a,b)=>b.at-a.at)
  failed.sort((a,b)=>b.at-a.at)

  return {waiting,running,done,failed}
}
