import { fs, path, test, assert, open, FAKE_SECRET, makeEnv, startApp, openSse, makeCli, post, waitRunDone } from './chat-helper.mjs'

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
