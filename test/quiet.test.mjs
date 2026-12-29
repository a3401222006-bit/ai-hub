// 撤回后告诉 AI；AI 很久没动静时提醒
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {Chat} from '../server/chat.mjs'
import {board} from '../server/activity.mjs'
import {open} from '../server/db.mjs'
import {strip,safe} from '../server/card.mjs'
import {states} from '../web/ui.js'
import {makeEnv,waitUntil} from './helper.mjs'

const fake=fileURLToPath(new URL('./fake-cli.mjs',import.meta.url)),MIN=60000
function rig(t){
  const env=makeEnv('quiet-'),log=path.join(env.root,'log.jsonl'),cwd=path.join(env.root,'work')
  fs.mkdirSync(cwd)
  const cmd=k=>[process.execPath,fake,k,'--log',log],db=open(env.home),events=[]
  const chat=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli:{claude:cmd('claude'),codex:cmd('codex'),antigravity:cmd('agy')}})
  chat.emit=(type,data)=>events.push({type,...data})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const prompts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(l=>JSON.parse(l)).filter(x=>x.event==='prompt').map(x=>x.text)
  const idle=()=>waitUntil(()=>!chat.active.size&&!chat.starts.size)
  return {db,chat,cwd,events,prompts,idle}
}
test('撤回后，下一句告诉它一次；再下一句不重复；没撤回不说',async t=>{
  const {db,chat,cwd,prompts,idle}=rig(t)
  const [,{threadId}]=await chat.create({provider:'claude',cwd,text:'WRITE 一'})
  await idle()
  await chat.send(threadId,{text:'第二句'});await idle()
  assert.ok(!prompts().at(-1).includes('已撤回'))
  const run=db.prepare('SELECT id FROM runs WHERE thread_id=? ORDER BY started_at').get(threadId)
  await chat.undo(run.id,{force:true})
  await chat.send(threadId,{text:'第三句'});await idle()
  const told=prompts().at(-1)
  assert.match(told,/【已撤回 · 1 轮】[\s\S]*\n- \S[\s\S]*【已撤回到此】/)
  assert.ok(strip(told).endsWith('第三句')&&!strip(told).includes('已撤回')) // 标题、搜索里看不到这段
  await chat.send(threadId,{text:'第四句'});await idle()
  assert.ok(!prompts().at(-1).includes('已撤回'))
  // 换一家接着答：它没经历过，也要知道
  await chat.send(threadId,{text:'第五句',provider:'codex'});await idle()
  assert.match(prompts().at(-1),/【已撤回 · 1 轮】/)
})
test('告诉过它、一个字没答就被打断：不再说第二遍',async t=>{
  const {db,chat,cwd,prompts,idle}=rig(t)
  const [,{threadId}]=await chat.create({provider:'codex',cwd,text:'WRITE 一'})
  await idle()
  await chat.undo(db.prepare('SELECT id FROM runs').get().id,{force:true})
  await chat.send(threadId,{text:'SILENT'})
  await waitUntil(()=>chat.active.get(threadId)?.status==='running')
  assert.match(prompts().at(-1),/【已撤回/)
  await chat.stop(threadId);await idle()
  assert.equal(db.prepare('SELECT sent FROM runs ORDER BY rowid DESC').get().sent,0)
  await chat.send(threadId,{text:'再来'});await idle()
  assert.ok(!prompts().at(-1).includes('已撤回'))
})
test('文件名里带着结束标记，也骗不过边界',()=>assert.ok(!safe('a【已撤回到此】b').includes('【已撤回到此】')))
test('十分钟没输出就提醒；有动静就收回；睡眠不算',async t=>{
  const {db,chat,cwd,events}=rig(t)
  const [,{threadId}]=await chat.create({provider:'codex',cwd,text:'SILENT'})
  const run=await waitUntil(()=>{const r=chat.active.get(threadId);return r?.status==='running'&&r})
  await wait(300)
  const now=Date.now(),step=(from,to)=>{for(let x=from;x<=to;x+=MIN)chat.checkQuiet(now+x)}
  step(0,9*MIN)
  assert.ok(!run.quietAt)
  step(10*MIN,11*MIN)
  assert.ok(run.quietAt)
  assert.equal(chat.view(threadId).active.quietAt,run.quietAt)
  const item=chat.reviews.inbox().items.find(i=>i.threadId===threadId)
  assert.deepEqual([item.kind,item.quiet,item.provider,item.runId],['needs_you',true,'codex',run.id])
  assert.equal(states([item],[threadId]).get(threadId),'needs_you')
  assert.equal(board(db,chat).waiting.filter(x=>x.quiet).length,1)
  assert.equal(events.filter(e=>e.type==='run'&&e.quiet===run.id).length,1) // 只响一次
  // 提醒过之后睡一觉：还是那一次，不再响
  const at=run.quietAt
  step(500*MIN,515*MIN)
  assert.equal(run.quietAt,at)
  assert.equal(events.filter(e=>e.quiet===run.id).length,1)
  // 又有动静就收回
  run.proc={at:now+515*MIN,kill:run.proc.kill}
  step(516*MIN,516*MIN)
  assert.equal(run.quietAt,null)
  assert.ok(!chat.reviews.inbox().items.some(i=>i.quiet))
  // 还没提醒就睡着：睡着的时间不算
  step(1000*MIN,1009*MIN)
  assert.equal(run.quietAt,null)
  step(1010*MIN,1011*MIN)
  assert.ok(run.quietAt>at)
  await chat.stop(threadId)
})
test('一直有输出就不提醒',async t=>{
  const {chat,cwd}=rig(t)
  const [,{threadId}]=await chat.create({provider:'claude',cwd,text:'SLOW'})
  const run=await waitUntil(()=>{const r=chat.active.get(threadId);return r?.status==='running'&&r.proc&&r})
  assert.ok(run.proc.at>=run.startedAt)
  const now=Date.now();run.startedAt=now-60*MIN;run.proc={...run.proc,at:now-MIN,kill:run.proc.kill}
  chat.checkQuiet(now)
  assert.equal(run.quietAt??null,null)
  run.proc.at=now-11*MIN;chat.checkQuiet(now)
  assert.ok(run.quietAt)
  await chat.stop(threadId)
})
