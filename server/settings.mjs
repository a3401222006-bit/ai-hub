import {builtin,external} from './agents.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {randomUUID} from 'node:crypto'

export const ROLES={decide:'拍板',do:'执行',advise:'军师',review:'复核'}
const roles={
  decide:{provider:'claude',model:'opus',effort:'',readOnly:false,prompt:'你负责拍板：先弄清目标，再给一个明确的决定和理由，说明放弃了什么。涉及钱、目标、内容取舍的问用户。'},
  do:{provider:'codex',model:'gpt-6.2-sol',effort:'medium',readOnly:false,prompt:'你负责执行：按要求做完，不扩大范围。做完贴出验收命令和输出原文，没做到的直说。'},
  advise:{provider:'antigravity',model:'gemini-4-neon-high',effort:'',readOnly:true,prompt:'你是军师：出主意、找漏洞、说风险和更简单的做法。只看不改。'},
  review:{provider:'codex',model:'gpt-6.2-sol',effort:'medium',readOnly:true,prompt:'你负责复核：找真会出错的地方，每条给证据（文件和行号）。没问题就直说，别凑数。'}
}
export function effectiveRole(role,members){
  return !role||members.includes(role.provider)?role:{...role,provider:members[0],model:'',effort:''}
}
export const defaultProvider=key=>roles[key].provider
function exact(v,sample){
  if(!v||typeof v!=='object'||Array.isArray(v))return false
  const keys=Object.keys(sample)
  return Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
}
function validRoles(v){
  return exact(v,roles)&&Object.entries(v).every(([k,r])=>exact(r,roles[k])&&
    (builtin(r.provider)||external(r.provider))&&
    typeof r.model==='string'&&(!r.model||/^\w[\w.:[\]/@-]{0,79}$/.test(r.model))&&
    typeof r.effort==='string'&&(!r.effort||/^[a-z]{1,10}$/.test(r.effort))&&
    typeof r.prompt==='string'&&r.prompt.length<=500&&typeof r.readOnly==='boolean'&&(k!=='review'||r.readOnly))
}
const choices={
  bark:[false,true],barkWhen:['away','always'],barkEvents:['all','wait'],quietFrom:[''],quietTo:[''],
  roles:[roles],
  style:['claude-dark','claude-light','kanagawa','catppuccin','rose-pine','tokyonight','terminal','rack','chart','day'],
  fontSize:['normal','small','large','xlarge'],density:['comfy','compact'],sendKey:['enter','ctrl-enter'],
  busyMode:['steer','queue','interrupt'],autoPick:[true,false],lowQuota:[70],snapshotDays:[30],
  notify:[false,true],delegate:[false,true],autoReview:[false,true],reviewer:['auto'],
  decisionHint:[true,false]
}
const defaults=Object.fromEntries(Object.entries(choices).map(([k,v])=>[k,v[0]]))
function valid(k,v){
  if(k==='quietFrom'||k==='quietTo')return typeof v==='string'&&(!v||/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))
  if(k==='reviewer')return v==='auto'||builtin(v)||external(v)
  if(k==='roles')return validRoles(v)
  if(k==='lowQuota')return Number.isInteger(v)&&v>=50&&v<=95
  if(k==='snapshotDays')return Number.isInteger(v)&&v>=0&&v<=365
  return Object.hasOwn(choices,k)&&choices[k].includes(v)
}
function merge(current,body){
  if(!body||typeof body!=='object'||Array.isArray(body))return null
  const next={...current}
  for(const [k,v] of Object.entries(body)){
    if(!Object.hasOwn(defaults,k)||v!==null&&!valid(k,v))return null
    next[k]=structuredClone(v??defaults[k])
  }
  return next
}
export class Settings{
  constructor(home,agents){
    this.agents=agents
    this.file=path.join(home,'settings.json')
    this.values=structuredClone(defaults)
    try{
      const values=merge(structuredClone(defaults),JSON.parse(fs.readFileSync(this.file,'utf8')))
      if(!values)throw Error()
      this.values=values
    }catch(e){
      if(e.code!=='ENOENT')try{fs.renameSync(this.file,path.join(home,'settings.bad.json'))}catch{}
    }
  }
  view(){return {settings:this.values,defaults,jevKey:!!process.env.TYPESAFE_API_KEY}}
  patch(body){
    const next=merge(this.values,body)
    if(!next)return null
    const allowed=(id,old)=>id===old||builtin(id)||this.agents?.known(id)
    if(!allowed(next.reviewer,this.values.reviewer)||Object.entries(next.roles).some(([key,x])=>!allowed(x.provider,this.values.roles[key].provider)))return null
    const diff=Object.fromEntries(Object.entries(next).filter(([k,v])=>!isDeepStrictEqual(v,defaults[k])))
    const tmp=this.file+'.'+randomUUID()
    try{
      fs.writeFileSync(tmp,JSON.stringify(diff,null,2)+'\n',{flag:'wx'})
      fs.renameSync(tmp,this.file)
    }finally{fs.rmSync(tmp,{force:true})}
    this.values=next
    return this.view()
  }
}
