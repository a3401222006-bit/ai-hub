import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'

export function fileOf(home,provider,nativeId){
  if(!/^[a-z][a-z0-9-]{1,23}$/.test(provider)||!/^[\w-]+$/.test(nativeId))throw new Error('会话编号无效')
  return path.join(home,'talks',provider,nativeId+'.jsonl')
}
export function create(home,provider,{cwd}){
  const id=randomUUID(),file=fileOf(home,provider,id)
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,JSON.stringify({type:'meta',v:1,provider,cwd,at:Date.now()})+'\n',{flag:'wx'})
  return id
}
export function append(home,provider,nativeId,...rows){
  if(rows.length)fs.appendFileSync(fileOf(home,provider,nativeId),rows.map(r=>JSON.stringify({...r,at:r.at??Date.now()})+'\n').join(''))
}
export function read(home,provider,nativeId){
  const rows=[]
  let meta=null,session=null
  for(const line of fs.readFileSync(fileOf(home,provider,nativeId),'utf8').split('\n')){
    if(!line)continue
    let r
    try{r=JSON.parse(line)}catch{continue}
    if(typeof r?.type!=='string')continue
    if(r.type==='meta')meta=r
    else if(r.type==='session'){if(r.session)session=r.session}
    else rows.push(r)
  }
  return {meta,session,rows}
}

// 两种协议共用同一个落盘边界，只有正文会进下一轮上下文。
export function history(rows,limit){
  const messages=[]
  for(let i=rows.length-1;i>=0&&limit>0;i--){
    const r=rows[i]
    if(!['user','text'].includes(r.type)||!r.text)continue
    let content=r.text.slice(-limit)
    limit-=content.length
    if(content.length<r.text.length&&/^[\uDC00-\uDFFF]/.test(content)){
      content=content.slice(1) // 截断时跳过剩下的半个字符
      if(!content)break
    }
    messages.push({role:r.type==='user'?'user':'assistant',content})
  }
  return messages.reverse()
}
export function writer(o){
  const {home,agent,cwd,live}=o
  const nativeId=o.nativeId??create(home,agent.id,{cwd})
  if(!o.nativeId)o.onNative?.(nativeId)
  const put=(...rows)=>append(home,agent.id,nativeId,...rows)
  const id=randomUUID()
  let block
  function flush(){
    if(block){put(block);block=null}
  }
  function chunk(type,text){
    if(!text)return
    if(block?.type!==type){flush();block={type,id:randomUUID(),text:''}}
    block.text+=text
    if(type==='text')live?.text?.(text,block.id)
  }
  function finish(result){
    try{flush();put({type:'end',status:result.status});return result}
    catch(err){return {status:'error',error:err.message}}
  }
  return {nativeId,id,put,chunk,flush,finish}
}
