import test from 'node:test'
import assert from 'node:assert/strict'
import { decisionsFeature } from '../web/decisions.js'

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
