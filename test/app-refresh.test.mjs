import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

test('放回输入框时小结重画，同一批话只追加一次', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const input = {value: '草稿'}, buttons = [], claims = new Set()
  const noop = () => {}, S = {cur: 'a'}
  const ctx = {
    S, tr: s => s, draftKey: () => S.cur, loadRun: noop, setErr: assert.fail,
    $: () => input, saveDraft: noop, autoGrow: noop, renderSuggestion: noop,
    el(tag) {
      const node = {append: noop}
      if (tag === 'button') buttons.push(node)
      return node
    },
    api: async (_, {key}) => {
      // 同一窗口重试会拿到同一批话
      if (!claims.size) claims.add(key)
      return {unsent: claims.has(key) ? ['没发的话'] : []}
    },
  }
  input.focus = noop
  vm.runInNewContext(src.slice(src.indexOf('const claims ='), src.indexOf('const isMac =')) +
    src.slice(src.indexOf('function putBack('), src.indexOf('const dropPending =')), ctx)
  const draw = () => ctx.recovery({append: noop}, {id: 'r', unsent: ['没发的话']})
  draw()
  const first = buttons[0].onclick()
  draw()
  await Promise.all([first, buttons[1]?.onclick()])
  assert.equal(input.value, '草稿\n\n没发的话')
})

test('流程图首次读取晚到，不能覆盖自动刷新的进度', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const S = {token: 0, flowId: 'a', flowView: 'detail'}, requests = []
  const ctx = {
    S, document: {}, enterFlows: () => true, tr: s => s,
    $: () => ({focus() {}}), renderFlow() {},
    api: () => new Promise(resolve => requests.push(resolve)),
  }
  vm.runInNewContext(src.slice(src.indexOf('let flowSeq ='), src.indexOf('/* ---- 状态和额度')), ctx)
  const first = ctx.openFlow('a'), second = ctx.refreshFlow()
  requests[1]({steps: [1]})
  await second
  requests[0]({steps: []})
  await first
  assert.equal(S.flow.steps.length, 1)
})

test('同一会话的旧刷新晚到，不能抹掉新消息', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const S = {cur: 'a', items: [{ord: 0}]}
  const requests = [], noop = () => {}
  const ctx = {
    S, api: () => new Promise(resolve => requests.push(resolve)),
    $: () => ({querySelector: noop}), atEnd: () => true,
    decisions: {onItemsRefresh: noop}, renderHead: noop, renderPermission: noop, renderItems: noop,
    renderLive: noop, renderRunFoot: noop,
  }
  vm.runInNewContext(src.slice(src.indexOf('let itemsVersion ='), src.indexOf('const draftKey =')), ctx)
  const first = ctx.refresh(), second = ctx.refresh()
  requests[1]({items: [{ord: 0}, {ord: 1}], thread: {}})
  await second
  requests[0]({items: [{ord: 0}], thread: {}})
  await first
  assert.equal(S.items.length, 2)
})

test('发送失败退回图片后，新贴的图片传完也要刷新预览', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const noop = () => {}, input = {value: '你好'}
  const S = {cur: 'a', thread: {}, options: {}, items: [], pending: [], inflight: new Set(),
    drafts: new Map([['a', {pics: [{id: 'old'}]}]])}
  let fail, upload, preview
  const ctx = {
    S, draftKey: () => S.cur, $: id => id === 'input' ? input : {}, desktop: {}, branch: null,
    withForce: () => new Promise((_, reject) => { fail = reject }),
    fetch: () => new Promise(resolve => { upload = resolve }),
    showPics: (list = []) => { preview = list.map(p => p.id) },
    lostRole: noop, selected: noop, target: () => ({}), groupInfo: noop, structuredClone,
    comparing: noop, needsRead: noop, providerInfo: () => ({ok: true}), reviewBusy: noop,
    decisions: {getCarried: () => [], checkPendingAsk: noop}, shownUsers: new Map(),
    pendId: 0, sendCount: 0, WIN: 'w', flushDrafts: noop, clean: noop, storeLocal: noop,
    disk: new Map(), autoGrow: noop, renderSwitch: noop, renderPending: noop, setErr: noop,
    saveDraft: noop, remember: noop, giveBack: noop, dirty: new Set(), removeLocal: noop,
  }
  vm.runInNewContext(src.slice(src.indexOf('function attach('), src.indexOf("$('input').onpaste")) +
    src.slice(src.indexOf('const dropPending ='), src.indexOf('let branch = null')), ctx)
  const sending = ctx.send({preventDefault: noop})
  ctx.attach({preventDefault: noop, dataTransfer: {files: [{type: 'image/png'}]}})
  const pic = S.drafts.get('a').pics[0]
  fail(new Error('发送失败'))
  await sending
  upload({ok: true, json: async () => ({id: 'new'})})
  await pic.ready
  assert.deepEqual(Array.from(preview), ['old', 'new'])
})

test('路径已改、下一次查询还在等时，旧目录不能填入建议', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  let query, respond, input
  const cwd = {value: 'D:/a', addEventListener(name, fn) { if (name === 'input') input = fn }}
  const folders = {replaceChildren(...options) { this.values = options.map(o => o.value) }}
  const ctx = {
    desktop: {embedded: true}, tr: s => s, el: () => ({}),
    $: id => id === 'cwd' ? cwd : folders,
    later: fn => () => { query = fn },
    api: () => new Promise(resolve => { respond = resolve }),
  }
  vm.runInNewContext(src.slice(src.indexOf('if (desktop.embedded) {'), src.indexOf('// 在自己的窗口里')), ctx)
  input()
  const first = query()
  cwd.value = 'D:/ab'
  input()
  respond({dirs: ['D:/a/b']})
  await first
  assert.equal(folders.values, undefined)
  const second = query()
  respond({dirs: ['D:/ab/c']})
  await second
  assert.deepEqual(folders.values, ['D:/ab/c'])
})
