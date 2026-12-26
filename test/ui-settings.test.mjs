import test from 'node:test'
import assert from 'node:assert/strict'
import { preview, modified, matches, hint } from '../web/settings.js'

test('过滤忽略大小写和两头空格，能找到说明和选项', () => {
  assert.ok(matches('  gEmIni ', 'AI 忙时再发一句', hint('busyMode', 'steer')))
  assert.ok(matches('排队', '聊天', '插话', '排队', '打断'))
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
  assert.equal(hint('busyMode', 'queue'), '等它做完这一轮再发。')
  assert.match(hint('busyMode', 'interrupt'), /停/)
  assert.match(hint('snapshotDays', 0), /一直留/)
  for (const key of ['autoPick', 'autoReview', 'delegate']) {
    assert.notEqual(hint(key, false), hint(key, true))
  }
})
