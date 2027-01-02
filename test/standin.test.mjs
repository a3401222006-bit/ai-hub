import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {standState,bestStandIn} from '../web/standin.js'
import {makeEnv,waitUntil} from './helper.mjs'

test('额度用完先问要不要换人；替的时候说明几点换回；到点换回；说了一直用就不再提',()=>{
  const full={provider:'codex',resetsAt:100},standIn={from:'codex',until:100},s=o=>standState({now:50,...o})
  assert.equal(s({full,provider:'codex',next:'codex'}),'offer')
  assert.equal(s({full,provider:'codex',next:'claude'}),'going')
  assert.equal(s({full,provider:'codex',next:'codex',now:100}),'')
  assert.equal(s({standIn,provider:'claude',next:'claude'}),'until')
  assert.equal(s({standIn,provider:'claude',next:'claude',now:100}),'back')
  assert.equal(s({standIn,provider:'claude',next:'claude',now:100,stay:true}),'')
  assert.equal(s({standIn,provider:'claude',next:'antigravity',now:100}),'') // 正要换别的，不抢
  assert.equal(s({provider:'claude',next:'claude'}),'')
})
test('接手的挑剩得最多的，用完的不选，查不到额度的排后面',()=>{
  const left={claude:30,antigravity:80,x:0};const of=id=>left[id]
  assert.equal(bestStandIn(['claude','antigravity','x','y'],of),'antigravity')
  assert.equal(bestStandIn(['x','y'],of),'y')
  assert.equal(bestStandIn(['x'],of),undefined)
})
test('GPT 用完、Claude 先替、换回后 GPT 拿到中间聊的；手动换人不会被自动换回',async t=>{
  const env=makeEnv('ai-hub-stand-'),log=path.join(env.root,'log.jsonl'),cwd=path.join(env.root,'proj'),fake=fileURLToPath(new URL('./fake-cli.mjs',import.meta.url))
  fs.mkdirSync(cwd)
  const db=open(env.home),cli=Object.fromEntries([['claude','claude'],['codex','codex']].map(([k,v])=>[k,[process.execPath,fake,v,'--log',log]]))
  const chat=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const done=id=>waitUntil(()=>!chat.active.has(id),{label:'这一轮答完'}),view=id=>chat.view?.(id)??chat.run(id)
  const id=(await chat.create({provider:'codex',cwd,text:'首条消息'}))[1].threadId;await done(id)
  assert.equal(view(id).full,undefined)
  const until=Date.now()+3600000
  db.prepare('INSERT INTO quotas VALUES(?,?,?,?,?,?,?)').run('q','codex','codex/300m',100,until,Date.now(),'t')
  assert.deepEqual(view(id).full,{provider:'codex',resetsAt:until})
  await chat.send(id,{provider:'claude',text:'中间这句',standIn:true});await done(id)
  assert.deepEqual(view(id).standIn,{from:'codex',until});assert.equal(view(id).full,undefined)
  await chat.send(id,{provider:'claude',text:'再一句'});await done(id)
  assert.ok(view(id).standIn)
  await chat.send(id,{provider:'codex',text:'回来了'});await done(id)
  assert.equal(view(id).standIn,undefined)
  assert.ok(fs.readFileSync(log,'utf8').split('\n').some(l=>l.includes('回来了')&&l.includes('中间这句')))
  const long='手动换家'.repeat(400)
  await chat.send(id,{text:long});await done(id)
  const preview=()=>chat.cardText(id,{provider:'claude'})
  db.exec('UPDATE quotas SET used_pct=50')
  assert.ok(!preview().includes(long))
  db.exec('UPDATE quotas SET used_pct=100')
  assert.ok(!chat.cardText(id,{provider:'claude',branch:true}).includes(long))
  const card=preview()
  assert.ok(card.includes(long))
  await chat.send(id,{provider:'claude',text:'我自己换的'});await done(id)
  assert.ok(fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse).some(l=>l.event==='prompt'&&l.text.includes(card+'我自己换的')))
  assert.equal(view(id).standIn,undefined)
  await chat.send(id,{provider:'codex',text:'x'});await done(id)
  await chat.send(id,{provider:'claude',text:'y',standIn:true});await done(id);assert.ok(view(id).standIn)
  await chat.send(id,{provider:'claude',text:'一直用它',standIn:false});await done(id);assert.equal(view(id).standIn,undefined)
})

test('替了两句以上，换回前先写接力报告；GPT 收到报告和原文，用户那句只发一次',async t=>{
  const env=makeEnv('ai-hub-report-'),log=path.join(env.root,'log.jsonl'),cwd=path.join(env.root,'proj'),fake=fileURLToPath(new URL('./fake-cli.mjs',import.meta.url))
  fs.mkdirSync(cwd)
  const db=open(env.home),cli=Object.fromEntries(['claude','codex'].map(k=>[k,[process.execPath,fake,k,'--log',log]]))
  const chat=new Chat(db,{home:env.home,sourceHome:env.sourceHome,cli})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const done=id=>waitUntil(()=>!chat.active.has(id),{label:'这一轮答完'})
  const id=(await chat.create({provider:'codex',cwd,text:'首条消息'}))[1].threadId;await done(id)
  db.prepare('INSERT INTO quotas VALUES(?,?,?,?,?,?,?)').run('q','codex','codex/300m',100,Date.now()+3600000,Date.now(),'t')
  await chat.send(id,{provider:'claude',text:'替一',standIn:true});await done(id)
  const long='长'.repeat(2500)
  await chat.send(id,{provider:'claude',text:long+'替二'});await done(id)
  await chat.send(id,{provider:'codex',text:'回来了'});await done(id)
  const said=fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(l=>l.event==='prompt')
  const asked=said.filter(l=>l.provider==='claude'&&l.text.includes('【接力报告】')),back=said.filter(l=>l.provider==='codex').at(-1).text
  assert.equal(asked.length,1)
  assert.match(back,/接力报告（Claude 替你答的这段时间/)
  assert.ok(back.includes('替一')&&back.includes(long+'替二')) // 两千多字也没截
  assert.ok(back.endsWith('回来了'))
  assert.equal(said.filter(l=>l.text.endsWith('回来了')).length,1)
  assert.deepEqual(db.prepare('SELECT provider FROM runs WHERE thread_id=? ORDER BY started_at,rowid').all(id).map(r=>r.provider),['codex','claude','claude','claude','codex'])
})
