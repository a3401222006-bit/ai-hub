import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {readFileSync,realpathSync} from 'node:fs'
import {stat,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const exec=promisify(execFile)
const key=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p)
const inside=(dir,p)=>p===dir||p.startsWith(dir.endsWith(path.sep)?dir:dir+path.sep)
const ref=b=>'refs/heads/'+b
const missing=()=>Object.assign(Error('找不到仓库或分支'),{status:404})
const EMPTY='4b825dc642cb6eb9a060e54bf8d69288fbee4904' // Git 里「什么都没有」的固定编号
const alone=e=>{if(e.code!==1)throw e;return ''} // 两条分支没有共同的起点（比如单独放网页的 gh-pages）
async function read(cwd,args){
  const {stdout}=await exec('git',['-c','core.quotepath=off','-c','core.fsmonitor=false',...args],{
    cwd,windowsHide:true,timeout:5000,maxBuffer:32*1024*1024,
    env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k))),GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1'}
  })
  return stdout
}

function changes(raw,committed){
  const parts=raw.split('\0'),out=[]
  for(let i=0;i<parts.length-1;){
    const token=parts[i++],status=committed?token[0]:token.slice(0,2).trim()
    let file=committed?parts[i++]:token.slice(3)
    if(/[RC]/.test(status)){
      const other=parts[i++]
      if(committed)file=other
    }
    out.push({path:file,status,committed})
  }
  return out
}

export const mainBranch=(heads,origin,first)=>heads.get(origin)??heads.get('main')??heads.get('master')??heads.get(first)
// Mac 的临时文件夹是个链接，两种写法都要认
const temps=[os.tmpdir(),realpathSync(os.tmpdir())].map(key)
export function createLanes({db,file,worktrees,now=Date.now,ttl=15000,days=7,git=read,changed,
  skip=p=>temps.some(d=>inside(d,key(p)))}){
  const rows=db.prepare("SELECT t.id threadId,t.title,n.provider,n.cwd,t.updated_at updatedAt,"+
    " EXISTS(SELECT 1 FROM runs r WHERE r.thread_id=t.id AND r.status='running') running"+
    " FROM natives n JOIN threads t ON t.id=n.thread_id WHERE t.archived=0 AND n.machine=?"+
    " AND n.cwd IS NOT NULL AND t.updated_at>=? ORDER BY t.updated_at DESC,n.id=t.current_ref DESC,n.rowid")
  const sessions=()=>rows.all(os.hostname(),now()-days*86400000).filter(r=>r.cwd&&!skip(r.cwd))
  const queue=[]
  let active=0,cache=null,expires=0,pending,last=new Map(),forks=new Map()
  async function run(cwd,...args){
    if(active<4)active++
    else await new Promise(resolve=>queue.push(resolve))
    try{return await git(cwd,args)}
    finally{
      if(queue.length)queue.shift()()
      else active--
    }
  }
  const status=p=>run(p,'status','--porcelain','-z','--ignore-submodules=all')
  const common=p=>run(p,'rev-parse','--path-format=absolute','--git-common-dir').then(s=>key(s.trimEnd()))
  async function inspect(dir,cwd){
    const trees=(await run(cwd,'worktree','list','--porcelain','-z')).split('\0\0').filter(Boolean).map(block=>{
      const fields=block.split('\0')
      return {path:fields[0].slice(9),branch:fields.find(s=>s.startsWith('branch refs/heads/'))?.slice(18)}
    })
    const root=trees[0].path,id=createHash('sha256').update(dir).digest('hex').slice(0,16)
    const refs=await run(cwd,'for-each-ref','--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(subject)%00%(symref)','refs/heads','refs/remotes/origin/HEAD')
    const heads=new Map()
    let origin
    for(const line of refs.trimEnd().split('\n')){
      const [name,head,time,subject,target]=line.split('\0')
      if(name==='refs/remotes/origin/HEAD')origin=target.replace(/^refs\/remotes\/origin\//,'')
      else if(name.startsWith('refs/heads/')){
        const branch=name.slice(11)
        heads.set(branch,{branch,path:trees.find(w=>w.branch===branch)?.path??null,head,subject,at:Number(time)*1000,dirty:0})
      }
    }
    const main=mainBranch(heads,origin,trees[0].branch)
    const removed=worktrees?.recent(root,heads)??[]
    if(!main||heads.size<2&&!removed.length)return
    main.tag=(await run(cwd,'tag','--points-at',ref(main.branch))).split('\n')[0]||null
    const rest=[]
    await Promise.all([...heads.values()].map(async b=>{
      if(b.path)try{b.dirty=changes(await status(b.path),false).length}catch(e){
        if(await stat(b.path).catch(()=>null))throw e
        b.dirty=null
      }
      if(b===main)return
      const pair=[ref(main.branch),ref(b.branch)]
      // 两头的提交没变，岔开多少就不会变，不用再问一遍
      const same=dir+main.head+b.head
      let fork=forks.get(same)
      if(!fork){
        const [counts,base]=await Promise.all([run(cwd,'rev-list','--left-right','--count',pair.join('...'),'--'),run(cwd,'merge-base',...pair).catch(alone)])
        const [behind,ahead]=counts.trim().split(/\s+/).map(Number),forkHash=base.trim()
        fork={ahead,behind,forkHash,forkAt:forkHash?Number(await run(cwd,'show','-s','--format=%ct',forkHash,'--'))*1000:0}
        if(forks.size>=500)forks.clear()
        forks.set(same,fork)
      }
      rest.push({...b,...fork})
    }))
    return {id,removed,name:path.basename(root),root,main,worktrees:trees.length,branches:heads.size,
      rest:rest.sort((a,b)=>b.at-a.at||(a.branch<b.branch?-1:1)),trees,cwd,dir}
  }

  const newest=r=>Math.max(r.main.at,r.rest[0]?.at??0)
  async function scan(){
    const dirs=new Map(),repos=new Map()
    for(const {cwd} of sessions()){
      const p=worktrees?.treeOf(cwd)?.root??cwd
      dirs.set(key(p),p)
    }
    await Promise.all([...dirs.values()].map(async cwd=>{
      try{
        if(!(await stat(cwd)).isDirectory())return
        const dir=await common(cwd)
        if(!repos.has(dir))repos.set(dir,inspect(dir,cwd).catch(()=>null))
      }catch{} // 会话目录可能已经搬走
    }))
    return (await Promise.all(repos.values())).filter(Boolean).sort((a,b)=>newest(b)-newest(a)||(a.id<b.id?-1:1))
  }

  let saved=''
  async function list(force=false){
    if(!cache&&file)try{ // 刚打开：先给上次关掉前扫好的，后面照常重扫
      saved=readFileSync(file,'utf8')
      const old=JSON.parse(saved)
      if(Array.isArray(old)&&old.every(r=>r.id&&r.main&&r.rest&&r.trees))cache=old
    }catch{}
    if(now()>=expires){
      const old=cache
      pending??=scan().then(result=>{
        cache=result
        expires=now()+ttl
        const text=JSON.stringify(result)
        if(file&&text!==saved)writeFile(file,saved=text).catch(()=>{})
        if(old&&!force&&JSON.stringify(result)!==JSON.stringify(old))changed?.()
      }).finally(()=>{pending=null})
      // 有上次的就先给上次的，扫完有变化再通知界面；一次都没扫过才等
      if(old&&!force)pending.catch(()=>{})
      else await pending
    }
    const roots=cache.flatMap(r=>r.trees.map(w=>({dir:key(w.path),items:new Map()})))
      .sort((a,b)=>b.dir.length-a.dir.length)
    for(const {cwd,running,...s} of sessions()){
      const p=key(cwd),items=roots.find(w=>inside(w.dir,p))?.items
      if(items&&!items.has(s.threadId))items.set(s.threadId,{...s,running:!!running})
    }
    function attach(b,limit=8){
      const items=b.path&&roots.find(w=>w.dir===key(b.path))?.items
      return {...b,sessionCount:items?.size??0,sessions:items?[...items.values()].slice(0,limit):[]}
    }
    last=new Map(cache.map(r=>[r.id,r]))
    const repos=cache.map(({cwd,dir,trees,rest,main,...info})=>{
      const lanes=[],merged=[]
      for(const branch of rest){
        const b=attach(branch,Infinity)
        // 刚合完、主线还没往前走的仍算在用；落后了又没新东西的就是旧分支
        const using=b.behind?b.sessions.some(s=>s.running):b.sessionCount
        b.sessions=b.sessions.slice(0,8)
        if(!b.ahead&&b.dirty===0&&!using)merged.push({branch:b.branch,path:b.path,head:b.head,at:b.at,behind:b.behind,
          pick:!b.path&&b.behind>0&&!/^(?:(?:main|master|dev|develop|development|next|staging|stage|test|release|prod|production)$|release\/)/i.test(b.branch)})
        else lanes.push(b)
      }
      return {...info,main:attach(main),lanes,merged}
    })
    return {repos}
  }

  async function files(repoId,branch){
    const repo=last.get(repoId)
    const b=repo&&[repo.main,...repo.rest].find(x=>x.branch===branch)
    if(!b)throw missing()
    const {cwd,main}=repo
    if(await common(cwd).catch(()=>null)!==repo.dir)throw missing()
    await run(cwd,'show-ref','--verify','--quiet',ref(branch)).catch(()=>{throw missing()})
    const base=(await run(cwd,'merge-base',ref(main.branch),ref(branch)).catch(alone)).trim()||EMPTY
    const raw=await run(cwd,'diff','--no-ext-diff','--no-textconv','--name-status','-z','-M',base,ref(branch),'--')
    const files=changes(raw,true)
    if(b.path&&(await run(b.path,'symbolic-ref','-q','HEAD').catch(()=>'')).trim()===ref(branch))
      files.push(...changes(await status(b.path),false))
    return {files:files.slice(0,200),more:Math.max(0,files.length-200)}
  }
  async function refresh(){
    await pending
    expires=0
    await list(true)
    changed?.()
  }
  return {list,files,refresh,repo:id=>last.get(id)}
}
