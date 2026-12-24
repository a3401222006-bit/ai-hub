// 改动前后的快照和撤回。用独立的 git 目录（影子仓库），不碰项目自己的 .git。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'

const MAX_FILES=20000,MAX_BYTES=1024**3
export class HubError extends Error{
  constructor(status,code,message,files){super(message);Object.assign(this,{status,code,files})}
}
const noSnapshot=why=>new HubError(409,'no_snapshot',`存不了改动前的快照：${why}。继续的话，这一轮改了什么就不能一键撤回。`)

export function folderKey(dir){
  const real=fs.realpathSync.native(dir)
  return process.platform==='win32'?real.toLowerCase():real
}
export class Snapshots{
  constructor(root,home=os.homedir()){this.root=root;this.home=home}
  git(cwd,args,input=''){
    const dir=path.join(this.root,createHash('sha1').update(folderKey(cwd)).digest('hex')+'.git')
    const env={...process.env}
    for(const k of Object.keys(env))if(/^GIT_/i.test(k))delete env[k]
    Object.assign(env,{GIT_DIR:dir,GIT_WORK_TREE:cwd,GIT_LITERAL_PATHSPECS:'1',GIT_TERMINAL_PROMPT:'0'})
    return new Promise((resolve,reject)=>{
      const p=spawn('git',['-c','core.autocrlf=false','-c','core.longpaths=true','-c','core.fsmonitor=false','-c','gc.auto=0','-c','core.hooksPath='+path.join(dir,'none'),...args],{cwd,env,windowsHide:true})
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
  async take(cwd){
    const key=folderKey(cwd)
    if(key===folderKey(this.home)||path.dirname(key)===key)throw noSnapshot('这是家目录或整个盘，范围太大')
    const dir=await this.init(cwd)
    const fresh=(await this.git(cwd,['ls-files','-o','-z','--exclude-standard'])).split('\0').filter(Boolean)
    // 以 / 结尾的是内嵌的别的 git 仓库，跳过
    const nested=fresh.filter(f=>f.endsWith('/')),files=fresh.filter(f=>!f.endsWith('/'))
    if(files.length>MAX_FILES)throw noSnapshot(`文件太多（${files.length} 个）`)
    let bytes=0
    for(const f of files)try{bytes+=fs.lstatSync(path.join(cwd,f)).size}catch{}
    if(bytes>MAX_BYTES)throw noSnapshot('文件太大（超过 1 GB）')
    if(nested.length)fs.appendFileSync(path.join(dir,'info','exclude'),nested.map(f=>'/'+f.replace(/[\\*?[\] !#]/g,'\\$&')).join('\n')+'\n')
    await this.git(cwd,['add','-A','.'])
    return (await this.git(cwd,['write-tree'])).trim()
  }
  async diff(cwd,a,b){
    const parts=(await this.git(cwd,['diff-tree','-r','-z','--no-renames','--name-status',a,b])).split('\0'),list=[]
    for(let i=0;i+1<parts.length;i+=2)list.push({status:parts[i]==='T'?'M':parts[i],path:parts[i+1]})
    return list
  }
  async undo(cwd,before,after,force){
    const now=await this.take(cwd) // 撤回前的状态也留底
    const changes=await this.diff(cwd,before,after)
    const later=new Set((await this.diff(cwd,after,now)).map(f=>f.path))
    const clash=changes.filter(f=>later.has(f.path)).map(f=>f.path)
    if(clash.length&&!force)throw new HubError(409,'changed_since','这些文件在那一轮之后又被改过，撤回会把后来的改动也盖掉。',clash)
    for(const f of changes.filter(f=>f.status==='A')){
      const file=path.join(cwd,f.path)
      fs.rmSync(file,{force:true})
      for(let d=path.dirname(file);d.length>cwd.length;d=path.dirname(d))try{fs.rmdirSync(d)}catch{break} // 只删空文件夹
    }
    const back=changes.filter(f=>f.status!=='A').map(f=>f.path)
    if(back.length)await this.git(cwd,['restore','--source='+before,'--worktree','--pathspec-from-file=-','--pathspec-file-nul'],back.join('\0'))
    return changes.length
  }
}
