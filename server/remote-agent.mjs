// 跑在远程机器上：把总管后台拉起来、停掉。由本机的 remote.mjs 经 SSH 调用，最后一行输出 JSON。
import fs from 'node:fs'
import http from 'node:http'
import {once} from 'node:events'
import os from 'node:os'
import path from 'node:path'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {addDirs} from './cli.mjs'

const run=promisify(execFile)
const label='com.ai-hub.remote'
// null = 没人在听；undefined = 有人在听但没答好，不能当它已经停了
export function ask(socket,route,method='GET'){
  return new Promise(resolve=>{
    const req=http.request({socketPath:socket,path:route,method,timeout:4000,headers:{host:'127.0.0.1:1','x-ai-hub':'1'}},res=>{
      let text=''
      res.on('data',d=>{text+=d}).on('end',()=>{try{resolve(res.statusCode===200?JSON.parse(text):undefined)}catch{resolve()}}).on('close',()=>resolve())
    })
    req.on('error',e=>resolve(['ENOENT','ECONNREFUSED'].includes(e.code)?null:undefined)).on('timeout',()=>req.destroy(Error('timeout'))).end()
  })
}
const until=async(ms,check)=>{
  for(const end=Date.now()+ms;Date.now()<end;await wait(150))if(await check())return true
  return false
}
// SSH 直接跑命令时没有用户平时的 PATH，claude、codex 多半找不到
async function loginPath(){
  const shell=process.env.SHELL
  if(!shell||!path.isAbsolute(shell))return ''
  try{
    const p=run(shell,['-lic','printf "\\n__PATH__%s\\n" "$PATH"'],{timeout:6000,killSignal:'SIGKILL',maxBuffer:1e6})
    p.child.stdin.end()
    return (await p).stdout.match(/^__PATH__(.*)$/m)?.[1]??''
  }catch(e){return String(e.stdout??'').match(/^__PATH__(.*)$/m)?.[1]??''}
}
const xml=s=>String(s).replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'})[c])
export function plist(args,env,cwd,log){
  const s=v=>'<string>'+xml(v)+'</string>'
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>'+
    '<key>Label</key>'+s(label)+'<key>ProgramArguments</key><array>'+args.map(s).join('')+'</array>'+
    '<key>EnvironmentVariables</key><dict>'+Object.entries(env).map(([k,v])=>'<key>'+xml(k)+'</key>'+s(v)).join('')+'</dict>'+
    '<key>WorkingDirectory</key>'+s(cwd)+'<key>StandardOutPath</key>'+s(log)+'<key>StandardErrorPath</key>'+s(log)+
    '<key>RunAtLoad</key><true/><key>ProcessType</key><string>Interactive</string></dict></plist>\n'
}
// 只删没在用、而且放了七天以上的旧版本
export function clean(apps,keep,now=Date.now()){
  for(const name of fs.readdirSync(apps)){
    if(!/^[a-f0-9]{12}$/.test(name)||keep.includes(name))continue
    const dir=path.join(apps,name)
    try{const s=fs.lstatSync(dir);if(s.isDirectory()&&now-s.mtimeMs>7*86400000)fs.rmSync(dir,{recursive:true,force:true})}catch{}
  }
}
export async function start({base,app,parent,socket=path.join(base,'run','hub.sock'),platform=process.platform,launch=spawn}){
  const version=path.basename(app),data=path.join(base,'data'),dir=path.join(base,'run')
  for(const d of [base,data,dir]){fs.mkdirSync(d,{recursive:true,mode:0o700});fs.chmodSync(d,0o700)}
  if(parent){ // 只有这些端口上的总管窗口能把远程界面嵌进去
    const file=path.join(dir,'parents')
    let old=[]
    try{old=fs.readFileSync(file,'utf8').split('\n').filter(x=>/^\d{1,5}$/.test(x)&&x!==String(parent))}catch{}
    fs.writeFileSync(file,[parent,...old].slice(0,5).join('\n'),{mode:0o600})
  }
  const area='gui/'+(os.userInfo().uid),ctl=(...a)=>run('/bin/launchctl',a,{timeout:5000}).then(()=>true,()=>false)
  const now=await ask(socket,'/api/hello?n=x')
  if(now===undefined)return {ok:false,message:'远程后台正忙，没有回应，过一会儿再试。'}
  if(now){
    const better=now.plain&&platform==='darwin'&&!now.busy&&await ctl('print',area) // 桌面登录了，换成能读钥匙串的方式重起
    if(now.version===version&&!better||now.busy){
      clean(path.dirname(app),[version,now.version])
      return {ok:true,version:now.version,outdated:now.version!==version,plain:!!now.plain}
    }
    if(!await quit(socket))return {ok:false,message:'旧的远程后台停不下来，请稍后再试。'}
  }
  const log=path.join(data,'server.log'),args=[process.execPath,'--no-warnings',path.join(app,'server','main.mjs')]
  const env={...process.env,PATH:addDirs(await loginPath()||(process.env.PATH??''),[...(process.env.PATH??'').split(path.delimiter),path.dirname(process.execPath)]),AI_HUB_HOME:data,AI_HUB_SOCKET:socket,AI_HUB_VERSION:version}
  const up=ms=>until(ms,async()=>(await ask(socket,'/api/hello?n=x'))?.version===version)
  let ok=false
  if(platform==='darwin'){
    // Claude 的登录存在钥匙串里，经 SSH 起的进程读不到；交给桌面登录的那个会话来起就能读
    const file=path.join(dir,'agent.plist')
    const some=Object.fromEntries(['PATH','HOME','USER','LOGNAME','SHELL','LANG','TMPDIR','AI_HUB_HOME','AI_HUB_SOCKET','AI_HUB_VERSION'].filter(k=>env[k]).map(k=>[k,env[k]]))
    fs.writeFileSync(file,plist(args,some,base,log),{mode:0o600})
    if(await ctl('print',area)){ // 没人登录桌面就没有这个会话，退回普通方式
      const gone=()=>until(6000,async()=>!await ctl('print',area+'/'+label)) // 注销是慢慢完成的，没退干净就再起会报错
      await ctl('bootout',area+'/'+label)
      await gone()
      ok=(await ctl('bootstrap',area,file)||await wait(1500)||await ctl('bootstrap',area,file))&&await up(15000)
      if(!ok){await ctl('bootout',area+'/'+label);await gone()}
    }
  }
  const plain=!ok&&platform==='darwin'
  if(plain)env.AI_HUB_PLAIN='1'
  if(!ok){
    const out=fs.openSync(log,'w',0o600)
    let child
    try{child=launch(args[0],args.slice(1),{cwd:base,env,detached:true,windowsHide:true,stdio:['ignore',out,out]})}finally{fs.closeSync(out)}
    child.unref()
    if(await once(child,'spawn').then(()=>true,()=>false))ok=await up(15000)
  }
  if(!ok){
    let tail=''
    try{tail=fs.readFileSync(log,'utf8').trim().split('\n').at(-1).slice(0,150)}catch{}
    return {ok:false,message:'远程后台没有启动成功。'+tail}
  }
  clean(path.dirname(app),[version])
  return {ok:true,version,outdated:false,plain}
}
export async function quit(socket){
  if(await ask(socket,'/api/hello?n=x')===null)return true
  await ask(socket,'/api/quit','POST')
  return until(15000,async()=>await ask(socket,'/api/hello?n=x')===null)
}
if(import.meta.main){
  const app=path.dirname(import.meta.dirname),base=path.dirname(path.dirname(app)),[action,port]=process.argv.slice(2)
  let result
  try{
    result=action==='stop'?await quit(path.join(base,'run','hub.sock'))?{ok:true}:{ok:false,message:'远程后台停不下来。'}:
      await start({base,app,parent:/^\d{1,5}$/.test(port??'')?Number(port):0})
  }catch(e){result={ok:false,message:'远程后台没有启动成功：'+(e.code??e.message)}}
  console.log(JSON.stringify(result))
  process.exit()
}
