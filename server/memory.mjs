// 记忆和规则：把三家开工前会读的全局规则、项目规则和记忆集中在一页里看清、改得动。
// 只碰现查名单里的文件，别的一律不给读写。
import {fullName} from './files.mjs'
import fs from 'node:fs/promises'
import {constants} from 'node:fs'
import {treeOf} from './worktrees.mjs'
import path from 'node:path'
import os from 'node:os'
import {createHash,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {HubError} from './snapshot.mjs'
import {mask} from './mask.mjs'
import {same,relative,hash,decode,encodeGBK,overwrite} from './files.mjs'

const runGit=promisify(execFile)
const MAX_BYTES=1024*1024
const MAX_IMPORT_DEPTH=5
const MAX_IMPORTS=30
const MAX_PROJECTS=40
const MAX_BACKUPS=20
const MAX_SEARCH=50
const WIN=process.platform==='win32'
const PROVIDER_ORDER=['claude','codex','antigravity']
const PROJECT_FILES=[
  ['CLAUDE.md','claude'],
  ['CLAUDE.local.md','claude'],
  ['AGENTS.md','codex'],
  ['GEMINI.md','antigravity'],
  ['.claude/CLAUDE.md','claude'],
]
const PROJECT_FILE_MAP=new Map(PROJECT_FILES)
const GLOBAL_FILES=[
  ['.claude','CLAUDE.md','claude'],
  ['.codex','AGENTS.md','codex'],
  ['.gemini','GEMINI.md','antigravity'],
]

const bad=m=>new HubError(400,'bad_request',m)
const denied=(m='这个文件被换成了链接或不在允许的目录里，不能打开。')=>new HubError(403,'outside',m)
const notFound=(m='没找到这份记忆或规则。')=>new HubError(404,'not_found',m)
const normKey=p=>{const r=path.resolve(p);return WIN?r.toLowerCase():r}
const pathId=p=>createHash('sha256').update(normKey(p)).digest('hex')
const inside=(base,target)=>{
  const b=WIN?base.toLowerCase():base,t=WIN?target.toLowerCase():target
  return t===b||t.startsWith(b.endsWith(path.sep)?b:b+path.sep)
}
const projectName=p=>p?path.win32.basename(p.replace(/[\\/]+$/,''))||p:''
const encodeClaudeProj=dir=>dir.replace(/[^a-zA-Z0-9]/g,'-')
const stat=f=>fs.lstat(f,{bigint:true})

// 代码块（围栏和行内代码）里的 @ 不算导入，只认 .md
const FENCE_RE=/^\s*(`{3,}|~{3,})/
function closesFence(line,fence){
  const t=line.trim()
  return t.startsWith(fence)&&[...t].every(c=>c===fence[0])
}
function* outsideFences(text){
  let fence=null
  for(const line of String(text||'').split(/\r\n?|\n/)){
    if(fence){
      if(closesFence(line,fence))fence=null
      continue
    }
    const fm=FENCE_RE.exec(line)
    if(fm){fence=fm[1];continue}
    yield line
  }
}
export function extractImports(text){
  const out=[]
  for(const line of outsideFences(text)){
    const clean=line.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g,' ')
    const re=/(?<![A-Za-z0-9_.\-/\\])@([^\s<>()[\]'"`,;，。；、）]+)/g
    let m
    while((m=re.exec(clean))){
      const raw=m[1].replace(/[.,;:!?。，；：！？）)]+$/,'')
      if(!/\.md$/i.test(raw)||raw.includes('://'))continue
      out.push(raw)
    }
  }
  return out
}

// 记忆优先取 frontmatter 的 description，其次取正文第一个标题
export function parseMeta(text){
  let s=String(text||'').replace(/\r\n?/g,'\n')
  let title=null
  const fm=/^---\n([\s\S]*?)(?<=\n)---(?:\n|$)/.exec(s)
  if(fm){
    const desc=/^description[ \t]*:[ \t]*(.+)$/mi.exec(fm[1])
    if(desc){
      let v=desc[1].trim()
      if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1).trim()
      if(v)title=v
    }
    s=s.slice(fm[0].length)
  }
  if(!title){
    for(const line of outsideFences(s)){
      const h=/^#{1,6}[ \t]+(\S.*)/.exec(line)
      if(h){title=h[1].trimEnd().replace(/[ \t]+#+$/,'');break}
    }
  }
  return title?mask(title):null
}

// 中文 1 字 ≈ 1 token，英文等按 4 字符 ≈ 1 token
export function estimateContext(text){
  let chars=0,cjk=0,other=0
  for(const ch of String(text||'')){
    chars++
    if(/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/.test(ch))cjk++
    else other++
  }
  return {chars,tokens:cjk+Math.ceil(other/4)}
}

// 从已经解析好的真实根目录 baseReal 往下逐段检查，确保中间和文件本身都不是链接、无硬链接、无设备名
async function inspectInside(baseReal,relPath){
  const safeRel=relative(relPath)
  const baseInfo=await stat(baseReal)
  if(baseInfo.isSymbolicLink()||!baseInfo.isDirectory())throw denied()
  const baseCheck=await fs.realpath(baseReal)
  if(WIN?baseCheck.toLowerCase()!==baseReal.toLowerCase():baseCheck!==baseReal)throw denied()
  let cur=baseReal,info=baseInfo
  const parts=safeRel.split('/')
  for(let i=0;i<parts.length;i++){
    cur=path.join(cur,parts[i])
    info=await stat(cur)
    const leaf=i===parts.length-1
    if(info.isSymbolicLink())throw denied()
    if(leaf?!info.isFile()||info.nlink!==1n:!info.isDirectory())throw denied()
    const real=await fs.realpath(cur)
    if(!inside(baseReal,real)||(WIN?real.toLowerCase()!==cur.toLowerCase():real!==cur))throw denied()
  }
  return {full:cur,info,safeRel}
}

async function openSafe(baseReal,relPath,write){
  const {full,info}=await inspectInside(baseReal,relPath)
  const fd=await fs.open(full,(write?constants.O_RDWR:constants.O_RDONLY)|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
  try{
    const actual=await fd.stat({bigint:true})
    const again=await inspectInside(baseReal,relPath)
    if(!same(actual,info)||!same(actual,again.info))throw denied()
    return {fd,full,info:actual}
  }catch(e){await fd.close();throw e}
}

async function readSafe(baseReal,relPath){
  const {fd,full,info}=await openSafe(baseReal,relPath)
  try{
    const size=Number(info.size),truncated=size>MAX_BYTES
    const data=Buffer.alloc(Math.min(MAX_BYTES,size))
    let pos=0
    while(pos<data.length){
      const {bytesRead}=await fd.read(data,pos,data.length-pos,pos)
      if(!bytesRead)throw new HubError(409,'changed','文件刚被改过，请重新打开。')
      pos+=bytesRead
    }
    const decoded=decode(data,truncated)
    let text=null,readOnly=false,why='',encoding=null,bom=0,eol='\n',mixed=false,hasSecret=false
    if(truncated){
      readOnly=true
      why='文件超过 1 MB，仅支持查看，无法编辑。'
      if(decoded){
        const masked=mask(decoded.text)
        text=masked
        hasSecret=masked!==decoded.text
        encoding=decoded.encoding;bom=decoded.bom;eol=decoded.eol
      }
    }else if(!decoded){
      readOnly=true
      why='这不是纯文本文件，或无法识别编码，仅支持查看。'
    }else{
      encoding=decoded.encoding;bom=decoded.bom;eol=decoded.eol
      const crlf=(decoded.text.match(/\r\n/g)||[]).length,lf=(decoded.text.match(/(?<!\r)\n/g)||[]).length
      const cr=(decoded.text.match(/\r(?!\n)/g)||[]).length
      mixed=[crlf,lf,cr].filter(Boolean).length>1
      if(mixed)eol=cr>Math.max(crlf,lf)?'\r':crlf>lf?'\r\n':'\n'
      const masked=mask(decoded.text)
      hasSecret=masked!==decoded.text
      text=masked
      if(hasSecret){
        readOnly=true
        why='文件中包含疑似密钥的内容，已遮盖显示，为防误覆盖仅支持查看。'
      }
    }
    return {
      full,info,data,size,mtime:Number(info.mtimeMs),hash:hash(data),
      text,rawText:decoded?.text??null,readOnly,why,encoding,bom,eol,mixed,truncated,hasSecret
    }
  }finally{await fd.close()}
}

async function findGitRoot(dir,cache){
  const startKey=normKey(dir)
  if(cache.has(startKey))return cache.get(startKey)
  const visited=[]
  let cur=dir,found=null
  while(true){
    const k=normKey(cur)
    if(cache.has(k)){found=cache.get(k);break}
    visited.push(k)
    try{
      await fs.lstat(path.join(cur,'.git'))
      found=cur
      break
    }catch{}
    const parent=path.dirname(cur)
    if(parent===cur)break
    cur=parent
  }
  for(const k of visited)cache.set(k,found)
  return found
}

// 每个 git 仓库只跑一次只读状态查询，超时 3 秒失败当 null
async function fillGit(entries){
  const cache=new Map(),groups=new Map()
  for(const e of entries){
    e.git=null
    const root=await findGitRoot(path.dirname(e.realPath),cache)
    if(!root)continue
    const k=normKey(root)
    if(!groups.has(k))groups.set(k,{root,items:[]})
    groups.get(k).items.push(e)
  }
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
  env.GIT_TERMINAL_PROMPT='0'
  await Promise.all([...groups.values()].map(async ({root,items})=>{
    const rels=items.map(e=>path.relative(root,e.realPath).replaceAll('\\','/'))
    try{
      const {stdout}=await runGit('git',[
        '-c','core.fsmonitor=false','-c','gc.auto=0',
        'status','--porcelain','-z','--', ...rels
      ],{cwd:root,env,windowsHide:true,timeout:3000,maxBuffer:2*1024*1024})
      const dirty=new Set()
      const parts=stdout.split('\0')
      for(let i=0;i<parts.length;i++){
        const rec=parts[i]
        if(!rec||rec.length<4)continue
        const xy=rec.slice(0,2),file=rec.slice(3).replaceAll('\\','/')
        dirty.add(WIN?file.toLowerCase():file)
        if(/[RC]/.test(xy[0])||/[RC]/.test(xy[1]))i++
      }
      for(let i=0;i<items.length;i++){
        const key=WIN?rels[i].toLowerCase():rels[i]
        items[i].git={root,dirty:dirty.has(key)}
      }
    }catch{
      for(const e of items)e.git=null
    }
  }))
}

async function resolveDirAllowedLink(dir){
  try{
    const s=await fs.stat(dir)
    if(!s.isDirectory())return null
    return await fs.realpath(dir)
  }catch{return null}
}

export function memoryApi(db,{home,sourceHome=os.homedir(),emit=()=>{},lock=()=>()=>{}}={}){
  const backupRoot=path.join(home,'memory-backup')
  const P=s=>db.prepare(s)

  // 最近用过的 40 个存在的会话文件夹（origin='app'），以及全部已知文件夹（给记忆对项目名用）
  async function knownProjects(){
    const rows=P(`SELECT v.cwd, max(t.updated_at) lastAt FROM natives v JOIN threads t ON t.id=v.thread_id
      WHERE v.origin='app' AND v.cwd IS NOT NULL AND v.cwd!='' GROUP BY v.cwd ORDER BY lastAt DESC`).all()
    const recent=[],seen=new Set(),rejectedProjects=[]
    for(const r of rows){
      if(recent.length>=MAX_PROJECTS)break
      const cwd=treeOf(home,r.cwd)?.root??r.cwd
      if(!cwd||!path.isAbsolute(cwd))continue
      if(WIN&&!/^[a-z]:[\\/]/i.test(cwd))continue
      if(/[\\/]\.chatgpt-projects[\\/]/i.test(cwd))continue // ChatGPT 桌面版自己建的内部文件夹
      const key=normKey(cwd)
      if(seen.has(key))continue
      seen.add(key)
      try{
        const s=await stat(cwd)
        if(s.isSymbolicLink()){rejectedProjects.push(cwd);continue}
        if(!s.isDirectory())continue
        const real=await fs.realpath(cwd)
        if(real===path.parse(real).root)continue
        const exp=await fullName(cwd)
        if(WIN?real.toLowerCase()!==exp.toLowerCase():real!==exp){rejectedProjects.push(cwd);continue}
        recent.push({cwd,real,name:projectName(cwd)})
      }catch{}
    }
    const allByEncoded=new Map()
    for(const r of P("SELECT DISTINCT cwd FROM natives WHERE cwd IS NOT NULL AND cwd!=''").all()){
      const clean=r.cwd.replace(/[\\/]+$/,'')
      const enc=encodeClaudeProj(clean)
      allByEncoded.set(WIN?enc.toLowerCase():enc,r.cwd)
    }
    // 也从已有 Claude 会话文件路径里直接对出目录名 → cwd
    for(const r of P("SELECT DISTINCT path,cwd FROM natives WHERE provider='claude' AND cwd IS NOT NULL AND cwd!=''").all()){
      const m=/[\\/]\.claude[\\/]projects[\\/]([^\\/]+)[\\/]/i.exec(r.path||'')
      if(m)allByEncoded.set(WIN?m[1].toLowerCase():m[1],r.cwd)
    }
    return {recent,rejectedProjects,allByEncoded}
  }

  // 列出当前全部合法的记忆文件夹（允许 memory 目录和 ~/.claude 本身是链接）
  async function memoryDirs(allByEncoded){
    const claudeReal=await resolveDirAllowedLink(path.join(sourceHome,'.claude'))
    if(!claudeReal)return []
    const projectsDir=path.join(claudeReal,'projects')
    let dirents
    try{dirents=await fs.readdir(projectsDir,{withFileTypes:true})}catch{return []}
    const dirs=[]
    for(const d of dirents){
      if(!d.isDirectory()&&!d.isSymbolicLink())continue
      const encKey=WIN?d.name.toLowerCase():d.name
      const matchedCwd=allByEncoded.get(encKey)??null
      if(!matchedCwd&&/temp|scratch/i.test(d.name))continue
      const logicalMem=path.join(sourceHome,'.claude','projects',d.name,'memory')
      const memReal=await resolveDirAllowedLink(path.join(projectsDir,d.name,'memory'))
      if(!memReal)continue
      dirs.push({
        folderName:d.name,
        logicalDir:logicalMem,
        baseReal:memReal,
        cwd:matchedCwd,
        project:matchedCwd?projectName(matchedCwd):d.name
      })
    }
    return dirs
  }

  // 每次现查名单，不存库
  async function scan({withGit=true}={}){
    const homeReal=await resolveDirAllowedLink(sourceHome)
    const {recent,rejectedProjects,allByEncoded}=await knownProjects()
    const entries=[],byReal=new Map(),byId=new Map(),rejected=new Set()

    for(const badProj of rejectedProjects){
      for(const [rel] of PROJECT_FILES)rejected.add(pathId(path.join(badProj,rel)))
    }

    const addProvider=(entry,prov)=>{
      if(!entry.providers.includes(prov)){
        entry.providers.push(prov)
        entry.providers.sort((a,b)=>PROVIDER_ORDER.indexOf(a)-PROVIDER_ORDER.indexOf(b))
      }
    }

    async function tryAdd({logicalPath,baseReal,relFromBase,group,providers,name,project,cwd,importedBy}){
      const id=pathId(logicalPath)
      let read
      try{read=await readSafe(baseReal,relFromBase)}
      catch(e){
        if(e instanceof HubError&&e.status===403)rejected.add(id)
        return null
      }
      const realKey=normKey(read.full)
      const existing=byReal.get(realKey)
      if(existing){
        for(const p of providers)addProvider(existing,p)
        return {entry:existing,existed:true,read}
      }
      const textForMeta=read.text??''
      const est=estimateContext(textForMeta)
      const entry={
        id,
        group,
        providers:[...new Set(providers)].sort((a,b)=>PROVIDER_ORDER.indexOf(a)-PROVIDER_ORDER.indexOf(b)),
        name,
        title:read.text!=null?parseMeta(textForMeta):null,
        path:logicalPath,
        project:project??null,
        cwd:cwd??null,
        size:read.size,
        mtime:read.mtime,
        importedBy:importedBy??null,
        git:null,
        chars:est.chars,
        tokens:est.tokens,
        // 内部核对用，不输出给接口
        realPath:read.full,
        baseReal,
        relFromBase
      }
      entries.push(entry)
      byReal.set(realKey,entry)
      byId.set(id,entry)
      return {entry,existed:false,read}
    }

    async function expandImports(roots,scopeDir,scopeReal){
      const queue=roots.map(r=>({entry:r.entry,rawText:r.read.rawText,depth:0}))
      let added=0
      while(queue.length&&added<MAX_IMPORTS){
        const {entry:parent,rawText,depth}=queue.shift()
        if(depth>=MAX_IMPORT_DEPTH||!rawText)continue
        const refs=extractImports(rawText)
        for(const raw of refs){
          if(added>=MAX_IMPORTS)break
          let targetLogical,targetBaseLogical,targetBaseReal
          if(raw.startsWith('~/')||raw.startsWith('~\\')){
            if(!homeReal)continue
            const sub=raw.slice(2)
            targetLogical=path.resolve(sourceHome,sub)
            // 如果 ~/ 后第一段是 .claude / .codex / .gemini，允许那一层本身是链接
            const first=sub.split(/[\\/]/)[0]
            if(/^\.(claude|codex|gemini)$/i.test(first)){
              targetBaseLogical=path.join(sourceHome,first)
              targetBaseReal=await resolveDirAllowedLink(targetBaseLogical)
            }else{
              targetBaseLogical=sourceHome
              targetBaseReal=homeReal
            }
          }else{
            if(path.isAbsolute(raw)||/^[a-zA-Z]:/.test(raw)||raw.startsWith('/')||raw.startsWith('\\'))continue
            targetLogical=path.resolve(path.dirname(parent.path),raw)
            if(scopeDir&&inside(scopeDir,targetLogical)){
              targetBaseLogical=scopeDir
              targetBaseReal=scopeReal
            }else if((parent.group==='global'||scopeDir&&!inside(scopeDir,parent.path))&&homeReal&&inside(sourceHome,targetLogical)){
              const relHome=path.relative(sourceHome,targetLogical)
              const first=relHome.split(path.sep)[0]
              if(/^\.(claude|codex|gemini)$/i.test(first)){
                targetBaseLogical=path.join(sourceHome,first)
                targetBaseReal=await resolveDirAllowedLink(targetBaseLogical)
              }else{
                targetBaseLogical=sourceHome
                targetBaseReal=homeReal
              }
            }else{
              continue
            }
          }
          if(!targetBaseReal||!inside(targetBaseLogical,targetLogical))continue
          const relFromBase=path.relative(targetBaseLogical,targetLogical).replaceAll('\\','/')
          if(!relFromBase||relFromBase.startsWith('..'))continue
          const displayName=scopeDir&&inside(scopeDir,targetLogical)
            ?path.relative(scopeDir,targetLogical).replaceAll('\\','/')
            :path.basename(targetLogical)
          const res=await tryAdd({
            logicalPath:targetLogical,
            baseReal:targetBaseReal,
            relFromBase,
            group:parent.group,
            providers:parent.providers,
            name:displayName,
            project:parent.project,
            cwd:parent.cwd,
            importedBy:parent.id
          })
          if(res&&!res.existed){
            added++
            if(depth+1<MAX_IMPORT_DEPTH)queue.push({entry:res.entry,rawText:res.read.rawText,depth:depth+1})
          }
        }
      }
    }

    // 1. 全局规则
    const globalRoots=[]
    for(const [subDir,fileName,prov] of GLOBAL_FILES){
      const logicalDir=path.join(sourceHome,subDir)
      const baseReal=await resolveDirAllowedLink(logicalDir)
      if(!baseReal)continue
      const res=await tryAdd({
        logicalPath:path.join(logicalDir,fileName),
        baseReal,
        relFromBase:fileName,
        group:'global',
        providers:[prov],
        name:fileName,
        project:null,
        cwd:null,
        importedBy:null
      })
      if(res&&!res.existed&&subDir==='.claude')globalRoots.push({res,logicalDir,baseReal})
    }
    for(const {res,logicalDir,baseReal} of globalRoots){
      await expandImports([res],logicalDir,baseReal)
    }

    // 2. 项目规则
    for(const proj of recent){
      const projRoots=[]
      for(const [rel,prov] of PROJECT_FILES){
        const res=await tryAdd({
          logicalPath:path.join(proj.cwd,rel),
          baseReal:proj.real,
          relFromBase:rel,
          group:'project',
          providers:[prov],
          name:rel,
          project:proj.name,
          cwd:proj.cwd,
          importedBy:null
        })
        if(res&&!res.existed)projRoots.push(res)
      }
      if(projRoots.length)await expandImports(projRoots,proj.cwd,proj.real)
    }

    // 3. 记忆文件
    const memDirs=await memoryDirs(allByEncoded)
    for(const mdir of memDirs){
      let list
      try{list=await fs.readdir(mdir.baseReal)}catch{continue}
      const mdFiles=list.filter(f=>f.toLowerCase().endsWith('.md'))
      mdFiles.sort((a,b)=>(b.toUpperCase()==='MEMORY.MD')-(a.toUpperCase()==='MEMORY.MD')||a.localeCompare(b,'zh'))
      for(const fileName of mdFiles){
        await tryAdd({
          logicalPath:path.join(mdir.logicalDir,fileName),
          baseReal:mdir.baseReal,
          relFromBase:fileName,
          group:'memory',
          providers:['claude'],
          name:fileName,
          project:mdir.project,
          cwd:mdir.cwd,
          importedBy:null
        })
      }
    }

    if(withGit&&entries.length)await fillGit(entries)
    return {entries,byId,rejected,recent,memDirs}
  }

  const publicEntry=e=>({
    id:e.id,group:e.group,providers:e.providers,name:e.name,title:e.title,
    path:e.path,project:e.project,cwd:e.cwd,size:e.size,mtime:e.mtime,
    importedBy:e.importedBy,git:e.git,chars:e.chars,tokens:e.tokens
  })

  function checkIdFormat(id){
    if(typeof id!=='string'||!/^[0-9a-f]{64}$/.test(id))throw notFound()
  }

  async function locate(id,{withGit=true}={}){
    checkIdFormat(id)
    const state=await scan({withGit})
    const entry=state.byId.get(id)
    if(!entry){
      if(state.rejected.has(id))throw denied()
      throw notFound()
    }
    return {entry,state}
  }

  async function writeBackup(entry,rawBytes,saveMeta=false){
    const dir=path.join(backupRoot,entry.id.slice(0,16))
    await fs.mkdir(dir,{recursive:true})
    let at=Date.now()
    while(await stat(path.join(dir,at+'.md')).then(()=>true,()=>false))at++
    // 先写到临时名，写全了才算一份备份
    const half=path.join(dir,'.half-'+randomUUID())
    try{
      await fs.writeFile(half,rawBytes,{flag:'wx'})
      await fs.rename(half,path.join(dir,at+'.md'))
    }catch(e){await fs.rm(half,{force:true}).catch(()=>{});throw e}
    if(saveMeta&&entry.group==='memory'){
      const meta={
        id:entry.id,group:'memory',name:entry.name,
        logicalPath:entry.path,baseReal:entry.baseReal,relFromBase:entry.relFromBase
      }
      const tmp=path.join(dir,'.meta-'+randomUUID())
      await fs.writeFile(tmp,JSON.stringify(meta))
      await fs.rename(tmp,path.join(dir,'meta.json'))
    }
    const files=(await fs.readdir(dir))
      .filter(f=>/^\d+\.md$/.test(f))
      .map(f=>({f,at:Number(f.slice(0,-3))}))
      .sort((a,b)=>b.at-a.at)
    for(const old of files.slice(MAX_BACKUPS)){
      await fs.unlink(path.join(dir,old.f)).catch(()=>{})
    }
    return at
  }

  async function replace(entry,cur,resultBytes){
    const {fd,info}=await openSafe(entry.baseReal,entry.relFromBase,true)
    let ok=false
    try{ok=same(info,cur.info)&&await overwrite(fd,cur.data,resultBytes)}finally{await fd.close()}
    if(!ok)throw conflictError(await readSafe(entry.baseReal,entry.relFromBase))
  }

  // 改、恢复、删除一件一件来，两边同时存时后来的会看到前面的结果
  let turn=Promise.resolve()
  const serial=fn=>(...args)=>{
    const job=turn.then(()=>fn(...args))
    turn=job.catch(()=>{})
    return job
  }

  // AI 正在这个项目里干活时先别存：会和它的改动混在一起，撤回那一轮时也会一起没
  async function held(cwd,fn){
    let unlock
    try{unlock=lock(cwd)}catch(e){
      if(e.code==='folder_busy')throw new HubError(409,e.code,'AI 正在修改文件，请等它停止后再保存')
      throw e
    }
    try{return await fn()}finally{unlock()}
  }
  // 先拿到锁再留备份：没存成的也留，会把真正的旧版挤掉。规则里导入的文件可能在项目外面，不归这把锁管
  async function write(entry,cur,data){
    const put=async()=>{await writeBackup(entry,cur.data,false);await replace(entry,cur,data)}
    const root=entry.group==='project'&&entry.cwd&&await fs.realpath(entry.cwd).catch(()=>null)
    const rel=root&&path.relative(root,path.join(entry.baseReal,entry.relFromBase))
    return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)?held(root,put):put()
  }

  function conflictError(cur){
    const e=new HubError(409,'changed','这份文件刚在别处被改过，请先核对磁盘上的新版。')
    e.payload={
      error:'changed',
      message:e.message,
      hash:cur.hash,
      text:cur.text,
      size:cur.size,
      mtime:cur.mtime,
      readOnly:cur.readOnly,
      why:cur.why
    }
    return e
  }

  async function list(){
    const {entries,recent}=await scan({withGit:true})
    return [200,{
      files:entries.map(publicEntry),
      projects:recent.map(p=>({cwd:p.cwd,name:p.name}))
    }]
  }

  async function get(id){
    return view((await locate(id,{withGit:false})).entry)
  }
  async function view(entry){
    await fillGit([entry])
    const cur=await readSafe(entry.baseReal,entry.relFromBase)
    const est=estimateContext(cur.text??'')
    return [200,{
      ...publicEntry(entry),
      size:cur.size,mtime:cur.mtime,chars:est.chars,tokens:est.tokens,
      text:cur.text,hash:cur.hash,readOnly:cur.readOnly,why:cur.why
    }]
  }

  async function patch(id,body){
    if(!body||typeof body!=='object'||Array.isArray(body))throw bad('请提供要保存的内容。')
    if(typeof body.text!=='string'||!body.text.isWellFormed())throw bad('正文格式不对。')
    if(typeof body.hash!=='string'||!body.hash)throw bad('缺少版本哈希。')
    const {entry}=await locate(id,{withGit:false})
    const cur=await readSafe(entry.baseReal,entry.relFromBase)
    if(cur.readOnly)throw new HubError(403,'read_only',cur.why||'此文件仅可查看，无法修改。')
    if(cur.hash!==body.hash)throw conflictError(cur)
    const normalized=body.text.replace(/\r\n?|\n/g,cur.eol)
    const encoded=cur.encoding==='gbk'?await encodeGBK(normalized):Buffer.from(normalized,cur.encoding==='utf-8'?'utf8':'utf16le')
    if(cur.encoding==='utf-16be')encoded.swap16()
    const result=Buffer.concat([cur.data.subarray(0,cur.bom),encoded])
    if(result.length>MAX_BYTES)throw new HubError(413,'too_large','保存后超过了 1 MB，请精简后再保存。')
    await write(entry,cur,result)
    emit('memory',{})
    return await view(entry)
  }

  async function history(id,q){
    checkIdFormat(id)
    const state=await scan({withGit:false})
    const entry=state.byId.get(id)
    const dir=path.join(backupRoot,id.slice(0,16))
    if(!entry){
      if(state.rejected.has(id))throw denied()
      // 刚被删掉的记忆文件也允许查历史，但必须能核对 meta.json 属于合法记忆目录
      const ok=await deletedMemoryMeta(id,state.memDirs)
      if(!ok)throw notFound()
    }
    const wantAt=q?.get('at')
    if(wantAt){
      const at=Number(wantAt)
      if(!Number.isSafeInteger(at)||at<=0)throw bad('备份时间不对。')
      let data
      try{data=await fs.readFile(path.join(dir,at+'.md'))}catch{throw notFound('找不到这份备份。')}
      const decoded=decode(data,data.length>MAX_BYTES)
      return [200,{at,size:data.length,hash:hash(data),text:decoded?mask(decoded.text):null}]
    }
    let files=[]
    try{
      files=(await fs.readdir(dir))
        .filter(f=>/^\d+\.md$/.test(f))
        .map(f=>({f,at:Number(f.slice(0,-3))}))
        .sort((a,b)=>b.at-a.at)
        .slice(0,MAX_BACKUPS)
    }catch{}
    const items=[]
    let totalTextBytes=0
    for(const {f,at} of files){
      try{
        const data=await fs.readFile(path.join(dir,f))
        let text=null
        if(totalTextBytes+data.length<=2*1024*1024){
          const decoded=decode(data,data.length>MAX_BYTES)
          if(decoded){text=mask(decoded.text);totalTextBytes+=data.length}
        }
        items.push({at,size:data.length,hash:hash(data),text})
      }catch{}
    }
    return [200,{items}]
  }

  async function deletedMemoryMeta(id,memDirs){
    const dir=path.join(backupRoot,id.slice(0,16))
    let meta
    try{meta=JSON.parse(await fs.readFile(path.join(dir,'meta.json'),'utf8'))}catch{return null}
    if(!meta||meta.id!==id||meta.group!=='memory'||typeof meta.name!=='string'||typeof meta.logicalPath!=='string')return null
    if(!meta.name.toLowerCase().endsWith('.md'))return null
    let safeRel
    try{safeRel=relative(meta.name)}catch{return null}
    if(safeRel.includes('/'))return null
    if(pathId(meta.logicalPath)!==id)return null
    const matchedDir=memDirs.find(d=>WIN?d.baseReal.toLowerCase()===String(meta.baseReal).toLowerCase():d.baseReal===meta.baseReal)
    if(!matchedDir)return null
    if(normKey(path.join(matchedDir.logicalDir,safeRel))!==normKey(meta.logicalPath))return null
    return {
      id,group:'memory',name:safeRel,path:meta.logicalPath,
      baseReal:matchedDir.baseReal,relFromBase:safeRel,
      project:matchedDir.project,cwd:matchedDir.cwd
    }
  }

  async function restore(id,body){
    if(!body||typeof body!=='object'||Array.isArray(body))throw bad('请指定要恢复的版本。')
    const at=Number(body.at)
    if(!Number.isSafeInteger(at)||at<=0)throw bad('备份时间不对。')
    checkIdFormat(id)
    const dir=path.join(backupRoot,id.slice(0,16))
    let backupBytes
    try{backupBytes=await fs.readFile(path.join(dir,at+'.md'))}
    catch{throw notFound('找不到这份备份。')}
    if(backupBytes.length>MAX_BYTES)throw new HubError(413,'too_large','备份文件超过了 1 MB。')

    const state=await scan({withGit:false})
    const entry=state.byId.get(id)
    if(entry){
      if(typeof body.hash!=='string'||!body.hash)throw bad('缺少当前版本哈希。')
      const cur=await readSafe(entry.baseReal,entry.relFromBase)
      if(cur.readOnly)throw new HubError(403,'read_only',cur.why)
      if(cur.hash!==body.hash)throw conflictError(cur)
      await write(entry,cur,backupBytes)
      emit('memory',{})
      return await view(entry)
    }
    if(state.rejected.has(id))throw denied()
    // 文件已被删（只允许恢复记忆文件）
    const meta=await deletedMemoryMeta(id,state.memDirs)
    if(!meta)throw notFound()
    const target=path.join(meta.baseReal,meta.relFromBase)
    const tmpName='.hub-mem-'+randomUUID()
    const tempPath=path.join(meta.baseReal,tmpName)
    const handle=await fs.open(tempPath,'wx',0o600)
    let created
    try{
      created=await handle.stat({bigint:true})
      if(!same(created,(await inspectInside(meta.baseReal,tmpName)).info))throw denied()
      await handle.writeFile(backupBytes)
      await handle.close()
      try{
        await stat(target)
        throw new HubError(409,'exists','同名记忆文件已存在，无法直接撤销删除。')
      }catch(e){
        if(e.code!=='ENOENT')throw e
      }
      await fs.rename(tempPath,target)
    }finally{
      await handle.close().catch(()=>{})
      try{if(created&&same(created,(await inspectInside(meta.baseReal,tmpName)).info))await fs.unlink(tempPath)}catch{}
    }
    emit('memory',{})
    return await get(id)
  }

  async function create(body){
    if(!body||typeof body!=='object'||Array.isArray(body))throw bad('请填写新建文件的信息。')
    const text=body.text===undefined?'':body.text
    if(typeof text!=='string'||!text.isWellFormed())throw bad('初始内容格式不对。')
    const bytes=Buffer.from(text,'utf8')
    if(bytes.length>MAX_BYTES)throw new HubError(413,'too_large','内容超过了 1 MB。')

    if(body.group==='project'){
      if(typeof body.cwd!=='string'||!body.cwd.trim())throw bad('请选择项目文件夹。')
      if(typeof body.name!=='string'||!PROJECT_FILE_MAP.has(body.name))throw bad('只能新建支持的规则文件（CLAUDE.md、CLAUDE.local.md、AGENTS.md、GEMINI.md、.claude/CLAUDE.md）。')
      const state=await scan({withGit:false})
      const targetKey=normKey(body.cwd)
      const proj=state.recent.find(p=>normKey(p.cwd)===targetKey||normKey(p.real)===targetKey)
      if(!proj)throw denied('只能在 GluB 已记录的项目文件夹中新建规则文件。')
      const safeRel=relative(body.name)
      const fullTarget=path.join(proj.real,safeRel)
      if(safeRel.includes('/')){
        const subDir=path.join(proj.real,path.dirname(safeRel))
        try{
          const s=await stat(subDir)
          if(s.isSymbolicLink()||!s.isDirectory())throw denied()
        }catch(e){
          if(e.code==='ENOENT')await fs.mkdir(subDir)
          else throw e
        }
      }
      try{
        await held(proj.real,async()=>{
          const h=await fs.open(fullTarget,'wx')
          try{await h.writeFile(bytes)}finally{await h.close()}
        })
      }catch(e){
        if(e.code==='EEXIST')throw new HubError(409,'exists','这份规则文件已经存在了。')
        throw e
      }
      const id=pathId(path.join(proj.cwd,safeRel))
      emit('memory',{})
      const [,view]=await get(id)
      return [201,view]
    }

    if(body.group==='memory'){
      if(typeof body.like!=='string'||!/^[0-9a-f]{64}$/.test(body.like))throw bad('请指定同一个记忆目录里的参考文件。')
      if(typeof body.name!=='string'||!body.name.trim())throw bad('请填写记忆文件名。')
      const rawName=body.name.trim()
      const base=rawName.endsWith('.md')?rawName.slice(0,-3):rawName
      if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(base))throw bad('记忆文件名只能用小写字母、数字和短横线（-），开头不能是短横线。')
      const fileName=base+'.md'
      relative(fileName)
      const state=await scan({withGit:false})
      const ref=state.byId.get(body.like)
      if(!ref){
        if(state.rejected.has(body.like))throw denied()
        throw notFound('找不到参考的记忆文件。')
      }
      if(ref.group!=='memory')throw bad('只能在记忆文件夹里新建记忆文件。')
      const baseInfo=await stat(ref.baseReal)
      if(baseInfo.isSymbolicLink()||!baseInfo.isDirectory())throw denied()
      const fullTarget=path.join(ref.baseReal,fileName)
      try{
        const h=await fs.open(fullTarget,'wx')
        try{await h.writeFile(bytes)}finally{await h.close()}
      }catch(e){
        if(e.code==='EEXIST')throw new HubError(409,'exists','同名记忆文件已经存在了。')
        throw e
      }
      const logicalTarget=path.join(path.dirname(ref.path),fileName)
      const id=pathId(logicalTarget)
      emit('memory',{})
      const [,view]=await get(id)
      return [201,view]
    }

    throw bad('只能新建项目规则或记忆文件。')
  }

  async function remove(id,body){
    if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.hash!=='string'||!body.hash)throw bad('缺少版本哈希。')
    const {entry}=await locate(id,{withGit:false})
    if(entry.group!=='memory')throw new HubError(403,'forbidden','只能删除记忆文件，规则文件不能在这里删。')
    const cur=await readSafe(entry.baseReal,entry.relFromBase)
    if(cur.hash!==body.hash)throw conflictError(cur)
    if(cur.truncated)throw new HubError(403,'read_only','文件超过 1 MB，无法完整备份，不能在此删除。')
    const backupAt=await writeBackup(entry,cur.data,true)
    const again=await readSafe(entry.baseReal,entry.relFromBase)
    if(!same(again.info,cur.info)||again.hash!==cur.hash)throw conflictError(again)
    await fs.unlink(cur.full)
    emit('memory',{})
    return [200,{deleted:true,id,backupAt}]
  }

  async function search(q){
    const term=(q?.get('q')??'').trim()
    if(!term)return [200,{results:[]}]
    const needle=term.toLowerCase()
    const {entries}=await scan({withGit:false})
    const results=[]
    for(const entry of entries){
      if(results.length>=MAX_SEARCH)break
      let cur
      try{cur=await readSafe(entry.baseReal,entry.relFromBase)}catch{continue}
      if(cur.text==null)continue
      const lines=cur.text.split(/\r\n?|\n/)
      let hitsInFile=0
      for(let i=0;i<lines.length&&results.length<MAX_SEARCH&&hitsInFile<5;i++){
        const low=lines[i].toLowerCase()
        const idx=low.indexOf(needle)
        if(idx<0)continue
        hitsInFile++
        const start=Math.max(0,idx-50)
        const end=Math.min(lines[i].length,idx+term.length+90)
        const snippet=(start>0?'…':'')+lines[i].slice(start,end)+(end<lines[i].length?'…':'')
        results.push({
          id:entry.id,group:entry.group,name:entry.name,title:entry.title,
          project:entry.project,providers:entry.providers,
          line:i+1,snippet
        })
      }
    }
    return [200,{results}]
  }

  return {list,get,patch:serial(patch),history,restore:serial(restore),create:serial(create),remove:serial(remove),search}
}
