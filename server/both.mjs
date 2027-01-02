import {open} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {strip} from './card.mjs'
import {split} from './adapters/notes.mjs'

// 正在写的最后一行可能只有半行，跳过它
const parse=s=>{try{return s.trim()?JSON.parse(s):null}catch{return null}}
// 从后往前拼完整行，再解码，免得切在汉字中间
async function* backwards(file){
  const f=await open(file)
  try{
    let pos=(await f.stat()).size,rest=[]
    const limit=Math.max(0,pos-32*1024*1024)
    while(pos>limit){
      const b=Buffer.allocUnsafe(Math.min(pos-limit,128*1024))
      pos-=b.length
      if((await f.read(b,0,b.length,pos)).bytesRead!==b.length)throw Error()
      let end=b.length
      for(let i=b.lastIndexOf(10);i>=0;i=i?b.lastIndexOf(10,i-1):-1){
        rest.push(b.subarray(i+1,end))
        const s=Buffer.concat(rest.reverse()).toString()
        const row=parse(s)
        if(row)yield row
        rest=[]
        end=i
      }
      rest.push(b.subarray(0,end))
    }
    if(!pos&&rest.length){
      const s=Buffer.concat(rest.reverse()).toString()
      const row=parse(s)
      if(row)yield row
    }
  }finally{await f.close()}
}

const words=s=>s.replace(/\[图片\]|\s/g,'')
function content(r){
  const c=r.message?.content
  return typeof c==='string'?c:c?.filter(b=>b.type==='text').map(b=>b.text).join('')??''
}
// 补过前情的记录：总管发话时写在用户那句里，桌面版由钩子（recall.mjs）写成附件
const hooked=r=>r.type==='attachment'&&r.attachment?.type==='hook_additional_context'&&[r.attachment.content].flat().some(s=>String(s).startsWith('【交接卡 · 补回对话】'))
const when=r=>typeof r.timestamp==='number'?r.timestamp:Date.parse(r.timestamp)
const human=r=>r.type==='user'&&!r.isMeta&&!r.isSidechain&&(!r.origin||r.origin.kind==='human')
// 找出 Claude 接着聊时会不知道的几轮，新的在前。两边同时聊，文件里会分叉成几条线，而它重开时接哪条不一定：
// 有时接最后一句，有时接 last-prompt 记的那句（来回切时会过时）。所以两条都查，任何一条上缺的都算。
// since：桌面版那个进程几点开的。给了就只看它自己那条线；它还没说过话，就看它启动那一刻的文件。
export async function missing(file,runs,since=Infinity){
  if(!file||!runs.length)return []
  try{
    const rows=new Map(),until=Math.min(...runs.map(r=>r.started_at))-60000
    let tail,mark,me,first=Infinity
    for await(const r of backwards(file)){
      const at=when(r)
      if(Number.isFinite(at))first=Math.min(first,at)
      if(r.type==='last-prompt'&&(tail||since===Infinity))mark??=r.leafUuid
      if(r.uuid){
        const said=!r.isSidechain&&['user','assistant'].includes(r.type)
        if(said&&at<since)tail??=r.uuid
        if(said&&at>=since&&r.entrypoint==='claude-desktop')me??=r.uuid
        const raw=r.isSidechain?'':content(r)
        rows.set(r.uuid,{parent:r.parentUuid||r.logicalParentUuid,at,compact:r.subtype==='compact_boundary'||r.type==='compact_boundary'||r.isCompactSummary,
          text:human(r)?strip(split(raw).said):'',said:r.type==='assistant'?raw:'',hub:r.entrypoint==='sdk-cli',
          card:hooked(r)||r.type==='user'&&/^【交接卡 · 补回对话】/.test(raw.trimStart())})
      }
      if(at<until&&(tail||me))break
    }
    const walk=id=>{
      const w={ids:new Set(),users:[],told:0,first} // told：最近一次补前情的时间，那之前答完的都补过了
      let answer='',end
      while(rows.has(id)&&!w.ids.has(id)){
        const r=rows.get(id)
        w.ids.add(id)
        if(r.compact){w.first=Math.max(first,r.at);break}
        if(r.card)w.told=Math.max(w.told,r.at)
        if(r.said){answer=r.said+(answer&&'\n'+answer);end??=r.at}
        if(r.text){
          w.users.push({id,hub:r.hub,text:r.text,words:words(r.text),answer,started_at:r.at,ended_at:end??r.at})
          answer='';end=undefined
        }
        id=r.parent
      }
      return w
    }
    const lines=[tail,mark].filter(id=>rows.has(id)).map(walk),mine=me&&walk(me)
    const known=mine?[mine]:lines
    // 桌面版自己又说过几句以后，不在它线上的旧话多半是用户改掉的，不再往回捡
    const spoken=!mine||mine.users.filter(u=>u.started_at>=since).length<2?lines.flatMap(w=>w.users):[]
    const lost=(r,has)=>known.some(w=>r.started_at>=w.first&&(r.ended_at??r.started_at)>w.told&&!has(w))
    const seen=new Set(),turns=spoken.filter(u=>!u.hub&&!u.text.startsWith('<')&&!seen.has(u.id)&&seen.add(u.id)&&lost(u,w=>w.ids.has(u.id)))
    // 同一句可能连说几次，每条线上按时间最近的一对先认，一句只认一次
    for(const w of known){
      const pairs=[],used=new Set()
      w.matched=new Set()
      for(const r of runs){
        const s=words(r.text)
        if(!s||r.started_at<w.first||(r.ended_at??r.started_at)<=w.told)continue
        for(const u of w.users){
          const diff=Math.abs(u.started_at-r.started_at)
          if(diff<=300000&&u.words.includes(s))pairs.push({r,u,diff})
        }
      }
      for(const {r,u} of pairs.sort((a,b)=>a.diff-b.diff)){
        if(used.has(u)||w.matched.has(r))continue
        used.add(u)
        w.matched.add(r)
      }
    }
    return [...runs.filter(r=>words(r.text)&&lost(r,w=>w.matched.has(r))),
      ...turns.map(({text,answer,started_at,ended_at})=>({text,answer,started_at,ended_at}))].sort((a,b)=>b.started_at-a.started_at)
  }catch{return []}
}

// 最后一句是不是总管写的。在桌面版里开着的会话不能提前 --resume，会往记录里塞假的一轮
export async function ours(file){
  if(!file||!existsSync(file))return true // 总管刚开的，还没读进来
  try{
    for await(const r of backwards(file)){
      if(!r.isSidechain&&(r.type==='user'||r.type==='assistant'))return r.entrypoint==='sdk-cli'
    }
  }catch{}
  return false
}

const notified=r=>{const c=r.message?.content;return (typeof c==='string'?c:c?.[0]?.text??'').startsWith('<task-notification>')}
export async function busy(file){
  try{
    for await(const r of backwards(file)){
      if(r.isSidechain)continue
      if(r.type==='user'&&!r.isMeta&&(r.origin?.kind?r.origin.kind==='human':!notified(r)))return true
      if(r.type==='assistant'&&r.message?.model==='<synthetic>')continue
      if(r.type==='assistant')return r.message?.stop_reason==='tool_use'||!!r.message?.content?.some?.(b=>b.type==='tool_use')
    }
  }catch{}
  return false
}

// 只推进到完整行，下一次从半行开头接着读。
export async function desktopTail(file, cursor, since) {
  const fd = await open(file, 'r')
  try {
    const {size} = await fd.stat()
    if (size < cursor.offset) cursor.offset = 0
    const chunk = Buffer.alloc(65536)
    let pos = cursor.offset, parts = []
    while (pos < size) {
      const {bytesRead} = await fd.read(chunk, 0, Math.min(chunk.length, size-pos), pos)
      if (!bytesRead) break
      let start = 0
      for (let i=0; i<bytesRead; i++) {
        if (chunk[i] !== 10) continue
        cursor.offset = pos+i+1
        parts.push(chunk.subarray(start,i))
        const line = Buffer.concat(parts).toString()
        parts = []
        start = i+1
        if (!line.includes('claude-desktop')) continue
        let row
        try { row = JSON.parse(line) } catch { continue }
        if (!row.isSidechain && ['user','assistant'].includes(row.type) &&
            row.entrypoint === 'claude-desktop' && when(row) > since) return true
      }
      parts.push(Buffer.from(chunk.subarray(start,bytesRead)))
      pos += bytesRead
    }
    return false
  } finally { await fd.close() }
}
