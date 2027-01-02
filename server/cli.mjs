// 找到三家命令行、准备子进程环境、按行读写 JSON。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import readline from 'node:readline'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {register} from './children.mjs'

const win=process.platform==='win32',mac=process.platform==='darwin'
const same=d=>win?d.replace(/[\\/]+$/,'').toLowerCase():d.replace(/\/+$/,'')
export const addDirs=(now,more)=>{ // 只往后补没有的，原来的先后不动
  const have=new Set(now.split(path.delimiter).map(same)),extra=[]
  for(const d of more)if(path.isAbsolute(d)&&!have.has(same(d))){have.add(same(d));extra.push(d)}
  return [now,...extra].filter(Boolean).join(path.delimiter)
}
// 总管开着的时候新装了命令行：自己手里的 PATH 还是旧的，从系统设置里重新拿一遍
export async function refreshPath(){
  if(!win){
    // 从应用菜单或开机自启打开时没有终端里的 PATH（nvm、npm 的目录都在里面），问一下登录 shell。前后加记号，免得混进它启动时打印的话
    const sh=process.env.SHELL||os.userInfo().shell // 系统服务里常常没有 SHELL
    if(!sh||!path.isAbsolute(sh))return
    // 登录的读 .bash_profile，终端里开的读 .bashrc，两种都问
    const ask=how=>new Promise(done=>{
      const p=execFile(sh,[how,'printf "<hub>%s</hub>" "$(printenv PATH)"'],{timeout:5000,detached:true},(e,out)=>done(/<hub>([^]*?)<\/hub>/.exec(out??'')?.[1]??''))
      p.stdin.end()
    })
    process.env.PATH=addDirs(process.env.PATH??'',(await Promise.all([ask('-lic'),ask('-ic')])).join(':').split(':').map(x=>x.trim()))
    return
  }
  // 用 PowerShell 读：reg.exe 的输出按系统老编码走，中文路径会读坏
  const ps=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const code="[Console]::OutputEncoding=[Text.Encoding]::UTF8;'Machine','User'|%{[Environment]::GetEnvironmentVariable('Path',$_)}"
  const got=await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,timeout:15000}).then(r=>r.stdout,()=>'')
  process.env.PATH=addDirs(process.env.PATH??'',got.split(/[;\r\n]+/).map(x=>x.trim()))
}
// 官方安装程序放的地方，有的不会加进 PATH
const usual=()=>win?[path.join(os.homedir(),'.local','bin'),...process.env.LOCALAPPDATA?[path.join(process.env.LOCALAPPDATA,'Microsoft','WinGet','Links'),path.join(process.env.LOCALAPPDATA,'agy','bin')]:[]]:[path.join(os.homedir(),'.local','bin'),'/opt/homebrew/bin','/usr/local/bin']
export function onPath(...names){
  for(const dir of [...(process.env.PATH??'').split(path.delimiter),...usual()])if(path.isAbsolute(dir))for(const n of names){
    const f=path.join(dir,n)
    try{if(fs.statSync(f).isFile())return f}catch{}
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
// Mac 上两家桌面版自带的命令行
const inApps=(...parts)=>['/Applications',path.join(os.homedir(),'Applications')].map(d=>path.join(d,...parts)).find(f=>fs.existsSync(f))
function macClaude(){
  const found=sub(path.join(os.homedir(),'Library','Application Support','Claude','claude-code'),/^\d/)
    .flatMap(v=>sub(v).map(h=>({v:path.basename(v),f:path.join(h,'claude.app','Contents','MacOS','claude')}))).filter(x=>fs.existsSync(x.f))
  return found.sort((a,b)=>b.v.localeCompare(a.v,'en',{numeric:true}))[0]?.f
}
// 返回 [程序, ...固定参数]，找不到返回 undefined。一律用绝对路径，免得运行到项目文件夹里的同名程序
export function find(id){
  const only=process.env.AI_HUB_ONLY?.trim()
  if(only&&['claude','codex','antigravity'].includes(id)&&!only.split(',').some(p=>p.trim()===id))return
  if(id==='claude'){
    // npm 装的只有 claude.cmd，真正的程序在旁边的包里
    const f=onPath(win?'claude.exe':'claude'),shim=!f&&win&&onPath('claude.cmd'),real=shim&&path.join(path.dirname(shim),'node_modules','@anthropic-ai','claude-code','bin','claude.exe')
    const got=f??(real&&fs.existsSync(real)?real:win?desktopClaude():mac?macClaude():undefined)
    return got&&[got]
  }
  if(id==='antigravity'){const f=onPath(win?'agy.exe':'agy');return f&&[f]}
  const f=win?onPath('codex.exe','codex-x86_64-pc-windows-msvc.exe','codex-aarch64-pc-windows-msvc.exe'):onPath('codex') // 后两个：winget 建不了快捷名时的原名
  if(f)return [f]
  const own=mac&&(inApps('ChatGPT.app','Contents','Resources','codex-cli','bin','codex')??inApps('Codex.app','Contents','Resources','codex'))
  if(own)return [own]
  const shim=win&&onPath('codex.cmd'),js=shim&&path.join(path.dirname(shim),'node_modules','@openai','codex','bin','codex.js')
  return js&&fs.existsSync(js)?[process.execPath,js]:undefined
}
let heard // 没开代理时每次都要等满 300 毫秒才知道，几秒内问过就不再问
const listening=port=>heard&&Date.now()-heard.at<5000?heard.on:(heard={at:Date.now(),on:knock(port)}).on
const knock=port=>new Promise(done=>{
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
export async function launch(cmd,args,cwd,env){
  const p=spawn(cmd[0],[...cmd.slice(1),...args],{cwd,env:{...await childEnv(),...env},windowsHide:true,detached:!win,stdio:['pipe','pipe','pipe']})
  register(p,cmd.home??process.env.AI_HUB_HOME,cmd[0])
  let tail=''
  p.stderr.setEncoding('utf8').on('data',d=>{tail=(tail+d).slice(-2000)})
  p.stdin.on('error',()=>{})
  const lines=[]
  let at=Date.now() // 最后一次有输出的时间：太久没动静要提醒用户
  for(const s of [p.stdout,p.stderr])s.on('data',()=>{at=Date.now()})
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
    get at(){return at},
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
    if(m.method&&m.id!=null){
      const reply=value=>proc.send({jsonrpc:'2.0',id:m.id,...value})
      Promise.resolve().then(()=>onRequest(m)).then(reply,()=>reply({error:{code:-32603,message:'request failed'}})).catch(()=>{})
    }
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
