import fs from 'node:fs'
import {isUtf8} from 'node:buffer'
import path from 'node:path'
import os from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {isMainThread} from 'node:worker_threads'
import {randomUUID,randomInt} from 'node:crypto'
import {HubError,folderKey} from './snapshot.mjs'
import {mainBranch} from './lanes.mjs'
import {activity} from './activity.mjs'

const exec=promisify(execFile)
const key=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p)
const inside=(p,c)=>!!c&&(key(c)===key(p)||key(c).startsWith(key(p)+path.sep))
const directory=p=>fs.statSync(p,{throwIfNoEntry:false})?.isDirectory()
const exists=p=>!!fs.lstatSync(p,{throwIfNoEntry:false})
const empty=()=>({version:1,trees:[],removed:[],checking:[]})
const cache=new Map()
function registry(home){
  const file=path.join(home,'worktrees.json')
  const stat=fs.statSync(file,{bigint:true,throwIfNoEntry:false})
  if(!stat)return empty()
  const time=stat.mtimeNs+' '+stat.size+' '+stat.ino // 同一瞬间改两次，修改时间可能不变
  if(cache.get(file)?.time===time)return cache.get(file).data
  let text
  try{text=fs.readFileSync(file,'utf8')}
  catch(e){if(cache.has(file))return cache.get(file).data;throw e} // 别的线程正在换它，不能当成坏文件挪走
  try{
    const data=JSON.parse(text)
    if(data.version!==1||!data.trees.every(t=>path.isAbsolute(t.path)&&path.isAbsolute(t.root)&&typeof t.branch==='string'&&typeof t.byApp==='boolean'&&Number.isFinite(t.createdAt))||
      !data.removed.every(r=>path.isAbsolute(r.root)&&typeof r.id==='string'&&typeof r.branch==='string'&&hash(r.head)&&Number.isFinite(r.at))||
      !data.checking.every(c=>path.isAbsolute(c.from)&&c.to.startsWith(c.from+'.checking-')&&path.dirname(c.to)===path.dirname(c.from)&&(c.root===undefined||path.isAbsolute(c.root))))throw Error()
    cache.set(file,{time,data})
    return data
  }catch{
    if(isMainThread)fs.renameSync(file,file+'.bad-'+randomUUID()) // 只由写的那个线程挪，免得挪走刚写好的
    return empty()
  }
}
export function treeOf(home,cwd){
  if(!cwd||!path.isAbsolute(cwd))return
  // 不是总管建的只在清掉以后才认，用来指回原项目
  const t=registry(home).trees.find(t=>inside(t.path,cwd)&&(t.byApp||!directory(t.path)))
  if(!t)return
  const {path:p,root,branch}=t,sub=path.join(root,path.relative(p,cwd))
  return {path:p,root,branch,home:directory(sub)?sub:root,gone:!directory(p)}
}

const hash=s=>typeof s==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s)
const ref=b=>'refs/heads/'+b
const failure=message=>new HubError(409,'tree_error',message)
const env=()=>({...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k))),
  GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1'})
async function git(cwd,...args){
  const input=args.at(-1)?.input
  if(input)args.pop()
  const slow=args[0]==='worktree'&&args[1]!=='list' // 半路杀掉会只建或只删一半
  const writes=slow||args[0]==='update-ref'
  const job=exec('git',['-c','core.longpaths=true','-c','core.hooksPath='+path.join(os.tmpdir(),randomUUID()),'-c','core.fsmonitor=false',...args],
    {cwd,env:env(),encoding:'buffer',windowsHide:true,timeout:slow?600000:15000,maxBuffer:32*1024*1024})
  job.child.stdin.on('error',()=>{})
  job.child.stdin.end(input)
  const {stdout,stderr}=await job
  if(stderr.length&&!writes||!isUtf8(stdout))throw failure('无法确认仓库状态。')
  return stdout.toString()
}
const status=p=>git(p,'status','--porcelain','-z','--untracked-files=all','--ignore-submodules=none')
const list=async p=>(await git(p,'worktree','list','--porcelain','-z')).split('\0\0').filter(Boolean).map(block=>{
  const fields=block.split('\0')
  return {path:path.resolve(fields[0].slice(9)),branch:fields.find(f=>f.startsWith('branch refs/heads/'))?.slice(18),locked:fields.some(f=>/^locked( |$)/.test(f))}
})
const lines=s=>s.split('\0').filter(Boolean)
function changedFiles(status){
  const changes=lines(status),files=[]
  for(let i=0;i<changes.length;i++){
    files.push(changes[i].slice(3))
    if(/[RC]/.test(changes[i].slice(0,2)))i++ // 改名、复制后面还跟着原名
  }
  return files
}
const reason={
  dirty:'还有未存档的改动或新文件。',hidden:'有文件被设置成跳过检查。',busy_git:'仓库中还有未完成的操作。',
  unmerged:'还有改动未合并到主线。',running:'有会话正在运行或复核。',schedule:'有定时任务使用这个文件夹。',
  main:'主文件夹和主线分支不能删除。',locked:'这个文件夹已锁定。',submodule:'里面有子模块。',
  link:'里面有链接或目录联接。',missing:'找不到文件夹或分支。',ignored:'包含 git 不会存档的文件，请先移走。',
  in_use:'有程序正在占用该文件夹，请关闭后再试。',changed:'分支或文件夹已变动，请重新确认。',git:'无法确认仓库状态，请稍后再试。'
}
const caches=new Set('node_modules .venv __pycache__ .pytest_cache .mypy_cache .ruff_cache .next .nuxt .turbo .parcel-cache .gradle'.split(' '))
const markers=['MERGE_HEAD','rebase-apply','rebase-merge','CHERRY_PICK_HEAD','REVERT_HEAD','BISECT_START','sequencer','index.lock']
async function files(p,dir,result,block){
  const [staged,changed,others]=await Promise.all([git(p,'ls-files','-v','--stage','-z'),status(p),
    git(p,'ls-files','--others','--ignored','--exclude-standard','--directory','-z')])
  const index=lines(staged)
  if(index.some(s=>/^[a-zS]/.test(s)))block('hidden')
  if(index.some(s=>/^..160000 /.test(s)))block('submodule')
  if(markers.some(f=>exists(path.join(dir,f))))block('busy_git')
  const dirty=changedFiles(changed)
  if(dirty.length)block('dirty',dirty.slice(0,20))
  const ignored=lines(others).map(f=>f.replace(/\/$/,''))
  const bad=[],links=[],allowed=new Set(),tracked=index.map(s=>s.slice(s.indexOf('\t')+1).toLowerCase()).filter(f=>[...caches].some(c=>f.includes(c+'/')))
  for(const f of ignored){
    const parts=f.split('/')
    let name='',ok=false
    for(const part of parts){
      name=name?name+'/'+part:part
      const st=fs.lstatSync(path.join(p,name))
      if(st.isSymbolicLink())break
      if(st.isDirectory()&&caches.has(part)||st.isFile()&&['Thumbs.db','.DS_Store'].includes(part)){
        if(!tracked.some(t=>t.startsWith(name.toLowerCase()+'/'))){
          allowed.add(name)
          ok=true
        }
        break
      }
    }
    if(!ok)bad.push(f)
  }
  async function walk(d,cached){
    const items=await fs.promises.readdir(path.join(p,d),{withFileTypes:true}),names=new Set(items.map(x=>x.name.toLowerCase()))
    if(['head','objects','refs'].every(x=>names.has(x)))block('submodule') // 没有 .git 的裸仓库，里面可能有只此一份的提交
    for(const item of items){
      const name=d?d+'/'+item.name:item.name
      if(name==='.git')continue
      if(item.name.toLowerCase()==='.git')block('submodule')
      else if(item.isSymbolicLink()){if(!cached)links.push(name)}
      else if(item.isDirectory())await walk(name,cached||allowed.has(name))
    }
  }
  await walk('',false)
  result.caches=[...allowed].sort()
  if(bad.length)block('ignored',bad.slice(0,20))
  if(links.length)block('link',links.slice(0,20))
}

export class Worktrees{
  constructor({home,base,chat,rename=fs.renameSync}){
    this.home=home
    this.base=base??(key(home)===key(path.join(os.homedir(),'.ai-hub'))?path.join(os.homedir(),'ai-hub-worktrees'):path.resolve(home)+'-worktrees')
    this.chat=chat
    this.rename=rename
    this.queues=new Map()
    this.cleaning=new Set()
    try{ // 不能因为登记读不了、改不回来就让总管起不来
      for(const c of this.data.checking)if(c.root)this.finish(c).catch(()=>{}) // 已经确认过、删到一半的，接着删完
      else try{this.recover(c)}catch(e){console.error('单独开的那份没能改回原名：'+c.to+' '+(e.code??''))}
    }catch(e){console.error('单独开的那份没能改回原名：'+(e.code??''))}
  }
  get data(){return registry(this.home)}
  save(change){
    const file=path.join(this.home,'worktrees.json'),tmp=file+'.'+randomUUID()
    fs.writeFileSync(tmp,JSON.stringify({...this.data,...change}),{flag:'wx'})
    for(let i=0;;i++)try{fs.renameSync(tmp,file);break}catch(e){ // 导入线程正读着时 Windows 换不掉，等一下再来
      if(i===20){fs.rmSync(tmp,{force:true});throw e}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10)
    }
    cache.delete(file)
  }
  recover({from,to}){
    if(exists(to)){
      if(exists(from))throw failure('恢复原名称失败，所有文件都在：'+to)
      try{fs.renameSync(to,from)}catch{throw failure('恢复原名称失败，所有文件都在：'+to)}
    }
    this.save({checking:this.data.checking.filter(c=>c.to!==to)})
  }
  // 记了 root 的是已经查过、正在删的：只剩一部分，不能再改回原名
  async finish({from,to,root}){
    await fs.promises.rm(to,{recursive:true,force:true,maxRetries:3})
    if(!exists(from)&&(await list(root)).some(t=>key(t.path)===key(from)))await git(root,'worktree','remove',from) // 文件夹已经不在，只去掉 git 的登记
    this.save({checking:this.data.checking.filter(c=>c.to!==to)})
  }
  treeOf(cwd){return treeOf(this.home,cwd)}
  info(cwd){
    const t=this.treeOf(cwd)
    if(t)return {branch:t.branch,root:t.root,gone:t.gone}
  }
  recent(root,heads){
    return this.data.removed.filter(r=>key(r.root)===key(root)&&r.at>=Date.now()-30*86400000&&!heads.has(r.branch)).slice(0,5)
  }
  async probe(cwd){
    try{
      if(typeof cwd!=='string'||!path.isAbsolute(cwd))throw Error()
      const root=path.resolve((await git(cwd,'rev-parse','--show-toplevel')).trimEnd())
      const head=(await git(root,'rev-parse','--verify','HEAD^{commit}')).trim()
      const sub=path.relative(root,fs.realpathSync.native(cwd)).split(path.sep).join('/')
      if(sub&&(sub.startsWith('../')||(await git(root,'cat-file','-t',head+':'+sub)).trim()!=='tree'))throw Error()
      const branch=(await git(root,'rev-parse','--symbolic-full-name','HEAD')).trim().replace(/^refs\/heads\//,'')
      const dirty=changedFiles(await status(root)).length
      return {ok:true,branch:branch==='HEAD'?null:branch,dirty,root,head,sub}
    }catch{return {ok:false,message:'请选择已有存档的项目文件夹。',branch:null,dirty:0}}
  }
  async queue(root,fn){
    const k=folderKey(root),prev=this.queues.get(k)
    const next=Promise.resolve(prev).catch(()=>{}).then(fn)
    this.queues.set(k,next)
    try{return await next}finally{if(this.queues.get(k)===next)this.queues.delete(k)}
  }

  users(p,block,real=folderKey(p)){
    const c=this.chat
    if(!c)return []
    const seen=new Map()
    const here=cwd=>{ // 从链接进来的也算；文件夹没了的按写着的路径比
      if(!seen.has(cwd)){
        let hit=inside(p,cwd)
        if(!hit)try{hit=inside(real,folderKey(cwd))}catch{}
        seen.set(cwd,hit)
      }
      return seen.get(cwd)
    }
    const rows=c.db.prepare('SELECT thread_id,provider,native_id,cwd FROM natives WHERE cwd IS NOT NULL').all().filter(n=>here(n.cwd))
    const ids=new Set(rows.map(n=>n.thread_id)),now=activity(c.db,c)
    if([...c.active.values()].some(r=>here(r.o.cwd))||
      [...ids].some(id=>c.reviews.jobs.has(id)||c.reviews.waiting.has(id))||
      now.running.some(r=>(r.members??[r.threadId]).some(id=>ids.has(id)))||
      now.asking.some(r=>r.outside&&ids.has(r.threadId)))block('running')
    if(c.db.prepare('SELECT cwd FROM schedules').all().some(r=>here(r.cwd)))block('schedule')
    return rows
  }
  // at：清理时文件夹已经挪到这里，照样按原来的登记检查
  async check({root,branch,at}){
    const result={branch,path:null,head:null,ok:false,reasons:[],caches:[]}
    function block(code,files){
      if(!result.reasons.some(r=>r.code===code))result.reasons.push({code,message:reason[code],...files&&{files}})
    }
    try{
      if(typeof branch!=='string'||!branch||branch.includes('\0'))throw Error()
      const [trees,refs,shared]=await Promise.all([list(root),
        git(root,'for-each-ref','--format=%(refname)%00%(objectname)%00%(symref)','refs/heads','refs/remotes/origin/HEAD'),
        git(root,'rev-parse','--path-format=absolute','--git-common-dir')])
      if(key(trees[0].path)!==key(root)||folderKey(root)!==key(root))throw Error()
      const heads=new Map()
      let origin
      for(const line of refs.trimEnd().split('\n')){
        const [name,head,target]=line.split('\0')
        if(name==='refs/remotes/origin/HEAD')origin=target.replace(/^refs\/remotes\/origin\//,'')
        else if(name.startsWith('refs/heads/')){
          heads.set(name.slice(11),head)
          if(target&&name===ref(branch))block('git')
        }
      }
      const main=mainBranch(new Map([...heads.keys()].map(b=>[b,b])),origin,trees[0].branch)
      result.head=heads.get(branch)??null
      if(!main||!hash(result.head))block('missing')
      const uses=trees.filter(t=>t.branch===branch)
      const tree=uses[0],p=at??tree?.path??null
      result.path=tree?.path??null
      result.main=main?ref(main):null
      result.base=heads.get(main)??null
      if(uses.length>1)block('running')
      // 变基、二分做到一半时，git 的列表里看不出它正用着哪条分支
      const common=shared.trimEnd(),linked=path.join(common,'worktrees')
      for(const d of [common,...exists(linked)?fs.readdirSync(linked).map(x=>path.join(linked,x)):[]])
        for(const f of ['rebase-merge/head-name','rebase-apply/head-name','BISECT_START']){
          const file=path.join(d,f)
          if(exists(file)&&[branch,ref(branch)].includes(fs.readFileSync(file,'utf8').trim()))block('busy_git')
        }
      if(tree===trees[0]||main===branch)block('main')
      if(tree?.locked)block('locked')
      if(p){
        if(!at&&directory(p))this.users(p,block)
        if(!directory(p)||!exists(path.join(p,'.git')))block('missing')
        else if(folderKey(p)!==key(p))block('link')
        else if(fs.lstatSync(p).isSymbolicLink()||fs.lstatSync(path.join(p,'.git')).isSymbolicLink())block('link')
        else if(tree!==trees[0]){
          const [top,own,dir,name]=(await git(p,'rev-parse','--path-format=absolute','--show-toplevel','--git-common-dir','--absolute-git-dir','--symbolic-full-name','HEAD')).split('\n')
          if(name!==ref(branch)||folderKey(top)!==folderKey(p)||folderKey(own)!==folderKey(common))throw Error()
          await files(p,dir,result,block)
        }
      }
      if(result.head&&main)try{await git(root,'merge-base','--is-ancestor',result.head,heads.get(main))}
      catch(e){if(e.code!==1||e.stderr?.length)throw e;block('unmerged')}
      result.ok=!result.reasons.length
    }catch{block('git')}
    return result
  }
  remove(item){return this.queue(item.root,()=>this.clean(item))}
  // item 是用户确认过的那份：分支、提交号、文件夹、缓存只要多出一样没确认过的就不删
  // fresh：刚建好、会话没起来，要收回。起点可能本来就不在主线里，提交号没变就不算丢东西
  async clean({root,branch,head,path:p,caches=[],fresh=false}){
    if(!hash(head)||typeof branch!=='string'||!branch||p!==null&&typeof p!=='string'||!Array.isArray(caches))throw failure(reason.changed)
    const verify=async at=>{
      const item=await this.check({root,branch,at})
      if(item.head!==head||(item.path===null)!==(p===null)||p&&key(item.path)!==key(p))throw failure(reason.changed)
      const why=item.reasons.filter(r=>!(fresh&&r.code==='unmerged'))
      if(why.length)throw failure(why.map(r=>r.message).join('\n'))
      if(item.caches.some(x=>!caches.includes(x)))throw failure(reason.changed)
      return item
    }
    const same=t=>p&&key(t.path)===key(p),entry={id:randomUUID(),root,branch,head,at:Date.now()}
    let unlock,held
    try{
      if(p&&directory(p)){
        const k=folderKey(p)
        unlock=this.chat?.lockKey(k)
        this.cleaning.add(k)
        held=k
        const rows=this.users(p,code=>{throw failure(reason[code])})
        await Promise.allSettled(rows.map(n=>(this.chat.runners[n.provider]??this.chat.byProvider?.get(n.provider))?.release?.({nativeId:n.native_id,cwd:n.cwd})))
      }
      if(p)for(const c of this.data.checking.filter(c=>!c.root&&key(c.from)===key(p)))this.recover(c)
      let last=await verify()
      if(p){
        // 整个挪到只有这里知道的名字再查一遍：查完到删完之间，别人按原路径写不进来
        const moved={from:p,to:p+'.checking-'+randomUUID()}
        this.save({checking:[...this.data.checking,moved]})
        try{this.rename(p,moved.to)}
        catch{
          this.recover(moved)
          throw new HubError(409,'in_use',reason.in_use)
        }
        try{
          last=await verify(moved.to)
          this.users(p,code=>{throw failure(reason[code])},held)
          if(await status(moved.to))throw failure(reason.dirty) // 上面走遍缓存要一会儿，最后再看一眼
          // 先登记再动手，中途断了也认得回原项目
          const known=this.data.trees.some(same)
          this.save({checking:this.data.checking.map(c=>c.to===moved.to?{...c,root}:c),trees:[...!known?[{path:p,root,branch,createdAt:entry.at,byApp:false,goneAt:entry.at}]:[],...this.data.trees.map(t=>same(t)?{...t,root,branch,goneAt:entry.at}:t)]})
        }catch(e){
          this.recover(moved)
          throw e
        }
        // 不让 git 删：里面有目录联接时它会留下半个文件夹还报成功；node 只断开联接，不碰外面
        try{await this.finish({...moved,root})}
        catch{throw failure('未能完全删除，分支仍保留，下次启动时会继续删除，剩余文件位于：'+moved.to)}
      }
      if((await list(root)).some(t=>t.branch===branch))throw failure(reason.in_use)
      if(!fresh)this.save({removed:[entry,...this.data.removed]})
      // 主线和分支都还是查的时候那样才删
      try{
        await git(root,'update-ref','--stdin',{input:(fresh?'':'verify '+last.main+' '+last.base+'\n')+'delete '+ref(branch)+' '+head+'\n'})
      }catch(e){
        if(!fresh)this.save({removed:this.data.removed.filter(r=>r.id!==entry.id)})
        throw e
      }
      if(fresh){
        this.save({trees:this.data.trees.filter(t=>!same(t))})
        return {branch,ok:true}
      }
      return {branch,ok:true,id:entry.id}
    }finally{
      if(unlock)unlock()
      if(held)this.cleaning.delete(held)
    }
  }
  async restore(id){
    const r=this.data.removed.find(r=>r.id===id)
    if(!r||typeof id!=='string')throw failure('找不到这条分支。')
    return this.queue(r.root,async()=>{
      await git(r.root,'update-ref',ref(r.branch),r.head,'0'.repeat(r.head.length))
      this.save({removed:this.data.removed.filter(x=>x.id!==id)})
      return {ok:true}
    })
  }
  async create(cwd){
    const {ok,root:source,sub,head}=await this.probe(cwd)
    if(!ok)throw failure('请选择已有存档的项目文件夹。')
    const root=(await list(source))[0].path
    return this.queue(root,async()=>{
      const name=Array.from(path.basename(root).replace(/[<>:"/\\|?*\x00-\x1f]/g,'')).slice(0,24).join('')||'project'
      const now=new Date(),date=[now.getMonth()+1,now.getDate()].map(x=>String(x).padStart(2,'0')).join('')
      fs.mkdirSync(this.base,{recursive:true})
      const refs=lines(await git(root,'for-each-ref','--format=%(refname)%00','refs/heads')).map(x=>x.trim())
      for(let i=0;i<100;i++){
        const suffix=date+'-'+randomInt(36**4).toString(36).padStart(4,'0')
        const branch='ai/'+suffix,p=path.join(this.base,name+'-'+suffix)
        if(refs.includes(ref(branch))||exists(p)||this.treeOf(p))continue
        fs.mkdirSync(p)
        try{
          await git(source,'worktree','add','-b',branch,p,head)
          const dest=path.join(p,sub)
          if(!directory(dest)||!inside(folderKey(p),folderKey(dest)))throw Error()
          this.save({trees:[{path:p,root,branch,createdAt:Date.now(),byApp:true},...this.data.trees]})
          return {cwd:dest,path:p,root,branch,head}
        }catch{
          try{
            const tree=(await list(root)).find(t=>t.branch===branch)
            if(tree&&key(tree.path)===key(p))await this.clean({root,branch,head,path:tree.path,fresh:true})
            else if(!tree){
              fs.rmdirSync(p)
              if(!refs.includes(ref(branch))&&(await git(root,'rev-parse','--verify',ref(branch))).trim()===head)await this.clean({root,branch,head,path:null,fresh:true})
            }
          }catch{}
          throw failure('创建独立副本失败，请检查文件夹和分支。')
        }
      }
      throw failure('未找到可用的名称。')
    })
  }
}
