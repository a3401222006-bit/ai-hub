// 会话放进哪个项目，以及哪些会话其实是程序发起的
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {treeOf} from './worktrees.mjs'
import {event,tx} from './db.mjs'

const HOME=/^(?:[a-z]:\/users|\/users|\/home)\/[^/]+$/i // 用户主目录：多半是没选文件夹
const AUTO=/\/documents\/codex\/\d{4}-\d\d-\d\d\/[^/]+$|\/scratch-workspaces\/(?:.*\/)?scratch-[^/]+$/i // Codex、Claude 在没选文件夹时自己建的
const tops=new Map()
const isDir=p=>{try{return fs.statSync(p).isDirectory()}catch{return false}}
export const loose=cwd=>{const p=cwd.replaceAll('\\','/').replace(/\/+$/,'');return HOME.test(p)||AUTO.test(p)}
// 同一个项目里的子文件夹算同一个项目：有 .git 或 CLAUDE.md 的最外面那层。单独的工作树（.git 是个文件）不往上并
function top(cwd){
  if(!path.isAbsolute(cwd))return cwd
  const hit=tops.get(cwd)
  if(hit&&hit.until>Date.now())return hit.dir
  let dir=cwd
  if(isDir(cwd))for(let p=cwd;!loose(p);p=path.dirname(p)){
    if(isDir(path.join(p,'.git'))||fs.existsSync(path.join(p,'CLAUDE.md')))dir=p
    else if(fs.existsSync(path.join(p,'.git'))&&!/[\\/]\.claude[\\/]worktrees[\\/]/.test(p))break
    if(path.dirname(p)===p)break
  }
  tops.set(cwd,{dir,until:Date.now()+600000})
  return dir
}
export function projectOf(home,cwd){
  if(!cwd)return null
  const at=treeOf(home,cwd)?.root??cwd
  return loose(at)?null:path.win32.basename(top(at))||null
}

const heads=new Map()
function head(file,re){ // 开头那段不会再变，只读一次
  if(!heads.has(file))try{
    const fd=fs.openSync(file,'r'),b=Buffer.alloc(200000)
    try{heads.set(file,re.test(b.toString('latin1',0,fs.readSync(fd,b,0,b.length,0))))}finally{fs.closeSync(fd)}
  }catch{return false}
  return heads.get(file)
}
function untitled(root){ // 命令行里一次性发的没有标题，自己在终端里聊的会起；另外有上级的是它自己派的子会话
  const ids=new Set(),named=new Set()
  for(const dir of ['antigravity','antigravity-cli']){ // 两边的目录互相记着对方的
    const file=path.join(root,'.gemini',dir,'conversation_summaries.db')
    let db
    try{
    db=new DatabaseSync(file,{readOnly:true})
    for(const r of db.prepare("SELECT conversation_id id,title FROM conversation_summaries WHERE source LIKE '%SOURCE_CLI' OR coalesce(parent_conversation_id,'')!=''").all())
      r.title?named.add(r.id):ids.add(r.id)
  }catch{}finally{try{db?.close()}catch{}}}
  if(!ids.size&&!named.size)return null // 没读到就别动
  for(const id of named)ids.delete(id)
  return ids
}
// 每次扫描后跑：项目名按现在的规则补齐，别的程序发起的不进主列表
export function place(db,root,home){
  const moved=[],rows=db.prepare(`SELECT t.id,t.project,n.cwd FROM threads t JOIN natives n ON n.thread_id=t.id
    WHERE t.kind!='compare' AND n.cwd IS NOT NULL AND n.rowid=(SELECT min(rowid) FROM natives WHERE thread_id=t.id)`).all(),names=new Map()
  for(const r of rows){
    if(!names.has(r.cwd))names.set(r.cwd,projectOf(home,r.cwd))
    if(names.get(r.cwd)!==r.project)moved.push([r.id,names.get(r.cwd)])
  }
  const cli=untitled(root),flips=[]
  for(const n of db.prepare(`SELECT n.id,n.thread_id,n.provider,n.native_id,n.path,n.origin,
      (SELECT count(DISTINCT substr(text,1,24)) FROM items WHERE native_ref=n.id AND kind='message' AND author='user') said
      FROM natives n JOIN threads t ON t.id=n.thread_id WHERE n.origin IN ('app','exec') AND n.state='active' AND n.path IS NOT NULL
      AND NOT t.title_by_user AND NOT t.pinned AND NOT EXISTS(SELECT 1 FROM runs WHERE thread_id=t.id)`).all()){
    const exec=n.provider==='codex'?head(n.path,/"originator":"codex_exec"/)
      :n.provider==='claude'?n.said===1&&head(n.path,/^(?![\s\S]*"kind":"human")[\s\S]*"entrypoint":"sdk-cli"/) // 手机远程聊的也是这个标记，但会写明是人发的
      :n.provider==='antigravity'&&(cli?cli.has(n.native_id):n.origin==='exec')
    if(exec!==(n.origin==='exec'))flips.push([n.id,n.thread_id,exec?'exec':'app'])
  }
  if(!moved.length&&!flips.length)return false
  tx(db,()=>{
    for(const [id,p] of moved){db.prepare('UPDATE threads SET project=? WHERE id=?').run(p,id);event(db,id)}
    for(const [id,thread,o] of flips){db.prepare('UPDATE natives SET origin=? WHERE id=?').run(o,id);event(db,thread)}
  })
  return true
}
