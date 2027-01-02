// 总管里新建的会话放进桌面应用：查桌面版开没开，Claude 还要跑官方命令登记一次。
import fs from 'node:fs'
import path from 'node:path'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {childEnv} from './cli.mjs'
import {claudeListed} from './names.mjs'

const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TRIES=5,TIMEOUT=30000
const powershell=()=>path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')

// 一次查完两家。Windows 每行是 进程名|程序路径，别的系统是 ps 的 comm
async function processes(platform){
  const [file,args]=platform==='win32'?[powershell(),['-NoProfile','-NonInteractive','-Command',
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-Process -Name claude,Antigravity -ErrorAction SilentlyContinue|%{$_.ProcessName+'|'+$_.Path};exit 0"]] // 一个都没开时不加 exit 0 会算失败
    :['ps',[platform==='darwin'?'-axo':'-eo','comm=']]
  const {stdout}=await promisify(execFile)(file,args,{windowsHide:true,timeout:10000,maxBuffer:4*1024*1024})
  return stdout.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
}
export function isOpen(app,platform,lines){
  if(platform==='win32')return lines.some(l=>{
    const [name,file='']=l.split('|')
    // 命令行版也叫 claude.exe，只有装在 WindowsApps 里的是桌面版
    return name.toLowerCase()===app&&(app!=='claude'||/\\WindowsApps\\/i.test(file))
  })
  if(platform==='darwin')return lines.some(l=>app==='claude'?/\/Claude\.app\/Contents\/MacOS\/Claude$/.test(l):/\/Antigravity\.app\/Contents\/MacOS\/[^/]+$/.test(l))
  return app==='antigravity'&&lines.some(l=>path.posix.basename(l).toLowerCase()===app)
}
// Windows 上参数要自己按 C 运行库的规矩加引号：Start-Process 只会把它们用空格拼起来
const quote=a=>a&&!/[\s"]/.test(a)?a:'"'+a.replace(/(\\*)"/g,'$1$1\\"').replace(/(\\+)$/,'$1$1')+'"'
// claude --desktop 要求标准输出是真终端：Windows 给它一个藏起来的控制台，Mac 用 script 造一个
export function command(platform,cmd,id,cwd){
  if(!uuid.test(id))throw new Error('bad session id')
  const args=[...cmd.slice(1),'--desktop','--resume',id]
  if(platform!=='win32')return {file:'/usr/bin/script',args:['-q','/dev/null',cmd[0],...args],cwd,env:{}}
  return {file:powershell(),args:['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop';$p=Start-Process -FilePath $env:AIHUB_DESK_FILE -ArgumentList $env:AIHUB_DESK_ARGS -WorkingDirectory ([WildcardPattern]::Escape($env:AIHUB_DESK_DIR)) -WindowStyle Hidden -PassThru;$null=$p.Handle;$p.WaitForExit();exit $p.ExitCode"], // 不先取 Handle 就读不到退出码
    cwd,env:{AIHUB_DESK_FILE:cmd[0],AIHUB_DESK_ARGS:args.map(quote).join(' '),AIHUB_DESK_DIR:cwd}}
}
export async function run({file,args,cwd,env},{signal,timeout=TIMEOUT}={}){
  const base=await childEnv()
  signal?.throwIfAborted()
  const win=process.platform==='win32'
  const p=spawn(file,args,{cwd,env:{...base,...env},windowsHide:true,detached:!win,stdio:'ignore'})
  const kill=()=>{
    if(!p.pid||p.exitCode!=null)return
    if(win)execFile('taskkill',['/pid',String(p.pid),'/T','/F'],{windowsHide:true},()=>{})
    else try{process.kill(-p.pid,'SIGKILL')}catch{}
  }
  const timer=setTimeout(kill,timeout)
  signal?.addEventListener('abort',kill)
  try{
    const code=await new Promise((done,fail)=>{p.on('error',fail);p.on('close',done)})
    if(code!==0)throw Object.assign(new Error('register failed'),{code:'exit_'+code})
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',kill)}
}
export function desktopApps(platform=process.platform,list=processes){
  let seen
  return {
    platform,
    // true 开着，false 没开，null 查不出来
    async open(app){
      if(!seen||Date.now()-seen.at>3000)seen={at:Date.now(),lines:list(platform).catch(()=>null)}
      const lines=await seen.lines
      return lines&&isOpen(app,platform,lines)
    },
    register:({cmd,id,cwd,signal})=>run(command(platform,cmd,id,cwd),{signal})
  }
}
// 测试里（家目录不是真的）不许碰真的桌面应用
export const noApps={platform:process.platform,open:async()=>null,register:async()=>{throw new Error('no desktop apps here')}}

// Claude 会话的待办记在 meta 里，后台重启还在：new 等第一轮答完，todo:失败次数 等登记，其余都是了结了
export class DesktopSync{
  constructor(chat,{every=60000}={}){
    Object.assign(this,{chat,every,quit:new AbortController()})
    this.arm()
  }
  sql(s){return this.chat.db.prepare(s)}
  get(thread){return this.sql('SELECT value FROM meta WHERE key=?').get('deskapp:'+thread)?.value}
  set(thread,value){this.sql('INSERT OR REPLACE INTO meta VALUES(?,?)').run('deskapp:'+thread,value)}
  pending(){return this.sql("SELECT substr(key,9) thread,value FROM meta WHERE key GLOB 'deskapp:*' AND value GLOB 'todo:*'").all()}
  mark(thread){
    if(['win32','darwin'].includes(this.chat.apps.platform))this.set(thread,'new')
  }
  ended(o,status){ // 这里出错绝不影响聊天
    try{
      if(o.provider==='claude'&&status==='done'&&this.get(o.threadId)==='new')this.set(o.threadId,this.chat.settings.values.desktopSync?'todo:0':'off')
      this.arm()
      // 缓一下：刚答完那个进程还要猜下一句，用户也可能马上接着说
      if(this.timer)this.soon??=setTimeout(()=>{this.soon=null;this.kick()},this.every/4).unref()
    }catch(e){console.error('同步会话到 Claude 桌面版失败',e.code??'')}
  }
  // 有待办才定时查
  arm(){
    const want=this.chat.apps!==noApps&&!this.quit.signal.aborted&&this.pending().length>0
    if(want)this.timer??=setInterval(()=>this.kick(),this.every).unref()
    else{clearInterval(this.timer);this.timer=null}
  }
  // 一次只跑一个
  kick(){
    if(this.quit.signal.aborted||!this.timer)return this.busy
    if(this.busy){this.again=true;return this.busy}
    return this.busy=this.drain().catch(e=>console.error('同步会话到 Claude 桌面版失败',e.code??'')).finally(()=>{
      this.busy=null
      if(this.quit.signal.aborted)return
      this.arm()
      if(this.again){this.again=false;this.kick()}
    })
  }
  async drain(){
    const {chat}=this,{signal}=this.quit,tried=new Set()
    let listed // 桌面版的登记表要翻一遍文件夹，一批只翻一次
    for(;;){
      if(!chat.settings.values.desktopSync)return
      const next=this.pending().find(x=>!tried.has(x.thread))
      if(!next)return
      // 没开时那条命令会把桌面版启动起来，所以留着，也不算失败
      if(await chat.apps.open('claude')!==true||signal.aborted)return
      const {thread,value}=next
      tried.add(thread)
      if(chat.active.has(thread))continue
      const n=this.sql("SELECT native_id id,cwd FROM natives WHERE thread_id=? AND provider='claude' AND state!='missing' ORDER BY rowid LIMIT 1").get(thread)
      if(!n||!uuid.test(n.id)||!fs.statSync(n.cwd??'',{throwIfNoEntry:false})?.isDirectory()){this.set(thread,'skip');continue}
      listed??=claudeListed(chat.sourceHome)
      if(listed.has(n.id)){this.set(thread,'done');continue}
      try{
        await (await chat.runner('claude')).release?.({nativeId:n.id}) // 总管留着等下一句的进程也算「在别的终端里开着」，会被它拒绝
        if(chat.active.has(thread)||chat.sending?.has(thread))continue // 放开的当口又接着聊了，下次再登记
        await chat.apps.register({cmd:chat.cmd('claude'),id:n.id,cwd:n.cwd,signal})
        this.set(thread,'done')
      }catch(e){
        if(signal.aborted)return // 关后台打断的不算失败
        if(chat.active.has(thread))continue // 登记的当口又开始聊了，也不算
        const fails=+value.slice(5)+1
        this.set(thread,fails<TRIES?'todo:'+fails:'gave')
        console.error('同步会话到 Claude 桌面版失败',fails,e.code??'')
      }
    }
  }
  async close(){
    this.quit.abort()
    clearInterval(this.timer);this.timer=null
    clearTimeout(this.soon)
    await this.busy
  }
}
