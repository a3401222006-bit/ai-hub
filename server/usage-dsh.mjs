// DeepSeek Harness 回话时不报 token 数，但它自己的会话记录里有。只读这一个会话的记录。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

// 从 at 开始的这一段压缩数据有多长（格式见 RFC 8878）；没写完或不认识返回 0。
// 不靠 zstdDecompressSync 自己停：Node 24.16 一次只解一段，24.24 会一口气解到底，末尾没写完就整个报错。
export function frame(b,at=0){
  if(at+5>b.length||b.readUInt32LE(at)!==0xFD2FB528)return 0
  const d=b[at+4],single=d>>5&1,fcs=d>>6
  let p=at+5+(single?0:1)+[0,1,2,4][d&3]+(fcs?1<<fcs:single)
  for(;;){
    if(p+3>b.length)return 0
    const h=b.readUIntLE(p,3)
    p+=3+((h>>1&3)===1?1:h>>3)
    if(h&1)break
  }
  if(d&4)p+=4
  return p>b.length?0:p-at
}
export function read(session,since,root=path.join(os.homedir(),'.dsh','sessions')){
  if(!/^[\w-]{8,80}$/.test(session))return []
  const file=fs.readdirSync(root).map(d=>path.join(root,d,session,'session.v4.jsonl.zstd')).find(f=>fs.existsSync(f))
  if(!file||fs.statSync(file).size>3e7)return []
  const data=fs.readFileSync(file),rows=[]
  // 每次追加都是独立的一段压缩数据，一段一段解
  for(let at=0,size;size=frame(data,at);at+=size){ // 最后一段可能还没写完，切不出来就停
    let text
    try{text=zlib.zstdDecompressSync(data.subarray(at,at+size)).toString()}catch{break}
    for(const line of text.split('\n')){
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
