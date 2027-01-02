import fs from 'node:fs'
import {words} from './lang.mjs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {createGzip} from 'node:zlib'
import {isIPv4} from 'node:net'
import {createHash,randomBytes,randomInt,timingSafeEqual} from 'node:crypto'

export const tail=ip=>isIPv4(ip)&&ip.startsWith('100.')&&(Number(ip.split('.')[1])&192)===64
export function addresses(){
  return Object.entries(os.networkInterfaces()).flatMap(([name,list])=>
    /^(?:Tailscale$|utun|tailscale)/.test(name)?list.map(x=>x.address).filter(tail):[])
}
const key=()=>randomBytes(32).toString('base64url')
const hash=value=>createHash('sha256').update(value).digest('hex')
const matches=(value,digest)=>typeof value==='string'&&timingSafeEqual(Buffer.from(hash(value)),Buffer.from(digest))
const kindOK=k=>k==='hub'||k==='browser'
const nameOK=s=>typeof s==='string'&&s.trim()&&s.length<=80&&!/[\p{Cc}\p{Cf}]/u.test(s)
const minute=60000
// 只看、只读聊、完全控制。名单里没写的按最小的算
export const levels=['view','chat','full']
const levelOf=d=>levels.includes(d.level)?d.level:'view'
export const allowed=['accept','content-type','content-length','range','last-event-id','x-ai-hub','if-none-match','sec-fetch-dest']

// 后台还会用 URL 解析一次，不能让它把路径开头当成另一个主机。
function target(url){
  if(!url.startsWith('/'))throw Error()
  const cut=url.indexOf('?')
  const raw=cut<0?url:url.slice(0,cut),query=cut<0?'':url.slice(cut)
  const decoded=decodeURIComponent(raw)
  if(/[\x00-\x1f]/.test(decoded))throw Error()
  const parts=[]
  for(const part of decoded.replaceAll('\\','/').split('/')){
    if(!part||part==='.')continue
    if(part==='..')parts.pop()
    else parts.push(encodeURIComponent(part))
  }
  return {pathname:'/'+parts.join('/')+(parts.length&&decoded.endsWith('/')?'/':''),query}
}
function json(res,status,obj={}){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(obj))
}
async function body(req){
  let data=''
  req.setEncoding('utf8')
  for await(const chunk of req){
    data+=chunk
    if(data.length>4096)throw Error()
  }
  return JSON.parse(data)
}
export const phoneHead=`<link rel="manifest" href="/phone.webmanifest"><link rel="apple-touch-icon" href="/phone-180.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="theme-color" content="#262624">`
function page(res,open,{lang,t}){
  const nonce=key()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; connect-src 'self'; img-src 'self'; manifest-src 'self'; frame-ancestors 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'"})
  res.end(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
${phoneHead}
<title>${t('连接 AI 总管')}</title><style nonce="${nonce}">
body{background:#16181c;color:#eee;font:17px/1.6 system-ui;margin:12vh auto;padding:24px;max-width:360px}
h1{font-size:26px}input,button{box-sizing:border-box;width:100%;font:inherit;padding:12px;border:0;border-radius:10px;margin:8px 0}
button{background:#95dccc;color:#10221e}strong{font:36px monospace;letter-spacing:.2em}</style>
<h1>${t('连接 AI 总管')}</h1><p id="msg">${t(open?'请输入这台设备的名字。':'先在电脑上点「添加设备」，再刷新本页。')}</p>
<form ${open?'':'hidden'}><input required maxlength="40" aria-label="${t('设备名')}" placeholder="${t('例如：我的手机')}"><button>${t('申请连接')}</button></form>
<strong></strong><p>${t('如需像应用一样使用：先在浏览器中选择「分享 → 添加到主屏幕」，再从桌面图标打开并申请连接。')}</p><p>${t('手机浏览器暂不支持文件预览。')}</p>
<script nonce="${nonce}">
const form=document.querySelector('form'),msg=document.querySelector('#msg')
async function post(url,data){
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  if(!r.ok)throw Error()
  return r.json()
}
form.onsubmit=async e=>{
  e.preventDefault()
  form.hidden=true
  try{
    const {id,secret,code}=await post('/gate/pair',{name:form.querySelector('input').value,kind:'browser'})
    msg.textContent=${JSON.stringify(t('请核对电脑上的数字，确认一致后点「同意」。'))}
    document.querySelector('strong').textContent=code
    for(;;){
      await new Promise(resolve=>setTimeout(resolve,2000))
      const result=await post('/gate/pair/'+id,{secret})
      if(result.ok)return location.reload()
    }
  }catch{msg.textContent=${JSON.stringify(t('配对未完成。请在电脑上点「添加设备」，再刷新重试。'))}}
}
</script></html>`)
}

export class Gate{
  token=key()
  servers=new Map()
  active=new Map()
  saved=new Map()
  pending=new Map()
  attempts=new Map()
  devices=[]
  on=false
  pairingUntil=0
  error=''
  constructor({home,hub,preview,version='',emit=()=>{},addresses:ips=addresses,allow=tail,port=4790,now=Date.now,pollMs=5000}){
    Object.assign(this,{hub,preview,version,emit,ips,allow,port,now})
    this.file=path.join(home,'devices.json')
    try{
      const {on,devices}=JSON.parse(fs.readFileSync(this.file,'utf8'))
      if(typeof on!=='boolean'||!Array.isArray(devices)||devices.length>10||new Set(devices.map(d=>d.id)).size!==devices.length||
        devices.some(d=>!/^d[a-f0-9]{24}$/.test(d.id)||!kindOK(d.kind)||!nameOK(d.name)||!Number.isSafeInteger(d.addedAt)||
          !Number.isSafeInteger(d.lastAt)||typeof d.hash!=='string'||!/^[a-f0-9]{64}$/.test(d.hash)))throw Error()
      this.on=on
      this.devices=on?devices.map(d=>({...d,level:levelOf(d)})):[]
    }catch(e){
      if(e.code!=='ENOENT')this.error=this.broken='读取设备列表失败，请检查 devices.json。'
    }
    this.sync()
    this.timer=setInterval(()=>this.sync(),pollMs).unref()
  }
  save(on,devices){
    const tmp=this.file+'.'+key()+'.tmp'
    try{
      fs.writeFileSync(tmp,JSON.stringify({on,devices}),{mode:0o600,flag:'wx'})
      fs.renameSync(tmp,this.file)
    }catch{
      try{fs.unlinkSync(tmp)}catch{}
      return false
    }
    this.on=on
    this.devices=devices
    return true
  }
  expire(){
    const now=this.now()
    if(this.pairingUntil&&this.pairingUntil<=now)this.pairingUntil=0
    for(const [id,p] of this.pending)if(!this.pairingUntil||p.expiresAt<=now)this.pending.delete(id)
    for(const [ip,times] of this.attempts)if(times.at(-1)<=now-60*minute)this.attempts.delete(ip)
  }
  view(){
    this.expire()
    const listening=[]
    for(const [ip,server] of this.servers)if(server.listening)listening.push(ip+':'+server.address().port)
    return {on:this.on,pairingUntil:this.pairingUntil,listening,error:this.error,
      pending:Array.from(this.pending.values(),({id,name,kind,code,address,expiresAt,approved})=>({id,name,kind,code,address,expiresAt,approved})),
      devices:this.devices.map(({id,name,kind,level,addedAt,lastAt})=>({id,name,kind,level,addedAt,lastAt}))}
  }
  sync(){
    let ips=[]
    if(this.on){
      try{ips=this.ips().filter(ip=>tail(ip)||ip==='127.0.0.1')}catch{}
      if(!ips.length)this.error='这台电脑的 Tailscale 未连接'
      else if(ips.every(ip=>this.servers.get(ip)?.listening))this.error='' // 没听成的每 5 秒会再试，先别清，免得提示一闪一闪
    }
    for(const [ip,server] of this.servers)if(!ips.includes(ip)){
      this.servers.delete(ip)
      server.close()
      server.closeAllConnections()
    }
    for(const ip of ips){
      if(this.servers.has(ip))continue
      const server=http.createServer((req,res)=>{
        if(!this.on||this.servers.get(ip)!==server||!this.allow(req.socket.remoteAddress)||
          req.headersDistinct.host?.length!==1||req.headers.host!==ip+':'+req.socket.localPort)return json(res,403)
        res.setHeader('Cache-Control','no-store')
        this.handle(req,res).catch(()=>res.headersSent?res.destroy():json(res,400))
      })
      this.servers.set(ip,server)
      server.on('error',()=>{
        if(this.servers.get(ip)!==server)return
        this.servers.delete(ip)
        this.error='监听失败，请检查 Tailscale 和端口。'
        this.changed()
      })
      server.listen(this.port,ip,()=>{
        if(this.servers.get(ip)===server)this.changed()
        else server.close()
      })
    }
    this.changed()
  }
  changed(){
    const view=this.view(),state=JSON.stringify(view)
    if(this.state===state)return
    this.state=state
    this.emit(view)
  }
  request(id,action,data){
    this.expire()
    if(this.broken)return [500,{message:this.broken}]
    if(!id&&!action&&typeof data?.on==='boolean'){
      if(!this.save(data.on,data.on?this.devices:[]))return [500,{message:'设备列表保存失败。'}]
      if(!this.on){
        this.pairingUntil=0
        this.saved.clear()
        this.error=''
      }
      this.sync()
    }else if(!id&&!action&&this.on&&typeof data?.pairing==='boolean'){
      this.pairingUntil=data.pairing?this.now()+10*minute:0
    }else if(action==='remove'){
      if(!this.devices.some(d=>d.id===id))return [404,{}]
      if(!this.save(this.on,this.devices.filter(d=>d.id!==id)))return [500,{message:'设备列表保存失败。'}]
      this.saved.delete(id)
      this.drop(id)
    }else if(action==='level'){
      if(!levels.includes(data?.level))return [400,{}]
      if(!this.devices.some(d=>d.id===id))return [404,{}]
      if(!this.save(this.on,this.devices.map(d=>d.id===id?{...d,level:data.level}:d)))return [500,{message:'设备列表保存失败。'}]
      this.drop(id) // 已经连着的按旧权限开的，断开让它重连
    }else if(action==='approve'||action==='deny'){
      const p=this.pending.get(id)
      if(!p)return [404,{}]
      if(action==='deny')this.pending.delete(id)
      else{
        if(!levels.includes(data?.level))return [400,{}]
        p.level=data.level
        p.approved=true
      }
    }else return [400,{}]
    this.changed()
    return [200,this.view()]
  }
  drop(id){for(const [socket,ids] of this.active)if(ids.has(id))socket.destroy()}
  close(){
    clearInterval(this.timer)
    this.on=false
    this.pairingUntil=0
    this.sync()
  }
  async pair(req,res,id){
    const address=req.socket.remoteAddress
    if(!this.pairingUntil)return json(res,403)
    const data=await body(req)
    this.expire()
    if(!this.on||!this.pairingUntil||res.destroyed)return json(res,403)
    if(!id){
      if(!nameOK(data?.name)||!kindOK(data.kind))return json(res,400)
      const times=(this.attempts.get(address)??[]).filter(t=>t>this.now()-60*minute)
      if(times.length>=10||this.pending.size>=3||[...this.pending.values()].some(p=>p.address===address))return json(res,429)
      if(this.devices.length+this.pending.size>=10)return json(res,409)
      times.push(this.now())
      this.attempts.set(address,times)
      const secret=key(),code=String(randomInt(1000000)).padStart(6,'0')
      id='d'+randomBytes(12).toString('hex')
      this.pending.set(id,{id,name:data.name.trim(),kind:data.kind,address,secretHash:hash(secret),code,expiresAt:this.now()+5*minute})
      this.changed()
      return json(res,200,{id,secret,code})
    }
    const p=this.pending.get(id)
    if(!p||address!==p.address||!matches(data?.secret,p.secretHash))return json(res,403)
    if(!p.approved)return json(res,200,{pending:true})
    const token=key(),now=this.now()
    const device={id,name:p.name,kind:p.kind,level:p.level,addedAt:now,lastAt:now,hash:hash(token)}
    if(!this.save(true,[...this.devices,device]))return json(res,500)
    this.pending.delete(id)
    this.changed()
    if(p.kind==='browser'){
      res.setHeader('Set-Cookie','ai_hub='+id+'.'+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000')
      return json(res,200,{ok:true})
    }
    json(res,200,{ok:true,id,token})
  }
  async handle(req,res){
    this.expire()
    const {method,headers:h}=req,get=method==='GET'
    const {pathname,query}=target(req.url)
    const origin='http://'+h.host
    const auth=h.authorization,cookie=h.cookie?.split(/;\s*/).find(s=>s.startsWith('ai_hub='))?.slice(7)
    const bearer='authorization' in h
    if(bearer&&'origin' in h)return json(res,403)
    if(!bearer&&get&&pathname==='/gate/hello'&&cookie===undefined)return json(res,200,{hub:true})
    if(method==='POST'&&/^\/gate\/pair(?:\/[^/]+)?$/.test(pathname)){
      if('origin' in h&&h.origin!==origin||['cross-site','same-site'].includes(h['sec-fetch-site']))return json(res,403)
      return this.pair(req,res,pathname.split('/')[3])
    }
    const value=bearer?auth.match(/^Bearer (.+)$/i)?.[1]:cookie
    const [id,token,extra]=value?.split('.')??[]
    const d=this.devices.find(x=>x.id===id)
    // 主屏幕图标：手机取它们时不带凭证，里面也没有内容
    if(!bearer&&get&&/^\/(?:phone\.webmanifest|phone-(?:180|512)\.png)$/.test(pathname))return this.forward(req,res,pathname,'',false,'view')
    // 演示的里层没有来源，带不上凭证，凭外层刚领到的一次性口令进；口令对不对由后台查
    const demo=!bearer&&get&&/^\/api\/items\/[^/]+\/widget$/.test(pathname)&&/[?&]inner=[0-9a-f]{32}(?:&|$)/.test(query)
    if(demo)return this.forward(req,res,pathname,query,false,'view')
    if(!d||extra!==undefined||d.kind!==(bearer?'hub':'browser')||!matches(token,d.hash)){
      if(!bearer&&get&&pathname==='/')return page(res,!!this.pairingUntil,words('auto',String(req.headers['accept-language']??'').split(',').map(s=>s.split(';')[0].trim())))
      return json(res,401,{error:'unpaired'})
    }
    if(!bearer){
      if('origin' in h&&h.origin!==origin)return json(res,403)
      if(!get&&(h.origin!==origin||h['x-ai-hub']!=='1'))return json(res,403)
      if(/^\/(?:api|gate)(?:\/|$)/i.test(pathname)&&['cross-site','same-site'].includes(h['sec-fetch-site']))return json(res,403)
    }
    const socket=req.socket
    if(!this.active.has(socket)){
      this.active.set(socket,new Set())
      socket.once('close',()=>this.active.delete(socket))
    }
    this.active.get(socket).add(id) // 一条连接可能被几台先后用过，移除哪台都要断
    // 静态资源会一起到，避免每张图都重写名单、推送事件。
    d.lastAt=this.now()
    if(!this.saved.has(id)||d.lastAt-this.saved.get(id)>=minute){
      if(this.save(true,this.devices))this.saved.set(id,d.lastAt)
      this.changed()
    }
    if(get&&pathname==='/gate/hello')return json(res,200,{hub:true,version:this.version,ok:true})
    if(/^\/api\/(?:(?:quit|shells|hello|terminal|open|update|backup)(?:\/|$)|devices|hosts)/i.test(pathname)||!get&&/^\/api\/agents(?:\/|$)/i.test(pathname))
      return json(res,403,{message:'此项只能在那台电脑上修改'})
    this.forward(req,res,pathname,query,bearer,levelOf(d))
  }
  forward(req,res,pathname,query,bearer,level){
    const {method,headers:h}=req
    const headers={}
    for(const name of allowed)if(name in h)headers[name]=h[name]
    let port,url=pathname+query
    if(/^\/preview(?:\/|$)/i.test(pathname)){
      if(!bearer)return json(res,403,{message:'手机浏览器暂不支持文件预览。'})
      const match=/^\/preview\/([1-8])(\/.*)$/.exec(pathname)
      if(!match||!(port=this.preview?.(Number(match[1]))))return json(res,404)
      url=match[2]+query
    }else{
      port=this.hub()
      headers['x-ai-hub-gate']=this.token
      headers['x-ai-hub-level']=level
      const base=h['x-ai-hub-base']
      if(bearer&&/^[1-9]\d{2,3}0$/.test(base)&&Number(base)>=4810&&Number(base)<=65520)headers['x-ai-hub-base']=base
    }
    if(!port)return json(res,502)
    const upstream=http.request({host:'127.0.0.1',port,path:url,method,headers,agent:false},reply=>{
      delete reply.headers['set-cookie']
      if(/^\/api\//i.test(pathname))reply.headers['cache-control']='no-store' // 移除设备后，对面不该还能从缓存里翻出来
      // 演示外面套的那层只认后台自己的地址，手机看到的是另一个
      const csp=reply.headers['content-security-policy']
      if(!bearer&&csp&&h.host)reply.headers['content-security-policy']=csp.replace('frame-src http://127.0.0.1:'+port+';','frame-src http://'+h.host+';')
      reply.on('error',()=>res.destroy())
      // 手机在外面网慢，文字类的压缩着发。实时推送不压；别的电脑接过来的也不压，它要在原文里查凭证
      const zip=!bearer&&method==='GET'&&reply.statusCode===200&&/\bgzip\b/.test(h['accept-encoding'])&&!reply.headers['content-encoding']&&
        /^(?:text\/(?!event-stream)|application\/(?:json|manifest)|image\/svg)/.test(reply.headers['content-type'])
      if(!zip){
        res.writeHead(reply.statusCode,reply.headers)
        res.flushHeaders()
        return reply.pipe(res)
      }
      const {'content-length':_,...rest}=reply.headers
      res.writeHead(200,{...rest,'content-encoding':'gzip',vary:'Accept-Encoding'})
      reply.pipe(createGzip({level:5})).on('error',()=>res.destroy()).pipe(res)
    })
    upstream.on('error',()=>res.headersSent?res.destroy():json(res,502))
    res.on('close',()=>upstream.destroy())
    req.on('error',()=>upstream.destroy())
    req.pipe(upstream)
  }
}
