import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {makeEnv,writeFile,startApp,waitUntil} from './helper.mjs'
import {open} from '../server/db.mjs'
import {strip} from '../server/card.mjs'

async function setup(t,{once=false}={}){
  const env=makeEnv('hub-m6-'),log=path.join(env.root,'cli'),cwd=path.join(env.root,'project'),cli={}
  for(const p of ['claude','codex','antigravity'])cli[p]=[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),p,'--log',log]
  if(once)cli.claude.push("--once")
  writeFile(path.join(cwd,'a.txt'),'initial')
  let app=await startApp(env,{cli}),db=open(env.home)
  async function restart(){
    await app.close()
    db.close()
    app=await startApp(env,{cli})
    db=open(env.home)
  }
  t.after(async()=>{await app.close();db.close();env.cleanup()})
  const raw=(p,body,method=body?'POST':'GET')=>app.req({path:'/api/'+p,method,headers:{'x-ai-hub':'1'},body})
  const api=async(...a)=>{
    const r=await raw(...a)
    assert.ok(r.status<300,a[0]+' '+r.status+' '+r.text.slice(0,300))
    return r.json()
  }
  const idle=id=>waitUntil(async()=>{const r=await api('threads/'+id+'/run');return !r.active&&r},{timeoutMs:20000})
  const say=async(id,b)=>{await api('threads/'+id+'/send',b);return idle(id)}
  const prompts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.event==='prompt')
  const starts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.event==='start')
  const row=id=>db.prepare('SELECT v.provider,v.native_id,t.role,t.current_ref FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=?').get(id)
  const natives=id=>db.prepare('SELECT provider,native_id,role_key FROM natives WHERE thread_id=? ORDER BY rowid').all(id)
  const {threadId:id}=await api('chats',{cwd,provider:'claude',text:'WRITE 第一句'})
  await idle(id)
  return {restart,cli,env,api,raw,idle,say,prompts,starts,row,natives,db,id,cwd}
}

export { test, assert, path, fs, makeEnv, writeFile, startApp, waitUntil, open, strip, setup }
