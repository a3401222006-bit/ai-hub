import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryPage, diffLines } from '../web/memory.js'

const tick = () => new Promise(resolve => setImmediate(resolve))

async function setup(t, group = 'global', history, initial = 'a', version = { at: 1, text: 'old' }) {
  const nodes = []
  const noop = () => {}
  function el(tag, cls, textContent) {
    const node = { tag, cls, textContent, dataset: {}, classList: { add: noop, remove: noop, toggle: noop },
      append: noop, replaceChildren: noop, setAttribute: noop, 
      setSelectionRange(start,end,direction) { Object.assign(node,{selectionStart:start,selectionEnd:end,selectionDirection:direction}) },
      focus() { document.activeElement=node }, addEventListener: noop }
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
  files[0].group = group
  files[0].text = initial
  let finish
  function api(url, body) {
    if (url.endsWith('/history?at=1')) return version
    if (url.endsWith('/history')) return history || { items: [{ at: Date.now(), text: 'old' }] }
    if (url.endsWith('/restore') || url.endsWith('/delete')) return new Promise((resolve, reject) => {
      finish = err => err ? reject(err) : resolve({ ...files[0], text: 'old', backupAt: Date.now() })
    })
    if (url.includes('/search?')) return { results: [{ ...files[0], line: 1 }] }
    if (body) return new Promise(resolve => { finish = () => resolve({ ...files[0], ...body, hash: 'new' }) })
    return url === '/api/memory' ? { files } : { ...files.find(f => url.endsWith('/' + f.id)) }
  }
  let undo
  const page = memoryPage({ $: el, el, api, NAME: {}, enter: noop, notify: (_, opts) => { undo = opts?.action }, storeLocal: noop, markdown: noop })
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
  return { nodes, select, editor, type, page, undo: () => undo(), finish: async err => { finish(err); await saved; await tick() } }
}

test('save preserves editor selection, focus and scroll', async t => {
  const ui = await setup(t)
  const old = ui.editor()
  old.focus()
  old.setSelectionRange(1, 4, 'backward')
  old.scrollTop = 77
  old.scrollLeft = 11
  await ui.finish()
  const next = ui.editor()
  assert.equal(document.activeElement, next)
  assert.deepEqual([next.selectionStart, next.selectionEnd, next.selectionDirection, next.scrollTop, next.scrollLeft], [1, 4, 'backward', 77, 11])
})

test('history needs text before restore and ignores a late reply after leave', async t => {
  const version = Promise.withResolvers()
  const ui = await setup(t, 'global', { items: [{ at: 1 }] }, 'a', version.promise)
  await ui.finish()
  ui.nodes.findLast(n => n.textContent === '历史').onclick()
  await tick()
  assert.equal(ui.nodes.findLast(n => n.textContent === '恢复到这一版').disabled, true)
  const before = ui.editor()
  ui.page.leave()
  version.resolve({ text: 'old' })
  await tick()
  assert.equal(ui.editor(), before)
})

test('历史列表省略首版正文时自动补读并显示对比', async t => {
  const ui = await setup(t, 'global', { items: [{ at: 1, text: null }] })
  await ui.finish()
  ui.nodes.findLast(n => n.textContent === '历史').onclick()
  await tick()
  assert.ok(ui.nodes.some(n => n.cls === 'm-diff-line del'))
})

test('撤回所有输入后，Windows 换行的文件不应提示未保存', async t => {
  const ui = await setup(t, 'global', null, 'a\r\nb')
  await ui.finish()
  globalThis.confirm = () => true
  await ui.select('b')
  await ui.select('a')
  globalThis.confirm = () => false
  ui.type('a\nb!')
  ui.type('a\nb')
  assert.equal(ui.page.confirmLeave(), true)
})

test('恢复遇到冲突后可以再次恢复历史版本', async t => {
  const ui = await restoring(t)
  await ui.finish({ status: 409, data: { hash: 'disk', text: 'disk' } })
  assert.equal(ui.nodes.findLast(n => n.textContent === '恢复到这一版').disabled, false)
})

test('切换文件等待正文时，旧历史不能重新显示旧编辑器', async t => {
  const history = Promise.withResolvers()
  const ui = await setup(t, 'global', history.promise)
  await ui.finish()
  ui.nodes.findLast(n => n.textContent === '历史').onclick()
  history.resolve({ items: [] })
  const before = ui.editor()
  await ui.select('b')
  assert.deepEqual(ui.nodes.slice(ui.nodes.indexOf(before) + 1).filter(n => n.cls === 'm-editor').map(n => n.value), ['b'])
})

test('相同的长文件不应显示为整篇删改', () => {
  const text = '行\n'.repeat(500)
  assert.equal(diffLines(text, text).every(([sign]) => sign === ' '), true)
})

async function restoring(t) {
  const ui = await setup(t)
  await ui.finish()
  ui.nodes.findLast(n => n.textContent === '历史').onclick()
  await tick()
  ui.nodes.findLast(n => n.textContent === '恢复到这一版').onclick()
  return ui
}

test('恢复历史时切到另一份文件，保留新文件的草稿', async t => {
  const ui = await restoring(t)
  await ui.select('b')
  ui.type('draft')
  await ui.finish()
  assert.equal(ui.editor().value, 'draft')
})

test('恢复期间继续输入，保留草稿', async t => {
  const ui = await restoring(t)
  ui.type('draft')
  await ui.finish()
  assert.equal(ui.editor().value, 'draft')
  assert.equal(ui.page.confirmLeave(), false)
})

test('删除期间切到另一份文件，离开时仍提醒保存', async t => {
  const ui = await setup(t, 'memory')
  await ui.finish()
  globalThis.confirm = () => true
  ui.nodes.findLast(n => n.cls === 'm-del').onclick()
  await ui.select('b')
  ui.type('draft')
  await ui.finish()
  globalThis.confirm = () => false
  assert.equal(ui.page.confirmLeave(), false)
})

test('撤销删除时取消切换，保留另一份文件的草稿', async t => {
  const ui = await setup(t, 'memory')
  await ui.finish()
  globalThis.confirm = () => true
  ui.nodes.findLast(n => n.cls === 'm-del').onclick()
  await ui.finish()
  await ui.select('b')
  ui.type('draft')
  globalThis.confirm = () => false
  const undone = ui.undo()
  await ui.finish()
  await undone
  assert.equal(ui.editor().value, 'draft')
})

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

test('重新进入时，列表返回前输入的草稿不能被自动重读覆盖', async t => {
  const ui = await setup(t)
  await ui.finish()
  ui.page.leave()
  ui.page.show()
  ui.type('draft')
  await tick()
  assert.equal(ui.editor().value, 'draft')
  assert.equal(ui.page.confirmLeave(), false)
})

test('确认删除后到响应返回前，编辑器应禁止输入以免丢稿', async t => {
  const ui = await setup(t, 'memory')
  await ui.finish()
  globalThis.confirm = () => true
  ui.nodes.findLast(n => n.cls === 'm-del').onclick()
  assert.equal(ui.editor().readOnly, true)
  await ui.finish()
})
