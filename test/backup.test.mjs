import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {makeEnv,waitUntil as waitFor} from './helper.mjs'
const waitUntil=(fn,opts)=>waitFor(fn,{timeoutMs:30000,...opts})
import {open,VERSION} from '../server/db.mjs'
import {start} from '../server/main.mjs'
import {check,latest} from '../server/backup.mjs'
import {requestRestore,openRestored} from '../server/restore.mjs'
import {Chat} from '../server/chat.mjs'

function setup(t){
  const env=makeEnv("hub 中文 ' ")
  t.after(env.cleanup)
  const dir=path.join(env.home,'backups')
  return {...env,dir,port:0,lockMs:0,socket:null,dbFile:path.join(env.home,'hub.db'),
    files:()=>fs.existsSync(dir)?fs.readdirSync(dir):[]}
}
function read(file,sql){
  const db=new DatabaseSync(file,{readOnly:true})
  try{return Object.values(db.prepare(sql).get())[0]}finally{db.close()}
}
function age(file,hours=25){
  const at=new Date(Date.now()-hours*3600000)
  fs.utimesSync(file,at,at)
}

test('日常备份包含 WAL，按修改时间补做，独立保留三份',async t=>{
  const {home,dir,files}=setup(t),db=open(home)
  try{
    assert.equal(latest(home),null)
    db.exec('CREATE TABLE sample(n); INSERT INTO sample VALUES(42)')
    await check(home)
  }finally{db.close()}
  const first=latest(home)
  assert.ok(first)
  const file=path.join(dir,first.file)
  assert.equal(first.size,fs.statSync(file).size)
  assert.equal(read(file,'SELECT n FROM sample'),42)
  age(file,23)
  const recent=latest(home)
  await check(home)
  assert.deepEqual(latest(home),recent)
  assert.deepEqual(files(),[first.file])
  for(const name of ['before-v9.db','hub-mine.db','extra.tmp'])fs.writeFileSync(path.join(dir,name),'keep')
  for(let i=1;i<=3;i++){
    for(const f of files().filter(x=>x.startsWith('hub-2')))age(path.join(dir,f),30-i)
    await check(home)
    assert.equal(files().filter(x=>x.startsWith('hub-2')).length,Math.min(i+1,3))
  }
  assert.ok(!files().includes(first.file))
  for(const name of ['before-v9.db','hub-mine.db','extra.tmp'])assert.equal(fs.readFileSync(path.join(dir,name),'utf8'),'keep')
})

test('空间不足和复制途中失败都保留旧文件',async t=>{
  const {home,dir,files}=setup(t)
  open(home).close()
  await check(home)
  const file=path.join(dir,latest(home).file)
  age(file)
  const bytes=fs.readFileSync(file),old=latest(home)
  const log=t.mock.method(console,'error',()=>{})
  await check(home,()=>false,()=>({bavail:0,bsize:4096}))
  assert.equal(log.mock.calls[0].arguments[1],'ENOSPC')
  assert.deepEqual(latest(home),old)
  await check(home,()=>{throw Object.assign(new Error('private'),{code:'EIO'})})
  assert.deepEqual(log.mock.calls[1].arguments,['backup','EIO'])
  assert.deepEqual(files(),[old.file])
  assert.deepEqual(fs.readFileSync(file),bytes)
})

test('复制期间每批写入，副本仍停在开始时的快照',async t=>{
  const {home,dir}=setup(t),db=open(home)
  let writes=0
  try{
    db.exec('CREATE TABLE sample(n,x); INSERT INTO sample VALUES(0,zeroblob(8388608))')
    await check(home,()=>{
      db.exec('UPDATE sample SET n=n+1')
      return ++writes>40
    })
    assert.ok(writes>5&&writes<=40)
    assert.equal(read(path.join(dir,latest(home).file),'SELECT n FROM sample'),0)
    t.diagnostic(`8 MiB, ${writes} writes`)
  }finally{db.close()}
})

test('校验失败不发布、不轮换',async t=>{
  const {home,dir,files}=setup(t),db=open(home)
  try{
    await check(home)
    const old=latest(home)
    age(path.join(dir,old.file))
    db.exec('CREATE TABLE bad(n CHECK(n>0)); PRAGMA ignore_check_constraints=ON; INSERT INTO bad VALUES(-1)')
    const log=t.mock.method(console,'error',()=>{})
    await check(home)
    assert.deepEqual(log.mock.calls[0].arguments,['backup','quick_check'])
    assert.deepEqual(files(),[old.file])
  }finally{db.close()}
})

test('升级前留下旧版本，下一次打开不再备份，目标不可用仍升级',t=>{
  const {home,dir,files,dbFile}=setup(t)
  const db=open(home)
  assert.deepEqual(files(),[])
  db.exec('DROP TABLE schedule_runs; DROP TABLE schedules; PRAGMA user_version=11')
  db.close()
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir,'before-v8.db'),'old')
  open(home).close()
  assert.deepEqual(files(),['before-v11.db'])
  const file=path.join(dir,'before-v11.db')
  assert.equal(read(file,'PRAGMA user_version'),11)
  const tables="SELECT count(*) FROM sqlite_schema WHERE name='schedules'"
  assert.equal(read(file,tables),0)
  assert.equal(read(dbFile,tables),1)
  assert.equal(read(dbFile,'PRAGMA user_version'),VERSION)
  const old=latest(home)
  open(home).close()
  assert.deepEqual(latest(home),old)
  fs.mkdirSync(file+'.tmp')
  const log=t.mock.method(console,'error',()=>{})
  const lower=new DatabaseSync(dbFile)
  lower.exec('PRAGMA user_version=11')
  lower.close()
  open(home).close()
  assert.equal(log.mock.callCount(),1)
  assert.equal(read(dbFile,'PRAGMA user_version'),VERSION)
  assert.deepEqual(latest(home),old)
})

test('两个线程同时打开只升级一次，备份仍是写锁释放后的旧快照',async t=>{
  const {home,dir,files}=setup(t),db=open(home)
  db.exec('PRAGMA user_version=11; CREATE TABLE sample(n); BEGIN IMMEDIATE; INSERT INTO sample VALUES(42)')
  const workerData={home,url:new URL('../server/db.mjs',import.meta.url).href}
  const workers=Array.from({length:2},()=>new Worker(`
    const {parentPort,workerData}=require('node:worker_threads')
    import(workerData.url).then(({open})=>{
      parentPort.postMessage('ready')
      open(workerData.home).close()
    })
  `,{eval:true,workerData}))
  const done=Promise.all(workers.map(w=>once(w,'exit')))
  try{
    await Promise.all(workers.map(w=>once(w,'message')))
    await wait(60)
    assert.deepEqual(files(),[])
    db.exec('COMMIT')
    assert.deepEqual(await done,[[0],[0]])
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,VERSION)
    assert.deepEqual(files(),['before-v11.db'])
    assert.equal(read(path.join(dir,files()[0]),'SELECT n FROM sample'),42)
  }finally{db.close();await done}
})

test('新版库拒绝打开，字节不变，后台锁立即释放',async t=>{
  const env=setup(t)
  const db=new DatabaseSync(env.dbFile)
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA user_version='+(VERSION+1))
  db.close()
  const bytes=fs.readFileSync(env.dbFile)
  await assert.rejects(start(env),{code:'newer_db',message:'这份数据是更新版本的 AI 总管写的，请先更新软件再打开。'})
  assert.deepEqual(fs.readFileSync(env.dbFile),bytes)
  const reset=new DatabaseSync(env.dbFile)
  reset.exec('PRAGMA user_version=0')
  reset.close()
  const app=await start(env)
  await app.close()
})

test('启动清理只认自己的残留，定时复查过期文件',async t=>{
  const env=setup(t),tmp=path.join(env.dir,'hub-2026-01-01.db.tmp')
  fs.mkdirSync(env.dir)
  fs.writeFileSync(tmp,'bad')
  fs.writeFileSync(path.join(env.dir,'other.tmp'),'keep')
  const app=await start({...env,backupDelayMs:0,backupIntervalMs:80})
  try{
    const first=await waitUntil(()=>latest(env.home))
    assert.ok(!fs.existsSync(tmp))
    assert.ok(env.files().includes('other.tmp'))
    await wait(200)
    assert.deepEqual(env.files().filter(f=>f.endsWith('.db')),[first.file])
    age(path.join(env.dir,first.file))
    await waitUntil(()=>env.files().filter(f=>f.endsWith('.db')).length===2)
  }finally{await app.close()}
})

test('复制期间能响应 HTTP，关闭时中止复制并清理',async t=>{
  const env=setup(t),db=open(env.home)
  db.exec('CREATE TABLE big(x); INSERT INTO big VALUES(zeroblob(67108864))')
  db.close()
  const app=await start({...env,backupDelayMs:0})
  let closing
  try{
    const copying=()=>env.files().some(f=>f.endsWith('.db.tmp')&&fs.statSync(path.join(env.dir,f)).size>0)
    await waitUntil(copying,{intervalMs:1})
    const begin=performance.now()
    const res=await fetch(app.url+'/api/state')
    assert.equal(res.status,200)
    await res.json()
    const response=performance.now()-begin
    assert.ok(response<500)
    assert.ok(copying())
    const stop=performance.now()
    closing=app.close()
    await closing
    const elapsed=performance.now()-stop
    t.diagnostic(`64 MiB HTTP ${response.toFixed(1)} ms, close ${elapsed.toFixed(1)} ms`)
    assert.ok(elapsed<2500)
    assert.deepEqual(env.files(),[])
  }finally{if(!closing)await app.close()}
})

test('手动备份和目录只接受本机同源请求',async t=>{
  const env=setup(t)
  let app
  app=await start(env)
  try{
    const post=(suffix,body={},headers={'x-ai-hub':'1'})=>fetch(app.url+'/api/backup'+suffix,{
      method:'POST',headers,body:JSON.stringify(body)
    })
    assert.equal((await post('/now',{},{})).status,403)
    assert.equal((await post('/folder',{}, {'x-ai-hub':'1',origin:'http://other'})).status,403)
    assert.equal((await post('/folder',{path:'other'})).status,400)
    assert.deepEqual(await (await post('/folder')).json(),{folder:env.dir})
    assert.deepEqual(await (await post('')).json(),{at:null,count:0,bytes:0,files:[],pending:false})
    fs.writeFileSync(path.join(env.dir,'other.db'),'x')
    for(const count of [1,2]){
      const data=await (await post('/now')).json()
      assert.equal(data.count,count)
      assert.equal(data.at,latest(env.home).at)
      assert.ok(data.bytes>0)
      assert.equal(data.files.length,count)
    }
  }finally{await app.close()}
})

async function fixture(t){
  const env=setup(t),db=open(env.home)
  db.exec('CREATE TABLE sample(n); INSERT INTO sample VALUES(1)')
  fs.writeFileSync(path.join(env.home,'settings.json'),'{"snapshotDays":2}')
  assert.ok(await check(env.home))
  db.exec('UPDATE sample SET n=2')
  db.close()
  fs.writeFileSync(path.join(env.home,'settings.json'),'{"snapshotDays":5}')
  const {file}=latest(env.home)
  return {...env,file,copy:path.join(env.dir,file)}
}

test('启动恢复数据库和设置，保留原库，标记只用一次',async t=>{
  const env=await fixture(t)
  const app=await start(env)
  const post=(file,headers={'x-ai-hub':'1'})=>fetch(app.url+'/api/backup/restore',{
    method:'POST',headers,body:JSON.stringify({file})
  })
  try{
    assert.equal((await post(env.file,{})).status,403)
    assert.equal((await post(env.file,{'x-ai-hub':'1',origin:'http://other'})).status,403)
    for(const name of ['../'+env.file,env.copy,'hub-2000-01-01.db','other.db',[]])
      assert.equal((await post(name)).status,400)
    assert.equal((await post(env.file)).status,200)
    assert.equal(read(env.dbFile,'SELECT n FROM sample'),2)
  }finally{await app.close()}
  const next=await start(env)
  try{
    assert.equal(read(env.dbFile,'SELECT n FROM sample'),1)
    assert.equal(read(path.join(env.home,'before-restore','hub.db'),'SELECT n FROM sample'),2)
    assert.equal(JSON.parse(fs.readFileSync(path.join(env.home,'settings.json'))).snapshotDays,2)
  }finally{await next.close()}
  const db=open(env.home)
  db.exec('UPDATE sample SET n=3')
  db.close()
  openRestored(env.home).db.close()
  assert.equal(read(env.dbFile,'SELECT n FROM sample'),3)
})

for(const mode of ['损坏','版本太新','替换失败'])test('恢复失败回退：'+mode,async t=>{
  const {home,file,copy,dbFile}=await fixture(t)
  if(mode==='损坏')fs.writeFileSync(copy,'broken')
  if(mode==='版本太新'){
    const newer=new DatabaseSync(copy)
    newer.exec('PRAGMA user_version='+(VERSION+1))
    newer.close()
  }
  assert.ok(requestRestore(home,file))
  let attempted=false
  const result=openRestored(home,()=>{attempted=true;throw new Error('替换失败')})
  try{
    assert.equal(attempted,mode==='替换失败')
    assert.match(result.restoreError,mode==='损坏'?/损坏/:mode==='版本太新'?/版本过高/:/替换/)
    assert.equal(result.db.prepare('SELECT n FROM sample').get().n,2)
    assert.equal(JSON.parse(fs.readFileSync(path.join(home,'settings.json'))).snapshotDays,5)
  }finally{result.db.close()}
  assert.equal(fs.existsSync(path.join(home,'restore.json')),false)
  assert.equal(read(dbFile,'SELECT n FROM sample'),2)
})

test('替换时整组移走，失败后 WAL 中的新数据和上次存档都还在',async t=>{
  const {home,file,dbFile}=await fixture(t)
  const old=path.join(home,'before-restore')
  fs.mkdirSync(old)
  fs.writeFileSync(path.join(old,'hub.db'),'previous')
  const db=open(home)
  db.exec('UPDATE sample SET n=4')
  const group=['hub.db','hub.db-wal','hub.db-shm']
  const bytes=group.map(name=>fs.readFileSync(path.join(home,name)))
  db.close()
  group.forEach((name,i)=>fs.writeFileSync(path.join(home,name),bytes[i]))
  assert.ok(requestRestore(home,file))
  let archived
  const result=openRestored(home,()=>{
    archived=group.map(name=>fs.readFileSync(path.join(old,name)))
    throw new Error('替换失败')
  })
  try{
    assert.deepEqual(archived,bytes)
    assert.equal(result.db.prepare('SELECT n FROM sample').get().n,4)
    assert.equal(fs.readFileSync(path.join(old,'hub.db'),'utf8'),'previous')
  }finally{result.db.close()}
  assert.equal(read(dbFile,'SELECT n FROM sample'),4)
})

test('AI 在运行或定时任务还在排队时拒绝登记恢复',async t=>{
  const env=await fixture(t)
  let chat
  const listen=Chat.prototype.listen
  t.mock.method(Chat.prototype,'listen',function(...args){chat=this;return listen.apply(this,args)})
  const app=await start(env)
  try{
    const post=()=>fetch(app.url+'/api/backup/restore',{method:'POST',headers:{'x-ai-hub':'1'},body:JSON.stringify({file:env.file})})
    chat.active.set('busy',{})
    const res=await post()
    assert.equal(res.status,409)
    assert.match((await res.json()).message,/AI/)
    chat.active.delete('busy')
    chat.schedules.queue.push({scheduleId:'busy'})
    const queued=await post()
    assert.equal(queued.status,409)
    assert.match((await queued.json()).message,/定时/)
    assert.equal(fs.existsSync(path.join(env.home,'restore.json')),false)
  }finally{chat.active.delete('busy');chat.schedules.queue.length=0;await app.close()}
})

test('登记后能取消，重开时不恢复',async t=>{
  const env=await fixture(t),app=await start(env)
  const post=(action,body)=>fetch(app.url+'/api/backup/'+action,{method:'POST',headers:{'x-ai-hub':'1'},body:JSON.stringify(body)}).then(r=>r.json())
  try{
    const asked=await post('restore',{file:env.file})
    assert.equal(asked.pending,true)
    assert.ok(asked.files.length)
    assert.equal((await post('cancel',{})).pending,false)
  }finally{await app.close()}
  openRestored(env.home).db.close()
  assert.equal(read(env.dbFile,'SELECT n FROM sample'),2)
})

test('旧标记没有临时目录名，不能把新库配上旧设置',async t=>{
  const {home,dbFile,copy}=await fixture(t),saved=path.join(home,'before-restore')
  fs.mkdirSync(saved)
  for(const name of ['hub.db','settings.json'])fs.renameSync(path.join(home,name),path.join(saved,name))
  fs.copyFileSync(copy,dbFile)
  fs.writeFileSync(path.join(home,'restore.json.used'),'{}')
  openRestored(home).db.close()
  assert.equal(read(dbFile,'SELECT n FROM sample'),2)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'settings.json'))).snapshotDays,5)
})

test('断电时新库已就位，重启补装同份设置，残留旧存档不挡下次恢复',async t=>{
  const {home,dbFile,copy,file}=await fixture(t)
  const saved=path.join(home,'before-restore'),stage=path.join(home,'restore-abc123')
  fs.mkdirSync(saved)
  fs.mkdirSync(stage)
  for(const name of ['hub.db','settings.json'])fs.renameSync(path.join(home,name),path.join(saved,name))
  fs.copyFileSync(copy,dbFile)
  fs.writeFileSync(path.join(stage,'settings.json'),'{"snapshotDays":2}')
  fs.writeFileSync(path.join(home,'restore.json.used'),'restore-abc123')
  openRestored(home).db.close()
  assert.equal(read(dbFile,'SELECT n FROM sample'),1)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'settings.json'))).snapshotDays,2)
  fs.mkdirSync(saved+'.old')
  fs.writeFileSync(path.join(saved+'.old','old'),'x')
  assert.ok(requestRestore(home,file))
  const rm=fs.rmSync
  t.mock.method(fs,'rmSync',(name,opts)=>{
    if(name===saved+'.old')throw Object.assign(Error(),{code:'EPERM'})
    return rm(name,opts)
  })
  const result=openRestored(home)
  result.db.close()
  assert.equal(result.restored?.file,file)
})

test('换到一半断电，下次启动放回原库；平时删掉主库不会翻出旧存档',async t=>{
  const {home,dbFile}=await fixture(t),saved=path.join(home,'before-restore')
  fs.mkdirSync(saved)
  for(const name of ['hub.db','hub.db-wal','hub.db-shm','settings.json'])
    if(fs.existsSync(path.join(home,name)))fs.renameSync(path.join(home,name),path.join(saved,name))
  fs.writeFileSync(path.join(home,'restore.json.used'),'{}')
  fs.mkdirSync(path.join(home,'restore-abc123'))
  openRestored(home).db.close()
  assert.equal(read(dbFile,'SELECT n FROM sample'),2)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'settings.json'))).snapshotDays,5)
  assert.equal(fs.existsSync(path.join(home,'restore-abc123')),false)
  assert.equal(fs.existsSync(path.join(home,'restore.json.used')),false)
  fs.renameSync(dbFile,path.join(saved,'hub.db'))
  openRestored(home).db.close()
  assert.ok(fs.existsSync(path.join(saved,'hub.db')))
})
