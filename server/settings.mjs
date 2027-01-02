import {builtin,external} from './agents.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {randomUUID} from 'node:crypto'

export const ROLES={decide:'拍板',do:'执行',advise:'军师',review:'复核'}
const roles={
  decide:{provider:'',model:'',effort:'',readOnly:false,prompt:'你负责拍板：先弄清目标，再给一个明确的决定和理由，说明放弃了什么。涉及钱、目标、内容取舍的问用户。'},
  do:{provider:'',model:'',effort:'',readOnly:false,prompt:'你负责执行：按要求做完，不扩大范围。做完贴出验收命令和输出原文，没做到的直说。'},
  advise:{provider:'',model:'',effort:'',readOnly:true,prompt:'你是军师：出主意、找漏洞、说风险和更简单的做法。只看不改。'},
  review:{provider:'',model:'',effort:'',readOnly:true,prompt:'你负责复核：找真会出错的地方，每条给证据（文件和行号）。没问题就直说，别凑数。'}
}
export function effectiveRole(role,members){
  return !role?.provider||members.includes(role.provider)?role:{...role,provider:members[0],model:'',effort:''}
}
export function roleOf(values,key){
  if(Object.hasOwn(ROLES,key))return values.roles[key]
  return values.customRoles.find(r=>r.id===key&&!r.off)
}
export function roleName(values,key){
  return Object.hasOwn(ROLES,key)?ROLES[key]:values.customRoles.find(r=>r.id===key)?.name
}
export function roleNames(values){
  return {...ROLES,...Object.fromEntries(values.customRoles.filter(r=>!r.off).map(r=>[r.id,r.name]))}
}
export const needsRead=(key,r)=>r?.readOnly||key==='advise'||key==='review'

function exact(v,sample){
  if(!v||typeof v!=='object'||Array.isArray(v))return false
  const keys=Object.keys(sample)
  return Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
}
function validRole(r){
  return (r.provider===''&&!r.model&&!r.effort||builtin(r.provider)||external(r.provider))&&
    typeof r.model==='string'&&(!r.model||/^\w[\w.:[\]/@-]{0,79}$/.test(r.model))&&
    typeof r.effort==='string'&&(!r.effort||/^[a-z]{1,10}$/.test(r.effort))&&
    typeof r.prompt==='string'&&[...r.prompt].length<=2000&&typeof r.readOnly==='boolean'
}
function validRoles(v){
  return exact(v,roles)&&Object.entries(v).every(([k,r])=>exact(r,roles[k])&&validRole(r)&&(k!=='review'||r.readOnly))
}
function validCustom(list){
  if(!Array.isArray(list)||list.length>200)return false
  const ids=new Set(),names=new Set(),reserved=[...Object.values(ROLES),'普通','无','群规','同题对比']
  for(const r of list){
    if(!exact(r,{...roles.do,id:'',name:'',off:false})||!validRole(r)||typeof r.off!=='boolean')return false
    if(typeof r.id!=='string'||!/^c_[a-z0-9]{8}$/.test(r.id)||ids.has(r.id))return false
    ids.add(r.id)
    if(typeof r.name!=='string'||!r.name.trim()||[...r.name.trim()].length>12||/[\r\n【】:：·/@]/.test(r.name))return false
    const name=r.name.trim().toLowerCase()
    if(reserved.includes(name))return false
    if(r.off)continue
    if(names.has(name)||names.size>=30)return false
    names.add(name)
  }
  return true
}
export function validSidebar(v){
  const record=x=>x&&Object.getPrototypeOf(x)===Object.prototype
  const label=x=>typeof x==='string'&&!!x.trim()&&[...x.trim()].length<=40&&!/[\r\n\u2028\u2029]/.test(x)
  if(!record(v)||!exact({view:null,order:null,...v},{projects:{},sections:[],view:null,order:null})||!record(v.projects)||Object.keys(v.projects).length>300)return false
  const fields={
    name:label,sort:x=>['updated','created','name'].includes(x),within:x=>[0,1,7,30].includes(x),
    top:x=>typeof x==='boolean',archived:x=>typeof x==='boolean',
    hide:x=>Array.isArray(x)&&new Set(x).size===x.length&&x.every(k=>k==='time'||k==='tags')
  }
  const keyOk=k=>typeof k==='string'&&!['__proto__','constructor','prototype'].includes(k)&&[...k].length<=200
  if('order' in v&&(!Array.isArray(v.order)||v.order.length>300||new Set(v.order).size!==v.order.length||!v.order.every(keyOk)))return false
  const view={sort:fields.sort,within:fields.within,hide:fields.hide,scheduled:x=>typeof x==='boolean'}
  if('view' in v&&(!record(v.view)||Object.entries(v.view).some(([k,x])=>!Object.hasOwn(view,k)||!view[k](x))))return false
  for(const [key,p] of Object.entries(v.projects)){
    if(!keyOk(key)||!record(p))return false
    if(Object.entries(p).some(([k,x])=>!Object.hasOwn(fields,k)||!fields[k](x)))return false
  }
  if(!Array.isArray(v.sections)||v.sections.length>30)return false
  const ids=new Set(),threads=new Set()
  for(const s of v.sections){
    if(!record(s)||!exact(s,{id:'',name:'',threads:[]})||typeof s.id!=='string'||!/^s_[a-z0-9]{8}$/.test(s.id)||ids.has(s.id)||!label(s.name))return false
    ids.add(s.id)
    if(!Array.isArray(s.threads)||s.threads.length>1000)return false
    for(const id of s.threads){
      if(typeof id!=='string'||!id||threads.has(id))return false
      threads.add(id)
    }
  }
  return true
}
const choices={
  language:['auto','zh-CN','en','zh-TW','ja','ko','es','fr','de','pt-BR','ru'],
  sidebar:[{projects:{},sections:[]}],
  bark:[false,true],barkWhen:['away','always'],barkEvents:['all','wait'],quietFrom:[''],quietTo:[''],
  roles:[roles],customRoles:[[]],
  style:['claude-dark','claude-light','auto','terminal','gruvbox','wine','forest','chart','ocean','grape','sakura','cream','celadon','sky','lavender'],
  fontSize:['normal','small','large','xlarge'],density:['comfy','compact'],sendKey:['enter','ctrl-enter'],
  busyMode:['steer','queue','interrupt'],autoPick:[true,false],claudePick:['fixed','auto'],lowQuota:[70],snapshotDays:[30],
  notify:[false,true],delegate:[false,true],autoReview:[false,true],reviewer:['auto'],
  defaultPermission:['ask','read','auto','full'],decisionHint:[true,false],suggest:[true,false],autoUpdate:[true,false],desktopSync:[true,false]
}
// 删掉的风格换成最像的，不然整份设置会被当成坏文件
const renamed={kanagawa:'claude-dark',rack:'claude-dark',catppuccin:'grape','rose-pine':'grape',tokyonight:'ocean',nord:'ocean',day:'claude-light',dawn:'sakura',latte:'lavender'}
const defaults=Object.fromEntries(Object.entries(choices).map(([k,v])=>[k,v[0]]))
function valid(k,v){
  if(k==='sidebar')return validSidebar(v)
  if(k==='quietFrom'||k==='quietTo')return typeof v==='string'&&(!v||/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))
  if(k==='reviewer')return v==='auto'||builtin(v)||external(v)
  if(k==='customRoles')return validCustom(v)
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
  if(body.sidebar){
    for(const p of Object.values(next.sidebar.projects))if(p.name)p.name=p.name.trim()
    for(const s of next.sidebar.sections)s.name=s.name.trim()
  }
  if(Object.hasOwn(body,'customRoles'))next.customRoles=next.customRoles.map(r=>r.off?
    {id:r.id,name:r.name.trim(),provider:'',model:'',effort:'',readOnly:false,prompt:'',off:true}:{...r,name:r.name.trim()})
  return next
}
export class Settings{
  constructor(home,agents){
    this.agents=agents
    this.file=path.join(home,'settings.json')
    this.values=structuredClone(defaults)
    try{
      const saved=JSON.parse(fs.readFileSync(this.file,'utf8').replace(/^\uFEFF/,''))
      if(Object.hasOwn(renamed,saved?.style))saved.style=renamed[saved.style]
      const values=merge(structuredClone(defaults),saved)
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
    const allowed=(id,old)=>id===''||id===old||builtin(id)||this.agents?.known(id)
    if(next.reviewer!=='auto'&&!allowed(next.reviewer,this.values.reviewer)||Object.entries(next.roles).some(([key,x])=>!allowed(x.provider,this.values.roles[key].provider)))return null
    if(next.customRoles.some(r=>!allowed(r.provider,this.values.customRoles.find(old=>old.id===r.id)?.provider)))return null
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
