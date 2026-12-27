// DeepSeek Harness 回话时不报 token 数，但它自己的会话记录里有。只读这一个会话的记录。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

export function read(session,since,root=path.join(os.homedir(),'.dsh','sessions')){
  if(!/^[\w-]{8,80}$/.test(session))return []
  const file=fs.readdirSync(root).map(d=>path.join(root,d,session,'session.v4.jsonl.zstd')).find(f=>fs.existsSync(f))
  if(!file||fs.statSync(file).size>3e7)return []
  const data=fs.readFileSync(file),rows=[]
  // 每次追加都是独立的一段压缩数据，一段一段解
  for(let at=0;at<data.length;){
    let part
    try{part=zlib.zstdDecompressSync(data.subarray(at),{info:true})}catch{break} // 最后一段可能还没写完
    if(!part.engine.bytesWritten)break
    at+=part.engine.bytesWritten
    for(const line of part.buffer.toString().split('\n')){
      if(!line.startsWith('{"type":"assistant/message"'))continue
      let o
      try{o=JSON.parse(line)}catch{continue}
      const u=o.data?.usage
      if(o.time>=since&&u)rows.push({at:o.time,model:o.data.message?.source?.model??'',input:(u.inputTokens??0)+(u.cacheWriteTokens??0),cache:u.cacheReadTokens??0,output:u.outputTokens??0})
    }
  }
  return rows
}
export async function after(session,since){
  for(let i=0;i<4;i++){
    try{const rows=read(session,since);if(rows.length)return rows}catch(e){if(e.code==='ENOENT')return [];throw e}
    await new Promise(r=>setTimeout(r,100))
  }
  return []
}
