import test from 'node:test'
import assert from 'node:assert/strict'

async function page(t, sample, saved = {}, expanded = true) {
  const nodes = {}, fields = []
  function el(tag, cls, textContent) {
    const node = {
      dataset: {}, style: { setProperty() {} }, classList: { add() {}, remove() {}, contains: () => expanded },
      setAttribute() {}, focus() {}, querySelectorAll: () => [], contains: () => true,
      add(option) { this.value ??= option.value },
      replaceChildren(...items) { this.value = items[0]?.value; this.lastChild = items.at(-1) },
      textContent, children: [], append(...items) { this.children.push(...items) }, remove() { this.isConnected = false }, getBoundingClientRect: () => ({ width: 10, height: 10 })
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
  if (sample) Object.assign(result, sample)
  const view = usagePage({ el, $: () => root, PROVIDERS: sample ? ['gpt'] : [], NAME: { gpt: 'GPT' }, enter() {}, storeLocal(key, value) { saved[key] = value },
    readLocal: key => saved[key] ?? (key === 'usage-days' ? '365' : ''), api: async url => {
      const query = new URLSearchParams(url.split('?')[1])
      if (query.get('days') === '7') return { ...result, unit: 'day', days: result.days.slice(0, 7) }
      return { ...result, year: Number(query.get('year')) || year }
    } })
  t.after(view.leave)
  view.show()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(!!nodes['u-table'].lastChild, expanded)
  return { nodes, fields, view }
}

test('比较完整日的读写量时排除还没过完的今天', async t => {
  const days = [200, 100, 100, 1].map((n, i) => ({
    at: +new Date(2026, 0, i + 1), gpt: { new: n, out: 0, cache: 0, replies: 1 }
  }))
  const { nodes } = await page(t, { unit: 'day', days })
  nodes['u-bars'].onpointerdown({ pointerType: 'touch' })
  assert.equal(nodes['u-detail'].children.at(-2).textContent, '为其他日期平均的 2 倍')
})

test('切换年份时改指标，保留刚选的年份', async t => {
  const { fields: [, year, , metric] } = await page(t)
  const selected = String(year.value - 1)
  year.value = selected
  year.onchange()
  metric.value = 'replies'
  metric.onchange()
  assert.equal(year.value, selected)
})

test('重新打开用量页时恢复本机选过的年份', async t => {
  const saved = {}
  const { fields: [, year], view } = await page(t, null, saved)
  const selected = String(year.value - 1)
  year.value = selected
  year.onchange()
  await new Promise(resolve => setImmediate(resolve))
  view.leave()
  const { fields } = await page(t, null, saved)
  assert.equal(String(fields[1].value), selected)
})

test('切到七天再回到一年，保留选中的年份', async t => {
  const { fields: [days, year] } = await page(t)
  const selected = String(year.value - 1)
  year.value = selected
  year.onchange()
  await new Promise(resolve => setImmediate(resolve))
  for (const range of ['7', '365']) {
    days.value = range
    days.onchange()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(String(year.value), selected)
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

test('表格收着时不建，数字照常出来', async t => {
  const { nodes } = await page(t, undefined, {}, false)
  assert.equal(nodes['u-table'].lastChild, undefined)
})

test('选「含重看前文」时把重看的也算进去，默认不算', async t => {
  const days = [1, 1, 1, 1].map((n, i) => ({ at: +new Date(2026, 0, i + 1), gpt: { new: 10, out: 5, cache: i ? 85 : 285, replies: 1 } }))
  const ratio = async saved => {
    const { nodes } = await page(t, { unit: 'day', days }, saved)
    nodes['u-bars'].onpointerdown({ pointerType: 'touch' })
    return nodes['u-detail'].children.at(-2).textContent
  }
  assert.equal(await ratio({}), '为其他日期平均的 1 倍')
  assert.equal(await ratio({ 'usage-metric': 'all' }), '为其他日期平均的 3 倍')
})
