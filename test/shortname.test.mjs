import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {makeEnv,waitUntil,writeLines,claudePath} from './helper.mjs'
import {fullName} from '../server/files.mjs'
import {start} from '../server/main.mjs'

// 用户名长或带空格时，系统给的路径可能是 RUNNER~1 这种短名
const short=dir=>{try{return execFileSync('cmd.exe',['/d','/c',`for %I in ("${dir}") do @echo %~sI`],{encoding:'utf8',windowsVerbatimArguments:true}).trim()}catch{return ''}}
const has=process.platform==='win32'

test('短名换成全名，中间是联接就拒绝',{skip:!has},async t=>{
  const env=makeEnv();t.after(env.cleanup)
  const real=path.join(fs.realpathSync.native(env.root),'a long folder name'),away=path.join(path.dirname(real),'somewhere else')
  fs.mkdirSync(path.join(real,'inner long name'),{recursive:true});fs.mkdirSync(path.join(away,'inner long name'),{recursive:true})
  const s=short(path.join(real,'inner long name'))
  if(!/~\d/.test(s))return t.skip('这块盘没开短名')
  assert.equal(await fullName(s),path.join(real,'inner long name'))
  fs.symlinkSync(away,path.join(path.dirname(real),'link'),'junction')
  const inner=path.basename(s)
  await assert.rejects(fullName(path.join(path.dirname(real),'link',inner)),{status:403})
})
test('主目录是短名时，后台不崩，新会话照样进来',{skip:!has},async t=>{
  const env=makeEnv();let hub;t.after(async()=>{await hub?.close();env.cleanup()})
  const src=path.join(fs.realpathSync.native(env.root),'user with long name');fs.mkdirSync(src)
  const s=short(src);if(!/~\d/.test(s))return t.skip('这块盘没开短名')
  const row=(id,text)=>({type:'user',uuid:id,sessionId:'s1',timestamp:new Date().toISOString(),cwd:src,message:{role:'user',content:text}})
  writeLines(claudePath(src,'p','s1.jsonl'),[row('u1','首条消息')])
  hub=await start({port:0,home:env.home,sourceHome:s,cli:{claude:['x'],codex:['x'],antigravity:['x']}})
  const count=async()=>(await (await fetch(hub.url+'/api/threads?all=1',{headers:{'x-ai-hub':'1'}})).json()).threads[0]?.messageCount
  await waitUntil(async()=>await count()===1,{label:'导入'})
  writeLines(claudePath(src,'p','s1.jsonl'),[row('u1','首条消息'),row('u2','第二句')])
  await waitUntil(async()=>await count()===2,{label:'监听到新增',timeoutMs:8000})
})
