import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {mask} from './mask.mjs'
import {launch} from './cli.mjs'

const claude=[
  {model:'haiku',effort:null},{model:'sonnet',effort:'medium'},
  ...['medium','high','xhigh'].map(effort=>({model:'opus',effort}))
]
// 要发到外面去，比界面上的遮盖更严：认证头、「密码=…」这类写法、长串随机字符也遮掉
const scrub=s=>mask(s.slice(0,20000)) // 先截短，免得超长的粘贴把后台卡住
  .replace(/((?:proxy-)?authorization["']?\s*[:=]).*/gi,'$1 [已遮住]')
  .replace(/\b(Basic|Bearer|Digest)\s+\S+/gi,'$1 [已遮住]')
  .replace(/((?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|密码|口令|密钥)["']?\s*(?:[=:：]|是|为)\s*)("[^"\n]*"|'[^'\n]*'|[^\s，；。]+)/gi,'$1[已遮住]')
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

// Jev 用不了时的备用：问法和模型照 model-triage 的 classifyWithCodex，它那个是同步的，会卡住整个后台
async function askGPT(r,cmd,task,onProc){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ai-hub-pick-')),schema=path.join(dir,'schema.json')
  const int=l=>({type:'integer',minimum:0,maximum:l.length-1}),bool={type:'boolean'}
  const properties={kind:{type:'string',enum:Object.keys(r.KINDS)},difficulty:int(r.DIFFICULTY),stakes:int(r.STAKES),clear_done:bool,decision:bool,copy:bool}
  let p,timer
  try{
    fs.writeFileSync(schema,JSON.stringify({type:'object',additionalProperties:false,required:Object.keys(properties),properties}))
    // --ephemeral 不留会话；不读用户配置，省得把 MCP 都启动一遍
    p=await launch(cmd,['exec','--json','--ephemeral','--skip-git-repo-check','--ignore-user-config','-s','read-only','-C',dir,'-m',r.CODEX_CLASSIFIER.model,
      '-c',`model_reasoning_effort="${r.CODEX_CLASSIFIER.effort}"`,'--output-schema',schema,'-'],dir)
    timer=setTimeout(()=>p.kill(),GPT_MS)
    onProc?.(p)
    const answer=new Promise((ok,no)=>{ // 拿到答案就用，等它自己退出还要好几秒
      p.onMessage(m=>{if(m.type==='item.completed'&&m.item?.type==='agent_message')ok(m.item.text)})
      p.exited.then(()=>no(Error('GPT 没判断出来')))
    })
    p.end(r.routingPrompt(task))
    return JSON.parse(await answer)
  }finally{
    clearTimeout(timer)
    p?.kill()
    Promise.resolve(p?.exited).then(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})).catch(()=>{}) // 退干净了才删得掉
  }
}
const GPT_MS=30000
export function used(chat,id){ // 5 小时额度用了多少；过了重置时间的不算
  const q=chat.db.prepare('SELECT used_pct,resets_at FROM quotas WHERE provider=? AND pool=? ORDER BY taken_at DESC LIMIT 1').get(id,(id==='antigravity'?'gemini':id)+'/300m')
  return q&&(!q.resets_at||q.resets_at>Date.now())?q.used_pct:0
}
async function judge(chat,r,task,onProc){
  if(chat.classify)return [await chat.classify(task)]
  if(key()&&!(chat.jevOff>Date.now()))try{return [await r.classifyWithJev(task,{key:key(),timeout:8})]}
    catch{chat.jevOff=Date.now()+600000} // 十分钟内不再试，免得每句都白等
  if(used(chat,'codex')>=chat.settings.values.lowQuota)throw Error('Jev 用不了，GPT 额度也不多了')
  return [await askGPT(r,chat.cmd('codex'),task,onProc),'，GPT 判断的']
}

async function choose(chat,{provider:id,text},last,onProc){
  const r=id==='claude'&&chat.classify?null:await router()
  const table=(id==='claude'?claude:id==='codex'?r.ROUTES:r.GEMINI_ROUTES)??[]
  const rank=x=>!x?-1:table.findIndex(t=>t.model===x.model&&(t.effort??null)===x.effort)
  const prev=rank(last)
  let choice,reason,stakes,cut=false
  if(prev>=0&&Array.from(text.trim()).length<12){
    choice=last
    reason='这句话很短，沿用上一轮的模型和强度'
    stakes=last.pick?.stakes
    cut=!!last.pick?.cut // 上一轮已经降过，别每说一次「继续」就再降一档
  }else{
    const task=Array.from(scrub(text)).slice(0,6000).join('')
    const [f,by='']=await judge(chat,r,task,onProc)
    if(!Number.isFinite(f?.difficulty)||!Number.isFinite(f.stakes))throw Error()
    choice=tier(id,f,r)
    stakes=f.stakes
    reason='难度 '+f.difficulty.toFixed(1)+(f.stakes>=1.6?'，这件事要格外小心':'，按任务难度选档')+by
    if(prev>rank(choice)){
      choice=last
      reason='沿用上一轮的档位，省得重新读上文'
    }
  }
  const pct=used(chat,id)
  if(!cut&&pct>=chat.settings.values.lowQuota&&stakes<1.6&&rank(choice)>0){
    choice=table[rank(choice)-1]
    cut=true
    reason='额度已用 '+Math.round(pct)+'%，降一档'
  }
  if(!(await chat.list(id)).some(m=>m.id===choice.model))
    return {model:null,effort:null,pick:{reason:'找不到选中的模型，用默认模型'}}
  return {model:choice.model,effort:choice.effort??null,pick:{reason,stakes,...cut&&{cut}}}
}

export async function auto(chat,o,onProc){
  const last=chat.db.prepare('SELECT model,effort,pick FROM runs WHERE thread_id=? ORDER BY started_at DESC,rowid DESC LIMIT 1').get(o.threadId)
  if(last)last.pick=JSON.parse(last.pick??null)
  try{return await choose(chat,o,last,onProc)}
  catch(e){
    const why=/额度/.test(e?.message)?e.message:'没判断出来'
    return {model:last?.model??null,effort:last?.effort??null,pick:{reason:why+(last?'，沿用上一轮':'，用默认模型')}}
  }
}
