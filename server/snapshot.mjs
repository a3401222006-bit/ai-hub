// 改动前后的快照和撤回。用独立的 git 目录（影子仓库），不碰项目自己的 .git。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'

const MAX_FILES=20000,MAX_BYTES=1024**3
export class HubError extends Error{
  constructor(status,code,message,files){super(message);Object.assign(this,{status,code,files})}
}
const noSnapshot=why=>new HubError(409,'no_snapshot',`保存改动前快照失败：${why}。如果继续，本轮改动将无法一键撤回。`)

export function folderKey(dir){
  const real=fs.realpathSync.native(dir)
  return process.platform==='win32'?real.toLowerCase():real
}
const stat=f=>{try{return fs.lstatSync(f)}catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e}}
const zlist=s=>s.split('\0').filter(Boolean)
// 一批一批量大小，中间让出事件循环（同步量一万多个文件会卡住整个后台 0.2 秒）；超过上限就不再量
async function sizeOf(cwd,files){
  const list=[...files]
  let bytes=0
  for(let i=0;i<list.length&&bytes<=MAX_BYTES;i+=128)
    await Promise.all(list.slice(i,i+128).map(f=>fs.promises.lstat(path.join(cwd,f)).then(s=>{bytes+=s.size},e=>{if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e})))
  return bytes
}
const treeOf=ref=>ref.split('-')[0]
const fold=s=>process.platform==='linux'?s:s.toLowerCase() // Windows 和 Mac 的磁盘默认不分大小写
// 只认磁盘上真实存在、大小写一致、中间不经过链接或目录联接的普通文件
function onDisk(root){
  const dirs=new Map()
  const names=d=>{
    if(!dirs.has(d)){let l=[];try{l=fs.readdirSync(path.join(root,d),{withFileTypes:true})}catch{}dirs.set(d,new Map(l.map(e=>[e.name,e])))}
    return dirs.get(d)
  }
  const good=new Map([['',true]])
  const dir=d=>{
    if(!good.has(d)){const i=d.lastIndexOf('/');good.set(d,dir(i<0?'':d.slice(0,i))&&!!names(i<0?'':d.slice(0,i)).get(d.slice(i+1))?.isDirectory())}
    return good.get(d)
  }
  return f=>{const i=f.lastIndexOf('/'),d=i<0?'':f.slice(0,i);return dir(d)&&!!names(d).get(f.slice(i+1))?.isFile()}
}
export const repoName=key=>createHash('sha1').update(key).digest('hex')+'.git'
const attributes='* -text !eol -filter -ident !working-tree-encoding\n'
const refName=/^[0-9a-f]{40}-[0-9a-f]{8}$/
async function inspect(dir,cutoff,files){
  let recent=false
  for(const name of await fs.promises.readdir(dir)){
    if(files.size%256===255)await new Promise(resolve=>setImmediate(resolve))
    const file=path.join(dir,name),s=fs.lstatSync(file)
    if(s.isSymbolicLink()||!s.isDirectory()&&(!s.isFile()||s.nlink!==1)||name.endsWith('.lock'))throw Error('仓库中有链接或正在写入的文件')
    if(s.mtimeMs>=cutoff)recent=true
    if(s.isDirectory()){
      if(await inspect(file,cutoff,files))recent=true
    }else files.set(file,s.mtimeMs)
  }
  return recent
}

function linkedParent(cwd,file){
  for(let d=path.posix.dirname(file);d!=='.';d=path.posix.dirname(d))
    if(stat(path.join(cwd,d))?.isSymbolicLink())return d
}

function offset(s,n){
  let i=0
  while(--n>0){
    i=s.indexOf('\n',i)+1
    if(!i)return s.length
  }
  return i
}

export class Snapshots{
  constructor(root,home=os.homedir()){this.root=root;this.home=home}
  git(cwd,args,input='',index,dir=path.join(this.root,repoName(folderKey(cwd))),limit=Infinity,encoding='utf8'){
    const env={...process.env}
    for(const k of Object.keys(env))if(/^(GIT_|TYPESAFE_API_KEY$)/i.test(k))delete env[k]
    Object.assign(env,{GIT_DIR:dir,GIT_WORK_TREE:cwd,GIT_LITERAL_PATHSPECS:'1',GIT_TERMINAL_PROMPT:'0',...index&&{GIT_INDEX_FILE:index}})
    return new Promise((resolve,reject)=>{
      const p=spawn('git',['-c','core.autocrlf=false','-c','core.longpaths=true','-c','core.fsmonitor=false','-c','gc.auto=0','-c','core.precomposeunicode=false','-c','core.hooksPath='+path.join(dir,'none'),...args],{cwd,env,windowsHide:true})
      const out=[],err=[]
      const timer=setTimeout(()=>{p.kill();reject(noSnapshot('文件过多，1 分钟内未保存完成'))},60000)
      let bytes=0
      p.stdout.on('data',d=>{
        if(bytes<limit)out.push(d.subarray(0,limit-bytes))
        bytes+=d.length
      });p.stderr.on('data',d=>err.push(d))
      p.stdin.on('error',()=>{})
      p.on('error',()=>{clearTimeout(timer);reject(noSnapshot('未找到 git'))})
      p.on('close',code=>{
        clearTimeout(timer)
        code!==0?reject(Object.assign(new Error(Buffer.concat(err).toString().slice(0,500)),{git:true})):resolve(Buffer.concat(out).toString(encoding))
      })
      p.stdin.end(input)
    }).catch(e=>{throw e.git?Object.assign(noSnapshot(e.message.trim().split('\n').at(-1)),{git:true}):e})
  }
  async clean(db,days,lock){
    if(!Number.isInteger(days)||days<1||days>365)return
    const cutoff=Date.now()-days*86400000,groups=new Map()
    let incomplete=false
    for(const row of db.prepare('SELECT id,cwd,ended_at,before_ref,after_ref FROM runs WHERE before_ref IS NOT NULL OR after_ref IS NOT NULL').all()){
      let key
      try{key=folderKey(row.cwd)}catch(e){
        if(e.code!=='ENOENT'){
          // 路径可能经过联接，认不全时也不能把未匹配的仓库当孤儿删掉
          incomplete=true
          continue
        }
        key=fold(path.resolve(row.cwd))
      }
      const name=repoName(key)
      if(!groups.has(name))groups.set(name,{key,rows:[]})
      groups.get(name).rows.push(row)
    }
    const root=stat(this.root)
    if(root&&!root.isDirectory())return
    const names=new Set(groups.keys())
    for(const name of root&&!incomplete?fs.readdirSync(this.root):[])if(/^[0-9a-f]{40}\.git$/.test(name))names.add(name)
    const expire=db.prepare('UPDATE runs SET before_ref=NULL,after_ref=NULL WHERE id=? AND ended_at<?')
    for(const name of names){
      const {key,rows=[]}=groups.get(name)??{}
      const unlock=lock(key,name)
      if(!unlock)continue
      try{
        const keep=new Set()
        for(const row of rows){
          if(row.ended_at!=null&&row.ended_at<cutoff)expire.run(row.id,cutoff)
          else for(const ref of [row.before_ref,row.after_ref])if(ref)keep.add(ref)
        }
        const dir=path.join(this.root,name)
        if(!stat(this.root)?.isDirectory()||!stat(dir)?.isDirectory())continue
        await this.prune(dir,keep,cutoff,days,!!key)
      }catch(e){console.error('快照清理未完成',name,e.message)}
      finally{unlock()}
    }
  }
  async prune(dir,keep,cutoff,days,owned=true){
    const files=new Map()
    const recent=await inspect(dir,cutoff,files)||fs.lstatSync(dir).mtimeMs>=cutoff
    if(!files.has(path.join(dir,'HEAD'))||!stat(path.join(dir,'objects'))?.isDirectory()||
      !stat(path.join(dir,'refs'))?.isDirectory()||files.has(path.join(dir,'commondir'))||
      files.has(path.join(dir,'objects','info','alternates')))return
    // 名字对得上还不够，只认 init 写过的影子仓库，普通 Git 仓库也跳过。
    const attrs=path.join(dir,'info','attributes')
    if(!files.has(attrs)||fs.readFileSync(attrs,'utf8')!==attributes)return
    const git=(args,input)=>this.git(dir,args,input,null,dir)
    const stale=[]
    for(const [file,time] of files){
      if(path.dirname(file)!==path.join(dir,'outside')||!file.endsWith('.json'))continue
      const ref=path.basename(file,'.json')
      if(!refName.test(ref))return
      if(time>=cutoff)keep.add(ref)
      else if(!keep.has(ref))stale.push(file)
    }
    if(!keep.size&&!recent){
      fs.rmSync(dir,{recursive:true})
      return
    }
    if(!owned)return // 对不上哪个项目（比如路径后来指到了别处），里面可能还有没到期的，等整个闲置到期再删
    const updates=[]
    for(const ref of keep){
      if(!refName.test(ref))return
      updates.push('update refs/keep/'+ref+' '+treeOf(ref))
    }
    const refs=await git(['for-each-ref','--format=%(refname)','refs/keep/'])
    for(const name of refs.trim().split('\n').filter(Boolean)){
      const ref=name.slice('refs/keep/'.length)
      if(!refName.test(ref))return
      if(!keep.has(ref)&&files.get(path.join(dir,name))<Date.now()-86400000)updates.push('delete '+name)
    }
    if(updates.length)await git(['update-ref','--stdin'],updates.join('\n')+'\n')
    // prune 也读当前索引，不用 read-tree 换掉下轮扫描要用的索引
    await git(['prune','--expire='+days+'.days.ago'])
    for(const file of stale)fs.unlinkSync(file)
  }
  async init(cwd){
    const dir=path.join(this.root,repoName(folderKey(cwd)))
    if(!fs.existsSync(path.join(dir,'HEAD'))){
      fs.mkdirSync(dir,{recursive:true})
      await this.git(cwd,['init','-q'])
    }
    fs.mkdirSync(path.join(dir,'info'),{recursive:true})
    // 原样保存字节：不做换行转换，也不跑 LFS 之类的过滤器
    fs.writeFileSync(path.join(dir,'info','attributes'),attributes)
    fs.writeFileSync(path.join(dir,'info','exclude'),'node_modules/\n.venv/\n__pycache__/\n')
    return dir
  }
  async take(cwd){return (await this.scan(cwd)).ref}
  async scan(cwd){
    const key=folderKey(cwd)
    if(key===folderKey(this.home)||path.dirname(key)===key)throw noSnapshot('这是用户主目录或整个磁盘，范围过大')
    const dir=await this.init(cwd)
    const empty=path.join(dir,'empty-index')
    for(const x of ['index.lock','empty-index','empty-index.lock'])fs.rmSync(path.join(dir,x),{force:true}) // 上次中途被杀留下的
    // 用空索引列，拿到的才是磁盘上现在的样子（真实大小写、现在的忽略规则）
    // 第四个 diff-files 只看索引里哪些文件的 stat 变了：update-index 逐个路径处理很慢（1.3 万个文件约 0.75 秒，diff-files 约 0.1 秒），
    // 所以只把「新出现的 + stat 变了的」交给它；没变的，它本来也不会改索引里的条目
    const [fresh,hidden,known,dirty]=(await Promise.all([
      this.git(cwd,['ls-files','-o','-z','--exclude-standard'],'',empty),
      this.git(cwd,['ls-files','-o','-i','-z','--exclude-standard','--directory'],'',empty),
      this.git(cwd,['ls-files','-c','-z']),
      this.git(cwd,['diff-files','-z','--name-only'])
    ])).map(zlist)
    const real=onDisk(cwd),want=new Set(fresh.filter(f=>!f.endsWith('/')&&real(f))) // 以 / 结尾的是内嵌的别的 git 仓库，跳过
    const now=new Set(want)
    for(const f of known)if(real(f))want.add(f) // 存过的文件后来被忽略也接着存，不然会被当成删除
    if(want.size>MAX_FILES)throw noSnapshot(`文件太多（${want.size} 个）`)
    if(await sizeOf(cwd,want)>MAX_BYTES)throw noSnapshot('文件太大（超过 1 GB）')
    const gone=known.filter(f=>!want.has(f))
    if(gone.length)await this.git(cwd,['update-index','--force-remove','-z','--stdin'],gone.join('\0')+'\0')
    const indexed=new Set(known),changed=new Set(dirty),touch=[...want].filter(f=>!indexed.has(f)||changed.has(f))
    if(touch.length)await this.git(cwd,['update-index','--add','--remove','-z','--stdin'],touch.join('\0')+'\0')
    const ref=(await this.git(cwd,['write-tree'])).trim()+'-'+randomUUID().slice(0,8) // 同样的内容每次也各有编号，清单不混
    // 记下当时就在、但没进快照的东西（被忽略的、内嵌仓库、链接里的）：撤回时不许删
    const outside=[...hidden,...fresh.filter(f=>f.endsWith('/')||!now.has(f))]
    this.outside(dir,ref,outside) // 撤回前的快照没有 runs 记录，空清单也留下时间戳
    return {ref,hidden,outside:[...outside,...[...want].filter(f=>!now.has(f))]}
  }
  outside(dir,ref,list){
    const f=path.join(dir,'outside',ref+'.json')
    if(!list){
      try{
        const saved=JSON.parse(fs.readFileSync(f,'utf8'))
        if(Array.isArray(saved)&&saved.every(x=>typeof x==='string'))return saved
      }catch{}
      throw new HubError(409,'undo_failed','读取快照排除清单失败，无法安全撤回。')
    }
    fs.mkdirSync(path.dirname(f),{recursive:true})
    fs.writeFileSync(f,JSON.stringify(list))
  }
  async patch(cwd,a,b){
    return this.git(cwd,['diff-tree','-r','-p','--no-renames','--no-ext-diff','--no-textconv',treeOf(a),treeOf(b)],'',null,undefined,200000)
  }
  async diff(cwd,a,b){
    const parts=(await this.git(cwd,['diff-tree','-r','-z','--no-renames','--name-status',treeOf(a),treeOf(b)])).split('\0'),list=[]
    for(let i=0;i+1<parts.length;i+=2)list.push({status:parts[i]==='T'?'M':parts[i],path:parts[i+1]})
    return list
  }
  async revertPart(cwd,before,after,file,part,back){
    const limit=4*1024*1024,at=path.join(cwd,file)
    const large=()=>new HubError(409,'cannot_undo','文件超过 4 MB，只能整个撤回。')
    const changed=()=>new HubError(409,'changed_since','刚刚又被改过，再试一次。',[file])
    const check=()=>{
      const s=linkedParent(cwd,file)?null:stat(at)
      if(!s?.isFile())throw new HubError(409,'undo_failed','只能处理没有链接的普通文件。',[file])
      if(s.size>limit)throw large()
      return s
    }
    check()
    const blob=async ref=>{
      const name=treeOf(ref)+':'+file
      if(Number(await this.git(cwd,['cat-file','-s',name]))>limit)throw large()
      return this.git(cwd,['cat-file','blob',name],'',null,undefined,limit+1,'latin1')
    }
    const old=await blob(before),next=await blob(after)
    const patch=await this.git(cwd,['diff-tree','-r','-p','-U0','--no-renames','--no-ext-diff','--no-textconv',treeOf(before),treeOf(after),'--',file],'',null,undefined,Infinity,'latin1')
    const {oldStart,oldCount,newStart,newCount}=part
    // 空区间在 Git 里指前一行，界面计数器已经走到了下一行。
    const found=Array.from(patch.matchAll(/\n@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/g)).some(([,a,b='1',c,d='1'])=>
      +b===oldCount&&+d===newCount&&+a+Number(!oldCount)===oldStart&&+c+Number(!newCount)===newStart)
    if(!found)throw new HubError(404,'not_found','未找到这段内容')
    const without=next.slice(0,offset(next,newStart))+old.slice(offset(old,oldStart),offset(old,oldStart+oldCount))+next.slice(offset(next,newStart+newCount))
    if(without.length>limit)throw large()
    const {outside}=await this.scan(cwd)
    if(outside.some(f=>fold(f)===fold(file)||f.endsWith('/')&&fold(file).startsWith(fold(f))))
      throw new HubError(409,'undo_failed','这个文件受保护，无法撤回。',[file])
    const dir=await this.init(cwd)
    const read=()=>{
      check()
      const data=fs.readFileSync(at)
      if(data.length>limit)throw large()
      return data
    }
    const ours=read(),work=fs.mkdtempSync(path.join(dir,'merge-'))
    let result
    try{
      const names=['ours','base','theirs'].map(n=>path.join(work,n))
      const data=[ours,back?without:next,back?next:without]
      names.forEach((n,i)=>fs.writeFileSync(n,data[i],'latin1'))
      result=Buffer.from(await this.git(cwd,['merge-file','-p',...names],'',null,dir,limit+1,'latin1'),'latin1')
    }catch(e){
      if(e.code!=='no_snapshot')throw e
      throw new HubError(409,'changed_since',`这段内容后来被修改过，无法单独${back?'恢复':'撤回'}。`,[file])
    }finally{fs.rmSync(work,{recursive:true,force:true})}
    if(result.length>limit)throw large()
    const mode=check().mode&0o7777
    if(!read().equals(ours))throw changed()
    if(result.equals(ours))return
    const tmp=path.join(path.dirname(at),'.ai-hub-'+randomUUID())
    const fd=fs.openSync(tmp,'wx',0o600)
    try{
      try{fs.writeFileSync(fd,result);fs.fchmodSync(fd,mode)}finally{fs.closeSync(fd)}
      if(!read().equals(ours))throw changed()
      fs.renameSync(tmp,at)
    }finally{fs.rmSync(tmp,{force:true})}
  }
  async undo(cwd,before,after,force,only){
    const {ref:now,outside,hidden}=await this.scan(cwd) // 撤回前的状态也留底
    const dir=await this.init(cwd),at=f=>path.join(cwd,f)
    const all=(await this.diff(cwd,before,after)).filter(f=>only===undefined||f.path===only)
    // 改动前就在的、现在被忽略的，都不删
    const safe=[...this.outside(dir,before),...outside].map(fold),files=new Set(safe),dirs=safe.filter(f=>f.endsWith('/'))
    const ignored=new Set(hidden.map(fold)),ignoredDirs=[...ignored].filter(f=>f.endsWith('/'))
    // 这轮结束后才独立成仓库的目录，强制撤回也跳过
    const previous=new Set(this.outside(dir,after).map(fold))
    const laterDirs=outside.map(fold).filter(d=>d.endsWith('/')&&!previous.has(d))
    const keep=({status,path})=>{
      const f=fold(path)
      if(status==='A')return files.has(f)||dirs.some(d=>f.startsWith(d))
      return ignored.has(f)||ignoredDirs.some(d=>f.startsWith(d))||laterDirs.some(d=>f.startsWith(d))
    }
    const kept=all.filter(keep).map(f=>f.path),skip=new Set(kept)
    const pending=new Set((await this.diff(cwd,before,now)).map(f=>f.path))
    const changes=all.filter(f=>!skip.has(f.path)&&(pending.has(f.path)||linkedParent(cwd,f.path)||stat(at(f.path))?.isFile()===false))
    if(!changes.length)return {restored:0,kept}
    const added=new Set(changes.filter(f=>f.status==='A').map(f=>fold(f.path)))
    const later=new Set((await this.diff(cwd,after,now)).map(f=>f.path))
    const clash=changes.filter(f=>later.has(f.path)||f.status==='D'&&!added.has(fold(f.path))&&stat(at(f.path))?.isFile()).map(f=>f.path)
    if(clash.length&&!force)throw new HubError(409,'changed_since','这些文件在那轮之后又被修改过，撤回会覆盖后续改动。',clash)
    const fail=(why,files)=>new HubError(409,'undo_failed','已取消撤回，文件保持原样：'+why,files)
    const linked=f=>linkedParent(cwd,f)
    for(const {path:f} of changes)if(linked(f))throw fail(`「${linked(f)}」当前是指向外部的链接，撤回会修改此文件夹之外的文件。`,[f])
    const scanned=new Map((await this.git(cwd,['ls-tree','-r','-z',treeOf(now)])).split('\0').filter(Boolean).map(l=>[fold(l.slice(l.indexOf('\t')+1)),l.split(/[ \t]/)[2]]))
    // 先在暂存文件夹里写好要还原的，再把要删、要盖的挪进来，最后把还原的挪出去；中途失败就倒着挪回去
    const hold=at('.ai-hub-undo-'+randomUUID().slice(0,8)),moved=[],removed=[],placed=[],made=[],back=changes.filter(f=>f.status!=='A').map(f=>f.path)
    const index=path.join(dir,'undo-index')
    let file
    try{
      fs.mkdirSync(hold)
      if(back.length){
        fs.rmSync(index,{force:true})
        await this.git(cwd,['read-tree',treeOf(before)],'',index)
        await this.git(cwd,['checkout-index','-z','--stdin','--prefix='+path.basename(hold)+'/new/'],back.join('\0')+'\0',index)
        for(const f of back)if(!stat(path.join(hold,'new',f))){file=f;throw new Error('恢复旧内容失败')}
      }
      // 从这里到结束都不等别的事，中间不会被总管自己的其他操作插进来
      for({path:file} of changes){
        if(linked(file))throw new Error('所在文件夹刚被替换为指向外部的链接')
        const s=stat(at(file))
        const id=scanned.get(fold(file))
        if(!s||s.isDirectory()){
          if(id)throw new Error('刚刚又被改过，再试一次。')
          continue
        }
        if(s.isFile()&&(id||!force)){ // 扫描之后、动手之前又被存过一次，就别盖掉
          const data=fs.readFileSync(at(file))
          if(createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')!==id)throw new Error('刚刚又被改过，再试一次。')
        }
        const to=path.join(hold,String(moved.length))
        fs.renameSync(at(file),to)
        scanned.delete(fold(file)) // 只改大小写时，同一个文件会遇到两次
        moved.push([at(file),to])
      }
      file=null
      for(const {path:f} of changes.filter(f=>f.status==='A'))
        for(let d=path.dirname(at(f));d.length>cwd.length;d=path.dirname(d))try{fs.rmdirSync(d);removed.push(d)}catch{break} // 只删空文件夹
      for(file of back){
        if(linked(file))throw new Error('所在文件夹刚被替换为指向外部的链接')
        for(const d of file.split('/').slice(0,-1).map((_,i,l)=>l.slice(0,i+1).join('/')))if(!stat(at(d))){fs.mkdirSync(at(d));made.push(at(d))}
        if(stat(at(file)))throw new Error('原位置已被其他内容占用')
        const from=path.join(hold,'new',file)
        fs.renameSync(from,at(file))
        placed.push([at(file),from])
      }
    }catch(e){
      const why=(file?`「${file}」`:'')+(['EPERM','EBUSY','EACCES'].includes(e.code)?'正被其他程序占用，请关闭后再试。':e.message)
      const stuck=[],step=fn=>{try{fn()}catch(x){stuck.push(x.message)}} // 一个放不回去不耽误别的
      for(const [to,from] of placed.reverse())step(()=>fs.renameSync(to,from))
      for(const d of made.reverse())step(()=>fs.rmdirSync(d))
      for(const d of removed.reverse())step(()=>{if(!stat(d))fs.mkdirSync(d)})
      for(const [from,to] of moved.reverse())step(()=>{if(stat(from))throw new Error(from+' 已被占用');fs.renameSync(to,from)})
      if(stuck.length)throw new HubError(500,'undo_failed',`撤回中途出错，部分文件未能恢复（${stuck[0]}）。未恢复的文件保存在：${hold}`)
      try{fs.rmSync(hold,{recursive:true,force:true})}catch{}
      throw fail(why,file?[file]:undefined)
    }finally{fs.rmSync(index,{force:true})}
    try{fs.rmSync(hold,{recursive:true,force:true,maxRetries:3})}catch{}
    return {restored:changes.length,kept}
  }
}
