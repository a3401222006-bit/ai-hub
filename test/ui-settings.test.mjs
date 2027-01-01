import test from 'node:test'
import assert from 'node:assert/strict'
import { preview, modified, matches, hint, needsReload, initSettings, settings } from '../web/settings.js'

test('只聚焦角色名字再离开，不覆盖另一窗口刚保存的名字', async t => {
  const before = { ...settings }, inputs = [], writes = []
  t.after(() => {
    Object.assign(settings, before)
    for (const key of ['document', 'Option', 'ResizeObserver']) delete globalThis[key]
  })
  globalThis.document = {}
  globalThis.Option = class {}
  globalThis.ResizeObserver = class { observe() {} }
  t.mock.method(globalThis, 'setInterval', () => {})
  function el(tag) {
    const node = {
      dataset: {}, style: {}, value: '', setAttribute() {}, removeAttribute() {},
      append(...children) { for (const child of children) if (typeof child === 'object') child.parentElement = node },
      prepend() {}, replaceChildren() {}, querySelector: () => ({}), querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top: 0 })
    }
    if (tag === 'input') inputs.push(node)
    return node
  }
  let name = '旧名'
  async function api(path, body) {
    if (body) writes.push(body)
    return { items: [], settings: { ...before, customRoles: [{ id: 'c_12345678', name }] } }
  }
  const ui = initSettings(api, el, el, () => {}, null, () => [], null, () => [])
  await ui.reload()
  const input = document.activeElement = inputs.find(i => i.value === name)
  name = '新名'
  await ui.reload()
  document.activeElement = null
  input.onblur()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(writes, [])
  assert.equal(input.value, name)
  input.value = '主动改名'
  input.oninput()
  input.onblur()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(writes[0].customRoles[0].name, '主动改名')
})

test('另一窗口已写入新语言时，本页仍要重新载入', () => {
  const storage = { language: 'en' }
  const tab = { removeItem(key) { delete this[key] } }
  assert.equal(needsReload('en', 'zh-CN', storage, tab), true)
  assert.equal(needsReload('en', 'zh-CN', storage, tab), false)
  assert.equal(needsReload('en', 'en', storage, tab), false)
  assert.equal(tab.languageReload, undefined)
})

test('移除失败的角色改动后，下一笔只改自己的字段并保留其他窗口的新值', () => {
  const saved = { roles: { do: { prompt: '旧', model: 'm' }, review: { prompt: '新' } } }
  const failed = { roleChange: { key: 'do', change: { prompt: '失败' } } }
  const next = { roleChange: { key: 'do', change: { model: 'other' } } }
  assert.equal(preview(saved, [failed, next], saved).roles.do.prompt, '失败')
  assert.deepEqual(preview(saved, [next], saved).roles, { do: { prompt: '旧', model: 'other' }, review: { prompt: '新' } })
  assert.equal(saved.roles.do.model, 'm')
})

test('过滤忽略大小写和两头空格，能找到说明和选项', () => {
  assert.ok(matches('  gEmIni ', 'AI 运行中发消息', hint('busyMode', 'steer')))
  assert.ok(matches('排队', '聊天', '中途补充', '排队', '打断'))
  assert.ok(matches('', '外观'))
  assert.equal(matches('找不到', '模型', '额度'), false)
})

test('修改判断逐层比较角色，忽略键的顺序', () => {
  const base = { do: { model: '', readOnly: false } }
  assert.equal(modified({ do: { readOnly: false, model: '' } }, base), false)
  assert.ok(modified({ do: { model: '', readOnly: true } }, base))
  assert.ok(modified(0, 30))
  assert.equal(modified(false, false), false)
})

test('连续恢复和编辑按队列顺序显示，失败移除后回到最近成功值', () => {
  const base = { roles: { do: { model: 'a' } }, notify: false, snapshotDays: 30 }
  const saved = { roles: { do: { model: 'b' } }, notify: true, snapshotDays: 1 }
  const reset = { roles: null, notify: null, snapshotDays: null }
  assert.deepEqual(preview(saved, [reset], base), base)
  const edit = { snapshotDays: 0 }
  assert.deepEqual(preview(saved, [reset, edit], base), { ...base, ...edit })
  assert.deepEqual(preview(saved, [edit], base), { ...saved, ...edit })
  assert.deepEqual(preview(saved, [edit, reset], base), base)
  assert.equal(reset.roles, null)
  assert.equal(saved.snapshotDays, 1)
})

test('说明跟随发送键、忙时操作、保留天数和开关', () => {
  assert.match(hint('sendKey', 'enter'), /Shift/)
  assert.equal(hint('sendKey', 'ctrl-enter'), 'Enter 换行。')
  assert.equal(hint('busyMode', 'queue'), '等待当前轮次完成后再发送。')
  assert.match(hint('busyMode', 'interrupt'), /停/)
  assert.match(hint('snapshotDays', 0), /永久保留/)
  for (const key of ['autoPick', 'autoReview', 'delegate']) {
    assert.notEqual(hint(key, false), hint(key, true))
  }
})
