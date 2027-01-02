import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {mask} from './mask.mjs'
import {words} from './lang.mjs'
import {deadline} from './link.mjs'

export function address(value){
  if(typeof value!=='string')return null
  const input=value.trim()
  if(!input)return null
  if(/^[\w-]+$/.test(input))return {server:'https://api.day.app',key:input}
  try{
    const url=new URL(input)
    if(url.username||url.password||!/^https?:\/\//i.test(input))return null
    if(url.protocol!=='https:'&&!(url.protocol==='http:'&&url.hostname==='127.0.0.1'))return null
    const parts=url.pathname.split('/').filter(Boolean)
    // Bark 复制的地址在密钥后面还带着示例文字。自建地址可以在密钥前加目录。
    // 分不清哪段是密钥就不收，免得把密钥当成目录发出去。
    const index=url.hostname==='api.day.app'?0:parts.length===1?0:parts.findIndex(p=>/^[A-Za-z0-9]{20,}$/.test(p))
    if(index<0)return null
    const key=decodeURIComponent(parts[index]||'')
    if(!/^[\w-]+$/.test(key))return null
    return {server:url.origin+parts.slice(0,index).map(p=>'/'+p).join(''),key}
  }catch{return null}
}

async function push(url,payload,signal){
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify(payload),redirect:'error',signal})
  if(!response.ok){
    await response.body?.cancel()
    return false
  }
  const data=await response.json()
  return data?.code===200
}

function quiet(now,{quietFrom:start,quietTo:end}){
  if(!start||!end||start===end)return false
  const date=new Date(now)
  const time=[date.getHours(),date.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':')
  return start<end?time>=start&&time<end:time>=start||time<end
}
function notice(items,summary,{t}){
  const wait=items.some(x=>x.kind==='needs_you')
  const first=items[0]
  const who={claude:'Claude',codex:'GPT',antigravity:'Gemini'}[first.provider]||'AI'
  const action={done:'已完成',error:'失败',needs_you:first.quiet?'可能卡住了':'待你处理'}[first.kind]
  // 自动起的标题是从你的原话里截的，不带到手机上：只写哪个项目。自己起的名字才写。
  const title=summary?t('有 {0} 项待你查看',items.length):first.compareId?t('同题对比结果已生成'):who+' '+t(action)
  return {title,body:summary||first.compareId?'':mask((first.named===false?first.project:first.title)||''),...wait&&{level:'timeSensitive'}}
}

export class Bark{
  constructor(home,settings,inbox,online,{now=Date.now,send=push}={}){
    this.file=path.join(home,'bark.json')
    this.settings=settings
    this.inbox=inbox
    this.online=online
    this.now=now
    this.send=send
    this.activeAt=-Infinity
    this.pending=new Map()
    this.retries=[]
    this.last=null
    this.controller=new AbortController()
    try{
      const {server,key}=JSON.parse(fs.readFileSync(this.file,'utf8'))
      if(typeof key==='string'&&/^[\w-]+$/.test(key))this.target=address(server+'/'+key)
    }catch{}
    this.reset()
  }
  view(){
    const key=this.target?.key
    return {ready:!!key,tail:key?.length>4?key.slice(-4):'',last:this.last}
  }
  save(value){
    const target=value===''?null:address(value)
    if(!target&&value!=='')return false
    if(target){
      const tmp=this.file+'.'+randomUUID()
      try{
        fs.writeFileSync(tmp,JSON.stringify(target),{flag:'wx',mode:0o600})
        fs.renameSync(tmp,this.file)
      }finally{fs.rmSync(tmp,{force:true})}
    }else fs.rmSync(this.file,{force:true})
    this.controller.abort()
    this.controller=new AbortController()
    this.target=target
    this.last=null
    this.retries=[]
    this.reset()
    return true
  }
  presence(){this.activeAt=this.now()}
  reset(){
    this.enabled=!!this.target&&this.settings.values.bark
    if(!this.enabled)this.retries=this.retries.filter(r=>r.test)
    this.pending.clear()
    this.windowStart=null
    this.sentCount=0
    // 启动、开启或换手机时，先把已有的记下来。
    this.known=new Set(this.enabled?this.current().keys():[])
  }
  get words(){return words(this.settings.values.language)}
  current(){
    return new Map(this.inbox().map(item=>[JSON.stringify([item.threadId,item.runId,item.kind,item.at]),item]))
  }
  async deliver(message,retry=true,test=false,ids=[]){
    const target=this.target
    if(!target)return
    using limit=deadline(this.controller.signal,5000)
    const {signal}=limit
    const payload={device_key:target.key,group:this.words.t('AI 总管'),...message}
    let ok=false
    try{ok=!!await this.send(target.server+'/push',payload,signal)}catch{}
    if(target!==this.target||this.controller.signal.aborted)return
    this.last={at:this.now(),ok,message:ok?'已发送':retry?'发送失败，30 秒后将自动重试。':'仍发送失败，请检查地址和网络连接。'}
    if(!ok&&retry)this.retries.push({at:this.now()+30000,message,test,ids})
  }
  test(){return this.deliver({title:this.words.t('AI 总管'),body:this.words.t('收到此通知说明通知功能正常。')},true,true)}
  tick(){
    const now=this.now(),s=this.settings.values
    const silent=quiet(now,s)
    const away=!this.online()||now-this.activeAt>=120000
    const allowed=s.barkWhen==='always'||away
    const jobs=[]
    const current=this.enabled?this.current():new Map()
    this.retries=this.retries.filter(r=>{
      if(!r.test&&!s.bark)return false
      if(now<r.at)return true
      if(r.test){jobs.push(this.deliver(r.message,false,true));return false}
      if(!allowed)return false
      // 这半分钟里可能已经处理掉了，只补还没看的；赶上安静时段，等你处理的留到结束再说
      const left=r.ids.filter(id=>current.has(id)&&(s.barkEvents==='all'||current.get(id).kind!=='done'))
      if(silent){for(const id of left)if(current.get(id).kind==='needs_you')this.pending.set(id,{since:r.at-30000,held:true})}
      else if(left.length)jobs.push(this.deliver(notice(left.map(id=>current.get(id)),left.length>1,this.words),false))
      return false
    })
    if(!this.enabled)return Promise.all(jobs)
    for(const id of this.pending.keys())if(!current.has(id))this.pending.delete(id)
    for(const id of current.keys())if(!this.known.has(id))this.pending.set(id,{since:now})
    this.known=new Set(current.keys())
    const ready=[],held=[]
    let waiting=0
    for(const [id,entry] of this.pending){
      const item=current.get(id)
      if(now-entry.since<20000){
        if(s.barkEvents==='all'||item.kind!=='done')waiting++
        continue
      }
      if(!allowed||s.barkEvents==='wait'&&item.kind==='done'){
        this.pending.delete(id)
        continue
      }
      if(silent){
        if(item.kind==='needs_you')entry.held=true
        else this.pending.delete(id)
        continue
      }
      if(entry.held)held.push(id)
      else ready.push(id)
    }
    const dispatch=(ids,summary)=>{
      const items=ids.map(id=>current.get(id))
      for(const id of ids)this.pending.delete(id)
      jobs.push(this.deliver(notice(items,summary,this.words),true,false,ids))
    }
    if(held.length)dispatch(held,held.length>1)
    // 同一分钟里已经发出去的收不回来，超过三条后把剩下的攒到这一分钟结束。
    if(this.windowStart!==null&&now-this.windowStart>=60000){
      if(ready.length&&this.sentCount+ready.length>3){
        dispatch(ready,ready.length>1)
        ready.length=0
      }
      this.windowStart=null
      this.sentCount=0
    }
    if(ready.length){
      this.windowStart??=now
      if(this.sentCount+ready.length+waiting>3){
        if(!this.sentCount&&!waiting){
          dispatch(ready,true)
          this.sentCount=ready.length
        }
      }else{
        for(const id of ready)dispatch([id],false)
        this.sentCount+=ready.length
      }
    }
    return Promise.all(jobs)
  }
  stop(){this.controller.abort()}
}
