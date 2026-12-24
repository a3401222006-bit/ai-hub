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
const noSnapshot=why=>new HubError(409,'no_snapshot',`存不了改动前的快照：${why}。继续的话，这一轮改了什么就不能一键撤回。`)

export function folderKey(dir){
  const real=fs.realpathSync.native(dir)
  return process.platform==='win32'?real.toLowerCase():real
}
const stat=f=>{try{return fs.lstatSync(f)}catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e}}
const zlist=s=>s.split('\0').filter(Boolean)
const treeOf=ref=>ref.split('-')[0]
const fold=s=>process.platform==='win32'?s.toLowerCase():s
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
export class Snapshots{
  constructor(root,home=os.homedir()){this.root=root;this.home=home}
  git(cwd,args,input='',index){
    const dir=path.join(this.root,createHash('sha1').update(folderKey(cwd)).digest('hex')+'.git')
    const env={...process.env}
    for(const k of Object.keys(env))if(/^GIT_/i.test(k))delete env[k]
    Object.assign(env,{GIT_DIR:dir,GIT_WORK_TREE:cwd,GIT_LITERAL_PATHSPECS:'1',GIT_TERMINAL_PROMPT:'0',...index&&{GIT_INDEX_FILE:index}})
    return new Promise((resolve,reject)=>{
      const p=spawn('git',['-c','core.autocrlf=false','-c','core.longpaths=true','-c','core.fsmonitor=false','-c','gc.auto=0','-c','core.precomposeunicode=false','-c','core.hooksPath='+path.join(dir,'none'),...args],{cwd,env,windowsHide:true})
      const out=[],err=[]
      const timer=setTimeout(()=>{p.kill();reject(noSnapshot('文件太多，一分钟内没存完'))},60000)
      p.stdout.on('data',d=>out.push(d));p.stderr.on('data',d=>err.push(d))
      p.stdin.on('error',()=>{})
      p.on('error',()=>{clearTimeout(timer);reject(noSnapshot('没找到 git'))})
      p.on('close',code=>{
        clearTimeout(timer)
        code?reject(Object.assign(new Error(Buffer.concat(err).toString().slice(0,500)),{git:true})):resolve(Buffer.concat(out).toString())
      })
      p.stdin.end(input)
    }).catch(e=>{throw e.git?noSnapshot(e.message.trim().split('\n').at(-1)):e})
  }
  async init(cwd){
    const dir=path.join(this.root,createHash('sha1').update(folderKey(cwd)).digest('hex')+'.git')
    if(!fs.existsSync(path.join(dir,'HEAD'))){
      fs.mkdirSync(dir,{recursive:true})
      await this.git(cwd,['init','-q'])
    }
    fs.mkdirSync(path.join(dir,'info'),{recursive:true})
    // 原样保存字节：不做换行转换，也不跑 LFS 之类的过滤器
    fs.writeFileSync(path.join(dir,'info','attributes'),'* -text !eol -filter -ident !working-tree-encoding\n')
    fs.writeFileSync(path.join(dir,'info','exclude'),'node_modules/\n.venv/\n__pycache__/\n')
    return dir
  }
  async take(cwd){return (await this.scan(cwd)).ref}
  async scan(cwd){
    const key=folderKey(cwd)
    if(key===folderKey(this.home)||path.dirname(key)===key)throw noSnapshot('这是家目录或整个盘，范围太大')
    const dir=await this.init(cwd)
    const empty=path.join(dir,'empty-index')
    for(const x of ['index.lock','empty-index','empty-index.lock'])fs.rmSync(path.join(dir,x),{force:true}) // 上次中途被杀留下的
    // 用空索引列，拿到的才是磁盘上现在的样子（真实大小写、现在的忽略规则）
    const [fresh,hidden,known]=(await Promise.all([
      this.git(cwd,['ls-files','-o','-z','--exclude-standard'],'',empty),
      this.git(cwd,['ls-files','-o','-i','-z','--exclude-standard','--directory'],'',empty),
      this.git(cwd,['ls-files','-c','-z'])
    ])).map(zlist)
    const real=onDisk(cwd),want=new Set(fresh.filter(f=>!f.endsWith('/')&&real(f))) // 以 / 结尾的是内嵌的别的 git 仓库，跳过
    const now=new Set(want)
    for(const f of known)if(real(f))want.add(f) // 存过的文件后来被忽略也接着存，不然会被当成删除
    if(want.size>MAX_FILES)throw noSnapshot(`文件太多（${want.size} 个）`)
    let bytes=0
    for(const f of want)bytes+=stat(path.join(cwd,f))?.size??0
    if(bytes>MAX_BYTES)throw noSnapshot('文件太大（超过 1 GB）')
    const gone=known.filter(f=>!want.has(f))
    if(gone.length)await this.git(cwd,['update-index','--force-remove','-z','--stdin'],gone.join('\0')+'\0')
    if(want.size)await this.git(cwd,['update-index','--add','--remove','-z','--stdin'],[...want].join('\0')+'\0')
    const ref=(await this.git(cwd,['write-tree'])).trim()+'-'+randomUUID().slice(0,8) // 同样的内容每次也各有编号，清单不混
    // 记下当时就在、但没进快照的东西（被忽略的、内嵌仓库、链接里的）：撤回时不许删
    const outside=[...hidden,...fresh.filter(f=>f.endsWith('/')||!now.has(f))]
    if(outside.length)this.outside(dir,ref,outside)
    return {ref,outside:[...outside,...[...want].filter(f=>!now.has(f))]}
  }
  outside(dir,ref,list){
    const f=path.join(dir,'outside',ref+'.json')
    if(!list)try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch{return []}
    fs.mkdirSync(path.dirname(f),{recursive:true})
    fs.writeFileSync(f,JSON.stringify(list))
  }
  async diff(cwd,a,b){
    const parts=(await this.git(cwd,['diff-tree','-r','-z','--no-renames','--name-status',treeOf(a),treeOf(b)])).split('\0'),list=[]
    for(let i=0;i+1<parts.length;i+=2)list.push({status:parts[i]==='T'?'M':parts[i],path:parts[i+1]})
    return list
  }
  async undo(cwd,before,after,force){
    const {ref:now,outside}=await this.scan(cwd) // 撤回前的状态也留底
    const dir=await this.init(cwd),at=f=>path.join(cwd,f)
    const all=await this.diff(cwd,before,after)
    // 改动前就在的、现在被忽略的，都不删
    const safe=[...this.outside(dir,before),...outside].map(fold),files=new Set(safe),dirs=safe.filter(f=>f.endsWith('/'))
    const keep=f=>files.has(fold(f))||dirs.some(d=>fold(f).startsWith(d))
    const kept=all.filter(f=>f.status==='A'&&keep(f.path)).map(f=>f.path),skip=new Set(kept)
    const changes=all.filter(f=>!skip.has(f.path))
    const added=new Set(changes.filter(f=>f.status==='A').map(f=>fold(f.path)))
    const later=new Set((await this.diff(cwd,after,now)).map(f=>f.path))
    const clash=changes.filter(f=>later.has(f.path)||f.status==='D'&&!added.has(fold(f.path))&&stat(at(f.path))?.isFile()).map(f=>f.path)
    if(clash.length&&!force)throw new HubError(409,'changed_since','这些文件在那一轮之后又被改过，撤回会把后来的改动也盖掉。',clash)
    const fail=(why,files)=>new HubError(409,'undo_failed','没撤回，文件都保持原样：'+why,files)
    const linked=f=>{for(let d=path.posix.dirname(f);d!=='.';d=path.posix.dirname(d))if(stat(at(d))?.isSymbolicLink())return d}
    for(const {path:f} of changes)if(linked(f))throw fail(`「${linked(f)}」现在是指向别处的链接，撤回会改到这个文件夹外面。`,[f])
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
        for(const f of back)if(!stat(path.join(hold,'new',f))){file=f;throw new Error('旧内容没取出来')}
      }
      // 从这里到结束都不等别的事，中间不会被总管自己的其他操作插进来
      for({path:file} of changes){
        if(linked(file))throw new Error('所在的文件夹刚被换成了指向别处的链接')
        const s=stat(at(file))
        if(!s||s.isDirectory())continue
        const to=path.join(hold,String(moved.length))
        fs.renameSync(at(file),to)
        moved.push([at(file),to])
      }
      file=null
      for(const {path:f} of changes.filter(f=>f.status==='A'))
        for(let d=path.dirname(at(f));d.length>cwd.length;d=path.dirname(d))try{fs.rmdirSync(d);removed.push(d)}catch{break} // 只删空文件夹
      for(file of back){
        if(linked(file))throw new Error('所在的文件夹刚被换成了指向别处的链接')
        for(const d of file.split('/').slice(0,-1).map((_,i,l)=>l.slice(0,i+1).join('/')))if(!stat(at(d))){fs.mkdirSync(at(d));made.push(at(d))}
        if(stat(at(file)))throw new Error('原来的位置被别的东西占着')
        const from=path.join(hold,'new',file)
        fs.renameSync(from,at(file))
        placed.push([at(file),from])
      }
    }catch(e){
      const why=(file?`「${file}」`:'')+(['EPERM','EBUSY','EACCES'].includes(e.code)?'正被别的程序占着，关掉再试。':e.message)
      const stuck=[],step=fn=>{try{fn()}catch(x){stuck.push(x.message)}} // 一个放不回去不耽误别的
      for(const [to,from] of placed.reverse())step(()=>fs.renameSync(to,from))
      for(const d of made.reverse())step(()=>fs.rmdirSync(d))
      for(const d of removed.reverse())step(()=>{if(!stat(d))fs.mkdirSync(d)})
      for(const [from,to] of moved.reverse())step(()=>{if(stat(from))throw new Error(from+' 被占着');fs.renameSync(to,from)})
      if(stuck.length)throw new HubError(500,'undo_failed',`撤回到一半出错，也没能全部放回去（${stuck[0]}）。没放回的文件都还在：${hold}`)
      try{fs.rmSync(hold,{recursive:true,force:true})}catch{}
      throw fail(why,file?[file]:undefined)
    }finally{fs.rmSync(index,{force:true})}
    try{fs.rmSync(hold,{recursive:true,force:true,maxRetries:3})}catch{}
    return {restored:changes.length,kept}
  }
}
