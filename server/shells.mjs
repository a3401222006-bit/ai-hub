import {spawn} from 'node:child_process'
import {randomBytes,randomUUID} from 'node:crypto'
import {userInfo} from 'node:os'
import {fileURLToPath} from 'node:url'
import {statSync} from 'node:fs'
import path from 'node:path'

const win=process.platform==='win32',framed=win||process.platform==='darwin',limit=1<<20 // framed：有自己的助手，能改尺寸；Linux 用系统的 script
const helper=fileURLToPath(new URL('../launcher/pty'+(win?'.exe':''),import.meta.url))
const size=n=>Number.isInteger(n)&&n>=1&&n<=1000

// 帧头：类型 + 小端长度。数据全程按字节传，前端用流式解码。
function frame(type,data=Buffer.alloc(0)){
  const b=Buffer.alloc(5+data.length)
  b[0]=type
  b.writeUInt32LE(data.length,1)
  data.copy(b,5)
  return b
}

export class Output{
  bytes=Buffer.alloc(limit)
  end=0
  push(data){
    const i=this.end%limit
    data.copy(this.bytes,i)
    if(i+data.length>limit)data.copy(this.bytes,0,limit-i)
    this.end+=data.length
    this.flush?.()
  }
  stream(res,pos){
    this.reader?.end()
    this.reader=res
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'})
    res.flushHeaders()
    let blocked=false
    const flush=()=>{
      if(blocked||res.destroyed||res.writableEnded)return
      while(pos<this.end){
        if(pos<this.end-limit){
          pos=this.end-limit
          res.write('event: gap\ndata: '+pos+'\n\n')
        }
        const i=pos%limit,n=Math.min(32768,limit-i,this.end-pos)
        const data=this.bytes.toString('base64',i,i+n)
        pos+=n
        if(!res.write('id: '+pos+'\ndata: '+data+'\n\n')){
          blocked=true
          res.once('drain',()=>{blocked=false;flush()})
          return
        }
      }
      if(this.done)res.end('event: exit\ndata: '+this.code+'\n\n')
    }
    this.flush=flush
    res.once('close',()=>{
      if(this.reader===res)this.reader=this.flush=null
    })
    flush()
  }
}

function launch(cwd,cols,rows,out){
  const shell=win?null:userInfo().shell
  const proc=framed?spawn(helper,[cwd,String(cols+rows*65536)],{cwd,windowsHide:true}):
    spawn('script',['-q','-e','-f','-c','exec "$SHELL" -l','/dev/null'],{
      cwd,detached:true,env:{...process.env,SHELL:shell,TERM:'xterm-256color',COLUMNS:String(cols),LINES:String(rows)}})
  const stop=()=>{
    if(framed)proc.kill()
    else if(proc.pid){
      try{process.kill(-proc.pid,'SIGKILL')}catch{}
    }
  }
  proc.stdin.on('error',()=>{})
  proc.stderr.resume()
  let pending=Buffer.alloc(0)
  proc.stdout.on('data',chunk=>{
    if(!framed)return out.push(chunk)
    pending=Buffer.concat([pending,chunk])
    while(pending.length>=5){
      const n=pending.readUInt32LE(1)
      if(n>65536)return stop()
      if(pending.length<n+5)return
      if(pending[0]===4)out.push(pending.subarray(5,n+5))
      else if(pending[0]===5&&n===4)out.code=pending.readInt32LE(5)
      pending=pending.subarray(n+5)
    }
  })
  return {proc,stop}
}

export function shells(threadFolder){
  const all=new Map()
  let stopped=false
  const running=()=>[...all.values()].filter(t=>!t.out.done)
  return {
    get count(){return running().length},
    stop(){
      stopped=true
      for(const t of all.values()){
        t.out.reader?.end()
        if(!t.out.done)t.stop()
      }
      all.clear()
    },
    async handle(req,res,send,id,action,q){
      const get=req.method==='GET',h=req.headers
      if(h['x-ai-hub']!=='1'||'x-ai-hub-gate' in h||h['sec-fetch-site']!=='same-origin'||
        h['sec-fetch-dest']!=='empty'||('origin' in h&&h.origin!=='http://'+h.host)||
        !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))return send(403)
      res.setHeader('Cache-Control','no-store')
      if(get&&id===undefined)return send(200,running().map(({id,thread})=>({id,thread})))
      const t=all.get(id)
      if(id!==undefined&&(!t||h['x-shell-key']!==t.key))return send(403)
      if(get){
        const pos=Number(q.get('after')??0)
        if(action!=='output'||!Number.isSafeInteger(pos)||pos<0||pos>t.out.end)return send(400)
        return t.out.stream(res,pos)
      }
      if(req.method!=='POST')return send(405)
      let length=0
      const chunks=[]
      for await(const chunk of req){
        if((length+=chunk.length)>65536)return send(413)
        chunks.push(chunk)
      }
      if(stopped||res.destroyed)return send(409)
      const body=JSON.parse(Buffer.concat(chunks).toString()||'{}')
      const {thread,cols=100,rows=30}=body??{}
      if(!size(cols)||!size(rows))return send(400)
      if(id===undefined){
        if(typeof thread!=='string'||Object.keys(body).some(k=>!['thread','cols','rows'].includes(k)))return send(400)
        if(running().length>=6)return send(409)
        const cwd=threadFolder(thread)?.cwd
        if(!cwd||!path.isAbsolute(cwd)||!statSync(cwd,{throwIfNoEntry:false})?.isDirectory())return send(404,{message:'未找到会话文件夹。'})
        if(process.getuid?.()===0)return send(403)
        const out=new Output(),key=randomBytes(32).toString('hex')
        id=randomUUID()
        const {proc,stop}=launch(cwd,cols,rows,out)
        all.set(id,{id,thread,key,out,proc,stop})
        proc.once('error',e=>{
          if(res.headersSent)return // 开起来以后才出的错（比如停不掉），话已经回过了，再回一次后台会崩
          all.delete(id)
          send(500,{message:!win&&e.code==='ENOENT'?'启动失败，请检查文件夹和系统的 script 命令。':'终端启动失败。'})
        })
        proc.once('spawn',()=>send(200,{id,key,resize:framed}))
        proc.once('close',code=>{
          out.code??=code
          out.done=true
          out.flush?.()
          setTimeout(()=>all.delete(id),60000).unref()
        })
        return
      }
      if(t.out.done)return send(409)
      if(action==='close'){
        t.stop()
        return send(200)
      }
      if(t.proc.stdin.writableNeedDrain)return send(429)
      if(action==='resize'){
        if(!framed)return send(501,{message:'Linux 的 script 命令不支持动态调整窗口大小。'})
        const data=Buffer.alloc(4)
        data.writeUInt32LE(cols+rows*65536)
        t.proc.stdin.write(frame(2,data))
      }else if(action==='input'&&typeof body?.data==='string'){
        const data=Buffer.from(body.data)
        t.proc.stdin.write(framed?frame(1,data):data)
      }else return send(400)
      send(200)
    }
  }
}