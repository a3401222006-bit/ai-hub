import http from 'node:http'
import os from 'node:os'
import {isIPv4} from 'node:net'
import {lookup} from 'node:dns/promises'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {Transform} from 'node:stream'
import {allowed,addresses,tail} from './gate.mjs'
import {load,save,drop} from './keys.mjs'

const local='127.0.0.1'
const offline='这台电脑的 Tailscale 未连接'
const silent='那台电脑无响应：可能已休眠、关机，或 Tailscale 未连接'
const outside='这不是 Tailscale 地址，未发起连接。请填写那台电脑的 Tailscale IP（以 100 开头）。'
const removed='那台电脑已经移除了这台设备，请重新连接配对'
const returned=['content-type','content-length','content-range','accept-ranges','cache-control','etag','last-modified',
  'content-disposition','content-security-policy','x-content-type-options','referrer-policy','clear-site-data']
const device=/^d[a-f0-9]{24}$/
const key=/^[\w-]{43}$/
export function validTarget(target){
  if(typeof target!=='string'||target.length>259)return false
  const [host,port,...extra]=target.split(':')
  if(extra.length||port!==undefined&&(!/^[1-9]\d{0,4}$/.test(port)||Number(port)>65535))return false
  if(/^[\d.]+$/.test(host))return isIPv4(host)
  return host.length<=253&&host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))
}
function message(e){
  if(e.code==='ECONNREFUSED')return '那台电脑已开机，但 AI 总管未运行，或未开启允许连接'
  if(['ENOTFOUND','EAI_AGAIN'].includes(e.code))return '找不到那台电脑，请检查主机名。'
  return e instanceof LinkError?e.message:silent
}
class LinkError extends Error{}
function fail(reason){throw new LinkError(reason)}
function reject(res,status){
  if(res.headersSent)return res.destroy()
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end('{}')
}

// 对方可能把 Authorization 原样写回来，凭证也可能横跨两个数据块。
function filter(token){
  let tail=Buffer.alloc(0)
  return new Transform({
    transform(chunk,encoding,done){
      const data=tail.length?Buffer.concat([tail,chunk]):chunk
      let at=0
      for(let i;(i=data.indexOf(token,at))>=0;at=i+token.length)data.fill(42,i,i+token.length)
      let n=Math.min(data.length-at,token.length-1)
      while(n&&!data.subarray(data.length-n).equals(token.subarray(0,n)))n--
      tail=data.subarray(data.length-n)
      done(null,data.subarray(0,data.length-n))
    },
    flush(done){done(null,tail)}
  })
}

// Node 24.16 高负载时组合 AbortSignal.any 和 timeout 会触发 V8 崩溃
export function deadline(parent,ms){
  const task=new AbortController()
  function clear(){
    clearTimeout(timer)
    parent?.removeEventListener('abort',stop)
  }
  function stop(){
    clear()
    task.abort()
  }
  const timer=ms==null?null:setTimeout(stop,ms).unref()
  if(parent?.aborted)stop()
  else parent?.addEventListener('abort',stop)
  return {signal:task.signal,stop,[Symbol.dispose]:clear}
}

export class Link{
  servers=[]
  active=new Set()
  constructor(remotes,h){
    this.r=remotes
    this.h=h
    this.task=new AbortController()
    this.signal=this.task.signal
    this.id='link-'+h.id
    const [host,port]=h.target.split(':')
    this.host=host
    this.port=Number(port??4790)
  }
  abort(){
    this.task.abort()
    clearTimeout(this.timer)
    this.cut()
    for(const server of this.servers){
      server.close()
      server.closeAllConnections()
    }
    this.servers=[]
  }
  cut(){
    for(const req of this.active)req.destroy()
    this.active.clear()
  }
  error(reason){
    if(this.signal.aborted)return
    this.abort()
    this.h.task=null
    this.r.change(this.h,'error',{message:reason})
  }
  revoke(){
    if(this.signal.aborted)return
    try{drop(this.r.home,this.id)}catch{return this.error('删除设备凭证失败。')}
    this.error(removed)
  }
  checkLocal(){
    this.signal.throwIfAborted()
    if(!(this.r.addresses??addresses)().length)fail(offline)
  }
  async resolve(){
    using limit=deadline(this.signal,this.r.timeout??5000)
    const {signal}=limit
    this.checkLocal()
    // 门只认自己的 IPv4 Host，名字解析后再发请求。
    if(isIPv4(this.host)){
      this.ip=this.trusted(this.host)
      return
    }
    const dns=lookup(this.host,{family:4})
    signal.throwIfAborted()
    const expired=once(signal,'abort').then(()=>signal.throwIfAborted())
    const {address}=await Promise.race([dns,expired])
    signal.throwIfAborted()
    this.ip=this.trusted(address)
  }
  // 凭证走的是明文 HTTP，靠 Tailscale 加密。外面的网络能把名字解析到别处，那就不能发。
  trusted(ip){
    return (this.r.allow??tail)(ip)?ip:fail(outside)
  }
  async call(path,data){
    using limit=deadline(this.signal,this.r.timeout??5000)
    const {signal}=limit
    signal.throwIfAborted()
    const headers=data?{'content-type':'application/json'}:{authorization:'Bearer '+this.auth}
    const req=http.request({host:this.ip,port:this.port,path,method:data?'POST':'GET',headers,signal,agent:false})
    // once 收到响应头就撤掉错误监听，读正文时仍可能超时
    req.on('error',()=>req.destroy())
    try{
      const response=once(req,'response')
      req.end(data?JSON.stringify(data):undefined)
      const [res]=await response
      if(res.statusCode!==200){
        res.destroy()
        return {status:res.statusCode}
      }
      let text=''
      res.setEncoding('utf8')
      for await(const chunk of res){
        text+=chunk
        if(text.length>4096)throw Error()
      }
      signal.throwIfAborted()
      return {status:200,data:JSON.parse(text)}
    }finally{req.destroy()}
  }
  async hello(){
    this.checkLocal()
    const {status,data}=await this.call('/gate/hello')
    if(status===401)return false
    if(!data?.hub||!data.ok)throw Error()
    return true
  }
  async pair(){
    const {status,data}=await this.call('/gate/pair',{kind:'hub',name:os.hostname().slice(0,80)})
    if(status===403)fail('请先在那台电脑的 AI 总管中点击「添加设备」，然后重试')
    if(status===429)fail('配对申请太多，请稍后再试。')
    if(status===409)fail('那台电脑的设备列表已满。')
    if(typeof data?.id!=='string'||!device.test(data.id)||typeof data.secret!=='string'||!key.test(data.secret)||typeof data.code!=='string'||!/^\d{6}$/.test(data.code))fail('申请配对失败。')
    const {id,secret,code}=data
    this.r.change(this.h,'pairing',{code})
    const end=Date.now()+300000
    while(Date.now()<end){
      await wait(this.r.pollMs??2000,null,{signal:this.signal})
      const {data:result}=await this.call('/gate/pair/'+id,{secret})
      if(result?.pending)continue
      if(!result?.ok||result.id!==id||typeof result.token!=='string'||!key.test(result.token))break
      this.signal.throwIfAborted()
      this.auth=id+'.'+result.token
      // 连地址一起存：以后只连配对时那台，名字被解析到别处也不会把凭证送过去
      this.h.saving=save(this.r.home,this.id,this.auth+'@'+this.ip)
      try{await this.h.saving}catch{fail('保存设备凭证失败。')}finally{this.h.saving=null}
      return
    }
    fail('配对被拒绝或已过期，请重新申请。')
  }
  async listen(tries=3){
    await this.r.reserve(this.h,this.signal)
    this.signal.throwIfAborted()
    try{
      for(let slot=0;slot<=8;slot++){
        const server=http.createServer((req,res)=>this.forward(req,res,slot))
        this.servers.push(server)
        server.listen({host:local,port:this.h.base+slot,signal:this.signal})
        await once(server,'listening',{signal:this.signal})
      }
    }catch(e){
      if(e.code!=='EADDRINUSE')throw e
      // 看的时候空着，去占时被别的程序抢了：换一组
      for(const server of this.servers.splice(0))if(server.listening)server.close()
      if(tries<=1)fail('本机端口均已被占用，请重启 AI 总管后再试。')
      return this.listen(tries-1)
    }
  }
  async connect(auto){
    let unread=false
    try{
      if(!auto)this.checkLocal()
      if(this.h.saving)await this.h.saving
      this.signal.throwIfAborted()
      try{this.auth=await load(this.r.home,this.id)}catch{
        if(auto)fail('读取设备凭证失败，请重新配对。')
        unread=true
        this.auth=null // 自己点的连接：旧凭证读不出来就当没配过，往下重新配对
      }
      this.signal.throwIfAborted()
      if(this.auth){
        const [auth,ip]=this.auth.split('@'),[id,token,extra]=auth.split('.')
        this.auth=extra===undefined&&device.test(id)&&key.test(token)&&isIPv4(ip)?auth:null
        if(this.auth)this.ip=this.trusted(ip)
      }
      if(auto){ // 开机自己连：配过对才连，不替用户重新申请
        if(!this.auth){this.abort();this.h.task=null;return this.r.change(this.h,'off')}
        await this.listen()
        this.r.change(this.h,'retrying')
        return this.retry(true)
      }
      if(!this.auth||!await this.hello()){
        this.signal.throwIfAborted()
        if(!unread)drop(this.r.home,this.id) // 只是一时没读出来就留着，配好会盖掉
        this.auth=null
        await this.resolve()
        await this.pair()
      }
      this.signal.throwIfAborted()
      await this.listen()
      this.signal.throwIfAborted()
      this.connected()
    }catch(e){this.error(message(e))}
  }
  connected(){
    this.signal.throwIfAborted()
    this.misses=0
    this.r.keep(this.h,true)
    this.r.change(this.h,'connected')
    this.timer=setTimeout(()=>this.poke(),this.r.beat)
  }
  async poke(){
    if(this.busy||this.signal.aborted)return
    this.busy=true
    clearTimeout(this.timer)
    try{
      if(!await this.hello())return this.revoke()
      this.misses=0
    }catch(e){
      if(this.signal.aborted)return
      if(++this.misses>=3){
        this.cut()
        this.r.change(this.h,'retrying',{message:message(e)})
        return this.retry()
      }
    }finally{this.busy=false}
    this.timer=setTimeout(()=>this.poke(),this.r.beat)
  }
  async retry(now){
    const {delays}=this.r
    for(let i=0;!this.signal.aborted;i++){
      try{
        if(!now||i)await wait(delays[Math.min(i,delays.length-1)],null,{signal:this.signal})
        if(!await this.hello())return this.revoke()
        return this.connected()
      }catch(e){
        if(!this.signal.aborted)this.r.change(this.h,'retrying',{message:message(e)})
      }
    }
  }
  forward(req,res,slot){
    const {method,headers:h,url}=req,port=this.h.base+slot
    if(![local+':'+port,'localhost:'+port].includes(h.host)||req.headersDistinct.host?.length!==1)return reject(res,403)
    if(!url.startsWith('/')||/[\x00-\x20\x7f]/.test(url))return reject(res,400)
    if(slot&&!['GET','HEAD'].includes(method))return reject(res,405)
    if(!slot&&method!=='GET'&&(h['x-ai-hub']!=='1'||'origin' in h&&h.origin!=='http://'+h.host))return reject(res,403)
    // 门会先解码再消去 ..，预览也不能借路径跳回总管。
    const parts=[]
    try{
      for(const p of decodeURIComponent(url.split('?')[0]).replaceAll('\\','/').split('/')){
        if(p==='..'){
          if(slot&&!parts.length)return reject(res,403)
          parts.pop()
        }else if(p&&p!=='.')parts.push(p)
      }
    }catch{return reject(res,400)}
    const first=parts[0]?.toLowerCase()
    const demo=method==='GET'&&/^\/api\/items\/[^/?]+\/widget\?(?:.*&)?inner=[0-9a-f]{32}(?:&|$)/.test(url) // 演示的里层，一次性口令由那头查
    if(!slot&&!demo&&(first==='gate'||first==='preview'||first==='api'&&['cross-site','same-site'].includes(h['sec-fetch-site'])))return reject(res,403)
    if(this.signal.aborted||this.h.state!=='connected')return reject(res,502)
    const headers={authorization:'Bearer '+this.auth,'x-ai-hub-base':String(this.h.base)}
    for(const name of allowed)if(name in h)headers[name]=h[name]
    const path=slot?'/preview/'+slot+url:url
    const upstream=http.request({host:this.ip,port:this.port,path,method,headers,agent:false},reply=>{
      reply.on('error',()=>res.destroy())
      if(reply.statusCode<200||reply.statusCode>599){
        reply.destroy()
        return reject(res,502)
      }
      if(reply.statusCode===401){
        reply.destroy()
        return this.revoke()
      }
      const out={}
      const token=this.auth.split('.')[1]
      for(const name of returned){
        const value=reply.headers[name]
        if(value&&!String(value).includes(token))out[name]=value
      }
      // 里外两层的演示和预览，里层地址写的是那台电脑的端口，换成这边的
      const parent=this.r.port(),csp=out['content-security-policy']?.replace(/frame-src http:\/\/127\.0\.0\.1:\d+;/,'frame-src http://'+h.host+';')
      if(csp)out['content-security-policy']=csp
      if(csp&&!slot)out['content-security-policy']=csp.replace(/(^|;)\s*frame-ancestors\b[^;]*/gi,
        "$1 frame-ancestors 'self' http://127.0.0.1:"+parent+' http://localhost:'+parent)
      res.writeHead(reply.statusCode,out)
      res.flushHeaders()
      reply.pipe(filter(Buffer.from(token))).pipe(res)
    })
    this.active.add(upstream)
    upstream.on('close',()=>this.active.delete(upstream))
    upstream.on('error',()=>reject(res,502))
    res.on('close',()=>upstream.destroy())
    req.on('error',()=>upstream.destroy())
    req.pipe(upstream)
  }
}
