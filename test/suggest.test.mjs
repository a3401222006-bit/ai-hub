import test from 'node:test'
import assert from 'node:assert/strict'
import {ask,clean} from '../server/suggest.mjs'

test('只留一句能直接发的话，猜不准就当没有',()=>{
  assert.equal(clean('「继续做第二步」\n'),'继续做第二步')
  assert.equal(clean('想一想……\n先做第一个'),'先做第一个')
  for(const s of ['NONE','none.','','  ',undefined,'长'.repeat(81)])assert.equal(clean(s),'')
})
test('太长的问答只取头尾，不把整段都发出去',()=>{
  const p=ask('问'.repeat(5000),'头'+'答'.repeat(20000)+'尾')
  assert.ok(p.length<6500)
  assert.ok(p.includes('头')&&p.includes('尾\n</ai>'))
})
