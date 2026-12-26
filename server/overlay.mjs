// 桌面水滴（试用版）的数据助手：只读总管的库，不改正式版任何东西。
// 由「水滴试用」启动，从标准输入收到一行就回一行 JSON；对方退出，管道一断它也跟着退。
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import {DatabaseSync} from 'node:sqlite'
import {mask} from './mask.mjs'

const ASK={mcp__gpt__ask_gpt:'codex',mcp__gemini__ask_gemini:'antigravity'}
const MIN=60000

// 谁在忙、谁在问谁、额度剩多少。每秒会查一次，只用查得快的
export function overlay(db,pending,now=Date.now()){
  const P=s=>db.prepare(s),running=[],links=[]
  const add=(threadId,provider,title)=>{if(!running.some(r=>r.threadId===threadId&&r.provider===provider))running.push({threadId,provider,title})}
  const link=(from,to)=>{if(from&&to&&from!==to&&!links.some(l=>l.from===from&&l.to===to))links.push({from,to})}
  const mine=new Set()
  for(const r of P(`SELECT r.thread_id id,r.provider,r.relay,t.title FROM runs r JOIN threads t ON t.id=r.thread_id WHERE r.status='running'`).all()){
    mine.add(r.id)
    add(r.id,r.provider,r.title)
    const relay=JSON.parse(r.relay??'null')
    if(relay&&!relay.multi)link(relay.from,r.provider) // 群里有人叫它
  }
  for(const r of P(`SELECT v.thread_id id,v.reviewer,n.provider FROM reviews v JOIN threads t ON t.id=v.thread_id JOIN natives n ON n.id=t.current_ref
    WHERE v.status IN ('reviewing','fixing')`).all()){mine.add(r.id);link(r.provider,r.reviewer)}
  // 不是从总管发的，比如 Claude 应用里正在跑的：看记录里最后一条是不是还没说完
  for(const r of P(`SELECT t.id,t.title,n.provider,i.kind,i.author,i.tool_status status,i.created_at at FROM threads t
    JOIN natives n ON n.id=t.current_ref AND n.origin!='review'
    JOIN items i ON i.rowid=(SELECT rowid FROM items WHERE thread_id=t.id ORDER BY ord DESC LIMIT 1) WHERE t.updated_at>?
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.rowid=(SELECT rowid FROM runs WHERE thread_id=t.id ORDER BY started_at DESC,rowid DESC LIMIT 1)
      AND r.status!='running' AND r.ended_at>=i.created_at)`).all(now-10*MIN)){
    if(mine.has(r.id))continue
    const open=r.kind==='tool'&&r.status==='running'
    if(now-r.at<(open?10:2)*MIN&&(open||r.kind!=='message'||r.author==='user'))add(r.id,r.provider,r.title)
  }
  // 正在等别家回话的派活，一等可能十几分钟
  for(const r of P(`SELECT i.thread_id id,i.tool_name name,t.title,n.provider FROM items i JOIN threads t ON t.id=i.thread_id JOIN natives n ON n.id=i.native_ref
    WHERE i.kind='tool' AND i.tool_name IN (?,?) AND i.created_at>? AND i.tool_status='running'
    AND NOT EXISTS (SELECT 1 FROM items u WHERE u.thread_id=i.thread_id AND u.ord>i.ord AND u.kind='message' AND u.author='user')`).all(...Object.keys(ASK),now-30*MIN)){
    add(r.id,r.provider,r.title)
    add(r.id,ASK[r.name],r.title)
    link(r.provider,ASK[r.name])
  }
  const quotas=P('SELECT provider,pool,used_pct usedPct,resets_at resetsAt,max(taken_at) takenAt FROM quotas GROUP BY provider,pool').all()
  return {providers:['claude','codex','antigravity'],quotas,running,links,pending}
}

if(import.meta.main){
  const hub=process.argv[2]??'http://127.0.0.1:4777/'
  let db,pending=[],online=false,asked=0
  const get=(p,done)=>http.get(hub+'api/'+p,done)
  // 挂着这条线，总管才知道有人在看，会每 5 分钟刷新额度
  let request
  const watch=()=>{
    const again=()=>{online=false;pending=[];request?.destroy();setTimeout(watch,3000)}
    get('events',r=>{online=r.statusCode===200;r.resume();r.on('close',again)}).on('error',again)
  }
  const inbox=()=>{
    if(request)return
    asked=Date.now()
    const req=request=get('inbox',async r=>{
      if(r.statusCode!==200){r.resume();return}
      try{
        let s=''
        for await(const c of r)s+=c
        if(online&&request===req&&r.complete)pending=JSON.parse(s).items.filter(i=>i.kind!=='done').map(({threadId,title,provider,kind})=>({threadId,title,provider,kind}))
      }catch{}
    }).on('error',()=>{})
    const timer=setTimeout(()=>req.destroy(),3000)
    req.once('close',()=>{clearTimeout(timer);request=null})
  }
  watch()
  for await(const _ of readline.createInterface({input:process.stdin})){
    let s={providers:['claude','codex','antigravity'],quotas:[],running:[],links:[],pending:[],offline:true}
    try{
      if(online){
        if(Date.now()-asked>3000)inbox()
        db??=new DatabaseSync(path.join(process.env.AI_HUB_HOME||path.join(os.homedir(),'.ai-hub'),'hub.db'),{readOnly:true})
        s=overlay(db,pending)
      }
    }catch(e){try{db?.close()}catch{};db=null;console.error(e.message)}
    process.stdout.write(JSON.stringify(s,(_,v)=>mask(v))+'\n')
  }
  process.exit()
}
