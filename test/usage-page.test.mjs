import test from 'node:test'
import assert from 'node:assert/strict'

async function page(t) {
  const nodes = {}, fields = []
  function el(tag, cls) {
    const node = {
      dataset: {}, style: { setProperty() {} }, classList: { add() {}, remove() {} },
      setAttribute() {}, focus() {}, querySelectorAll: () => [], contains: () => true,
      add(option) { this.value ??= option.value },
      replaceChildren(...items) { this.value = items[0]?.value; this.lastChild = items.at(-1) },
      append() {}, remove() { this.isConnected = false }, getBoundingClientRect: () => ({ width: 10, height: 10 })
    }
    if (cls) nodes[cls] = node
    if (tag === 'select') fields.push(node)
    return node
  }
  globalThis.document = {
    addEventListener() {}, body: { append(node) { node.isConnected = true } },
    elementFromPoint: () => ({ closest: () => ({ dataset: { i: '0' } }) })
  }
  globalThis.Option = class { constructor(name, value) { this.value = String(value) } }
  globalThis.innerWidth = 800
  t.after(() => { delete globalThis.document; delete globalThis.Option; delete globalThis.innerWidth })
  const { usagePage } = await import('../web/usage.js')
  const root = el(), year = new Date().getFullYear()
  const result = {
    year, years: [year, year - 1], unit: 'year', backfill: {}, totals: { new: 0, out: 0, replies: 0 },
    days: Array.from({ length: 365 }, (_, i) => ({ at: +new Date(year, 0, i + 1) })),
    projects: [], models: [], quotas: []
  }
  const view = usagePage({ el, $: () => root, PROVIDERS: [], NAME: {}, enter() {}, storeLocal() {},
    readLocal: key => key === 'usage-days' ? '365' : '', api: async () => result })
  t.after(view.leave)
  view.show()
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(nodes['u-table'].lastChild)
  return { nodes, fields, view }
}

test('切换年份时改指标，保留刚选的年份', async t => {
  const { fields: [, year, , metric] } = await page(t)
  const selected = String(year.value - 1)
  year.value = selected
  year.onchange()
  metric.value = 'replies'
  metric.onchange()
  assert.equal(year.value, selected)
})

for (const action of ['方向键换栏', '离开页面']) test(action + '后收起旧栏提示', async t => {
  const { nodes, view } = await page(t)
  const bars = nodes['u-bars'], tip = nodes['u-tip']
  bars.onpointermove({ pointerType: 'mouse', clientX: 50, clientY: 50 })
  assert.ok(tip.isConnected)
  if (action === '离开页面') view.leave()
  else bars.onkeydown({ key: 'ArrowRight', preventDefault() {} })
  assert.equal(tip.isConnected, false)
})
