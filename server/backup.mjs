import fs from 'node:fs'
import path from 'node:path'
import {backup,DatabaseSync} from 'node:sqlite'
import {Worker,parentPort,workerData} from 'node:worker_threads'

const daily=/^hub-\d{4}-\d{2}-\d{2}(?:-\d{13})?\.db$/
const before=/^before-v[1-9]\d*\.db$/
const owned=file=>daily.test(file)||before.test(file)
export function summary(home){
  const files=list(directory(home),owned)
  return {at:files[0]?.at??null,count:files.length,bytes:files.reduce((sum,f)=>sum+f.size,0),
    files:files.map(f=>({...f,upgrade:before.test(f.file)}))}
}
export const directory=home=>path.join(home,'backups')
export const settingsCopy=(home,file)=>path.join(home,'backup-settings',file+'.json')
const report=e=>console.error('backup',e.code??e.name)

function list(dir,pattern){
  if(!fs.existsSync(dir))return []
  const files=[]
  for(const file of fs.readdirSync(dir)){
    if(!pattern(file))continue
    const stat=fs.lstatSync(path.join(dir,file),{throwIfNoEntry:false})
    if(stat?.isFile())files.push({file,at:stat.mtimeMs,size:stat.size})
  }
  return files.sort((a,b)=>b.at-a.at||b.file.localeCompare(a.file))
}
export function latest(home){
  try{return list(directory(home),owned)[0]??null}
  catch(e){report(e);return null}
}
function prepare(home,file,statfs){
  const dir=directory(home),source=path.join(home,'hub.db')
  fs.mkdirSync(dir,{recursive:true})
  const {bavail,bsize}=statfs(dir)
  if(bavail*bsize<3*(fs.statSync(source).size+(fs.statSync(source+'-wal',{throwIfNoEntry:false})?.size??0)))
    throw Object.assign(new Error(),{code:'ENOSPC'})
  const target=path.join(dir,file),tmp=target+'.tmp'
  fs.rmSync(tmp,{force:true})
  return {dir,source,target,tmp}
}
function publish({dir,target,tmp},pattern,keep){
  const db=new DatabaseSync(tmp)
  try{
    db.exec('PRAGMA journal_mode=DELETE')
    const rows=db.prepare('PRAGMA quick_check').all()
    if(rows.length!==1||rows[0].quick_check!=='ok')throw Object.assign(new Error(),{code:'quick_check'})
  }finally{db.close()}
  const home=path.dirname(dir),settings=settingsCopy(home,path.basename(target))
  fs.mkdirSync(path.dirname(settings),{recursive:true})
  const source=path.join(home,'settings.json')
  fs.writeFileSync(settings+'.tmp',fs.existsSync(source)?fs.readFileSync(source):'{}')
  fs.renameSync(settings+'.tmp',settings)
  fs.renameSync(tmp,target)
  for(const {file} of list(dir,file=>pattern.test(file)&&path.join(dir,file)!==target).slice(keep-1)){
    fs.unlinkSync(path.join(dir,file))
    fs.rmSync(settingsCopy(home,file),{force:true})
  }
}
export function beforeUpgrade(home,v){
  let job
  try{
    job=prepare(home,`before-v${v}.db`,fs.statfsSync)
    const db=new DatabaseSync(job.source,{readOnly:true,timeout:5000})
    try{db.prepare('VACUUM INTO ?').run(job.tmp)}finally{db.close()}
    publish(job,before,1)
  }catch(e){report(e);if(job)discard(job)}
}
function discard({tmp}){
  try{fs.rmSync(tmp,{force:true})}catch(e){report(e)}
}
export async function check(home,stopped=()=>false,statfs=fs.statfsSync,manual=false){
  let job
  try{
    const now=Date.now(),last=list(directory(home),file=>daily.test(file))[0]
    if(!manual&&last&&now-last.at<=86400000)return
    job=prepare(home,`hub-${new Date(now).toISOString().slice(0,10)}-${now}.db`,statfs)
    const db=new DatabaseSync(job.source,{readOnly:true,timeout:5000})
    try{
      // 读事务固定 WAL 快照，否则每次导入写库都可能让分步复制从头开始
      db.exec('BEGIN; SELECT 1 FROM sqlite_schema')
      await backup(db,job.tmp,{rate:128,progress(){
        if(stopped())throw Object.assign(new Error(),{code:'stopped'})
      }})
    }finally{db.close()}
    if(stopped())return
    publish(job,daily,3)
    return path.basename(job.target)
  }catch(e){if(e.code!=='stopped')report(e)}
  finally{if(job)discard(job)}
}

export function schedule(home,delay=180000,interval=3600000,onBackup){
  let worker
  try{
    worker=new Worker(new URL('./backup.mjs',import.meta.url),{workerData:{backupHome:home,delay,interval}})
    worker.on('error',report)
  }catch(e){report(e)}
  let pending
  worker?.on('message',({manual,file})=>{
    if(file)onBackup?.(file)
    if(!manual)return
    pending?.resolve(!!file)
    pending=null
  })
  worker?.once('exit',()=>pending?.resolve(false))
  const stop=async()=>{
    if(!worker||worker.threadId<0)return
    const gone=new Promise(resolve=>worker.once('exit',resolve))
    worker.postMessage('stop')
    await gone
  }
  stop.now=()=>{
    if(!worker||worker.threadId<0)return false
    if(!pending){
      pending=Promise.withResolvers()
      worker.postMessage("now")
    }
    return pending.promise
  }
  return stop
}

if(parentPort&&workerData?.backupHome){
  const {backupHome:home,delay,interval}=workerData
  let stopped=false,timer
  let requested=false,running=false
  parentPort.on('message',message=>{
    if(message==='now'){
      requested=true
      clearTimeout(timer)
      if(!running)run()
      return
    }
    stopped=true
    clearTimeout(timer)
    parentPort.close()
  })
  try{
    const dir=directory(home)
    for(const {file} of list(dir,file=>file.endsWith('.tmp')&&owned(file.slice(0,-4))))
      discard({tmp:path.join(dir,file)})
  }catch(e){report(e)}
  async function run(){
    running=true
    do{
      const manual=requested
      requested=false
      const file=await check(home,()=>stopped,fs.statfsSync,manual)
      if(manual||file)parentPort.postMessage({manual,file})
    }while(requested&&!stopped)
    running=false
    if(!stopped)timer=setTimeout(run,interval)
  }
  timer=setTimeout(run,delay)
}
