// 来自 2026-12-25 GPT 复核：外发遮盖、连续降档、启动时打断、对不上项目的快照仓库、登录误报。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { auto } from '../server/auto.mjs'
import { Snapshots } from '../server/snapshot.mjs'
import { health } from '../server/health.mjs'
import { open } from '../server/db.mjs'
import { makeEnv, writeFile, waitUntil } from './helper.mjs'
import { start } from '../server/main.mjs'

const f = { difficulty: 3, stakes: 1, kindConfidence: 1, difficultyConfidence: 1 }
const long = '请继续把之前没有写完的部分都写完整'
function chatWith(t, seen = []) {
  const env = makeEnv(), db = open(env.home)
  t.after(() => { db.close(); env.cleanup() })
  db.exec("INSERT INTO threads(id,title,machine) VALUES('t','标题里的秘密','m')")
  let n = 0
  const chat = { db, classify: x => { seen.push(x); return f }, list: async () => ['haiku', 'sonnet', 'opus'].map(id => ({ id })), settings: { values: { lowQuota: 70 } } }
  const go = async text => {
    const r = await auto(chat, { threadId: 't', provider: 'claude', text })
    db.prepare("INSERT INTO runs(id,thread_id,cwd,status,model,effort,pick,started_at) VALUES(?,'t','w','done',?,?,?,?)").run('r' + ++n, r.model, r.effort, JSON.stringify(r.pick), n)
    return r
  }
  return { db, go }
}
test('发给 Jev 的话里，密码、认证头、长随机串都遮掉，也不带标题', async t => {
  const seen = [], { go } = chatWith(t, seen)
  await go('报错了：Authorization: Basic ZmFrZTpmYWtlMTIzNA== password=demoOnly123456 密码是 hunter22pass "api_key": "abc-xyz-999" https://me:pw12345@host/x a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8')
  for (const s of ['ZmFrZT', 'demoOnly', 'hunter22', 'abc-xyz', 'pw12345', 'a1b2c3d4', '标题里的秘密']) assert.ok(!seen[0].includes(s), s)
  assert.ok(seen[0].startsWith('报错了'))
  await go('把 server/chat.mjs 里的 createThreadFromExistingSession 改个名字')
  assert.match(seen[1], /server\/chat\.mjs 里的 createThreadFromExistingSession/)
})
test('额度高时短句也降一档，连着说几次「继续」不会一路降到底', async t => {
  const { db, go } = chatWith(t)
  assert.equal((await go(long)).effort, 'high')
  db.prepare("INSERT INTO quotas VALUES('q','claude','claude/300m',90,NULL,1,'q')").run()
  assert.equal((await go('继续')).effort, 'medium')
  for (let i = 0; i < 3; i++) { const r = await go('继续'); assert.deepEqual([r.model, r.effort], ['opus', 'medium']) }
})
test('还在判断难度时点「打断」，第一句不会接着干，第二句照常跑', async t => {
  const env = makeEnv(), cwd = path.join(env.root, 'w'); fs.mkdirSync(cwd)
  let release; const gate = new Promise(r => release = r); let calls = 0
  const app = await start({ ...env, port: 0, cli: { claude: [process.execPath, path.join(import.meta.dirname, 'fake-cli.mjs'), 'claude'] }, classify: async () => { if (++calls === 2) await gate; return f } })
  t.after(async () => { await app.close(); env.cleanup() })
  const req = async (p, body) => (await fetch(app.url + '/api/' + p, { method: body ? 'POST' : 'GET', headers: { 'x-ai-hub': '1' }, body: body && JSON.stringify(body) })).json()
  const { threadId: id } = await req('chats', { provider: 'claude', cwd, auto: true, text: long })
  const run = () => req(`threads/${id}/run`)
  await waitUntil(async () => !(await run()).active)
  const first = req(`threads/${id}/send`, { auto: true, text: 'SLOW ' + long })
  await waitUntil(async () => (await run()).active?.status === 'starting')
  await req(`threads/${id}/send`, { mode: 'interrupt', text: '改做这一句，别做上一句', model: 'sonnet' })
  release(); await first
  await waitUntil(async () => { const v = await run(); return !v.active && v.runs.length === 3 })
  assert.deepEqual((await run()).runs.map(r => [r.status, r.model]), [['done', 'sonnet'], ['interrupted', 'opus'], ['done', 'opus']])
})
test('对不上项目、但近期还有动静的快照仓库，一个对象都不删', async t => {
  const env = makeEnv(), db = open(env.home), dir = path.join(env.root, 'p'); t.after(() => { db.close(); env.cleanup() })
  fs.mkdirSync(dir); const s = new Snapshots(path.join(env.home, 'snapshots'), env.sourceHome)
  writeFile(path.join(dir, 'a'), 'one'); const a = await s.take(dir)
  writeFile(path.join(dir, 'a'), 'two'); await s.take(dir)
  const repo = path.join(s.root, fs.readdirSync(s.root)[0]), old = new Date(Date.now() - 90 * 86400000)
  for (const d of fs.readdirSync(path.join(repo, 'objects'))) for (const o of fs.readdirSync(path.join(repo, 'objects', d))) fs.utimesSync(path.join(repo, 'objects', d, o), old, old)
  fs.rmSync(path.join(repo, 'outside', a + '.json')) // 旧版本不写空清单
  await s.clean(db, 30, () => () => { })
  assert.equal((await s.git(dir, ['cat-file', '-t', a.split('-')[0]])).trim(), 'tree')
})
test('查登录时断网不说成没登录；它自己说没登录才算', async t => {
  const env = makeEnv(), db = open(env.home); t.after(() => { db.close(); env.cleanup() })
  const cli = (name, out, code) => [process.execPath, writeFile(path.join(env.root, name + '.cjs'), `if(process.argv[2]==='--version')console.log('1.0.0');else{console.log(${JSON.stringify(out)});process.exit(${code})}`)]
  const get = async c => (await health(db, c)(true)).items.slice(0, 3).map(i => i.state)
  assert.deepEqual(await get({ claude: cli('a', '{"loggedIn":false}', 1), codex: cli('b', 'Not logged in', 1), antigravity: cli('c', 'dial tcp: timeout', 1) }), ['bad', 'bad', 'warn'])
  assert.deepEqual(await get({ claude: cli('d', 'network error', 1), codex: cli('e', 'network error', 1), antigravity: cli('f', 'Please sign in', 1) }), ['warn', 'warn', 'bad'])
})
test('第二轮复核：短认证头、带分号的密码、带斜杠的长串也遮掉；超长符号不卡', async t => {
  const seen = [], { go } = chatWith(t, seen)
  await go('看日志 Authorization: Basic YTpi\n用 Bearer abc123\npassword=foo;bar42 ' + 'a1/b2/'.repeat(8) + ' 结尾')
  for (const s of ['YTpi', 'abc123', 'bar42', 'a1/b2']) assert.ok(!seen[0].includes(s), s)
  assert.match(seen[0], /结尾$/)
  const at = Date.now(); await go('+'.repeat(1e6)); await go('password'.repeat(1e5)); assert.ok(Date.now() - at < 1000)
})
test('连着打断两次只做最后那句，被取代的那句会写明没发出', async t => {
  const env = makeEnv(), cwd = path.join(env.root, 'w'); fs.mkdirSync(cwd)
  let release; const gate = new Promise(r => release = r); let calls = 0
  const app = await start({ ...env, port: 0, cli: { claude: [process.execPath, path.join(import.meta.dirname, 'fake-cli.mjs'), 'claude'] }, classify: async () => { if (++calls === 2) await gate; return f } })
  t.after(async () => { await app.close(); env.cleanup() })
  const req = async (p, body) => (await fetch(app.url + '/api/' + p, { method: body ? 'POST' : 'GET', headers: { 'x-ai-hub': '1' }, body: body && JSON.stringify(body) })).json()
  const { threadId: id } = await req('chats', { provider: 'claude', cwd, auto: true, text: long }), run = () => req(`threads/${id}/run`)
  await waitUntil(async () => !(await run()).active)
  const first = req(`threads/${id}/send`, { auto: true, text: 'SLOW ' + long })
  const act = await waitUntil(async () => { const a = (await run()).active; return a?.status === 'starting' && a })
  assert.equal(act.auto, true)
  for (const [mode, text] of [['queue', '排队的Q'], ['interrupt', '打断的B'], ['interrupt', '打断的C']]) await req(`threads/${id}/send`, { mode, text })
  assert.deepEqual((await run()).active.queued, ['打断的C', '排队的Q'])
  release(); await first
  await waitUntil(async () => { const v = await run(); return !v.active && v.runs.length === 4 })
  assert.match((await run()).runs[2].error, /没有发出：打断的B/)
})
function gptEnv(t, body) {
  const env = makeEnv(), saved = { ...process.env }, router = writeFile(path.join(env.root, 'router.mjs'), `
    export const KINDS={coding:''},DIFFICULTY=[0,1,2,3,4],STAKES=[0,1,2,3],CODEX_CLASSIFIER={model:'m',effort:'low'},ROUTES=[],GEMINI_ROUTES=[]
    export const routingPrompt=t=>'Q:'+t
    export const classifyWithJev=async()=>{globalThis.jevCalls=(globalThis.jevCalls??0)+1;throw Error('Jev returned HTTP 451')}`)
  Object.assign(process.env, { MODEL_TRIAGE_ROUTER: router, TYPESAFE_API_KEY: 'k-should-stay' }); globalThis.jevCalls = 0
  t.after(() => { for (const k of ['MODEL_TRIAGE_ROUTER', 'TYPESAFE_API_KEY']) saved[k] === undefined ? delete process.env[k] : process.env[k] = saved[k] })
  return { env, log: path.join(env.root, 'log'), cmd: [process.execPath, writeFile(path.join(env.root, 'gpt.cjs'), `const fs=require('fs'),a=process.argv;fs.appendFileSync(${JSON.stringify(path.join(env.root, 'log'))},process.pid+'\\n');fs.writeFileSync(${JSON.stringify(path.join(env.root, 'log.dir'))},process.cwd());let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{${body}})`)] }
}
test('Jev 用不了时改由 GPT 判断，十分钟内不再问 Jev，GPT 额度不多就不用它', async t => {
  const { env, log, cmd } = gptEnv(t, `if(process.env.TYPESAFE_API_KEY||s.includes('hunter22')||!a.includes('--ephemeral'))process.exit(1);console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{"kind":"coding","difficulty":3,"stakes":1}'}}));setInterval(()=>{},1000)`)
  const db = open(env.home); t.after(() => { db.close(); env.cleanup() })
  const chat = { db, cmd: () => cmd, list: async () => [{ id: 'opus' }], settings: { values: { lowQuota: 70 } } }
  const go = () => auto(chat, { threadId: 't', provider: 'claude', text: long + ' password=hunter22' })
  for (let i = 0; i < 2; i++) { const r = await go(); assert.equal(r.effort, 'high'); assert.match(r.pick.reason, /GPT 判断/) }
  assert.equal(globalThis.jevCalls, 1)
  const mine = Number(fs.readFileSync(log, 'utf8').split('\n')[0]); await waitUntil(() => { try { process.kill(mine, 0) } catch { return true } })
  await waitUntil(() => !fs.existsSync(fs.readFileSync(log + '.dir', 'utf8')))
  db.prepare("INSERT INTO quotas VALUES('q','codex','codex/300m',75,NULL,1,'q')").run()
  const r = await go(); assert.equal(r.model, null); assert.match(r.pick.reason, /额度/)
  assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 2)
})
test('GPT 判断时点停止，马上停，不留进程', async t => {
  const { env, log, cmd } = gptEnv(t, 'setInterval(()=>{},1000)')
  const cwd = path.join(env.root, 'w'); fs.mkdirSync(cwd)
  const app = await start({ ...env, port: 0, cli: { claude: [process.execPath, path.join(import.meta.dirname, 'fake-cli.mjs'), 'claude'], codex: cmd } })
  t.after(async () => { await app.close(); env.cleanup() })
  const req = async (p, body) => (await fetch(app.url + '/api/' + p, { method: body ? 'POST' : 'GET', headers: { 'x-ai-hub': '1' }, body: body && JSON.stringify(body) })).json()
  const { threadId: id } = await req('chats', { provider: 'claude', cwd, text: long })
  await waitUntil(async () => !(await req(`threads/${id}/run`)).active)
  const first = req(`threads/${id}/send`, { auto: true, text: long })
  const pid = await waitUntil(async () => fs.existsSync(log) && Number(fs.readFileSync(log, 'utf8')))
  const at = Date.now(); await req(`threads/${id}/stop`, {})
  assert.equal((await first).error, 'stopped'); assert.ok(Date.now() - at < 5000)
  assert.throws(() => process.kill(pid, 0))
})
