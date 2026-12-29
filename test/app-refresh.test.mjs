import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

test('同一会话的旧刷新晚到，不能抹掉新消息', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const S = {cur: 'a', items: [{ord: 0}]}
  const requests = [], noop = () => {}
  const ctx = {
    S, api: () => new Promise(resolve => requests.push(resolve)),
    $: () => ({querySelector: noop}), atEnd: () => true,
    decisions: {onItemsRefresh: noop}, renderHead: noop, renderItems: noop,
    renderLive: noop, renderRunFoot: noop,
  }
  vm.runInNewContext(src.slice(src.indexOf('let itemsVersion ='), src.indexOf('const draftKey =')), ctx)
  const first = ctx.refresh(), second = ctx.refresh()
  requests[1]({items: [{ord: 0}, {ord: 1}], thread: {}})
  await second
  requests[0]({items: [{ord: 0}], thread: {}})
  await first
  assert.equal(S.items.length, 2)
})
