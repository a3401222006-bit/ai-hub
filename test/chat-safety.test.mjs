// 来自 2026-12-24 GPT 复核：卡住的命令行、排队的话、文件夹锁、代理、跨站调用、派活误判。
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { syncBuiltinESMExports } from 'node:module'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { Chat } from '../server/chat.mjs'
import { open } from '../server/db.mjs'
import { childEnv } from '../server/cli.mjs'
import { makeEnv, writeFile, writeLines, claudePath, antigravityPath, startApp, openSse, waitUntil } from './helper.mjs'

const fake = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url))
const post = (app, p, body = {}) => app.req({ method: 'POST', path: p, headers: { 'x-ai-hub': '1' }, body })
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }

async function hung(fn) {
  const env = makeEnv('ai-hub-hang-'), flag = writeFile(path.join(env.root, 'hang'), '1'), log = path.join(env.root, 'log'), dir = path.join(env.root, 'w')
  fs.mkdirSync(dir); process.env.FAKE_HANG = flag
  const app = await startApp(env, { cli: { codex: [process.execPath, fake, 'codex', '--log', log] } })
  let open = true
  const close = async () => { if (open) { open = false; await app.close() } }
  try {
    const sse = await openSse(app.port)
    const first = post(app, '/api/chats', { provider: 'codex', cwd: dir, text: 'hi' }).then(r => r, () => null)
    const ev = await sse.nextEvent(e => e.event === 'run' || e.type === 'run')
    const pid = await waitUntil(async () => fs.existsSync(log) && Number(fs.readFileSync(log, 'utf8').match(/"pid":(\d+)/)?.[1]), { label: 'pid' })
    assert.ok(alive(pid))
    sse.close()
    await fn({ app, dir, flag, first, pid, close, id: (typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data).threadId })
  } finally { delete process.env.FAKE_HANG; await close(); env.cleanup() }
}
test('命令行启动后不应答时能停掉，文件夹随后可用', () => hung(async ({ app, dir, flag, first, pid, id }) => {
  await post(app, `/api/threads/${id}/stop`)
  assert.equal((await first).json().error, 'stopped')
  assert.equal(alive(pid), false)
  fs.rmSync(flag)
  assert.equal((await post(app, '/api/chats', { provider: 'codex', cwd: dir, text: 'hi' })).status, 202)
}))
test('命令行启动后不应答时关总管，不留进程', () => hung(async ({ pid, close }) => {
  await close()
  assert.equal(alive(pid), false)
}))

test('启动时取回打断的话，原轮次应继续', async () => {
  const run = { id:'A', status:'starting', o:{ provider:'codex' }, queue:[] }
  const chat = Object.assign(Object.create(Chat.prototype), {
    active: new Map([['t', run]]), push() {}, pushNow() {}, db: { prepare: () => ({ run() {} }) },
  })
  await chat.deliver('t', { text:'改做这句', images:[] }, 'interrupt', () => {})
  await chat.deliver('t', { text:'等一等', images:[] }, 'queue', () => {})
  chat.queue('A', { id:run.queue[0].id })
  assert.equal(run.queue[0].text, '等一等')
  assert.ok(!run.replaced)
})

test('普通会话插话成功后，后台中断也能找回插话', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("CREATE TABLE runs(id TEXT,text TEXT,relay TEXT); INSERT INTO runs VALUES('A','开场',NULL)")
    const run = { id:'A', status:'running', o:{ provider:'codex', text:'开场', permission:'ask' }, live:[], handle:{ steer:async () => true } }
    const chat = Object.assign(Object.create(Chat.prototype), { db, active:new Map([['t',run]]), permission:() => 'ask', push() {} })
    await chat.deliver('t', { text:'继续', images:[] }, 'steer', () => {})
    assert.equal(db.prepare('SELECT text FROM runs').get().text, '开场\n继续')
  } finally { db.close() }
})

test('写库失败时打断不会顶掉原队列，也不会多出排队的话',()=>{
  const c=Object.assign(Object.create(Chat.prototype),{db:{prepare(){throw Error('写库失败')}},push(){}})
  const run={id:'a',o:{provider:'claude'},saved:true,queue:[{jump:true,text:'原话'}]}
  for(const first of [false,true]){
    assert.throws(()=>c.enqueue(run,{text:'新话'},first),/写库失败/)
    assert.deepEqual(run.queue,[{jump:true,text:'原话'}])
    assert.equal(run.dropped,undefined)
  }
})

test('拒绝命令不留下忙标记，排队、取回和停止时不提前替换目标',async()=>{
  const run={id:'r',o:{provider:'claude'},status:'starting',queue:[]}
  const c=Object.assign(Object.create(Chat.prototype),{
    active:new Map([['t',run]]),current:()=>({provider:'claude'}),available(){},writable(){},sideOf:()=>false,
    permission:()=> 'ask',push(){},pushNow(){},db:{prepare:()=>({run(){},get(){}})},goals:{row:()=>({status:'on'}),begin(){assert.fail('目标尚未开跑')}}
  })
  await assert.rejects(c.send('t',{text:'/clear'}),{status:400})
  assert.equal(c.sending.has('t'),false)
  await c.send('t',{text:'目标甲',goal:true})
  assert.equal(run.queue[0].goal,true)
  c.queue('r',{id:run.queue[0].id})
  await c.send('t',{text:'目标乙',mode:'interrupt',goal:true})
  await c.send('t',{text:'普通话',mode:'interrupt'})
  assert.deepEqual(run.dropped,['目标乙'])
  assert.equal(run.queue[0].goal,undefined)
})

test('等待发送时停止，失败回调不会把旧目标改回进行中',async()=>{
  let state='on'
  const c=Object.assign(Object.create(Chat.prototype),{
    current:()=>({provider:'claude'}),active:new Map(),available(){},writable(){},sideOf:()=>false,
    permission:()=> 'ask',goals:{row:()=>({status:state}),begin(){},pause:()=>state='paused',put:(_,row)=>state=row.status},
    reviews:{stop(){},user(){}},
    async deliver(id,b,mode,checkStop){await this.stop(id);checkStop()}
  })
  await assert.rejects(c.send('t',{text:'换一件事',goal:true}),{code:'stopped'})
  assert.equal(state,'paused')
})

for(const status of ['done','error'])test('快照期间普通会话保留接力原话，旧队列按结果退回 '+status,async()=>{
  const c=Object.create(Chat.prototype),calls=[]
  let resumed
  const run={threadId:'t',id:'a',o:{},before:'ref',live:[],saved:true,queue:[{text:'早'}],handle:{done:Promise.resolve({status})}}
  Object.assign(c,{goals:{after(){}},approvals:{end(){}},active:new Map([['t',run]]),starts:new Set(),emit(){},push(){},
    snaps:{take(){assert.equal(run.status,'finishing');c.enqueue(run,{text:'晚'});calls.length=0},diff:()=>[]},
    db:{exec(){},prepare:()=>({run:(...args)=>calls.push(args)})},native:()=>({native_id:'n'}),desktop:()=>false,
    launch:async(o,queue)=>{resumed={o,queue}}})
  await c.finish(run,()=>{})
  const {o,queue}=resumed
  assert.deepEqual(JSON.parse(calls[0][8]),status==='error'?['早']:['早','晚'])
  if(status==='error')assert.deepEqual(calls[1],['handoff:a',JSON.stringify(['晚'])])
  assert.equal(o.text,status==='error'?'晚':'早')
  assert.deepEqual(JSON.parse(o.previous.words??'[]'),status==='error'?['早']:[])
  assert.deepEqual(queue.map(x=>x.text),status==='error'?[]:['晚'])
  assert.equal(calls.length,status==='error'?2:1)
})

test('普通会话排队后后台中断，能找回没发出的原话', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("CREATE TABLE runs(id TEXT,unsent TEXT); INSERT INTO runs VALUES('A',NULL)")
    const c = Object.assign(Object.create(Chat.prototype), { db, push() {} })
    const run = { id:'A', o:{ provider:'codex', text:'已发' }, saved:true, handle:{}, queue:[] }
    c.enqueue(run, { text:'等一下再做', images:[] })
    assert.deepEqual(JSON.parse(db.prepare('SELECT unsent FROM runs').get().unsent), ['等一下再做'])
  } finally { db.close() }
})

test('排队的第一句没启动成功，后面几句也记下来', async () => {
  const saved = [], c = Object.create(Chat.prototype)
  Object.assign(c, { goals: { after() {}, pause() {} }, approvals: { end() {} }, db: { prepare: () => ({ run: (...a) => saved.push(a), get: () => null }) }, starts: new Set(), active: new Map(), emit() {}, native: () => ({ native_id: 'n' }), desktop: () => false, launch: async () => { throw Error('坏了') } })
  await c.finish({ o: {}, id: 'A', handle: { done: Promise.resolve({ status: 'done' }) }, queue: [{ text: 'B' }, { text: 'C' }] }, () => {})
  await new Promise(r => setTimeout(r, 20))
  assert.match(saved.at(-1)[0], /坏了\n有 2 条排队中的消息未发送/)
  assert.deepEqual(JSON.parse(saved.at(-1)[1]), ['B','C'])
})

test('整个盘和它下面的文件夹不能同时开跑', () => {
  const c = Object.create(Chat.prototype); c.folders = new Set()
  const sub = fs.realpathSync.native(import.meta.dirname), root = path.parse(sub).root
  c.lock(sub); assert.throws(() => c.lock(root), { code: 'folder_busy' })
  c.folders.clear(); c.lock(root); assert.throws(() => c.lock(sub), { code: 'folder_busy' })
})

test('已有 ALL_PROXY 时不再加代理；自动加代理时保留原来的例外', async () => {
  const keep = { ...process.env }, real = net.connect
  net.connect = () => { const s = new EventEmitter(); s.destroy = () => {}; s.setTimeout = () => s; queueMicrotask(() => s.emit('connect')); return s }
  syncBuiltinESMExports()
  try {
    for (const k of Object.keys(process.env)) if (/_proxy$/i.test(k)) delete process.env[k]
    process.env.NO_PROXY = 'intranet'
    // 单独载一份：端口通不通会记 5 秒，前面的测试可能刚记下「不通」
    const { childEnv } = await import('../server/cli.mjs?fresh')
    let e = await childEnv()
    assert.deepEqual([e.HTTPS_PROXY, e.NO_PROXY], ['http://127.0.0.1:7897', 'intranet,127.0.0.1,localhost'])
    process.env.ALL_PROXY = 'socks5://localhost:8888'
    e = await childEnv()
    assert.deepEqual([e.HTTPS_PROXY, e.NO_PROXY], [undefined, 'intranet'])
  } finally {
    net.connect = real; syncBuiltinESMExports()
    for (const k of Object.keys(process.env)) if (/_proxy$/i.test(k)) delete process.env[k]
    for (const [k, v] of Object.entries(keep)) if (/_proxy$/i.test(k)) process.env[k] = v
  }
})

test('别的网站打不开查询接口；命令行委派不会带走用户自己的 Gemini 会话', async () => {
  const env = makeEnv('ai-hub-mis-'), T = Date.now() - 3600000, iso = s => new Date(T + s * 1000).toISOString()
  const sh = (s, id, command) => ({ type: 'assistant', uuid: 'a' + id, timestamp: iso(s), message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
  const agy = (n, s, ask) => writeLines(antigravityPath(env.sourceHome, `aaaaaaaa-0000-4000-8000-00000000000${n}`), [
    { step_index: 0, type: 'USER_INPUT', source: 'USER', created_at: iso(s), content: `<USER_REQUEST>\n${ask}\n</USER_REQUEST>` },
    { step_index: 1, type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: iso(s + 3), content: 'ok' }])
  writeLines(claudePath(env.sourceHome, 'C--w-proj', 'main.jsonl'), [
    { type: 'user', uuid: 'u0', promptId: 'p0', timestamp: iso(0), cwd: 'C:\\w\\proj', message: { content: '主会话' } },
    sh(10, 'c1', 'agy -p "帮我检查这个页面"'), sh(1000, 'c2', 'agy -p "$(cat t.txt)"')])
  agy(1, 12, '帮我检查这个页面'); agy(2, 40, '晚饭吃什么好呢'); agy(3, 1003, '文件里的任务内容'); agy(4, 1030, '周末去哪里玩呀')
  const app = await startApp(env)
  try {
    const titles = (await app.req({ path: '/api/threads?mine=1' })).json().threads.map(t => t.title).sort()
    assert.deepEqual(titles, ['主会话', '周末去哪里玩呀', '文件里的任务内容', '晚饭吃什么好呢'].sort())
    assert.equal((await app.req({ path: '/api/options' })).status, 403)
    for (const p of ['/api/options', '/api/threads']) assert.equal((await app.req({ path: p, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
    assert.equal((await app.req({ path: '/api/threads', headers: { 'sec-fetch-site': 'same-origin' } })).status, 200)
  } finally { await app.close(); env.cleanup() }
})

test('查旧会话的文件夹时卡住，关总管也会结束那个进程', async () => {
  const env = makeEnv('ai-hub-ask-'), log = path.join(env.root, 'log')
  const c = Object.create(Chat.prototype)
  Object.assign(c, { goals: { row() {} }, approvals: { end() {} }, db: { prepare: () => ({ run() { throw Error('库已关') }, get: () => ({}) }) }, asking: new Set(), starts: new Set(), active: new Map(), runners: {}, cli: { antigravity: [process.execPath, '-e', 'setInterval(()=>{},1000)'] }, native: () => ({ provider: 'antigravity', origin: 'app' }) })
  try {
    const sent = c.send('t', { text: 'hi', force: true }).catch(e => e)
    await waitUntil(async () => c.asking.size, { label: '启动' })
    const [p] = c.asking; let gone = false; p.exited.then(() => { gone = true })
    await c.close()
    assert.equal(gone, true); assert.ok(await sent instanceof Error)
  } finally { env.cleanup() }
})

test('一轮还没登记时排进来的话，后台中断后也能领回；接着跑的那句没送到也在', async t => {
  const env = makeEnv('ai-hub-early-'), db = open(env.home), make = () => new Chat(db, { home: env.home, sourceHome: env.sourceHome, cli: {} })
  const unsent = id => JSON.parse(db.prepare('SELECT unsent FROM runs WHERE id=?').get(id)?.unsent ?? 'null')
  const row = id => db.prepare("INSERT INTO runs(id,thread_id,cwd,status,started_at,sent) VALUES(?,'t','/w','done',1,1)").run(id)
  db.exec("INSERT INTO threads(id,machine) VALUES('t','x')")
  const chats = [make()]
  t.after(async () => { for (const c of chats) await c.close(); db.close(); env.cleanup() })
  const c = chats[0], run = (id, o = {}) => ({ id, threadId: 't', startedAt: 5, o: { threadId: 't', cwd: '/w', provider: 'codex', text: '首句', ...o }, queue: [] })
  c.remember(run('new'), [{ text: '早排的' }])
  c.remember(run('gone'), [{ text: '撤回的' }]); c.remember(run('gone'), []) // 排了又取回，不留
  row('p1'); row('p2')
  c.remember(run('n1', { text: '接着跑的', previous: { id: 'p1', words: null } }), [{ text: '后来加的' }])
  db.prepare('INSERT INTO meta VALUES(?,?)').run('handoff:p2', '["旧"]')
  c.remember(run('n2', { text: '接着跑的', previous: { id: 'p2', words: ['退回的'] } }), [{ text: '后来加的' }])
  row('n3'); c.remember({ ...run('n3', { text: '登记了没送到', previous: { id: 'p1' } }), saved: true }, [{ text: '再后面' }])
  chats.push(make())
  assert.deepEqual(unsent('new'), ['早排的'])
  assert.equal(db.prepare("SELECT status FROM runs WHERE id='new'").get().status, 'error')
  assert.equal(unsent('gone'), null)
  assert.deepEqual(unsent('p1'), ['接着跑的', '后来加的'])
  assert.deepEqual(unsent('p2'), ['接着跑的', '后来加的'])
  assert.deepEqual(unsent('n3'), ['登记了没送到', '再后面'])
  assert.equal(db.prepare("SELECT count(*) n FROM meta WHERE key GLOB 'waiting:*' OR key GLOB 'handoff:*'").get().n, 0)
})
