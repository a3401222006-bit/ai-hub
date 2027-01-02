import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import os from 'node:os'
import {spawn} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {setTimeout as wait} from 'node:timers/promises'
import {onPath} from './cli.mjs'
import {mask} from './mask.mjs'
import {HubError} from './snapshot.mjs'
import {Link,deadline,validTarget} from './link.mjs'
import {drop} from './keys.mjs'

const bad=m=>new HubError(400,'bad_host',m)
const hex=()=>randomBytes(6).toString('hex')
const versionId=/^[a-f0-9]{12}$/
const validBase=n=>Number.isInteger(n)&&n>=4810&&n<=65520&&n%10===0
function fields({kind='ssh',target,name,port}){
  if(kind==='hub'){
    if(!validTarget(target))throw bad('请填 Tailscale 的 IPv4 地址或主机名。')
    port=null
  }else if(kind!=='ssh'||typeof target!=='string'||!/^[A-Za-z0-9_][A-Za-z0-9_.@:%+-]{0,199}$/.test(target))throw bad('请填 SSH 别名或 用户名@主机名。')
  if(name===undefined)name=target.slice(0,20)
  if(typeof name!=='string'||!name.trim()||[...name].length>20||/[\r\n\u2028\u2029]/.test(name))throw bad('名称需为 1～20 个字，不能换行。')
  if(port==null||port==='')port=null
  else if(!Number.isInteger(port)||port<1||port>65535)throw bad('端口要填 1～65535 的整数。')
  return {kind,name,target,port}
}
function client(){
  if(process.platform!=='win32')return onPath('ssh')
  const file=path.join(process.env.SystemRoot??'C:\\Windows','System32','OpenSSH','ssh.exe')
  return fs.existsSync(file)?file:onPath('ssh.exe')
}
// 还没把钥匙放过去：给一行能直接粘贴的命令，密码由用户自己在终端里输
function login(h){
  const dir=path.join(os.homedir(),'.ssh'),key=['id_ed25519.pub','id_ecdsa.pub','id_rsa.pub'].map(n=>path.join(dir,n)).find(f=>fs.existsSync(f))
  const to=(h.port?'-p '+h.port+' ':'')+h.target,text='登录失败。GluB 仅使用密钥登录，不会要求输入密码。'
  if(!key)return Object.assign(Error(text+'这台电脑还没有密钥，请先生成一个。'),{fix:'ssh-keygen -t ed25519'})
  return Object.assign(Error(text+'以下命令会将本机公钥复制到目标机器，过程中需要输入一次该机器的密码。'),
    {fix:process.platform==='win32'?'type "'+key+'" | ssh '+to+' "umask 077; mkdir -p .ssh; cat >> .ssh/authorized_keys"':'ssh-copy-id -i "'+key+'" '+to})
}
function failure(h,s,tunnel=false){
  if(/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(s))return Error('这台机器的指纹已变化，可能重装过系统，也可能存在冒充风险。请核实后再连接。')
  if(/Host key verification failed/i.test(s)&&!/changed/i.test(s))return Object.assign(Error('首次连接这台机器，请先核对它的指纹'),{fix:'ssh '+(h.port?'-p '+h.port+' ':'')+h.target})
  if(/Permission denied/i.test(s))return login(h)
  if(/AllowStreamLocalForwarding|administratively prohibited|forwarding failed|forwarding request failed|cannot listen to port/i.test(s))return Error('这台机器不允许转发，请检查 SSH 的端口和套接字转发设置。')
  const message=/Could not resolve hostname/i.test(s)?'找不到这台机器，请检查地址和网络。':
    /timed out/i.test(s)?'连接超时，请检查网络和远程机器。':
    /refused/i.test(s)?'这台机器拒绝连接，请检查 SSH 端口。':
    /No route/i.test(s)?'网络不通，暂时无法连接到这台机器。':mask(s.trim()).split(/\r?\n/).at(-1).replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,200)||'SSH 连接已断开。'
  return Object.assign(Error(message),{retry:tunnel||/resolve hostname|timed out|refused|No route|reset|broken pipe|closed|lost connection|unreachable|disconnected/i.test(s)||!s.trim()})
}

function bundle(root){
  const files=[],hash=createHash('sha256')
  function add(name){
    const file=path.join(root,name),stat=fs.lstatSync(file)
    if(stat.isDirectory()){
      for(const child of fs.readdirSync(file).sort())if(!child.startsWith('.'))add(name+'/'+child)
    }else if(stat.isFile())files.push([name,fs.readFileSync(file)])
  }
  for(const name of ['package.json','server','web'])add(name)
  files.sort(([a],[b])=>a<b?-1:a>b?1:0)
  for(const [name,data] of files)hash.update(name).update(data)
  const version=hash.digest('hex').slice(0,12)
  return {version,archive(){
    const blocks=[]
    for(const [name,data] of files){
      const b=Buffer.alloc(512)
      let tail=name,prefix=''
      if(Buffer.byteLength(name)>100){
        let cut=name.lastIndexOf('/')
        while(cut>0&&Buffer.byteLength(name.slice(0,cut))>155)cut=name.lastIndexOf('/',cut-1)
        prefix=name.slice(0,cut)
        tail=name.slice(cut+1)
        if(cut<1||Buffer.byteLength(prefix)>155||Buffer.byteLength(tail)>100)throw Error('文件路径过长，无法打包。')
      }
      b.write(tail)
      b.write(prefix,345)
      const oct=(offset,n,len)=>b.write(n.toString(8).padStart(len-1,'0'),offset)
      oct(100,0o644,8)
      oct(108,0,8)
      oct(116,0,8)
      oct(124,data.length,12)
      oct(136,0,12)
      b.fill(32,148,156)
      b.write('0',156)
      b.write('ustar\x0000',257)
      oct(148,b.reduce((a,v)=>a+v,0),7)
      blocks.push(b,data,Buffer.alloc((512-data.length%512)%512))
    }
    return gzipSync(Buffer.concat([...blocks,Buffer.alloc(1024)]))
  }}
}

// 24.2 起才有 import.meta.main；node:sqlite 也真的载入一下，光看版本号不够
const usable='const [a,b]=process.versions.node.split(".").map(Number);require("node:sqlite");process.exit(a>24||a===24&&b>=2?0:1)'
const findNode=`dir="$HOME/.ai-hub-remote"
node=
for bin in "$dir/node/bin/node" "$(command -v node || :)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.local/bin/node" "$HOME"/.nvm/versions/node/*/bin/node; do
  case "$bin" in /*) ;; *) continue ;; esac
  [ -x "$bin" ] || continue
  if "$bin" -e '${usable}' >/dev/null 2>&1; then
    node=$bin
    break
  fi
done`
function probe(version,tag){
  if(!versionId.test(version)||!/^HUB_[a-f0-9]{12}_$/.test(tag))throw Error('探测标记不对。')
  return `${findNode}
report() { printf '%s=%s\\n' "${tag}$1" "$2"; }
report home "$HOME"
report os "$(uname -s)"
report arch "$(uname -m)"
report node "$node"
if [ -f "$dir/app/${version}/.ok" ]; then report app yes; else report app no; fi
for entry in "$dir"/app/????????????/.ok; do
  [ -f "$entry" ] || continue
  folder=\${entry%/.ok}
  report previous "\${folder##*/}"
  break
done
for tool in curl wget tar sha256sum shasum; do
  if command -v "$tool" >/dev/null 2>&1; then report "$tool" yes; else report "$tool" no; fi
done
`
}
function installer(info){
  if(!['Linux','Darwin'].includes(info.os))throw Error('只支持 macOS 和 Linux')
  const arch=info.arch==='x86_64'?'x64':['aarch64','arm64'].includes(info.arch)?'arm64':''
  if(!arch)throw Error('这台机器的处理器暂不支持安装自带的 Node。')
  if(info.curl!=='yes'&&info.wget!=='yes')throw Error('请先在远程机器上安装 curl 或 wget。')
  if(info.sha256sum!=='yes'&&info.shasum!=='yes')throw Error('请先在远程机器上安装 sha256sum 或 shasum。')
  return `set -e
umask 077
dir="$HOME/.ai-hub-remote"
mkdir -p "$dir"
tmp=$(mktemp -d "$dir/.node-XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
cd "$tmp"
url=https://nodejs.org/dist/latest-v24.x
get() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$url/$1" -o "$1"
  else wget -q -O "$1" "$url/$1"; fi
}
get SHASUMS256.txt
set -- $(awk 'length($1)==64 && $1 ~ /^[0-9a-f]+$/ && $2 ~ /^node-v24[.][0-9]+[.][0-9]+-${info.os.toLowerCase()}-${arch}[.]tar[.]gz$/ {print $1, $2; exit}' SHASUMS256.txt)
[ "$#" = 2 ] || { echo "找不到这台机器用的 Node 安装包。" >&2; exit 1; }
get "$2"
if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$2")
else sum=$(shasum -a 256 "$2"); fi
[ "\${sum%% *}" = "$1" ] || { echo "Node 安装包校验没通过，已删除。" >&2; exit 1; }
mkdir new
tar -xzf "$2" -C new --strip-components 1
new/bin/node -e '${usable}' >/dev/null 2>&1 || { echo "官方的 Node 24 在这台机器上跑不起来，系统可能太旧。" >&2; exit 1; }
if [ -e "$dir/node" ]; then mv "$dir/node" old; fi
if ! mv new "$dir/node"; then
  if [ -d old ]; then mv old "$dir/node"; fi
  exit 1
fi
`
}
function unpack(version){
  const nonce=hex()
  if(!versionId.test(version)||!versionId.test(nonce))throw Error('版本号不对。')
  return `sh -c 'set -e
umask 077
mkdir -p "$HOME/.ai-hub-remote/app"
cd "$HOME/.ai-hub-remote/app"
tmp=.tmp-${nonce}
mkdir "$tmp"
trap "rm -rf $tmp" EXIT
trap "exit 1" HUP INT TERM
tar -xzf - -C "$tmp"
if [ ! -f ${version}/.ok ]; then
  if [ -d ${version} ]; then mv ${version} ".old-${nonce}"; fi
  mv "$tmp" ${version}
  touch ${version}/.ok
  rm -rf ".old-${nonce}"
fi
'`
}

async function available(base){
  const servers=[]
  try{
    for(let port=base;port<=base+8;port++){
      const server=net.createServer(s=>s.destroy())
      servers.push(server)
      await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
    }
    return true
  }catch{return false}
  finally{for(const s of servers)s.close()}
}
const idle=()=>({state:'off',code:undefined,message:'',fix:'',need:null,outdated:false})
const options=['-T',...['BatchMode=yes','ConnectTimeout=15','ServerAliveInterval=15','ServerAliveCountMax=3','ForwardAgent=no','ForwardX11=no','PermitLocalCommand=no','ControlMaster=no','ControlPath=none','RemoteCommand=none','RequestTTY=no'].flatMap(x=>['-o',x])]
const local=base=>'http://127.0.0.1:'+base+'/'
const broken=()=>new HubError(500,'bad_hosts','读取机器列表失败，请先修复 hosts.json。')
function read(file){
  try{
    const rows=JSON.parse(fs.readFileSync(file,'utf8'))
    if(Array.isArray(rows))return rows
  }catch(e){if(e.code==='ENOENT')return []}
  throw broken()
}
export class Remotes{
  constructor({home,root,port=()=>0,emit=()=>{},ssh,spawn:run=spawn,delays=[1000,2000,5000,10000,30000],beat=15000,addresses,allow,pollMs,timeout}){
    Object.assign(this,{home,root,port,emit,ssh,run,delays,beat,addresses,allow,pollMs,timeout})
    this.file=path.join(home,'hosts.json')
    this.usedFile=path.join(home,'host-ports.json')
    try{this.used=JSON.parse(fs.readFileSync(this.usedFile,'utf8'))}catch{}
    if(!this.used||typeof this.used!=='object'||Array.isArray(this.used))this.used={}
    this.hosts=new Map()
    this.children=new Set()
    this.queue=Promise.resolve()
    let rows
    try{rows=read(this.file)}catch{return}
    for(const row of rows){
      if(this.hosts.size>=8)break
      try{
        const {id,base,installed=false,on=false}=row
        if(typeof id!=='string'||!/^h[a-z0-9]{6}$/.test(id)||this.hosts.has(id)||!validBase(base)||typeof installed!=='boolean')continue
        this.hosts.set(id,{id,...fields(row),base,installed,on:on===true,...idle()})
      }catch{}
    }
  }
  // 上次连着的总管，开机自己接着连；那台睡着就一直等
  resume(){
    for(const h of this.hosts.values())if(h.kind==='hub'&&h.on&&!h.task){
      h.task=new Link(this,h)
      this.change(h,'checking')
      h.task.connect(true)
    }
  }
  keep(h,on){if(h.kind==='hub'&&!!h.on!==on){h.on=on;try{this.save()}catch{}}}
  view(){
    return {hosts:Array.from(this.hosts.values(),({id,kind,name,target,port,state,code,message,fix,need,base,outdated})=>({
      id,kind,name,target,port,state,...state==='pairing'&&{code},message,fix,need:need&&{...need},url:state==='connected'?local(base):'',outdated
    }))}
  }
  save(){
    read(this.file)
    const rows=Array.from(this.hosts.values(),({id,kind,name,target,port,base,installed,on})=>({id,kind,name,target,port,base,installed,...on&&{on}}))
    const tmp=this.file+'.'+hex()
    try{
      fs.mkdirSync(path.dirname(this.file),{recursive:true})
      fs.writeFileSync(tmp,JSON.stringify(rows,null,2),{mode:0o600,flag:'wx'})
      fs.renameSync(tmp,this.file)
    }catch{throw new HubError(500,'save_hosts','保存机器列表失败，请检查目录权限。')}
    finally{fs.rmSync(tmp,{force:true})}
  }
  async allocate(h,signal){
    const taken=new Set(Array.from(this.hosts.values()).filter(x=>x!==h).map(x=>x.base))
    for(let n=4800;n<=65520;n+=10){
      signal?.throwIfAborted()
      const base=n===4800?h.base:n
      if(!base||taken.has(base)||(this.used[base]??h.id)!==h.id||n===h.base||!await available(base))continue
      signal?.throwIfAborted()
      if(this.closed)return
      if(h.base===base)return
      // 一组端口只给一台机器用，移除了也不转给别人：上一台留在浏览器里的脚本还认得这个地址
      const previous=this.used[base]
      this.used[base]=h.id
      const old=h.base
      h.base=base
      this.hosts.set(h.id,h)
      try{
        fs.mkdirSync(this.home,{recursive:true})
        fs.writeFileSync(this.usedFile,JSON.stringify(this.used),{mode:0o600})
        this.save()
      }catch(e){
        if(previous===undefined)delete this.used[base]
        else this.used[base]=previous
        if(!old)this.hosts.delete(h.id)
        h.base=old
        throw e
      }
      return
    }
    throw new HubError(409,'no_ports','本机找不到一组空闲端口。')
  }
  reserve(h,signal){
    const job=this.queue.then(()=>this.allocate(h,signal))
    this.queue=job.catch(()=>{})
    return job
  }
  change(h,state,extra){
    Object.assign(h,idle(),{state},extra)
    this.emit(this.view())
  }
  async request(id,action,body){
    if(this.closed)throw new HubError(409,'closed','连接管理已关闭。')
    if(!id){
      const input=fields(body??{})
      const job=this.queue.then(async()=>{
        if(this.hosts.size>=8)throw new HubError(409,'host_limit','最多添加 8 台机器。')
        let id
        do{id='h'+hex().slice(0,6)}while(this.hosts.has(id))
        await this.allocate({id,...input,installed:false,...idle()})
      })
      this.queue=job.catch(()=>{})
      await job
      this.emit(this.view())
      return [201,this.view()]
    }
    const h=this.hosts.get(id)
    if(!h)throw new HubError(404,'no_host','找不到这台机器。')
    if(action==='poke'){
      if(h.kind==='hub'&&h.state==='connected')h.task?.poke()
      return [200,this.view()]
    }
    if(!['connect','disconnect','stop','remove'].includes(action)||action==='stop'&&h.kind==='hub')throw bad('未知操作。')
    if(h.removing)throw new HubError(409,'removing','正在移除这台机器。')
    if(action==='connect'&&h.task)return [202,this.view()]
    h.task?.abort()
    h.task=null
    if(action==='remove'){
      if(h.kind==='hub'){
        h.removing=true // 等凭证存完的空当里，别让它又连上
        if(h.saving)await h.saving.catch(()=>{})
        try{drop(this.home,'link-'+id)}catch{h.removing=false;this.change(h,'off');throw new HubError(500,'drop_link','删除设备凭证失败。')}
      }
      this.hosts.delete(id)
      try{this.save()}catch(e){h.removing=false;this.hosts.set(id,h);this.change(h,'off');throw e}
      this.emit(this.view())
    }else if(action==='disconnect'){this.keep(h,false);this.change(h,'off')}
    else{
      const task=h.task=h.kind==='hub'?new Link(this,h):new AbortController()
      this.change(h,'checking')
      if(h.kind==='hub')task.connect()
      else this.connect(h,task,body?.install===true,action==='stop')
      return [202,this.view()]
    }
    return [200,this.view()]
  }
  async close(){
    this.closed=true
    for(const h of this.hosts.values()){
      h.task?.abort()
      h.task=null
      if(h.state!=='off')this.change(h,'off')
    }
    await Promise.allSettled([...this.hosts.values()].map(h=>h.saving))
    await Promise.race([Promise.all([...this.children,this.queue]),wait(3000,null,{ref:false})]) // 跳板之类的子进程可能还攥着管道，不陪它等
  }
  command(h,signal,input,timeout,extra=[],command='sh -s'){
    signal.throwIfAborted()
    const [bin,...args]=this.ssh??[client()]
    if(!bin)throw Error('本机找不到 SSH，请先安装 OpenSSH 客户端。')
    args.push(...options)
    if(h.port)args.push('-p',String(h.port))
    args.push(...extra,'--',h.target)
    if(command)args.push(command)
    const p=this.run(bin,args,{windowsHide:true})
    const done=new Promise(resolve=>{
      let out=Buffer.alloc(0),err=Buffer.alloc(0),problem
      const kill=()=>{
        p.kill('SIGKILL')
        // 跳板可能还占着管道，主动关掉才能等到 close
        p.stdin.destroy()
        p.stdout.destroy()
        p.stderr.destroy()
      }
      const timer=timeout&&setTimeout(()=>{
        problem=failure(h,'timed out')
        kill()
      },timeout)
      signal.addEventListener('abort',kill,{once:true})
      p.stdout.on('data',b=>{out=Buffer.concat([out,b]).subarray(-1048576)})
      p.stderr.on('data',b=>{err=Buffer.concat([err,b]).subarray(-8192)})
      p.stdin.on('error',()=>{})
      const end=()=>{clearTimeout(timer);signal.removeEventListener('abort',kill)}
      p.on('error',()=>{ // 没启动起来的进程不一定再有 close
        problem=Error('本机启动 SSH 失败，请检查安装。')
        if(p.pid===undefined){end();resolve({out:'',error:problem})}
      })
      p.once('close',code=>{
        end()
        const error=code!==0||!command?failure(h,err.toString(),!command):null
        resolve({out:out.toString(),error:problem??error})
      })
      p.stdin.end(input)
    })
    this.children.add(done)
    done.then(()=>this.children.delete(done))
    return done.then(({out,error})=>{
      signal.throwIfAborted()
      if(error)throw error
      return out
    })
  }
  async agent(h,signal,version,stop){
    if(!versionId.test(version))throw Error('版本号不对。')
    const script=findNode+'\n"$node" --no-warnings "$dir/app/'+version+'/server/remote-agent.mjs" '+(stop?'stop':'start '+(Number(this.port())||0))+'\n'
    const out=await this.command(h,signal,script,100000)
    let result
    try{result=JSON.parse(out.trim().split('\n').at(-1))}catch{}
    if(result?.ok!==true)throw Error(mask(String(result?.message||'远程后台无响应。')).replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,200))
    return {outdated:result.outdated===true,message:result.plain===true?'那台 Mac 当前无人登录桌面，Claude 可能显示未登录。登录桌面后断开重连即可。':''}
  }
  // 隧道还在、那头的后台却没了时，ssh 自己不会说，得定时敲一下
  async watch(base,signal){
    for(let missed=0;missed<3;){
      await wait(this.beat,null,{signal})
      missed=await alive(base,signal)?0:missed+1
    }
    throw Object.assign(Error('远程后台没有回应。'),{retry:true})
  }
  async connect(h,task,install,stop){
    const {signal}=task
    let retries=0,connected=false,app
    while(!signal.aborted){
      try{
        if(h.state!=='checking')this.change(h,'checking')
        app??=bundle(this.root)
        const tag='HUB_'+hex()+'_'
        const out=await this.command(h,signal,probe(app.version,tag),40000)
        signal.throwIfAborted()
        const info=Object.create(null)
        for(const line of out.split(/\r?\n/)){
          const i=line.indexOf('=')
          if(line.startsWith(tag)&&i>tag.length)info[line.slice(tag.length,i)]=line.slice(i+1)
        }
        if(!['Linux','Darwin'].includes(info.os))throw Error('只支持 macOS 和 Linux')
        if(stop){
          const version=info.app==='yes'?app.version:info.previous
          if(info.node&&versionId.test(version))await this.agent(h,signal,version,true)
          else throw Error('远程机器上找不到这个版本，请先连接一次。')
          signal.throwIfAborted()
          this.change(h,'off')
          return
        }
        if(!info.home?.startsWith('/')||/[:'"\p{Cc}]/u.test(info.home))throw Error('远程用户主目录路径不支持转发。')
        const dir=info.home+'/.ai-hub-remote/run/'
        if(Buffer.byteLength(dir+'hub.sock')>100)throw Error('远程用户主目录路径过长，无法容纳套接字路径。')
        if(!info.node||info.app!=='yes'){
          if(!install&&(!h.installed||!info.node)){
            this.change(h,'confirm',{need:{node:!info.node,app:true}})
            return
          }
          this.change(h,'installing')
          if(info.tar!=='yes')throw Error('请先在远程机器上安装 tar。')
          const end=Date.now()+600000
          if(!info.node)await this.command(h,signal,installer(info),600000)
          signal.throwIfAborted()
          const bytes=app.archive()
          await this.command(h,signal,bytes,Math.max(1,end-Date.now()),[],unpack(app.version))
          signal.throwIfAborted()
          const installed=h.installed
          h.installed=true
          try{this.save()}catch(e){h.installed=installed;throw e}
        }
        this.change(h,'starting')
        const extra=await this.agent(h,signal,app.version,false)
        await this.reserve(h,signal)
        signal.throwIfAborted()
        const args=['-N','-o','ExitOnForwardFailure=yes']
        for(let i=0;i<=8;i++)args.push('-L','127.0.0.1:'+(h.base+i)+':'+dir+(i?'p'+i:'hub')+'.sock')
        using polling=deadline(signal)
        const tunnel=this.command(h,polling.signal,null,0,args,'')
        try{
          await Promise.race([tunnel,hello(h.base,polling.signal)])
          signal.throwIfAborted()
          connected=true
          retries=0
          this.change(h,'connected',extra)
          await Promise.race([tunnel,this.watch(h.base,polling.signal)])
        }finally{
          polling.stop()
          await tunnel.catch(()=>{})
        }
      }catch(e){
        if(signal.aborted)return
        const extra={message:e.message,fix:e.fix??''}
        if(stop||!connected||!e.retry){
          this.change(h,'error',extra)
          return
        }
        this.change(h,'retrying',extra)
        const ms=this.delays[Math.min(retries++,this.delays.length-1)]
        await wait(ms,null,{signal}).catch(()=>{})
      }finally{
        if(h.task===task&&['error','off','confirm'].includes(h.state))h.task=null
      }
    }
  }
}
async function alive(base,signal,ms=5000){
  using limit=deadline(signal,ms)
  try{
    const res=await fetch(local(base)+'api/hello?n=x',{signal:limit.signal,redirect:'error'})
    if(res.status!==200){
      await res.body?.cancel()
      return false
    }
    return !!(await res.json()).proof
  }catch{return false}
}
async function hello(base,signal){
  const end=Date.now()+20000
  while(Date.now()<end){
    signal.throwIfAborted()
    if(await alive(base,signal,1000))return
    await wait(100,null,{signal})
  }
  throw Object.assign(Error('等待 20 秒后，远程后台仍未连通。'),{retry:true})
}
