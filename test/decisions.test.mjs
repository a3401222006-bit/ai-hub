import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { scan } from '../server/importer.mjs'
import { card, strip } from '../server/card.mjs'
import { firstSentence, parseAskAnswer, parseCarriedBlock } from '../web/decisions.js'
import { makeEnv, writeFile, writeLines, claudePath, startApp, waitUntil } from './helper.mjs'

const fakeCliPath = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url))
const H = { 'x-ai-hub': '1' }

function makeCli(logFile) {
  const extra = logFile ? ['--log', logFile] : []
  return {
    claude: [process.execPath, fakeCliPath, 'claude', ...extra],
    codex: [process.execPath, fakeCliPath, 'codex', ...extra],
    antigravity: [process.execPath, fakeCliPath, 'agy', ...extra],
  }
}

function readLog(logFile) {
  if (!fs.existsSync(logFile)) return []
  return fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
}

function openSseAt(port, reqPath = '/api/events', { headers = {}, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const events = []
    const waiters = []
    let buffer = ''
    let ended = false
    let resRef = null

    const notify = () => {
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i]
        const idx = events.findIndex(w.pred)
        if (idx >= 0) {
          waiters.splice(i, 1)
          clearTimeout(w.timer)
          w.resolve(events.splice(idx, 1)[0])
        }
      }
    }

    const req = http.request({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: reqPath,
      headers: { Host: `127.0.0.1:${port}`, Accept: 'text/event-stream', ...headers },
    }, res => {
      resRef = res
      res.on('error', () => {})
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error(`Unexpected SSE status: ${res.statusCode}`))
      }
      res.setEncoding('utf8')
      res.on('data', chunk => {
        buffer += chunk.replaceAll('\r\n', '\n')
        while (true) {
          const sep = buffer.indexOf('\n\n')
          if (sep < 0) break
          const raw = buffer.slice(0, sep)
          buffer = buffer.slice(sep + 2)
          const ev = { id: null, event: 'message', data: '' }
          let hasField = false
          for (const line of raw.split('\n')) {
            if (!line || line.startsWith(':')) continue
            hasField = true
            if (line.startsWith('id:')) ev.id = line.replace(/^id: ?/, '')
            else if (line.startsWith('event:')) ev.event = line.replace(/^event: ?/, '')
            else if (line.startsWith('data:')) ev.data += (ev.data ? '\n' : '') + line.replace(/^data: ?/, '')
          }
          if (hasField) {
            events.push(ev)
            notify()
          }
        }
      })
      res.on('end', () => {
        ended = true
        while (waiters.length) {
          const w = waiters.pop()
          clearTimeout(w.timer)
          w.reject(new Error('SSE stream ended before expected event'))
        }
      })
      resolve({
        nextEvent(pred = () => true, waitMs = timeoutMs) {
          const idx = events.findIndex(pred)
          if (idx >= 0) return Promise.resolve(events.splice(idx, 1)[0])
          if (ended) return Promise.reject(new Error('SSE stream already ended'))
          return new Promise((resEv, rejEv) => {
            const entry = { pred, resolve: resEv, reject: rejEv, timer: null }
            entry.timer = setTimeout(() => {
              const wi = waiters.indexOf(entry)
              if (wi >= 0) waiters.splice(wi, 1)
              rejEv(new Error(`Timed out waiting for SSE event after ${waitMs}ms`))
            }, waitMs)
            waiters.push(entry)
          })
        },
        close() {
          ended = true
          while (waiters.length) clearTimeout(waiters.pop().timer)
          req.destroy()
          resRef?.destroy()
        },
      })
    })
    req.on('error', reject)
    req.end()
  })
}

test('增改删、SSE 通知、密钥遮罩和跨源拦截', async t => {
  const env = makeEnv('ai-hub-dec-crud-')
  const app = await startApp(env, { cli: makeCli() })
  const sse = await openSseAt(app.port, '/api/events?ui=1')
  t.after(async () => {
    sse.close()
    await app.close()
    env.cleanup()
  })

  const post = (p, body, headers = H) => app.req({ method: 'POST', path: p, headers, body })
  const patch = (p, body, headers = H) => app.req({ method: 'PATCH', path: p, headers, body })

  // 缺头或跨源 403
  assert.equal((await post('/api/decisions', { text: '不能成' }, {})).status, 403)
  assert.equal((await post('/api/decisions', { text: '不能成' }, { ...H, Origin: 'http://evil.example' })).status, 403)

  // 新增
  const secret = 'sk-' + 'AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  const c = await post('/api/decisions', { text: '数据库用 SQLite', why: '零依赖 ' + secret })
  assert.equal(c.status, 201)
  const item = c.json()
  assert.ok(item.id)
  assert.equal(item.project, null)
  assert.equal(item.projectName, '通用')
  assert.equal(item.state, 'on')
  assert.ok(!c.text.includes(secret))
  assert.match(item.why, /\[已遮住\]/)

  const ev1 = await sse.nextEvent(e => e.event === 'decisions')
  assert.equal(ev1.data, '{}')

  // 列表
  const list1 = (await app.req({ path: '/api/decisions' })).json()
  assert.equal(list1.items.length, 1)
  assert.equal(list1.items[0].id, item.id)
  assert.deepEqual(list1.projects, [{ project: null, name: '通用', count: 1 }])

  // 修改和作废
  const u1 = await patch('/api/decisions/' + item.id, { text: '数据库用 node:sqlite', why: 'Node 24 自带', state: 'dropped' })
  assert.equal(u1.status, 200)
  assert.equal(u1.json().text, '数据库用 node:sqlite')
  assert.equal(u1.json().state, 'dropped')

  assert.equal((await app.req({ path: '/api/decisions' })).json().items.length, 0)
  assert.equal((await app.req({ path: '/api/decisions?all=1' })).json().items.length, 1)

  // 恢复有效
  const u2 = await patch('/api/decisions/' + item.id, { state: 'on' })
  assert.equal(u2.status, 200)
  assert.equal(u2.json().state, 'on')
  assert.equal((await app.req({ path: '/api/decisions' })).json().items.length, 1)

  // 删除
  assert.equal((await post('/api/decisions/' + item.id + '/delete', {}, {})).status, 403)
  const del = await post('/api/decisions/' + item.id + '/delete', {})
  assert.equal(del.status, 200)
  assert.equal((await app.req({ path: '/api/decisions?all=1' })).json().items.length, 0)
  assert.equal((await post('/api/decisions/' + item.id + '/delete', {})).status, 404)
})

test('替代与恢复：不能直接改回被替代项，作废新条后可恢复，删除新条自动恢复旧条', async t => {
  const env = makeEnv('ai-hub-dec-rep-')
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })
  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const patch = (p, body) => app.req({ method: 'PATCH', path: p, headers: H, body })

  const proj = path.join(env.root, 'proj-a')
  const d1 = (await post('/api/decisions', { project: proj, text: '方案一', why: '最初想法' })).json()
  const r2 = await post('/api/decisions', { text: '方案二', replaces: d1.id })
  assert.equal(r2.status, 201)
  const d2 = r2.json()
  assert.equal(d2.project, proj)
  assert.equal(d2.replaces, d1.id)
  assert.equal(d2.replacesText, '方案一')

  // 默认只返回有效的
  const active = (await app.req({ path: '/api/decisions' })).json().items
  assert.deepEqual(active.map(x => x.id), [d2.id])

  // all=1 可以看到被替代的旧条
  const all = (await app.req({ path: '/api/decisions?all=1' })).json().items
  const d1After = all.find(x => x.id === d1.id)
  assert.equal(d1After.state, 'replaced')
  assert.equal(d1After.replacedBy, d2.id)

  // 新条还有效时，旧条不能直接改回有效，也不能再被替代
  assert.equal((await patch('/api/decisions/' + d1.id, { state: 'on' })).status, 409)
  assert.equal((await post('/api/decisions', { text: '方案三', replaces: d1.id })).status, 409)

  // 作废新条后，旧条才能改回有效
  assert.equal((await patch('/api/decisions/' + d2.id, { state: 'dropped' })).status, 200)
  const restored = await patch('/api/decisions/' + d1.id, { state: 'on' })
  assert.equal(restored.status, 200)
  assert.equal(restored.json().state, 'on')
  assert.equal(restored.json().replacedBy, null)

  // 再次替代后直接删除新条，旧条自动恢复有效
  const d3 = (await post('/api/decisions', { text: '方案三', replaces: d1.id })).json()
  assert.equal((await post('/api/decisions/' + d3.id + '/delete', {})).status, 200)
  const back = (await app.req({ path: '/api/decisions' })).json().items
  assert.deepEqual(back.map(x => [x.id, x.state, x.replacedBy]), [[d1.id, 'on', null]])
})

test('并发替代只成一次', async t => {
  const env = makeEnv('ai-hub-dec-race-')
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })
  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const old = (await post('/api/decisions', { text: '原决定' })).json()

  const results = await Promise.all(
    Array.from({ length: 5 }, (_, i) => post('/api/decisions', { text: '新决定 ' + i, replaces: old.id }))
  )
  const statuses = results.map(r => r.status).sort((a, b) => a - b)
  assert.deepEqual(statuses, [201, 409, 409, 409, 409])

  const winner = results.find(r => r.status === 201).json()
  const active = (await app.req({ path: '/api/decisions' })).json().items
  assert.deepEqual(active.map(x => x.id), [winner.id])
  const all = (await app.req({ path: '/api/decisions?all=1' })).json().items
  assert.equal(all.find(x => x.id === old.id).replacedBy, winner.id)
})

test('用工作树路径也能选到原项目的决定', async t => {
  const env = makeEnv('ai-hub-dec-tree-')
  const dir = path.join(env.root, 'tree')
  fs.mkdirSync(dir)
  writeFile(path.join(env.home, 'worktrees.json'), JSON.stringify({
    version: 1, trees: [{ path: dir, root: env.root, branch: 'dev', byApp: true, createdAt: 1 }], removed: [], checking: []
  }))
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })
  const item = (await app.req({ method: 'POST', path: '/api/decisions', headers: H, body: { project: dir, text: '用原生模块' } })).json()
  assert.equal(item.project, env.root)
  const list = (await app.req({ path: '/api/decisions?project=' + encodeURIComponent(dir) })).json()
  assert.deepEqual(list.items, [item])
})

test('项目归属与搜索（含通配符转义）', async t => {
  const env = makeEnv('ai-hub-dec-proj-')
  const alphaDir = path.join(env.root, 'alpha-proj')
  const betaDir = path.join(env.root, 'beta-proj')
  fs.mkdirSync(alphaDir, { recursive: true })
  fs.mkdirSync(betaDir, { recursive: true })

  writeLines(claudePath(env.sourceHome, 'alpha', 'sess-alpha.jsonl'), [
    { type: 'user', uuid: 'u1', cwd: alphaDir, timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '接口格式怎么定' } },
    { type: 'assistant', uuid: 'a1', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '建议统一用 JSON' }] } },
  ])
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const thread = (await app.req({ path: '/api/threads' })).json().threads[0]
  const items = (await app.req({ path: `/api/threads/${thread.id}/items` })).json().items
  const aiItem = items.find(i => i.author === 'claude')

  // 带 threadId 时项目从会话取，覆盖手传 project
  const dAlpha = (await post('/api/decisions', {
    threadId: thread.id,
    itemId: aiItem.id,
    project: betaDir,
    text: '接口统一返回 JSON',
    why: '前端解析简单，覆盖率 100%_pass',
  })).json()
  assert.equal(dAlpha.project, alphaDir)
  assert.equal(dAlpha.projectName, 'alpha-proj')
  assert.equal(dAlpha.provider, 'claude')
  assert.equal(dAlpha.threadTitle, '接口格式怎么定')
  assert.equal(dAlpha.itemOrd, aiItem.ord)

  const dBeta = (await post('/api/decisions', { project: betaDir, text: '端口默认 4777', why: '避免冲突' })).json()
  const dGen = (await post('/api/decisions', { text: '界面文字用大白话中文' })).json()
  assert.equal(dGen.project, null)
  assert.equal(dGen.projectName, '通用')

  // 按项目筛选，同时 projects 仍列全
  const onlyAlpha = (await app.req({ path: '/api/decisions?project=' + encodeURIComponent(alphaDir) })).json()
  assert.deepEqual(onlyAlpha.items.map(x => x.id), [dAlpha.id])
  assert.equal(onlyAlpha.projects.length, 3)

  const onlyGen = (await app.req({ path: '/api/decisions?project=__none__' })).json()
  assert.deepEqual(onlyGen.items.map(x => x.id), [dGen.id])

  // 搜索 text 和 why，且 % _ 不会当通配符
  const s1 = (await app.req({ path: '/api/decisions?q=' + encodeURIComponent('JSON') })).json().items
  assert.deepEqual(s1.map(x => x.id), [dAlpha.id])

  const s2 = (await app.req({ path: '/api/decisions?q=' + encodeURIComponent('冲突') })).json().items
  assert.deepEqual(s2.map(x => x.id), [dBeta.id])

  const s3 = (await app.req({ path: '/api/decisions?q=' + encodeURIComponent('100%_pass') })).json().items
  assert.deepEqual(s3.map(x => x.id), [dAlpha.id])

  const s4 = (await app.req({ path: '/api/decisions?q=' + encodeURIComponent('%') })).json().items
  assert.deepEqual(s4.map(x => x.id), [dAlpha.id])
})

test('越界和非法输入返回 400', async t => {
  const env = makeEnv('ai-hub-dec-400-')
  const projDir = path.join(env.root, 'proj')
  fs.mkdirSync(projDir, { recursive: true })
  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })
  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const patch = (p, body) => app.req({ method: 'PATCH', path: p, headers: H, body })

  // POST /api/decisions 越界
  for (const bad of [
    {},
    { text: '   ' },
    { text: '字'.repeat(501) },
    { text: '合法', why: '理'.repeat(1001) },
    { text: '合法', why: 123 },
    { text: '合法', provider: 'other' },
    { text: '合法', extra: 1 },
  ]) {
    assert.equal((await post('/api/decisions', bad)).status, 400, JSON.stringify(bad))
  }

  // GET 参数非法
  assert.equal((await app.req({ path: '/api/decisions?all=2' })).status, 400)

  // PATCH 越界
  const d = (await post('/api/decisions', { text: '基准' })).json()
  for (const bad of [
    {},
    { text: '' },
    { text: '字'.repeat(501) },
    { why: '理'.repeat(1001) },
    { state: 'replaced' },
    { state: 'other' },
    { badKey: true },
  ]) {
    assert.equal((await patch('/api/decisions/' + d.id, bad)).status, 400, JSON.stringify(bad))
  }

  // 带上决定：非数组、找不到 id、超过 20 条、合计超过 6000 字
  assert.equal((await post('/api/chats', { provider: 'claude', cwd: projDir, text: '你好', decisions: 'bad' })).status, 400)
  assert.equal((await post('/api/chats', { provider: 'claude', cwd: projDir, text: '你好', decisions: ['no-such-id'] })).status, 400)

  const twentyOne = []
  for (let i = 0; i < 21; i++) {
    twentyOne.push((await post('/api/decisions', { text: '短条 ' + i })).json().id)
  }
  assert.equal((await post('/api/chats', { provider: 'claude', cwd: projDir, text: '你好', decisions: twentyOne })).status, 400)

  const longIds = []
  for (let i = 0; i < 13; i++) {
    longIds.push((await post('/api/decisions', { text: '长'.repeat(500) })).json().id)
  }
  assert.equal((await post('/api/chats', { provider: 'claude', cwd: projDir, text: '你好', decisions: longIds })).status, 400)

  // /api/open 越界和 404
  assert.equal((await post('/api/open', {})).status, 400)
  assert.equal((await post('/api/open', { threadId: '   ' })).status, 400)
  assert.equal((await post('/api/open', { threadId: 'missing-thread' })).status, 404)
})

test('带上决定时发给假命令行的内容里有决定，而会话里和导入后显示的只有用户的话', async t => {
  const env = makeEnv('ai-hub-dec-carry-')
  const logFile = path.join(env.root, 'cli.log')
  const projDir = path.join(env.root, 'work')
  writeFile(path.join(projDir, 'a.txt'), 'init\n')

  const app = await startApp(env, { cli: makeCli(logFile) })
  const db = open(env.home)
  t.after(async () => {
    db.close()
    await app.close()
    env.cleanup()
  })

  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const waitDone = (id, minRuns) => waitUntil(async () => {
    const r = (await app.req({ path: `/api/threads/${id}/run` })).json()
    return r.active === null && r.runs.length >= minRuns ? r : null
  })

  const d1 = (await post('/api/decisions', { project: projDir, text: '只用原生模块', why: '零依赖' })).json()
  const d2 = (await post('/api/decisions', { project: projDir, text: '时间一律用 UTC 毫秒' })).json()

  // 1. 新会话带上 2 条决定
  const createRes = await post('/api/chats', {
    provider: 'claude',
    cwd: projDir,
    text: '帮我写个小工具',
    decisions: [d1.id, d2.id],
  })
  assert.equal(createRes.status, 202)
  const { threadId } = createRes.json()
  await waitDone(threadId, 1)

  const prompts1 = readLog(logFile).filter(e => e.event === 'prompt')
  assert.equal(prompts1.length, 1)
  assert.match(prompts1[0].text, /这个项目已经定下的事/)
  assert.ok(prompts1[0].text.includes('只用原生模块'))
  assert.ok(prompts1[0].text.includes('理由：零依赖'))
  assert.ok(prompts1[0].text.includes('时间一律用 UTC 毫秒'))
  assert.ok(prompts1[0].text.endsWith('帮我写个小工具'))

  // 会话标题和 runs.text 只有用户自己写的话
  const tRow = db.prepare('SELECT title FROM threads WHERE id=?').get(threadId)
  assert.equal(tRow.title, '帮我写个小工具')
  const rRow = db.prepare('SELECT text FROM runs WHERE thread_id=?').get(threadId)
  assert.equal(rRow.text, '帮我写个小工具')

  // 2. 已有会话 /send 带上 1 条决定
  const sendRes = await post(`/api/threads/${threadId}/send`, {
    text: '再加个校验函数',
    decisions: [d1.id],
  })
  assert.equal(sendRes.status, 202)
  await waitDone(threadId, 2)

  const prompts2 = readLog(logFile).filter(e => e.event === 'prompt')
  assert.equal(prompts2.length, 2)
  assert.ok(prompts2[1].text.includes('只用原生模块'))
  assert.ok(prompts2[1].text.endsWith('再加个校验函数'))
  const latestRun = db.prepare('SELECT text FROM runs WHERE thread_id=? ORDER BY rowid DESC LIMIT 1').get(threadId)
  assert.equal(latestRun.text, '再加个校验函数')

  // 3. 原厂会话记录导入后，标题和交接卡都不露带上的决定
  writeLines(claudePath(env.sourceHome, 'work', 'imported-with-dec.jsonl'), [
    { type: 'user', uuid: 'u1', cwd: projDir, timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: prompts1[0].text } },
    { type: 'assistant', uuid: 'a1', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '写好了' }] } },
  ])
  scan(db, env.sourceHome)
  const imported = db.prepare("SELECT t.id,t.title FROM threads t JOIN natives v ON v.id=t.current_ref WHERE v.native_id='imported-with-dec'").get()
  assert.equal(imported.title, '帮我写个小工具')
  assert.equal(strip(prompts1[0].text), '帮我写个小工具')
  const handoff = card(db, imported.id, { to: 'codex' })
  assert.ok(handoff.includes('帮我写个小工具'))
  assert.ok(!handoff.includes('只用原生模块'))
  assert.ok(!handoff.includes('【已定下的事'))

  // 界面辅助函数核对
  const parsed = parseCarriedBlock(prompts1[0].text)
  assert.equal(parsed.count, 2)
  assert.ok(parsed.body.includes('只用原生模块'))
  assert.equal(firstSentence('**先用 SQLite**。\n第二行不管'), '先用 SQLite。')
  assert.equal(parseAskAnswer('User has answered your questions: "用哪家"="选 Claude". You can now continue.'), '选 Claude')
})

test('/api/open 有窗口和没窗口两种情况', async t => {
  const env = makeEnv('ai-hub-open-')
  writeLines(claudePath(env.sourceHome, 'p', 'open-sess.jsonl'), [
    { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '从外面打开我' } },
  ])
  const app = await startApp(env, { cli: makeCli() })
  const streams = []
  t.after(async () => {
    for (const s of streams) s.close()
    await app.close()
    env.cleanup()
  })

  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const threadId = (await app.req({ path: '/api/threads' })).json().threads[0].id

  // 只有不带 ui=1 的水滴连接时，不算窗口
  const droplet = await openSseAt(app.port, '/api/events')
  streams.push(droplet)
  const r0 = await post('/api/open', { threadId })
  assert.equal(r0.status, 200)
  assert.deepEqual(r0.json(), { windows: 0 })

  // 20 秒内第一个带 ui=1 的窗口连上，收到一次 open
  const win1 = await openSseAt(app.port, '/api/events?ui=1')
  streams.push(win1)
  const firstOpen = await win1.nextEvent(e => e.event === 'open')
  assert.deepEqual(JSON.parse(firstOpen.data), { threadId })

  // 第二个窗口连上时不再重复收到那次记住的 open
  const win2 = await openSseAt(app.port, '/api/events?ui=1')
  streams.push(win2)
  await post('/api/decisions', { text: '探针事件' })
  const probe = await win2.nextEvent(e => e.event === 'open' || e.event === 'decisions')
  assert.equal(probe.event, 'decisions')
  await droplet.nextEvent(e => e.event === 'decisions') // 把刚才的探针事件先读走，后面才测得准

  // 现在有 2 个窗口，/api/open 返回 windows:2 且两扇窗都收到，水滴不收到
  const r2 = await post('/api/open', { threadId })
  assert.equal(r2.status, 200)
  assert.deepEqual(r2.json(), { windows: 2 })
  const [e1, e2] = await Promise.all([
    win1.nextEvent(e => e.event === 'open'),
    win2.nextEvent(e => e.event === 'open'),
  ])
  assert.deepEqual(JSON.parse(e1.data), { threadId })
  assert.deepEqual(JSON.parse(e2.data), { threadId })

  await post('/api/decisions', { text: '确认水滴没收到 open' })
  const dropEv = await droplet.nextEvent(e => e.event === 'open' || e.event === 'decisions')
  assert.equal(dropEv.event, 'decisions')

  // 关掉所有窗口，超过 20 秒后不再补发
  win1.close()
  win2.close()
  await waitUntil(async () => {
    const r = await post('/api/open', { threadId })
    return r.status === 200 && r.json().windows === 0
  }, { label: 'windows closed' })

  const future = Date.now() + 21_000
  const mock = t.mock.method(Date, 'now', () => future)
  const win3 = await openSseAt(app.port, '/api/events?ui=1')
  streams.push(win3)
  mock.mock.restore()

  await post('/api/decisions', { text: '过期后不补发' })
  const afterExpire = await win3.nextEvent(e => e.event === 'open' || e.event === 'decisions')
  assert.equal(afterExpire.event, 'decisions')
})

test('v10 旧库升级到 v11 不丢数据且重复打开无碍', t => {
  const env = makeEnv('ai-hub-v10-v11-')
  let db = open(env.home)
  t.after(() => {
    db?.close()
    env.cleanup()
  })

  writeLines(claudePath(env.sourceHome, 'p', 'keep.jsonl'), [
    { type: 'user', uuid: 'u1', promptId: 'p1', cwd: 'C:\\work\\keep', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '升级前保留的会话' } },
    {
      type: 'assistant',
      uuid: 'a1',
      timestamp: '2026-01-01T00:00:02.000Z',
      message: { id: 'm1', model: 'claude-test', content: [{ type: 'text', text: '升级前回答' }], usage: { input_tokens: 10, output_tokens: 5 } },
    },
  ])
  scan(db, env.sourceHome)
  const thread = db.prepare('SELECT id FROM threads').get()
  db.prepare("INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,text,answer) VALUES('r1',?,'C:\\work\\keep','done',1,2,'问','答')").run(thread.id)

  const snapshot = () => ['threads', 'natives', 'items', 'runs', 'usage'].map(tbl =>
    db.prepare(`SELECT * FROM ${tbl} ORDER BY rowid`).all()
  )
  const before = snapshot()
  assert.equal(before[0].length, 1)
  assert.equal(before[2].length, 2)
  assert.equal(before[3].length, 1)
  assert.equal(before[4].length, 1)

  // 模拟 v10 旧库
  db.exec('DROP TABLE decisions; PRAGMA user_version=10')
  db.close()
  db = null

  // 升级并重复打开两次
  for (let i = 0; i < 2; i++) {
    db = open(env.home)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 12)
    assert.deepEqual(snapshot(), before)
    if (i === 0) {
      db.prepare("INSERT INTO decisions(id,project,text,why,thread_id,state,created_at,updated_at) VALUES('d1','C:\\work\\keep','新表可用','',?,'on',1,1)").run(thread.id)
    }
    db.close()
    db = null
  }
  db = open(env.home)
  assert.equal(db.prepare('SELECT text FROM decisions WHERE id=?').get('d1').text, '新表可用')
})
