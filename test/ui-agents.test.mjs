import test from 'node:test'
import assert from 'node:assert/strict'
import { agentPanel } from '../web/agents.js'

function el(tag, cls, textContent) {
  return {
    tag, textContent, children: [],
    append(...nodes) { this.children.push(...nodes) },
    prepend(node) { this.children.unshift(node) },
    replaceChildren(...nodes) { this.children = nodes },
    setAttribute() {}, querySelector() { return el('g') },
    insertBefore(node) { this.append(node) }
  }
}

test('后台刷新名单时保留保存密钥的失败提示', async t => {
  const old = globalThis.document
  globalThis.document = { createElementNS: (_, tag) => el(tag), createTextNode: text => el('', '', text) }
  t.after(() => { globalThis.document = old })
  const agents = el('section')
  async function api(path, body) {
    if (body) throw new Error('保存失败')
    return { agents: [{ id: 'demo', state: 'needs_key' }], presets: [] }
  }
  const panel = agentPanel({ api, el, agents })
  await panel.refresh()
  const [notice, , cards] = agents.children[0].children
  const row = cards.children[0].children
  const input = row.find(n => n.tag === 'input')
  input.value = 'demo'
  input.oninput()
  await row.find(n => n.tag === 'button').onclick()
  assert.equal(notice.textContent, '保存失败')
  await panel.refresh()
  assert.equal(notice.textContent, '保存失败')
})
