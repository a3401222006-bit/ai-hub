import { fs, path, test, assert, makeEnv, writeLines, startApp, makeCli, post, waitRunDone, waitActiveText } from './chat-helper.mjs'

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
