// 找到三家命令行、准备子进程环境、按行读写 JSON。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import readline from 'node:readline'
import {spawn,execFile} from 'node:child_process'

const win=process.platform==='win32'
function onPath(...names){
  for(const dir of (process.env.PATH??'').split(path.delimiter))if(path.isAbsolute(dir))for(const n of names){
    const f=path.join(dir,n)
    if(fs.existsSync(f))return f
  }
}
const sub=(dir,re=/./)=>{try{return fs.readdirSync(dir).filter(n=>re.test(n)).map(n=>path.join(dir,n))}catch{return[]}}
function desktopClaude(){ // Claude 桌面版自带的命令行，取版本最高的
  const local=process.env.LOCALAPPDATA??path.join(os.homedir(),'AppData','Local')
  const roots=[local,...sub(path.join(local,'Packages'),/^Claude_/).map(p=>path.join(p,'LocalCache','Local'))]
  const found=roots.flatMap(r=>sub(path.join(r,'Claude-Data'))).flatMap(d=>sub(path.join(d,'claude-code'),/^\d/))
    .flatMap(v=>sub(v).map(h=>({v:path.basename(v),f:path.join(h,'claude.exe')}))).filter(x=>fs.existsSync(x.f))
  return found.sort((a,b)=>b.v.localeCompare(a.v,'en',{numeric:true}))[0]?.f
}
// 返回 [程序, ...固定参数]，找不到返回 undefined。一律用绝对路径，免得运行到项目文件夹里的同名程序
export function find(id){
  const only=process.env.AI_HUB_ONLY
  if(only&&['claude','codex','antigravity'].includes(id)&&!only.split(',').some(p=>p.trim()===id))return
  if(id==='claude'){const f=onPath(win?'claude.exe':'claude')??(win?desktopClaude():undefined);return f&&[f]}
  if(id==='antigravity'){const f=onPath(win?'agy.exe':'agy');return f&&[f]}
  const f=onPath(win?'codex.exe':'codex')
  if(f)return [f]
  const shim=win&&onPath('codex.cmd'),js=shim&&path.join(path.dirname(shim),'node_modules','@openai','codex','bin','codex.js')
  return js&&fs.existsSync(js)?[process.execPath,js]:undefined
}
const listening=port=>new Promise(done=>{
  const s=net.connect({port,host:'127.0.0.1'}),end=v=>{s.destroy();done(v)}
  s.once('connect',()=>end(true)).once('error',()=>end(false)).setTimeout(300,()=>end(false))
})
export async function childEnv(){
  const env={}
  for(const [k,v] of Object.entries(process.env))if(!/^(CLAUDE|ANTHROPIC|CODEX|MCP_|GIT_)/i.test(k)&&!/^(TYPESAFE_API_KEY|NODE_OPTIONS|ELECTRON_RUN_AS_NODE)$/i.test(k))env[k]=v
  if(!Object.keys(env).some(k=>/^(https?|all)_proxy$/i.test(k))&&await listening(7897)){
    const no=Object.keys(env).find(k=>/^no_proxy$/i.test(k))??'NO_PROXY'
    Object.assign(env,{HTTP_PROXY:'http://127.0.0.1:7897',HTTPS_PROXY:'http://127.0.0.1:7897',[no]:[env[no],'127.0.0.1,localhost'].filter(Boolean).join(',')})
  }
  return env
}
export async function launch(cmd,args,cwd){
  const p=spawn(cmd[0],[...cmd.slice(1),...args],{cwd,env:await childEnv(),windowsHide:true,detached:!win,stdio:['pipe','pipe','pipe']})
  let tail=''
  p.stderr.on('data',d=>{tail=(tail+d).slice(-2000)})
  p.stdin.on('error',()=>{})
  const lines=[]
  readline.createInterface({input:p.stdout}).on('line',l=>{
    let m
    try{m=JSON.parse(l)}catch{return}
    if(m&&typeof m==='object')for(const f of lines)f(m)
  })
  let gone=false
  const exited=new Promise(done=>{
    p.on('error',e=>{gone=true;tail=e.message;done(-1)})
    p.on('close',c=>{gone=true;done(c)})
  })
  return {
    exited,onMessage:f=>lines.push(f),send:o=>p.stdin.write(JSON.stringify(o)+'\n'),end:s=>p.stdin.end(s),
    errorText:()=>tail.trim().split('\n').slice(-3).join('\n'),
    kill(){
      if(gone||!p.pid)return
      if(win)execFile('taskkill',['/pid',String(p.pid),'/T','/F'],{windowsHide:true},()=>{})
      else try{process.kill(-p.pid,'SIGKILL')}catch{}
    }
  }
}
// JSON-RPC（Codex app-server 和 Antigravity ACP 共用）
export function rpc(proc,{onNotify,onRequest}){
  let id=0
  const wait=new Map()
  proc.onMessage(m=>{
    if(m.method&&m.id!=null)proc.send({jsonrpc:'2.0',id:m.id,...onRequest(m)})
    else if(m.method)onNotify(m.method,m.params??{})
    else if(wait.has(m.id)){
      const [ok,no]=wait.get(m.id)
      wait.delete(m.id)
      m.error?no(new Error(m.error.message??'未知错误')):ok(m.result??{})
    }
  })
  proc.exited.then(()=>{for(const [,no] of wait.values())no(new Error(proc.errorText()||'命令行意外退出'));wait.clear()})
  return {
    call:(method,params={})=>new Promise((ok,no)=>{wait.set(++id,[ok,no]);proc.send({jsonrpc:'2.0',id,method,params})}),
    notify:(method,params)=>proc.send({jsonrpc:'2.0',method,params})
  }
}
