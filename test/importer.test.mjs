test('首行不变，第二行等长改写后重开也能读到', () => {
  const env = makeEnv()
  let db = open(env.home)
  try {
    const file = claudePath(env.sourceHome, 'p', 'same.jsonl')
    const write = text => writeLines(file, ['{}', {type:'user', uuid:'u', message:{role:'user', content:text}}])
    write('旧')
    scan(db, env.sourceHome)
    const {size,mtimeMs} = fs.statSync(file)
    db.close()
    db = open(env.home)
    write('新')
    fs.utimesSync(file, new Date(), new Date(mtimeMs + 2000))
    assert.equal(fs.statSync(file).size, size)
    scan(db, env.sourceHome)
    assert.equal(db.prepare("SELECT text FROM items WHERE author='user'").get().text, '新')
  } finally {
    db.close()
    env.cleanup()
  }
})

import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { scan } from '../server/importer.mjs'

test('长半行只查新增字节，补换行才读回整行',t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  const file=writeFile(claudePath(env.sourceHome,'p','tail.jsonl'),'{}\n{"type":"user","uuid":"a","message":{"content":"'+'a'.repeat(500000))
  const run=()=>scan(db,env.sourceHome)
  run()
  const read=fs.readSync
  let bytes=0
  t.mock.method(fs,'readSync',(...args)=>{
    const n=read(...args)
    bytes+=n
    return n
  })
  for(const part of ['b','c']){
    fs.appendFileSync(file,part)
    run()
    assert.equal(db.prepare('SELECT read_offset FROM natives').get().read_offset,3)
  }
  assert.equal(bytes,2)
  fs.appendFileSync(file,'"}}\n')
  run()
  assert.ok(db.prepare('SELECT text FROM items WHERE kind=\'message\'').get().text.endsWith('bc'))
})

test('已知文件追加只补自己的用量并报进度，陌生路径仍整扫',t=>{
  const env=makeEnv(),db=open(env.home),root=env.sourceHome
  t.after(()=>{db.close();env.cleanup()})
  const file=writeLines(claudePath(root,'p','a.jsonl'),[{}])
  writeLines(claudePath(root,'p','b.jsonl'),[{}])
  scan(db,root)
  db.prepare('UPDATE natives SET usage_state=NULL WHERE native_id=?').run('b')
  const dirs=t.mock.method(fs,'readdirSync'),reports=[]
  const notify=f=>scan(db,root,p=>reports.push(p),true,root,new Set([f]))
  fs.appendFileSync(file,JSON.stringify({timestamp:Date.now(),type:'assistant',message:{id:'x',usage:{input_tokens:8},content:[]}})+'\n')
  notify(file)
  assert.equal(dirs.mock.callCount(),0)
  assert.deepEqual(reports.map(p=>[p.scanning,p.filesTotal]),[[true,1],[false,1]])
  assert.equal(db.prepare('SELECT count(*) n FROM usage').get().n,1)
  assert.equal(db.prepare("SELECT usage_state FROM natives WHERE native_id='b'").get().usage_state,null)
  notify(writeLines(claudePath(root,'p','c.jsonl'),[{}]))
  assert.equal(db.prepare('SELECT count(*) n FROM natives').get().n,3)
  dirs.mock.resetCalls()
  notify('session_index.jsonl')
  assert.ok(dirs.mock.callCount()>0)
})

test('启动和每小时才清过期事件，空扫不开写事务',t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  let now=Date.now(),writes=0
  t.mock.method(Date,'now',()=>now)
  const exec=db.exec.bind(db)
  db.exec=sql=>{
    if(sql.startsWith('BEGIN'))writes++
    return exec(sql)
  }
  const stale=()=>db.prepare("INSERT INTO events(at,type) VALUES(?,'resync')").run(now-8*86400000)
  const run=()=>scan(db,env.sourceHome)
  stale()
  run()
  assert.equal(db.prepare('SELECT count(*) n FROM events').get().n,0)
  stale()
  writes=0
  now+=3599999
  run()
  assert.equal(writes,0)
  assert.equal(db.prepare('SELECT count(*) n FROM events').get().n,1)
  now++
  run()
  assert.equal(db.prepare('SELECT count(*) n FROM events').get().n,0)
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='events_pruned_to'").get().value,'2')
  writes=0
  now+=3600000
  run()
  assert.equal(writes,0)
})
import { makeEnv, writeFile, writeLines, claudePath, codexPath, antigravityPath } from './helper.mjs'

test('Codex 的 cwd 格式错误时仍导入后面的消息', t => {
  const env = makeEnv(), db = open(env.home)
  t.after(() => { db.close(); env.cleanup() })
  writeLines(codexPath(env.sourceHome, 'bad.jsonl'), [
    {type:'session_meta', payload:{cwd:{}}},
    {type:'event_msg', payload:{type:'item_completed', item:{id:'m', type:'UserMessage', content:[{type:'Text', text:'你好'}]}}}
  ])
  scan(db, env.sourceHome)
  assert.equal(db.prepare('SELECT text FROM items').get()?.text, '你好')
  assert.equal(db.prepare('SELECT project FROM threads').get().project, null)
})

test('第二条才出现定时任务标签时仍留在主列表', t => {
  const env = makeEnv(), db = open(env.home)
  t.after(() => { db.close(); env.cleanup() })
  const file = claudePath(env.sourceHome, 'p', 'main.jsonl')
  writeLines(file, [{type:'user', uuid:'a', message:{content:'<context>说明</context>'}}])
  scan(db, env.sourceHome)
  fs.appendFileSync(file, JSON.stringify({type:'user', uuid:'b', message:{content:'<scheduled-task>任务'}})+'\n')
  scan(db, env.sourceHome)
  assert.equal(db.prepare('SELECT origin FROM natives').get().origin, 'app')
})

const selectComparable = db =>
  db.prepare('SELECT native_key, kind, author, text, tool_output, ord FROM items ORDER BY ord').all().map(r => ({
    native_key: r.native_key,
    kind: r.kind,
    author: r.author,
    text: r.text,
    tool_output: r.tool_output,
    ord: r.ord,
  }))

test('半行写入 + 关库重开 + 补全后与一次写完一致，重复扫描条数不变', () => {
  const envFull = makeEnv('ai-hub-full-')
  const envSplit = makeEnv('ai-hub-split-')
  let dbFull
  let dbSplit
  try {
    const records = [
      {
        type: 'user',
        uuid: 'u1',
        promptId: 'p1',
        cwd: 'C:\\work\\half-line',
        timestamp: '2026-01-01T00:00:01.000Z',
        message: { role: 'user', content: '第一轮提问' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:00:02.000Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: '准备执行工具' },
            { type: 'tool_use', id: 'toolu_half', name: 'Bash', input: { command: 'echo ok' } },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        timestamp: '2026-01-01T00:00:03.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_half', content: '执行成功输出', is_error: false }],
        },
      },
      {
        type: 'assistant',
        uuid: 'a2',
        timestamp: '2026-01-01T00:00:04.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: '全部完成了' }] },
      },
    ]

    const jsonLines = records.map(r => JSON.stringify(r))
    writeFile(claudePath(envFull.sourceHome, 'p', 'sess.jsonl'), jsonLines.join('\n') + '\n')
    dbFull = open(envFull.home)
    scan(dbFull, envFull.sourceHome)
    const expected = selectComparable(dbFull)
    assert.equal(expected.length, 4)

    const splitFile = claudePath(envSplit.sourceHome, 'p', 'sess.jsonl')
    const line2 = jsonLines[2]
    const cutAt = Math.floor(line2.length / 2)
    writeFile(splitFile, `${jsonLines[0]}\n${jsonLines[1]}\n${line2.slice(0, cutAt)}`)

    dbSplit = open(envSplit.home)
    scan(dbSplit, envSplit.sourceHome)
    const midItems = selectComparable(dbSplit)
    assert.equal(midItems.length, 3)
    assert.equal(midItems[2].tool_output, null)

    dbSplit.close()
    dbSplit = null

    fs.appendFileSync(splitFile, `${line2.slice(cutAt)}\n${jsonLines[3]}\n`)
    dbSplit = open(envSplit.home)
    scan(dbSplit, envSplit.sourceHome)

    const afterSplit = selectComparable(dbSplit)
    assert.deepStrictEqual(afterSplit, expected)

    scan(dbSplit, envSplit.sourceHome)
    scan(dbSplit, envSplit.sourceHome)
    assert.deepStrictEqual(selectComparable(dbSplit), expected)
  } finally {
    dbFull?.close()
    dbSplit?.close()
    envFull.cleanup()
    envSplit.cleanup()
  }
})

test('文件重写成更短内容后重导并保留用户标题与置顶；删除后 natives.state=missing 且内容保留', () => {
  const env = makeEnv('ai-hub-rewrite-')
  let db
  try {
    const file = claudePath(env.sourceHome, 'proj-rw', 'sess-rw.jsonl')
    writeLines(file, [
      { type: 'user', uuid: 'u1', cwd: 'C:\\work\\rw', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '旧的第一条很长很长的消息内容用于撑大文件长度' } },
      { type: 'assistant', uuid: 'a1', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '旧的第二条回复同样比较长用于确保截断后文件更短' }] } },
      { type: 'user', uuid: 'u2', timestamp: '2026-01-01T00:00:03.000Z', message: { role: 'user', content: '旧的第三条消息内容' } },
      { type: 'assistant', uuid: 'a2', timestamp: '2026-01-01T00:00:04.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '旧的第四条消息内容' }] } },
    ])
    const originalSize = fs.statSync(file).size

    db = open(env.home)
    scan(db, env.sourceHome)

    const nativeBefore = db.prepare('SELECT * FROM natives').get()
    assert.equal(db.prepare('SELECT count(*) c FROM items WHERE thread_id=?').get(nativeBefore.thread_id).c, 4)

    db.prepare('UPDATE threads SET title=?, title_by_user=1, pinned=1 WHERE id=?').run('用户手动标题', nativeBefore.thread_id)

    writeLines(file, [
      { type: 'user', uuid: 'nu1', cwd: 'C:\\work\\rw', timestamp: '2026-01-02T00:00:01.000Z', message: { role: 'user', content: '新的短消息' } },
      { type: 'assistant', uuid: 'na1', timestamp: '2026-01-02T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '新的短回复' }] } },
      { type: 'custom-title', customTitle: '不该覆盖用户标题' },
    ])
    assert.ok(fs.statSync(file).size < originalSize)

    scan(db, env.sourceHome)

    const threadAfterRewrite = db.prepare('SELECT title, title_by_user, pinned FROM threads WHERE id=?').get(nativeBefore.thread_id)
    assert.equal(threadAfterRewrite.title, '用户手动标题')
    assert.equal(threadAfterRewrite.title_by_user, 1)
    assert.equal(threadAfterRewrite.pinned, 1)

    const itemsAfterRewrite = db.prepare('SELECT ord, author, text FROM items WHERE thread_id=? ORDER BY ord').all(nativeBefore.thread_id)
    assert.deepStrictEqual(
      itemsAfterRewrite.map(r => ({ ord: r.ord, author: r.author, text: r.text })),
      [
        { ord: 1, author: 'user', text: '新的短消息' },
        { ord: 2, author: 'claude', text: '新的短回复' },
      ]
    )

    fs.unlinkSync(file)
    scan(db, env.sourceHome)

    const nativeMissing = db.prepare('SELECT state FROM natives WHERE id=?').get(nativeBefore.id)
    assert.equal(nativeMissing.state, 'missing')
    const itemsAfterDelete = db.prepare('SELECT ord, author, text FROM items WHERE thread_id=? ORDER BY ord').all(nativeBefore.thread_id)
    assert.deepStrictEqual(
      itemsAfterDelete.map(r => ({ ord: r.ord, author: r.author, text: r.text })),
      [
        { ord: 1, author: 'user', text: '新的短消息' },
        { ord: 2, author: 'claude', text: '新的短回复' },
      ]
    )
  } finally {
    db?.close()
    env.cleanup()
  }
})

test('扫描前后原文件的内容和 mtime 均保持不变', () => {
  const env = makeEnv('ai-hub-readonly-')
  let db
  try {
    const files = [
      writeLines(claudePath(env.sourceHome, 'ro', 'c1.jsonl'), [
        { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: 'hello claude' } },
      ]),
      writeLines(codexPath(env.sourceHome, '2026', '01', '01', 'x1.jsonl'), [
        { type: 'session_meta', timestamp: '2026-01-01T00:00:00.000Z', payload: { cwd: 'C:\\work\\ro', source: 'cli' } },
        { type: 'event_msg', timestamp: '2026-01-01T00:00:01.000Z', payload: { type: 'item_completed', item: { id: 'm1', type: 'UserMessage', content: [{ type: 'Text', text: 'hello codex' }] } } },
      ]),
      writeLines(antigravityPath(env.sourceHome, 'ag-ro'), [
        { step_index: 0, type: 'USER_INPUT', source: 'USER', created_at: '2026-01-01T00:00:01.000Z', content: 'hello ag' },
      ]),
    ]

    const fixedTime = new Date('2025-06-15T12:34:56.000Z')
    const snapshots = files.map(file => {
      fs.utimesSync(file, fixedTime, fixedTime)
      return {
        file,
        content: fs.readFileSync(file),
        mtimeNs: fs.statSync(file, { bigint: true }).mtimeNs,
      }
    })

    db = open(env.home)
    scan(db, env.sourceHome)
    scan(db, env.sourceHome)

    assert.equal(db.prepare('SELECT count(*) c FROM items').get().c, 3)

    for (const snap of snapshots) {
      const afterContent = fs.readFileSync(snap.file)
      const afterMtimeNs = fs.statSync(snap.file, { bigint: true }).mtimeNs
      assert.equal(Buffer.compare(afterContent, snap.content), 0)
      assert.equal(afterMtimeNs, snap.mtimeNs)
    }
  } finally {
    db?.close()
    env.cleanup()
  }
})

test('单行 5 MB 的消息能完整导入', () => {
  const env = makeEnv('ai-hub-5mb-')
  let db
  try {
    const payloadText = `START_5MB_${'a'.repeat(5 * 1024 * 1024)}_END_5MB`
    const file = writeLines(claudePath(env.sourceHome, 'big', 'sess-5mb.jsonl'), [
      {
        type: 'user',
        uuid: 'u-5mb',
        cwd: 'C:\\work\\big',
        timestamp: '2026-01-01T00:00:01.000Z',
        message: { role: 'user', content: payloadText },
      },
    ])
    const fileSize = fs.statSync(file).size
    assert.ok(fileSize > 5 * 1024 * 1024)

    db = open(env.home)
    scan(db, env.sourceHome)

    const native = db.prepare('SELECT read_offset, cursor_state FROM natives').get()
    assert.equal(native.read_offset, fileSize)
    assert.equal(JSON.parse(native.cursor_state).errors, 0)

    const row = db.prepare('SELECT kind, author, text FROM items').get()
    assert.equal(row.kind, 'message')
    assert.equal(row.author, 'user')
    assert.equal(row.text.length, payloadText.length)
    assert.equal(row.text.slice(0, 10), 'START_5MB_')
    assert.equal(row.text.slice(-8), '_END_5MB')
  } finally {
    db?.close()
    env.cleanup()
  }
})

import { api } from '../server/http.mjs'
import { createServer } from 'node:http'
test('同一会话的两个来源文件只算一个会话', async () => {
  const env = makeEnv(), db = open(env.home)
  const app = api(db, null, env.home), server = createServer(app.handle)
  try {
    for (const id of ['a','b']) {
      writeLines(claudePath(env.sourceHome,'p',id+'.jsonl'), [{type:'user',uuid:id,timestamp:'2026-01-01T00:00:01.000Z',message:{role:'user',content:id}}])
    }
    scan(db,env.sourceHome)
    const [a,b] = db.prepare('SELECT thread_id FROM natives').all()
    db.exec('BEGIN; PRAGMA defer_foreign_keys=ON')
    db.prepare('UPDATE threads SET current_ref=NULL WHERE id=?').run(b.thread_id)
    db.prepare('UPDATE natives SET thread_id=? WHERE thread_id=?').run(a.thread_id,b.thread_id)
    db.prepare('UPDATE items SET thread_id=?,ord=2 WHERE thread_id=?').run(a.thread_id,b.thread_id)
    db.exec('COMMIT')
    let sorts=0
    const prepare=db.prepare.bind(db)
    db.prepare=sql=>{
      if(sql.includes('ORDER BY source'))sorts++
      return prepare(sql)
    }
    fs.appendFileSync(claudePath(env.sourceHome,'p','b.jsonl'),'{"type":"custom-title","customTitle":"改名"}\n')
    scan(db,env.sourceHome)
    assert.equal(sorts,0)
    await new Promise(ok => server.listen(0,'127.0.0.1',ok))
    const res = await fetch('http://127.0.0.1:'+server.address().port+'/api/state')
    const {sources} = await res.json()
    assert.equal(sources[0].files,2)
    assert.equal(sources[0].threads,1)
  } finally {
    await app.stop()
    server.close()
    server.closeAllConnections()
    db.close()
    env.cleanup()
  }
})

test('扫描后列表带父级，重复扫描不发事件', async () => {
  const env = makeEnv(), db = open(env.home)
  const app = api(db, null, env.home), server = createServer(app.handle)
  try {
    for (const id of ['a','b']) {
      writeLines(claudePath(env.sourceHome,'p',id+'.jsonl'), [{ type:'user', uuid:id, timestamp:'2026-01-01T00:00:01.000Z', message:{ role:'user', content:id } }])
      writeFile(env.sourceHome+'/.config/Claude/claude-code-sessions/x/y/local_'+id+'.json', JSON.stringify({ sessionId:id, cliSessionId:id, spawnedFrom:id==='b'?{sessionId:'a'}:null }))
    }
    scan(db,env.sourceHome)
    const seq = () => db.prepare('SELECT max(seq) n FROM events').get().n
    const before = seq()
    scan(db,env.sourceHome)
    assert.equal(seq(),before)
    await new Promise(ok => server.listen(0,'127.0.0.1',ok))
    const res = await fetch('http://127.0.0.1:'+server.address().port+'/api/threads')
    const {threads} = await res.json()
    assert.equal(threads.find(t=>t.nestId).nestId,threads.find(t=>!t.nestId).id)
  } finally {
    await app.stop()
    server.close()
    server.closeAllConnections()
    db.close()
    env.cleanup()
  }
})

test('转换规则升级后重导，消息编号不变', () => {
  const env = makeEnv('ai-hub-ids-')
  let db
  try {
    writeLines(claudePath(env.sourceHome,'p','ids.jsonl'), [{type:'user',uuid:'a',message:{content:'一'}},{type:'user',uuid:'b',message:{content:'二'}}])
    db = open(env.home)
    scan(db, env.sourceHome)
    const rows = () => db.prepare('SELECT id,text FROM items ORDER BY ord').all()
    const before = rows()
    assert.equal(before.length, 2)
    db.exec('UPDATE natives SET adapter_version=0')
    scan(db, env.sourceHome)
    assert.deepEqual(rows(), before)
  } finally {
    db?.close()
    env.cleanup()
  }
})
