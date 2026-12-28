import {open} from 'node:fs/promises'
import {strip} from './card.mjs'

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
        if(s.trim())yield JSON.parse(s)
        rest=[]
        end=i
      }
      rest.push(b.subarray(0,end))
    }
    if(!pos&&rest.length){
      const s=Buffer.concat(rest.reverse()).toString()
      if(s.trim())yield JSON.parse(s)
    }
  }finally{await f.close()}
}

const words=s=>s.replace(/\[图片\]|\s/g,'')
function content(r){
  const c=r.message?.content
  return typeof c==='string'?c:c?.filter(b=>b.type==='text').map(b=>b.text).join('')??''
}
export async function missing(file,runs){
  if(!file||!runs.length)return []
  try{
    const rows=new Map(),until=Math.min(...runs.map(r=>r.started_at))-60000
    let tail,first=Infinity
    for await(const r of backwards(file)){
      const at=typeof r.timestamp==='number'?r.timestamp:Date.parse(r.timestamp)
      if(Number.isFinite(at))first=Math.min(first,at)
      if(r.uuid){
        if(!tail&&!r.isSidechain&&['user','assistant'].includes(r.type))tail=r.uuid
        rows.set(r.uuid,{parent:r.parentUuid||r.logicalParentUuid,at,compact:r.subtype==='compact_boundary'||r.type==='compact_boundary'||r.isCompactSummary,
          text:r.type==='user'&&!r.isMeta&&!r.isSidechain?words(strip(content(r))):'',
          card:r.type==='user'&&/^【交接卡 · 补回对话】/.test(content(r).trimStart())?words(content(r)):''})
      }
      if(at<until)break
    }
    if(!tail)return []
    const users=[];let told='' // 以前补过的那几轮写在交接卡里，不用再补
    while(rows.has(tail)){
      const r=rows.get(tail)
      rows.delete(tail)
      if(r.compact){first=Math.max(first,r.at);break}
      if(r.text)users.push(r)
      told+=r.card
      tail=r.parent
    }
    return runs.filter(r=>{
      const s=words(r.text)
      return s&&r.started_at>=first&&!told.includes('用户：'+s+'你：')&&!users.some(u=>Math.abs(u.at-r.started_at)<=300000&&u.text.includes(s))
    })
  }catch{return []}
}

export async function busy(file){
  try{
    for await(const r of backwards(file)){
      if(r.isSidechain)continue
      if(r.type==='user'&&!r.isMeta)return true
      if(r.type==='assistant')return r.message?.stop_reason==='tool_use'||!!r.message?.content?.some?.(b=>b.type==='tool_use')
    }
  }catch{}
  return false
}
