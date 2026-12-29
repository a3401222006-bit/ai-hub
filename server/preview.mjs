import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {isUtf8} from 'node:buffer'
import {once} from 'node:events'
import {pipeline} from 'node:stream/promises'
import path from 'node:path'
import fs from 'node:fs'
import {cdn} from './widget.mjs'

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
// 隔离着跑的网页没有自己的存储，一碰 localStorage 就报错停住：给它一份只存在内存里的，关掉就没了。
// 还有东西被拦下时说一声，外面好问要不要放开。
function shelter(){
  for(const name of ['localStorage','sessionStorage']){
    const map=new Map()
    const store={getItem:k=>map.get(String(k))??null,setItem:(k,v)=>{map.set(String(k),String(v))},removeItem:k=>{map.delete(String(k))},
      clear:()=>map.clear(),key:i=>[...map.keys()][i]??null}
    const value=new Proxy(store,{
      get:(o,k)=>k==='length'?map.size:k in o?o[k]:map.get(k),
      set:(o,k,v)=>(map.set(k,String(v)),true),
      has:(o,k)=>k in o||map.has(k),
      deleteProperty:(o,k)=>(map.delete(k),true),
      ownKeys:()=>[...map.keys()],
      getOwnPropertyDescriptor:(o,k)=>map.has(k)?{value:map.get(k),writable:true,enumerable:true,configurable:true}:undefined
    })
    Object.defineProperty(window,name,{value,configurable:true})
  }
  let cookie=''
  Object.defineProperty(document,'cookie',{get:()=>cookie,set:v=>{cookie=String(v).split(';')[0]},configurable:true})
  let told=false
  addEventListener('securitypolicyviolation',event=>{
    if(told||/^font|^frame-anc/.test(event.effectiveDirective))return
    told=true
    parent.postMessage({hub:'blocked'},'*')
  })
}
const tag=code=>'<script>('+code.toString().replace(/\n\s*/g,'\n')+')()</script>'
const script=tag(picker),guard=tag(shelter)
function inject(data,alone){
  const mark=data.length>=2?data.readUInt16LE(0):0,wide=mark===0xfeff||mark===0xfffe
  const encode=text=>{
    const bytes=Buffer.from(text,wide?'utf16le':'ascii')
    return mark===0xfffe?bytes.swap16():bytes
  }
  // 放到末尾，浏览器读到声明和原来的头部时，字节位置都没变。
  const parts=[data,encode(script)]
  if(alone){
    // 这一段得抢在网页自己的脚本前面；又不能放到 <!doctype> 前面，不然排版规则会变。
    // 前面这几个字都是 ASCII，按字节找就行；编码声明被往后挤，所以下面用响应头另说一遍。
    const head=wide?(mark===0xfffe?Buffer.from(data.subarray(0,2048)).swap16():data.subarray(0,2048)).toString('utf16le'):data.subarray(0,4096).toString('latin1')
    const at=/^(?:\ufeff|\xef\xbb\xbf)?(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(head)?.[0].length??(wide?1:head.startsWith('\xef\xbb\xbf')?3:0)
    const cut=wide?at*2:at
    parts.splice(0,1,data.subarray(0,cut),encode(guard),data.subarray(cut))
  }
  return Buffer.concat(parts)
}
// 隔离着跑：脚本照跑，但读不到文件夹里别的文件，也连不出去（常用的公共组件库除外）
const isolated="sandbox allow-scripts allow-forms allow-modals; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: "+cdn+
  "; style-src 'unsafe-inline' "+cdn+"; img-src data: blob: "+cdn+"; font-src data: "+cdn+
  "; media-src data: blob:; worker-src blob:; connect-src data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'"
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
      entry={box,token:randomBytes(32).toString('hex'),alone:randomBytes(32).toString('hex'),blobs:new Map()}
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
  // 同一份网页的另一个地址，从这里打开的一律隔离着跑。两个地址的随机字不一样，隔离着的网页猜不出放开的那个。
  isolate(box,url){
    const entry=this.folders.get(box.root)
    return url&&entry&&url.replace(entry.token,entry.alone)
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
    const alone=token===entry.alone
    if(token!==entry.token&&!alone||!req.url.startsWith('/'))return res.writeHead(404).end()
    if(alone)res.setHeader('Content-Security-Policy',isolated)
    if(entry.fresh){entry.fresh=false;res.setHeader('Clear-Site-Data','"storage"')} // 这个位置上一个项目留下的网页数据，不给下一个看
    let file
    try{file=this.relative(decodeURIComponent(parts.join('/')))}catch{return res.writeHead(403).end()}
    if(this.hidden(file))return res.writeHead(403).end()
    const ext=path.extname(file).toLowerCase()
    if(alone&&!/^\.html?$/.test(ext))return res.writeHead(403).end()
    let fd,data,size,charset=''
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
          // 隔离用的那段塞在最前面，会把网页自己写的编码挤到浏览器不看的地方，所以在响应头里说
          if(alone)charset=/charset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0,1024).toString('latin1'))?.[1]??(isUtf8(bytes.subarray(0,pos))?'utf-8':'')
          data=inject(bytes.subarray(0,pos),alone)
          size=data.length
        }
      }
      const span=range(req.headers.range,size)
      if(!span)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
      const [start,end]=span
      res.writeHead(req.headers.range?206:200,{
        'Content-Type':(media(ext)?.[1]??mime[ext]??'application/octet-stream')+(charset&&'; charset='+charset),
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
