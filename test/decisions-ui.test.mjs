import test from 'node:test'
import assert from 'node:assert/strict'
import { decisionsFeature } from '../web/decisions.js'

test('挑选期间刷新删掉一条决定，确认后只带上仍有效的', async t => {
  const { feature, nodes, requests } = setup(t)
  const items = [{ id: 'a1', text: '甲' }, { id: 'a2', text: '乙' }]
  feature.onNewChatCwd('A', true)
  requests[0].resolve({ items })
  await requests[0].promise
  nodes['decision-carry'].children[1].onclick({ preventDefault() {} })
  requests[1].resolve({ items })
  await requests[1].promise
  feature.onUpdate()
  requests[2].resolve({ items: items.slice(1) })
  await requests[2].promise
  nodes['d-dialog'].children[0].onsubmit({ preventDefault() {} })
  assert.deepEqual(feature.getCarried('__new__'), ['a2'])
})

function setup(t) {
  const nodes = {}
  function el(tag, cls) {
    const node = {
      dataset: {}, children: [], value: '',
      append(...items) { this.children.push(...items) },
      replaceChildren(...items) { this.children = items },
      showModal() { this.open = true },
      close() { this.open = false },
      addEventListener() {}, setAttribute() {}, focus() {}, setSelectionRange() {}, add() {}
    }
    if (tag === 'dialog') nodes.modal ||= node
    if (cls) nodes[cls] = node
    return node
  }
  globalThis.document = { body: el(), addEventListener() {} }
  globalThis.Option = class {}
  t.after(() => { delete globalThis.document; delete globalThis.Option })
  const requests = []
  const feature = decisionsFeature({
    el, $: id => nodes[id] ||= el(), api: () => {
      const req = Promise.withResolvers()
      requests.push(req)
      return req.promise
    },
    currentThread: () => ({ id: 'a' }), currentProject: () => 'A', PROVIDERS: [],
    draftKey: () => '__new__', isNewChat: () => true, isComparing: () => false, notify() {}
  })
  return { feature, nodes, requests }
}

test('新会话刷新失败时仍带上已勾选的决定', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.onNewChatCwd('A', true)
  requests[0].resolve({ items: [{ id: 'a1', text: 'A' }] })
  await requests[0].promise
  const cb = nodes['decision-carry'].children[0].children[0]
  cb.checked = true
  cb.onchange()
  feature.onUpdate()
  requests[1].reject(new Error('读取失败'))
  await requests[1].promise.catch(() => {})
  assert.deepEqual(feature.getCarried('__new__'), ['a1'])
})

test('切换会话后读取失败不显示上次挑选的数量和超限提示', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.pickForThread('a', 'A')
  requests[0].resolve({ items: Array.from({ length: 21 }, (_, i) => ({ id: String(i), text: 'A' })) })
  await requests[0].promise
  for (const row of nodes['d-pick-list'].children) {
    const cb = row.children[0]
    cb.checked = true
    cb.onchange()
  }
  const err = nodes['d-dialog'].children[0].children[2]
  assert.ok(err.textContent)
  feature.closeDialogs()
  feature.pickForThread('b', 'B')
  requests[1].reject(new Error('读取失败'))
  await requests[1].promise.catch(() => {})
  assert.deepEqual([nodes['d-pick-stat'].textContent, err.textContent], ['', ''])
})

test('重新挑选时列表读取失败，点确定保留原选择', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.pickForThread('a', 'A')
  requests[0].resolve({ items: [{ id: 'a1', text: 'A' }] })
  await requests[0].promise
  const cb = nodes['d-pick-list'].children[0].children[0]
  cb.checked = true
  cb.onchange()
  const submit = () => nodes['d-dialog'].children[0].onsubmit({ preventDefault() {} })
  submit()
  feature.pickForThread('a', 'A')
  requests[1].reject(new Error('读取失败'))
  await requests[1].promise.catch(() => {})
  submit()
  assert.deepEqual(feature.getCarried('a'), ['a1'])
})

test('收起全部项目后仍带上已勾选的其他项目决定', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.pickForThread('a', 'A')
  requests[0].resolve({ items: [] })
  await requests[0].promise
  const scope = nodes['d-old-check'].children[0]
  scope.checked = true
  const loading = scope.onchange()
  requests[1].resolve({ items: [{ id: 'b1', text: 'B' }] })
  await loading
  const cb = nodes['d-pick-list'].children[0].children[0]
  cb.checked = true
  cb.onchange()
  scope.checked = false
  const reload = scope.onchange()
  requests[2].resolve({ items: [] })
  await reload
  nodes['d-dialog'].children[0].onsubmit({ preventDefault() {} })
  assert.deepEqual(feature.getCarried('a'), ['b1'])
})

test('旧保存完成时保留新打开的决定草稿', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.recordFromMessage({}, '第一条')
  const modal = nodes.modal
  const saving = modal.children[0].onsubmit({ preventDefault() {} })
  modal.close()
  feature.recordFromMessage({}, '第二条')
  requests[1].resolve()
  await saving
  assert.equal(modal.open, true)
})

test('上个会话的列表晚到时不能把决定带到当前会话', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.pickForThread('a', 'A')
  feature.closeDialogs()
  feature.pickForThread('b', 'B')
  requests[1].resolve({ items: [{ id: 'b1', text: 'B' }] })
  await requests[1].promise
  requests[0].resolve({ items: [{ id: 'a1', text: 'A' }] })
  await requests[0].promise
  const cb = nodes['d-pick-list'].children[0].children[0]
  cb.checked = true
  cb.onchange()
  nodes['d-dialog'].children[0].onsubmit({ preventDefault() {} })
  assert.deepEqual(feature.getCarried('b'), ['b1'])
})

test('新会话改目录后立即发送不会带上旧项目决定', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.onNewChatCwd('A', true)
  requests[0].resolve({ items: [{ id: 'a1' }] })
  await requests[0].promise
  const cb = nodes['decision-carry'].children[0].children[0]
  cb.checked = true
  cb.onchange()
  assert.deepEqual(feature.getCarried('__new__'), ['a1'])
  feature.onNewChatCwd('B')
  assert.deepEqual(feature.getCarried('__new__'), [])
})

test('勾选后刷新不自动带上新增决定', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.onNewChatCwd('A', true)
  const items = [{ id: 'a1', text: 'A' }]
  requests[0].resolve({ items })
  await requests[0].promise
  const box = nodes['decision-carry']
  const cb = box.children[0].children[0]
  cb.checked = true
  cb.onchange()
  feature.onUpdate()
  const more = [...items, { id: 'a2', text: 'B' }]
  requests[1].resolve({ items: more })
  await requests[1].promise
  assert.deepEqual(feature.getCarried('__new__'), ['a1'])
})

test('清空决定后重新勾选再取消，勾选状态和发送一致', async t => {
  const { feature, nodes, requests } = setup(t)
  feature.onNewChatCwd('A', true)
  const items = [{ id: 'a1', text: 'A' }]
  requests[0].resolve({ items })
  await requests[0].promise
  const box = nodes['decision-carry']
  box.children[1].onclick({ preventDefault() {} })
  requests[1].resolve({ items })
  await requests[1].promise
  const row = nodes['d-pick-list'].children[0].children[0]
  row.checked = false
  row.onchange()
  nodes['d-dialog'].children[0].onsubmit({ preventDefault() {} })
  const cb = box.children[0].children[0]
  cb.checked = true
  cb.onchange()
  feature.closeDialogs()
  assert.equal(cb.checked, false)
  assert.deepEqual(feature.getCarried('__new__'), [])
})
test('翻出的旧提问不再提示，新提问仍能识别', t => {
  const {feature} = setup(t)
  const old = {id:'old', kind:'tool', toolName:'AskUserQuestion', toolStatus:'done', toolOutput:'yes'}
  feature.rememberAnswers([old])
  assert.equal(feature.checkPendingAsk([old]), null)
  const next = {...old, id:'new', toolStatus:'running'}
  assert.equal(feature.checkPendingAsk([old, next]), next)
})
