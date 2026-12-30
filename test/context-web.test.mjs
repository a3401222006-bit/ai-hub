import test from 'node:test'
import assert from 'node:assert/strict'
import {bindContext} from '../web/context.js'

function setup(t) {
  const el = () => ({
    style:{setProperty(){}}, setAttribute(){}, after(){}, addEventListener(){},
    append(){}, replaceChildren(){}, hidePopover(){}
  })
  const button = el()
  globalThis.document = {getElementById:() => button}
  globalThis.window = {addEventListener(){}}
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
  })
  const sync = bindContext({el, tr:s => s})
  return context => {
    sync({id:1, context}, 'zh-CN')
    return button.style.color
  }
}

test('上下文用到 70% 时变黄', t => {
  const draw = setup(t)
  assert.equal(draw({used:70, limit:100}), 'var(--jev)')
})

test('没有用量时清掉之前的红色', t => {
  const draw = setup(t)
  assert.equal(draw({used:90, limit:100}), 'var(--err)')
  assert.equal(draw(null), '')
})
