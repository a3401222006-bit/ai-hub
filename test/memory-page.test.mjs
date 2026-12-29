import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryPage } from '../web/memory.js'

const tick = () => new Promise(resolve => setImmediate(resolve))

async function setup(t) {
  const nodes = []
  const noop = () => {}
  function el(tag, cls, textContent) {
    const node = { tag, cls, textContent, dataset: {}, classList: { add: noop, remove: noop, toggle: noop },
      append: noop, replaceChildren: noop, setAttribute: noop, setSelectionRange: noop, focus: noop, addEventListener: noop }
    nodes.push(node)
    return node
  }
  globalThis.document = { body: el() }
  globalThis.window = el()
  globalThis.confirm = () => false
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.confirm
  })
  const files = ['a', 'b'].map(id => ({ id, size: 1, name: id, path: id, group: 'global', providers: ['claude'], text: id, hash: id, mtime: Date.now() }))
  let finish
  function api(url, body) {
    if (url.includes('/search?')) return { results: [{ ...files[0], line: 1 }] }
    if (body) return new Promise(resolve => { finish = () => resolve({ ...files[0], ...body, hash: 'new' }) })
    return url === '/api/memory' ? { files } : { ...files.find(f => url.endsWith('/' + f.id)) }
  }
  const page = memoryPage({ $: el, el, api, NAME: {}, enter: noop, notify: noop, storeLocal: noop, markdown: noop })
  page.show()
  await tick()
  const select = id => nodes.findLast(n => n.dataset.id === id).onclick()
  await select('a')
  if (nodes.at(-1).cls === 'bad') throw Error(nodes.at(-1).textContent)
  const editor = () => nodes.findLast(n => n.cls === 'm-editor')
  function type(value) {
    editor().value = value
    editor().oninput()
  }
  type('first')
  const saved = nodes.findLast(n => n.textContent === '保存').onclick()
  return { nodes, select, editor, type, page, finish: async () => { finish(); await saved } }
}

test('保存期间继续输入，保留新草稿并提醒离开', async t => {
  const ui = await setup(t)
  ui.type('second')
  await ui.finish()
  assert.equal(ui.editor().value, 'second')
  assert.equal(ui.page.confirmLeave(), false)
})



test('切到另一份文件后，旧保存响应不能覆盖新编辑器', async t => {
  const ui = await setup(t)
  globalThis.confirm = () => true
  await ui.select('b')
  await ui.finish()
  assert.equal(ui.editor().value, 'b')
})

test('点击当前文件的搜索结果时保留未保存内容', async t => {
  const ui = await setup(t)
  await ui.finish()
  ui.type('draft')
  const input = ui.nodes.find(n => n.cls === 'm-search')
  input.value = 'a'
  input.oninput()
  await new Promise(resolve => setTimeout(resolve, 250))
  await ui.nodes.findLast(n => n.cls === 'm-hit').onclick()
  assert.equal(ui.editor().value, 'draft')
})
