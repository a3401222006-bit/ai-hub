import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {onPath} from './cli.mjs'
import {HubError} from './snapshot.mjs'
import * as art from './art.mjs'
import {read as readBalance,supported as hasBalance} from './balance.mjs'
import * as claude from './runners/claude.mjs'
import * as codex from './runners/codex.mjs'
import * as antigravity from './runners/antigravity.mjs'

export const BUILTIN={
  claude:{name:'Claude',runner:claude,missing:'未找到 Claude 命令行'},
  codex:{name:'GPT',runner:codex,missing:'未找到 codex 命令行'},
  antigravity:{name:'Gemini',runner:antigravity,missing:'未找到 agy 命令行'}
}
export const defaults=Object.fromEntries(Object.entries(BUILTIN).map(([id,b])=>[id,b.name]))
export const builtin=id=>typeof id==='string'&&Object.hasOwn(BUILTIN,id)
const reserved=new Set('jev user peer system hub group compare all review'.split(' '))
export const external=id=>typeof id==='string'&&/^[a-z][a-z0-9-]{1,23}$/.test(id)&&!builtin(id)&&!reserved.has(id)
const presets=[
  ['dsh','DeepSeek Harness','dsh --profile acp','@deepseek-ai/dsh','dsh web'],
  ['grok','Grok','grok agent stdio','@xai-official/grok','grok login'],
  ['qwen','Qwen Code','qwen --acp','@qwen-code/qwen-code','qwen'],
  ['kimi','Kimi Code','kimi acp','@moonshot-ai/kimi-code','kimi'],
  ['copilot','GitHub Copilot','copilot --acp','@github/copilot','copilot'],
  ['opencode','OpenCode','opencode acp','opencode-ai','opencode auth login'],
  ['codebuddy','CodeBuddy','codebuddy --acp','@tencent-ai/codebuddy-code','codebuddy']
].map(([id,name,cmd,pkg,login])=>({id,name,kind:'acp',command:cmd.split(' '),install:'npm install -g '+pkg,login}))
presets[0].readOnlyEnv={DSH_PERMISSION_MODE:'read-only'}
// 官方价，每百万 token：[新输入, 缓存命中, 输出]。2026-12-27 抄自 https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ ；法定节假日没算进来
const flash=[1,.02,4],pro=[4.5,.15,13.5]
const deepseek={unit:'¥',models:{'deepseek-flash':flash,'deepseek-v4-flash':flash,'deepseek-v4-pro':pro},
  peak:{times:2,zone:8,days:[1,2,3,4,5],hours:[[9,12],[14,18]]},page:'https://platform.deepseek.com/usage'}
presets[0].price=deepseek
presets[0].color='#4a86ff'
presets.push({id:'deepseek',name:'DeepSeek',kind:'openai',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',price:deepseek,color:'#4a86ff',
  about:'仅支持聊天和对比，无法访问本地文件',home:'https://platform.deepseek.com/api_keys'})

const bad=m=>new HubError(400,'bad_agent',m)
const conflict=m=>new HubError(409,'agent_conflict',m)
const local=url=>['127.0.0.1','localhost'].includes(new URL(url).hostname)
const strings=a=>Array.isArray(a)&&a.every(x=>typeof x==='string'&&!x.includes('\0'))
const positive=x=>typeof x==='number'&&x>=0&&x<1e6
function checkPrice(p){
  const k=p?.peak,ok=p&&typeof p==='object'&&Object.keys(p).every(x=>['unit','models','peak','page'].includes(x))&&
    typeof p.unit==='string'&&/^[^\s\d<>]{1,4}$/.test(p.unit)&&p.models&&typeof p.models==='object'&&Object.keys(p.models).length>0&&Object.keys(p.models).length<=50&&
    Object.values(p.models).every(m=>Array.isArray(m)&&m.length===3&&m.every(positive))&&
    (p.page===undefined||typeof p.page==='string'&&/^https:\/\/[\w.-]+(\/[\w./?=&%-]*)?$/.test(p.page))&&
    (k===undefined||k&&positive(k.times)&&Number.isInteger(k.zone)&&Math.abs(k.zone)<=14&&Array.isArray(k.days)&&k.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6)&&
      Array.isArray(k.hours)&&k.hours.every(h=>Array.isArray(h)&&h.length===2&&h.every(x=>Number.isInteger(x)&&x>=0&&x<=24)))
  if(!ok)throw bad('price 格式不正确，请参考接入指南中的示例填写。')
}
function validate(s,id){
  if(!s||typeof s!=='object'||Array.isArray(s))throw bad('说明文件必须为 JSON 对象。')
  if(!external(s.id)||s.id!==id)throw bad('id 须与文件名一致，由 2–24 个小写字母、数字或短横线组成，以字母开头，且不能使用保留名称。')
  if(typeof s.name!=='string'||!s.name.trim()||[...s.name].length>20||/[\r\n\u2028\u2029]/.test(s.name))throw bad('name 须为 1–20 个字，不能包含换行。')
  if(!['acp','openai'].includes(s.kind))throw bad('kind 只能填 acp 或 openai。')
  const acp=s.kind==='acp'
  const fields=['id','name','kind','color','about','install','login','home','price',...acp?['command','readOnlyMode','writeMode','readOnlyEnv']:['baseUrl','model','models']]
  for(const k of Object.keys(s)){
    if(!fields.includes(k))throw bad('未知字段 '+k+'。')
    if(!['command','models','readOnlyEnv','price'].includes(k)&&typeof s[k]!=='string')throw bad(k+' 必须为字符串。')
  }
  if('color' in s&&!/^#[a-f\d]{6}$/i.test(s.color))throw bad('color 格式必须为 #rrggbb。')
  if('about' in s&&[...s.about].length>40)throw bad('about 最多写 40 个字。')
  if('price' in s)checkPrice(s.price)
  if(acp){
    if(!strings(s.command)||!s.command[0]?.trim()||s.command.length>20)throw bad('command 须包含 1–20 个字符串，第一项为程序。')
    const bin=s.command[0]
    if(/^[\\/]{2}/.test(bin))throw bad('command 不能指向网络上的共享文件夹。')
    const env=s.readOnlyEnv
    if(env!==undefined&&(!env||typeof env!=='object'||Array.isArray(env)||!Object.keys(env).length||Object.keys(env).length>5||
      Object.entries(env).some(([k,v])=>!/^[A-Z][A-Z0-9_]{1,60}$/.test(k)||/^(PATH|NODE_|LD_|DYLD_|ELECTRON_|COMSPEC|SYSTEMROOT)/.test(k)||typeof v!=='string'||!/^[\w.-]{1,60}$/.test(v))))
      throw bad('readOnlyEnv 须包含 1–5 个大写变量名和简单值，且不能覆盖系统变量。')
    if(!path.isAbsolute(bin)&&(/[\\/:]/.test(bin)||bin==='.'||bin==='..'))throw bad('command 第一项须为程序名或绝对路径。')
  }else{
    try{
      const u=new URL(s.baseUrl)
      if(!/^https:\/\//i.test(s.baseUrl)&&!(/^http:\/\/(?:127\.0\.0\.1|localhost)(?=[:/]|$)/i.test(s.baseUrl)&&local(s.baseUrl))||
        u.username||u.password||/[?#\s\\]/.test(s.baseUrl)||/^https?:\/\/[^/]*@/i.test(s.baseUrl))throw Error()
    }catch{throw bad('baseUrl 要用 HTTPS（本机可用 HTTP），不能含账号密码、问号或井号。')}
    if(!s.model?.trim())throw bad('model 要填默认模型。')
    if('models' in s&&!strings(s.models))throw bad('models 必须为字符串数组。')
  }
  return s
}
const file=f=>{try{return fs.statSync(f).isFile()}catch{return false}}
export function resolveCommand([bin,...args]){
  const win=process.platform==='win32'
  let f=path.isAbsolute(bin)?path.resolve(bin):win&&!path.extname(bin)?onPath(bin+'.exe',bin+'.cmd'):onPath(bin)
  if(!f||!file(f))return
  if(/\.cmd$/i.test(f)){
    const shim=fs.readFileSync(f,'utf8')
    if(/ELECTRON_RUN_AS_NODE=1/.test(shim)){ // 桌面软件自带的命令行：要先设变量再启动，只能交给系统的 cmd；路径和参数里有特殊符号的不收
      if([f,...args].some(x=>/[&|<>^%!"()\r\n]/.test(x)))return
      return [path.join(process.env.SystemRoot??'C:\\Windows','System32','cmd.exe'),'/d','/c',f,...args]
    }
    const targets=shim.matchAll(/%(?:dp0%|~dp0)[\\/]?([^"\r\n%]*?\.(?:[cm]?js|exe))(?="|\s|$)/gi)
    const match=[...targets].find(m=>!/^node\.exe$/i.test(m[1]))
    if(!match)return
    f=path.resolve(path.dirname(f),match[1].replaceAll('\\',path.sep))
    if(/^[\\/]{2}/.test(f)||!file(f))return
  }
  if(/\.[cm]?js$/i.test(f))return [process.execPath,f,...args]
  if(/\.bat$/i.test(f)||win&&!/\.exe$/i.test(f))return
  return [f,...args]
}
function write(file,value){
  const tmp=file+'.'+randomUUID()
  try{
    fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600})
    fs.renameSync(tmp,file)
  }finally{fs.rmSync(tmp,{force:true})}
}
const stamp=s=>s&&[s.mtimeNs,s.ctimeNs,s.ino,s.size].join('/')
const messages={missing:'未找到该命令，请填写 .exe 或 .js 文件的完整路径。',needs_allow:'请核对后允许。',needs_key:'请先填写密钥。',needs_check:'请运行检测。',ready:''}
const defaultCheck=async opts=>(await import('./agent-check.mjs')).check(opts)
const defaultKeys=await import('./keys.mjs').catch(e=>{if(e.code!=='ERR_MODULE_NOT_FOUND')throw e})

export class Agents{
  constructor(home,{keys=defaultKeys,check=defaultCheck,emit=()=>{},balance=readBalance}={}){
    this.dir=path.resolve(home,'agents')
    this.file=path.join(home,'agents-state.json')
    Object.assign(this,{home,keys,check,emit,balance,balances:new Map(),asks:new Map(),files:new Map(),jobs:new Map(),drawing:new Map(),history:new Map(),writing:new Set()})
    this.state=Object.create(null)
    try{
      const data=JSON.parse(fs.readFileSync(this.file,'utf8'))
      for(const [id,v] of Object.entries(data))if(external(id)&&typeof v?.allowed==='string')this.state[id]=v
    }catch{}
    try{ // 移除过的，旧对话还要显示它的名字
      for(const n of fs.readdirSync(path.join(this.dir,'removed')))try{
        const a=JSON.parse(fs.readFileSync(path.join(this.dir,'removed',n),'utf8'))
        if(external(a.id)&&typeof a.name==='string')this.history.set(a.id,a)
      }catch{}
    }catch{}
    this.scan()
  }
  changed(id){this.emit('agents',{id})}
  scan(){
    let time,names,fresh
    try{
      const stat=fs.statSync(this.dir,{bigint:true,throwIfNoEntry:false})
      time=stamp(stat)
      fresh=stat&&Date.now()-Number(stat.mtimeMs)<1000 // 刚动过的不缓存：同一瞬间加两家，文件夹的时间可能不变
      if(time!==this.time)names=time?fs.readdirSync(this.dir).filter(n=>n.endsWith('.json')):[]
    }catch{time='unreadable';names=[]} // 文件夹读不了：先当一家都没有，下次再试
    if(time!==this.time){
      const next=new Map(names.map(n=>[n.slice(0,-5),this.files.get(n.slice(0,-5))]))
      for(const id of this.files.keys())if(!next.has(id))this.changed(id)
      this.files=next
      this.time=fresh?null:time
    }
    for(const [id,old] of this.files){
      const src=path.join(this.dir,id+'.json')
      let entry
      try{
        const stat=fs.lstatSync(src,{bigint:true}),tag=stamp(stat)
        if(old?.tag===tag)continue
        entry={tag}
        if(!stat.isFile())throw bad('请使用普通 JSON 文件。')
        if(stat.size>16384)throw bad('说明文件超过 16KB。')
        const agent=validate(JSON.parse(fs.readFileSync(src,'utf8')),id)
        entry={agent,tag}
      }catch(e){entry={...entry,message:e.status?e.message:'无法读取说明文件，请检查 JSON 格式和文件权限。'}}
      this.files.set(id,entry)
      if(entry.agent)this.history.set(id,entry.agent)
      if(entry.tag!==old?.tag||entry.message!==old?.message)this.changed(id)
    }
    return this.files
  }
  get(id,entry=this.scan().get(id)){
    if(!entry)return
    const {agent:a}=entry
    if(!a)return {id,name:id,state:'bad',message:entry.message,command:[],hash:null,hasKey:false,busy:false,canReadOnly:false,check:null}
    const {kind,readOnlyMode,writeMode,readOnlyEnv,baseUrl,models,price,...info}=a
    let command
    try{command=kind==='acp'?resolveCommand(a.command):[]}catch{}
    const hash=command&&createHash('sha256').update(JSON.stringify({kind,command,readOnlyMode,writeMode,readOnlyEnv,baseUrl})).digest('hex')
    const saved=this.state[id],hasKey=kind==='openai'&&saved?.keyFor===baseUrl&&!!this.keys?.has(this.home,id)
    const job=this.jobs.get(id),busy=!!job&&job.hash===hash&&!job.controller.signal.aborted
    const result=busy?job:saved?.check
    const check=hash&&result?.hash===hash&&Array.isArray(result.steps)?{at:result.at,steps:result.steps}:null
    const passed=check&&check.steps[0]?.id==='start'&&check.steps[0].ok===true&&check.steps[1]?.id==='reply'&&check.steps[1].ok===true
    const state=!command?'missing':saved?.allowed!==hash?'needs_allow':kind==='openai'&&!local(baseUrl)&&!hasKey?'needs_key':!passed||busy?'needs_check':'ready'
    const canReadOnly=kind==='openai'||!!check?.steps.some(step=>step?.id==='readonly'&&step.ok===true)
    return {...info,kind,baseUrl,readOnlyEnv,command:command??[],hash:hash??null,state,message:messages[state],hasKey,busy,canReadOnly,check}
  }
  names(){
    this.scan()
    return Object.fromEntries([...Object.entries(BUILTIN),...this.history].map(([id,a])=>[id,a.name]))
  }
  known(id){return builtin(id)||external(id)&&this.scan().has(id)}
  list(){return [...this.scan()].map(([id,entry])=>this.get(id,entry))}
  summary(){
    return this.list().map(({id,name,kind,color,state,canReadOnly})=>({id,name,kind,color,ready:state==='ready',canReadOnly}))
  }
  meters(){return this.list().map(a=>({id:a.id,price:this.files.get(a.id)?.agent?.price??presets.find(p=>p.id===a.id)?.price,balance:this.balanceOf(a)}))}
  // 直接接 API 的用它自己那把密钥；DeepSeek Harness 的密钥归它自己管，查余额要另给一把，
  // 存在单独的文件夹：别家 AI 只按编号在 keys/ 里找，叫什么名字都碰不到它
  balanceSlot(a){
    if(!hasBalance(a?.id))return null
    if(a.kind!=='openai')return path.join(this.home,'balance')
    return a.hasKey&&/^https:\/\/api\.deepseek\.com(\/|$)/i.test(a.baseUrl)?this.home:null
  }
  balanceOf(a){
    const slot=this.balanceSlot(a)
    if(!slot)return null
    const own=slot!==this.home,hasKey=!!this.keys?.has(slot,a.id)
    return {own,hasKey,...hasKey&&this.balances.get(a.id)}
  }
  async refreshBalances(ids){
    await Promise.all(this.list().filter(a=>!ids||ids.includes(a.id)).map(async a=>{
      const slot=this.balanceSlot(a)
      if(!slot||!a.hash||this.state[a.id]?.allowed!==a.hash||!this.keys?.has(slot,a.id))return
      const turn=(this.asks.get(a.id)??0)+1
      this.asks.set(a.id,turn)
      const load=async()=>{try{return await this.keys.load(slot,a.id)}catch{return null}}
      let next
      const key=await load()
      try{
        if(!key)throw Object.assign(new Error('密钥读取失败，请重新填写。'),{known:true})
        next={rows:await this.balance(a.id,key),at:Date.now(),error:null}
      }catch(e){next={...this.balances.get(a.id),error:e.known?e.message:'余额查询失败，请稍后重试。'}}
      if(await load()!==key||this.closed||this.asks.get(a.id)!==turn)return // 查的时候换了密钥，或后面又查了一次
      this.balances.set(a.id,next)
      this.emit('quota',{provider:a.id})
    }))
  }
  arts(){return Object.fromEntries([...this.scan().keys()].map(id=>[id,art.load(this.dir,id).text]).filter(([,text])=>text))}
  artOf(id){
    const {text,wrong,back}=art.load(this.dir,id),job=this.drawing.get(id)
    return {has:!!text,back:!!back,drawing:!!job&&!job.error,done:job?.done??0,message:job?.error??(wrong?'画稿文件存在 '+wrong.length+' 处问题：'+wrong[0]:'')}
  }
  view(){
    const agents=this.list().map(a=>({...a,art:this.artOf(a.id)}))
    return {agents,presets:presets.map(p=>({...p,installed:p.kind==='openai'||!!onPath(...(process.platform==='win32'?[p.command[0]+'.exe',p.command[0]+'.cmd']:[p.command[0]])),added:this.files.has(p.id)})),
      guide:'请按接入指南 '+path.resolve(import.meta.dirname,'../ADDING-AI.md')+' 帮我接入一家 AI，把说明文件写到 '+this.dir+'，告诉我如何安装和登录。让我自己在「设置 → 加一家 AI」核对、允许、填写密钥和自检。'}
  }
  ready(id,readOnly=false){
    const a=this.get(id)
    if(a?.state!=='ready')throw conflict((a?.name??id)+' 当前不可用，请前往「设置 → 添加 AI」重新允许并检测。')
    if(readOnly&&!a.canReadOnly)throw bad(a.name+' 未通过只读检测，不能用于只读任务、军师、复核或同题对比。')
    return {home:this.home,agent:this.files.get(id).agent,cmd:a.command}
  }
  persist(id,value){
    const next={...this.state,[id]:value}
    if(!value)delete next[id]
    write(this.file,next)
    this.state=next
    this.changed(id)
  }
  add({preset,spec}){
    if((preset===undefined)===(spec===undefined))throw bad('请提供 preset 或 spec。')
    const {price,...known}=presets.find(p=>p.id===preset)??{} // 自带的价格不写进文件，以后改价才跟得上
    const a=validate(preset===undefined?spec:known,preset??spec?.id)
    const data=JSON.stringify(a,null,2)+'\n'
    if(Buffer.byteLength(data)>16384)throw bad('说明文件超过 16KB。')
    fs.mkdirSync(this.dir,{recursive:true})
    try{fs.writeFileSync(path.join(this.dir,a.id+'.json'),data,{flag:'wx'})}
    catch(e){if(e.code==='EEXIST')throw conflict('已经添加过了。');throw e}
    return this.get(a.id)
  }
  async request(id,action,body){
    if(!body||typeof body!=='object'||Array.isArray(body))throw bad('请求格式无效。')
    if(!id)return [201,{agent:this.add(body)}]
    if(!external(id)&&action!=='remove')throw bad('id 无效。')
    const a=this.get(id)
    if(!a)throw new HubError(404,'not_found','未找到该 AI。')
    if(this.writing.has(id))throw conflict('正在保存，请稍后再试。')
    if(action==='allow'){
      if(!a.hash||a.hash!==body.hash)throw conflict('说明文件已变更，请刷新后重新允许。')
      if(this.state[id]?.allowed!==a.hash){
        const {keyFor}=this.state[id]??{}
        if(a.kind==='openai'&&keyFor!==a.baseUrl&&this.keys?.has(this.home,id)){
          this.writing.add(id)
          try{await this.keys.drop(this.home,id)}catch{throw new HubError(500,'key_failed','网址已变更，旧密钥删除失败，请重试。')}
          finally{this.writing.delete(id)}
        }
        this.persist(id,{allowed:a.hash,...keyFor===a.baseUrl&&{keyFor}})
      }
    }else if(action==='check'){
      if(!['ready','needs_check'].includes(a.state))throw conflict(a.message)
      const job=this.jobs.get(id)
      if(job&&job.hash!==a.hash){
        job.controller.abort()
        await job.done
        if(this.get(id)?.hash!==a.hash)throw conflict('说明文件已变更，请刷新后重新允许。')
        return this.request(id,action,body)
      }
      if(!this.jobs.has(id))this.start(a)
      return [202,{agent:this.get(id)}]
    }else if(action==='draw'){
      if(a.state!=='ready')throw conflict(a.message||'通过检测后才能生成画稿。')
      if(this.closed)throw conflict('GluB 正在关闭。')
      if(!this.drawing.has(id)||this.drawing.get(id).error)this.draw(a)
      return [202,{agent:this.get(id)}]
    }else if(action==='undraw'){
      if(this.artOf(id).drawing)throw conflict('正在生成画稿，请等待完成后再切换。')
      art.swap(this.dir,id)
      this.changed(id)
    }else if(action==='balance'){
      const slot=this.balanceSlot(a),key=body.key
      if(!slot||slot===this.home)throw bad('该 AI 无需另填查询余额的密钥。')
      if(key&&(!a.hash||this.state[id]?.allowed!==a.hash))throw conflict(messages.needs_allow)
      if(typeof key!=='string'||key.length>300||/[^\x21-\x7e]/.test(key))throw bad('密钥里不能有空格、换行或中文。')
      this.writing.add(id)
      try{
        let rows
        if(key)try{rows=await this.balance(id,key)}catch(e){throw e.known?bad(e.message):new HubError(500,'balance_failed','余额查询失败，请稍后重试。')} // 先查成了再存
        if(this.closed)throw conflict('GluB 正在关闭。')
        this.asks.set(id,(this.asks.get(id)??0)+1)
        try{await(key?this.keys.save(slot,id,key):this.keys.drop(slot,id))}
        catch{throw new HubError(500,'key_failed','密钥保存或删除失败，请重试。')}
        if(key)this.balances.set(id,{rows,at:Date.now(),error:null});else this.balances.delete(id)
      }finally{this.writing.delete(id)}
      this.emit('quota',{provider:id})
      return [200,{balance:this.balanceOf(this.get(id))}]
    }else if(action==='remove'||action==='key'){
      if(action==='key'&&(a.kind!=='openai'||typeof body.key!=='string'))throw bad('请填写字符串密钥。')
      if(action==='key'&&(!a.hash||this.state[id]?.allowed!==a.hash))throw conflict('请先核对网址并点击允许，再填写密钥。')
      this.writing.add(id)
      try{
        const job=this.jobs.get(id)
        if(job){job.controller.abort();await job.done}
        try{
          if(action==='key'&&body.key)await this.keys.save(this.home,id,body.key)
          else if(external(id))await this.keys?.drop(this.home,id) // 文件名不合规的本来就存不了密钥
          this.balances.delete(id)
          if(action==='remove'&&hasBalance(id))await this.keys?.drop(path.join(this.home,'balance'),id)
        }catch{throw new HubError(500,'key_failed','密钥保存或删除失败，请重试。')}
        if(action==='remove'){
          const dir=path.join(this.dir,'removed')
          fs.mkdirSync(dir,{recursive:true})
          const dest=path.join(dir,id+'.json')
          fs.renameSync(path.join(this.dir,id+'.json'),fs.existsSync(dest)?dest+'.'+randomUUID():dest)
          this.persist(id,null)
          this.scan()
          return [200,{}]
        }
        this.persist(id,{allowed:this.state[id]?.allowed,...body.key&&{keyFor:a.baseUrl}})
      }finally{this.writing.delete(id)}
    }else throw new HubError(404,'not_found','未知操作。')
    return [200,{agent:this.get(id)}]
  }
  draw({id,command,canReadOnly}){
    const controller=new AbortController(),job={controller,done:0},timer=setTimeout(()=>controller.abort(),15*60000)
    this.drawing.set(id,job)
    job.end=art.draw({home:this.home,agent:this.files.get(id).agent,cmd:command,readOnly:canReadOnly,signal:controller.signal,onStep:n=>{job.done=n;this.changed(id)}})
      .then(text=>{if(this.closed)return;if(fs.existsSync(path.join(this.dir,id+'.json')))art.save(this.dir,id,text);this.drawing.delete(id)})
      .catch(e=>{job.error=controller.signal.aborted?'生成画稿超时，已停止，请重试。':'生成画稿失败：'+e.message})
      .finally(()=>{clearTimeout(timer);if(!this.closed)this.changed(id)})
    this.changed(id)
  }
  start({id,hash,command}){
    if(this.closed)throw conflict("GluB 正在关闭。")
    const controller=new AbortController(),job={controller,hash,at:Date.now(),steps:[]}
    this.jobs.set(id,job)
    const {signal}=controller,agent=this.files.get(id).agent
    const onStep=step=>{
      if(signal.aborted)return
      job.steps.push(step)
      this.changed(id)
    }
    job.done=Promise.resolve().then(async()=>{
      if(signal.aborted||this.get(id)?.hash!==hash)return
      let result
      try{result=await this.check({home:this.home,agent,cmd:command,signal,onStep})}
      catch{result={steps:[{id:'start',name:'正常启动',ok:false,message:'检测失败，请检查配置后重试。'}]}}
      if(signal.aborted||this.get(id)?.hash!==hash||this.state[id]?.allowed!==hash)return
      const {steps,canReadOnly,canResume,canImage,models}=result
      this.persist(id,{...this.state[id],check:{hash,at:Date.now(),steps,canReadOnly,canResume,canImage,models}})
    }).catch(()=>{}).finally(()=>{this.jobs.delete(id);this.changed(id)})
    this.changed(id)
  }
  async close(){
    this.closed=true
    clearInterval(this.timer)
    for(const job of this.jobs.values())job.controller.abort()
    for(const job of this.drawing.values())job.controller.abort()
    await Promise.allSettled([...[...this.jobs.values()].map(j=>j.done),...[...this.drawing.values()].map(j=>j.end)])
  }
}
