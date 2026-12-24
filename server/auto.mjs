import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {mask} from './mask.mjs'

const claude=[
  {model:'haiku',effort:null},{model:'sonnet',effort:'medium'},
  ...['medium','high','xhigh'].map(effort=>({model:'opus',effort}))
]
const router=()=>import(pathToFileURL(process.env.MODEL_TRIAGE_ROUTER||path.join(os.homedir(),'.agents/skills/model-triage/scripts/router.mjs')))
const key=()=>process.env.TYPESAFE_API_KEY

export function tier(id,f,r){
  if(id==='codex')return r.triage(f)
  if(id==='antigravity')return r.geminiTier(f)??{model:'gemini-4-neon-high'}
  const {difficulty:d,stakes,kindConfidence,difficultyConfidence}=f
  const i=kindConfidence<0.5||difficultyConfidence<0.5?2:d<1?0:d<2?1:d<2.8?2:d<3.5?3:4
  return claude[stakes>=1.6?Math.max(3,i):i]
}

async function choose(chat,{provider:id,threadId,text},last){
  if(!chat.classify&&!key()&&!last)throw Error()
  const r=id==='claude'&&chat.classify?null:await router()
  const table=(id==='claude'?claude:id==='codex'?r.ROUTES:r.GEMINI_ROUTES)??[]
  const rank=x=>!x?-1:table.findIndex(t=>t.model===x.model&&(t.effort??null)===x.effort)
  const prev=rank(last)
  let choice,reason
  if(prev>=0&&Array.from(text.trim()).length<12){
    choice=last
    reason='这句话很短，沿用上一轮的模型和强度'
  }else{
    const title=chat.db.prepare('SELECT title FROM threads WHERE id=?').get(threadId)?.title
    const task=(title?'会话标题：'+mask(title).slice(0,600)+'\n':'')+Array.from(mask(text)).slice(0,6000).join('')
    if(!chat.classify&&!key())throw Error()
    const f=await (chat.classify?chat.classify(task):r.classifyWithJev(task,{key:key(),timeout:8}))
    if(!Number.isFinite(f?.difficulty)||!Number.isFinite(f.stakes))throw Error()
    choice=tier(id,f,r)
    reason='难度 '+f.difficulty.toFixed(1)+(f.stakes>=1.6?'，这件事要格外小心':'，按任务难度选档')
    if(prev>rank(choice)){
      choice=last
      reason='沿用上一轮的档位，省得重新读上文'
    }
    const pool=(id==='antigravity'?'gemini':id)+'/300m'
    const q=chat.db.prepare('SELECT used_pct,resets_at FROM quotas WHERE provider=? AND pool=? ORDER BY taken_at DESC LIMIT 1').get(id,pool)
    if(q&&(!q.resets_at||q.resets_at>Date.now())&&q.used_pct>=chat.settings.values.lowQuota&&f.stakes<1.6&&rank(choice)>0){
      choice=table[rank(choice)-1]
      reason='额度已用 '+Math.round(q.used_pct)+'%，降一档'
    }
  }
  if(!(await chat.list(id)).some(m=>m.id===choice.model))
    return {model:null,effort:null,pick:{reason:'找不到选中的模型，用默认模型'}}
  return {model:choice.model,effort:choice.effort??null,pick:{reason}}
}

export async function auto(chat,o){
  const last=chat.db.prepare('SELECT model,effort FROM runs WHERE thread_id=? ORDER BY started_at DESC,rowid DESC LIMIT 1').get(o.threadId)
  let timer
  try{
    return await Promise.race([choose(chat,o,last),new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error()),8000)})])
  }catch(e){
    const why=/HTTP 451/.test(e?.message)?'Jev 在这个地区用不了':'没判断出来'
    return {model:last?.model??null,effort:last?.effort??null,pick:{reason:why+(last?'，沿用上一轮':'，用默认模型')}}
  }finally{clearTimeout(timer)}
}
