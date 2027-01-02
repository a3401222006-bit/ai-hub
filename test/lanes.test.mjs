import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {open} from '../server/db.mjs'
import {createLanes} from '../server/lanes.mjs'

test('线路图只读扫描、会话刷新和改名路径',async t=>{
  const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hub-lanes-')))
  const db=open(path.join(tmp,'db'))
  t.after(()=>{
    db.close()
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5})
  })
  function session(id,cwd){
    db.prepare('INSERT INTO threads(id,machine,updated_at) VALUES(?,?,?)').run(id,os.hostname(),Date.now())
    db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,cwd,adapter_version) VALUES(?,?,'codex','app',?,?,?,1)")
      .run(id,id,id,os.hostname(),cwd)
  }
  function init(name){
    const cwd=path.join(tmp,name)
    fs.mkdirSync(cwd)
    session(name,cwd)
    const git=(...args)=>execFileSync('git',['-c','user.name=test','-c','user.email=test@example.org',...args],{cwd,stdio:'pipe'})
    git('init','-b','main')
    fs.writeFileSync(path.join(cwd,'旧.txt'),'hello')
    git('add','.')
    git('commit','-m','初始')
    return git
  }
  const git=init('项目'),root=path.join(tmp,'项目'),tree=path.join(tmp,'工作区')
  init('单线')
  session('坏',path.join(tmp,'db'))
  git('branch','旧分支')
  git('worktree','add','-b','中文',tree)
  git('-C',tree,'mv','旧.txt','新.txt')
  git('-C',tree,'commit','-m','重命名')
  git('commit','--allow-empty','-m','主线')
  fs.writeFileSync(path.join(tree,'草稿'),'x')
  fs.mkdirSync(path.join(tree,'子目录'))
  session('子',path.join(tree,'子目录'))
  const hash=()=>createHash('sha256').update(fs.readFileSync(path.join(root,'.git','index'))).digest('hex')
  const before=hash()
  assert.deepEqual(await createLanes({db}).list(),{repos:[]})
  const api=createLanes({db,skip:()=>false,ttl:60000})
  // 第二次刷新先等到同一轮扫描结束，列表随后才读结果
  const refresh=api.refresh()
  await Promise.resolve()
  const [,,{repos}]=await Promise.all([refresh,api.refresh(),api.list()])
  assert.equal(repos.length,1)
  const [r]=repos,[b]=r.lanes
  assert.equal(r.name,'项目')
  assert.equal(r.worktrees,2)
  assert.equal(r.merged[0].branch,'旧分支')
  assert.deepEqual([b.branch,b.ahead,b.behind,b.dirty],['中文',1,1,1])
  assert.equal(b.sessions[0].running,false)
  db.exec("INSERT INTO runs(id,thread_id,cwd,status,started_at) VALUES('r','子','w','running',1)")
  assert.equal((await api.list()).repos[0].lanes[0].sessions[0].running,true)
  assert.deepEqual((await api.files(r.id,'中文')).files,[
    {path:'新.txt',status:'R',committed:true},{path:'草稿',status:'??',committed:false}
  ])
  git('-C',tree,'mv','新.txt','再改.txt')
  assert.equal((await api.files(r.id,'中文')).files[1].path,'再改.txt')
  await assert.rejects(api.files('x','main'),{status:404})
  await assert.rejects(api.files(r.id,'--help'),{status:404})
  assert.equal(hash(),before)
  // 过期了也先给上次的，不等 git；后台扫完有变化才通知一次
  let at=Date.now(),slow=0,told=0
  const lazy=createLanes({db,skip:()=>false,ttl:1000,now:()=>at,changed:()=>told++,git:async(cwd,args)=>{
    await new Promise(ok=>setTimeout(ok,slow))
    return execFileSync('git',args,{cwd,encoding:'utf8'})
  }})
  await lazy.list()
  git('commit','--allow-empty','-m','主线又走一步')
  at+=2000;slow=100
  const t0=performance.now(),old=await lazy.list()
  assert.ok(performance.now()-t0<90)
  assert.equal(old.repos[0].lanes[0].behind,1)
  for(let i=0;i<600&&!told;i++)await new Promise(ok=>setTimeout(ok,50))
  assert.equal(told,1)
  assert.equal((await lazy.list()).repos[0].lanes[0].behind,2)

  // 重开后先给上次扫好的，不等 git；后台再补新的
  const file=path.join(tmp,'lanes.json')
  const reopen=()=>createLanes({db,file,skip:()=>false,changed:()=>told++,git:async(cwd,args)=>{
    await new Promise(ok=>setTimeout(ok,slow))
    return execFileSync('git',args,{cwd,encoding:'utf8'})
  }})
  slow=0;await reopen().list()
  for(let i=0;i<100&&!(fs.existsSync(file)&&fs.readFileSync(file,'utf8').endsWith(']'));i++)await new Promise(ok=>setTimeout(ok,20))
  git('commit','--allow-empty','-m','关着的时候又走一步')
  slow=100;told=0
  const again=reopen(),t1=performance.now()
  assert.equal((await again.list()).repos[0].lanes[0].behind,2)
  assert.ok(performance.now()-t1<90)
  for(let i=0;i<600&&!told;i++)await new Promise(ok=>setTimeout(ok,50))
  assert.equal((await again.list()).repos[0].lanes[0].behind,3)
  fs.writeFileSync(file,'{坏的');slow=0
  assert.equal((await reopen().list()).repos[0].lanes[0].behind,3)

  // 正在运行的会话排在前八条之外
  fs.unlinkSync(path.join(tree,'草稿'))
  git('-C',tree,'reset','--hard','main')
  git('commit','--allow-empty','-m','主线继续')
  for(let i=0;i<8;i++)session('新'+i,tree)
  db.prepare("UPDATE threads SET updated_at=? WHERE id='子'").run(Date.now()-60000)
  await api.refresh()
  const active=(await api.list()).repos[0].lanes.find(b=>b.branch==='中文')
  assert.equal(active?.sessionCount,9)
  assert.equal(active.sessions.length,8)
})
