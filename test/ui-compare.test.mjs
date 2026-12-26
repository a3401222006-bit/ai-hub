import test from 'node:test'
import assert from 'node:assert/strict'
import {answerOf,otherAnswers,busy,elapsed} from '../web/compare.js'
import {clean} from '../web/ui.js'

test('只带已答完的其他家正文，不把草稿发出去',()=>{
  const names={claude:'Claude',codex:'GPT',antigravity:'Gemini'}
  const members=Object.keys(names).map(provider=>({provider,status:'done',answer:provider+'回答'}))
  const draft=()=>otherAnswers(members,'claude',names)
  assert.match(draft(),/codex回答[\s\S]+antigravity回答/)
  assert.doesNotMatch(draft(),/claude回答/)
  members[1].status='running'
  assert.doesNotMatch(draft(),/codex回答/)
  members[2].status='error'
  assert.equal(draft(),'')
  assert.equal(clean('__new__',{who:'compare',text:'问'}).who,'compare')
})

test('直播快照只读正文，计时在结束时停住',()=>{
  const m={status:'starting',startedAt:1000,live:{live:[{kind:'user',text:'问'},{kind:'text',text:'甲'},{kind:'tool',text:'看文件'},{kind:'text',text:'乙'}]}}
  assert.ok(busy(m))
  assert.equal(answerOf(m),'甲\n\n乙')
  assert.equal(elapsed(m,63000),'1 分 2 秒')
  Object.assign(m,{answer:'甲\n\n乙',endedAt:3000,status:'done'})
  assert.equal(answerOf(m),'甲\n\n乙')
  assert.equal(elapsed(m,63000),'2 秒')
  assert.ok(!busy(m))
})
