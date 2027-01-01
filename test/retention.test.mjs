import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {Chat} from '../server/chat.mjs'
import {folderKey,repoName} from '../server/snapshot.mjs'
import {open} from '../server/db.mjs'
import {makeEnv,writeFile} from './helper.mjs'

function setup(t){
  const env=makeEnv(),db=open(env.home),chat=new Chat(db,{...env,cli:{claude:[]}})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  db.exec("INSERT INTO threads(id,machine) VALUES('t','m')")
  const dir=path.join(env.root,'project')
  fs.mkdirSync(dir)
  const repo=path.join(chat.snaps.root,repoName(folderKey(dir)))
  const add=(id,before,after,at)=>db.prepare("INSERT INTO runs(id,thread_id,cwd,status,before_ref,after_ref,changed_files,started_at,ended_at) VALUES(?,'t',?,'done',?,?,'[{}]',1,?)").run(id,dir,before,after,at)
  return {env,dir,repo,chat,db,add,s:chat.snaps}
}
const old=new Date(Date.now()-40*86400000)
function age(dir){
  for(const name of fs.readdirSync(dir)){
    const file=path.join(dir,name)
    if(fs.lstatSync(file).isDirectory())age(file)
    else fs.utimesSync(file,old,old)
  }
  fs.utimesSync(dir,old,old)
}

test('一个项目读不了仍清理其它项目，不能把读不了的库当孤儿删掉',async t=>{
  const {dir,db,add,s,repo}=setup(t)
  add('bad','x',null,1)
  add('ok','y',null,1)
  db.prepare("UPDATE runs SET cwd=? WHERE id='ok'").run(path.dirname(dir))
  fs.mkdirSync(repo,{recursive:true})
  age(repo)
  const real=fs.realpathSync.native
  t.mock.method(fs.realpathSync,'native',p=>{
    if(p===dir)throw Object.assign(Error(),{code:'EIO'})
    return real(p)
  })
  const seen=[]
  await s.clean(db,30,(key,name)=>{seen.push(name);return ()=>{}})
  assert.equal(db.prepare("SELECT before_ref FROM runs WHERE id='ok'").get().before_ref,null)
  assert.equal(db.prepare("SELECT before_ref FROM runs WHERE id='bad'").get().before_ref,'x')
  assert.ok(!seen.includes(path.basename(repo)))
})

test('大影子仓库检查期间能处理其它事件',async t=>{
  const {s,repo}=setup(t)
  fs.mkdirSync(repo,{recursive:true})
  for(let i=0;i<300;i++)fs.writeFileSync(path.join(repo,String(i)),'')
  let tick=false
  setImmediate(()=>{tick=true})
  await s.prune(repo,new Set(),0,30)
  assert.equal(tick,true)
})

test('锁住时跳过，到期不能撤回，留下的能撤回，索引还能接着用',async t=>{
  const {dir,repo,chat,db,add,s}=setup(t)
  const file=writeFile(path.join(dir,'a'),'one')
  const a=await s.take(dir)
  writeFile(file,'two')
  const b=await s.take(dir)
  writeFile(file,'three')
  const c=await s.take(dir)
  add('old',a,b,+old)
  add('new',b,c,Date.now())
  age(repo)
  const unlock=chat.lock(dir)
  await chat.clean()
  assert.equal(db.prepare("SELECT before_ref FROM runs WHERE id='old'").get().before_ref,a)
  unlock()
  await chat.clean()
  await assert.rejects(chat.undo('old',{}),{code:'cannot_undo'})
  assert.equal(fs.existsSync(path.join(repo,'outside',a+'.json')),false)
  assert.equal((await s.git(dir,['rev-parse','refs/keep/'+b])).trim(),b.split('-')[0])
  assert.equal((await chat.undo('new',{}))[1].restored,1)
  assert.equal(fs.readFileSync(file,'utf8'),'two')
  await chat.clean()
  const next=await s.take(dir)
  assert.equal((await s.diff(dir,c,next))[0].path,'a')
})

test('项目消失后只清过期影子仓库，跳过链接、别的名字、目录外和近期快照',async t=>{
  const {dir,repo,chat,db,add,s,env}=setup(t)
  const a=await s.take(dir)
  add('x',a,a,+old)
  fs.rmdirSync(dir)
  const outside=path.join(env.home,'a'.repeat(40)+'.git'),other=path.join(s.root,'not-a-repo.git')
  for(const d of [outside,other]){
    fs.cpSync(repo,d,{recursive:true})
    age(d)
  }
  const link=path.join(s.root,'b'.repeat(40)+'.git')
  try{fs.symlinkSync(outside,link,'junction')}catch(e){
    if(e.code!=='EPERM')throw e
    // 沙箱禁止创建联接时，模拟 lstat 返回联接，其余文件操作仍走磁盘。
    fs.cpSync(repo,link,{recursive:true})
    age(link)
    const lstat=fs.lstatSync
    t.mock.method(fs,'lstatSync',(p,...args)=>p===link?{isDirectory:()=>false,isSymbolicLink:()=>true}:lstat(p,...args))
  }
  chat.settings.values.snapshotDays=0
  await chat.clean()
  assert.equal(db.prepare('SELECT before_ref FROM runs').get().before_ref,a)
  chat.settings.values.snapshotDays=30
  await chat.clean()
  assert.ok(fs.existsSync(repo))
  assert.equal(db.prepare('SELECT after_ref FROM runs').get().after_ref,null)
  age(repo)
  await chat.clean()
  assert.ok(!fs.existsSync(repo))
  assert.ok(fs.lstatSync(link))
  for(const d of [outside,other])assert.ok(fs.existsSync(path.join(d,'HEAD')))
})
