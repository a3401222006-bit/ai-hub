import test from 'node:test'
import assert from 'node:assert/strict'
import { makeEnv, writeLines, claudePath, codexPath, antigravityPath, startApp } from './helper.mjs'

const T = Date.parse('2026-12-01T10:00:00Z'), iso = s => new Date(T + s * 1000).toISOString()
const GPT1 = '01a00000-0000-7000-8000-000000000001', GPT2 = '01a00000-0000-7000-8000-000000000002', GPT3 = '01a00000-0000-7000-8000-000000000003', KID = '01a00000-0000-7000-8000-000000000004'
const AGY = 'aaaaaaaa-0000-4000-8000-000000000001', OWN = 'aaaaaaaa-0000-4000-8000-000000000002'
const user = (s, text, id = 'u' + s) => ({ type: 'user', uuid: id, promptId: 'p' + id, timestamp: iso(s), cwd: 'C:\\w\\proj', message: { content: text } })
const call = (s, id, name, input) => ({ type: 'assistant', uuid: 'a' + id, timestamp: iso(s), message: { content: [{ type: 'tool_use', id, name, input }] } })
const back = (s, id, text) => ({ type: 'user', uuid: 'r' + id, timestamp: iso(s), message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } })
const say = (s, text) => ({ type: 'assistant', uuid: 's' + s, timestamp: iso(s), message: { content: [{ type: 'text', text }] } })
const codex = (id, s, ask, answer, meta = {}) => [
  { timestamp: iso(s), type: 'session_meta', payload: { id, cwd: 'C:\\w\\proj', ...meta } },
  { timestamp: iso(s), type: 'event_msg', payload: { type: 'task_started', turn_id: 't' + id } },
  { timestamp: iso(s), type: 'event_msg', payload: { type: 'item_completed', item: { id: 'q' + id, type: 'UserMessage', content: [{ text: ask }] } } },
  { timestamp: iso(s + 5), type: 'event_msg', payload: { type: 'item_completed', item: { id: 'w' + id, type: 'AgentMessage', content: [{ text: answer }] } } },
  { timestamp: iso(s + 6), type: 'event_msg', payload: { type: 'task_complete', turn_id: 't' + id } },
]
const agy = (s, ask, answer) => [
  { step_index: 0, type: 'USER_INPUT', source: 'USER', created_at: iso(s), content: `<USER_REQUEST>\n${ask}\n</USER_REQUEST>` },
  { step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: iso(s + 3), content: answer },
]

test('AI 协作：按编号、原文、时间和上级编号对上，主页只留用户自己的会话', async () => {
  const env = makeEnv(), H = env.sourceHome, long = '超长任务' + '很长'.repeat(3000)
  writeLines(claudePath(H, 'C--w-proj', 'main.jsonl'), [
    user(0, '帮我做事'),
    call(10, 'c1', 'mcp__gpt__ask_gpt', { kind: 'review', task: '请复核甲方案' }),
    back(30, 'c1', `[model: gpt-6.2-sol | effort: medium | session: ${GPT1} | log: x]\n[jev: pass | answers 0.94]\n\n甲方案没问题`),
    call(40, 'c2', 'mcp__gpt__ask_gpt', { workdir: 'x', task: long }), // 入参被截断，返回里也没有编号
    back(41, 'c2', 'MCP tool "gpt/ask_gpt" was moved to the background as task k1'),
    call(60, 'c3', 'Agent', { subagent_type: 'runner', prompt: '去找文件' }),
    back(61, 'c3', 'Async agent launched successfully.\nagentId: abc123 (internal)'),
    call(95, 'c0', 'Write', { file_path: 'task.txt', content: '写页面，要有流程图' }),
    call(100, 'c4', 'Bash', { command: 'cd x; agy -p "$(cat task.txt)" --mode accept-edits' }),
    call(200, 'c5', 'Bash', { command: 'agy usage' }), // 只是查额度，不算派活
    call(210, 'c6', 'mcp__jev__ask_jev', { state: 'x', questions: { ok: { type: 'noul', instructions: 'Is it ok?' } } }),
    back(211, 'c6', '{"answers":{"ok":{"type":"noul","noul":0.9}}}\n[log: y]'),
    call(300, 'c7', 'Bash', { command: 'node probe.mjs "请只回复两个字：收到"' }), // 用脚本派的
    call(310, 'c8', 'Write', { file_path: 'q.json', content: '{"task":"读完报告再提几条建议"}' }), // 脚本派的 GPT
    call(340, 'c9', 'Bash', { command: 'node ask.mjs q2.json' }), // 题目在文件里，只有返回里写着会话编号
    back(350, 'c9', `[model: x | session: ${GPT1.replace(/1$/, '6')} | log: z]`),
    say(320, '已完成'),
  ])
  writeLines(claudePath(H, 'C--w-proj', 'main', 'subagents', 'agent-abc123.jsonl'), [user(61, '去找文件', 'k1'), say(65, '找到了')])
  const gpt = (id, ...a) => writeLines(claudePath(H, '..', 'codex-gpt', 'sessions', `rollout-2026-12-01T10-00-00-${id}.jsonl`), codex(id, ...a))
  gpt(GPT1, 11, '前言\n请复核甲方案', '甲方案没问题')
  gpt(GPT2, 42, long, '长任务完成')
  gpt(GPT3, 5000, '来路不明的活', '好')
  gpt(GPT3.replace(/3$/, '5'), 330, '读完报告再提几条建议', '建议写好了')
  gpt(GPT3.replace(/3$/, '6'), 341, '题目写在另一个文件里', '看完了')
  writeLines(codexPath(H, `rollout-2026-12-01T10-00-00-${KID}.jsonl`), codex(KID, 20, '子任务', '子任务好了', { source: { subagent: { other: 'x' } }, parent_thread_id: GPT1 }))
  writeLines(antigravityPath(H, AGY), agy(104, '写页面，要有流程图', '页面写好了'))
  writeLines(antigravityPath(H, AGY.replace(/1$/, '3')), agy(400, '请只回复两个字：收到', '收到'))
  writeLines(antigravityPath(H, OWN), agy(3000, '我自己问的', '你好'))
  const app = await startApp(env)
  try {
    const get = async p => (await app.req({ path: p })).json()
    const mine = (await get('/api/threads?mine=1&all=1')).threads
    assert.deepEqual(mine.map(t => t.title).sort(), ['帮我做事', '我自己问的'].sort())

    const { flows } = await get('/api/flows')
    assert.deepEqual(flows.map(f => [f.title, f.count]), [['帮我做事', 8], ['无法识别任务委派方', 1]])
    assert.deepEqual(flows[0].to, ['codex', 'claude', 'antigravity', 'jev'])

    const f = await get('/api/flows/' + flows[0].threadId), [a, b, c, d, e] = f.steps
    assert.deepEqual([a.from, a.to, a.label, a.ask, a.answer, a.jev.verdict, a.status], ['claude', 'codex', '复核 · gpt-6.2-sol/medium', '请复核甲方案', '甲方案没问题', 'pass', 'done'])
    assert.deepEqual(a.steps.map(s => [s.from, s.to, s.answer]), [['codex', 'codex', '子任务好了']])
    assert.equal(b.answer, '长任务完成')
    assert.ok(b.ask.startsWith('超长任务'))
    assert.deepEqual([c.label, c.ask, c.answer], ['子 Agent · runner', '去找文件', '找到了'])
    assert.deepEqual([d.to, d.label, d.ask, d.answer], ['antigravity', '命令行委派', '写页面，要有流程图', '页面写好了'])
    assert.deepEqual([e.to, e.ask, e.answer], ['jev', '- Is it ok?', 'ok：0.9'])
    assert.deepEqual(f.steps.slice(-2).map(s => s.answer), ['建议写好了', '看完了'])
    // 对话里点「请 GPT 帮忙」：用那一步的编号找到它开的会话
    for (const x of [a, b, c]) assert.equal((await get(`/api/items/${encodeURIComponent(x.id)}/child`)).threadId, x.childThreadId)
    assert.equal((await get(`/api/items/${encodeURIComponent(e.id)}/child`)).threadId, null)
    assert.equal((await app.req({ path: '/api/items/nope/child' })).status, 404)
    assert.equal((await app.req({ path: '/api/flows/nope' })).status, 404)
    assert.equal((await get('/api/flows/unlinked')).steps[0].answer, '好')
    // 删掉上级：它派出去的会话不能冒进左栏，也搜不到；恢复后照旧
    const act = action => app.req({ path: '/api/threads/batch', method: 'POST', headers: { 'x-ai-hub': '1' }, body: JSON.stringify({ ids: [flows[0].threadId], action }) })
    const search = async () => (await get('/api/flow-search?q=' + encodeURIComponent('甲方案'))).results
    assert.ok((await search()).length)
    assert.equal((await act('delete')).status, 200)
    assert.deepEqual((await get('/api/threads?mine=1&all=1')).threads.map(t => t.title), ['我自己问的'])
    assert.deepEqual((await get('/api/flows')).flows.map(x => x.title), ['无法识别任务委派方'])
    assert.equal((await search()).length, 0)
    await act('restore')
    assert.equal((await get('/api/flows')).flows.length, 2)
  } finally { await app.close(); env.cleanup() }
})

test('AI 协作：派活前言相同、任务不同，不能串到别的会话', async () => {
  const env = makeEnv(), H = env.sourceHome, prefix = '项目背景'.repeat(40)
  writeLines(claudePath(H, 'C--w-proj', 'main.jsonl'), [
    user(0, '帮我做事'),
    call(10, 'c1', 'mcp__gpt__ask_gpt', { task: prefix + '检查前端' }),
    back(20, 'c1', '前端完成'),
  ])
  writeLines(claudePath(H, '..', 'codex-gpt', 'sessions', `rollout-2026-12-01T10-00-00-${GPT1}.jsonl`), codex(GPT1, 11, prefix + '检查后端', '后端完成'))
  const app = await startApp(env)
  try {
    const { flows } = await (await app.req({ path: '/api/flows' })).json()
    const f = await (await app.req({ path: '/api/flows/' + flows[0].threadId })).json()
    assert.equal(f.steps[0].answer, '前端完成')
  } finally { await app.close(); env.cleanup() }
})
test('我的会话搜索：派出去的活不占前 50 个名额', async () => {
  const env = makeEnv(), H = env.sourceHome
  const lines = [user(0, '查找旧记录')]
  for (let i = 1; i <= 50; i++) {
    const ask = '查找旧记录第' + i + '份'
    lines.push(call(i, 'b' + i, 'Bash', { command: 'agy -p "' + ask + '"' }))
    writeLines(antigravityPath(H, AGY.slice(0, -4) + String(i).padStart(4, '0')), agy(100 + i, ask, '完成'))
  }
  writeLines(claudePath(H, 'C--w-proj', 'main.jsonl'), lines)
  const app = await startApp(env)
  try {
    for (const q of ['旧记录', '旧记']) {
      const { results } = (await app.req({ path: '/api/search?mine=1&q=' + encodeURIComponent(q) })).json()
      assert.deepEqual(results.map(r => r.title), ['查找旧记录'])
    }
  } finally { await app.close(); env.cleanup() }
})
