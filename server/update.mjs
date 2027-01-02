// 软件更新：查新版、在后台下好、核对、试开一次。换文件由外壳做（Windows 是 launcher/update.cs，Linux 是 launcher/linux/ai-hub）。
// 只管解压即用的包；git 克隆来的跟着 git 走。东西都放在程序文件夹的 .update\ 里，和程序在同一个盘，换的时候只是改名。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import zlib from 'node:zlib'
import {childEnv} from './cli.mjs'
import {deadline} from './link.mjs'

const REPO='a3401222006-bit/ai-hub',DAY=86400000,MAX=400*1024*1024
const win=process.platform==='win32',inflate=promisify(zlib.inflateRaw),run=promisify(execFile)
const local=/^http:\/\/127\.0\.0\.1:\d{1,5}\// // 只给测试用的假发布页，别的地址一律不认
const fail=message=>Object.assign(new Error(message),{known:true})
const parts=v=>/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(v)?v.split('.').map(Number):null
export function newer(a,b){
  const x=parts(a),y=parts(b)
  if(!x||!y)return false
  for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]
  return false
}
const readJson=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch{return null}}
function writeJson(f,v){fs.writeFileSync(f+'.tmp',JSON.stringify(v));fs.renameSync(f+'.tmp',f)}
export const versionOf=root=>String(readJson(path.join(root,'package.json'))?.version??'')
export function modeOf(root,platform=process.platform){
  if(fs.existsSync(path.join(root,'.git')))return 'git' // 工作树里 .git 是个文件，也算
  return fs.existsSync(path.join(root,'runtime',platform==='win32'?'node.exe':'node'))&&['win32','linux'].includes(platform)?'package':'source'
}
export const assetName=(version,platform=process.platform,arch=process.arch)=>
  'ai-hub-'+version+(platform==='win32'?'-win-x64.zip':'-linux-'+arch+'.tar.gz')

// 发布页回来的东西只当数据看：版本号、文件名、大小、校验值都要合格，地址只认自己仓库的
export function pickRelease(data,platform,arch,feed){
  const version=typeof data?.tag_name==='string'&&data.tag_name.replace(/^v/,'')
  if(!version||!parts(version)||data.draft||data.prerelease)throw fail('无法解析发布页返回的内容。')
  const name=assetName(version,platform,arch),a=Array.isArray(data.assets)?data.assets.find(x=>x?.name===name):null
  const base=feed??'https://github.com/'+REPO+'/releases/download/v'+version+'/'
  const sha256=/^sha256:([0-9a-f]{64})$/.exec(a?.digest)?.[1]
  const ok=sha256&&a.browser_download_url===base+name&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=MAX
  return {version,asset:ok?{url:a.browser_download_url,size:a.size,sha256}:null}
}

// 系统里设了代理就跟着走（国内多半要）；没设就直连
async function proxied(){
  const env=await childEnv()
  if(win&&!Object.keys(env).some(k=>/^(https?|all)_proxy$/i.test(k)))try{
    const key='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
    const {stdout}=await run('reg.exe',['query',key],{windowsHide:true,timeout:5000})
    const on=/ProxyEnable\s+REG_DWORD\s+0x1\b/.test(stdout),raw=/ProxyServer\s+REG_SZ\s+(\S+)/.exec(stdout)?.[1]
    const host=raw&&(/(?:^|;)https=([^;]+)/.exec(raw)?.[1]??(raw.includes('=')?null:raw))
    if(on&&host)Object.assign(env,{HTTPS_PROXY:/^https?:/.test(host)?host:'http://'+host,NO_PROXY:[env.NO_PROXY,'127.0.0.1,localhost'].filter(Boolean).join(',')})
  }catch{}
  return env
}
async function request(url,init){
  if(local.test(url))return fetch(url,init)
  const restore=http.setGlobalProxyFromEnv?.(await proxied())
  try{return fetch(url,init)}finally{restore?.()}
}

// 自己拆 zip：系统自带的几种拆法对中文文件名都不稳。整包的校验值已经对过
export async function unzip(file,dir){
  const b=await fs.promises.readFile(file)
  let end=b.length-22
  while(end>=0&&b.readUInt32LE(end)!==0x06054b50)end--
  if(end<0)throw fail('无法打开安装包。')
  const base=path.resolve(dir)+path.sep
  let at=b.readUInt32LE(end+16),total=0
  for(let n=b.readUInt16LE(end+10);n>0;n--){
    if(b.readUInt32LE(at)!==0x02014b50)throw fail('无法打开安装包。')
    const method=b.readUInt16LE(at+10),packed=b.readUInt32LE(at+20),size=b.readUInt32LE(at+24)
    const nameLen=b.readUInt16LE(at+28),skip=nameLen+b.readUInt16LE(at+30)+b.readUInt16LE(at+32),head=b.readUInt32LE(at+42)
    const name=b.toString('utf8',at+46,at+46+nameLen).replaceAll('\\','/')
    at+=46+skip
    const inner=name.split('/').slice(1).join('/') // 最外面那层文件夹不要
    if(!inner||name.endsWith('/'))continue
    const target=path.resolve(dir,inner)
    if(!target.startsWith(base)||/[:\0]/.test(inner)||(total+=size)>4*MAX)throw fail('安装包内容无效。')
    const from=head+30+b.readUInt16LE(head+26)+b.readUInt16LE(head+28),raw=b.subarray(from,from+packed)
    if(method!==0&&method!==8)throw fail('无法打开安装包。')
    const out=method?await inflate(raw,{maxOutputLength:Math.max(size,1)}):raw
    if(out.length!==size)throw fail('无法打开安装包。')
    await fs.promises.mkdir(path.dirname(target),{recursive:true})
    await fs.promises.writeFile(target,out)
  }
}

// 换之前先拿空数据把新版开一次：后台起得来、网页出得来才算能用
export async function tryOut(stage,dir,wait=60000,signal){
  await fs.promises.mkdir(dir,{recursive:true})
  signal?.throwIfAborted()
  const env={}
  for(const [k,v] of Object.entries(process.env))if(!/^(AI_HUB_|NODE_)/.test(k))env[k]=v
  const p=spawn(path.join(stage,'runtime',win?'node.exe':'node'),['--no-warnings',path.join(stage,'server','main.mjs')],
    {cwd:dir,windowsHide:true,stdio:['ignore','pipe','ignore'],env:{...env,AI_HUB_HOME:dir,AI_HUB_SOURCE_HOME:dir,AI_HUB_PORT:'0'}})
  const gone=new Promise(r=>{p.once('exit',r);p.once('error',r)})
  const cancel=()=>p.kill('SIGKILL')
  signal?.addEventListener('abort',cancel)
  try{
    const url=await new Promise((resolve,reject)=>{
      let text=''
      const bad=()=>reject(fail('新版本启动测试失败，未应用更新。')),timer=setTimeout(bad,wait)
      gone.then(()=>{clearTimeout(timer);bad()})
      p.stdout.on('data',d=>{
        const m=/http:\/\/127\.0\.0\.1:\d+/.exec(text+=d)
        if(m){clearTimeout(timer);resolve(m[0])}
      })
    })
    async function probe(path,opts){
      using limit=deadline(signal,10000)
      const r=await fetch(url+path,{...opts,signal:limit.signal})
      if(!r.ok){
        await r.body?.cancel()
        return ''
      }
      return await r.text()
    }
    const page=await probe('/').catch(()=>'')
    if(!page.includes('GluB'))throw fail('新版本启动测试失败，未应用更新。')
    await probe('/api/quit',{method:'POST',headers:{'x-ai-hub':'1'}}).catch(()=>{})
    await Promise.race([gone,new Promise(r=>setTimeout(r,10000).unref())])
    signal?.throwIfAborted()
  }finally{
    signal?.removeEventListener('abort',cancel)
    if(p.exitCode===null&&p.signalCode===null){p.kill('SIGKILL');await Promise.race([gone,new Promise(r=>setTimeout(r,5000))])}
    await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200}).catch(()=>{})
  }
}

// 0.4.0 及更早，程序叫「AI 总管.exe」，更新时也按这个名字找。试开新版时（在 .update\stage 里）给它补一份，新装的不受影响
export function keepOldName(root){
  const old='AI '+String.fromCharCode(0x603b,0x7ba1)+'.exe',now=path.join(root,'GluB.exe'),up=path.dirname(root)
  if(path.basename(root)!=='stage'||path.basename(up)!=='.update'||!fs.existsSync(now)||!fs.existsSync(path.join(path.dirname(up),old)))return false
  fs.copyFileSync(now,path.join(root,old))
  return true
}

export class Update{
  constructor({root,home,auto=()=>true,emit=()=>{},send=request,platform=process.platform,arch=process.arch,feed=process.env.AI_HUB_UPDATE_FEED,now=Date.now,trial=tryOut,firstMs=60000,everyMs=3600000}){
    Object.assign(this,{root,home,auto,emit,send,platform,arch,now,trial,everyMs})
    this.feed=local.test(feed??'')?feed:undefined
    this.dir=path.join(root,'.update')
    this.mode=modeOf(root,platform)
    this.version=versionOf(root)
    this.state='idle' // idle 没事 / checking / available 有新版 / downloading / ready 等换上
    this.latest=null;this.asset=null;this.error='';this.percent=0
    this.saved=this.mode==='package'&&readJson(this.at('state.json'))||{}
    if(this.mode==='package'){
      this.settle()
      this.timer=setTimeout(()=>this.tick(),firstMs)
      this.timer.unref()
    }
  }
  at(name){return path.join(this.dir,name)}
  // 上次下好的还能不能用；已经换上了的清掉。换到一半（swap.json 还在）时不碰，那是外壳的事
  settle(){
    if(fs.existsSync(this.at('swap.json')))return
    const r=readJson(this.at('ready.json'))
    if(r&&newer(r.version,this.version)&&versionOf(this.at('stage'))===r.version){this.latest=r.version;this.state='ready';return}
    for(const f of ['ready.json','stage','package.part','try'])fs.rm(this.at(f),{recursive:true,force:true},()=>{})
    if(newer(this.saved.failed,this.version))this.latest=this.saved.failed // 刚退回旧版，不等下次检查就说明白
  }
  view(){
    const {version,mode,state,latest,error,percent}=this
    return {version,mode,state,latest,error,percent,platform:this.platform,checkedAt:this.saved.checkedAt??null,failed:this.saved.failed===latest&&latest?latest:null,
      page:'https://github.com/'+REPO+'/releases'+(latest?'/tag/v'+latest:'')}
  }
  set(patch){Object.assign(this,patch);this.emit(this.view())}
  save(patch){
    Object.assign(this.saved,patch)
    if(this.mode!=='package')return
    try{fs.mkdirSync(this.dir,{recursive:true});writeJson(this.at('state.json'),this.saved)}catch{}
  }
  async tick(){
    try{
      if(this.auto()&&['idle','available'].includes(this.state)&&!(this.now()-this.saved.checkedAt<DAY)){
        if(await this.check(true)&&this.asset&&this.saved.failed!==this.latest)await this.download(true)
      }
    }catch{}
    if(this.closed)return
    this.timer=setTimeout(()=>this.tick(),this.everyMs)
    this.timer.unref()
  }
  async check(quiet=false){
    if(this.busy||this.state==='ready')return
    this.busy=true
    this.set({state:'checking',error:''})
    try{
      const r=await this.send(this.feed?this.feed+'latest':'https://api.github.com/repos/'+REPO+'/releases/latest',
        {headers:{Accept:'application/vnd.github+json','User-Agent':'ai-hub'},signal:AbortSignal.timeout(15000)}).catch(()=>null)
      if(!r?.ok){await r?.body?.cancel().catch(()=>{});throw fail(r?.status===403||r?.status===429?'GitHub 请求过于频繁，请稍后重试。':'连接 GitHub 失败，请稍后重试。')}
      let data
      try{data=JSON.parse((await r.text()).slice(0,2e6))}catch{}
      const {version,asset}=pickRelease(data,this.platform,this.arch,this.feed)
      this.save({checkedAt:this.now()})
      const is=newer(version,this.version)
      this.asset=is?asset:null
      this.set({state:is?'available':'idle',latest:version})
      return true
    }catch(e){
      this.set({state:newer(this.latest,this.version)?'available':'idle',error:quiet?'':e.known?e.message:'检查更新失败，请稍后重试。'})
    }finally{this.busy=false}
  }
  async download(quiet=false){
    if(this.busy||this.mode!=='package'||this.state!=='available')return
    if(!this.asset)return this.set({error:'该版本暂无适用于此电脑的安装包，请前往下载页查看。'})
    this.busy=true
    const {asset,latest}=this,part=this.at('package.part'),stage=this.at('stage'),stop=this.stop=new AbortController()
    this.set({state:'downloading',percent:0,error:''})
    try{
      try{fs.mkdirSync(this.dir,{recursive:true});fs.accessSync(this.root,fs.constants.W_OK)}catch{throw fail('软件所在文件夹无写入权限，无法自动更新。请前往下载页手动更新。')}
      const room=d=>{const s=fs.statfsSync(d);return s.bavail*s.bsize}
      const data=fs.statSync(path.join(this.home,'hub.db'),{throwIfNoEntry:false})?.size??0
      if(room(this.root)<asset.size*6||room(this.home)<data*1.5)throw fail('磁盘空间不足，已跳过下载。')
      await fs.promises.rm(stage,{recursive:true,force:true,maxRetries:5})
      const hash=createHash('sha256')
      let got=0,idle
      const alive=()=>{clearTimeout(idle);idle=setTimeout(()=>stop.abort(),60000)} // 一分钟没动静才算断，慢没关系
      const out=await fs.promises.open(part,'w')
      try{
        alive()
        const r=await this.send(asset.url,{headers:{'User-Agent':'ai-hub'},signal:stop.signal})
        if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error()}
        for await(const chunk of r.body){
          alive()
          if((got+=chunk.length)>asset.size)throw fail('下载的安装包已损坏，已自动删除。')
          hash.update(chunk)
          await out.write(chunk)
          const percent=Math.floor(got*100/asset.size)
          if(percent>=this.percent+5)this.set({percent})
        }
      }catch(e){throw e.known?e:fail('下载未完成，请稍后重试。')}
      finally{clearTimeout(idle);await out.close()}
      if(got!==asset.size||hash.digest('hex')!==asset.sha256)throw fail('下载的安装包已损坏，已自动删除。')
      await fs.promises.mkdir(stage,{recursive:true})
      if(this.platform==='win32')await unzip(part,stage)
      else await run('tar',['-xzf',part,'-C',stage,'--strip-components=1','--no-same-owner'])
      if(versionOf(stage)!==latest||modeOf(stage,this.platform)!=='package')throw fail('安装包内容无效。')
      await this.trial(stage,this.at('try'),60000,stop.signal)
      if(stop.signal.aborted)throw Error()
      writeJson(this.at('ready.json'),{version:latest,at:this.now()})
      if(this.saved.failed===latest)this.save({failed:undefined}) // 用户自己又下了一次，允许再试
      this.set({state:'ready',percent:100})
    }catch(e){
      await fs.promises.rm(stage,{recursive:true,force:true,maxRetries:5}).catch(()=>{})
      if(!this.closed)this.set({state:'available',error:quiet?'':e.known?e.message:'更新失败，请稍后重试。'})
    }finally{
      await fs.promises.rm(part,{force:true}).catch(()=>{})
      this.busy=false
    }
  }
  // Linux：另起一个脱离后台的脚本，它会停掉这个后台、换好再开。Windows 由窗口来做
  apply(){
    if(this.applying||this.state!=='ready'||this.platform!=='linux')return false
    const script=path.join(this.root,'ai-hub')
    // KillMode=process：脚本退了别把它刚拉起来的新后台一起杀掉
    const [cmd,args]=process.env.INVOCATION_ID?['systemd-run',['--user','--collect','-p','KillMode=process','--setenv=AI_HUB_HOME='+this.home,'--setenv=AI_HUB_PORT='+(process.env.AI_HUB_PORT??4777),script,'update']]:[script,['update']]
    this.applying=true
    const bad=()=>{
      this.applying=false
      if(!this.closed)this.set({error:'更新失败，请在终端中运行 ai-hub update 查看原因。'})
    }
    try{
      spawn(cmd,args,{detached:true,stdio:'ignore',cwd:this.home}).on('error',bad).on('exit',code=>{if(code!==0)bad()}).unref()
    }catch{bad();return false}
    return true
  }
  request(action){
    if(action==='check'){if(this.mode==='package'||!this.busy)this.check();return [200,this.view()]}
    if(action==='download'){this.download();return [200,this.view()]}
    if(action==='apply')return this.apply()?[200,{}]:[409,{message:'暂时无法更新，请刷新后重试。'}]
    return [404,{}]
  }
  close(){this.closed=true;clearTimeout(this.timer);this.stop?.abort()}
}
