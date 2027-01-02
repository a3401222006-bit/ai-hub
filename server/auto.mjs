import {builtin} from './agents.mjs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {mask} from './mask.mjs'

// 依据 Artificial Analysis 5.1 版（2026-12-28 抓取，分数/每题美元）：Sonnet 5.6 低 45.9/0.56、中 49.1/0.74，
// Opus 5.6 低 58.7/1.44、高 61.2/2.20、超高 62.1/3.48。Haiku 5.5 最高 34.2/2.28，被 Sonnet 低档全面压过；
// Opus 中档只比低档多 0.2 分
const claude=[
  {model:'sonnet',effort:'low'},{model:'sonnet',effort:'medium'},
  ...['low','high','xhigh'].map(effort=>({model:'opus',effort}))
]
// 要发到外面去，比界面上的遮盖更严：认证头、「密码=…」这类写法、长串随机字符也遮掉
const scrub=s=>mask(s.slice(0,20000)) // 先截短，免得超长的粘贴把后台卡住
  .replace(/((?:proxy-)?authorization["']?\s*[:=]).*/gi,'$1 [已遮住]')
  .replace(/\b(Basic|Bearer|Digest)\s+\S+/gi,'$1 [已遮住]')
  .replace(/((?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|密码|口令|密钥)["']?\s*(?:[=:：]|是|为)\s*)("(?:\\.|[^"\\\n])*(?:"|(?=\n|$))|'(?:\\.|[^'\\\n])*(?:'|(?=\n|$))|[^\s，；。]+)/gi,'$1[已遮住]')
  .replace(/(:\/\/[^\s/:@]+:)[^\s/@]+@/g,'$1[已遮住]@')
  .replace(/[\w+/=-]{32,}/g,x=>/\d/.test(x)&&/[a-z]/i.test(x)?'[已遮住]':x)
const router=()=>import(pathToFileURL(process.env.MODEL_TRIAGE_ROUTER||path.join(os.homedir(),'.agents/skills/model-triage/scripts/router.mjs')))
const key=()=>process.env.TYPESAFE_API_KEY

export function tier(id,f,r){
  if(id==='codex')return r.triage(f)
  if(id==='antigravity')return r.geminiTier(f)??{model:'gemini-4-neon-high'}
  const {difficulty:d,stakes,kindConfidence,difficultyConfidence}=f
  const i=kindConfidence<0.5||difficultyConfidence<0.5?2:d<1?0:d<2?1:d<2.8?2:d<3.5?3:4
  return claude[stakes>=1.6?Math.max(3,i):i]
}

export const quotaPool=(provider,window)=>(provider==='antigravity'?'gemini':provider)+'/'+window
export function latestQuota(db,provider,window){
  const q=db.prepare('SELECT used_pct,resets_at FROM quotas WHERE provider=? AND pool=? ORDER BY taken_at DESC,rowid DESC LIMIT 1').get(provider,quotaPool(provider,window))
  if(q?.used_pct!=null)return q
}

export function quotaUsed(db,provider,now=Date.now()){
  if(!builtin(provider))return null
  let max=null
  for(const w of ['300m','10080m']){
    const q=latestQuota(db,provider,w)
    if(q&&(!q.resets_at||q.resets_at>now))max=Math.max(max??0,q.used_pct)
  }
  return max
}
const JEV_S=1.2 // 实测 Jev 回 451 要 0.25–0.8 秒；通了的话一般更快。超时就用本地规则，不拖发送
const RISK=/密码|口令|密钥|令牌|token|secret|api[ _-]?key|passw(?:or)?d|credential|账号|账户|帐号|银行|信用卡|转账|付款|支付|汇款|付费|购买|报税|身份证|护照|删除|刪除|清空|格式化|强制推送|force[ -]?push|rm\s+-rf|drop\s+(?:table|database)|reset\s+--hard|部署|上线|发布|生产环境|线上|deploy|production|提交作业|防火墙|路由器|注册表|\bsudo\b|\bssh\b/i
const SECURITY=/密码|口令|密钥|令牌|token|secret|api[ _-]?key|passw(?:or)?d|credential|账号|账户|帐号|防火墙|路由器|注册表|\bsudo\b|\bssh\b/i
const EMERGENCY=/被盗|被黑|入侵|泄露|泄漏|勒索|数据.{0,4}丢|宕机|挂了|无法登录|compromis|breach|ransom/i
const ERR=/报错|错误|异常|崩溃|失败|不工作|跑不通|error|exception|traceback|stack ?trace|\bbug\b|exit code|cannot|undefined/i
const FILE=/[\w.\\/-]+\.(?:m?[jt]sx?|py|cpp?|h|java|go|rs|json|ya?ml|html?|css|sql|md|sh|ps1|toml|cs|txt)\b/gi
const CODE=/```|\b(?:function|class|const|def|import|SELECT|git|npm|node|pip)\b|=>|函数|代码|程序|脚本|页面|按钮|样式|接口|测试|编译|仓库|分支|提交/
const HARD=/架构|重构|设计|方案|跨|整个|全部|所有|迁移|性能|并发|竞态|诊断|根因|为什么|原理|推导|证明/
const EASY=/改名|重命名|格式|翻译|错别字|typo|总结|润色|改写|颜色|文案/
// 不联网的粗估：字数、代码/文件/报错、难词、高风险词。不准时宁可估高（stakes 取高、拿不准就走中间档）
export function local(text){
  const t=text.trim(),len=Array.from(t).length,files=(t.match(FILE)??[]).length
  const code=CODE.test(t)||files>0,err=ERR.test(t),hard=HARD.test(t),easy=EASY.test(t)
  const emergency=EMERGENCY.test(t),risk=RISK.test(t)||emergency
  let d=len<30?1.0:len<100?1.2:len<300?1.6:len<800?2:2.5
  if(code)d+=0.4
  if(err)d+=0.5
  if(files>=3)d+=0.6;else if(files>=2)d+=0.3
  if(hard)d+=0.5
  if(easy)d-=0.4
  const kind=SECURITY.test(t)||emergency?'security':code||err?'coding':/翻译|改写|润色|总结|摘要|改.{0,2}文案/.test(t)?'language':hard?'reasoning':/[?？]\s*$/.test(t)&&len<80?'knowledge':len<40?'language':'coding'
  const known=code||err||hard||easy||risk||len<40||kind!=='coding'
  return {kind,difficulty:Math.round(Math.min(4,Math.max(0,d))*100)/100,stakes:emergency?2.6:risk?2:code?1.2:0.6,kindConfidence:known?1:0.4,difficultyConfidence:known?1:0.4}
}
// 不再让 GPT 判断：它要多花十几秒，挡在发送前面。Jev 能通就用它（限时），否则本地规则
async function judge(chat,r,task){
  const mine=local(task)
  if(chat.classify)return [await chat.classify(task)]
  if(key()&&!(chat.jevOff>Date.now()))try{
    const f=await Promise.race([(r??await router()).classifyWithJev(task,{key:key(),timeout:JEV_S}),new Promise((_,no)=>setTimeout(()=>no(Error('Jev TimeoutError')),JEV_S*1000+300).unref())]) // 自己也掐一道，免得它不认超时
    return [{...f,stakes:Math.max(f.stakes,mine.stakes)}] // 高风险词本地也认，取高的
  }catch(e){chat.jevOff=Date.now()+(/Timeout|Abort/.test(e?.message)?60000:600000)} // 超时只歇一分钟；451 之类歇十分钟
  return [mine,'，由本地规则估算']
}

// 用户 2026-12-29 定：Claude 固定这一档，不按难度换
const fixed={model:'opus',effort:'medium'}
const offers=async(chat,id,model)=>(await (chat.cached?chat.cached(id):chat.list(id))).some(m=>m.id===model)
const missing=()=>({model:null,effort:null,pick:{reason:'未找到所选模型，已改用默认模型'}})
async function choose(chat,{provider:id,text,threadId},last){
  if(id==='claude'&&chat.settings.values.claudePick==='fixed')
    return await offers(chat,id,fixed.model)?{...fixed,pick:{reason:'Claude 当前固定使用 Opus 中档，可在设置中改为按难度自动选择'}}:missing()
  const {model:native,effort}=!last&&chat.db.prepare('SELECT u.model,u.effort FROM usage u JOIN natives n ON n.id=u.native_ref WHERE n.thread_id=? AND n.provider=? ORDER BY u.at DESC LIMIT 1').get(threadId,id)||{}
  const r=id==='claude'?null:await router()
  const table=(id==='claude'?claude:id==='codex'?r.ROUTES:r.GEMINI_ROUTES)??[]
  const rank=x=>!x?-1:table.findIndex(t=>t.model===x.model&&(t.effort??null)===x.effort)
  // 在原应用里聊开的会话，总管没派过活：看它原来用什么模型，别接过来就换成便宜的，还要重读一遍上文
  if(!last&&native)last=table.find(t=>native===t.model&&(!effort||effort===t.effort)||native.includes('-'+t.model+'-'))
  const prev=rank(last)
  let choice,reason,stakes,cut=false
  if(prev>=0&&Array.from(text.trim()).length<12){
    choice=last
    reason='消息较短，沿用上一轮的模型和思考强度'
    stakes=last.pick?.stakes
    cut=!!last.pick?.cut // 上一轮已经降过，别每说一次「继续」就再降一档
  }else{
    const task=Array.from(scrub(text)).slice(0,6000).join('')
    const [f,by='']=await judge(chat,r,task)
    if(!Number.isFinite(f?.difficulty)||!Number.isFinite(f.stakes))throw Error()
    choice=tier(id,f,r)
    stakes=f.stakes
    reason='难度 '+f.difficulty.toFixed(1)+(f.stakes>=1.6?'，此任务需谨慎处理':'，按任务难度选择思考强度')+by
    if(prev>rank(choice)){
      choice=last
      reason='沿用上一轮档位，避免重新读取前文'
    }
  }
  const pct=quotaUsed(chat.db,id)
  if(!cut&&pct>=chat.settings.values.lowQuota&&stakes<1.6&&rank(choice)>0){
    choice=table[rank(choice)-1]
    cut=true
    reason='额度已使用 '+Math.round(pct)+'%，降低一档'
  }
  if(!await offers(chat,id,choice.model))return missing()
  return {model:choice.model,effort:choice.effort??null,pick:{reason,stakes,...cut&&{cut}}}
}

export async function auto(chat,o){
  if(!builtin(o.provider))return {model:o.model??null,effort:o.effort??null,pick:null}
  const last=chat.db.prepare('SELECT model,effort,pick FROM runs WHERE thread_id=? AND provider=? AND sent=1 ORDER BY started_at DESC,rowid DESC LIMIT 1').get(o.threadId,o.provider)
  if(last)last.pick=JSON.parse(last.pick??null)
  try{return await choose(chat,o,last)}
  catch{
    const why='未能判断'
    return {model:last?.model??null,effort:last?.effort??null,pick:{reason:why+(last?'，沿用上一轮':'，使用默认模型')}}
  }
}
