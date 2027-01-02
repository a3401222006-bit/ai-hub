import {safe} from './card.mjs'
import {quotaUsed} from './auto.mjs'
import {HubError} from './snapshot.mjs'

import {defaults} from './agents.mjs'
const identify=(names,name)=>Object.keys(names).find(id=>names[id].toLowerCase()===name.toLowerCase())
const bad=message=>new HubError(400,'bad_group',message)

export function mentions(text,names=defaults){
  const found=new Set()
  // 代码围栏没闭合时一直忽略到末尾，行内代码按相同长度的反引号配对。
  let fence
  const plain=text.split(/\r?\n/).map(line=>{
    const mark=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line)
    if(fence){
      if(mark&&mark[1][0]===fence[0]&&mark[1].length>=fence.length&&!mark[2].trim())fence=null
      return ''
    }
    if(mark){fence=mark[1];return ''}
    return line
  }).join('\n').replace(/(?<!\x60)(\x60+)(?!\x60)[\s\S]*?(?<!\x60)\1(?!\x60)/g,' ')
  const choices=Object.values(names).sort((a,b)=>b.length-a.length).map(RegExp.escape)
  const pattern=new RegExp('(?<![\\w./@-])@('+choices.join('|')+')(?![\\w./-])','gi')
  for(const m of plain.matchAll(pattern))found.add(identify(names,m[1]))
  return [...found]
}

export function validate(chat,g,old){
  const {members,host}=g??{}
  if(!Array.isArray(members)||members.length<2||members.some(id=>!chat.agents.known(id)&&!old?.members.includes(id))||new Set(members).size!==members.length)
    throw bad('群聊至少选两家，每家只能选一次。')
  if(!members.includes(host))throw bad('请从群成员里选主持人。')
  for(const id of members)if(!old?.members.includes(id))chat.cmd(id)
  return {members,host}
}

export function route(chat,grp,b){
  const all=chat.agents.names()
  const names={...Object.fromEntries(grp.members.map(id=>[id,all[id]])),...all} // 有重名时先认群里的
  const list=mentions(b.text,names)
  if(!list.length)list.push(grp.host)
  for(const id of list){
    if(!grp.members.includes(id))throw bad(names[id]+' 不在群里。')
    chat.cmd(id)
  }
  const multi=list.length>1
  const relay={n:0,from:null,multi}
  const tail=list.slice(1).map(to=>({to,relay:{...relay,hidden:true},text:b.text,images:b.images,decisions:b.decisions,force:b.force===true,auto:b.auto===true,pick:null,model:null,effort:null}))
  return {...b,provider:list[0],role:null,model:null,effort:null,grp,to:list[0],relay,tail}
}

export function rules(grp,names=defaults){
  return '群里有 '+grp.members.map(id=>names[id]).join('、')+'，由 '+names[grp.host]+' 主持。直接回答，不要客套，没必要别叫人。确需其他成员接力时，只在最后一个非空行写【@成员名】一句话交代，不能叫自己。'
}

export function relay(chat,run,answer){
  const {grp,relay,provider}=run.o
  if(relay.multi||!answer)return
  const names=chat.agents.names()
  const m=/^【@(.+?)】(.+)$/i.exec(answer.trimEnd().split('\n').at(-1))
  if(!m||!m[2].trim())return
  const to=identify(names,m[1])
  if(to===provider||!grp.members.includes(to))return
  if(relay.n>=3)return '已接力 3 次，轮到你发言'
  try{chat.cmd(to)}catch{return names[to]+' 未安装，无法接力，轮到你发言。'}
  if(quotaUsed(chat.db,to)>=chat.settings.values.lowQuota)return names[to]+' 额度已到提醒线，无法接力，轮到你发言。'
  const n=relay.n+1
  const task=safe(m[2].trim()).slice(0,2000).replace(/[\uD800-\uDBFF]$/,'')
  const text='【群里 · '+names[provider]+' 叫你】\n'+task+(n===3?'\n这是最后一次接力，请直接收尾':'')+'\n【交代到此】'
  run.queue.push({to,text,images:[],auto:run.o.auto,pick:null,model:null,effort:null,relay:{n,from:provider,multi:false,hidden:true}})
}
