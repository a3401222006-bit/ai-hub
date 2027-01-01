import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open, uid } from '../server/db.mjs'
import { Chat } from '../server/chat.mjs'
import { scan } from '../server/importer.mjs'
import { card, strip } from '../server/card.mjs'
import { nextAt, schedulePrefix, Schedules } from '../server/schedule.mjs'
import { formatRule, missedLabel, relativeNext } from '../web/schedules.js'
import { makeEnv, writeFile, writeLines, claudePath, startApp, openSse, waitUntil } from './helper.mjs'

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

function mockRig(t, { clockStart = Date.parse('2026-06-01T00:00:00Z'), minuteMs = 60_000 } = {}) {
  const env = makeEnv('ai-hub-sched-rig-')
  const db = open(env.home)
  const cwd = path.join(env.root, 'work')
  fs.mkdirSync(cwd, { recursive: true })
  let clock = clockStart
  const calls = []
  const runner = {
    async run(o) {
      if (!o.nativeId) o.onNative(uid())
      const { promise, resolve } = Promise.withResolvers()
      const finish = (text = '完成', status = 'done', error = null) => {
        if (text) o.live.text(text)
        resolve({ status, error: status === 'error' ? (error || '出错了') : null })
      }
      const stop = () => finish('', 'interrupted')
      const entry = { ...o, finish, stop }
      calls.push(entry)
      return { done: promise, stop, kill: stop, steer: async () => false }
    },
  }
  const runners = { claude: runner, codex: runner, antigravity: runner }
  const chat = new Chat(db, {
    ...env,
    cli: { claude: ['fake'], codex: ['fake'], antigravity: ['fake'] },
    runners,
    now: () => clock,
    minuteMs,
  })
  chat.snaps.take = async () => uid()
  chat.snaps.diff = async () => []
  chat.snaps.patch = async () => ''
  t.after(async () => {
    await chat.close()
    db.close()
    env.cleanup()
  })
  return {
    env,
    db,
    cwd,
    chat,
    calls,
    getClock: () => clock,
    setClock: v => { clock = v },
    advance: ms => { clock += ms },
  }
}

test('nextAt 四种规则：跨月、闰年、跨年、周几和夏令时两头', () => {
  // daily：当天未到、刚好到点、跨月、平年/闰年二月、跨年
  const daily = { type: 'daily', time: '08:30' }
  assert.equal(nextAt(daily, Date.parse('2026-01-31T08:29:00Z'), 'UTC'), Date.parse('2026-01-31T08:30:00Z'))
  assert.equal(nextAt(daily, Date.parse('2026-01-31T08:30:00Z'), 'UTC'), Date.parse('2026-02-01T08:30:00Z'))
  assert.equal(nextAt(daily, Date.parse('2026-02-28T09:00:00Z'), 'UTC'), Date.parse('2026-03-01T08:30:00Z'))
  assert.equal(nextAt(daily, Date.parse('2028-02-28T09:00:00Z'), 'UTC'), Date.parse('2028-02-29T08:30:00Z'))
  assert.equal(nextAt(daily, Date.parse('2028-02-29T09:00:00Z'), 'UTC'), Date.parse('2028-03-01T08:30:00Z'))
  assert.equal(nextAt(daily, Date.parse('2026-12-31T09:00:00Z'), 'UTC'), Date.parse('2027-01-01T08:30:00Z'))

  // weekly：1=周一，7=周日
  const weekly = { type: 'weekly', days: [1, 3, 5], time: '09:00' }
  assert.equal(nextAt(weekly, Date.parse('2026-06-01T08:59:00Z'), 'UTC'), Date.parse('2026-06-01T09:00:00Z'))
  assert.equal(nextAt(weekly, Date.parse('2026-06-01T09:00:00Z'), 'UTC'), Date.parse('2026-06-03T09:00:00Z'))
  assert.equal(nextAt(weekly, Date.parse('2026-06-05T09:01:00Z'), 'UTC'), Date.parse('2026-06-08T09:00:00Z'))
  assert.equal(nextAt({ type: 'weekly', days: [7], time: '20:00' }, Date.parse('2026-06-06T12:00:00Z'), 'UTC'), Date.parse('2026-06-07T20:00:00Z'))

  // every
  const t0 = Date.parse('2026-06-01T10:00:00Z')
  assert.equal(nextAt({ type: 'every', hours: 6 }, t0), t0 + 6 * 3600_000)

  // once
  assert.equal(nextAt({ type: 'once', at: t0 + 1000 }, t0), t0 + 1000)
  assert.equal(nextAt({ type: 'once', at: t0 + 1000 }, t0 + 1000), null)
  assert.equal(nextAt({ type: 'once', at: t0 - 1000 }, t0), null)

  // 夏令时（注入 Europe/London）：
  // 2026-03-29 01:00 GMT 跳到 02:00 BST（没有 01:30，顺延到 02:00 BST = 01:00Z）
  const dstRule = { type: 'daily', time: '01:30' }
  assert.equal(nextAt(dstRule, Date.parse('2026-03-29T00:30:00Z'), 'Europe/London'), Date.parse('2026-03-29T01:00:00Z'))
  assert.equal(nextAt(dstRule, Date.parse('2026-03-29T01:00:00Z'), 'Europe/London'), Date.parse('2026-03-30T00:30:00Z'))

  // 2026-10-25 有两个 01:30（00:30Z BST 和 01:30Z GMT），只跑第一次
  assert.equal(nextAt(dstRule, Date.parse('2026-10-25T00:00:00Z'), 'Europe/London'), Date.parse('2026-10-25T00:30:00Z'))
  assert.equal(nextAt(dstRule, Date.parse('2026-10-25T00:30:00Z'), 'Europe/London'), Date.parse('2026-10-26T01:30:00Z'))
  assert.equal(nextAt(dstRule, Date.parse('2026-10-25T00:45:00Z'), 'Europe/London'), Date.parse('2026-10-26T01:30:00Z'))

  // 子进程设 TZ=Europe/London 时不传 tz 参数也按本机墙上时钟算对
  const modUrl = new URL('../server/schedule.mjs', import.meta.url).href
  const out = execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import {nextAt} from ${JSON.stringify(modUrl)};
     const r={type:'daily',time:'01:30'};
     console.log(JSON.stringify([
       nextAt(r, Date.parse('2026-03-29T00:30:00Z')),
       nextAt(r, Date.parse('2026-10-25T00:00:00Z')),
       nextAt(r, Date.parse('2026-10-25T00:30:00Z')),
     ]))`,
  ], { env: { ...process.env, TZ: 'Europe/London' }, encoding: 'utf8', windowsHide: true })
  assert.deepEqual(JSON.parse(out.trim()), [
    Date.parse('2026-03-29T01:00:00Z'),
    Date.parse('2026-10-25T00:30:00Z'),
    Date.parse('2026-10-26T01:30:00Z'),
  ])

  // 界面展示辅助函数
  assert.equal(formatRule({ type: 'daily', time: '08:30' }), '每天 08:30')
  assert.equal(formatRule({ type: 'weekly', days: [3, 1], time: '09:00' }), '每周一、三 09:00')
  assert.equal(formatRule({ type: 'every', hours: 6 }), '每 6 小时')
  assert.equal(relativeNext(t0 + 2 * 3600_000, t0), '2 小时后跑')
  assert.match(missedLabel(Date.now() - 86400_000), /^昨天 \d\d:\d\d$/)
})

test('strip 认得定时任务说明块，导入后保留 origin 与标题，接着聊变成普通会话', async t => {
  const prefixed = schedulePrefix(true, 'claude') + '检查昨天提交'
  assert.equal(strip(prefixed), '检查昨天提交')
  assert.equal(strip('<USER_REQUEST>\n' + schedulePrefix(true, 'antigravity') + '检查昨天提交\n</USER_REQUEST>'), '检查昨天提交')

  const env = makeEnv('ai-hub-sched-origin-')
  const logFile = path.join(env.root, 'cli.log')
  const cwd = path.join(env.root, 'proj')
  writeFile(path.join(cwd, 'a.txt'), 'init\n')
  const app = await startApp(env, { cli: makeCli(logFile) })
  const db = open(env.home)
  t.after(async () => {
    db.close()
    await app.close()
    env.cleanup()
  })

  const post = (p, body = {}) => app.req({ method: 'POST', path: p, headers: H, body })
  const created = (await post('/api/schedules', {
    name: '晨间巡检',
    text: '看看昨天改了什么',
    provider: 'claude',
    cwd,
    rule: { type: 'daily', time: '08:30' },
  })).json()

  assert.equal((await post(`/api/schedules/${created.id}/run`)).status, 202)
  const doneSched = await waitUntil(async () => {
    const s = (await app.req({ path: '/api/schedules' })).json().schedules[0]
    return s.runs[0]?.status === 'done' ? s : null
  }, { label: 'scheduled run done' })

  const threadId = doneSched.runs[0].threadId
  assert.ok(threadId)

  // 给命令行发的正文带说明块，库里 runs.text 只留任务正文
  const prompt = readLog(logFile).find(e => e.event === 'prompt')
  assert.match(prompt.text, /^【定时任务】[\s\S]*三句话以内说结论[\s\S]*【定时任务到此】\n\n看看昨天改了什么$/)
  assert.equal(db.prepare('SELECT text FROM runs WHERE thread_id=?').get(threadId).text, '看看昨天改了什么')

  // 原厂记录导入后，origin 仍是 scheduled、标题仍是「任务名 · 月日」、交接卡不露说明块
  const native = db.prepare('SELECT native_id,origin FROM natives WHERE thread_id=?').get(threadId)
  assert.equal(native.origin, 'scheduled')
  const titleBefore = db.prepare('SELECT title FROM threads WHERE id=?').get(threadId).title
  assert.match(titleBefore, /^晨间巡检 · \d+月\d+日$/)

  writeLines(claudePath(env.sourceHome, cwd.replace(/[^a-zA-Z0-9]/g, '-'), native.native_id + '.jsonl'), [
    { type: 'user', uuid: 'u1', cwd, timestamp: new Date(Date.now() - 1000).toISOString(), message: { role: 'user', content: prompt.text } },
    { type: 'assistant', uuid: 'a1', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: '昨天没改动。' }] } },
  ])
  scan(db, env.sourceHome)

  assert.equal(db.prepare('SELECT origin FROM natives WHERE thread_id=?').get(threadId).origin, 'scheduled')
  assert.equal(db.prepare('SELECT title FROM threads WHERE id=?').get(threadId).title, titleBefore)
  assert.ok(!card(db, threadId, { to: 'codex' }).includes('用户：【定时任务】')) // 假命令行会把题目念回来，只看用户那行

  // 主列表默认不露，勾选 all=1 能看到，收件箱里有它
  assert.equal((await app.req({ path: '/api/threads?mine=1&all=0' })).json().threads.some(x => x.id === threadId), false)
  assert.equal((await app.req({ path: '/api/threads?mine=1&all=1' })).json().threads.some(x => x.id === threadId), true)
  assert.equal((await app.req({ path: '/api/inbox' })).json().items.some(x => x.threadId === threadId && x.kind === 'done'), true)

  // 接着聊就变成普通会话
  assert.equal((await post(`/api/threads/${threadId}/send`, { text: '顺便再细看下' })).status, 202)
  await waitUntil(async () => {
    const r = (await app.req({ path: `/api/threads/${threadId}/run` })).json()
    return !r.active && r.runs.length >= 2
  })
  assert.equal(db.prepare('SELECT origin FROM natives WHERE thread_id=?').get(threadId).origin, 'app')
  assert.equal((await app.req({ path: '/api/threads?mine=1&all=0' })).json().threads.some(x => x.id === threadId), true)
})

test('旧的一次性任务可以原样编辑，清理时保留运行中的记录',async t=>{
  const {chat,cwd,db,getClock,advance,calls}=mockRig(t),s=chat.schedules
  const rule={type:'once',at:getClock()+60000}
  const {id}=s.create({name:'甲',text:'做甲',provider:'claude',cwd,rule})[1]
  advance(61000)
  s.tick()
  await waitUntil(()=>calls.length===1,{timeoutMs:30000})
  const insert=db.prepare("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status) VALUES(?,?,?,?,'skipped')")
  for(let i=1;i<=101;i++)insert.run(uid(),id,getClock()+i,getClock()+i)
  s.prune(id)
  assert.equal(db.prepare("SELECT count(*) n FROM schedule_runs WHERE schedule_id=? AND status='running'").get(id).n,1)
  calls[0].finish()
  await s.idle()
  s.patch(id,{name:'乙',rule})
  assert.throws(()=>s.patch(id,{rule:{...rule,at:rule.at-1}}),/将来/)
  s.tick()
  assert.equal(s.one(id).nextAt,null)
  assert.equal(calls.length,1)
})

test('完成通知发出时已经可以再次运行', async t => {
  const { chat, cwd, calls } = mockRig(t)
  const s = chat.schedules.create({ name: '检查', text: '检查', provider: 'claude', cwd, rule: { type: 'every', hours: 1 } })[1]
  const emit = chat.emit.bind(chat)
  let running
  chat.emit = (type, data) => {
    if (type === 'schedules' && data.id === s.id) running = chat.schedules.one(s.id).running
    emit(type, data)
  }
  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length)
  calls[0].finish()
  await chat.schedules.idle()
  assert.equal(running, false)
})

test('到点跑一次且只一次、同时只跑一个并排队、同任务未完跳过', async t => {
  const { chat, cwd, calls, advance } = mockRig(t)
  const s1 = chat.schedules.create({ name: '任务甲', text: '做甲', provider: 'claude', cwd, rule: { type: 'every', hours: 1 } })[1]
  const s2 = chat.schedules.create({ name: '任务乙', text: '做乙', provider: 'codex', cwd, rule: { type: 'every', hours: 1 } })[1]

  advance(3600_000)
  chat.schedules.tick()
  chat.schedules.tick() // 连续 tick 不重复触发

  await waitUntil(() => calls.length === 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].provider, 'claude')
  assert.equal(chat.schedules.one(s1.id).running, true)
  assert.equal(chat.schedules.one(s2.id).running, true) // 排队中

  // 又过一小时，甲还没跑完：这次应记 skipped
  advance(3600_000)
  chat.schedules.tick()
  const runsA = chat.schedules.one(s1.id).runs
  assert.equal(runsA.some(r => r.status === 'skipped' && r.note === '上一次还没跑完'), true)
  assert.equal(calls.length, 1)

  // 甲完成后，乙自动接着跑
  calls[0].finish('甲好了')
  await waitUntil(() => calls.length === 2)
  assert.equal(calls[1].provider, 'codex')
  calls[1].finish('乙好了')
  await waitUntil(() => !chat.schedules.current && !chat.schedules.queue.length)

  assert.equal(chat.schedules.one(s1.id).runs.some(r => r.status === 'done'), true)
  assert.equal(chat.schedules.one(s2.id).runs.some(r => r.status === 'done'), true)
})

test('错过超过 10 分钟只记最近一次 missed，10 分钟以内照跑', async t => {
  const { chat, cwd, calls, setClock } = mockRig(t, { clockStart: Date.parse('2026-06-01T00:00:00Z') })
  const s1 = chat.schedules.create({ name: '隔小时任务', text: '查一下', provider: 'claude', cwd, rule: { type: 'every', hours: 1 } })[1]
  const s2 = chat.schedules.create({ name: '准点任务', text: '再查一下', provider: 'codex', cwd, rule: { type: 'every', hours: 2 } })[1]

  // 停机 3 小时 20 分钟：s1 错过 01:00、02:00、03:00，只记最近一次 03:00 的 missed
  setClock(Date.parse('2026-06-01T03:20:00Z'))
  chat.schedules.tick()
  assert.equal(calls.length, 0)
  const r1 = chat.schedules.one(s1.id)
  assert.equal(r1.runs.length, 1)
  assert.equal(r1.runs[0].status, 'missed')
  assert.equal(r1.runs[0].dueAt, Date.parse('2026-06-01T03:00:00Z'))
  assert.equal(r1.nextAt, Date.parse('2026-06-01T04:00:00Z'))

  // s2 下一次是 04:00，晚 5 分钟（<=10 分钟）照跑
  setClock(Date.parse('2026-06-01T04:05:00Z'))
  chat.schedules.pause(s1.id)
  chat.schedules.tick()
  await waitUntil(() => calls.length === 1)
  assert.equal(calls[0].provider, 'codex')
  calls[0].finish('准点完成')
  await waitUntil(() => !chat.schedules.current)
  assert.equal(chat.schedules.one(s2.id).runs[0].status, 'done')
})

test('额度达到提醒线跳过（5 小时与每周），过期或无数据照跑', async t => {
  const { chat, db, cwd, calls, getClock, advance } = mockRig(t)
  const s = chat.schedules.create({ name: '额度测试', text: '检查', provider: 'codex', cwd, rule: { type: 'every', hours: 1 } })[1]

  // 5 小时额度到 72% -> 跳过
  db.prepare("INSERT INTO quotas VALUES(?,'codex','codex/300m',72,?,?,?)")
    .run(uid(), getClock() + 7200_000, getClock(), uid())
  advance(3600_000)
  chat.schedules.tick()
  assert.equal(calls.length, 0)
  let latest = chat.schedules.one(s.id).runs[0]
  assert.equal(latest.status, 'skipped')
  assert.match(latest.note, /GPT 额度到 72% 了/)

  // 5 小时额度已过重置时间 -> 照跑
  db.prepare("UPDATE quotas SET resets_at=? WHERE pool='codex/300m'").run(getClock() - 1000)
  advance(3600_000)
  chat.schedules.tick()
  await waitUntil(() => calls.length === 1)
  calls[0].finish('通过')
  await waitUntil(() => !chat.schedules.current)
  assert.equal(chat.schedules.one(s.id).runs[0].status, 'done')

  // 每周额度到 85% -> 跳过
  db.prepare("INSERT INTO quotas VALUES(?,'codex','codex/10080m',85,?,?,?)")
    .run(uid(), getClock() + 86400_000, getClock(), uid())
  advance(3600_000)
  chat.schedules.tick()
  assert.equal(calls.length, 1)
  latest = chat.schedules.one(s.id).runs[0]
  assert.equal(latest.status, 'skipped')
  assert.match(latest.note, /GPT 额度到 85% 了/)
})

test('换时区不补跑创建前的任务', t => {
  const old = process.env.TZ
  t.after(() => { if (old === undefined) delete process.env.TZ; else process.env.TZ = old })
  process.env.TZ = 'UTC'
  const { chat, cwd } = mockRig(t)
  const s = chat.schedules
  s.tick()
  const rule = { type: 'daily', time: '07:55' }
  const { id } = s.create({ name: '日报', text: '执行', provider: 'claude', cwd, rule })[1]
  process.env.TZ = 'Asia/Shanghai'
  s.tick()
  assert.equal(s.one(id).runs.length, 0)
  assert.equal(s.one(id).nextAt, Date.parse('2026-06-02T07:55:00+08:00'))
})

for (const action of ['恢复', '改时间']) test('换时区后不补跑' + action + '前的任务', t => {
  const old = process.env.TZ
  t.after(() => { if (old === undefined) delete process.env.TZ; else process.env.TZ = old })
  process.env.TZ = 'UTC'
  const { chat, cwd, advance } = mockRig(t)
  const s = chat.schedules
  s.tick()
  const rule = { type: 'daily', time: '08:05' }
  const { id } = s.create({ name: '日报', text: '执行', provider: 'claude', cwd, rule })[1]
  if (action === '恢复') s.pause(id)
  advance(10 * 60000)
  process.env.TZ = 'Asia/Shanghai'
  if (action === '恢复') s.resume(id)
  else s.patch(id, { rule: { type: 'daily', time: '08:06' } })
  const next = s.one(id).nextAt
  s.tick()
  assert.equal(s.one(id).runs.length, 0)
  assert.equal(s.one(id).nextAt, next)
})

test('只改任务名并原样提交间隔，下一次仍按原时间跑', t => {
  const { chat, cwd, advance } = mockRig(t)
  const s = chat.schedules.create({ name: '日报', text: '执行', provider: 'claude', cwd, rule: { type: 'every', hours: 1 } })[1]
  advance(50 * 60000)
  const updated = chat.schedules.patch(s.id, { name: '简报', rule: s.rule })[1]
  assert.equal(updated.nextAt, s.nextAt)
})

test('连败 2 次自动暂停并进收件箱，手动停不算失败，成功清零', async t => {
  const { chat, cwd, calls } = mockRig(t)
  const s = chat.schedules.create({ name: '易错任务', text: '执行', provider: 'claude', cwd, rule: { type: 'daily', time: '08:00' } })[1]

  // 第 1 次失败 -> fails=1，仍开启
  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length === 1)
  calls[0].finish('', 'error', '网络断了')
  await waitUntil(() => !chat.schedules.current)
  assert.equal(chat.schedules.one(s.id).fails, 1)
  assert.equal(chat.schedules.one(s.id).state, 'on')

  // 用户手动停 -> 不算失败，fails 仍是 1
  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length === 2)
  await chat.stop(calls[1].threadId)
  await waitUntil(() => !chat.schedules.current)
  assert.equal(chat.schedules.one(s.id).runs[0].status, 'stopped')
  assert.equal(chat.schedules.one(s.id).fails, 1)

  // 成功一次 -> fails 清零
  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length === 3)
  calls[2].finish('好了')
  await waitUntil(() => !chat.schedules.current)
  assert.equal(chat.schedules.one(s.id).fails, 0)

  // 连续失败 2 次 -> 自动暂停并进收件箱
  for (let i = 0; i < 2; i++) {
    chat.schedules.runNow(s.id)
    await waitUntil(() => calls.length === 4 + i)
    calls[3 + i].finish('', 'error', '工具报错')
    await waitUntil(() => !chat.schedules.current)
  }
  const paused = chat.schedules.one(s.id)
  assert.equal(paused.state, 'paused')
  assert.equal(paused.fails, 2)
  assert.equal(paused.nextAt, null)
  assert.match(paused.pausedWhy, /连续失败 2 次/)

  const inboxItem = chat.reviews.inbox().items.find(x => x.scheduleId === s.id)
  assert.ok(inboxItem)
  assert.equal(inboxItem.kind, 'needs_you')

  // 恢复后清零并从收件箱消失
  chat.schedules.resume(s.id)
  const resumed = chat.schedules.one(s.id)
  assert.equal(resumed.state, 'on')
  assert.equal(resumed.fails, 0)
  assert.equal(resumed.pausedWhy, null)
  assert.equal(chat.reviews.inbox().items.some(x => x.scheduleId === s.id), false)
})

test('到 limit_min 超时走 chat.halt 停下，记 stopped 且算失败', async t => {
  const { chat, cwd, calls } = mockRig(t, { minuteMs: 40 })
  const s = chat.schedules.create({ name: '限时任务', text: '慢任务', provider: 'claude', cwd, rule: { type: 'daily', time: '09:00' }, limitMin: 1 })[1]

  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length === 1)
  await waitUntil(() => !chat.schedules.current, { timeoutMs: 5000, label: 'timeout halt' })

  const after1 = chat.schedules.one(s.id)
  assert.equal(after1.runs[0].status, 'stopped')
  assert.equal(after1.runs[0].note, '超过 1 分钟，停了')
  assert.equal(after1.fails, 1)

  // 再超时一次 -> 自动暂停
  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length === 2)
  await waitUntil(() => !chat.schedules.current, { timeoutMs: 5000, label: 'second timeout halt' })
  assert.equal(chat.schedules.one(s.id).state, 'paused')
})

test('can_write=0 三家真的只读，can_write=1 可改文件且能撤回', async t => {
  const env = makeEnv('ai-hub-sched-rw-')
  const logFile = path.join(env.root, 'cli.log')
  const cwd = path.join(env.root, 'proj')
  writeFile(path.join(cwd, 'a.txt'), 'orig-a\n')
  const app = await startApp(env, { cli: makeCli(logFile) })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const post = (p, body = {}) => app.req({ method: 'POST', path: p, headers: H, body })
  const waitRunDone = id => waitUntil(async () => {
    const s = (await app.req({ path: '/api/schedules' })).json().schedules.find(x => x.id === id)
    return s && !s.running && s.runs.length ? s : null
  }, { label: 'schedule run ' + id })

  // 三家只读模式
  for (const provider of ['claude', 'codex', 'antigravity']) {
    const s = (await post('/api/schedules', {
      name: '只读-' + provider,
      text: '只看不改',
      provider,
      cwd,
      rule: { type: 'daily', time: '08:00' },
      canWrite: false,
    })).json()
    assert.equal((await post(`/api/schedules/${s.id}/run`)).status, 202)
    const done = await waitRunDone(s.id)
    assert.equal(done.runs[0].status, 'done')
  }

  const logs = readLog(logFile)
  const claudeStart = logs.find(e => e.provider === 'claude' && e.event === 'start')
  assert.ok(claudeStart.args.includes('Read,Grep,Glob'))
  assert.ok(!claudeStart.args.includes('bypassPermissions'))

  const codexSandbox = logs.find(e => e.provider === 'codex' && e.event === 'sandbox')
  assert.equal(codexSandbox.params.sandbox, 'read-only')

  const agyStart = logs.find(e => e.provider === 'agy' && e.event === 'start')
  assert.ok(!agyStart.args.includes('--dangerously-skip-permissions'))
  assert.equal(logs.find(e => e.provider === 'agy' && e.event === 'mode')?.params.modeId, 'plan')

  // can_write=1 可改文件并且能撤回
  const writable = (await post('/api/schedules', {
    name: '自动整理',
    text: 'WRITE',
    provider: 'claude',
    cwd,
    rule: { type: 'daily', time: '10:00' },
    canWrite: true,
  })).json()
  assert.equal((await post(`/api/schedules/${writable.id}/run`)).status, 202)
  const doneW = await waitRunDone(writable.id)
  assert.equal(doneW.runs[0].status, 'done')
  assert.equal(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'modified by claude\n')
  assert.equal(fs.existsSync(path.join(cwd, 'b.txt')), true)

  const runView = (await app.req({ path: `/api/threads/${doneW.runs[0].threadId}/run` })).json()
  assert.equal(runView.runs[0].canUndo, true)
  assert.equal((await post(`/api/runs/${runView.runs[0].id}/undo`)).status, 200)
  assert.equal(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'orig-a\n')
  assert.equal(fs.existsSync(path.join(cwd, 'b.txt')), false)
})

test('重启把遗留 running 收尾成 error，只留 100 条记录，删除不删会话', async t => {
  const { chat, db, cwd, calls } = mockRig(t)
  const s = chat.schedules.create({ name: '长跑任务', text: '查日志', provider: 'claude', cwd, rule: { type: 'daily', time: '08:00' } })[1]

  // 先正常跑一次拿到 threadId
  chat.schedules.runNow(s.id)
  await waitUntil(() => calls.length === 1)
  calls[0].finish('好了')
  await waitUntil(() => !chat.schedules.current)
  const threadId = chat.schedules.one(s.id).runs[0].threadId
  assert.ok(threadId)

  // 插入 104 条历史记录 + 1 条遗留 running，测裁剪和重启收尾
  const ins = db.prepare("INSERT INTO schedule_runs(id,schedule_id,due_at,at,status,thread_id,note) VALUES(?,?,?,?,?,NULL,NULL)")
  for (let i = 0; i < 104; i++) ins.run('old-' + i, s.id, 1000 + i, 1000 + i, 'done')
  ins.run('leftover', s.id, 2000, 2000, 'running')
  chat.schedules.prune(s.id)
  assert.equal(db.prepare('SELECT count(*) c FROM schedule_runs WHERE schedule_id=?').get(s.id).c, 100)

  const restarted = new Schedules(chat)
  const leftover = db.prepare('SELECT status,note FROM schedule_runs WHERE id=?').get('leftover')
  assert.equal(leftover.status, 'error')
  assert.equal(leftover.note, '总管中途退出了')
  restarted.shutdown()

  // 删除任务：schedule_runs 跟着删，threads 保留
  chat.schedules.remove(s.id)
  assert.equal(db.prepare('SELECT count(*) c FROM schedules WHERE id=?').get(s.id).c, 0)
  assert.equal(db.prepare('SELECT count(*) c FROM schedule_runs WHERE schedule_id=?').get(s.id).c, 0)
  assert.ok(db.prepare('SELECT id FROM threads WHERE id=?').get(threadId))
})

test('接口校验、临时换家、暂停恢复、SSE 通知和跨源拦截', async t => {
  const env = makeEnv('ai-hub-sched-api-')
  const logFile = path.join(env.root, 'cli.log')
  const cwd = path.join(env.root, 'proj')
  fs.mkdirSync(cwd, { recursive: true })
  const app = await startApp(env, { cli: makeCli(logFile) })
  const sse = await openSse(app.port)
  t.after(async () => {
    sse.close()
    await app.close()
    env.cleanup()
  })

  const post = (p, body = {}, headers = H) => app.req({ method: 'POST', path: p, headers, body })
  const patch = (p, body = {}, headers = H) => app.req({ method: 'PATCH', path: p, headers, body })

  // 缺头与跨源 403
  const valid = { name: '巡检', text: '看一眼', provider: 'claude', cwd, rule: { type: 'daily', time: '08:30' } }
  assert.equal((await post('/api/schedules', valid, {})).status, 403)
  assert.equal((await post('/api/schedules', valid, { ...H, Origin: 'http://evil.example' })).status, 403)

  // 非法字段全部 400
  for (const bad of [
    {},
    { ...valid, name: '' },
    { ...valid, name: '字'.repeat(61) },
    { ...valid, text: '   ' },
    { ...valid, text: '字'.repeat(10001) },
    { ...valid, provider: 'other' },
    { ...valid, cwd: 'relative/path' },
    { ...valid, cwd: path.join(env.root, 'missing-dir') },
    { ...valid, model: '-bad' },
    { ...valid, effort: 'BAD!' },
    { ...valid, rule: { type: 'daily', time: '25:00' } },
    { ...valid, rule: { type: 'weekly', days: [], time: '09:00' } },
    { ...valid, rule: { type: 'weekly', days: [8], time: '09:00' } },
    { ...valid, rule: { type: 'every', hours: 0 } },
    { ...valid, rule: { type: 'every', hours: 169 } },
    { ...valid, rule: { type: 'once', at: Date.now() - 1000 } },
    { ...valid, limitMin: 0 },
    { ...valid, limitMin: 121 },
    { ...valid, canWrite: 1 },
    { ...valid, extra: true },
  ]) {
    assert.equal((await post('/api/schedules', bad)).status, 400, JSON.stringify(bad))
  }

  // 新建 + SSE
  const c = await post('/api/schedules', { ...valid, model: 'auto' })
  assert.equal(c.status, 201)
  const item = c.json()
  assert.equal(item.state, 'on')
  assert.equal(item.canWrite, false)
  assert.equal(item.limitMin, 20)
  assert.ok(item.nextAt > Date.now())
  await sse.nextEvent(e => e.event === 'schedules')

  // 修改、暂停、恢复
  assert.equal((await patch('/api/schedules/' + item.id, { name: '改后巡检', limitMin: 30, model: null })).json().name, '改后巡检')
  assert.equal((await post(`/api/schedules/${item.id}/pause`)).json().state, 'paused')
  assert.equal((await post(`/api/schedules/${item.id}/resume`)).json().state, 'on')

  // 临时换家跑
  assert.equal((await post(`/api/schedules/${item.id}/run`, { provider: 'bad' })).status, 400)
  assert.equal((await post(`/api/schedules/${item.id}/run`, { provider: 'codex' })).status, 202)
  await waitUntil(async () => {
    const s = (await app.req({ path: '/api/schedules' })).json().schedules[0]
    return !s.running && s.runs[0]?.status === 'done'
  })
  assert.equal(readLog(logFile).some(e => e.provider === 'codex' && e.event === 'prompt'), true)
  assert.equal((await app.req({ path: '/api/schedules' })).json().schedules[0].provider, 'claude')

  // 404
  assert.equal((await patch('/api/schedules/missing', { name: 'x' })).status, 404)
  assert.equal((await post('/api/schedules/missing/run')).status, 404)
  assert.equal((await post('/api/schedules/missing/delete')).status, 404)

  // 最多 50 个任务
  for (let i = 1; i < 50; i++) {
    assert.equal((await post('/api/schedules', { ...valid, name: '批量-' + i })).status, 201)
  }
  assert.equal((await post('/api/schedules', { ...valid, name: '第51个' })).status, 400)
})

test('v11 旧库升级到 v12 不丢数据且重复打开无碍', t => {
  const env = makeEnv('ai-hub-v11-v12-')
  let db = open(env.home)
  t.after(() => {
    db?.close()
    env.cleanup()
  })

  writeLines(claudePath(env.sourceHome, 'p', 'keep.jsonl'), [
    { type: 'user', uuid: 'u1', promptId: 'p1', cwd: 'C:\\work\\keep', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '升级前会话' } },
  ])
  scan(db, env.sourceHome)
  const thread = db.prepare('SELECT id FROM threads').get()
  db.prepare("INSERT INTO decisions(id,project,text,why,thread_id,state,created_at,updated_at) VALUES('d1','C:\\work\\keep','保留决定','',?,'on',1,1)").run(thread.id)

  const snapshot = () => ['threads', 'natives', 'items', 'decisions'].map(tbl =>
    db.prepare(`SELECT * FROM ${tbl} ORDER BY rowid`).all()
  )
  const before = snapshot()

  // 模拟 v11 旧库
  db.exec('DROP TABLE schedule_runs; DROP TABLE schedules; PRAGMA user_version=11')
  db.close()
  db = null

  for (let i = 0; i < 2; i++) {
    db = open(env.home)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 12)
    assert.deepEqual(snapshot(), before)
    if (i === 0) {
      db.prepare("INSERT INTO schedules(id,name,text,provider,cwd,rule,created_at,updated_at) VALUES('s1','新任务','内容','claude','C:\\work\\keep','{\"type\":\"daily\",\"time\":\"08:30\"}',1,1)").run()
    }
    db.close()
    db = null
  }
  db = open(env.home)
  assert.equal(db.prepare('SELECT name FROM schedules WHERE id=?').get('s1').name, '新任务')
})
