import {setTimeout as wait} from 'node:timers/promises'
import {HubError} from './snapshot.mjs'

// 连上的那些机器：把它们的会话列表取回来，有变化就说一声。都走本机那个代理端口，凭证不经过这里
const ID=/^[\w.-]{1,100}$/,MAX=8e6
const text=(x,n)=>typeof x==='string'?x.slice(0,n):''
const num=x=>Number.isFinite(x)?x:0
// 那台要是被人动过手脚，也只能送来这几样，长短都有限
function pick(t){
  if(!t||typeof t!=='object'||!ID.test(t.id??'')||!ID.test(t.provider??''))return
  const members=Array.isArray(t.grp?.members)?t.grp.members.filter(x=>typeof x==='string'&&ID.test(x)).slice(0,8):null
  return {id:t.id,title:text(t.title,300),project:text(t.project,300),provider:t.provider,origin:text(t.origin,20),updatedAt:num(t.updatedAt),createdAt:num(t.createdAt)||null,
    archived:!!t.archived,tags:Array.isArray(t.tags)?t.tags.filter(x=>typeof x==='string').slice(0,20).map(x=>x.slice(0,60)):[],...ID.test(t.nestId??'')&&{nestId:t.nestId},...members?.length&&{grp:{members}}}
}
async function read(url,signal){
  const r=await fetch(url,{signal,redirect:'error',headers:{'x-ai-hub':'1'}})
  if(!r.ok){await r.body?.cancel();throw new Error('status '+r.status)}
  const parts=[];let size=0
  for await(const c of r.body){size+=c.length;if(size>MAX)throw new Error('too big');parts.push(c)}
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}
export class Away{
  constructor(remotes,emit){this.r=remotes;this.emit=emit;this.watching=new Map()}
  // 机器名单有变化就对一遍：连着的各挂一条推送，断了的收掉
  sync(){
    for(const [id,w] of this.watching){
      const h=this.r.hosts.get(id)
      if(h?.state==='connected'&&h.base===w.base)continue
      this.watching.delete(id);w.stop.abort();clearTimeout(w.timer)
    }
    for(const h of this.r.hosts.values())if(h.state==='connected'&&!this.watching.has(h.id)){
      const w={base:h.base,stop:new AbortController(),active:new Set()}
      this.watching.set(h.id,w)
      this.follow(h.id,w).catch(()=>{})
      this.emit({id:h.id})
    }
  }
  tell(id,w,slow=false){
    const delay=slow?4000:1000
    if(w.timer&&w.delay<=delay)return
    clearTimeout(w.timer)
    w.delay=delay
    w.timer=setTimeout(()=>{w.timer=null;this.emit({id})},delay).unref()
  }
  async follow(id,w){
    const {signal}=w.stop
    while(!signal.aborted){
      try{
        const r=await fetch('http://127.0.0.1:'+w.base+'/api/events',{signal,redirect:'error'})
        if(r.ok){
          w.active.clear()
          w.type=null
          this.tell(id,w) // 断开的空当里可能有变化
          let rest='',skip=false
          const utf=new TextDecoder()
          for await(const c of r.body){
            const lines=(rest+utf.decode(c,{stream:true})).split('\n')
            rest=lines.pop()
            if(rest.length>2e6){rest='';skip=true} // 太长的一行不要了
            for(const line of lines){
              if(skip){skip=false;continue}
              if(line.startsWith('event: '))w.type=line.slice(7).trim()
              else if(line.startsWith('data: '))this.heard(id,w,line.slice(6))
            }
          }
        }else await r.body?.cancel()
      }catch{}
      await wait(3000,null,{signal,ref:false}).catch(()=>{})
    }
  }
  heard(id,w,data){
    if(w.type==='live'){ // 一个字一个字来的，只看开始和结束
      try{
        const {threadId,active}=JSON.parse(data)
        if(w.active.has(threadId)===!!active)return
        if(active)w.active.add(threadId);else w.active.delete(threadId)
      }catch{return}
    }else if(!['thread.updated','run','resync','approvals','compare','decisions','schedules','progress','settings'].includes(w.type))return
    this.tell(id,w,w.type==='thread.updated')
  }
  async list(id){
    const h=this.r.hosts.get(id)
    if(!h)throw new HubError(404,'no_host','找不到这台机器。')
    if(h.state!=='connected')throw new HubError(409,'not_connected','尚未连接到这台电脑。')
    const base='http://127.0.0.1:'+h.base,signal=AbortSignal.timeout(15000)
    let all,box,look
    try{[all,box,look]=await Promise.all([read(base+'/api/threads?mine=1&all=1',signal),read(base+'/api/inbox',signal),read(base+'/api/settings',signal).catch(()=>null)])}
    catch{throw new HubError(502,'away_failed','该电脑无响应，请稍后重试。')}
    const threads=(Array.isArray(all?.threads)?all.threads:[]).slice(0,5000).map(pick).filter(Boolean)
    const running=(Array.isArray(box?.running)?box.running:[]).filter(x=>typeof x==='string'&&ID.test(x)).slice(0,200)
    const items=(Array.isArray(box?.items)?box.items:[]).filter(x=>ID.test(x?.threadId??'')&&['needs_you','error','done','quiet'].includes(x.kind)).slice(0,500).map(x=>({threadId:x.threadId,kind:x.kind}))
    // 那台上项目怎么排：钉在最上面的在前，再是拖出来的顺序
    const side=look?.settings?.sidebar,names=x=>(Array.isArray(x)?x:[]).filter(k=>typeof k==='string').slice(0,300).map(k=>k.slice(0,300))
    const order=[...names(Object.entries(side?.projects??{}).filter(([,p])=>p?.top).map(([k])=>k)),...names(side?.order)]
    return {threads,running,items,order}
  }
  close(){for(const w of this.watching.values()){w.stop.abort();clearTimeout(w.timer)}this.watching.clear()}
}
