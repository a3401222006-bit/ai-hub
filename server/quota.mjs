// 三家额度：直接问各自的命令行，查询不花额度。Codex 另外还会从会话文件里读到。
import os from 'node:os'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {launch,rpc,childEnv} from './cli.mjs'

async function claude(cmd){
  const p=await launch(cmd,['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--no-session-persistence','--safe-mode'],os.homedir())
  try{
    const r=await new Promise((ok,no)=>{
      setTimeout(()=>no(new Error('超时')),30000).unref()
      p.exited.then(()=>no(new Error('没有返回')))
      p.onMessage(m=>{if(m.type==='control_response')ok(m.response.response?.rate_limits)})
      p.send({type:'control_request',request_id:'usage',request:{subtype:'get_usage'}})
    })
    return [['five_hour','300m'],['seven_day','10080m']].filter(([k])=>r?.[k]?.utilization!=null).map(([k,w])=>['claude/'+w,r[k].utilization,Date.parse(r[k].resets_at)||null])
  }finally{p.kill()}
}
async function codexCall(cmd,use){
  const p=await launch(cmd,['app-server'],os.homedir())
  const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
  const timer=setTimeout(()=>p.kill(),30000)
  try{
    await c.call('initialize',{clientInfo:{name:'ai-hub',version:'0.2.0'}})
    c.notify('initialized')
    return await use(c)
  }finally{clearTimeout(timer);p.kill()}
}
const codex=cmd=>codexCall(cmd,async c=>{
  const r=await c.call('account/rateLimits/read'),l=r.rateLimits
  const rows=[l.primary,l.secondary].filter(Boolean).map(w=>[`codex/${w.windowDurationMins}m`,w.usedPercent,w.resetsAt?w.resetsAt*1000:null])
  rows.cards=resetCards(r.rateLimitResetCredits)
  return rows
})
// GPT 的重置卡：{count, list}；list 为 null 是只知道张数。旧版 Codex 没有这一项，返回 null
export function resetCards(r){
  const count=Number(r?.availableCount)
  if(r?.availableCount==null||!Number.isSafeInteger(count)||count<0)return null
  const text=x=>typeof x==='string'&&x.trim()?x.trim().slice(0,200):null
  const list=Array.isArray(r.credits)?r.credits.filter(c=>typeof c?.id==='string'&&c.id&&c.status==='available')
    .map(c=>({id:c.id,title:text(c.title),about:text(c.description),expiresAt:Number.isFinite(c.expiresAt)?c.expiresAt*1000:null}))
    .sort((a,b)=>(a.expiresAt??Infinity)-(b.expiresAt??Infinity)):null
  return {count,list}
}
// 用掉一张。idempotencyKey 一样就算同一次，重试不会多扣
export const redeem=(cmd,idempotencyKey,creditId)=>codexCall(cmd,async c=>(await c.call('account/rateLimitResetCredit/consume',{idempotencyKey,creditId})).outcome)
async function antigravity(cmd){
  const {stdout}=await promisify(execFile)(cmd[0],[...cmd.slice(1),'usage'],{windowsHide:true,timeout:60000,env:await childEnv()})
  return stdout.split('\n').map(l=>l.trim().split('\t')).filter(x=>x[0]==='Gemini Models'&&/^[\d.]+%$/.test(x[2])).map(([,name,left,at])=>['gemini/'+(/^Five/.test(name)?'300m':'10080m'),100-parseFloat(left),Date.parse(at)||null])
}
export const readers={claude,codex,antigravity}
