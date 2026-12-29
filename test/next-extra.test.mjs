import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, appendFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Chat} from '../server/chat.mjs'
import {nextCanSend, pageDirection, steerPending} from '../web/ui.js'

test('Claude 只提醒本轮开始后的桌面版写入，半行等补齐', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-'))
  t.after(() => rmSync(dir, {recursive:true,force:true}))
  const file = join(dir,'session.jsonl')
  const run = {id:'r',threadId:'t',o:{provider:'claude',nativeId:'session',nativePath:file},startedAt:100,live:[],queue:[]}
  const chat = Object.create(Chat.prototype)
  chat.active = new Map([['t',run]])
  const events = []
  chat.emit = (type,data) => events.push([type,data.active.elsewhere])
  const line = (entrypoint,timestamp) => JSON.stringify({type:'assistant',entrypoint,timestamp})+'\n'
  for (const part of [line('sdk-cli',101),line('claude-desktop',99),line('claude-desktop',102).trim()]) {
    appendFileSync(file,part)
    await chat.checkDesktop(file)
    assert.equal(run.elsewhere,undefined)
  }
  appendFileSync(file,'\n')
  await chat.checkDesktop(file)
  assert.equal(run.elsewhere,true)
  assert.deepEqual(events,[['live',true]])
})

test('分页只取滚动方向上仍有内容且距离不超过 600 的一侧', () => {
  assert.equal(pageDirection(true,600,900,true,true),'older')
  assert.equal(pageDirection(false,300,900,true,true),'newer')
  assert.equal(pageDirection(false,299,900,true,true),undefined)
  assert.equal(pageDirection(true,0,900,false,true),undefined)
})

test('插话只等后续正文或工具', () => {
  const live = [{kind:'tool'},{kind:'user',steered:true},{kind:'text',text:''}]
  assert.ok(steerPending(live,1))
  for (const b of [{kind:'tool'},{kind:'text',text:'收到'}]) assert.ok(!steerPending([...live,b],1))
  assert.ok(steerPending([{kind:'user',steered:true,read:false},{kind:'tool'}],0))
  assert.ok(!steerPending([{kind:'user',steered:true,read:true}],0))
})

test('next card accepts pictures alone and disables after removal', () => {
  const draft = {text:'  ',pics:[{id:'pic'}]}
  assert.equal(nextCanSend(draft),true)
  draft.pics.pop()
  assert.equal(nextCanSend(draft),false)
  draft.text = 'ok'
  assert.equal(nextCanSend(draft),true)
})
