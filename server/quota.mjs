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
async function codex(cmd){
  const p=await launch(cmd,['app-server'],os.homedir())
  const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
  const timer=setTimeout(()=>p.kill(),30000)
  try{
    await c.call('initialize',{clientInfo:{name:'ai-hub',version:'0.2.0'}})
    c.notify('initialized')
    const l=(await c.call('account/rateLimits/read')).rateLimits
    return [l.primary,l.secondary].filter(Boolean).map(w=>[`codex/${w.windowDurationMins}m`,w.usedPercent,w.resetsAt?w.resetsAt*1000:null])
  }finally{clearTimeout(timer);p.kill()}
}
async function antigravity(cmd){
  const {stdout}=await promisify(execFile)(cmd[0],[...cmd.slice(1),'usage'],{windowsHide:true,timeout:30000,env:await childEnv()})
  return stdout.split('\n').map(l=>l.trim().split('\t')).filter(x=>x[0]==='Gemini Models'&&/^[\d.]+%$/.test(x[2])).map(([,name,left,at])=>['gemini/'+(/^Five/.test(name)?'300m':'10080m'),100-parseFloat(left),Date.parse(at)||null])
}
export const readers={claude,codex,antigravity}
