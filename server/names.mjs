// Codex、Antigravity 会话的标题和 ChatGPT 项目的名字不在聊天文件里，另外存着；改名也只改那边。
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {event,tx} from './db.mjs'

const tidy=x=>typeof x==='string'?Array.from(x.replace(/\s+/g,' ').trim()).slice(0,80).join(''):''
let last={}
function codex(root){ // 每改一次名追加一行，后面的算数
  const file=path.join(root,'.codex','session_index.jsonl')
  try{
    const s=fs.statSync(file),tag=file+s.mtimeMs+'/'+s.size
    if(last.tag===tag)return last.map
    const map=new Map()
    for(const line of fs.readFileSync(file,'utf8').split('\n'))try{
      const {id,thread_name}=JSON.parse(line),name=tidy(thread_name)
      if(typeof id==='string'&&name)map.set(id,name)
    }catch{} // 空行，或最后一行还没写完
    last={tag,map}
    return map
  }catch{return new Map()}
}
const ESC={n:'\n',t:'\t',r:'\r'}
const unquote=x=>Buffer.concat([...x.matchAll(/\\([0-7]{1,3})|\\(.)|[^\\]+/gs)].map(m=>m[1]?Buffer.from([parseInt(m[1],8)&255]):Buffer.from(m[2]?ESC[m[2]]??m[2]:m[0]))).toString()
const read=new Map()
function antigravity(root){ // 只看桌面版；命令行那边多半是从这里发起的，自动起的英文名不如原话
  const dir=path.join(root,'.gemini','antigravity','annotations'),map=new Map()
  let files=[]
  try{files=fs.readdirSync(dir)}catch{}
  for(const f of files)if(f.endsWith('.pbtxt'))try{
    const file=path.join(dir,f),s=fs.statSync(file),tag=s.mtimeMs+'/'+s.size
    let hit=read.get(file)
    if(hit?.tag!==tag){
      const m=/(?:^|\s)title:\s*"((?:[^"\\]|\\.)*)"/.exec(fs.readFileSync(file,'utf8'))
      read.set(file,hit={tag,name:tidy(m?unquote(m[1]):'')})
    }
    if(hit.name)map.set(f.slice(0,-6),hit.name)
  }catch{}
  return map
}

export function titles(root){
  const maps={codex:codex(root),antigravity:antigravity(root)}
  return (provider,native)=>maps[provider]?.get(provider==='codex'?native.slice(-36):native) // codex 的是 rollout-时间-编号
}

// 聊天文件没变也要跑：在那边改名不会动聊天文件
export function retitle(db,name){
  const todo=db.prepare(`SELECT n.provider,n.native_id,n.thread_id,t.title FROM natives n JOIN threads t ON t.id=n.thread_id
    WHERE n.provider IN ('codex','antigravity') AND n.origin='app' AND NOT t.title_by_user
    AND n.rowid=(SELECT min(rowid) FROM natives WHERE thread_id=n.thread_id)`).all()
    .map(r=>({...r,name:name(r.provider,r.native_id)})).filter(r=>r.name&&r.name!==r.title)
  if(todo.length)tx(db,()=>{for(const r of todo){
    db.prepare('UPDATE threads SET title=? WHERE id=?').run(r.name,r.thread_id)
    event(db,r.thread_id)
  }})
  return todo.length>0
}

let seen={at:0}
export function projects(root,now=Date.now()){ // {g-p-编号:名字}；它的库换了格式就当没有
  if(seen.root===root&&now-seen.at<30000)return seen.names
  const names={}
  let db
  try{
    const dir=path.join(root,'.codex'),n=f=>+/^state_(\d+)\.sqlite$/.exec(f)?.[1]
    const file=fs.readdirSync(dir).filter(n).sort((a,b)=>n(b)-n(a))[0]
    if(file){
      db=new DatabaseSync(path.join(dir,file),{readOnly:true})
      for(const r of db.prepare('SELECT name,metadata FROM projects').all()){
        const id=/g-p-[0-9a-f]+/.exec(r.metadata)?.[0]
        if(id&&r.name)names[id]=String(r.name).slice(0,60)
      }
    }
  }catch{}finally{try{db?.close()}catch{}}
  seen={root,at:now,names}
  return names
}
