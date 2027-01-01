import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { scan } from '../server/importer.mjs'
import { activity, board, summary } from '../server/activity.mjs'
import { boardPage, formatElapsed } from '../web/board.js'
import { makeEnv, writeFile, writeLines, claudePath, antigravityPath, startApp, waitUntil } from './helper.mjs'

const fakeCliPath = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url))
const H = { 'x-ai-hub': '1' }

async function showBoard(t, api, notify, reconcile = () => {}) {
  const old = globalThis.document
  globalThis.document = { addEventListener() {} }
  t.after(() => { globalThis.document = old })
  let button
  const el = (_, cls) => {
    const node = { contains: () => false, querySelector() {}, append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {},
      focus() {}, matches: () => false, dataset: {}, style: { setProperty() {} } }
    if (cls === 'b-seen-all') button = node
    return node
  }
  const page = boardPage({ $: el, el, shown: () => [], NAME: {}, PROVIDERS: [], settings: {},
    recent: () => null, enabled: () => [], enter() {}, storeLocal() {}, reconcile,
    api, notify, reloadInbox() {} })
  t.after(() => page.leave())
  page.show()
  await new Promise(resolve => setImmediate(resolve))
  return { page, button }
}

test('同一会话换了任务，停止要重新确认', async t => {
  let since = 1, stops = 0, button
  const { page } = await showBoard(t, async url => {
    if (url === '/api/board') return { waiting: [], running: [{ threadId: 'a', title: '任务', mine: true, since }], failed: [], done: [] }
    if (url.endsWith('/stop')) stops++
    return { repos: [] }
  }, assert.fail, (_, entries, cache) => {
    for (const entry of entries) {
      if (entry.key !== 'run:a') continue
      if (!cache.has(entry.key)) cache.set(entry.key, entry.make())
      else entry.update(cache.get(entry.key))
      button = cache.get(entry.key).stopBtn
    }
  })
  await button.onclick()
  since++
  page.show()
  await new Promise(resolve => setImmediate(resolve))
  await button.onclick()
  assert.equal(stops, 0)
  await button.onclick()
  assert.equal(stops, 1)
  since++
  page.show()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(button.disabled, false)
})

test('旧任务停止失败不能解锁新任务正在等待的停止按钮', async t => {
  let since = 1, button
  const pending = []
  const { page } = await showBoard(t, async url => {
    if (url === '/api/board') return { running: [{ threadId: 'a', title: '任务', mine: true, since }] }
    if (url.endsWith('/stop')) return new Promise((resolve, reject) => pending.push({ resolve, reject }))
    return { repos: [] }
  }, () => {}, (_, entries, cache) => {
    for (const entry of entries) {
      if (!cache.has(entry.key)) cache.set(entry.key, entry.make())
      else entry.update(cache.get(entry.key))
      button = cache.get(entry.key).stopBtn
    }
  })
  await button.onclick()
  const first = button.onclick()
  since++
  page.show()
  await new Promise(resolve => setImmediate(resolve))
  await button.onclick()
  const second = button.onclick()
  pending[0].reject(new Error('超时'))
  await first
  assert.equal(button.disabled, true)
  pending[1].resolve()
  await second
})

test('线路图读取中收到变更，读完后再取一次', async t => {
  let finish, reads = 0
  const { page } = await showBoard(t, async url => {
    if (url === '/api/board') return { waiting: [], running: [], failed: [], done: [] }
    if (++reads === 1) return new Promise(resolve => { finish = resolve })
    return { repos: [] }
  })
  page.lanesChanged()
  finish({ repos: [] })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads, 2)
})

test('都看过了：部分失败时刷新列表并提示', async t => {
  let message, loads = 0
  const done = [{ threadId: 'a', at: 1 }, { compareId: 'b', at: 2 }]
  const { button } = await showBoard(t, async url => {
    if (url === '/api/board') return { waiting: [], running: [], failed: [], done: ++loads === 1 ? done : done.slice(1) }
    if (url === '/api/compares/b/seen') throw new Error('写入失败')
    return { repos: [] }
  }, msg => { message = msg })
  await button.onclick()
  assert.equal(loads, 2)
  assert.equal(message, '写入失败')
})

function makeCli(logFile) {
  const extra = logFile ? ['--log', logFile] : []
  return {
    claude: [process.execPath, fakeCliPath, 'claude', ...extra],
    codex: [process.execPath, fakeCliPath, 'codex', ...extra],
    antigravity: [process.execPath, fakeCliPath, 'agy', ...extra],
  }
}

function seedExternal(db, {
  threadId, nativeRef, nativeId, provider, origin = 'app', title = '外部会话', project = 'proj',
  parentNativeId = null, updatedAt, items = [],
}) {
  db.prepare(`INSERT INTO threads(id,kind,title,project,machine,created_at,updated_at,current_ref)
    VALUES(?, 'single', ?, ?, 'test', ?, ?, ?)`).run(threadId, title, project, updatedAt, updatedAt, nativeRef)
  db.prepare(`INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,parent_native_id,cwd,adapter_version,state)
    VALUES(?, ?, ?, ?, ?, 'test', ?, ?, 2, 'active')`).run(nativeRef, threadId, provider, origin, nativeId, parentNativeId, 'C:\\work\\' + project)
  items.forEach((it, idx) => {
    db.prepare(`INSERT INTO items(id,thread_id,native_ref,native_key,kind,author,text,tool_name,tool_status,tool_input,tool_output,created_at,ord)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(it.id || `${threadId}-i${idx + 1}`, threadId, nativeRef, it.key || `k${idx + 1}`,
        it.kind, it.author, it.text ?? null, it.toolName ?? null, it.toolStatus ?? null,
        it.toolInput ?? null, it.toolOutput ?? null, it.at ?? updatedAt, idx + 1)
  })
}

test('外部命令入参被截断后仍显示命令开头', t => {
  const env = makeEnv('ai-hub-board-command-')
  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })
  const now = Date.now()
  const cmd = 'node build.js ' + 'x'.repeat(4000)
  seedExternal(db, {
    threadId: 'a', nativeRef: 'n-a', nativeId: 'root', provider: 'codex', updatedAt: now,
    items: [{ kind: 'tool', author: 'codex', toolName: 'exec_command',
      toolStatus: 'running', toolInput: JSON.stringify({ cmd }).slice(0, 4000) }],
  })
  assert.equal(board(db, {}, now).running[0].note, cmd.slice(0, 39) + '…')
})

test('派活参数 task 格式异常时仍能打开状态台', t => {
  const env = makeEnv('ai-hub-board-task-')
  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })
  const now = Date.now()
  seedExternal(db, {
    threadId: 'a', nativeRef: 'n-a', nativeId: 'root', provider: 'claude', updatedAt: now,
    items: [{ kind: 'tool', author: 'claude', toolName: 'mcp__gpt__ask_gpt',
      toolStatus: 'running', toolInput: '{"task":{"text":"检查文件"}}' }],
  })
  assert.equal(board(db, {}, now).running[0].threadId, 'a')
})

test('同时派活时按完整任务匹配，别把同一段开头认成同一个任务', t => {
  const env = makeEnv('ai-hub-board-parallel-')
  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })
  const now = Date.now()
  for (const id of ['a', 'b']) {
    const task = '请检查下面的文件并给出修改意见。'.repeat(5) + id + '.js'
    seedExternal(db, {
      threadId: id, nativeRef: 'n-' + id, nativeId: id, provider: 'claude', updatedAt: now,
      items: [{ kind: 'tool', author: 'claude', toolName: 'mcp__gpt__ask_gpt',
        toolStatus: 'running', toolInput: JSON.stringify({ task }), at: id === 'a' ? now : now - 1000 }],
    })
    seedExternal(db, {
      threadId: 'child-' + id, nativeRef: 'child-n-' + id, nativeId: 'child-' + id,
      provider: 'codex', origin: 'ask_gpt', updatedAt: now,
      items: [{ kind: 'message', author: 'user', text: task, at: id === 'b' ? now : now - 500 }],
    })
  }
  const rows = board(db, {}, now).running
  assert.equal(rows.length, 2)
  for (const row of rows) assert.deepEqual(row.members, [row.threadId, 'child-' + row.threadId])
  db.prepare("UPDATE items SET text=substr(text,1,length(text)-4)||CASE thread_id WHEN 'child-a' THEN 'b.js' ELSE 'a.js' END WHERE author='user'").run()
  for (const row of board(db, {}, now).running) {
    assert.deepEqual(row.members, [row.threadId, row.threadId === 'a' ? 'child-b' : 'child-a'])
  }
})

test('外部会话派活后又问用户，只出现在等你里', t => {
  const env = makeEnv('ai-hub-board-wait-')
  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })
  const now = Date.now()
  seedExternal(db, {
    threadId: 'a', nativeRef: 'n-a', nativeId: 'root', provider: 'claude', updatedAt: now,
    items: [
      { kind: 'tool', author: 'claude', toolName: 'mcp__gpt__ask_gpt', toolStatus: 'running', at: now - 1000 },
      { kind: 'tool', author: 'claude', toolName: 'AskUserQuestion', toolStatus: 'running' },
    ],
  })
  const result = board(db, {}, now)
  assert.equal(result.waiting[0].threadId, 'a')
  assert.deepEqual(result.running, [])
})

test('没有东西时返回四个空数组', async t => {
  const env = makeEnv('ai-hub-board-empty-')
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const res = await app.req({ path: '/api/board' })
  assert.equal(res.status, 200)
  assert.deepEqual(res.json(), { waiting: [], running: [], done: [], failed: [] })
})

test('活动判断：总管发的（含 starting/running/finishing）、别处在跑的、等别家的、超时不算，且只能停自己发的', async t => {
  const env = makeEnv('ai-hub-board-act-')
  const projDir = path.join(env.root, 'work')
  writeFile(path.join(projDir, 'a.txt'), 'init\n')
  const gateFile = path.join(env.root, 'gate.flag')

  const app = await startApp(env, { cli: makeCli() })
  const db = open(env.home)
  t.after(async () => {
    db.close()
    await app.close()
    env.cleanup()
  })

  // 1. 别处正在跑的（最近 30 秒在改文件，mine=false）
  const now = Date.now()
  seedExternal(db, {
    threadId: 'ext-edit', nativeRef: 'n-ext-edit', nativeId: 'ext-edit-1',
    provider: 'claude', title: '桌面版改代码', project: 'demo', updatedAt: now - 30_000,
    items: [
      { kind: 'message', author: 'user', text: '改一下 app.js', at: now - 40_000 },
      { kind: 'tool', author: 'claude', toolName: 'Edit', toolStatus: 'running', toolInput: JSON.stringify({ file_path: 'C:\\demo\\web\\app.js' }), at: now - 30_000 },
    ],
  })

  // 2. 别处等别家回话（15 分钟前调用 ask_gpt，超过 10 分钟但在 30 分钟内，仍算在跑）
  seedExternal(db, {
    threadId: 'ext-ask', nativeRef: 'n-ext-ask', nativeId: 'ext-ask-1',
    provider: 'claude', title: '等 GPT 复核', project: 'demo', updatedAt: now - 15 * 60_000,
    items: [
      { kind: 'message', author: 'user', text: '问下 GPT', at: now - 16 * 60_000 },
      { kind: 'tool', author: 'claude', toolName: 'mcp__gpt__ask_gpt', toolStatus: 'running', toolInput: JSON.stringify({ task: '检查并发问题' }), at: now - 15 * 60_000 },
    ],
  })

  // 3. 超时不算：普通工具超过 10 分钟、用户发话超过 2 分钟、等别家超过 30 分钟
  seedExternal(db, {
    threadId: 'old-tool', nativeRef: 'n-old-tool', nativeId: 'old-tool-1',
    provider: 'claude', title: '超时工具', updatedAt: now - 12 * 60_000,
    items: [{ kind: 'tool', author: 'claude', toolName: 'Edit', toolStatus: 'running', at: now - 12 * 60_000 }],
  })
  seedExternal(db, {
    threadId: 'old-user', nativeRef: 'n-old-user', nativeId: 'old-user-1',
    provider: 'codex', title: '超时提问', updatedAt: now - 3 * 60_000,
    items: [{ kind: 'message', author: 'user', text: '很久之前问的', at: now - 3 * 60_000 }],
  })
  seedExternal(db, {
    threadId: 'old-ask', nativeRef: 'n-old-ask', nativeId: 'old-ask-1',
    provider: 'claude', title: '超时派活', updatedAt: now - 35 * 60_000,
    items: [{ kind: 'tool', author: 'claude', toolName: 'mcp__gpt__ask_gpt', toolStatus: 'running', at: now - 35 * 60_000 }],
  })

  // 4. 总管自己发的（真跑假命令行，mine=true）
  const createRes = await app.req({
    method: 'POST', path: '/api/chats', headers: H,
    body: { provider: 'claude', cwd: projDir, text: 'WAIT:' + gateFile },
  })
  assert.equal(createRes.status, 202)
  const { threadId: mineId } = createRes.json()

  const b1 = await waitUntil(async () => {
    const data = (await app.req({ path: '/api/board' })).json()
    return data.running.some(r => r.threadId === mineId && r.activity === '正在生成回复') ? data : null
  }, { label: 'hub run visible on board' })

  const mineRow = b1.running.find(r => r.threadId === mineId)
  assert.equal(mineRow.mine, true)
  assert.equal(mineRow.provider, 'claude')
  assert.equal(mineRow.activity, '正在生成回复')
  assert.deepEqual(mineRow.chain, [])

  const extEdit = b1.running.find(r => r.threadId === 'ext-edit')
  assert.ok(extEdit)
  assert.equal(extEdit.mine, false)
  assert.equal(extEdit.activity, '编辑文件')
  assert.equal(extEdit.note, 'app.js')

  const extAsk = b1.running.find(r => r.threadId === 'ext-ask')
  assert.ok(extAsk)
  assert.equal(extAsk.mine, false)
  assert.equal(extAsk.provider, 'codex')
  assert.equal(extAsk.activity, '已委派')
  assert.deepEqual(extAsk.chain.map(x => x.provider), ['claude', 'codex'])

  // 超时的全都不在 running 里
  assert.equal(b1.running.some(r => ['old-tool', 'old-user', 'old-ask'].includes(r.threadId)), false)

  // 停掉自己发的
  const stopRes = await app.req({ method: 'POST', path: `/api/threads/${mineId}/stop`, headers: H, body: {} })
  assert.equal(stopRes.status, 200)
  await waitUntil(async () => {
    const data = (await app.req({ path: '/api/board' })).json()
    return !data.running.some(r => r.threadId === mineId)
  }, { label: 'stopped hub run cleared from board' })

  // 5. 直接测 activity() 对 starting / finishing / 命令遮罩与截断 / 排队计数
  const secret = 'sk-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd'
  const fakeChat = {
    active: new Map([
      ['s1', { id: 'r1', threadId: 's1', startedAt: now - 1000, status: 'starting', live: [], queue: [], o: { provider: 'claude', cwd: projDir, text: '启动中' } }],
      ['s2', {
        id: 'r2', threadId: 's2', startedAt: now - 2000, status: 'running',
        live: [{ kind: 'tool', text: `Bash：curl -H "Authorization: Bearer ${secret}" https://example.com/very/long/path` }],
        queue: [{ id: 'q1', text: '下一句' }, { id: 'q2', text: '内部', relay: { hidden: true } }],
        o: { provider: 'claude', cwd: projDir, text: '运行命令中' },
      }],
      ['s3', { id: 'r3', threadId: 's3', startedAt: now - 3000, status: 'finishing', live: [{ kind: 'text', text: '完成' }], queue: [], o: { provider: 'codex', cwd: projDir, text: '收尾中' } }],
    ]),
  }
  const act = activity(db, fakeChat, now)
  assert.equal(act.running.find(r => r.threadId === 's1').activity, '正在启动')
  const r2 = act.running.find(r => r.threadId === 's2')
  assert.equal(r2.activity, '运行命令中')
  assert.equal(r2.queued, 1)
  assert.ok(!r2.note.includes(secret))
  assert.ok([...r2.note].length <= 40)
  assert.equal(act.running.find(r => r.threadId === 's3').activity, '收尾中')
})

test('接力链三家（外部派活与群聊接力都不重复占行）', t => {
  const env = makeEnv('ai-hub-board-chain-')
  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })

  const now = Date.now()
  // 外部三家：Claude -> GPT -> Gemini
  seedExternal(db, {
    threadId: 'chain-a', nativeRef: 'n-a', nativeId: 'claude-root',
    provider: 'claude', origin: 'app', title: '重构状态台', project: 'hub', updatedAt: now - 40_000,
    items: [
      { kind: 'message', author: 'user', text: '帮我重构状态台', at: now - 50_000 },
      { kind: 'tool', author: 'claude', toolName: 'mcp__gpt__ask_gpt', toolStatus: 'running', toolInput: JSON.stringify({ task: '请检查并发查询性能' }), at: now - 40_000 },
    ],
  })
  seedExternal(db, {
    threadId: 'chain-b', nativeRef: 'n-b', nativeId: 'codex-mid',
    provider: 'codex', origin: 'ask_gpt', title: '请检查并发查询性能', project: 'hub', updatedAt: now - 25_000,
    items: [
      { kind: 'message', author: 'user', text: '请检查并发查询性能', at: now - 35_000 },
      { kind: 'tool', author: 'codex', toolName: 'mcp__gemini__ask_gemini', toolStatus: 'running', toolInput: JSON.stringify({ task: '看看边界情况' }), at: now - 25_000 },
    ],
  })
  seedExternal(db, {
    threadId: 'chain-c', nativeRef: 'n-c', nativeId: 'gem-leaf',
    provider: 'antigravity', origin: 'ask_gemini', title: '看看边界情况', project: 'hub', updatedAt: now - 10_000,
    items: [
      { kind: 'message', author: 'user', text: '看看边界情况', at: now - 20_000 },
      { kind: 'tool', author: 'antigravity', toolName: 'read_file', toolStatus: 'running', toolInput: JSON.stringify({ Path: 'C:\\hub\\server\\activity.mjs' }), at: now - 10_000 },
    ],
  })

  const ext = activity(db, null, now)
  assert.equal(ext.running.length, 1)
  assert.equal(ext.running[0].threadId, 'chain-a')
  assert.equal(ext.running[0].provider, 'antigravity')
  assert.equal(ext.running[0].activity, '读取文件中')
  assert.equal(ext.running[0].note, 'activity.mjs')
  assert.deepEqual(ext.running[0].chain.map(c => c.provider), ['claude', 'codex', 'antigravity'])

  // 群聊三家接力：Claude -> GPT -> Gemini
  seedExternal(db, {
    threadId: 'grp-1', nativeRef: 'n-grp', nativeId: 'grp-native',
    provider: 'antigravity', origin: 'app', title: '群里讨论方案', project: 'hub', updatedAt: now - 5_000,
  })
  db.prepare(`INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,relay) VALUES
    ('gr1','grp-1','C:\\hub','done',?,?,'claude',?),
    ('gr2','grp-1','C:\\hub','done',?,?,'codex',?)`)
    .run(now - 20_000, now - 15_000, JSON.stringify({ n: 0, from: null, multi: false }),
      now - 14_000, now - 8_000, JSON.stringify({ n: 1, from: 'claude', multi: false }))

  const fakeChat = {
    active: new Map([
      ['grp-1', {
        id: 'gr3', threadId: 'grp-1', startedAt: now - 5_000, status: 'running',
        live: [{ kind: 'text', text: '我来补一下边界' }], queue: [],
        o: { provider: 'antigravity', cwd: 'C:\\hub', grp: { members: ['claude', 'codex', 'antigravity'], host: 'claude' }, relay: { n: 2, from: 'codex', multi: false } },
      }],
    ]),
  }
  const grp = activity(db, fakeChat, now)
  const gRow = grp.running.find(r => r.threadId === 'grp-1')
  assert.ok(gRow)
  assert.equal(gRow.mine, true)
  assert.equal(gRow.provider, 'antigravity')
  assert.deepEqual(gRow.chain.map(c => c.provider), ['claude', 'codex', 'antigravity'])
})

test('对比合并为一行并带 finished 进度，停止后清空', async t => {
  const env = makeEnv('ai-hub-board-cmp-')
  const projDir = path.join(env.root, 'proj')
  writeFile(path.join(projDir, 'a.txt'), 'hi\n')
  const gateFile = path.join(env.root, 'cmp.gate')

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  // 关掉 autoPick，避免测试触发真实选档
  assert.equal((await app.req({ method: 'PATCH', path: '/api/settings', headers: H, body: { autoPick: false } })).status, 200)

  const res = await app.req({
    method: 'POST', path: '/api/compares', headers: H,
    body: { providers: ['claude', 'codex', 'antigravity'], cwd: projDir, text: 'WAIT:' + gateFile },
  })
  assert.equal(res.status, 202)
  const { id: compareId } = res.json()

  // antigravity 因对比角色前缀直接答完，claude 和 codex 等待 gateFile -> finished 为 1/3，且只占一行
  const snap = await waitUntil(async () => {
    const b = (await app.req({ path: '/api/board' })).json()
    const row = b.running.find(r => r.compareId === compareId)
    return row && row.finished === '1/3' ? b : null
  }, { label: 'compare merged row with 1/3 finished' })

  assert.equal(snap.running.length, 1)
  const row = snap.running[0]
  assert.equal(row.compareId, compareId)
  assert.deepEqual(row.providers, ['claude', 'codex', 'antigravity'])
  assert.equal(row.finished, '1/3')
  assert.equal(row.mine, true)

  // 停掉对比
  assert.equal((await app.req({ method: 'POST', path: `/api/compares/${compareId}/stop`, headers: H, body: {} })).status, 200)
  await waitUntil(async () => {
    const b = (await app.req({ path: '/api/board' })).json()
    return !b.running.some(r => r.compareId === compareId)
  }, { label: 'compare stopped and removed from running' })
})

test('提问算等你、回答后消失（区分总管发和别的应用发）', t => {
  const env = makeEnv('ai-hub-board-ask-')
  const now = Date.now()
  const sessFile = claudePath(env.sourceHome, 'proj', 'ask-sess.jsonl')
  writeLines(sessFile, [
    { type: 'user', uuid: 'u1', cwd: 'C:\\proj', timestamp: new Date(now - 20_000).toISOString(), message: { role: 'user', content: '帮我选库' } },
    {
      type: 'assistant', uuid: 'a1', timestamp: new Date(now - 10_000).toISOString(),
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use', id: 'tu-ask-1', name: 'AskUserQuestion',
          input: { questions: [{ question: '要保留旧数据吗？' }] },
        }],
      },
    },
  ])

  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })

  scan(db, env.sourceHome)
  const b1 = board(db, null, now)
  assert.equal(b1.running.length, 0)
  assert.equal(b1.waiting.length, 1)
  assert.equal(b1.waiting[0].kind, 'ask')
  assert.equal(b1.waiting[0].outside, true)
  assert.equal(b1.waiting[0].text, '要保留旧数据吗？')

  // 同一条提问如果属于总管正在跑的会话，标 outside: false
  const tid = b1.waiting[0].threadId
  const fakeChat = {
    active: new Map([
      [tid, {
        id: 'r-ask', threadId: tid, startedAt: now - 15_000, status: 'running',
        live: [{ kind: 'tool', text: 'AskUserQuestion' }], queue: [],
        o: { provider: 'claude', cwd: 'C:\\proj', text: '帮我选库' },
      }],
    ]),
  }
  const bMine = board(db, fakeChat, now)
  assert.equal(bMine.waiting.length, 1)
  assert.equal(bMine.waiting[0].outside, false)
  assert.equal(bMine.waiting[0].text, '要保留旧数据吗？')

  // 用户回答之后，从 waiting 里消失
  fs.appendFileSync(sessFile, [
    JSON.stringify({
      type: 'user', uuid: 'u2', timestamp: new Date(now - 5_000).toISOString(),
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-ask-1', content: 'User has answered your questions: "要保留旧数据吗？"="保留".' }] },
    }),
    JSON.stringify({
      type: 'assistant', uuid: 'a2', timestamp: new Date(now - 2_000).toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text: '明白，会保留旧数据。' }] },
    }),
  ].join('\n') + '\n')
  scan(db, env.sourceHome)

  const b2 = board(db, null, now)
  assert.equal(b2.waiting.length, 0)
  assert.equal(b2.running.length, 0)
  assert.equal(board(db, fakeChat, now).waiting.length, 0)
})

test('摘要去掉地址里带括号的 Markdown 链接标记', () => {
  assert.equal(summary('已更新 [文档](https://example.com/a(b)) 的说明。'), '已更新 文档 的说明。')
})

test('summary 取句规则、刚交卷带改动文件数、标为看过不误伤后到的', async t => {
  // 纯函数测试
  assert.equal(summary('第一段说明。\n\n已经把 **状态台** 做好了。细节见上方列表。'), '已经把 状态台 做好了。')
  assert.equal(summary('先改完 `server/activity.mjs`。\n\n```js\nconst x = 1\n```'), '先改完 server/activity.mjs。')
  assert.equal(summary('保留 user_version 和 [文档](https://example.com) 说明！后面还有。'), '保留 user_version 和 文档 说明！')
  assert.equal(summary('长'.repeat(100)), '长'.repeat(79) + '…')
  assert.equal(summary(''), '')
  assert.ok(!summary('密钥 sk-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd 在这里。').includes('sk-AbCd'))

  // 前端耗时格式纯函数
  assert.equal(formatElapsed(1000, 13_000), '12 秒')
  assert.equal(formatElapsed(1000, 126_000), '2 分 05 秒')
  assert.equal(formatElapsed(1000, 3_721_000), '1 小时 02 分')

  // 端到端：刚交卷 + 改了 2 个文件 + 没做成 + 标为看过不误伤后到的
  const env = makeEnv('ai-hub-board-done-')
  const projDir = path.join(env.root, 'work')
  writeFile(path.join(projDir, 'a.txt'), 'init\n')
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  // 1. 正常完成并改 2 个文件（WRITE 改 a.txt 和 b.txt）
  const r1 = await app.req({ method: 'POST', path: '/api/chats', headers: H, body: { provider: 'claude', cwd: projDir, text: 'WRITE 第一轮' } })
  assert.equal(r1.status, 202)
  const { threadId } = r1.json()

  const bDone1 = await waitUntil(async () => {
    const b = (await app.req({ path: '/api/board' })).json()
    return b.done.find(d => d.threadId === threadId) ? b : null
  }, { label: 'first done item on board' })

  const item1 = bDone1.done.find(d => d.threadId === threadId)
  assert.equal(item1.files, 2)
  assert.ok(item1.summary.includes('claude-ok:WRITE 第一轮'))
  const at1 = item1.at

  // 2. 稍后再跑一轮新的（时间戳严格大于 at1）
  await new Promise(r => setTimeout(r, 25))
  const r2 = await app.req({ method: 'POST', path: `/api/threads/${threadId}/send`, headers: H, body: { text: '第二轮新结果' } })
  assert.equal(r2.status, 202)

  const bDone2 = await waitUntil(async () => {
    const b = (await app.req({ path: '/api/board' })).json()
    const d = b.done.find(x => x.threadId === threadId)
    return d && d.at > at1 ? b : null
  }, { label: 'second done item with newer at' })
  const at2 = bDone2.done.find(x => x.threadId === threadId).at
  assert.ok(at2 > at1)

  // 用旧的 at1 标为看过，不能误伤后到的 at2
  assert.equal((await app.req({ method: 'POST', path: `/api/threads/${threadId}/seen`, headers: H, body: { at: at1 } })).status, 200)
  const afterOldSeen = (await app.req({ path: '/api/board' })).json()
  assert.ok(afterOldSeen.done.some(x => x.threadId === threadId && x.at === at2))

  // 用 at2 标为看过后才真正消失
  assert.equal((await app.req({ method: 'POST', path: `/api/threads/${threadId}/seen`, headers: H, body: { at: at2 } })).status, 200)
  const afterNewSeen = (await app.req({ path: '/api/board' })).json()
  assert.equal(afterNewSeen.done.some(x => x.threadId === threadId), false)

  // 3. 失败的轮次进入 failed
  const rFail = await app.req({ method: 'POST', path: '/api/chats', headers: H, body: { provider: 'claude', cwd: projDir, text: 'FAIL 模拟失败' } })
  assert.equal(rFail.status, 202)
  const { threadId: failId } = rFail.json()

  const bFail = await waitUntil(async () => {
    const b = (await app.req({ path: '/api/board' })).json()
    return b.failed.find(x => x.threadId === failId) ? b : null
  }, { label: 'failed item on board' })
  assert.ok(bFail.failed.find(x => x.threadId === failId).summary)
})

test('antigravity ask_question 提问算等你，回答后消失', t => {
  const env = makeEnv('ai-hub-board-agy-ask-')
  const now = Date.now()
  const agyFile = antigravityPath(env.sourceHome, 'conv-ask-1')
  writeLines(agyFile, [
    { step_index: 1, type: 'USER_INPUT', created_at: now - 20_000, content: '<USER_REQUEST>\n帮我整理目录\n</USER_REQUEST>' },
    {
      step_index: 2, type: 'PLANNER_RESPONSE', created_at: now - 10_000,
      tool_calls: [{ name: 'ask_question', args: { questions: [{ question: '要删掉临时文件吗？' }] } }],
    },
  ])

  const db = open(env.home)
  t.after(() => {
    db.close()
    env.cleanup()
  })

  scan(db, env.sourceHome)
  const b1 = board(db, null, now)
  assert.equal(b1.waiting.length, 1)
  assert.equal(b1.waiting[0].provider, 'antigravity')
  assert.equal(b1.waiting[0].kind, 'ask')
  assert.equal(b1.waiting[0].outside, true)
  assert.equal(b1.waiting[0].text, '要删掉临时文件吗？')

  fs.appendFileSync(agyFile, [
    JSON.stringify({ step_index: 3, source: 'MODEL', status: 'DONE', created_at: now - 5_000, content: '保留临时文件' }),
    JSON.stringify({ step_index: 4, type: 'PLANNER_RESPONSE', created_at: now - 2_000, content: '好的，已保留临时文件。' }),
  ].join('\n') + '\n')
  scan(db, env.sourceHome)

  const b2 = board(db, null, now)
  assert.equal(b2.waiting.length, 0)
})
