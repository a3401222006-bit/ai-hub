// Codex / Antigravity 常驻进程：多轮复用、换会话、串音、停止、会话文件被改、进程死、只读隔离、空闲上限、close
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import * as codex from '../server/runners/codex.mjs'
import * as agy from '../server/runners/antigravity.mjs'

const FAKE=fileURLToPath(new URL('./fast-rpc-fake.mjs',import.meta.url))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'fast-rpc-'))
const home=path.join(root,'home')
fs.mkdirSync(path.join(home,'.codex'),{recursive:true})
process.env.USERPROFILE=process.env.HOME=home // 会话文件、配置文件都落在这里
const mods={codex,agy}
let n=0
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}}
async function until(f,what,ms=30000){
  const end=Date.now()+ms
  while(Date.now()<end){if(await f())return;await sleep(20)}
  assert.fail('等不到：'+what)
}
function ctx(){
  const dir=path.join(root,'t'+ ++n),cwd=path.join(dir,'work')
  fs.mkdirSync(cwd,{recursive:true})
  process.env.FAKE_DIR=dir
  const log=path.join(dir,'log.jsonl')
  fs.writeFileSync(log,'')
  const c={dir,cwd,log,
    events:()=>fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)),
    count:ev=>c.events().filter(e=>e.ev===ev).length,
    pids:()=>[...new Set(c.events().filter(e=>e.ev==='start').map(e=>e.pid))]}
  return c
}
// 发一轮，返回 {h,live,id,proc}；cmd 可以换另一份日志
async function ask(kind,c,o={}){
  const live={out:'',tools:[],begin(){},text(t){this.out+=t},tool(x){this.tools.push(x)}}
  const x={live,id:o.nativeId}
  process.env.FAKE_DIR=c.dir
  x.h=await mods[kind].run({cmd:[process.execPath,FAKE,kind,c.log],cwd:c.cwd,text:'hi',onNative:id=>{x.id=id},onProc:p=>{x.proc=p},live,...o})
  return x
}
const finish=async x=>(await x.h.done)
const cmdOf=(kind,c)=>[process.execPath,FAKE,kind,c.log]
test.afterEach(async()=>{await codex.close();await agy.close()})


export { test, assert, fs, os, path, fileURLToPath, codex, agy, FAKE, root, home, mods, n, sleep, alive, until, ctx, ask, finish, cmdOf }
