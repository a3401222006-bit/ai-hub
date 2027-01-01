import { fs, path, test, assert, makeEnv, writeFile, startApp, makeCli, readLog, post, waitRunDone, waitActiveText } from './chat-helper.mjs'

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
  const { DatabaseSync } = await import('node:sqlite')
  const run = { o: { provider: 'claude', text: '开场' }, status: 'running', live: [], queue: [], handle: { steer: async () => true } }
  const chat = Object.create(Chat.prototype)
  chat.db = new DatabaseSync(':memory:')
  chat.db.exec('CREATE TABLE runs(id TEXT,text TEXT,relay TEXT)')
  run.id = 'A'
  chat.permission = () => 'ask'
  run.o.permission = 'ask'
  chat.active = new Map([['t', run]])
  chat.push = () => {}
  const decisions = '【已定下的事 · 1 条】\n只用原生模块\n【已定下的事到此】\n\n'
  await chat.deliver('t', { text: '继续', images: [], decisions }, 'steer', () => {})
  const [extra] = chat.shape(run).live
  chat.db.close()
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
