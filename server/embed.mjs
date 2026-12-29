// 点会话里的链接时先问一声网站让不让嵌进面板，不让就直接用浏览器开，免得右侧一片白
import {isIP} from 'node:net'
import {lookup} from 'node:dns/promises'

const seen=new Map()
const inner=ip=>/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip)||/^(::|f[cde])/i.test(ip)
const refuses=h=>{
  if(/^\s*(deny|sameorigin|allow-from)/i.test(h.get('x-frame-options')||''))return true
  const m=/(?:^|[;,])\s*frame-ancestors\s+([^;,]*)/i.exec(h.get('content-security-policy')||'')
  return !!m&&!m[1].trim().split(/\s+/).some(x=>x==='*'||x==='http:')
}

// 只对外网域名发 HEAD，查不出来就当能嵌，照旧打开
export async function canEmbed(value,{get=fetch,dns=lookup,ms=1500}={}){
  let url
  try{url=new URL(value)}catch{return true}
  const key=url.origin+url.pathname,old=seen.get(key)
  if(old&&Date.now()-old.at<3600000)return old.ok
  const signal=AbortSignal.timeout(ms)
  const work=(async()=>{
    for(let i=0;i<4;i++){
      if(url.protocol!=='https:'||url.port||url.username||isIP(url.hostname.replace(/^\[|\]$/g,''))||!/\.[a-z][a-z0-9-]+$/i.test(url.hostname)||/\.(local|localhost|internal|lan|home|test|arpa)$/i.test(url.hostname))return true
      if((await dns(url.hostname,{all:true})).some(a=>inner(a.address)))return true
      const r=await get(url,{method:'HEAD',redirect:'manual',signal,credentials:'omit'})
      const to=r.status>=300&&r.status<400&&r.headers.get('location')
      if(!to){
        const ok=!refuses(r.headers)
        if(seen.size>500)seen.clear()
        seen.set(key,{ok,at:Date.now()})
        return ok
      }
      url=new URL(to,url)
    }
    return true
  })().catch(()=>true)
  let timer
  return Promise.race([work,new Promise(r=>{timer=setTimeout(r,ms,true)})]).finally(()=>clearTimeout(timer))
}
