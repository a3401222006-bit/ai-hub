import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {clean, mergeDraft} from '../web/ui.js'

function draftWindow() {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const input = {value: '', focus() {}}, noop = () => {}
  const storage = new Map()
  const ctx = {
    S: {cur: 'a', drafts: new Map(), inflight: new Set()}, draftKey: () => 'a',
    localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
    $: () => input, autoGrow: noop, renderSuggestion: noop, clean, mergeDraft,
    later: fn => fn, window: {addEventListener: noop},
    renderRunControls: noop, loadRun: noop, showPics: noop, tr: s => s,
    notify: msg => assert.fail(msg), api: async () => ({text: '排队的话'}),
  }
  vm.runInNewContext(src.slice(src.indexOf('function readLocal('), src.indexOf('const WIN =')) +
    src.slice(src.indexOf('function flushDrafts('), src.indexOf('function restoreDraft(')) +
    src.slice(src.indexOf('function otherDraft('), src.indexOf('const dropPending =')), ctx)
  return {ctx, input, storage}
}

test('会话先打开，找回未确认发送的话时也恢复模型和强度', async () => {
  const {ctx, input} = draftWindow()
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const noop = () => {}
  ctx.localStorage = {'hub:sending:a:win#1': JSON.stringify({text: '原话', picked: true, model: 'auto', effort: 'high'})}
  Object.assign(ctx, {navigator: {}, desktop: {}, renderModels: noop, setErr: noop})
  vm.runInNewContext(src.slice(src.indexOf('async function findLost('), src.indexOf('S.newGroup = S.drafts')) +
    src.slice(src.indexOf('function restoreDraft('), src.indexOf('function renderModels(')), ctx)
  ctx.restoreDraft()
  await ctx.findLost()
  assert.equal(input.value, '原话')
  assert.equal(ctx.S.drafts.get('a').model, 'auto')
  assert.equal(ctx.S.drafts.get('a').effort, 'high')
})

test('放回没发出的话时，保留另一个窗口刚存的草稿', () => {
  const {ctx, storage} = draftWindow()
  storage.set('hub:draft:a', JSON.stringify({text: '另一窗刚写的'}))
  ctx.putBack('a', '排队的话')
  assert.equal(JSON.parse(storage.get('hub:draft:a')).text, '另一窗刚写的\n\n排队的话')
})

test('改排队的话时，接在已有草稿后面并空一行', async () => {
  const {ctx, input} = draftWindow()
  input.value = '草稿'
  ctx.saveDraft()
  await ctx.takeQueued('r', 'q', true)
  assert.equal(input.value, '草稿\n\n排队的话')
})

test('直接派活时，纯图片草稿也要留给用户确认', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const input = {value: '', focus() {}}, pics = [{id: 'old'}]
  let sent = false
  const ctx = {
    S: {newChat: true, options: {}, drafts: new Map([['__new__', {pics}]])},
    openNewChat() {}, choose() {}, PROVIDERS: ['claude'], draftKey: () => '__new__',
    $: id => id === 'input' ? input : {requestSubmit() { sent = true }},
    insertText(text) { input.value += text },
  }
  vm.runInNewContext(src.slice(src.indexOf('async function startWith('), src.indexOf('/* ---- 对话')), ctx)
  await ctx.startWith('claude', '新任务', true)
  assert.equal(sent, false)
  assert.equal(input.value, '新任务')
  pics.pop()
  input.value = ''
  await ctx.startWith('claude', '新任务', true)
  assert.equal(sent, true)
})

test('另开会话时删掉的图片，创建成功后仍在原会话草稿里显示', async () => {
  const src = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
  const kept = {id: 'a'}, sent = {id: 'b'}, form = {}, noop = () => {}
  const draft = {text: '原稿', pics: [kept, sent]}
  let preview
  const ctx = {
    S: {cur: 't', token: 1, drafts: new Map([['t', draft]])},
    branch: {id: 't', carry: true, text: '原稿', pics: [sent], version: 1},
    $: id => id === 'branch-form' ? form : {value: '改写', selectedOptions: [{}], close: noop},
    target: () => ({provider: 'claude'}), needsRead: noop, effectiveRole: noop, settings: {},
    tr: s => s, withForce: async () => ({threadId: 'new'}), finishDraft: noop,
    showPics: (pics = []) => { preview = pics.map(p => p.id) },
    setRunning: noop, lazyThreads: noop, open: noop,
  }
  vm.runInNewContext(src.slice(src.indexOf("$('branch-form').onsubmit ="), src.indexOf('async function stopRun(')), ctx)
  await form.onsubmit({preventDefault: noop})
  assert.deepEqual(draft.pics, [kept])
  assert.deepEqual(preview, ['a'])
})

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
    readLocal: noop, written: new Map(),
    api: async (_, {key}) => {
      // 同一窗口重试会拿到同一批话
      if (!claims.size) claims.add(key)
      return {unsent: claims.has(key) ? ['没发的话'] : []}
    },
  }
  input.focus = noop
  vm.runInNewContext(src.slice(src.indexOf('const claims ='), src.indexOf('const isMac =')) +
    src.slice(src.indexOf('function otherDraft('), src.indexOf('const dropPending =')), ctx)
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
  const S = {cur: 'a', token: 1, items: [{ord: 0}]}
  const requests = [], noop = () => {}
  const ctx = {
    S, api: () => new Promise(resolve => requests.push(resolve)),
    $: () => ({querySelector: noop}), followEnd: () => true, itemsReady: S.token,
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
    lostRole: noop, selected: noop, target: () => ({}), groupInfo: noop, selectedMode: noop, structuredClone,
    comparing: noop, needsRead: noop, providerInfo: () => ({ok: true}), reviewBusy: noop,
    decisions: {getCarried: () => [], checkPendingAsk: noop}, shownUsers: new Map(),
    pendId: 0, sendCount: 0, WIN: 'w', flushDrafts: noop, clean: noop, storeLocal: noop,
    disk: new Map(), autoGrow: noop, renderSwitch: noop, renderPending: noop, setErr: noop,
    saveDraft: noop, remember: noop, giveBack: noop, dirty: new Set(), removeLocal: noop, wantGoal: noop, goalKeys: new Set(),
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
