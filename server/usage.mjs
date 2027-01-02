import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {halt} from './halt.mjs'
import {Worker,parentPort,workerData} from 'node:worker_threads'
import {tx} from './db.mjs'

const markers={claude:/"usage"/,codex:/"(?:session_meta|turn_context|token_usage_record|token_count)"/,antigravity:/"PLANNER_RESPONSE"/}
const count=n=>Number.isSafeInteger(n)&&n>0?n:0
function record(n,s,line,put,clear){
  const ordinal=s.line++
  const text=line.toString()
  if(!(Object.hasOwn(markers,n.provider)?markers[n.provider]:/"usage"/).test(text))return
  let o
  try{o=JSON.parse(text)}catch{return}
  if(!o)return
  const p=o.payload||{},m=o.message
  const stamp=o.at??o.timestamp??o.created_at??p.timestamp
  const at=typeof stamp==='number'?stamp:Date.parse(stamp)
  const good=at>=1577836800000&&at<=Date.now()+86400000 // 2020 年以前和未来的都是坏时间
  function add(key,model,input,cache,output){
    if(key==null||!good)return
    put.run(String(key),n.id,at,typeof model==='string'?model:null,s.effort??null,count(input),count(cache),count(output))
  }
  if(!Object.hasOwn(markers,n.provider)){
    if(o.type==='usage')add(o.id,o.model,o.input,o.cache,o.output)
  }else if(n.provider==='claude'){
    const u=m?.usage
    if(o.type==='assistant'&&u&&typeof u==='object'&&m.model!=='<synthetic>'&&typeof m.id==='string'&&m.id)
      add(m.id,m.model,count(u.input_tokens)+count(u.cache_creation_input_tokens),u.cache_read_input_tokens,u.output_tokens)
  }else if(n.provider==='antigravity'){
    const u=o.usage??o.token_usage??o
    if(o.type==='PLANNER_RESPONSE'&&o.step_index!=null&&u.input_tokens!=null)
      add(n.native_id+':'+o.step_index,o.model??u.model,u.input_tokens,u.cache_read_tokens,u.output_tokens)
  }else{
    if(o.type==='session_meta'){
      if(s.skip==null&&good)s.created=at
      s.skip??=p.subagent_history_start_ordinal??0
      return
    }
    if(ordinal<s.skip)return
    if(o.type==='turn_context'){
      s.model=typeof p.model==='string'?p.model:null
      s.effort=typeof p.effort==='string'?p.effort:null
      return
    }
    if(o.type==='token_usage_record'&&typeof p.response_id==='string'&&p.response_id&&good&&Number.isSafeInteger(p.usage?.input_tokens)&&
        p.usage.input_tokens>=count(p.usage.cached_input_tokens)){
      // 新格式可能在下一批才出现，之前暂记的旧读数整批撤掉。
      const u=p.usage,c=count(u.cached_input_tokens)
      const model=p.model??u.model??s.model
      if(model!=null&&typeof model!=='string')return
      if(!s.modern)clear.run(n.id)
      s.modern=true
      add(p.response_id,model,count(u.input_tokens)-c,c,u.output_tokens)
    }else if(!s.modern&&o.type==='event_msg'&&p.type==='token_count'){
      const i=p.info,u=i?.last_token_usage,total=i?.total_token_usage?.total_tokens
      if(u&&total!=null){
        const c=count(u.cached_input_tokens)
        add(n.native_id+':'+total,p.model??i.model??s.model,count(u.input_tokens)-c,c,u.output_tokens)
      }
    }
  }
}

export function backfill(db,chunks,budget=1500,ids){
  const until=performance.now()+budget
  const files=db.prepare(`SELECT id,provider,native_id,path,head_hash,read_offset,usage_offset,usage_state
    FROM natives WHERE ${ids?'id IN (SELECT value FROM json_each(?)) AND ':''}state='active' AND (usage_offset!=read_offset OR usage_state IS NULL
      OR json_extract(usage_state,'$.hash') IS NOT head_hash)
    ORDER BY (SELECT updated_at FROM threads WHERE id=natives.thread_id) DESC,rowid DESC`).all(...(ids?[JSON.stringify(ids)]:[]))
  if(!files.length)return false
  const clear=db.prepare('DELETE FROM usage WHERE native_ref=?')
  const put=db.prepare(`INSERT INTO usage VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(key,native_ref) DO UPDATE SET
    tok_new=max(tok_new,excluded.tok_new),tok_cache=max(tok_cache,excluded.tok_cache),tok_out=max(tok_out,excluded.tok_out)
    WHERE excluded.tok_new>tok_new OR excluded.tok_cache>tok_cache OR excluded.tok_out>tok_out`)
  const save=db.prepare('UPDATE natives SET usage_offset=?,usage_state=? WHERE id=?')
  const bump=db.prepare("UPDATE meta SET value=value+1 WHERE key='usage_revision'")
  for(const n of files){
    let fd
    try{
      fd=fs.openSync(n.path,'r')
      const stat=fs.fstatSync(fd)
      if(stat.size<n.read_offset)continue
      let s=JSON.parse(n.usage_state),offset=n.usage_offset
      let reset=!s||offset>n.read_offset||s.hash!==n.head_hash
      if(reset){
        offset=0
        s={hash:n.head_hash,line:0,birth:stat.birthtimeMs}
      }
      function batch(rows){
        tx(db,()=>{
          const before=db.prepare('SELECT total_changes() n').get().n
          if(reset)clear.run(n.id)
          reset=false
          for(const [line,next] of rows){
            try{record(n,s,line,put,clear)}
            catch(e){if(e.code==='ERR_SQLITE_ERROR')throw e} // 单行格式怪就跳过，不能拖停导入
            offset=next
          }
          if(db.prepare('SELECT total_changes() n').get().n!==before)bump.run()
          save.run(offset,JSON.stringify(s),n.id)
        })
      }
      for(const rows of chunks(fd,offset,n.read_offset)){
        batch(rows)
        if(performance.now()>=until)return true
      }
      if(reset)batch([])
    }catch(e){
      if(!e.syscall)throw e
      if(e.code!=='ENOENT')console.error('整理用量失败',e.code)
    }finally{if(fd!=null)fs.closeSync(fd)}
  }
  return false
}

const empty=()=>({new:0,cache:0,out:0,replies:0})
const pools=()=>({claude:empty(),codex:empty(),antigravity:empty()})
export const UNIT={1:'hour',7:'day',30:'day',90:'week',365:'year'}
function add(a,input,cache,out){
  a.new+=input
  a.cache+=cache
  a.out+=out
  a.replies++
}
function date(d){
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
// days=365 看的是一个自然年，year 说哪一年，不给就是今年
export function summarize(db,days,who,now=Date.now(),year){
  const today=new Date(now),unit=UNIT[days],thisYear=today.getFullYear()
  const midnight=i=>+new Date(thisYear,today.getMonth(),today.getDate()+i)
  year??=thisYear
  const [since,start,end]=unit==='year'?[year-1,year,year+1].map(y=>+new Date(y,0)):[midnight(1-2*days),midnight(1-days),midnight(1)]
  // 还没过完的一段只和上一段走到同样位置时比，不拿半天比一整天
  const previous=new Date(now)
  previous.setDate(previous.getDate()-days)
  const until=now<end?Math.min(start,unit==='year'?since+now-start:+previous):start
  // 每一栏从哪一刻开始。都从零点往后排，不能从第一条记录的时刻排，否则和按天归好的数对不上
  const starts=[]
  for(let i=0,at=start;at<end;){
    starts.push(at)
    i++
    at=unit==='hour'?start+i*3600000:unit==='year'?+new Date(year,0,1+i):midnight(1-days+(unit==='week'?i*7-1:i)) // 90 天 = 6 天 + 12 周，最后一周正好到今天
  }
  const result=starts.map(at=>({day:date(new Date(at)),at,...pools()}))
  const natives=db.prepare(`SELECT v.id,v.provider,v.origin,v.cwd,v.parent_native_id parent,v.native_id,
    coalesce(t.created_at,json_extract(v.usage_state,'$.created'),json_extract(v.usage_state,'$.birth')) born
    FROM natives v JOIN threads t ON t.id=v.thread_id ORDER BY born IS NULL,born,v.rowid`).all()
  const parents=new Map(natives.map(n=>[n.provider+'/'+n.native_id,n]))
  for(const n of natives)parents.set(n.native_id,n)
  const projects=new Map(),models=new Map(),seen=new Set()
  const totals=empty(),prev=empty()
  const rows=db.prepare('SELECT key,at,model,tok_new,tok_cache,tok_out FROM usage WHERE native_ref=? AND at>=? AND at<?')
  rows.setReturnArrays(true)
  for(const n of natives){
    const mine=['app','compare'].includes(n.origin)
    const include=who==='all'||mine===(who==='me')
    let source=n
    const visited=new Set()
    while(!source.cwd&&source.parent&&!visited.has(source)){
      visited.add(source)
      source=parents.get(source.provider+'/'+source.parent)??parents.get(source.parent)??source
    }
    const folder=source.cwd||'',p=n.provider
    let project=projects.get(folder)
    for(const [key,at,model,input,cache,out] of rows.iterate(n.id,since,end)){
      // 先定归属再筛来源，否则分叉里的旧消息会跑到另一边去。
      const response=p+'/'+key
      if(seen.has(response))continue
      seen.add(response)
      if(!include)continue
      if(at<start){if(at<until)add(prev,input,cache,out);continue}
      const day=result[starts.findLastIndex(s=>s<=at)]
      if(!project){
        project={name:path.win32.basename(folder)||folder||'没有文件夹',path:folder,byProvider:pools(),...empty()}
        projects.set(folder,project)
      }
      const k=p+'/'+model
      let m=models.get(k)
      if(!m)models.set(k,m={provider:p,model,...empty()})
      add(day[p]??=empty(),input,cache,out)
      add(project,input,cache,out)
      add(project.byProvider[p]??=empty(),input,cache,out)
      add(m,input,cache,out)
      add(totals,input,cache,out)
    }
  }
  const first=db.prepare('SELECT min(at) at FROM usage').get().at??now,years=[]
  for(let y=thisYear;y>=new Date(first).getFullYear();y--)years.push(y)
  const sorted=map=>[...map.values()].sort((a,b)=>b.new+b.out-a.new-a.out)
  return {unit,year,years,first,days:result,projects:sorted(projects),models:sorted(models),totals,prev:first<=since?prev:null} // 上一段的记录不全就不比
}

export function quotaHistory(db,days,now=Date.now()){
  const start=now-days*86400000,groups=new Map()
  const rows=db.prepare(`SELECT provider,pool,taken_at at,used_pct usedPct,resets_at resetsAt
    FROM quotas WHERE taken_at>=? AND taken_at<=? AND used_pct IS NOT NULL ORDER BY taken_at`)
  for(const r of rows.iterate(start,now)){
    const window=r.pool.split('/').at(-1)
    if(!['300m','10080m'].includes(window))continue
    const key=r.provider+'/'+r.pool
    let g=groups.get(key)
    if(!g)groups.set(key,g={provider:r.provider,pool:r.pool,segments:[],points:new Map()})
    // 同一个窗口每次读到的重置时间会差几秒，差得多、或者用量明显掉下来才算重置。每周额度在一个窗口里只增不减，隔一天以上没读数才断开。
    const last=g.last
    if(!last||r.usedPct<last.usedPct-3||r.at-last.at>(window==='300m'?7200000:86400000)||Math.abs((r.resetsAt??0)-(last.resetsAt??0))>600000)g.part=(g.part??0)+1
    g.last=r
    const i=g.part+'/'+Math.floor((r.at-start)*200/(now-start+1))
    if(!g.points.has(i)||g.points.get(i).usedPct<r.usedPct)g.points.set(i,{...r,part:g.part})
  }
  const quotas=[],since=db.prepare('SELECT min(taken_at) at FROM quotas WHERE provider=? AND pool=? AND used_pct IS NOT NULL')
  for(const {provider,pool,points,segments} of groups.values()){
    let previous
    // 重置前后恰好落在同一个时间格里时，两边的峰值都留下。
    const selected=[...points.values()]
    if(selected.length>200){
      const peaks=new Map()
      for(const r of selected)if(!peaks.has(r.part)||peaks.get(r.part).usedPct<r.usedPct)peaks.set(r.part,r)
      selected.sort((a,b)=>Number(peaks.get(b.part)===b)-Number(peaks.get(a.part)===a)||b.usedPct-a.usedPct)
      selected.length=200
      selected.sort((a,b)=>a.at-b.at)
    }
    for(const {part,at,usedPct,resetsAt} of selected){
      if(previous!==part)segments.push([])
      segments.at(-1).push({at,usedPct,resetsAt})
      previous=part
    }
    quotas.push({provider,pool,since:since.get(provider,pool).at,segments})
  }
  return {quotas}
}

function reader(db){
  const cache=new Map()
  let revision
  return ({days,who,quota,year})=>{
    if(quota)return quotaHistory(db,days)
    // 整次汇总看同一时刻的库，补旧记录时不会读到一半新一半旧
    db.exec('BEGIN')
    try{
      const {version,done,total}=db.prepare(`SELECT (SELECT value FROM meta WHERE key='usage_revision') version,
        count(*) FILTER(WHERE state='active') total,
        count(*) FILTER(WHERE state='active' AND usage_offset=read_offset AND usage_state IS NOT NULL) done
        FROM natives`).get()
      const stamp=version+'/'+date(new Date())
      if(stamp!==revision){cache.clear();revision=stamp}
      const key=days+'/'+who+'/'+year
      if(!cache.has(key))cache.set(key,summarize(db,days,who,Date.now(),year))
      return {...cache.get(key),backfill:{done,total}}
    }finally{db.exec('COMMIT')}
  }
}

if(workerData?.usageFile){
  const db=new DatabaseSync(workerData.usageFile,{readOnly:true,timeout:5000})
  const read=reader(db)
  parentPort.on('message',args=>{
    if(args==='stop'){db.close();process.exit()}
    try{parentPort.postMessage({data:read(args)})}
    catch(e){parentPort.postMessage({error:e.message})}
  })
}

// 大库第一次汇总放到单独的线程，聊天请求不用排队等它。
export function usageApi(db){
  const file=db.prepare('PRAGMA database_list').get().file
  const read=reader(db)
  let current,stopped=false
  function launch(){
    const me={queue:[],worker:new Worker(new URL(import.meta.url),{workerData:{usageFile:file}})}
    const fail=e=>{
      if(current===me)current=null
      for(const task of me.queue.splice(0))task.reject(e)
    }
    me.worker.on('message',({data,error})=>{
      const task=me.queue.shift()
      if(error)task?.reject(new Error(error))
      else task?.resolve(data)
    })
    me.worker.on('error',fail)
    me.worker.on('exit',()=>fail(new Error('用量统计已停止'))) // 下次查询会重新起一个
    return me
  }
  async function query(args){
    if(!file)return read(args)
    if(stopped)throw new Error('GluB 正在关闭')
    const me=current??=launch()
    return new Promise((resolve,reject)=>{
      me.queue.push({resolve,reject})
      me.worker.postMessage(args)
    })
  }
  return {query,stop(){stopped=true;return halt(current?.worker)}}
}
