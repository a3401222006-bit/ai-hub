import fs from 'node:fs/promises'
import {constants} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash,randomUUID} from 'node:crypto'
import {setImmediate as pause} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {HubError,folderKey,repoName} from './snapshot.mjs'
import {mask} from './mask.mjs'
import {widgetText} from '../web/widget-markers.js'
import {Preview,media} from './preview.mjs'
import {products} from './products.mjs'

const limit=2*1024*1024
const quiet=/^(node_modules|\.git|\.venv|__pycache__|dist|build|\.next|\.cache|target|coverage|vendor|venv)$/i
const secret=()=>new HubError(403,'private','此类文件可能包含密钥，仅支持在电脑端查看。')
const forbidden=()=>new HubError(403,'outside','这个路径不能打开。')
const missing=()=>new HubError(404,'not_found','没找到这个文件或文件夹。')
const conflict=()=>new HubError(409,'changed','文件已被修改，请重新打开后再保存。')
export const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino
const stat=f=>fs.lstat(f,{bigint:true})
const win=process.platform==='win32'
export function relative(s){
  if(typeof s!=='string'||!s||s.length>4096||!s.isWellFormed())throw forbidden()
  const parts=s.split(/[\\/]/)
  for(const part of parts){
    if(!part||/[. ]$|[\x00-\x1f<>:"|?*]|~\d/i.test(part)||
      /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part))throw forbidden()
  }
  return parts.join('/')
}
// 预览里的网页会跑脚本，这些一律不给它读：点开头的（设置、密钥多半在里面）和常见的密钥文件
const privateName=/^(\.(?!hub-blob$).*|.*\.(pem|key|p12|pfx|ppk|kdbx)|id_(rsa|dsa|ecdsa|ed25519).*|credentials?(\..*)?|secrets?(\..*)?)$/i
const hidden=file=>file.split('/').some(x=>privateName.test(x))
const nativeDir=/^\.(claude|codex|gemini|ai-hub)$/i
async function inspect(file){
  const info=await stat(file)
  if(info.isSymbolicLink()||!info.isDirectory()&&(!info.isFile()||info.nlink!==1n))throw forbidden()
  if(await fs.realpath(file)!==file)throw forbidden()
  return info
}
// Windows 的短名（RUNNER~1 这种）换成全名，只换名字、不跟着联接走
export async function fullName(dir){
  dir=path.resolve(dir)
  if(!win||!/~\d/.test(dir))return dir
  let cur=path.parse(dir).root
  for(const part of dir.slice(cur.length).split(path.sep).filter(Boolean)){
    let next=path.join(cur,part)
    if(/~\d/.test(part)){
      const real=await fs.realpath(next)
      if(path.dirname(real).toLowerCase()!==cur.toLowerCase()||(await stat(next)).isSymbolicLink())throw forbidden()
      next=real
    }
    cur=next
  }
  return cur
}
async function folder(cwd,protectedDirs){
  if(!cwd||!path.isAbsolute(cwd))throw new HubError(404,'no_folder','这个会话没有可用的文件夹。')
  if(win&&!/^[a-z]:[\\/]/i.test(cwd))throw forbidden()
  if((await stat(cwd)).isSymbolicLink())throw forbidden()
  const root=await fs.realpath(cwd)
  // 会话里的目录也可能被换成联接，不能把指向的新地方直接当作项目。
  const expected=await fullName(cwd)
  if(win?root.toLowerCase()!==expected.toLowerCase():root!==expected)throw forbidden()
  if(root===path.parse(root).root||!((await stat(root)).isDirectory()))throw forbidden()
  const blocked=await Promise.all(protectedDirs.map(async d=>(await fullName(d).catch(()=>path.resolve(d))).toLowerCase()))
  // ChatGPT 的「项目」就放在 .codex 下面，那里是用户自己的文件夹；其余原厂文件夹不开。
  const parts=root.split(path.sep),own=parts.findIndex(x=>/^\.chatgpt-projects$/i.test(x))
  if(parts.some((x,i)=>nativeDir.test(x)&&!(i===own-1&&parts.length>own+1)))throw forbidden()
  const base=await stat(root)
  async function check(file=''){
    let full=root,info=await inspect(root)
    if(!same(info,base))throw forbidden()
    for(const part of file?relative(file).split('/'):[]){
      full=path.join(full,part)
      if(nativeDir.test(part)||blocked.includes(full.toLowerCase()))throw forbidden()
      info=await inspect(full)
    }
    if(blocked.some(d=>full.toLowerCase()===d||full.toLowerCase().startsWith(d+path.sep)))throw forbidden()
    return {full,info}
  }
  // 打开之后再看一遍，核对手里拿到的文件和磁盘上的文件是不是同一个。
  async function open(file,write){
    const {full,info}=await check(file)
    if(!info.isFile())throw missing()
    const fd=await fs.open(full,(write?constants.O_RDWR:constants.O_RDONLY)|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    try{
      const actual=await fd.stat({bigint:true})
      if(!same(actual,info)||!same(actual,(await check(file)).info))throw forbidden()
      return {fd,full,info:actual}
    }catch(e){await fd.close();throw e}
  }
  await check()
  return {root,given:path.resolve(cwd),check,open} // given：会话里记的写法，可能带短名
}

async function list(dir,box,changed){
  const {full,info}=await box.check(dir)
  if(!info.isDirectory())throw missing()
  const entries=[]
  let truncated=false
  for await(const e of await fs.opendir(full)){
    if(entries.length===2000){truncated=true;break}
    if(e.isDirectory()||e.isFile())entries.push(e)
  }
  const files=[]
  for(let i=0;i<entries.length;i+=32){
    await Promise.all(entries.slice(i,i+32).map(async e=>{
      try{
        const file=relative(dir?dir+'/'+e.name:e.name)
        const s=await fs.lstat(path.join(full,e.name))
        if(!s.isFile()&&!s.isDirectory())return
        files.push({name:e.name,dir:s.isDirectory(),size:s.size,mtime:s.mtimeMs,changed:[...changed.get(file)??[]],quiet:quiet.test(e.name)})
      }catch{}
    }))
  }
  if(!same(info,(await box.check(dir)).info))throw forbidden()
  files.sort((a,b)=>b.dir-a.dir||a.name.localeCompare(b.name,'zh'))
  return {files,truncated}
}
async function find(box,q){
  const queue=[''],hits=[],end=performance.now()+300
  let scanned=0,truncated=false
  q=q.trim().toLowerCase()
  function matches(s){
    let i=0
    for(const c of q){
      i=s.indexOf(c,i)
      if(i<0)return false
      i+=c.length
    }
    return true
  }
  while(queue.length){
    const dir=queue.shift()
    if(performance.now()>=end){truncated=true;break}
    const start=hits.length
    try{
      const {full,info}=await box.check(dir)
      for await(const e of await fs.opendir(full)){
        if(scanned>=20000||performance.now()>=end){truncated=true;break}
        scanned++
        if(!e.isDirectory()&&!e.isFile()||e.isDirectory()&&quiet.test(e.name))continue
        let file
        try{file=relative(dir?dir+'/'+e.name:e.name)}catch{continue}
        if(e.isDirectory()&&!nativeDir.test(e.name))queue.push(file)
        const name=e.name.toLowerCase()
        const rank=name===q?0:name.includes(q)?1:matches(name)?2:matches(file.toLowerCase())?3:4
        if(rank<4)hits.push({rank,path:file,name:e.name,dir:e.isDirectory()})
      }
      if(!same(info,(await box.check(dir)).info))hits.length=start
    }catch(e){
      hits.length=start
      if(!dir)throw e
    }
    if(truncated)break
  }
  return {results:hits.sort((a,b)=>a.rank-b.rank).slice(0,50).map(({rank,...v})=>v),truncated}
}

export const hash=data=>createHash('sha256').update(data).digest('hex')
const gbk=new TextDecoder('gbk')
let table
export async function encodeGBK(text){
  if(!table){
    const map=new Map()
    for(let a=0x81;a<=0xfe;a++){
      for(let b=64;b<=254;b++){
        const c=gbk.decode(Uint8Array.of(a,b))
        if(c.length===1&&c!=='�')map.set(c,a*256+b)
      }
      if(a%8===0)await pause()
    }
    table=map
  }
  const buf=Buffer.alloc(text.length*2)
  let i=0
  for(const c of text){
    if(c.charCodeAt(0)<128)buf[i++]=c.charCodeAt(0)
    else if(c==='€')buf[i++]=128
    else if(table.has(c)){buf.writeUInt16BE(table.get(c),i);i+=2}
    else throw new HubError(400,'encoding','原 GBK 编码无法保存这些字符。')
  }
  return buf.subarray(0,i)
}
export function decode(data,truncated){
  const mark=data.subarray(0,3).toString('hex')
  const bom=mark.startsWith('fffe')||mark.startsWith('feff')?2:mark==='efbbbf'?3:0
  let encoding=bom===2?(data[0]===255?'utf-16le':'utf-16be'):'utf-8',text
  if(!bom&&data.length>=4){
    // 没有标记时，只在零字节明显集中在一侧时才按双字节文字读。
    const pairs=Math.min(512,data.length>>1)
    let even=0,odd=0
    for(let i=0;i<pairs*2;i+=2){
      if(data[i]===0)even++
      if(data[i+1]===0)odd++
    }
    if(!even&&odd>pairs/3)encoding='utf-16le'
    if(!odd&&even>pairs/3)encoding='utf-16be'
  }
  try{text=new TextDecoder(encoding,{fatal:true}).decode(data,{stream:truncated})}
  catch{
    if(bom||encoding!=='utf-8')return null
    encoding='gbk'
    try{text=new TextDecoder(encoding,{fatal:true}).decode(data,{stream:truncated})}catch{return null}
  }
  if(/[\0-\x08\x0e-\x1f]/.test(text))return null
  return {encoding,bom,text,eol:text.match(/\r\n?|\n/)?.[0]??'\n'}
}
async function read(box,file,preview){
  const {fd,info}=await box.open(file)
  try{
    const size=Number(info.size),truncated=size>limit
    const data=Buffer.alloc(Math.min(limit,size))
    let pos=0
    while(pos<data.length){
      const {bytesRead}=await fd.read(data,pos,data.length-pos,pos)
      if(!bytesRead)throw conflict()
      pos+=bytesRead
    }
    const ext=path.extname(file).toLowerCase()
    const kind=media(ext)?.[0]??(/^\.html?$/.test(ext)?'html':/^\.(md|markdown|mdx)$/.test(ext)?'markdown':
      ext==='.csv'?'csv':/^\.(jsx?|tsx?|[cm]js|json|css|py|cpp|c|h|java|go|rs|sh|ps1|sql|ya?ml|toml|m|xml|rb|php|vue|cs)$/.test(ext)?'code':'text')
    const view={path:file,kind,size,mtime:Number(info.mtimeMs),hash:hash(data),truncated,encoding:null,eol:null}
    const decoded=media(ext)&&ext!=='.svg'?null:decode(data,truncated)
    if(decoded){
      const {encoding,bom,text,eol}=decoded
      // 一份文件里两种换行混着，存的时候没法原样放回去，只给看
      const mixed=new Set(text.match(/\r\n?|\n/g)).size>1
      Object.assign(view,{encoding,bom:!!bom,text,eol,...mixed&&{mixed}})
    }else if(!media(ext))view.kind='binary'
    const rel=path.relative(box.root,os.homedir())
    const home=!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
    // 整个用户文件夹都在脚下时，不让网页跑起来
    if(preview&&!hidden(file)&&!(home&&kind==='html')&&(!decoded||kind==='html'||kind==='image')){
      view.url=await preview.url(box,file)
      if(kind==='html'){
        view.root=box.root // 「允许联网和读文件夹」按文件夹记
        view.safe=preview.isolate(box,view.url)
      }
    }
    return {view,info,data}
  }finally{await fd.close()}
}
// 在核对过的那个文件里原地写：权限和附加信息都留着，路径中途被换掉也写不到别处。写不下就把原来的放回去
// 文件面板和记忆页都走这里，一份一份写：后来的比对时就看得到前面写进去的
let writing=Promise.resolve()
export function overwrite(...args){
  const job=writing.then(()=>rewrite(...args))
  writing=job.catch(()=>{})
  return job
}
async function rewrite(fd,before,after){
  const now=Buffer.alloc(before.length+1)
  let size=0,n
  while(size<now.length&&(n=(await fd.read(now,size,now.length-size,size)).bytesRead))size+=n
  if(size!==before.length||!now.subarray(0,size).equals(before))return false
  const put=async data=>{
    for(let at=0;at<data.length;)at+=(await fd.write(data,at,data.length-at,at)).bytesWritten
    await fd.truncate(data.length)
    await fd.sync()
  }
  try{await put(after)}catch(e){await put(before);throw e}
  return true
}
async function save(chat,box,file,body){
  let unlock
  try{unlock=chat.lock(box.root)}catch(e){
    if(e.code==='folder_busy')throw new HubError(409,e.code,'AI 正在修改文件，请等它停止后再保存')
    throw e
  }
  try{
    if(typeof body.text!=='string'||!body.text.isWellFormed())throw new HubError(400,'bad_request','请填要保存的文字。')
    const {view,info,data}=await read(box,file)
    if(view.hash!==body.hash)throw conflict()
    if(view.truncated||view.mixed||view.text==null||mask(view.text)!==view.text)throw new HubError(403,'read_only','该文件过大、含有已遮盖内容、换行符不统一或非纯文本，仅支持查看。')
    const text=body.text.replace(/\r\n?|\n/g,view.eol)
    const bytes=view.encoding==='gbk'?await encodeGBK(text):Buffer.from(text,view.encoding==='utf-8'?'utf8':'utf16le')
    if(view.encoding==='utf-16be')bytes.swap16()
    const result=Buffer.concat([data.subarray(0,view.bom?view.encoding==='utf-8'?3:2:0),bytes])
    if(result.length>limit)throw new HubError(413,'too_large','保存后超过了 2 MB。')
    const {fd,info:now}=await box.open(file,true)
    try{
      if(!same(now,info)||!await overwrite(fd,data,result))throw conflict()
    }finally{await fd.close()}
    return {path:file,hash:hash(result),size:result.length}
  }finally{unlock()}
}

async function productView(full,dirs,preview){
  if(!full)throw missing()
  const file=path.basename(full)
  const scratch=path.join(os.tmpdir(),'claude')
  function check(name){
    if(win?!/^[a-z]:[\\/]/i.test(name):!name.startsWith('/')||name.startsWith('//'))throw forbidden()
    const parts=relative(name.slice(path.parse(name).root.length))
    const tmp=path.relative(scratch,name)
    const draft=!path.isAbsolute(tmp)&&!tmp.startsWith('..')&&tmp.split(path.sep).slice(1,-1).includes('scratchpad')
    if(hidden(draft?tmp.split(path.sep).join('/'):parts)||parts.split('/').includes('.hub-blob'))throw forbidden()
    const lower=name.toLowerCase()
    if(dirs.some(d=>lower===d||lower.startsWith(d+path.sep)))throw forbidden()
  }
  const targets=await Promise.all(dirs.map(d=>fs.realpath(d).catch(()=>path.resolve(d))))
  dirs=[...dirs,...targets].map(d=>path.resolve(d).toLowerCase())
  check(full)
  const real=await fs.realpath(full)
  check(real)
  const info=await stat(real)
  if(!info.isFile()||info.nlink!==1n||path.extname(real).toLowerCase()!==path.extname(file).toLowerCase())throw forbidden()
  // 单独的预览端口只认这一份文件，视频仍能按范围读。
  const box={root:'product:'+full,async open(name){
    if(name!==file)throw forbidden()
    const fd=await fs.open(real,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    try{
      const actual=await fd.stat({bigint:true})
      if(!same(actual,info)||actual.nlink!==1n||await fs.realpath(full)!==real||!same(actual,await stat(real)))throw forbidden()
      return {fd,info:actual,full:real}
    }catch(e){await fd.close();throw e}
  }}
  if(!/\.(html?|md|pdf|png|jpe?g|gif|webp|svg|mp4|webm|mp3|wav|csv|docx|xlsx|pptx|txt|json|[cm]?js|jsx|tsx?|log|py|c|h|cpp|css|ya?ml|toml)$/i.test(file))
    return {path:mask(full),kind:'binary',size:Number(info.size),readOnly:true}
  const {view}=await read(box,file,preview)
  return {...view,path:mask(full),root:mask(view.root),text:mask(view.text),readOnly:true}
}

export function panel(db,chat,home,sockets,full){
  const previews=new Preview(relative,hidden,sockets),recent=new Map(),diffs=new Map()
  const protectedDirs=[home,...['.claude/projects','.codex/sessions','.claude/codex-gpt/sessions','.gemini/antigravity/brain','.gemini/antigravity-cli/brain'].map(d=>path.join(chat.sourceHome,d))].filter(Boolean)
  return {
    stop:()=>previews.stop(),
    port:slot=>previews.port(slot),
    async handle(id,action,q,body,send,hub,guarded){
      const preview={url:(box,file,load)=>previews.url(box,file,load,hub),isolate:(box,url)=>previews.isolate(box,url)}
      try{
        const n=db.prepare('SELECT v.cwd FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=?').get(id)
        if(action==='products'||action==='product'){
          if(!n)throw missing()
          return send(200,await products(db,id,n.cwd,action,q,input,full,
            file=>productView(file,protectedDirs,preview)))
        }
        const box=await folder(n?.cwd,protectedDirs)
        if(action==='file'){
          const file=relative(body?body.path:q.get('path'))
          if(guarded&&hidden(file))throw secret()
          return send(200,body?await save(chat,box,file,body):(await read(box,file,preview)).view)
        }
        if(action==='find')return send(200,await find(box,q.get('q')??''))
        const h=history(db,chat,id,box,preview,diffs)
        if(action==='tasks')return send(200,await h.tasks())
        if(action==='diff'&&guarded&&hidden(relative(q.get('path'))))throw secret()
        if(action==='diff')return send(200,await h.diff(q.get('run'),relative(q.get('path'))))
        if(action==='changes')return send(200,{changes:await h.changes()})
        // 树上标「谁改过」用的，展开一串文件夹时不用每次重算。
        let hit=recent.get(id)
        if(!hit||performance.now()-hit.at>5000){
          hit={at:performance.now(),changes:h.changes()}
          hit.changes.catch(()=>recent.delete(id))
          recent.set(id,hit)
          if(recent.size>20)recent.delete(recent.keys().next().value)
        }
        const changes=await hit.changes
        const changed=new Map()
        for(const r of changes)for(const {path:file} of r.files){
          let prefix=''
          for(const part of file.split('/')){
            prefix=prefix?prefix+'/'+part:part
            if(!changed.has(prefix))changed.set(prefix,new Set())
            changed.get(prefix).add(r.provider)
          }
        }
        return send(200,await list(q.get('dir')||'',box,changed))
      }catch(e){
        if(e instanceof HubError)return send(e.status,{error:e.code,message:e.message})
        if(['ENOENT','ENOTDIR'].includes(e.code))return send(404,{message:missing().message})
        return send(403,{message:'这个文件打不开，请检查路径和权限。'})
      }
    }
  }
}

// 从影子仓库和工具记录里找每轮的改动和任务。
const runGit=promisify(execFile)
const absent=()=>new HubError(404,'not_found','没找到这次改动。')
const summary=s=>widgetText(s??'').trim().split(/\r?\n\s*\r?\n/,1)[0].slice(0,4096)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/<[^>]*>/g,'').replace(/(?<!\w)_|_(?!\w)|[*~#>\x60]/g,'').replace(/\s+/g,' ').trim().slice(0,160)
const rows=s=>s?s.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n'):[]
function delta(file){
  return {path:file,status:'edit',hunks:[],binary:false,truncated:false}
}
function parsePatch(d,patch,maxLines=5000){
  let h,count=0
  for(const line of patch.split('\n')){
    const header=/^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
    if(header){
      h={oldStart:+header[1],newStart:+header[2],lines:[]}
      d.hunks.push(h)
    }else if(h&&' +-'.includes(line[0])){
      if(++count>maxLines){d.truncated=true;break}
      h.lines.push([line[0],line.slice(1)])
    }else if(/^Binary files |^GIT binary patch/.test(line))d.binary=true
  }
}
function addEdit(d,oldText,newText){
  const removed=rows(oldText),added=rows(newText)
  d.hunks.push({oldStart:1,newStart:1,lines:[...removed.map(x=>['-',x]),...added.map(x=>['+',x])]})
}
function stats(d){
  let add=0,del=0
  for(const h of d.hunks)for(const [sign] of h.lines){
    if(sign==='+')add++
    if(sign==='-')del++
  }
  return {path:d.path,status:d.status,add,del}
}
// 库里只存了工具输入的开头。按原来的位置读这一行，找不到就跳过。
async function input(i){
  try{return JSON.parse(i.tool_input)}catch{}
  if(!i.truncated||!i.log||i.raw_offset==null)return
  const fd=await fs.open(i.log,'r')
  try{
    const chunks=[]
    for(let n=0;n<8*1024*1024;n+=65536){
      const buf=Buffer.alloc(65536)
      const {bytesRead}=await fd.read(buf,0,buf.length,i.raw_offset+n)
      const part=buf.subarray(0,bytesRead),end=part.indexOf(10)
      chunks.push(end<0?part:part.subarray(0,end))
      if(end>=0||bytesRead<buf.length)break
    }
    const o=JSON.parse(Buffer.concat(chunks))
    const item=o.payload?.item
    if(item)return item.changes??item.arguments
    if(Array.isArray(o.tool_calls)){
      const call=o.tool_calls[Number(i.native_key.split(':c')[1])]
      return call?.args??call?.arguments
    }
    if(o.type==='tool')return o.input // 外接 AI 的聊天记录是总管自己写的
    return o.message.content.find(b=>b.id===i.native_key)?.input
  }finally{await fd.close()}
}
function tools(map,i,x,{root,given}){
  const files=i.tool_name==='FileChange'?x.changes??x:[x]
  const entries=Array.isArray(files)?files.map(c=>[c?.path,c]):Object.entries(files)
  for(const [key,c] of entries){
    if(!c||typeof c!=='object')continue
    let file=c.file_path??c.path??key
    if(typeof file!=='string')continue
    if(path.isAbsolute(file)){
      const short=path.relative(given,file)
      file=short&&!short.startsWith('..')&&!path.isAbsolute(short)?short:path.relative(root,file)
    }
    try{file=relative(file.replace(/^(?:\.[\\/])+/,''))}catch{continue}
    const d=map.get(file)??delta(file)
    let invalid=false
    const type=c.kind?.type??c.kind??c.type
    if(i.tool_name==='Write'||['add','create','new'].includes(type))d.status='new'
    if(['delete','remove','gone'].includes(type))d.status='gone'
    const patch=c.diff??c.unified_diff??c.kind?.unified_diff
    // 清单要统计全部行，对比时再截断
    if(typeof patch==='string'&&/^@@ -\d+(?:,\d+)? \+\d+/m.test(patch))parsePatch(d,patch,Infinity)
    else if(typeof patch==='string'&&/^[+-]/m.test(patch))parsePatch(d,'@@ -1 +1 @@\n'+patch,Infinity)
    else for(const e of Array.isArray(c.edits)?c.edits:[c]){
      if(!e)continue
      const content=e.content??e.kind?.content??''
      const oldText=e.old_string??(d.status==='gone'?content:'')
      const newText=e.new_string??(d.status==='gone'?'':content)
      if(typeof oldText==='string'&&typeof newText==='string')addEdit(d,oldText,newText)
      else invalid=true
    }
    if(!invalid||d.hunks.length)map.set(file,d)
  }
}
function taskStatus(s){
  if(['completed','done'].includes(s))return 'done'
  if(['in_progress','doing','running'].includes(s))return 'doing'
  return 'todo'
}
async function tasks(db,id){
  const records=db.prepare(`SELECT i.*,v.provider,v.path log FROM items i JOIN natives v ON i.native_ref=v.id
    WHERE i.thread_id=? AND i.tool_name IN ('TodoWrite','mcp__ccd_turn__update_plan','mcp__ccd_turn__wrap_up','TaskCreate','TaskUpdate','update_plan','UpdatePlan','PlanUpdate','FunctionCallOutput','McpToolCall')
    AND coalesce(i.tool_status,'') NOT IN ('error','failed','declined') ORDER BY ord DESC LIMIT 1000`).all(id)
  const created=new Map()
  const lastId=new Map() // 删任务后也不能复用编号
  let last
  for(const i of records.reverse()){
    let x
    try{
      x=await input(i)
      if(typeof x==='string')x=JSON.parse(x)
    }catch{}
    if(!x)continue
    const at=i.created_at,provider=i.provider
    // 桌面版的清单平时只报「往前一步」「第几条做完了」，要接在上一份完整清单后面算。
    if(i.tool_name==='mcp__ccd_turn__wrap_up'){ // 收尾就是全做完了，它不会再单独勾一遍
      if(last)last={provider,at,items:last.items.map(t=>({...t,status:'done'}))}
      continue
    }
    const list=i.tool_name==='mcp__ccd_turn__update_plan'
    if(list&&!x.items&&last){
      const items=last.items.map(t=>({...t}))
      if(x.advance){
        const now=items.find(t=>t.status==='doing')
        if(now)now.status='done'
        const next=items.find(t=>t.status==='todo')
        if(next)next.status='doing'
      }
      for(const n of Array.isArray(x.done)?x.done:[])if(items[n-1])items[n-1].status='done'
      if(items[x.start-1]){
        for(const t of items)if(t.status==='doing')t.status='todo'
        items[x.start-1].status='doing'
      }
      last={provider,at,items}
      continue
    }
    const plan=x.todos??x.plan??x.arguments?.plan??(list?x.items:i.tool_name==='UpdatePlan'?x.steps:null)
    if(Array.isArray(plan)){
      last={provider,at,items:plan.map(p=>({text:p?.content??p?.step??p?.text,status:taskStatus(p?.status)})).filter(p=>typeof p.text==='string')}
    }else if(i.tool_name==='TaskCreate'||i.tool_name==='TaskUpdate'){
      if(!created.has(i.native_ref))created.set(i.native_ref,new Map())
      const set=created.get(i.native_ref)
      const prev=lastId.get(i.native_ref)??0
      const key=String(x.taskId??x.id??i.tool_output?.match(/#(\d+)/)?.[1]??prev+1)
      if(Number.isSafeInteger(Number(key))&&Number(key)>prev)lastId.set(i.native_ref,Number(key))
      const text=x.subject??set.get(key)?.text
      if(x.status==='deleted')set.delete(key)
      else if(text)set.set(key,{text,status:x.status?taskStatus(x.status):set.get(key)?.status??'todo'})
      last={provider,at,items:[...set.values()]}
    }
  }
  return last??{provider:null,at:null,items:[]}
}

function history(db,chat,id,box,preview,diffs){
  const P=sql=>db.prepare(sql)
  const git=(args,limit)=>chat.snaps.git(box.root,['--no-replace-objects',...args],'',null,undefined,limit)
  const diffArgs=['diff-tree','-r','--no-renames','--no-ext-diff','--no-textconv']
  function rounds(){
    const runs=P('SELECT * FROM runs WHERE thread_id=? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 30').all(id)
      .filter(r=>[box.root,box.given].some(d=>path.resolve(r.cwd)===d||process.platform==='win32'&&path.resolve(r.cwd).toLowerCase()===d.toLowerCase()))
    const turns=P(`SELECT t.id,v.provider,t.started_at at,t.ended_at endedAt,
      (SELECT text FROM items WHERE thread_id=v.thread_id AND turn_id=t.id AND kind='message' AND author=v.provider ORDER BY ord DESC LIMIT 1) answer
      FROM turns t JOIN natives v ON v.id=t.native_ref WHERE v.thread_id=?
      ORDER BY t.started_at DESC,t.rowid DESC LIMIT 30`).all(id)
    // 旧会话没有轮次编号，用相邻两次提问划出一轮。
    const loose=P(`SELECT i.id,i.native_ref,i.ord,i.created_at at,v.provider FROM items i
      JOIN natives v ON v.id=i.native_ref WHERE i.thread_id=? AND i.turn_id IS NULL
      AND i.kind='message' AND i.author='user' ORDER BY i.ord DESC LIMIT 30`).all(id)
    const ranges=new Map()
    for(const item of loose){
      const end=P("SELECT min(ord) last FROM items WHERE native_ref=? AND ord>? AND kind='message' AND author='user'").get(item.native_ref,item.ord).last??Number.MAX_SAFE_INTEGER
      const range=[item.native_ref,item.ord,end]
      const answer=P("SELECT text FROM items WHERE native_ref=? AND ord>? AND ord<? AND kind='message' AND author=? ORDER BY ord DESC LIMIT 1").get(...range,item.provider)?.text
      ranges.set(item.id,range)
      turns.push({...item,endedAt:null,answer})
    }
    const all=runs.map(r=>({runId:r.id,provider:r.provider,at:r.started_at,endedAt:r.ended_at,summary:summary(r.answer),
      files:[],canUndo:false,undone:!!r.undone_at,source:r.before_ref&&r.after_ref?'snapshot':'tools',r}))
    for(const t of turns){
      const match=all.find(a=>a.r&&a.provider===t.provider&&!a.turn&&t.at!=null&&t.at>=a.at&&t.at<=a.endedAt)
      if(match){match.turn=t.id;match.summary=summary(t.answer)||match.summary}
      else all.push({runId:t.id,turn:t.id,provider:t.provider,at:t.at,endedAt:t.endedAt,summary:summary(t.answer),files:[],canUndo:false,undone:false,source:'tools'})
    }
    for(const a of all)a.range=ranges.get(a.turn)
    return all.sort((a,b)=>b.at-a.at).slice(0,30)
  }
  const remember=(key,files)=>{
    if(diffs.size>=2000)diffs.delete(diffs.keys().next().value)
    diffs.set(key,files.map(f=>({...f})))
  }
  // brief：只要文件名和行数，不要逐行内容
  async function load(a,brief){
    if(a.source==='snapshot'&&brief&&diffs.has('gone:'+a.runId))a.source='tools' // 找过了，快照已经没了
    if(a.source==='snapshot'){
      const refs=[a.r.before_ref,a.r.after_ref]
      if(!refs.every(v=>/^[a-f0-9]{40}-[a-f0-9]{8}$/.test(v)))throw absent()
      a.trees=refs.map(v=>v.slice(0,40))
      const key=a.trees.join(':')
      if(!diffs.has(key)){
        let raw
        try{raw=(await git([...diffArgs,'--raw','--numstat','-z',...a.trees])).split('\0')}catch(e){
          if(!e.git)throw e // 超时、没装 git 照样报
          diffs.set('gone:'+a.runId,[])
          a.source='tools' // 快照被删或坏了：别让一轮拖垮整页，改从操作记录还原
          delete a.trees
          return load(a,brief)
        }
        const states=new Map()
        let i=0
        while(raw[i]?.startsWith(':')){
          const status=raw[i++].slice(-1)
          states.set(raw[i++],status==='A'?'new':status==='D'?'gone':'edit')
        }
        for(;i<raw.length&&raw[i];i++){
          const [add,del,file]=raw[i].split('\t')
          try{relative(file)}catch{continue}
          a.files.push({path:file,status:states.get(file),add:Number(add)||0,del:Number(del)||0})
        }
        remember(key,a.files)
      }
      a.files=diffs.get(key).map(f=>({...f}))
      a.canUndo=!!a.files.length&&!a.undone
    }else{
      a.note='从操作记录还原，可能不全'
      a.details=new Map()
      if(a.turn){
        const where=a.range?'i.native_ref=? AND i.ord>? AND i.ord<? AND i.turn_id IS NULL':'i.turn_id=?'
        const records=P(`SELECT i.*,v.path log FROM items i JOIN natives v ON i.native_ref=v.id
          WHERE i.thread_id=? AND ${where} AND i.tool_name IN ('Edit','MultiEdit','Write','FileChange')
          AND coalesce(i.tool_status,'') NOT IN ('failed','error','declined') ORDER BY ord`).all(id,...a.range??[a.turn])
        // 记录没变，数出来的行数就不会变；长的参数要回原始记录里读，别每次都读
        const key=JSON.stringify([box.root,a.turn,...records.map(i=>[i.id,i.tool_status,i.truncated,i.tool_input?.length])])
        if(brief&&diffs.has(key)){
          a.files=diffs.get(key).map(f=>({...f}))
          return marked(a)
        }
        let whole=true
        for(const i of records){
          try{
            const x=await input(i)
            if(x)tools(a.details,i,x,box)
          }catch{whole=false}
        }
        a.files=[...a.details.values()].map(stats)
        if(whole)remember(key,a.files)
      }
    }
    return marked(a)
  }
  function marked(a){
    const reverted=new Set(P("SELECT path FROM reverts WHERE run_id=? AND part='' AND back_at IS NULL").all(a.runId).map(x=>x.path))
    for(const f of a.files)if(reverted.has(f.path))f.reverted=true
    return a
  }
  async function changes(){
    const result=[]
    const all=rounds()
    for(let i=0;i<all.length;i+=3){
      const group=await Promise.all(all.slice(i,i+3).map(a=>load(a,true)))
      for(const {r,turn,range,trees,details,...row} of group)result.push(row)
    }
    return result
  }
  async function diff(run,file){
    const a=rounds().find(x=>x.runId===run)
    if(!a)throw absent()
    await load(a)
    const change=a.files.find(x=>x.path===file)
    if(!change)throw absent()
    if(a.details){
      const d=a.details.get(file)
      let left=5000
      for(const h of d.hunks){
        if(h.lines.length>left){d.truncated=true;h.lines.length=left}
        left-=h.lines.length
      }
      d.hunks=d.hunks.filter(h=>h.lines.length)
      return {...d,reverted:!!change.reverted,parts:[],canRevert:false}
    }
    const parts=P("SELECT part FROM reverts WHERE run_id=? AND path=? AND part!='' AND back_at IS NULL ORDER BY at").all(run,file).map(x=>JSON.parse(x.part))
    const d={...delta(file),status:change.status,reverted:!!change.reverted,parts,canRevert:a.canUndo}
    const max=4*1024*1024
    const patch=await git([...diffArgs,'-p',...a.trees,'--',file],max)
    d.truncated=Buffer.byteLength(patch)>=max
    parsePatch(d,patch)
    if(media(path.extname(file).toLowerCase())?.[0]==='image'&&!hidden(file)){
      d.binary=true
      d.hunks=[]
      const repo=path.join(chat.snaps.root,repoName(folderKey(box.root)))
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
      for(const [side,tree] of [['before',a.trees[0]],['after',a.trees[1]]]){
        if(side==='before'&&d.status==='new'||side==='after'&&d.status==='gone')continue
        d[side]=await preview.url(box,'.hub-blob/'+run+'/'+side+'/'+file,async()=>{
          const {stdout}=await runGit('git',['--git-dir='+repo,'--no-replace-objects','cat-file','blob',tree+':'+file],
            {env,windowsHide:true,encoding:'buffer',maxBuffer:64*1024*1024,timeout:15000})
          return stdout
        })
      }
    }
    return d
  }
  return {changes,diff,tasks:()=>tasks(db,id)}
}
