import path from 'node:path'
import {uid,tx} from './db.mjs'
import {HubError} from './snapshot.mjs'
import {mask} from './mask.mjs'

import {builtin} from './agents.mjs'
const TIME=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const GRACE_MS=10*60000
const TICK_MS=20000
const MAX_SCHEDULES=50
const MAX_RUNS=100
const exited='总管中途退出了'
const bad=m=>new HubError(400,'bad_request',m)
const busy=m=>new HubError(409,'schedule_busy',m)
const notFound=m=>new HubError(404,'not_found',m)
const len=s=>[...s].length
const folderName=p=>path.win32.basename(p.replace(/[\\/]+$/,''))||p

const fmtCache=new Map()
const zone=()=>new Intl.DateTimeFormat().resolvedOptions().timeZone
function formatter(tz){
  const key=tz??'local:'+zone()
  let f=fmtCache.get(key)
  if(!f){
    f=new Intl.DateTimeFormat('en-CA',{
      ...(tz?{timeZone:tz}:{}),
      year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
    })
    fmtCache.set(key,f)
    if(fmtCache.size>20)fmtCache.delete(fmtCache.keys().next().value)
  }
  return f
}
function partsOf(ms,tz){
  const p={}
  for(const x of formatter(tz).formatToParts(new Date(ms))){
    if(x.type!=='literal')p[x.type]=Number(x.value)
  }
  return {year:p.year,month:p.month,day:p.day,hour:p.hour%24,minute:p.minute,second:p.second}
}
function wallAsUtc(ms,tz){
  const p=partsOf(ms,tz)
  return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second,0)
}
const offsetAt=(ms,tz)=>wallAsUtc(ms,tz)-ms

// 按墙上的钟算时刻：夏令时跳过不存在的时刻就顺延到有的第一刻，重复的时刻只取第一次
function wallToEpoch(year,month,day,hour,minute,tz){
  const target=Date.UTC(year,month-1,day,hour,minute,0,0)
  const t0=target-offsetAt(target,tz)
  const offEarly=offsetAt(t0-3*3600000,tz)
  const offLate=offsetAt(t0+3*3600000,tz)
  const c1=target-offEarly,c2=target-offLate
  const m1=wallAsUtc(c1,tz)===target,m2=wallAsUtc(c2,tz)===target
  if(m1&&m2)return Math.min(c1,c2)
  if(m1)return c1
  if(m2)return c2
  // 这天没有这个钟点（夏令时往前跳）：二分找跳完后的第一秒
  let lo=Math.min(c1,c2),hi=Math.max(c1,c2)
  while(wallAsUtc(lo,tz)>=target)lo-=3600000
  while(wallAsUtc(hi,tz)<target)hi+=3600000
  while(hi-lo>1000){
    const mid=lo+Math.floor((hi-lo)/2000)*1000
    if(wallAsUtc(mid,tz)<target)lo=mid
    else hi=mid
  }
  return hi
}
function addDays(y,m,d,n){
  const dt=new Date(Date.UTC(y,m-1,d+n))
  return [dt.getUTCFullYear(),dt.getUTCMonth()+1,dt.getUTCDate()]
}

export function nextAt(rule,after,tz){
  const r=typeof rule==='string'?JSON.parse(rule):rule
  if(!r||typeof r!=='object')return null
  if(r.type==='once')return r.at>after?r.at:null
  if(r.type==='every')return after+r.hours*3600000
  if(r.type==='daily'||r.type==='weekly'){
    const [hh,mm]=r.time.split(':').map(Number)
    const start=partsOf(after,tz)
    const max=r.type==='daily'?3:9
    for(let i=0;i<max;i++){
      const [y,m,d]=addDays(start.year,start.month,start.day,i)
      if(r.type==='weekly'){
        const dow=new Date(Date.UTC(y,m-1,d)).getUTCDay()||7
        if(!r.days.includes(dow))continue
      }
      const t=wallToEpoch(y,m,d,hh,mm,tz)
      if(t>after)return t
    }
  }
  return null
}

export function validateRule(rule,now,{allowPastOnce=false}={}){
  if(!rule||typeof rule!=='object'||Array.isArray(rule))throw bad('定时规则格式不对。')
  const {type}=rule
  const keys=Object.keys(rule)
  if(type==='daily'){
    if(keys.some(k=>k!=='type'&&k!=='time')||typeof rule.time!=='string'||!TIME.test(rule.time))
      throw bad('每天的时间要写成 08:30 这样。')
    return {type:'daily',time:rule.time}
  }
  if(type==='weekly'){
    if(keys.some(k=>!['type','days','time'].includes(k))||typeof rule.time!=='string'||!TIME.test(rule.time))
      throw bad('每周的时间格式不对。')
    if(!Array.isArray(rule.days)||!rule.days.length||rule.days.some(d=>!Number.isInteger(d)||d<1||d>7))
      throw bad('请至少选一天（周一到周日）。')
    return {type:'weekly',days:[...new Set(rule.days)].sort((a,b)=>a-b),time:rule.time}
  }
  if(type==='every'){
    if(keys.some(k=>k!=='type'&&k!=='hours')||!Number.isInteger(rule.hours)||rule.hours<1||rule.hours>168)
      throw bad('间隔要填 1 到 168 小时之间的整数。')
    return {type:'every',hours:rule.hours}
  }
  if(type==='once'){
    if(keys.some(k=>k!=='type'&&k!=='at')||!Number.isSafeInteger(rule.at))
      throw bad('一次性任务的时间不对。')
    if(!allowPastOnce&&rule.at<=now)throw bad('一次性任务的时间必须是将来的时间。')
    return {type:'once',at:rule.at}
  }
  throw bad('不认识这种定时方式。')
}

export function schedulePrefix(readOnly,provider){
  const extra=readOnly&&provider==='antigravity'
    ?'\n这里不能运行终端命令、不能改文件，要看文件就用读文件工具。不要写实施计划，也不要等确认，直接在回复里把结论写出来。'
    :readOnly?'\n本次为只读模式，不要改文件。':''
  return `【定时任务】\n这是定时任务，没有人在旁边，不要提问，直接做完，最后用三句话以内说结论。${extra}\n【定时任务到此】\n\n`
}

function dateLabel(ms){
  const d=new Date(ms)
  return `${d.getMonth()+1}月${d.getDate()}日`
}

function quotaUsed(db,provider,now){
  const prefix=provider==='antigravity'?'gemini':provider
  let max=0
  for(const w of ['300m','10080m']){
    const q=db.prepare('SELECT used_pct,resets_at FROM quotas WHERE provider=? AND pool=? ORDER BY taken_at DESC,rowid DESC LIMIT 1')
      .get(provider,prefix+'/'+w)
    if(q&&q.used_pct!=null&&(!q.resets_at||q.resets_at>now))max=Math.max(max,q.used_pct)
  }
  return max
}

// 跨过停机期间多次错过的，只找最后那次到期和下一次到期
function advanceDue(rule,dueAt,now){
  if(rule.type==='once')return {lastDue:dueAt,next:null}
  if(rule.type==='every'){
    const step=rule.hours*3600000
    const k=Math.floor((now-dueAt)/step)
    const lastDue=dueAt+k*step
    return {lastDue,next:lastDue+step}
  }
  let cur=dueAt
  if(now-cur>40*86400000){
    const jumped=nextAt(rule,now-14*86400000)
    if(jumped!=null&&jumped<=now)cur=jumped
  }
  let lastDue=cur,next=nextAt(rule,cur)
  while(next!=null&&next<=now){
    lastDue=next
    next=nextAt(rule,next)
  }
  return {lastDue,next}
}

export class Schedules{
  constructor(chat,{now=Date.now,minuteMs=60000}={}){
    this.chat=chat
    this.now=now
    this.minuteMs=minuteMs
    this.sql=s=>chat.db.prepare(s)
    this.queue=[]
    this.current=null
    this.timer=null
    this.stopped=false
    this.sql("UPDATE schedule_runs SET status='error',note=? WHERE status='running'").run(exited)
  }
  start(){
    if(this.timer||this.stopped)return
    this.timer=setInterval(()=>{try{this.tick()}catch(e){console.error('定时检查出错',e?.message)}},TICK_MS)
    this.timer.unref()
  }
  isBusy(id){
    return this.current?.scheduleId===id||this.queue.some(q=>q.scheduleId===id)
  }
  prune(scheduleId){
    this.sql(`DELETE FROM schedule_runs WHERE schedule_id=? AND id NOT IN (
      SELECT id FROM schedule_runs WHERE schedule_id=? ORDER BY at DESC,due_at DESC,rowid DESC LIMIT ?)`)
      .run(scheduleId,scheduleId,MAX_RUNS)
  }
  shape(row){
    const runs=this.sql(`SELECT id,due_at dueAt,at,status,thread_id threadId,note
      FROM schedule_runs WHERE schedule_id=? ORDER BY at DESC,due_at DESC,rowid DESC LIMIT 10`).all(row.id)
    return {
      id:row.id,name:row.name,text:row.text,provider:row.provider,
      model:row.model??null,effort:row.effort??null,cwd:row.cwd,folder:folderName(row.cwd),
      rule:JSON.parse(row.rule),canWrite:!!row.can_write,limitMin:row.limit_min,
      state:row.state,pausedWhy:row.paused_why??null,fails:row.fails,
      nextAt:row.next_at??null,running:this.isBusy(row.id),
      createdAt:row.created_at,updatedAt:row.updated_at,runs
    }
  }
  one(id){
    const row=this.sql('SELECT * FROM schedules WHERE id=?').get(id)
    return row&&this.shape(row)
  }
  list(){
    return {schedules:this.sql('SELECT * FROM schedules ORDER BY created_at DESC,rowid DESC').all().map(r=>this.shape(r))}
  }
  inbox(){
    const out=[]
    for(const s of this.sql("SELECT * FROM schedules WHERE state='paused' AND paused_why IS NOT NULL ORDER BY updated_at DESC").all()){
      const last=this.sql('SELECT id FROM schedule_runs WHERE schedule_id=? ORDER BY at DESC,rowid DESC LIMIT 1').get(s.id)
      out.push({
        threadId:'schedule:'+s.id,scheduleId:s.id,runId:last?.id??s.id,
        title:'定时任务已暂停：'+s.name,provider:s.provider,kind:'needs_you',
        text:(s.paused_why||'').slice(0,200),at:s.updated_at
      })
    }
    return out
  }
  checkModel(model,effort){
    let m=model==null||model===''?null:model
    if(m!==null&&(typeof m!=='string'||!/^\w[\w.:[\]/@-]{0,79}$/.test(m)))throw bad('模型名不对。')
    let ef=effort==null||effort===''?null:effort
    if(ef!==null&&(typeof ef!=='string'||!/^[a-z]{1,10}$/.test(ef)))throw bad('强度不对。')
    if(!m||m==='auto')ef=null
    return [m,ef]
  }
  create(body){
    if(!body||typeof body!=='object'||Array.isArray(body))throw bad('请填写定时任务内容。')
    const allowed=new Set(['name','text','provider','model','effort','cwd','rule','canWrite','limitMin'])
    if(Object.keys(body).some(k=>!allowed.has(k)))throw bad('包含不认识的字段。')
    if(typeof body.name!=='string')throw bad('任务名不能为空。')
    const name=body.name.trim()
    if(!name||len(name)>60)throw bad('任务名要写 1 到 60 字。')
    if(typeof body.text!=='string')throw bad('任务内容不能为空。')
    const text=body.text.trim()
    if(!text||len(text)>10000)throw bad('任务内容要写 1 到 10000 字。')
    if(typeof body.provider!=='string'||!this.chat.agents.known(body.provider))throw bad('请选择正确的 AI。')
    const [model,effort]=this.checkModel(body.model,body.effort)
    const cwd=this.chat.dir(body.cwd)
    const now=this.now()
    const rule=validateRule(body.rule,now)
    const canWrite=body.canWrite===undefined?false:body.canWrite
    if(typeof canWrite!=='boolean')throw bad('是否允许改文件格式不对。')
    const limitMin=body.limitMin===undefined?20:body.limitMin
    if(!Number.isInteger(limitMin)||limitMin<1||limitMin>120)throw bad('限时要填 1 到 120 分钟之间的整数。')
    const next=nextAt(rule,now)
    let created
    tx(this.chat.db,()=>{
      if(this.sql('SELECT count(*) c FROM schedules').get().c>=MAX_SCHEDULES)
        throw bad('最多只能建 50 个定时任务。')
      const id=uid()
      this.sql(`INSERT INTO schedules(id,name,text,provider,model,effort,cwd,rule,can_write,limit_min,state,paused_why,fails,next_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,'on',NULL,0,?,?,?)`)
        .run(id,name,text,body.provider,model,effort,cwd,JSON.stringify(rule),+canWrite,limitMin,next,now,now)
      created=this.one(id)
    })
    this.chat.emit('schedules',{})
    return [201,created]
  }
  patch(id,body){
    if(!body||typeof body!=='object'||Array.isArray(body)||!Object.keys(body).length)throw bad('没有要修改的内容。')
    const allowed=new Set(['name','text','provider','model','effort','cwd','rule','canWrite','limitMin'])
    if(Object.keys(body).some(k=>!allowed.has(k)))throw bad('包含不认识的字段。')
    if('rule' in body)this.follow()
    let updated
    tx(this.chat.db,()=>{
      const row=this.sql('SELECT * FROM schedules WHERE id=?').get(id)
      if(!row)throw notFound('找不到这个定时任务。')
      const sets=[],vals=[]
      if('name' in body){
        if(typeof body.name!=='string')throw bad('任务名不能为空。')
        const name=body.name.trim()
        if(!name||len(name)>60)throw bad('任务名要写 1 到 60 字。')
        sets.push('name=?');vals.push(name)
      }
      if('text' in body){
        if(typeof body.text!=='string')throw bad('任务内容不能为空。')
        const text=body.text.trim()
        if(!text||len(text)>10000)throw bad('任务内容要写 1 到 10000 字。')
        sets.push('text=?');vals.push(text)
      }
      let nextProvider=row.provider
      if('provider' in body){
        if(typeof body.provider!=='string'||!this.chat.agents.known(body.provider))throw bad('请选择正确的 AI。')
        nextProvider=body.provider
        sets.push('provider=?');vals.push(nextProvider)
      }
      if('model' in body||'effort' in body){
        const rawM='model' in body?body.model:row.model
        const rawE='effort' in body?body.effort:row.effort
        const [m,ef]=this.checkModel(rawM,rawE)
        sets.push('model=?','effort=?');vals.push(m,ef)
      }else if(nextProvider!==row.provider&&row.model&&row.model!=='auto'){
        sets.push('model=NULL','effort=NULL')
      }
      if('cwd' in body){
        sets.push('cwd=?');vals.push(this.chat.dir(body.cwd))
      }
      const now=this.now()
      if('rule' in body){
        const rule=validateRule(body.rule,now)
        sets.push('rule=?');vals.push(JSON.stringify(rule))
        if(row.state==='on'&&row.rule!==JSON.stringify(rule)){sets.push('next_at=?');vals.push(nextAt(rule,now))}
      }
      if('canWrite' in body){
        if(typeof body.canWrite!=='boolean')throw bad('是否允许改文件格式不对。')
        sets.push('can_write=?');vals.push(+body.canWrite)
      }
      if('limitMin' in body){
        if(!Number.isInteger(body.limitMin)||body.limitMin<1||body.limitMin>120)throw bad('限时要填 1 到 120 分钟之间的整数。')
        sets.push('limit_min=?');vals.push(body.limitMin)
      }
      sets.push('updated_at=?');vals.push(now)
      this.sql('UPDATE schedules SET '+sets.join(',')+' WHERE id=?').run(...vals,id)
      updated=this.one(id)
    })
    this.chat.emit('schedules',{})
    return [200,updated]
  }
  pause(id){
    let updated
    tx(this.chat.db,()=>{
      const row=this.sql('SELECT id FROM schedules WHERE id=?').get(id)
      if(!row)throw notFound('找不到这个定时任务。')
      this.sql("UPDATE schedules SET state='paused',paused_why=NULL,next_at=NULL,updated_at=? WHERE id=?").run(this.now(),id)
      this.drop(q=>q.scheduleId===id&&!q.manual,'skipped','任务暂停了')
      updated=this.one(id)
    })
    this.chat.emit('schedules',{})
    return [200,updated]
  }
  resume(id){
    this.follow()
    let updated
    tx(this.chat.db,()=>{
      const row=this.sql('SELECT * FROM schedules WHERE id=?').get(id)
      if(!row)throw notFound('找不到这个定时任务。')
      if(row.state==='on'){updated=this.one(id);return} // 本来就开着，别把下次的时间往后推
      const now=this.now(),rule=JSON.parse(row.rule),next=nextAt(rule,now)
      if(rule.type==='once'&&next==null)throw bad('这个一次性任务的时间已经过了，先改到将来的时间再继续。')
      this.sql("UPDATE schedules SET state='on',paused_why=NULL,fails=0,next_at=?,updated_at=? WHERE id=?").run(next,now,id)
      updated=this.one(id)
    })
    this.chat.emit('schedules',{})
    return [200,updated]
  }
  remove(id){
    this.queue=this.queue.filter(q=>q.scheduleId!==id)
    tx(this.chat.db,()=>{
      if(!this.sql('DELETE FROM schedules WHERE id=?').run(id).changes)throw notFound('找不到这个定时任务。')
    })
    this.chat.emit('schedules',{})
    return [200,{}]
  }
  runNow(id,body={}){
    if(body&&typeof body!=='object'||Array.isArray(body))throw bad('请求格式不对。')
    if(Object.keys(body||{}).some(k=>k!=='provider'))throw bad('包含不认识的字段。')
    if(body?.provider!=null&&body.provider!==''&&(typeof body.provider!=='string'||!this.chat.agents.known(body.provider)))
      throw bad('请选择正确的 AI。')
    const row=this.sql('SELECT * FROM schedules WHERE id=?').get(id)
    if(!row)throw notFound('找不到这个定时任务。')
    if(this.isBusy(id))throw busy('这个任务正在跑，等它跑完再试。')
    this.chat.dir(row.cwd)
    const runId=uid(),now=this.now()
    tx(this.chat.db,()=>{
      this.sql("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status,thread_id,note) VALUES(?,?,?,?,'running',NULL,NULL)")
        .run(runId,id,now,now)
      this.prune(id)
    })
    const queued=!!this.current||this.queue.length>0
    this.queue.push({runId,scheduleId:id,by:body?.provider||null,manual:true})
    this.chat.emit('schedules',{})
    this.drain()
    return [202,{runId,queued}]
  }
  tick(){
    if(this.stopped||this.chat.closing)return
    this.follow()
    const now=this.now()
    const due=this.sql("SELECT * FROM schedules WHERE state='on' AND next_at IS NOT NULL AND next_at<=? ORDER BY next_at ASC,rowid ASC").all(now)
    if(!due.length)return
    let changed=false
    for(const s of due){
      let job=null
      tx(this.chat.db,()=>{
        const row=this.sql("SELECT * FROM schedules WHERE id=? AND state='on' AND next_at=?").get(s.id,s.next_at)
        if(!row)return
        const rule=JSON.parse(row.rule)
        const {lastDue,next}=advanceDue(rule,row.next_at,now)
        this.sql('UPDATE schedules SET next_at=?,updated_at=? WHERE id=?').run(next,now,row.id)
        changed=true
        const runId=uid()
        if(now-lastDue>GRACE_MS){
          this.sql("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status,thread_id,note) VALUES(?,?,?,?,'missed',NULL,'没开着，错过了')")
            .run(runId,row.id,lastDue,now)
          this.prune(row.id)
          return
        }
        if(this.isBusy(row.id)){
          this.sql("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status,thread_id,note) VALUES(?,?,?,?,'skipped',NULL,'上一次还没跑完')")
            .run(runId,row.id,lastDue,now)
          this.prune(row.id)
          return
        }
        const low=this.lowQuota(row.provider)
        if(low){
          this.sql("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status,thread_id,note) VALUES(?,?,?,?,'skipped',NULL,?)")
            .run(runId,row.id,lastDue,now,low)
          this.prune(row.id)
          return
        }
        this.sql("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status,thread_id,note) VALUES(?,?,?,?,'running',NULL,NULL)")
          .run(runId,row.id,lastDue,now)
        this.prune(row.id)
        job={runId,scheduleId:row.id}
      })
      if(job)this.queue.push(job)
    }
    if(changed)this.chat.emit('schedules',{})
    this.drain()
  }
  lowQuota(provider){
    if(!builtin(provider))return ""
    const pct=quotaUsed(this.chat.db,provider,this.now())
    return pct>=this.chat.settings.values.lowQuota?`${this.chat.agents.names()[provider]} 额度到 ${Math.round(pct)}% 了`:''
  }
  // 电脑换了时区：「每天 8:30」按新地方的钟重算；隔几小时的和一次性的不动
  follow(){
    if(!process.env.TZ)delete process.env.TZ // 让 Node 重新看一眼系统时区
    const tz=zone(),row=this.sql("SELECT value FROM meta WHERE key='schedule_tz'").get()
    if(row?.value===tz)return
    const now=this.now()
    tx(this.chat.db,()=>{
      this.sql("INSERT INTO meta(key,value) VALUES('schedule_tz',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(tz)
      if(row)for(const s of this.sql("SELECT id,rule,created_at,(SELECT max(due_at) FROM schedule_runs WHERE schedule_id=schedules.id) last FROM schedules WHERE state='on' AND next_at IS NOT NULL").all()){
        const rule=JSON.parse(s.rule)
        // 从十分钟前算起：新地方刚过点的照样补跑，已经跑过的那次不重来
        if(['daily','weekly'].includes(rule.type))this.sql('UPDATE schedules SET next_at=? WHERE id=?').run(nextAt(rule,Math.max(now-GRACE_MS-1,s.created_at,s.last??0)),s.id)
      }
    })
    if(row)this.chat.emit('schedules',{})
  }
  drain(){
    if(this.current||this.stopped||this.chat.closing)return
    while(this.queue.length){
      const job=this.queue.shift()
      // 排队时任务可能改过（内容、文件夹、能不能改文件），以现在的为准
      const row=this.sql('SELECT * FROM schedules WHERE id=?').get(job.scheduleId)
      if(!row)continue
      const provider=job.by||row.provider,same=provider===row.provider
      const low=!job.manual&&this.lowQuota(provider) // 排队这会儿额度可能用完了，也可能换了一家
      if(low){
        this.sql("UPDATE schedule_runs SET status='skipped',note=? WHERE id=?").run(low,job.runId)
        this.chat.emit('schedules',{})
        continue
      }
      const model=row.model==='auto'?'auto':same?row.model:null
      Object.assign(job,{name:row.name,text:row.text,provider,model,effort:same&&model&&model!=='auto'?row.effort:null,
        cwd:row.cwd,canWrite:!!row.can_write,limitMin:row.limit_min})
      this.current=job
      // 结果没存进库（比如磁盘满了）也不能带倒整个后台
      job.promise=this.execute(job).catch(e=>console.error('定时任务的结果没存成',e?.message)).then(()=>{
        this.current=null
        this.chat.emit('schedules',{id:job.scheduleId,paused:!!job.autoPaused})
        this.drain()
      }).catch(e=>console.error('定时任务没接上',e?.message))
      return
    }
  }
  async execute(job){
    const c=this.chat,threadId=uid(),readOnly=!job.canWrite
    let timer=null,threadCreated=false,chatRun=null
    const setTimer=()=>{
      timer=setTimeout(()=>{
        const active=c.active.get(threadId)
        if(active&&active.status!=='finishing'&&!active.stopped){
          job.timedOut=true
          c.halt(active)
        }
      },job.limitMin*this.minuteMs)
      timer.unref()
    }
    try{
      const cwd=c.dir(job.cwd)
      const cmd=c.cmd(job.provider)
      const at=this.now()
      const title=`${job.name} · ${dateLabel(at)}`
      const baseFresh=c.register(threadId,{text:job.text,provider:job.provider,title},cwd,at,'scheduled')
      const fresh=nativeId=>{
        baseFresh(nativeId)
        threadCreated=true
        try{this.sql('UPDATE schedule_runs SET thread_id=? WHERE id=?').run(threadId,job.runId)}catch{}
      }
      const pickOpts=job.model==='auto'
        ?c.pick({provider:job.provider,text:job.text,images:[],auto:true})
        :c.pick({provider:job.provider,text:job.text,images:[],model:job.model,effort:job.effort})
      setTimer()
      chatRun=await c.start({
        scheduleId:job.scheduleId,
        readOnly,
        scheduleIntro:schedulePrefix(readOnly,job.provider),
        threadId,
        provider:job.provider,
        cwd,
        cmd,
        fresh,
        ...pickOpts
      })
      await chatRun.finished
    }catch(err){
      clearTimeout(timer)
      if(this.stopped||c.closing){
        this.recordEnd(job,threadCreated?threadId:null,'error',exited,false)
        return
      }
      if(job.timedOut){
        this.recordEnd(job,threadCreated?threadId:null,'stopped',`超过 ${job.limitMin} 分钟，停了`,true)
        return
      }
      if(err?.code==='stopped'){
        this.recordEnd(job,threadCreated?threadId:null,'stopped','已停止',false)
        return
      }
      this.recordEnd(job,threadCreated?threadId:null,'error',mask(err?.message||'启动失败'),true)
      return
    }
    clearTimeout(timer)
    if(this.stopped||c.closing){
      this.recordEnd(job,threadCreated?threadId:null,'error',exited,false)
      return
    }
    const row=chatRun&&this.sql('SELECT status,error FROM runs WHERE id=?').get(chatRun.id)
    if(job.timedOut){
      const msg=`超过 ${job.limitMin} 分钟，停了`
      if(chatRun)try{this.sql('UPDATE runs SET error=? WHERE id=?').run(msg,chatRun.id)}catch{}
      this.recordEnd(job,threadId,'stopped',msg,true)
    }else if(row?.status==='done'){
      this.recordEnd(job,threadId,'done',null,false)
    }else if(row?.status==='interrupted'){
      this.recordEnd(job,threadId,'stopped','已停止',false)
    }else{
      this.recordEnd(job,threadId,'error',mask(row?.error||'执行出错'),true)
    }
  }
  recordEnd(job,threadId,status,note,isFailure){
    let autoPaused=false
    tx(this.chat.db,()=>{
      const s=this.sql('SELECT id,fails,state FROM schedules WHERE id=?').get(job.scheduleId)
      if(!s)return
      this.sql('UPDATE schedule_runs SET status=?,note=?,thread_id=coalesce(?,thread_id) WHERE id=?')
        .run(status,note,threadId,job.runId)
      const now=this.now()
      if(status==='done'){
        this.sql('UPDATE schedules SET fails=0,updated_at=? WHERE id=?').run(now,s.id)
      }else if(isFailure){
        const fails=s.fails+1
        if(fails>=2){
          const why='连续失败 2 次，已自动暂停'+(note?'：'+note:'')
          this.sql("UPDATE schedules SET fails=?,state='paused',paused_why=?,next_at=NULL,updated_at=? WHERE id=?")
            .run(fails,mask(why),now,s.id)
          autoPaused=true
        }else{
          this.sql('UPDATE schedules SET fails=?,updated_at=? WHERE id=?').run(fails,now,s.id)
        }
      }
    })
    job.autoPaused=autoPaused
    if(autoPaused)this.chat.emit('run',{threadId:'schedule:'+job.scheduleId,ended:job.runId})
  }
  drop(which,status,note){
    const dropped=this.queue.filter(which)
    this.queue=this.queue.filter(q=>!dropped.includes(q))
    for(const q of dropped){
      try{this.sql("UPDATE schedule_runs SET status=?,note=? WHERE id=? AND status='running'").run(status,note,q.runId)}catch{}
    }
    return dropped.length
  }
  stopQueued(){
    const n=this.drop(()=>true,'stopped','已停止')
    if(n)this.chat.emit('schedules',{})
    return n
  }
  shutdown(){
    this.stopped=true
    clearInterval(this.timer)
    this.timer=null
    for(const q of this.queue.splice(0)){
      try{this.sql("UPDATE schedule_runs SET status='error',note=? WHERE id=? AND status='running'").run(exited,q.runId)}catch{}
    }
  }
  async idle(){
    while(this.current?.promise)await this.current.promise.catch(()=>{})
  }
}
