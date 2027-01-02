// 桌面水滴（试用版）的数据助手：只读总管的库，不改正式版任何东西。
// 由桌面水滴（launcher/overlay.cs）启动，从标准输入收到一行就回一行 JSON；对方退出，管道一断它也跟着退。
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import {DatabaseSync} from 'node:sqlite'
import {find} from './cli.mjs'
import {mask} from './mask.mjs'
import {kept,LATEST_QUOTAS} from './db.mjs'

const all=['claude','codex','antigravity']
export function members(findFn=find){
  const ids=all.filter(id=>findFn(id))
  return ids.length?ids:[...all]
}
// 总管里另外接的 AI；颜色没写的，按编号从和网页同一组里挑
const colors=['#4fc6d6','#ef7895','#b5cc5a','#c9b08a','#8f9bd9']
const light=c=>[.2126,.7152,.0722].reduce((sum,k,i)=>sum+k*((c[i]/255+.055)/1.055)**2.4,0)
// 和网页 roster.js 的 tone 一样：够亮就用原色，太暗才一点点掺白
export function tone(color){
  const from=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16))
  let c=from
  for(let k=1;k<=20&&light(c)<.24;k++)c=from.map(v=>Math.round(v+(255-v)*k*.05))
  return c[0]<<16|c[1]<<8|c[2]
}
export function roster(q){
  const agents=(q.agents??[]).filter(a=>a.ready).map(({id,name,color})=>{
    let hash=0
    for(const c of id)hash=(hash*31+c.charCodeAt(0))>>>0
    return {id,name,color:tone(color??colors[hash%colors.length])}
  })
  return {agents,ids:q.members?.length?q.members:null}
}

const ASK={mcp__gpt__ask_gpt:'codex',mcp__gemini__ask_gemini:'antigravity'}
const MIN=60000,TAIL=45000 // 合作刚结束再连一会儿，不然短的一闪就没了
const CALLED=['ask_gpt','ask_gemini','exec'] // 这几种会话是别的 AI 或程序叫起来的

// 谁在忙、谁在问谁、额度剩多少。每秒会查一次，只用查得快的
export function overlay(db,pending,now=Date.now(),providers=[...all]){
  const P=s=>db.prepare(s),running=[],links=[]
  const add=(threadId,provider,title,extra={})=>{
    if(running.some(r=>r.threadId===threadId&&r.provider===provider))return
    const row={threadId,provider,title}
    // 运行来源只供详情使用，保留原状态的 JSON 形状。
    for(const [key,value] of Object.entries(extra))Object.defineProperty(row,key,{value})
    running.push(row)
  }
  const link=(from,to)=>{if(from&&to&&from!==to&&!links.some(l=>l.from===from&&l.to===to))links.push({from,to})}
  const mine=new Set(),active=[],called=[]
  for(const r of P(`SELECT r.thread_id id,r.provider,r.relay,t.title,r.started_at since,r.model,r.review_id FROM runs r JOIN threads t ON t.id=r.thread_id WHERE r.status='running'`).all()){
    mine.add(r.id)
    const relay=JSON.parse(r.relay??'null')
    add(r.id,r.provider,r.title,{mine:!r.review_id,since:r.since,model:r.model,from:relay&&!relay.multi?relay.from:null})
    if(relay&&!relay.multi)link(relay.from,r.provider) // 群里有人叫它
    active.push({provider:r.provider,at:r.since})
  }
  // 群里接着上一家往下说的
  for(const r of P(`SELECT r.provider,(SELECT p.provider FROM runs p WHERE p.thread_id=r.thread_id AND p.status='done' AND p.started_at<r.started_at ORDER BY p.started_at DESC,p.rowid DESC LIMIT 1) before
    FROM runs r JOIN threads t ON t.id=r.thread_id WHERE r.status='running' AND t.grp IS NOT NULL AND r.review_id IS NULL`).all())link(r.before,r.provider)
  // 刚交完棒、刚复核完的
  for(const r of P(`SELECT r.provider,r.relay,v.reviewer,n.provider owner FROM runs r JOIN threads t ON t.id=r.thread_id JOIN natives n ON n.id=t.current_ref
    LEFT JOIN reviews v ON v.id=r.review_id WHERE r.ended_at>? AND r.status='done' AND (r.relay IS NOT NULL OR r.review_id IS NOT NULL)`).all(now-TAIL)){
    const relay=JSON.parse(r.relay??'null')
    if(relay&&!relay.multi)link(relay.from,r.provider)
    link(r.owner,r.reviewer)
  }
  for(const r of P(`SELECT v.thread_id id,v.reviewer,n.provider FROM reviews v JOIN threads t ON t.id=v.thread_id JOIN natives n ON n.id=t.current_ref
    WHERE v.status IN ('reviewing','fixing')`).all()){mine.add(r.id);link(r.provider,r.reviewer)}
  // 不是从总管发的，比如 Claude 应用里正在跑的：看记录里最后一条是不是还没说完
  for(const r of P(`SELECT t.id,t.title,n.provider,n.origin,i.kind,i.author,i.tool_status status,i.created_at at FROM threads t
    JOIN natives n ON n.id=t.current_ref AND n.origin!='review'
    JOIN items i ON i.rowid=(SELECT rowid FROM items WHERE thread_id=t.id ORDER BY ord DESC LIMIT 1) WHERE ${kept} AND t.kind!='compare' AND t.updated_at>?
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.rowid=(SELECT rowid FROM runs WHERE thread_id=t.id ORDER BY started_at DESC,rowid DESC LIMIT 1)
      AND r.status!='running' AND r.ended_at>=i.created_at)`).all(now-10*MIN)){
    if(mine.has(r.id))continue
    const open=r.kind==='tool'&&r.status==='running'
    const other=CALLED.includes(r.origin),busy=open||r.kind!=='message'||r.author==='user'
    if(now-r.at<(open?10:other?5:2)*MIN&&busy){ // 被叫来的一想就是几分钟，中间没有记录
      add(r.id,r.provider,r.title)
      if(other)called.push(r)
      else active.push({provider:r.provider,at:r.at})
    }else if(now-r.at<TAIL){
      if(other)called.push(r)
      else active.push({provider:r.provider,at:r.at})
    }
  }
  // 正在等别家回话的派活，一等可能十几分钟
  for(const r of P(`SELECT i.thread_id id,i.tool_name name,t.title,n.provider FROM items i JOIN threads t ON t.id=i.thread_id JOIN natives n ON n.id=i.native_ref
    WHERE ${kept} AND i.kind='tool' AND i.tool_name IN (?,?) AND i.created_at>? AND i.tool_status='running'
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.thread_id=i.thread_id AND r.ended_at>=i.created_at AND r.status!='running')
    AND NOT EXISTS (SELECT 1 FROM items u WHERE u.thread_id=i.thread_id AND u.ord>i.ord AND u.kind='message' AND u.author='user')`).all(...Object.keys(ASK),now-30*MIN)){
    add(r.id,r.provider,r.title)
    Object.defineProperty(running.find(x=>x.threadId===r.id&&x.provider===r.provider),'to',{value:ASK[r.name],configurable:true})
    add(r.id,ASK[r.name],r.title,{from:r.provider})
    link(r.provider,ASK[r.name])
  }
  // 谁叫的：眼下在动的另一家里最近的那个。命令行起的找不到就不连，可能是用户自己跑的
  active.sort((a,b)=>b.at-a.at)
  for(const r of called){
    if(links.some(l=>l.to===r.provider))continue
    link(active.find(a=>a.provider!==r.provider)?.provider??(r.origin==='exec'?null:'claude'),r.provider)
  }
  const quotas=P(LATEST_QUOTAS).all()
  pending=pending.map(p=>providers.includes(p.provider)?p:{...p,provider:providers[0]})
  return {providers,quotas,running,links,pending}
}

function toolName(name){
  if(!name)return null
  if(ASK[name]||/agent|task$|delegate/i.test(name))return '已委派'
  if(/edit|write|patch|replace/i.test(name))return '编辑文件'
  if(/bash|shell|command|exec/i.test(name))return '运行命令中'
  if(/web|fetch|browser/i.test(name))return '搜索网页中'
  if(/read|grep|glob|view|list|search/i.test(name))return '读取文件中'
  return '其他'
}

// usage_revision 随总管回填变动，跨日或用量变化时再读七天的记录。
const dayCache=new WeakMap()
function week(db,provider,now){
  const today=new Date(now)
  const date=i=>new Date(today.getFullYear(),today.getMonth(),today.getDate()+i)
  const stamp=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
  const version=db.prepare("SELECT value FROM meta WHERE key='usage_revision'").get()?.value
  const cached=dayCache.get(db)
  const stampKey=version+'/'+stamp(today)
  if(cached?.stampKey===stampKey&&cached.providers.has(provider))return cached.providers.get(provider)
  const days=Array.from({length:7},(_,i)=>({day:stamp(date(i-6)),tokens:0,count:0}))
  const starts=days.map((_,i)=>+date(i-6))
  const seen=new Set()
  let model=null,latest=-Infinity
  for(const u of db.prepare(`SELECT key,at,model,coalesce(tok_new,0)+coalesce(tok_out,0) tokens FROM natives n JOIN usage u ON u.native_ref=n.id
    WHERE n.provider=? AND u.at>=? AND u.at<?`).iterate(provider,+date(-6),+date(1))){
    if(seen.has(u.key))continue
    seen.add(u.key)
    let index=6
    while(index>0&&u.at<starts[index])index--
    const day=days[index]
    day.tokens+=u.tokens
    day.count++
    if(u.model&&u.at>latest){model=u.model;latest=u.at}
  }
  const result={days,model}
  if(cached?.stampKey!==stampKey)dayCache.set(db,{stampKey,providers:new Map()})
  dayCache.get(db).providers.set(provider,result)
  return result
}

export function detail(db,state,provider,now=Date.now()){
  const {days,model}=week(db,provider,now)
  const info=db.prepare(`SELECT t.project,i.created_at at,i.tool_name tool,i.tool_status status,
    (SELECT started_at FROM turns v WHERE v.id=i.turn_id) since
    FROM threads t LEFT JOIN items i ON i.rowid=(SELECT rowid FROM items WHERE thread_id=t.id ORDER BY ord DESC LIMIT 1) WHERE t.id=?`)
  const tasks=state.running.filter(r=>r.provider===provider).map(r=>{
    const i=info.get(r.threadId)
    return {threadId:r.threadId,title:r.title,project:i.project,since:r.since??i.since??i.at,
      tool:r.from?null:r.to?'已委派':i.status==='running'?toolName(i.tool):null,from:r.from??null,to:r.to??null,mine:!!r.mine}
  })
  const recent=db.prepare(`SELECT t.id threadId,t.title,t.updated_at at,coalesce(s.at,0)<t.updated_at unread,
    (SELECT status FROM runs WHERE thread_id=t.id ORDER BY started_at DESC,rowid DESC LIMIT 1) status
    FROM threads t JOIN natives n ON n.id=t.current_ref LEFT JOIN seen s ON s.thread_id=t.id
    WHERE ${kept} AND n.provider=? AND n.origin IN ('app','hub','scheduled') AND t.kind='single' AND t.archived=0 AND t.updated_at IS NOT NULL
    ORDER BY t.updated_at DESC LIMIT ?`).all(provider,tasks.length+3)
    .filter(r=>!tasks.some(a=>a.threadId===r.threadId)).slice(0,3)
    .map(({status,unread,...r})=>({...r,unread:!!unread,kind:status==='done'?'done':['error','interrupted'].includes(status)?'error':'chat'}))
  // 新会话开在这家最近用的文件夹（还在的那个），卡片上写明是哪
  const folder=db.prepare(`SELECT v.cwd FROM natives v JOIN threads t ON t.current_ref=v.id WHERE v.provider=? AND v.origin='app' AND v.cwd IS NOT NULL AND v.cwd NOT LIKE '%.chatgpt-projects%'
    GROUP BY v.cwd ORDER BY max(t.updated_at) DESC`).iterate(provider).map(r=>r.cwd).find(d=>fs.existsSync(d))??os.homedir()
  return {folder,provider,model:state.running.find(r=>r.provider===provider&&r.model)?.model??model??null,
    tasks,recent,days,last:tasks[0]?.threadId??recent[0]?.threadId??null}
}

export async function action(hub,{do:op,id,provider,text,thread,cwd}){
  let route
  if(op==='open'&&id)route='open'
  if(op==='stop'&&id)route='threads/'+encodeURIComponent(id)+'/stop'
  if(op==='send'&&typeof text==='string'&&text.trim()&&(thread||provider))
    route=thread?'threads/'+encodeURIComponent(thread)+'/send':'chats'
  if(!route)return {done:false,message:'未知操作'}
  const body=op==='open'?{threadId:id}:op==='stop'?{}:thread?{text}:{provider,text,cwd}
  try{
    const res=await fetch(hub+'api/'+route,{method:'POST',redirect:'error',headers:{'x-ai-hub':'1','content-type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(15000)})
    let data
    try { data=await res.json() }
    catch {
      if(op==='send'&&res.ok&&res.status!==204)return {done:false,message:'未收到确认，请查看 GluB'}
    }
    data??={}
    return res.ok?{done:true,message:'',...(op==='open'?{windows:data.windows}:{})}:{done:false,message:data.message??res.statusText}
  }catch(e){return {done:false,message:e.name==='TimeoutError'?'请求超时':e.message}}
}

if(import.meta.main){
  const hub=process.argv[2]??'http://127.0.0.1:4777/'
  let providers,agents=[],meters={},art=null,sent='',busy='',refresh=0,loading=false
  let db,pending=[],online=false,asked=0
  const get=(p,done)=>http.get(hub+'api/'+p,done)
  // 挂着这条线，总管才知道有人在看，会每 5 分钟刷新额度
  let request,stream,reconnect,closing=false
  const watch=()=>{
    // 一次断线会同时报「出错」和「关闭」：只认第一次，不然每断一次连接就翻一倍
    let gone=false
    const again=()=>{if(gone)return;gone=true;online=false;pending=[];request?.destroy();if(!closing)reconnect=setTimeout(watch,3000)}
    stream=get('events',r=>{online=r.statusCode===200;r.resume();r.on('close',again)}).on('error',again)
  }
  const inbox=()=>{
    if(request)return
    asked=Date.now()
    const req=request=get('inbox',r=>{
      if(r.statusCode!==200){r.resume();return}
      let s=''
      r.setEncoding('utf8')
      r.on('data',c=>{s+=c})
      r.on('end',()=>{
        try{
          if(online&&request===req&&r.complete)pending=JSON.parse(s).items.filter(i=>i.kind!=='done').map(({threadId,title,provider,kind})=>({threadId,title,provider,kind}))
        }catch{}
      })
    }).on('error',()=>{})
    const timer=setTimeout(()=>req.destroy(),3000)
    req.once('close',()=>{clearTimeout(timer);request=null})
  }
  watch()
  for await(const line of readline.createInterface({input:process.stdin})){
    const now=Date.now()
    if(now>=refresh&&!loading){
      providers??=members()
      refresh=now+MIN
      loading=true
      // 总管没开时用自己查的，开着就以它的名单为准
      const load=p=>fetch(hub+'api/'+p,{redirect:'error',signal:AbortSignal.timeout(5000)}).then(r=>r.json())
      Promise.all([load('quotas'),load('art').catch(()=>({}))]).then(([q,a])=>{
        const r=roster(q)
        providers=r.ids??members();agents=r.agents
        meters=q.meters??{}
        if(a.art)art=a.art
      }).catch(()=>{refresh=Date.now()+5000}).finally(()=>{loading=false})
    }
    let s={providers,agents,quotas:[],running:[],links:[],pending:[],offline:true}
    try{
      const req=line.trim()?JSON.parse(line):{}
      if(req.do)s=await action(hub,req)
      else if(online){
        if(Date.now()-asked>3000)inbox()
        db??=new DatabaseSync(path.join(process.env.AI_HUB_HOME||path.join(os.homedir(),'.ai-hub'),'hub.db'),{readOnly:true,timeout:500})
        s={...overlay(db,pending,now,providers),agents,meters}
        const key=s.running.map(r=>r.provider+r.threadId).join()
        if(key!==busy){busy=key;refresh=Math.min(refresh,now+3000)} // 刚说完一轮，花费过几秒就更新
        if(s.providers.includes(req.want))s.detail=detail(db,s,req.want)
      }
    }catch(e){try{db?.close()}catch{};db=null;console.error(e.message)}
    // 画稿有十几 KB，只在变了的时候带一次
    const drawn=art&&JSON.stringify(art)
    if(drawn&&drawn!==sent&&'providers' in s){s.art=art;sent=drawn}
    process.stdout.write(JSON.stringify(s,(_,v)=>mask(v))+'\n')
  }
  closing=true
  clearTimeout(reconnect)
  stream?.destroy()
  request?.destroy()
  db?.close()
}
