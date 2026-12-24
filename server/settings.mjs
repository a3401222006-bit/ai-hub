import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'

const choices={
  style:['claude-dark','claude-light','kanagawa','catppuccin','rose-pine','tokyonight','terminal','rack','chart','day'],
  fontSize:['normal','small','large','xlarge'],density:['comfy','compact'],sendKey:['enter','ctrl-enter'],
  busyMode:['steer','queue','interrupt'],autoPick:[true,false],lowQuota:[70],snapshotDays:[30],
  autoReview:[false,true],reviewer:['auto','claude','codex','antigravity']
}
const defaults=Object.fromEntries(Object.entries(choices).map(([k,v])=>[k,v[0]]))
function valid(k,v){
  if(k==='lowQuota')return Number.isInteger(v)&&v>=50&&v<=95
  if(k==='snapshotDays')return Number.isInteger(v)&&v>=0&&v<=365
  return Object.hasOwn(choices,k)&&choices[k].includes(v)
}
function merge(current,body){
  if(!body||typeof body!=='object'||Array.isArray(body))return null
  const next={...current}
  for(const [k,v] of Object.entries(body)){
    if(!Object.hasOwn(defaults,k)||v!==null&&!valid(k,v))return null
    next[k]=v??defaults[k]
  }
  return next
}
export class Settings{
  constructor(home){
    this.file=path.join(home,'settings.json')
    this.values={...defaults}
    try{
      const values=merge(defaults,JSON.parse(fs.readFileSync(this.file,'utf8')))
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
    const diff=Object.fromEntries(Object.entries(next).filter(([k,v])=>v!==defaults[k]))
    const tmp=this.file+'.'+randomUUID()
    try{
      fs.writeFileSync(tmp,JSON.stringify(diff,null,2)+'\n',{flag:'wx'})
      fs.renameSync(tmp,this.file)
    }finally{fs.rmSync(tmp,{force:true})}
    this.values=next
    return this.view()
  }
}
