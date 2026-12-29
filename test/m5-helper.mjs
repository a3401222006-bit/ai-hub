import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {makeEnv,writeFile,startApp,waitUntil} from './helper.mjs'
import {Chat} from '../server/chat.mjs'
import {scan} from '../server/importer.mjs'
import {open} from '../server/db.mjs'
import {logEvent} from '../server/main.mjs'
import {verdict,chooseReviewer,materials,lastAnswer} from '../server/review.mjs'

const pass='【结论：通过】',change='【结论：要改】'
async function setup(t,answers=[],settings={}){
  const env=makeEnv('hub-m5-'),log=path.join(env.root,'cli'),cwd=path.join(env.root,'project')
  const cli={}
  for(const p of ['claude','codex','antigravity'])
    cli[p]=[process.execPath,path.join(import.meta.dirname,'fake-cli.mjs'),p,'--log',log]
  writeFile(log+'.reviews',JSON.stringify(answers))
  writeFile(path.join(cwd,'a.txt'),'initial')
  const app=await startApp(env,{cli}),db=open(env.home)
  t.after(async()=>{
    await app.close()
    db.close()
    env.cleanup()
  })
  const api=async (p,body,method=body?'POST':'GET')=>{
    const res=await app.req({path:'/api/'+p,method,headers:{'x-ai-hub':'1'},body})
    assert.ok(res.status<300,p+' '+res.status+' '+res.text.slice(0,300))
    return res.json()
  }
  if(Object.keys(settings).length)await api('settings',settings,'PATCH')
  const create=async(text='hello',provider='claude',dir=cwd)=>api('chats',{cwd:dir,provider,text})
  const view=id=>api('threads/'+id+'/run')
  const wait=(id,check=r=>!r.active&&r.runs.length)=>waitUntil(async()=>{
    const r=await view(id)
    if(r.review?.status==='error')return r
    return check(r)&&r
  },{timeoutMs:20000,label:id})
  const review=async c=>{
    await wait(c.threadId)
    return api('runs/'+c.runId+'/review',{})
  }
  const events=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
  return {env,api,log,cwd,create,review,view,wait,events,db,cli,app}
}
const end=status=>v=>v.review?.status===status

export { test, assert, path, fs, makeEnv, writeFile, startApp, waitUntil, Chat, scan, open, logEvent, verdict, chooseReviewer, materials, lastAnswer, pass, change, setup, end }
