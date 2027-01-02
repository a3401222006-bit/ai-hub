import claudeLine from '../server/adapters/claude.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { scan } from '../server/importer.mjs'
import { makeEnv, writeLines, claudePath, codexPath, antigravityPath } from './helper.mjs'

test('Claude 样本：消息、工具、queued_command、标题、项目名与 subagents', () => {
  const env = makeEnv('ai-hub-claude-')
  let db
  try {
    writeLines(claudePath(env.sourceHome, 'proj-alpha', 'sess-main.jsonl'), [
      {
        type: 'user',
        uuid: 'u1',
        promptId: 'p1',
        cwd: 'C:\\work\\alpha-app',
        timestamp: '2026-01-01T00:00:01.000Z',
        message: { role: 'user', content: '请帮我看一下代码' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:00:02.000Z',
        message: {
          role: 'assistant',
          usage: { input_tokens: 120, cache_read_input_tokens: 30 },
          content: [
            { type: 'text', text: '好的，我先读取文件' },
            { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { path: 'index.js' } },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        timestamp: '2026-01-01T00:00:03.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'console.log(1)', is_error: false }],
        },
      },
      {
        type: 'assistant',
        uuid: 'a2',
        timestamp: '2026-01-01T00:00:04.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: '文件内容很简单' }] },
      },
      {
        type: 'attachment',
        uuid: 'att1',
        timestamp: '2026-01-01T00:00:05.000Z',
        attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: '顺便改一下注释' },
      },
      {
        type: 'attachment',
        uuid: 'att2',
        timestamp: '2026-01-01T00:00:06.000Z',
        attachment: { type: 'queued_command', origin: { kind: 'peer' }, prompt: '来自同伴会话的消息' },
      },
      {
        type: 'attachment',
        uuid: 'att3',
        timestamp: '2026-01-01T00:00:07.000Z',
        attachment: { type: 'queued_command', origin: { kind: 'task-notification' }, prompt: '后台任务已完成' },
      },
      { type: 'attachment', uuid: 'att4', timestamp: '2026-01-01T00:00:07.100Z', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: '<task-notification>\n<status>killed</status>\n</task-notification>' } },
      { type: 'attachment', uuid: 'att5', timestamp: '2026-01-01T00:00:07.200Z', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '再加一句' } },
      { type: 'ai-title', aiTitle: 'AI自动标题' },
      { type: 'custom-title', customTitle: '旧自定义标题' },
      { type: 'custom-title', customTitle: '最终自定义标题' },
    ])

    writeLines(claudePath(env.sourceHome, 'proj-alpha', 'sess-main', 'subagents', 'agent-sub1.jsonl'), [
      {
        type: 'user',
        uuid: 'su1',
        cwd: 'C:\\work\\alpha-app',
        timestamp: '2026-01-01T00:01:00.000Z',
        message: { role: 'user', content: '子代理任务' },
      },
      {
        type: 'assistant',
        uuid: 'sa1',
        timestamp: '2026-01-01T00:01:01.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: '子代理完成' }] },
      },
    ])

    db = open(env.home)
    scan(db, env.sourceHome)

    const mainNative = db.prepare("SELECT * FROM natives WHERE provider='claude' AND native_id='sess-main'").get()
    assert.ok(mainNative)
    assert.equal(mainNative.origin, 'app')
    assert.equal(mainNative.cwd, 'C:\\work\\alpha-app')

    const mainThread = db.prepare('SELECT * FROM threads WHERE id=?').get(mainNative.thread_id)
    assert.equal(mainThread.title, '最终自定义标题')
    assert.equal(mainThread.project, 'alpha-app')

    const items = db.prepare(
      'SELECT ord, kind, author, text, tool_name, tool_status, tool_input, tool_output FROM items WHERE thread_id=? ORDER BY ord'
    ).all(mainNative.thread_id)

    assert.equal(items.length, 9)
    assert.deepStrictEqual(
      items.map(r => ({
        ord: r.ord,
        kind: r.kind,
        author: r.author,
        text: r.text,
        tool_name: r.tool_name,
        tool_status: r.tool_status,
        tool_input: r.tool_input,
        tool_output: r.tool_output,
      })),
      [
        { ord: 1, kind: 'message', author: 'user', text: '请帮我看一下代码', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 2, kind: 'message', author: 'claude', text: '好的，我先读取文件', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 3, kind: 'tool', author: 'claude', text: null, tool_name: 'Read', tool_status: 'done', tool_input: '{"path":"index.js"}', tool_output: 'console.log(1)' },
        { ord: 4, kind: 'message', author: 'claude', text: '文件内容很简单', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 5, kind: 'message', author: 'user', text: '顺便改一下注释', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 6, kind: 'message', author: 'peer', text: '来自同伴会话的消息', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 7, kind: 'notice', author: 'system', text: '后台任务已完成', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 8, kind: 'notice', author: 'system', text: '<task-notification>\n<status>killed</status>\n</task-notification>', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
        { ord: 9, kind: 'message', author: 'user', text: '再加一句', tool_name: null, tool_status: null, tool_input: null, tool_output: null },
      ]
    )

    const subNative = db.prepare("SELECT * FROM natives WHERE provider='claude' AND native_id='sess-main/agent-sub1'").get()
    assert.ok(subNative)
    assert.equal(subNative.origin, 'subagent')
    assert.equal(subNative.parent_native_id, 'sess-main')

    const subItems = db.prepare('SELECT ord, kind, author, text FROM items WHERE thread_id=? ORDER BY ord').all(subNative.thread_id)
    assert.deepStrictEqual(
      subItems.map(r => ({ ord: r.ord, kind: r.kind, author: r.author, text: r.text })),
      [
        { ord: 1, kind: 'message', author: 'user', text: '子代理任务' },
        { ord: 2, kind: 'message', author: 'claude', text: '子代理完成' },
      ]
    )
  } finally {
    db?.close()
    env.cleanup()
  }
})

test('Codex 样本：去重 response_item、子 Agent 双 session_meta 与历史序号过滤、quotas 入库', () => {
  const env = makeEnv('ai-hub-codex-')
  let db
  try {
    writeLines(codexPath(env.sourceHome, '2026', '01', '01', 'rollout-main.jsonl'), [
      { type: 'session_meta', timestamp: '2026-01-01T00:00:00.000Z', payload: { cwd: 'C:\\work\\codex-app', source: 'cli' } },
      { type: 'event_msg', timestamp: '2026-01-01T00:00:01.000Z', payload: { type: 'task_started', turn_id: 'turn-1' } },
      {
        type: 'response_item',
        timestamp: '2026-01-01T00:00:02.000Z',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '请帮我总结' }] },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:00:02.000Z',
        payload: { type: 'item_completed', item: { id: 'it-u1', type: 'UserMessage', content: [{ type: 'Text', text: '请帮我总结' }] } },
      },
      {
        type: 'response_item',
        timestamp: '2026-01-01T00:00:03.000Z',
        payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '这是唯一一次回复' }] },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:00:03.000Z',
        payload: { type: 'item_completed', item: { id: 'it-a1', type: 'AgentMessage', content: [{ type: 'Text', text: '这是唯一一次回复' }] } },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:00:04.000Z',
        payload: {
          type: 'token_count',
          info: { last_token_usage: { total_tokens: 1234 }, model_context_window: 200000 },
          rate_limits: {
            limit_id: 'codex',
            primary: { used_percent: 42.5, window_minutes: 300, resets_at: 1770000000 },
            secondary: { used_percent: 15, window_minutes: 10080, resets_at: 1770500000 },
          },
        },
      },
      { type: 'event_msg', timestamp: '2026-01-01T00:00:05.000Z', payload: { type: 'task_complete', turn_id: 'turn-1' } },
    ])

    writeLines(codexPath(env.sourceHome, '2026', '01', '01', 'rollout-sub.jsonl'), [
      {
        type: 'session_meta',
        timestamp: '2026-01-01T00:01:00.000Z',
        payload: { cwd: 'C:\\work\\sub-repo', source: { subagent: {} }, subagent_history_start_ordinal: 4 },
      },
      {
        type: 'session_meta',
        timestamp: '2026-01-01T00:00:00.000Z',
        payload: { cwd: 'C:\\work\\parent-repo', source: 'cli' },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:00:10.000Z',
        payload: { type: 'item_completed', item: { id: 'old-u', type: 'UserMessage', content: [{ type: 'Text', text: '父会话历史提问' }] } },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:00:11.000Z',
        payload: { type: 'item_completed', item: { id: 'old-a', type: 'AgentMessage', content: [{ type: 'Text', text: '父会话历史回答' }] } },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:01:01.000Z',
        payload: { type: 'item_completed', item: { id: 'sub-u', type: 'UserMessage', content: [{ type: 'Text', text: '子代理自己的问题' }] } },
      },
      {
        type: 'response_item',
        timestamp: '2026-01-01T00:01:02.000Z',
        payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '子代理自己的回答' }] },
      },
      {
        type: 'event_msg',
        timestamp: '2026-01-01T00:01:02.000Z',
        payload: { type: 'item_completed', item: { id: 'sub-a', type: 'AgentMessage', content: [{ type: 'Text', text: '子代理自己的回答' }] } },
      },
    ])

    db = open(env.home)
    scan(db, env.sourceHome)

    const mainNative = db.prepare("SELECT * FROM natives WHERE provider='codex' AND native_id='rollout-main'").get()
    assert.ok(mainNative)
    assert.equal(mainNative.origin, 'app')
    assert.equal(mainNative.cwd, 'C:\\work\\codex-app')
    const mainThread = db.prepare('SELECT * FROM threads WHERE id=?').get(mainNative.thread_id)
    assert.equal(mainThread.project, 'codex-app')

    const mainItems = db.prepare('SELECT ord, kind, author, text FROM items WHERE thread_id=? ORDER BY ord').all(mainNative.thread_id)
    assert.deepStrictEqual(
      mainItems.map(r => ({ ord: r.ord, kind: r.kind, author: r.author, text: r.text })),
      [
        { ord: 1, kind: 'message', author: 'user', text: '请帮我总结' },
        { ord: 2, kind: 'message', author: 'codex', text: '这是唯一一次回复' },
      ]
    )

    const subNative = db.prepare("SELECT * FROM natives WHERE provider='codex' AND native_id='rollout-sub'").get()
    assert.ok(subNative)
    assert.equal(subNative.origin, 'subagent')
    assert.equal(subNative.cwd, 'C:\\work\\sub-repo')
    const subThread = db.prepare('SELECT * FROM threads WHERE id=?').get(subNative.thread_id)
    assert.equal(subThread.project, 'sub-repo')

    const subItems = db.prepare('SELECT ord, kind, author, text FROM items WHERE thread_id=? ORDER BY ord').all(subNative.thread_id)
    assert.deepStrictEqual(
      subItems.map(r => ({ ord: r.ord, kind: r.kind, author: r.author, text: r.text })),
      [
        { ord: 1, kind: 'message', author: 'user', text: '子代理自己的问题' },
        { ord: 2, kind: 'message', author: 'codex', text: '子代理自己的回答' },
      ]
    )

    const quotas = db.prepare('SELECT provider, pool, used_pct, resets_at, taken_at FROM quotas ORDER BY pool').all()
    const takenAt = Date.parse('2026-01-01T00:00:04.000Z')
    assert.deepStrictEqual(
      quotas.map(q => ({
        provider: q.provider,
        pool: q.pool,
        used_pct: q.used_pct,
        resets_at: q.resets_at,
        taken_at: q.taken_at,
      })),
      [
        { provider: 'codex', pool: 'codex/10080m', used_pct: 15, resets_at: 1770500000000, taken_at: takenAt },
        { provider: 'codex', pool: 'codex/300m', used_pct: 42.5, resets_at: 1770000000000, taken_at: takenAt },
      ]
    )
  } finally {
    db?.close()
    env.cleanup()
  }
})

test('Antigravity 样本：两个工具调用与两个结果按顺序配对', () => {
  const env = makeEnv('ai-hub-ag-')
  let db
  try {
    writeLines(antigravityPath(env.sourceHome, 'conv-ag-01'), [
      {
        step_index: 0,
        type: 'USER_INPUT',
        source: 'USER',
        created_at: '2026-01-01T00:00:01.000Z',
        content: '<USER_REQUEST>帮我执行两个工具</USER_REQUEST>',
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        created_at: '2026-01-01T00:00:02.000Z',
        thinking: '先调第一个再调第二个',
        content: '开始调用工具',
        tool_calls: [
          { name: 'read_file', args: { path: 'a.txt' } },
          { name: 'grep_search', arguments: { query: 'hello' } },
        ],
      },
      {
        step_index: 2,
        type: 'TOOL_RESULT',
        source: 'MODEL',
        status: 'DONE',
        created_at: '2026-01-01T00:00:03.000Z',
        content: '第一个工具的结果',
      },
      {
        step_index: 3,
        type: 'TOOL_RESULT',
        source: 'MODEL',
        status: 'ERROR',
        created_at: '2026-01-01T00:00:04.000Z',
        error: '第二个工具失败',
      },
    ])

    db = open(env.home)
    scan(db, env.sourceHome)

    const native = db.prepare("SELECT * FROM natives WHERE provider='antigravity' AND native_id='conv-ag-01'").get()
    assert.ok(native)
    assert.equal(native.origin, 'app')
    const cursor = JSON.parse(native.cursor_state)
    assert.equal(cursor.errors, 0)
    assert.equal(cursor.unknown, 0)

    const thread = db.prepare('SELECT * FROM threads WHERE id=?').get(native.thread_id)
    assert.equal(thread.title, '帮我执行两个工具')

    const items = db.prepare(
      'SELECT ord, native_key, kind, author, text, tool_name, tool_status, tool_input, tool_output FROM items WHERE thread_id=? ORDER BY ord'
    ).all(native.thread_id)

    assert.deepStrictEqual(
      items.map(r => ({
        ord: r.ord,
        native_key: r.native_key,
        kind: r.kind,
        author: r.author,
        text: r.text,
        tool_name: r.tool_name,
        tool_status: r.tool_status,
        tool_input: r.tool_input,
        tool_output: r.tool_output,
      })),
      [
        {
          ord: 1,
          native_key: 's0',
          kind: 'message',
          author: 'user',
          text: '<USER_REQUEST>帮我执行两个工具</USER_REQUEST>',
          tool_name: null,
          tool_status: null,
          tool_input: null,
          tool_output: null,
        },
        {
          ord: 2,
          native_key: 's1:t',
          kind: 'thinking',
          author: 'antigravity',
          text: '先调第一个再调第二个',
          tool_name: null,
          tool_status: null,
          tool_input: null,
          tool_output: null,
        },
        {
          ord: 3,
          native_key: 's1',
          kind: 'message',
          author: 'antigravity',
          text: '开始调用工具',
          tool_name: null,
          tool_status: null,
          tool_input: null,
          tool_output: null,
        },
        {
          ord: 4,
          native_key: 's1:c0',
          kind: 'tool',
          author: 'antigravity',
          text: null,
          tool_name: 'read_file',
          tool_status: 'done',
          tool_input: '{"path":"a.txt"}',
          tool_output: '第一个工具的结果',
        },
        {
          ord: 5,
          native_key: 's1:c1',
          kind: 'tool',
          author: 'antigravity',
          text: null,
          tool_name: 'grep_search',
          tool_status: 'error',
          tool_input: '{"query":"hello"}',
          tool_output: '第二个工具失败',
        },
      ]
    )
  } finally {
    db?.close()
    env.cleanup()
  }
})

test('Claude 的「/」命令：还原成用户打的那句，结果算它的回答', () => {
  const got = [], S = {}, api = { S, add: (k, kind, who, text) => got.push([kind, who, text]), res() {}, turn() {}, ign() {}, unk: x => assert.fail(x), ctx: { run() {} }, end() {}, turnGet() {}, n: {}, quota() {}, nid: 'x', uid: () => 'u' };
  const line = o => claudeLine({ uuid: 'a', timestamp: 1, ...o }, 0, api), user = content => line({ type: 'user', message: { content } });
  line({ type: 'user', isMeta: true, message: { content: '<local-command-caveat>说明</local-command-caveat>' } });
  user('<command-name>/context</command-name>\n  <command-message>context</command-message>\n  <command-args></command-args>');
  line({ type: 'system', subtype: 'local_command', content: '<local-command-stdout>\u001b[1m用了 9%\u001b[0m</local-command-stdout>' });
  user('<command-message>pdf</command-message>\n<command-name>/pdf</command-name>\n<command-args>看 a.pdf</command-args>');
  user('<local-command-stdout>Compacted </local-command-stdout>');
  user('<local-command-stdout></local-command-stdout>');
  user('普通一句，提到 <command-name>/x</command-name>');
  assert.deepEqual(got, [['message', 'user', '/context'], ['message', 'claude', '用了 9%'], ['message', 'user', '/pdf 看 a.pdf'], ['message', 'claude', '前面的对话已经压成摘要。'], ['message', 'user', '普通一句，提到 <command-name>/x</command-name>']]);
});

test('系统提示贴在用户那句开头时切出来，只留用户说的', async () => {
  const { split } = await import('../server/adapters/notes.mjs')
  const r = '<system-reminder>\nLinked sessions now\n</system-reminder>\n\n', v = '<artifact-view-context artifact="a">\n{"x":1}\n<artifact-content-authored-by-others/>\n</artifact-view-context>\n\n'
  assert.deepEqual(split(r + r + '我看看'), { said: '我看看', notes: [r.trim(), r.trim()] })
  assert.equal(split(v + '改这里').said, '改这里')
  assert.equal(split('@"E:\\a b.txt"\n' + v + '看数据').said, '@"E:\\a b.txt"\n看数据')
  assert.equal(split('<brand-new-event id="1">x</brand-new-event>好').said, '好')
  assert.equal(split(r).said, '')
  for (const own of ['为什么显示 ' + r, '\n\n<pasted_content id="c">\n' + r + '</pasted_content id="c">\n这是谁发的', '<system-reminder> 是什么', '<el-button>确定</el-button> 不好看', '  前面有空格'])
    assert.deepEqual(split(own), { said: own, notes: [] })
  const many = split('@"' + 'a'.repeat(200000) + '"\n' + '<a-event></a-event>\n'.repeat(20000) + '好') // 以前这样会吃光内存
  assert.equal(many.notes.length, 20000)
  assert.ok(many.said.endsWith('"\n好'))
})

test('Claude 记录里的系统提示不算用户说的，标题也不取它', () => {
  const env = makeEnv('ai-hub-note-'), r = '<system-reminder>\nLinked sessions now\n</system-reminder>\n\n'
  let db
  try {
    writeLines(claudePath(env.sourceHome, 'proj-note', 'sess-note.jsonl'), [
      { type: 'user', uuid: 'n1', cwd: 'C:\\work\\a', timestamp: '2026-01-01T00:00:00.000Z', origin: { kind: 'human' }, message: { content: [{ type: 'text', text: r }, { type: 'text', text: '第一句' }] } },
      { type: 'user', uuid: 'n2', timestamp: '2026-01-01T00:00:01.000Z', message: { content: r + '第二句' } },
      { type: 'attachment', uuid: 'n3', timestamp: '2026-01-01T00:00:02.000Z', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'human' }, prompt: [{ type: 'text', text: r }, { type: 'text', text: '第三句' }] } },
    ])
    db = open(env.home)
    scan(db, env.sourceHome)
    assert.deepEqual(db.prepare('SELECT kind,author,text FROM items ORDER BY ord').all().map(x => [x.kind, x.author, x.text.trim()]), [
      ['notice', 'system', r.trim()], ['message', 'user', '第一句'],
      ['notice', 'system', r.trim()], ['message', 'user', '第二句'],
      ['notice', 'system', r.trim()], ['message', 'user', '第三句'],
    ])
    assert.equal(db.prepare('SELECT title FROM threads').get().title, '第一句')
  } finally { db?.close(); env.cleanup() }
})
