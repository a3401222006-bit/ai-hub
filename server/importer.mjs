import {strip} from './card.mjs'
import {place,projectOf} from './place.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {hostname} from 'node:os'
import {createHash} from 'node:crypto'
import {parentPort,workerData} from 'node:worker_threads'
import {open,uid,tx,event,quotaInsert} from './db.mjs'
import generic from './adapters/generic.mjs'
import claude from './adapters/claude.mjs'
import codex from './adapters/codex.mjs'
import antigravity from './adapters/antigravity.mjs'
import {backfill} from './usage.mjs'
import {titles,retitle,claudeNest} from './names.mjs'

const adapters={claude,codex,antigravity}
import {preview} from './output.mjs'
const VERSIONS={claude:3,codex:4,antigravity:2} // 转换规则改了就加 1，那一家的旧数据会自动重导
const machine=hostname()
const cut=value=>{
  const s=value==null?null:typeof value==='string'?value:JSON.stringify(value)
  return s?.length>4000?[s.slice(0,4000),1]:[s,0]
}
export function* chunks(fd,start,size){
  let parts=[]
  while(start<size){
    const buf=Buffer.allocUnsafe(Math.min(size-start,4*1024*1024))
    const len=fs.readSync(fd,buf,0,buf.length,start)
    if(!len)break
    const rows=[]
    let i=0
    for(let j=buf.indexOf(10);j>=0&&j<len;j=buf.indexOf(10,i)){
      const tail=buf.subarray(i,j)
      rows.push([parts.length?Buffer.concat([...parts,tail]):tail,start+j+1])
      parts=[]
      i=j+1
    }
    if(i<len)parts.push(buf.subarray(i,len))
    start+=len
    if(rows.length)yield rows
  }
}
function reorder(db,id){
  // 时间相同的行用稳定排序保留原文件内的顺序，重导后也能得到同一结果
  const rows=db.prepare(`SELECT i.n,i.ord,i.created_at,v.rowid source FROM items i
    LEFT JOIN natives v ON v.id=i.native_ref WHERE i.thread_id=? ORDER BY source,i.raw_offset,i.n`).all(id)
  let previous,at
  for(const r of rows){
    if(r.source!==previous){previous=r.source;at=0}
    r.time=at=Math.max(at,r.created_at??at)
  }
  rows.sort((a,b)=>a.time-b.time)
  if(rows.every((r,i)=>r.ord===i+1))return
  db.prepare('UPDATE items SET ord=-ord WHERE thread_id=?').run(id)
  const set=db.prepare('UPDATE items SET ord=? WHERE n=?')
  rows.forEach((r,i)=>set.run(i+1,r.n))
  db.prepare("INSERT INTO events(at,type,thread_id) VALUES(?,'resync',?)").run(Date.now(),id)
}
// 按行接续，追加时不用回读旧行
function digest(previous,line){
  return createHash('sha256').update(previous??'').update(line).digest('hex')
}

const caches=new WeakMap()
function cache(db){
  if(!caches.has(db))caches.set(db,{tails:new Map(),known:new Map(),recent:[],pruneAt:0})
  return caches.get(db)
}
function ingest(db,{file,provider,origin,size,mtimeMs,ino},name,home){
  const P=sql=>db.prepare(sql),VERSION=Object.hasOwn(VERSIONS,provider)?VERSIONS[provider]:1
  let nid=path.basename(file,'.jsonl'),parent=null
  if(provider==='antigravity')nid=path.basename(path.dirname(path.dirname(path.dirname(file))))
  if(provider==='claude'&&file.includes(path.sep+'subagents'+path.sep)){
    parent=path.basename(path.dirname(path.dirname(file)))
    nid=parent+'/'+nid
    origin='subagent'
  }
  let n=P('SELECT * FROM natives WHERE provider=? AND native_id=? AND machine=?').get(provider,nid,machine)
  const same=n?.read_offset===size&&n.adapter_version===VERSION
  const cursor=JSON.parse(n?.cursor_state??'{}')
  const active=same&&n.state==='active'&&n.path===file
  const tails=cache(db).tails,tail=tails.get(file)
  tails.delete(file)
  if(active&&cursor.mtimeMs===mtimeMs)return false
  const fd=fs.openSync(file,'r')
  try{return read(fd)}finally{fs.closeSync(fd)}

  function read(fd){
  // 半行不会推进落库游标，补齐后再核对文件头并从行首解析
  if(tail&&tail.ino===ino&&tail.offset===n?.read_offset&&n.state==='active'&&n.path===file&&n.adapter_version===VERSION&&
    (size>tail.size||size===tail.size&&mtimeMs===tail.mtimeMs)&&chunks(fd,tail.size,size).next().done){
    tails.set(file,{offset:n.read_offset,size,mtimeMs,ino})
    return false
  }
  const head=Buffer.alloc(Math.min(4096,size))
  fs.readSync(fd,head,0,head.length,0)
  const lf=head.indexOf(10)
  const hash=createHash('sha256').update(lf<0?head:head.subarray(0,lf)).digest('hex')
  let rewrite=false
  if(same&&hash===n.head_hash){
    if(cursor.mtimeMs!==mtimeMs){
      let sum
      if(cursor.sum)for(const rows of chunks(fd,0,size))for(const [line] of rows)sum=digest(sum,line)
      rewrite=size>0&&sum!==cursor.sum
      if(!rewrite)P("UPDATE natives SET cursor_state=json_set(cursor_state,'$.mtimeMs',?) WHERE id=?").run(mtimeMs,n.id)
    }
    if(active&&!rewrite)return false
  }
  const fresh=!n
  if(fresh)n={provider,id:uid(),thread_id:uid(),read_offset:0,cursor_state:'{}'}
  const reset=!fresh&&(rewrite||size<n.read_offset||hash!==n.head_hash||n.adapter_version!==VERSION)
  if(reset){n.read_offset=0;n.cursor_state='{}'}
  let S=reset?{}:cursor,ord=0,ids=new Map() // 重导时同一条沿用旧编号，收藏的决策才找得到原文
  S.mtimeMs=mtimeMs
  const track=!n.read_offset||!!S.sum // 旧库缺摘要，等长复查时再重建
  const has=P('SELECT 1 FROM items WHERE native_ref=? AND native_key=?'),
    ins=P('INSERT INTO items(id,thread_id,native_ref,native_key,turn_id,kind,author,text,tool_name,tool_status,tool_input,truncated,raw_offset,created_at,ord) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
    upd=P('UPDATE items SET tool_output=?,tool_status=?,output_offset=?,truncated=max(truncated,?) WHERE native_ref=? AND native_key=?'),
    turnIn=P("INSERT INTO turns(id,native_ref,native_key,status,started_at) VALUES(?,?,?,'unknown',?) ON CONFLICT DO NOTHING"),turnGet=P('SELECT id FROM turns WHERE native_ref=? AND native_key=?'),
    ctx=P('UPDATE turns SET context_used=?,context_limit=coalesce(?,context_limit) WHERE id=?'),end=P('UPDATE turns SET status=?,ended_at=? WHERE id=?'),
    quota=quotaInsert(db)
  const turn=(k,t)=>{turnIn.run(uid(),n.id,k,t);S.turn=turnGet.get(n.id,k).id};
  const add=(key,kind,author,text,off,at,tool={})=>{if(has.get(n.id,key))return;const[ti,a]=cut(tool.input);
    ins.run(ids.get(key)??uid(),n.thread_id,n.id,key,S.turn??null,kind,author,text??null,tool.name??null,kind==='tool'?'running':null,ti,a,off,at,++ord);if(kind==='message'&&author==='user'&&!S.first){
      const raw=String(text??'').trim()
      // 定时任务和派给 Gemini 的活，默认都不进主列表
      if(!S.seenUser){
        S.seenUser=true
        if(origin==='app'&&raw.startsWith('<scheduled-task'))S.origin='scheduled'
        if(provider==='antigravity'&&/^<USER_REQUEST>\s*(?:\/plan\s+)?This is a read-only consultation/.test(raw))S.origin='ask_gemini'
      }
      const title=strip(raw).replace(/\s+/g,' ').trim()
      if(title&&!title.startsWith('<'))S.first=Array.from(title.slice(0,100)).slice(0,40).join('')
    }
    if(at!=null)S.latest=Math.max(S.latest??at,at)
    else untimed=true};
  const res=(key,o,s,off)=>{const[v,a]=cut(preview(o));if(!upd.run(v,s,off,a,n.id,key).changes)S.errors++};
  const ign=()=>{},unk=(k,off)=>{S.unknown++;add('@'+off,'unknown','system',k,off,null)};
  

  S.errors??=0
  S.unknown??=0
  S.line??=0
  const api={S,add,res,turn,ign,unk,ctx,end,turnGet,n,quota,nid,uid}
  const adapt=Object.hasOwn(adapters,provider)?adapters[provider]:generic
  let first=true,offset=n.read_offset,untimed=false
  function save(rows){
    tx(db,()=>{
      if(first){
        if(fresh){
          P('INSERT INTO threads(id,machine,current_ref) VALUES(?,?,?)').run(n.thread_id,machine,n.id)
          P('INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,parent_native_id,path,adapter_version) VALUES(?,?,?,?,?,?,?,?,?)').run(n.id,n.thread_id,provider,origin,nid,machine,parent,file,VERSION)
        }
        if(reset){
          ids=new Map(P('SELECT native_key,id FROM items WHERE native_ref=?').all(n.id).map(x=>[x.native_key,x.id]))
          P('DELETE FROM items WHERE native_ref=?').run(n.id)
          P('DELETE FROM turns WHERE native_ref=?').run(n.id)
          P('UPDATE natives SET usage_offset=0,usage_state=NULL WHERE id=?').run(n.id) // 文件换过了，用量也从头读
        }
        ord=P('SELECT coalesce(max(ord),0) m FROM items WHERE thread_id=?').get(n.thread_id).m
        first=false
      }
      event(db,n.thread_id)
      const before=ord
      untimed=false
      for(const [line,next] of rows){
        if(track)S.sum=digest(S.sum,line)
        try{if(line.length){
          const row=JSON.parse(line.toString())
          // 跨会话和实时查询共用一条曲线，不能让单会话的缓存吞掉每小时的读数
          if(provider==='codex'&&row?.payload?.type==='token_count'){
            const limits=row.payload.rate_limits
            for(const r of [limits?.primary,limits?.secondary])if(r)delete S['q'+(limits.limit_id||'codex')+'/'+r.window_minutes+'m']
          }
          adapt(row,offset,api)
        }}
        catch(e){if(e.code==='ERR_SQLITE_ERROR')throw e;S.errors++}
        S.line++
        offset=next
      }
      P("UPDATE natives SET path=?,state='active',head_hash=?,read_offset=?,cursor_state=?,cwd=coalesce(?,cwd),origin=CASE WHEN origin IN ('review','compare','scheduled','exec') THEN origin ELSE ? END,parent_native_id=coalesce(?,parent_native_id),adapter_version=? WHERE id=?")
        .run(file,hash,offset,JSON.stringify(S),S.cwd??null,S.origin??origin,S.parent??null,VERSION,n.id)
      const sources=fresh?[n]:P('SELECT id FROM natives WHERE thread_id=? ORDER BY rowid LIMIT 2').all(n.thread_id)
      if(sources.length>1){
        // 新行都不早于旧行就是正常追加，不用整个会话重排
        const t=P('SELECT max(CASE WHEN ord<=? THEN created_at END) old,min(CASE WHEN ord>? THEN created_at END) new FROM items WHERE thread_id=?').get(before,before,n.thread_id)
        if(untimed||t.new!=null&&t.new<=t.old)reorder(db,n.thread_id)
        if(reset)P('UPDATE threads SET updated_at=(SELECT max(created_at) FROM items WHERE thread_id=?) WHERE id=?').run(n.thread_id,n.thread_id)
        else P('UPDATE threads SET updated_at=? WHERE id=? AND (updated_at IS NULL OR updated_at<?)').run(S.latest??null,n.thread_id,S.latest??null)
        if(sources[0].id!==n.id)return
      }
      P('UPDATE threads SET title=CASE WHEN title_by_user THEN title ELSE ? END, project=?,updated_at=CASE WHEN ? THEN updated_at ELSE ? END WHERE id=?')
        .run(S.custom||(S.origin??origin)==='app'&&name(provider,nid)||S.ai||S.first||'未命名',projectOf(home,S.cwd??n.cwd),Number(sources.length>1),S.latest??null,n.thread_id)
    })
  }
  for(const rows of chunks(fd,offset,size))save(rows)
  if(first&&(fresh||reset||n.state==='missing'||file!==n.path))save([])
  if(offset<size)tails.set(file,{offset,size,mtimeMs,ino})
  return !first&&n.id
  }
}

export function scan(db,root,progress=()=>{},quiet=false,home=workerData?.home??root,paths){
  const files=[],seen=new Set()
  const state=cache(db),ids=[]
  if(paths){
    for(const file of paths){
      const f=state.known.get(file)
      if(!f)return scan(db,root,progress,quiet,home)
      let stat
      try{stat=fs.statSync(file)}catch{return scan(db,root,progress,quiet,home)}
      if(stat.size<f.size||stat.size===f.size&&stat.mtimeMs!==f.mtimeMs)return scan(db,root,progress,quiet,home)
      if(stat.size>f.size)files.push({...f,...stat})
    }
  }else{
    for(const [dir,p,o] of roots)walk(path.join(root,dir),p,o)
    const talks=path.join(home,'talks')
    if(fs.existsSync(talks))for(const d of fs.readdirSync(talks,{withFileTypes:true})){
      if(d.isDirectory()&&/^[a-z][a-z0-9-]{1,23}$/.test(d.name)&&
        !'claude codex antigravity jev user peer system hub group compare all review'.split(' ').includes(d.name))
        walk(path.join(talks,d.name),d.name,'app')
    }
  }
  function walk(dir,provider,origin,depth=0){
    let entries
    try{entries=fs.readdirSync(dir,{withFileTypes:true})}catch{return}
    for(const entry of entries){
      const file=path.join(dir,entry.name)
      if(entry.isDirectory()){
        if(Object.hasOwn(adapters,provider)&&(provider!=='antigravity'||!depth||entry.name===['','.system_generated','logs'][depth]))
          walk(file,provider,origin,depth+1)
      }else if(entry.isFile()&&(provider==='antigravity'?depth===3&&entry.name==='transcript_full.jsonl':file.endsWith('.jsonl'))){
        seen.add(file)
        try{files.push({file,provider,origin,...fs.statSync(file)})}catch{}
      }
    }
  }
  let filesDone=0,changed=false
  files.sort((a,b)=>b.mtimeMs-a.mtimeMs)
  if(!paths){
    state.known.clear()
    for(const file of state.tails.keys())if(!seen.has(file))state.tails.delete(file)
    state.name=titles(root)
    state.recent=files.slice(0,8)
  }else if(files.length){
    const grown=new Set(files.map(f=>f.file))
    state.recent=[...files,...state.recent.filter(f=>!grown.has(f.file))].slice(0,8)
  }
  const name=state.name
  const report=scanning=>progress({scanning,filesDone,filesTotal:files.length})
  for(const f of files){
    try{
      const id=ingest(db,f,name,home)
      state.known.set(f.file,f)
      if(id){ids.push(id);changed=true;report(true)}
    }catch(e){console.error('导入失败',e.code)}
    filesDone++
  }
  if(paths){
    if(!changed)return false
    const pending=backfill(db,chunks,1500,ids)
    report(false)
    return pending
  }
  const missing=db.prepare("SELECT id,path,thread_id FROM natives WHERE state='active'").all()
    .filter(n=>!seen.has(n.path)&&!fs.existsSync(n.path))
  if(missing.length)tx(db,()=>{
    for(const n of missing){
      db.prepare("UPDATE natives SET state='missing' WHERE id=?").run(n.id)
      event(db,n.thread_id)
      changed=true
    }
  })
  const now=Date.now()
  if(now>=state.pruneAt){
    const cutoff=now-7*86400000
    if(db.prepare('SELECT 1 FROM events WHERE at<? LIMIT 1').get(cutoff))tx(db,()=>{
      db.prepare("UPDATE meta SET value=coalesce((SELECT max(seq) FROM events WHERE at<?),value) WHERE key='events_pruned_to'").run(cutoff)
      db.prepare('DELETE FROM events WHERE at<?').run(cutoff)
    })
    state.pruneAt=now+3600000
  }
  const links=claudeNest(root), nest=Object.create(null)
  if(links.size){
    const ids=new Map(db.prepare("SELECT native_id,thread_id FROM natives WHERE provider='claude' AND machine=? ORDER BY native_id").all(machine).map(r=>[r.native_id,r.thread_id]))
    for(const [child,parent] of links){
      const a=ids.get(child),b=ids.get(parent)
      if(a&&b&&a!==b)nest[a]=b
    }
  }
  let old={}
  try{old=JSON.parse(db.prepare("SELECT value FROM meta WHERE key='nest'").get()?.value)||{}}catch{}
  const affected=[...new Set([...Object.keys(old),...Object.keys(nest)])].filter(id=>old[id]!==nest[id])
  if(affected.length){
    db.prepare("INSERT OR REPLACE INTO meta VALUES('nest',?)").run(JSON.stringify(nest))
    for(const id of affected)if(db.prepare('SELECT 1 FROM threads WHERE id=?').get(id))event(db,id)
    changed=true
  }
  if(retitle(db,name))changed=true
  if(place(db,root,home))changed=true
  const pending=backfill(db,chunks)
  if(changed||!quiet)report(false) // 没变化就不打扰界面
  return pending
}
const roots=[['.claude/projects','claude','app'],['.codex/sessions','codex','app'],
  ['.claude/codex-gpt/sessions','codex','ask_gpt'],...['antigravity','antigravity-cli'].map(x=>['.gemini/'+x+'/brain','antigravity','app'])]
if(parentPort&&workerData?.sourceHome){
  const db=open(workerData.home)
  const talks=path.join(workerData.home,'talks')
  fs.mkdirSync(talks,{recursive:true})
  const watches=new Map(),dirty=new Set()
  function flush(){
    clearTimeout(timer)
    timer=null
    try{
      const pending=scan(db,workerData.sourceHome,p=>parentPort.postMessage(p),true,workerData.home,dirty)
      if(pending&&!more)more=setTimeout(resume,50)
    }catch(e){fail(e)}
    dirty.clear()
  }
  let timer,started=false,more,failed=0
  // 数据库偶尔被别的程序占着：这一轮不算，过会儿再来，别让整个线程退出
  function fail(e){
    console.error('读会话出错',e.code??e.name)
    if(++failed>1)parentPort.postMessage({scanning:false,filesDone:0,filesTotal:0,stuck:'retry'})
    if(failed===1)more=setTimeout(run,3000) // 再不行就等每 30 秒那一轮
  }
  function resume(){
    more=null
    try{if(backfill(db,chunks))more=setTimeout(resume,50)}catch(e){fail(e)}
  }
  function run(){
    clearTimeout(timer)
    timer=null
    dirty.clear()
    for(const file of [talks,...roots.map(([dir])=>path.join(workerData.sourceHome,dir))]){
      if(watches.has(file))continue
      try{ // 路径里有 RUNNER~1 这种短名时，直接监听会让整个 Node 崩掉，先换成全名
        const watch=fs.watch(fs.realpathSync.native(file),{recursive:true},(_,name)=>{
          if(name?.endsWith('.jsonl')&&file.endsWith('projects'))parentPort.postMessage({claudeFile:path.join(file,name)})
          if(name&&/\.[a-z]{1,6}$/i.test(name)&&!name.endsWith('.jsonl'))return // AI 顺手写的别的文件不用扫；文件夹和看不出的照扫
          dirty.add(name?path.join(file,name):file)
          timer??=setTimeout(flush,300)
        })
        watch.on('error',()=>{watch.close();watches.delete(file)})
        watches.set(file,watch)
      }catch{}
    }
    clearTimeout(more)
    more=null
    try{
      const rest=scan(db,workerData.sourceHome,p=>parentPort.postMessage(p),started&&!failed)
      failed=0
      started=true
      if(rest)more=setTimeout(resume,50)
    }catch(e){fail(e)}
  }
  parentPort.on('message',()=>{ // 只会收到「停」：这时手上没有做到一半的读写
    db.close()
    process.exit()
  })
  run()
  setInterval(run,30000)
  // Mac 和 Windows 要等写的程序关上文件才通知，AI 一直开着就收不到：自己看最近那几个长没长
  if(process.platform!=='linux')setInterval(()=>{
    const grown=cache(db).recent.filter(f=>{try{return fs.statSync(f.file).size!==f.size}catch{return false}})
    for(const f of grown)if(f.provider==='claude')parentPort.postMessage({claudeFile:f.file})
    for(const f of grown)dirty.add(f.file)
    if(grown.length)flush()
  },700)
}
