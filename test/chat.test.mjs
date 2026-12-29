import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { FAKE_SECRET } from './fake-cli.mjs'
import { makeEnv, writeFile, writeLines, startApp, openSse, waitUntil } from './helper.mjs'

const fakeCliPath = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url))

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
  return fs
    .readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
}

const post = (app, reqPath, body = {}, headers = {}) =>
  app.req({ method: 'POST', path: reqPath, headers: { 'x-ai-hub': '1', ...headers }, body })

const waitRunDone = (app, threadId, minRuns = 1) =>
  waitUntil(async () => {
    const res = await app.req({ path: `/api/threads/${threadId}/run` })
    if (res.status !== 200) return null
    const data = res.json()
    return data.active === null && data.runs.length >= minRuns ? data : null
  }, { label: `run done (${threadId}, minRuns=${minRuns})` })

const waitActiveText = (app, threadId) =>
  waitUntil(async () => {
    const res = await app.req({ path: `/api/threads/${threadId}/run` })
    if (res.status !== 200) return null
    const data = res.json()
    return data.active?.status === 'running' && data.active.live.some(x => x.kind === 'text') ? data : null
  }, { label: `active text (${threadId})` })

test('三家新建会话后 /run 出现 done 和正确 changedFiles，undo 成功后再 undo 得 409', async () => {
  const env = makeEnv('ai-hub-chat-three-')
  let app
  try {
    app = await startApp(env, { cli: makeCli() })

    for (const [provider, tag] of [
      ['claude', 'claude'],
      ['codex', 'codex'],
      ['antigravity', 'agy'],
    ]) {
      const projDir = path.join(env.root, `proj-${provider}`)
      writeFile(path.join(projDir, 'a.txt'), 'orig-a\n')

      const createRes = await post(app, '/api/chats', { provider, cwd: projDir, text: 'WRITE' })
      assert.equal(createRes.status, 202, `${provider} create should return 202`)
      const { threadId, runId } = createRes.json()
      assert.ok(threadId && runId)

      const view = await waitRunDone(app, threadId, 1)
      assert.equal(view.runs.length, 1)
      const run = view.runs[0]
      assert.equal(run.id, runId)
      assert.equal(run.status, 'done')
      assert.equal(run.canUndo, true)
      assert.equal(run.undone, false)
      const changed = [...run.changedFiles].sort((a, b) => (a.path < b.path ? -1 : 1))
      assert.deepStrictEqual(changed, [
        { status: 'M', path: 'a.txt' },
        { status: 'A', path: 'b.txt' },
      ])
      assert.equal(fs.readFileSync(path.join(projDir, 'a.txt'), 'utf8'), `modified by ${tag}\n`)
      assert.equal(fs.readFileSync(path.join(projDir, 'b.txt'), 'utf8'), `created by ${tag}\n`)

      const undo1 = await post(app, `/api/runs/${runId}/undo`, {})
      assert.equal(undo1.status, 200)
      assert.equal(undo1.json().restored, 2)
      assert.equal(fs.readFileSync(path.join(projDir, 'a.txt'), 'utf8'), 'orig-a\n')
      assert.equal(fs.existsSync(path.join(projDir, 'b.txt')), false)

      const viewAfterUndo = (await app.req({ path: `/api/threads/${threadId}/run` })).json()
      assert.equal(viewAfterUndo.runs[0].undone, true)
      assert.equal(viewAfterUndo.runs[0].canUndo, false)

      const undo2 = await post(app, `/api/runs/${runId}/undo`, {})
      assert.equal(undo2.status, 409)
      assert.equal(undo2.json().error, 'cannot_undo')
    }
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('缺 x-ai-hub 或跨源 Origin 的 POST 得 403 且不启动命令行；非法路径与 - 开头 model 得 400', async () => {
  const env = makeEnv('ai-hub-chat-guard-')
  let app
  try {
    const logFile = path.join(env.root, 'cli.log')
    const projDir = path.join(env.root, 'proj')
    fs.mkdirSync(projDir, { recursive: true })
    app = await startApp(env, { cli: makeCli(logFile) })

    const noHeader = await app.req({
      method: 'POST',
      path: '/api/chats',
      body: { provider: 'claude', cwd: projDir, text: 'hello' },
    })
    assert.equal(noHeader.status, 403)

    const crossOrigin = await app.req({
      method: 'POST',
      path: '/api/chats',
      headers: { 'x-ai-hub': '1', Origin: 'http://evil.example' },
      body: { provider: 'claude', cwd: projDir, text: 'hello' },
    })
    assert.equal(crossOrigin.status, 403)

    const relPath = await post(app, '/api/chats', { provider: 'claude', cwd: 'relative/dir', text: 'hello' })
    assert.equal(relPath.status, 400)
    assert.equal(relPath.json().error, 'bad_request')

    const missingDir = await post(app, '/api/chats', {
      provider: 'claude',
      cwd: path.join(env.root, 'not-exist-dir'),
      text: 'hello',
    })
    assert.equal(missingDir.status, 400)
    assert.equal(missingDir.json().error, 'bad_request')

    const dashModel = await post(app, '/api/chats', {
      provider: 'claude',
      cwd: projDir,
      text: 'hello',
      model: '-evil-flag',
    })
    assert.equal(dashModel.status, 400)
    assert.equal(dashModel.json().error, 'bad_request')

    assert.equal(fs.existsSync(logFile), false, 'CLI must not have been spawned')
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('插话带的决定也要在当前轮显示', async () => {
  const { Chat } = await import('../server/chat.mjs')
  const run = { o: { provider: 'claude', text: '开场' }, status: 'running', live: [], queue: [], handle: { steer: async () => true } }
  const chat = Object.create(Chat.prototype)
  chat.active = new Map([['t', run]])
  chat.push = () => {}
  const decisions = '【已定下的事 · 1 条】\n只用原生模块\n【已定下的事到此】\n\n'
  await chat.deliver('t', { text: '继续', images: [], decisions }, 'steer', () => {})
  const [extra] = chat.shape(run).live
  assert.equal(extra.text, '继续')
  assert.equal(extra.decisions, decisions)
})

test('steer 对 claude/codex 返回 steered，对 agy 返回 queued 且之后自动发出', async () => {
  const env = makeEnv('ai-hub-chat-steer-')
  let app
  try {
    const logFile = path.join(env.root, 'cli.log')
    app = await startApp(env, { cli: makeCli(logFile) })

    for (const provider of ['claude', 'codex']) {
      const projDir = path.join(env.root, `steer-${provider}`)
      fs.mkdirSync(projDir, { recursive: true })

      const createRes = await post(app, '/api/chats', { provider, cwd: projDir, text: 'SLOW' })
      assert.equal(createRes.status, 202)
      const { threadId } = createRes.json()
      await waitActiveText(app, threadId)

      const steerRes = await post(app, `/api/threads/${threadId}/send`, {
        text: `FINISH ${provider}-steered`,
        mode: 'steer',
      })
      assert.equal(steerRes.status, 202)
      assert.equal(steerRes.json().steered, true)

      const doneView = await waitRunDone(app, threadId, 1)
      assert.equal(doneView.runs[0].status, 'done')

      const logs = readLog(logFile)
      assert.ok(
        logs.some(e => e.provider === provider && e.event === 'steer' && e.text === `FINISH ${provider}-steered`),
        `${provider} should receive steered text`
      )
    }

    // Antigravity 不支持插话：steer 变排队，并在第一轮结束后自动发出
    const agyDir = path.join(env.root, 'steer-agy')
    writeFile(path.join(agyDir, 'a.txt'), 'orig-a\n')
    const signalFile = path.join(env.root, 'agy-release.flag')

    const agyCreate = await post(app, '/api/chats', {
      provider: 'antigravity',
      cwd: agyDir,
      text: `WAIT:${signalFile}`,
    })
    assert.equal(agyCreate.status, 202)
    const { threadId: agyThread } = agyCreate.json()
    await waitActiveText(app, agyThread)

    const agySteer = await post(app, `/api/threads/${agyThread}/send`, { text: 'WRITE', mode: 'steer' })
    assert.equal(agySteer.status, 202)
    const agySteerBody = agySteer.json()
    assert.equal(agySteerBody.queued, true)
    assert.notEqual(agySteerBody.steered, true)

    const midView = (await app.req({ path: `/api/threads/${agyThread}/run` })).json()
    assert.deepStrictEqual(midView.active.queued.map(q=>q.text), ['WRITE'])

    // 放行第一轮，排队的话应自动发出并执行 WRITE
    writeFile(signalFile, 'go')
    const agyDone = await waitRunDone(app, agyThread, 2)
    assert.equal(agyDone.runs.length, 2)
    assert.equal(agyDone.runs[1].status, 'done')
    assert.equal(agyDone.runs[0].status, 'done')
    assert.deepStrictEqual(
      [...agyDone.runs[0].changedFiles].sort((a, b) => (a.path < b.path ? -1 : 1)),
      [
        { status: 'M', path: 'a.txt' },
        { status: 'A', path: 'b.txt' },
      ]
    )
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('interrupt 后状态是 interrupted 且新话接着跑；stop 清空排队', async () => {
  const env = makeEnv('ai-hub-chat-int-stop-')
  let app
  try {
    const logFile = path.join(env.root, 'cli.log')
    app = await startApp(env, { cli: makeCli(logFile) })

    // 1. interrupt 后状态是 interrupted，且新话接着跑
    const intDir = path.join(env.root, 'int-proj')
    writeFile(path.join(intDir, 'a.txt'), 'orig-a\n')
    const c1 = await post(app, '/api/chats', { provider: 'claude', cwd: intDir, text: 'SLOW' })
    assert.equal(c1.status, 202)
    const { threadId: t1 } = c1.json()
    await waitActiveText(app, t1)

    const intRes = await post(app, `/api/threads/${t1}/send`, { text: 'WRITE', mode: 'interrupt' })
    assert.equal(intRes.status, 202)
    assert.equal(intRes.json().queued, true)

    const v1 = await waitRunDone(app, t1, 2)
    assert.equal(v1.runs.length, 2)
    assert.equal(v1.runs[1].status, 'interrupted')
    assert.equal(v1.runs[0].status, 'done')
    assert.equal(fs.existsSync(path.join(intDir, 'b.txt')), true)

    // 2. stop 清空排队
    const stopDir = path.join(env.root, 'stop-proj')
    fs.mkdirSync(stopDir, { recursive: true })
    const c2 = await post(app, '/api/chats', { provider: 'codex', cwd: stopDir, text: 'SLOW' })
    assert.equal(c2.status, 202)
    const { threadId: t2 } = c2.json()
    await waitActiveText(app, t2)

    const q1 = await post(app, `/api/threads/${t2}/send`, { text: 'NEVER_RUN_1', mode: 'queue' })
    const q2 = await post(app, `/api/threads/${t2}/send`, { text: 'NEVER_RUN_2', mode: 'queue' })
    assert.equal(q1.status, 202)
    assert.equal(q2.status, 202)

    const beforeStop = (await app.req({ path: `/api/threads/${t2}/run` })).json()
    assert.deepStrictEqual(beforeStop.active.queued.map(q=>q.text), ['NEVER_RUN_1', 'NEVER_RUN_2'])
    for (const action of ['delete', 'archive']) assert.deepStrictEqual((await post(app, '/api/threads/batch', { ids: [t2], action })).json(), { done: [], skipped: [{ id: t2, reason: 'running' }] })

    const stopRes = await post(app, `/api/threads/${t2}/stop`, {})
    assert.equal(stopRes.status, 200)

    const v2 = await waitRunDone(app, t2, 1)
    assert.equal(v2.runs.length, 1)
    assert.equal(v2.runs[0].status, 'interrupted')

    const logs = readLog(logFile)
    assert.equal(logs.some(e => e.text === 'NEVER_RUN_1' || e.text === 'NEVER_RUN_2'), false)
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('同文件夹及其子文件夹第二个会话得 409 folder_busy，结束后能开', async () => {
  const env = makeEnv('ai-hub-chat-lock-')
  let app
  try {
    const projDir = path.join(env.root, 'lock-proj')
    const subDir = path.join(projDir, 'sub', 'deep')
    fs.mkdirSync(subDir, { recursive: true })
    app = await startApp(env, { cli: makeCli() })

    const first = await post(app, '/api/chats', { provider: 'claude', cwd: projDir, text: 'SLOW' })
    assert.equal(first.status, 202)
    const { threadId } = first.json()
    await waitActiveText(app, threadId)

    const sameDir = await post(app, '/api/chats', { provider: 'codex', cwd: projDir, text: 'hello' })
    assert.equal(sameDir.status, 409)
    assert.equal(sameDir.json().error, 'folder_busy')

    const childDir = await post(app, '/api/chats', { provider: 'antigravity', cwd: subDir, text: 'hello' })
    assert.equal(childDir.status, 409)
    assert.equal(childDir.json().error, 'folder_busy')

    const stopRes = await post(app, `/api/threads/${threadId}/stop`, {})
    assert.equal(stopRes.status, 200)
    await waitRunDone(app, threadId, 1)

    const afterSame = await post(app, '/api/chats', { provider: 'codex', cwd: projDir, text: 'ok-same' })
    assert.equal(afterSame.status, 202)
    await waitRunDone(app, afterSame.json().threadId, 1)

    const afterChild = await post(app, '/api/chats', { provider: 'antigravity', cwd: subDir, text: 'ok-child' })
    assert.equal(afterChild.status, 202)
    const childView = await waitRunDone(app, afterChild.json().threadId, 1)
    assert.equal(childView.runs[0].status, 'done')
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('FAIL/CRASH 时 status=error 且 error 含原因、文件夹锁已释放', async () => {
  const env = makeEnv('ai-hub-chat-err-')
  let app
  try {
    app = await startApp(env, { cli: makeCli() })

    for (const [provider, mode, expectedReason] of [
      ['claude', 'FAIL', 'simulated failure'],
      ['codex', 'CRASH', 'boom'],
      ['antigravity', 'CRASH', 'boom'],
    ]) {
      const projDir = path.join(env.root, `err-${provider}-${mode}`)
      fs.mkdirSync(projDir, { recursive: true })

      const res = await post(app, '/api/chats', { provider, cwd: projDir, text: mode })
      assert.equal(res.status, 202)
      const { threadId } = res.json()

      const view = await waitRunDone(app, threadId, 1)
      assert.equal(view.runs[0].status, 'error')
      assert.ok(
        view.runs[0].error?.includes(expectedReason),
        `${provider} ${mode} error should contain "${expectedReason}", got: ${view.runs[0].error}`
      )

      // 文件夹锁已释放，可在同文件夹立刻再开会话
      const next = await post(app, '/api/chats', { provider, cwd: projDir, text: 'recover' })
      assert.equal(next.status, 202)
      const nextView = await waitRunDone(app, next.json().threadId, 1)
      assert.equal(nextView.runs[0].status, 'done')
    }
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('origin 为 ask_gpt 的会话 send 得 409 read_only', async () => {
  const env = makeEnv('ai-hub-chat-ro-')
  let app
  try {
    const projDir = path.join(env.root, 'ro-proj')
    fs.mkdirSync(projDir, { recursive: true })
    writeLines(path.join(env.sourceHome, '.claude', 'codex-gpt', 'sessions', '2026', '01', '01', 'rollout-ask.jsonl'), [
      { type: 'session_meta', timestamp: '2026-01-01T00:00:00.000Z', payload: { cwd: projDir, source: 'cli' } },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:00:01.000Z',
        payload: { type: 'item_completed', item: { id: 'm1', type: 'UserMessage', content: [{ type: 'Text', text: '派活任务' }] } },
      },
    ])

    app = await startApp(env, { cli: makeCli() })
    const threads = (await app.req({ path: '/api/threads?all=1' })).json().threads
    const askThread = threads.find(t => t.origin === 'ask_gpt')
    assert.ok(askThread, 'ask_gpt thread should be imported')

    const runView = (await app.req({ path: `/api/threads/${askThread.id}/run` })).json()
    assert.equal(runView.canSend, false)
    assert.ok(runView.reason)

    const sendRes = await post(app, `/api/threads/${askThread.id}/send`, { text: '不该发出' })
    assert.equal(sendRes.status, 409)
    assert.equal(sendRes.json().error, 'read_only')
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('live 事件里的密钥（sk- + 40 位字母数字）被遮住', async () => {
  assert.match(FAKE_SECRET, /^sk-[A-Za-z0-9]{40}$/)
  const env = makeEnv('ai-hub-chat-secret-')
  let app
  let sse
  try {
    const projDir = path.join(env.root, 'secret-proj')
    fs.mkdirSync(projDir, { recursive: true })
    app = await startApp(env, { cli: makeCli() })
    sse = await openSse(app.port)

    const createRes = await post(app, '/api/chats', { provider: 'claude', cwd: projDir, text: 'SLOW SECRET' })
    assert.equal(createRes.status, 202)
    const { threadId } = createRes.json()

    const ev = await sse.nextEvent(e => {
      if (e.event !== 'live') return false
      const payload = JSON.parse(e.data)
      return (
        payload.threadId === threadId &&
        payload.active?.live?.some(item => item.kind === 'text' && item.text.includes('[已遮住]'))
      )
    })

    assert.equal(ev.data.includes(FAKE_SECRET), false, 'SSE live payload must not leak raw secret')
    assert.equal(ev.data.includes('[已遮住]'), true)

    const runRes = await app.req({ path: `/api/threads/${threadId}/run` })
    assert.equal(runRes.status, 200)
    assert.equal(runRes.text.includes(FAKE_SECRET), false, '/run response must not leak raw secret')
    assert.equal(runRes.text.includes('[已遮住]'), true)

    await post(app, `/api/threads/${threadId}/stop`, {})
    await waitRunDone(app, threadId, 1)
  } finally {
    sse?.close()
    await app?.close()
    env.cleanup()
  }
})

test('重启后遗留的 running 变成 error', async () => {
  const env = makeEnv('ai-hub-chat-restart-')
  let app
  let db
  try {
    const projDir = path.join(env.root, 'restart-proj')
    fs.mkdirSync(projDir, { recursive: true })

    app = await startApp(env, { cli: makeCli() })
    const createRes = await post(app, '/api/chats', { provider: 'claude', cwd: projDir, text: 'first' })
    assert.equal(createRes.status, 202)
    const { threadId } = createRes.json()
    await waitRunDone(app, threadId, 1)
    await app.close()
    app = null

    // 模拟异常退出后库里遗留一条 running 的 run
    db = open(env.home)
    db.prepare(
      "INSERT INTO runs(id,thread_id,cwd,status,started_at) VALUES(?,?,?,'running',?)"
    ).run('run-leftover', threadId, projDir, Date.now() + 1000)
    db.close()
    db = null

    app = await startApp(env, { cli: makeCli() })
    const view = (await app.req({ path: `/api/threads/${threadId}/run` })).json()
    assert.equal(view.active, null)
    const leftover = view.runs.find(r => r.id === 'run-leftover')
    assert.ok(leftover, 'leftover run should be returned after restart')
    assert.equal(leftover.status, 'error')
    assert.ok(leftover.error && leftover.error.length > 0)
    assert.equal(typeof leftover.endedAt, 'number')
  } finally {
    db?.close()
    await app?.close()
    env.cleanup()
  }
})
