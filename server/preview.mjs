import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {pipeline} from 'node:stream/promises'
import path from 'node:path'
import fs from 'node:fs'

const types=new Map()
for(const [kind,group] of Object.entries({
  image:{png:'png',jpg:'jpeg',jpeg:'jpeg',gif:'gif',bmp:'bmp',webp:'webp',avif:'avif',svg:'svg+xml',ico:'x-icon'},
  video:{mp4:'mp4',webm:'webm',mov:'quicktime',ogv:'ogg',m4v:'mp4'},
  audio:{mp3:'mpeg',wav:'wav',ogg:'ogg',m4a:'mp4',flac:'flac',aac:'aac'},
  pdf:{pdf:'pdf'}
}))for(const [ext,type] of Object.entries(group))types.set('.'+ext,[kind,(kind==='pdf'?'application':kind)+'/'+type])
export const media=ext=>types.get(ext)
const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.htm':'text/html',
  '.json':'application/json','.txt':'text/plain','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm'}

function picker(){
  let on=false,last,outline
  function clear(){
    if(last)last.style.outline=outline
    last=null
  }
  addEventListener('message',event=>{
    if(event.source!==parent)return
    if(event.data?.hub==='pick-on')on=true
    if(event.data?.hub==='pick-off'){on=false;clear()}
  })
  addEventListener('mouseover',event=>{
    if(!on)return
    clear()
    last=event.target
    outline=last.style.outline
    last.style.outline='2px solid #078aff'
  },true)
  addEventListener('mouseout',clear,true)
  addEventListener('click',event=>{
    if(!on)return
    event.preventDefault()
    event.stopImmediatePropagation()
    const el=event.target,tag=el.localName
    const parts=[]
    for(let p=el;p&&parts.length<8;p=p.parentElement){
      if(p.id){parts.unshift('#'+CSS.escape(p.id));break}
      parts.unshift(p.localName+':nth-child('+(Array.prototype.indexOf.call(p.parentNode.children,p)+1)+')')
    }
    const path=decodeURIComponent(location.pathname.split('/').slice(2).join('/'))
    parent.postMessage({hub:'pick',tag,text:(el.innerText||el.textContent||'').trim().replace(/\s+/g,' ').slice(0,120),selector:parts.join(' > '),path},'*')
  },true)
  addEventListener('keydown',event=>{
    if(on&&event.key==='Escape'){
      clear()
      on=false
      parent.postMessage({hub:'pick-cancel'},'*')
    }
  },true)
}
// 放到末尾，浏览器读到声明和原来的头部时，字节位置都没变。
const script='<script>('+picker.toString()+')()</script>'
function inject(data){
  const mark=data.length>=2?data.readUInt16LE(0):0
  const bytes=Buffer.from(script,mark===0xfeff||mark===0xfffe?'utf16le':'ascii')
  if(mark===0xfffe)bytes.swap16()
  return Buffer.concat([data,bytes])
}
function range(header,size){
  if(header===undefined)return [0,size-1]
  const m=/^bytes=(\d*)-(\d*)$/i.exec(header)
  if(!m||!m[1]&&!m[2])return null
  const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
  const end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1
  return start<=end?[start,end]:null
}

export class Preview{
  // sockets：在远程机器上时放套接字的目录。八个固定位置，SSH 把它们接到本机总管端口后面的八个端口
  constructor(relative,hidden,sockets){Object.assign(this,{relative,hidden,sockets})}
  folders=new Map()
  port(slot){
    for(const entry of this.folders.values())if(entry.slot===slot)return entry.server.address()?.port
  }
  async url(box,file,load,hub){
    if(this.closed||this.hidden(file))return
    let entry=this.folders.get(box.root)
    if(!entry){
      // 每个文件夹单独一个端口：浏览器按端口分开存网页的数据，一个项目的网页读不到另一个项目的。
      entry={box,token:randomBytes(32).toString('hex'),blobs:new Map()}
      entry.server=createServer((req,res)=>this.serve(entry,req,res).catch(e=>{
        if(res.headersSent)return res.destroy()
        res.writeHead(e.status===403?403:404).end()
      }))
      entry.ready=this.place(entry)
      this.folders.set(box.root,entry)
    }
    // 每个文件夹占一个端口，只留最近用的 8 个；看过的旧图也只留最近 60 张
    this.folders.delete(box.root)
    this.folders.set(box.root,entry)
    await entry.ready
    if(this.closed||this.folders.get(box.root)!==entry)return
    if(load){
      entry.blobs.delete(file)
      entry.blobs.set(file,load)
      if(entry.blobs.size>60)entry.blobs.delete(entry.blobs.keys().next().value)
    }
    return 'http://127.0.0.1:'+(hub?hub+entry.slot:entry.server.address().port)+'/'+entry.token+'/'+file.split('/').map(encodeURIComponent).join('/')
  }
  async place(entry){
    const used=new Set([...this.folders.values()].map(x=>x.slot))
    let slot=1
    while(used.has(slot))slot++
    if(slot>8){
      const [root,old]=this.folders.entries().next().value
      this.folders.delete(root)
      slot=old.slot
      entry.slot=slot // 先占住，再等旧的让位
      if(this.sockets)await this.end(old)
      else void this.end(old)
    }
    entry.slot=slot
    entry.fresh=true
    if(!this.sockets){
      entry.server.listen(0,'127.0.0.1')
      return once(entry.server,'listening')
    }
    const file=process.platform==='win32'?this.sockets+slot:path.join(this.sockets,'p'+slot+'.sock')
    if(process.platform!=='win32')fs.rmSync(file,{force:true})
    entry.server.listen(file)
    await once(entry.server,'listening')
  }
  async serve(entry,req,res){
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    const port=/^127\.0\.0\.1:(\d{1,5})$/.exec(req.headers.host)?.[1]
    if(!port||(this.sockets?Number(port)%10!==entry.slot:port!==String(req.socket.localPort)))return res.writeHead(403).end()
    if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end()
    const [,token,...parts]=req.url.split('?')[0].split('/')
    if(token!==entry.token||!req.url.startsWith('/'))return res.writeHead(404).end()
    if(entry.fresh){entry.fresh=false;res.setHeader('Clear-Site-Data','"storage"')} // 这个位置上一个项目留下的网页数据，不给下一个看
    let file
    try{file=this.relative(decodeURIComponent(parts.join('/')))}catch{return res.writeHead(403).end()}
    if(this.hidden(file))return res.writeHead(403).end()
    const ext=path.extname(file).toLowerCase()
    let fd,data,size
    try{
      if(file.startsWith('.hub-blob/')){
        const load=entry.blobs.get(file)
        if(!load)return res.writeHead(404).end()
        data=await load()
        size=data.length
      }else{
        const opened=await entry.box.open(file)
        fd=opened.fd
        size=Number(opened.info.size)
        if(/^\.html?$/.test(ext)){
          if(size>16*1024*1024)return res.writeHead(413).end()
          const bytes=Buffer.alloc(size)
          let pos=0
          while(pos<size){
            const {bytesRead}=await fd.read(bytes,pos,size-pos,pos)
            if(!bytesRead)break
            pos+=bytesRead
          }
          data=inject(bytes.subarray(0,pos))
          size=data.length
        }
      }
      const span=range(req.headers.range,size)
      if(!span)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
      const [start,end]=span
      res.writeHead(req.headers.range?206:200,{
        'Content-Type':media(ext)?.[1]??mime[ext]??'application/octet-stream',
        'Content-Length':end-start+1,'Accept-Ranges':'bytes',
        ...req.headers.range&&{'Content-Range':'bytes '+start+'-'+end+'/'+size}
      })
      if(req.method==='HEAD'||!size)return res.end()
      if(data)return res.end(data.subarray(start,end+1))
      await pipeline(fd.createReadStream({start,end,autoClose:false}),res)
    }finally{await fd?.close()}
  }
  async stop(){
    this.closed=true
    const all=[...this.folders.values()]
    this.folders.clear()
    await Promise.all(all.map(x=>this.end(x)))
  }
  async end({server,ready}){
    await ready.catch(()=>{})
    const closed=new Promise(resolve=>server.close(resolve))
    server.closeAllConnections()
    await closed
  }
}
