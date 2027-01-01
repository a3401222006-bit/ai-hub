// Claude 常驻进程：用自写的假命令行验证复用、插话、停止、会话文件、死进程、只读隔离、空闲上限、close
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import * as claude from '../server/runners/claude.mjs'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'fast-claude-'))
const src=path.join(root,'src'),work=path.join(root,'work'),log=path.join(root,'log.jsonl'),fake=path.join(root,'fake.mjs')
fs.mkdirSync(work,{recursive:true})
process.env.AI_HUB_SOURCE_HOME=src
process.env.FAKEC_LOG=log
process.env.FAKEC_DIR=root
const projDir=path.join(src,'.claude','projects',work.replace(/[^a-zA-Z0-9]/g,'-'))
fs.mkdirSync(projDir,{recursive:true})
const fileOf=id=>path.join(projDir,id+'.jsonl')

// 假命令行：常驻，按行读 user / control_request
fs.writeFileSync(fake,`
import fs from 'node:fs'
import readline from 'node:readline'
const a=process.argv.slice(2)
const val=k=>a[a.indexOf(k)+1]
const id=val(a.includes('--resume')?'--resume':'--session-id')
const file=${JSON.stringify(projDir)}+'/'+id+'.jsonl'
const L=o=>fs.appendFileSync(process.env.FAKEC_LOG,JSON.stringify({pid:process.pid,...o})+'\\n')
const out=o=>process.stdout.write(JSON.stringify(o)+'\\n')
const text=t=>{out({type:'stream_event',event:{type:'content_block_start',content_block:{type:'text'}}});out({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:t}}})}
const res=(o={})=>out({type:'result',subtype:'success',is_error:false,result:'ok',...o})
const bump=()=>fs.appendFileSync(file,'{"x":1}\\n')
L({ev:'start',args:a})
if(a.includes('--resume')){setTimeout(()=>{try{const t=new Date();fs.utimesSync(file,t,t)}catch{}},150)} // 真命令行启动后会 touch 一下
let busy=null,suggest=false,model=val('--model')
const rl=readline.createInterface({input:process.stdin})
rl.on('close',()=>process.exit(0))
rl.on('line',line=>{
  const m=JSON.parse(line)
  if(m.type==='control_request'){
    const s=m.request.subtype
    L({ev:'ctl',s,model:m.request.model})
    if(s==='get_context_usage'){
      bump() // 查询期间别处追加了对话
      out({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{totalTokens:42}}})
      return
    }
    if(s==='initialize'){suggest=m.request.promptSuggestions;out({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{}}});return}
    if(s==='interrupt'){
      if(process.env.FAKEC_NOINTR)return
      if(busy){const b=busy;clearInterval(busy.t);busy=null;bump();res({is_error:true,subtype:'error_during_execution',result:'interrupted'})
        if(b.msgs.some(x=>x.includes('LATER')))setTimeout(()=>{out({type:'system',subtype:'init'});text('read-now');bump();res()},40)} // 打断后接着读插进来的话
    }else if(s==='set_model'){
      if(process.env.FAKEC_APPEND)bump()
      if(fs.existsSync(process.env.FAKEC_DIR+'/noset'))out({type:'control_response',response:{subtype:'error',request_id:m.request_id,error:'no'}})
      else{model=m.request.model;out({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{model}}})}
    }
    return
  }
  const t=m.message.content.map(c=>c.text).join('')
  L({ev:'user',text:t,model})
  if(busy){ // 轮中插话
    busy.msgs.push(t)
    text('[steer:'+t+']')
    if(t.includes('FINISH')){
      clearInterval(busy.t);const b=busy;busy=null;bump();res()
      if(b.msgs.some(x=>x.includes('SPLIT')))setTimeout(()=>{out({type:'system',subtype:'init'});text('second-turn');bump();res({result:'second'})},40) // CLI 把插话单独开一轮
    }
    return
  }
  if(t.includes('DIEALWAYS'))process.exit(1)
  if(t.includes('DIEONCE')&&!fs.existsSync(process.env.FAKEC_DIR+'/died')){fs.writeFileSync(process.env.FAKEC_DIR+'/died','1');process.exit(1)}
  out({type:'system',subtype:'init'})
  if(t.includes('SLOW')||t.includes('HOLD')){text('start');busy={msgs:[t],t:setInterval(()=>text('.'),30)};return}
  if(t==='SECOND')out({type:'prompt_suggestion',suggestion:'late'})
  text('echo:'+t);bump();res()
  if(t==='NONE')return
  if(t==='only'){out({type:'prompt_suggestion',suggestion:'only'});return}
  if(t==='PAIR'){out({type:'prompt_suggestion',suggestion:'late'});out({type:'prompt_suggestion',suggestion:'new'});return}
  if(suggest)setTimeout(()=>out({type:'prompt_suggestion',suggestion:'接着问 '+t}),30)
})
`)
const cmd=[process.execPath,fake]
const starts=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.ev==='start'):[]
const logs=ev=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.ev===ev):[]
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}}
const until=async(f,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await new Promise(r=>setTimeout(r,20))}return false}
const L0=Object.assign({},claude.LIMITS)

function turn(o){ // 发一轮，返回 {live文字,handle,id}
  const blocks=[]
  let id=o.nativeId
  const live={begin(){blocks.push('')},text(t){if(!blocks.length)blocks.push('');blocks[blocks.length-1]+=t},tool(){}}
  return claude.run({cmd,cwd:work,onNative:i=>{id=i;fs.writeFileSync(fileOf(i),'{"s":1}\n')},onProc:()=>{},live,...o}).then(handle=>({handle,blocks,get id(){return id}}))
}
test.beforeEach(async()=>{fs.rmSync(path.join(root,'noset'),{force:true});await claude.close();fs.rmSync(log,{force:true});Object.assign(claude.LIMITS,L0);for(const k of Object.keys(process.env))if(k.startsWith('FAKEC_')&&!['FAKEC_LOG','FAKEC_DIR'].includes(k))delete process.env[k]})
test.after(async()=>{await claude.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5})})


export { test, assert, fs, os, path, randomUUID, claude, root, src, work, fake, projDir, fileOf, cmd, starts, logs, alive, until, L0, turn }
