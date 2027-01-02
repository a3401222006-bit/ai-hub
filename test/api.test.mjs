import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { open } from '../server/db.mjs'
import { mask } from '../server/mask.mjs'
import { makeEnv, writeLines, claudePath, codexPath, startApp, openSse } from './helper.mjs'

test('搜索：中文 2 字与 3 字可命中，含 " % * 的查询返回 200', async () => {
  const env = makeEnv('ai-hub-search-')
  let app
  try {
    writeLines(claudePath(env.sourceHome, 's', 'sess-search.jsonl'), [
      {
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-01-01T00:00:01.000Z',
        message: { role: 'user', content: '正在调试分布式数据库索引引擎' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:00:02.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: '折扣达到100%并且带有"引号"和*星号*' }] },
      },
      {
        type: 'user',
        uuid: 'u2',
        timestamp: '2026-01-01T00:00:03.000Z',
        message: { role: 'user', content: '普通英文消息 hello world' },
      },
      {
        type: 'user',
        uuid: 'u3',
        timestamp: '2026-01-01T00:00:04.000Z',
        message: { role: 'user', content: '😀'.repeat(31)+'甲摘要定位'+'乙'.repeat(135)+'😀' },
      },
    ])

    app = await startApp(env)

    const r2 = await app.req({ path: `/api/search?q=${encodeURIComponent('数据')}` })
    assert.equal(r2.status, 200)
    const d2 = r2.json()
    assert.equal(d2.results.length, 1)
    assert.match(d2.results[0].snippet, /数据/)
    const hit = await app.req({ path: '/api/search?q='+encodeURIComponent('摘要定位') })
    assert.equal(hit.json().results[0].snippet, '😀'.repeat(29)+'甲摘要定位'+'乙'.repeat(135))
    const phrase = '😀'.repeat(8)+'甲摘要定位'+'乙'.repeat(135)
    const long = await app.req({ path: '/api/search?q='+encodeURIComponent(phrase) })
    assert.ok(long.json().results[0].snippet.includes(phrase))

    const r3 = await app.req({ path: `/api/search?q=${encodeURIComponent('数据库')}` })
    assert.equal(r3.status, 200)
    const d3 = r3.json()
    assert.equal(d3.results.length, 1)
    assert.match(d3.results[0].snippet, /数据库/)

    const one = (await app.req({ path: `/api/search?thread=${d3.results[0].threadId}&q=${encodeURIComponent('数据库')}` })).json()
    assert.deepEqual(one.results.map(r => r.threadId), [d3.results[0].threadId])
    assert.equal(d3.results[0].hits, one.results.length)
    assert.equal((await app.req({ path: `/api/search?thread=nope&q=${encodeURIComponent('数据库')}` })).json().results.length, 0)

    const rPct = await app.req({ path: `/api/search?q=${encodeURIComponent('%')}` })
    assert.equal(rPct.status, 200)
    const dPct = rPct.json()
    assert.equal(dPct.results.length, 1)
    assert.match(dPct.results[0].snippet, /100%/)

    for (const q of ['"', '*', '" % *', '"%*', '"""']) {
      const res = await app.req({ path: `/api/search?q=${encodeURIComponent(q)}` })
      assert.equal(res.status, 200, `query ${q} should return 200`)
      assert.ok(Array.isArray(res.json().results))
    }
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('正文搜索先按群成员筛选再分页，短词和全文搜索都能看到第 51 个会话', async t => {
  const env = makeEnv(), app = await startApp(env), db = open(env.home)
  t.after(async () => { await app.close(); db.close(); env.cleanup() })
  const thread = db.prepare("INSERT INTO threads(id,machine,grp) VALUES(?,'m',?)")
  const native = db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES(?,?,?,'app',?,'m',1)")
  const item = db.prepare("INSERT INTO items(id,thread_id,ord,kind,author,text,created_at) VALUES(?,?,1,'message','user','搜索分页',?)")
  for (let i = 0; i <= 100; i++) {
    const id = String(i)
    thread.run(id, i === 0 ? JSON.stringify({ members: ['claude','codex'] }) : null)
    native.run(id, id, i > 0 && i <= 50 ? 'codex' : 'claude', id)
    db.prepare('UPDATE threads SET current_ref=? WHERE id=?').run(id, id)
    item.run(id, id, i > 50 ? 2 : i ? 1 : 0)
  }
  for (const q of ['搜索', '搜索分页']) {
    const get = async params => (await app.req({ path: '/api/search?mine=1&q=' + encodeURIComponent(q) + params })).json()
    const first = await get('&provider=codex')
    assert.deepEqual([first.results.length, first.next, first.rest], [50, 50, 50])
    const last = await get('&provider=codex&offset=' + first.next)
    assert.deepEqual(last.results.map(h => h.threadId), ['0'])
    assert.equal(last.next, null)
    const none = await get('&provider=antigravity')
    assert.deepEqual([none.results.length, none.rest], [0, 101])
  }
})

test('mask：遮住常见密钥但不误伤普通词，并经由 threads、items、search、full 全部验证', async () => {
  const fakeSk = 'sk-' + 'abcdefghijklmnopqrstuvwx'
  const fakeGhp = 'ghp_' + '1234567890abcdefghijklmnop'
  const fakeBearer = 'Bearer ' + 'AbCdEfGhIjKlMnOpQrStUvWx'
  const fakePem = '-----BEGIN ' + 'RSA PRIVATE KEY-----\nMIIEFAKEKEYDATA1234567890\n-----END ' + 'RSA PRIVATE KEY-----'

  assert.equal(mask(`key=${fakeSk}`), 'key=[已遮住]')
  assert.equal(mask(`tok=${fakeGhp}`), 'tok=[已遮住]')
  assert.equal(mask(`auth: ${fakeBearer}`), 'auth: [已遮住]')
  assert.equal(mask(`pem:\n${fakePem}\nend`), 'pem:\n[已遮住]\nend')
  assert.equal(mask('task-list'), 'task-list')
  assert.equal(mask('risk-assessment-plan-for-you'), 'risk-assessment-plan-for-you')

  const env = makeEnv('ai-hub-mask-')
  let app
  let db
  try {
    const longSecretOutput = `${fakePem}\n${'x'.repeat(4050)}\ntask-list ${fakeSk}`
    writeLines(claudePath(env.sourceHome, 'm', 'sess-mask.jsonl'), [
      { type: 'custom-title', customTitle: `标题含 ${fakeSk} 与 task-list` },
      {
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-01-01T00:00:01.000Z',
        message: {
          role: 'user',
          content: `掩码核对词 ${fakeGhp} 与 ${fakeBearer} 以及 risk-assessment-plan-for-you`,
        },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:00:02.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_secret', name: 'Read', input: { token: fakeSk, note: 'task-list' } }],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        timestamp: '2026-01-01T00:00:03.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_secret', content: longSecretOutput, is_error: false }],
        },
      },
    ])

    app = await startApp(env)

    // 1. threads 标题
    const threadsRes = await app.req({ path: '/api/threads' })
    assert.equal(threadsRes.status, 200)
    const { threads } = threadsRes.json()
    assert.equal(threads.length, 1)
    assert.ok(Object.hasOwn(threads[0], 'createdAt'))
    assert.equal(threads[0].title, '标题含 [已遮住] 与 task-list')
    assert.ok(!threadsRes.text.includes(fakeSk))

    // 2. items
    const itemsRes = await app.req({ path: `/api/threads/${threads[0].id}/items` })
    assert.equal(itemsRes.status, 200)
    const { items } = itemsRes.json()
    assert.equal(items.length, 2)
    assert.equal(items[0].text, '掩码核对词 [已遮住] 与 [已遮住] 以及 risk-assessment-plan-for-you')
    assert.ok(!itemsRes.text.includes(fakeGhp))
    assert.ok(!itemsRes.text.includes(fakeBearer))
    assert.ok(!itemsRes.text.includes(fakeSk))
    assert.ok(!itemsRes.text.includes('MIIEFAKEKEYDATA1234567890'))
    assert.ok(items[1].toolInput.includes('[已遮住]'))
    assert.ok(items[1].toolInput.includes('task-list'))
    assert.ok(items[1].toolOutput.includes('[已遮住]'))

    // 3. search
    const searchRes = await app.req({ path: `/api/search?q=${encodeURIComponent('掩码核对词')}` })
    assert.equal(searchRes.status, 200)
    const { results } = searchRes.json()
    assert.equal(results.length, 1)
    assert.equal(results[0].title, '标题含 [已遮住] 与 task-list')
    assert.equal(results[0].snippet, '掩码核对词 [已遮住] 与 [已遮住] 以及 risk-assessment-plan-for-you')
    assert.ok(!searchRes.text.includes(fakeGhp))
    assert.ok(!searchRes.text.includes(fakeBearer))
    assert.ok(!searchRes.text.includes(fakeSk))

    // 4. full
    const fullRes = await app.req({ path: `/api/items/${items[1].id}/full` })
    assert.equal(fullRes.status, 200)
    const fullBody = fullRes.json()
    assert.ok(fullBody.toolInput.includes('[已遮住]'))
    assert.ok(fullBody.toolInput.includes('task-list'))
    assert.ok(fullBody.toolOutput.includes('[已遮住]'))
    assert.ok(fullBody.toolOutput.includes('task-list'))
    assert.ok(!fullRes.text.includes(fakeSk))
    assert.ok(!fullRes.text.includes('MIIEFAKEKEYDATA1234567890'))
    assert.ok(!fullRes.text.includes('PRIVATE KEY'))

    // 库里存原文
    db = open(env.home)
    const rawTitle = db.prepare('SELECT title FROM threads WHERE id=?').get(threads[0].id).title
    assert.ok(rawTitle.includes(fakeSk))
  } finally {
    db?.close()
    await app?.close()
    env.cleanup()
  }
})

test('HTTP 安全：非法 Host / 缺少 x-ai-hub / 跨源 Origin 均 403，正常 PATCH 成功，路径穿越拿不到 package.json', async () => {
  const env = makeEnv('ai-hub-sec-')
  let app
  try {
    writeLines(claudePath(env.sourceHome, 'sec', 'sess-sec.jsonl'), [
      { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '初始标题内容' } },
    ])

    app = await startApp(env)
    const threads = (await app.req({ path: '/api/threads' })).json().threads
    const threadId = threads[0].id

    const badHost = await app.req({ path: '/api/state', headers: { Host: `evil.example:${app.port}` } })
    assert.equal(badHost.status, 403)

    const badPortHost = await app.req({ path: '/api/state', headers: { Host: '127.0.0.1:1' } })
    assert.equal(badPortHost.status, 403)

    const noHubHeader = await app.req({
      method: 'PATCH',
      path: `/api/threads/${threadId}`,
      body: { title: '不应成功' },
    })
    assert.equal(noHubHeader.status, 403)

    const crossOrigin = await app.req({
      method: 'PATCH',
      path: `/api/threads/${threadId}`,
      headers: { 'x-ai-hub': '1', Origin: 'http://evil.example' },
      body: { title: '不应成功' },
    })
    assert.equal(crossOrigin.status, 403)

    const okPatch = await app.req({
      method: 'PATCH',
      path: `/api/threads/${threadId}`,
      headers: { 'x-ai-hub': '1', Origin: `http://127.0.0.1:${app.port}` },
      body: { title: '修改后的标题', pinned: true },
    })
    assert.equal(okPatch.status, 200)
    const updated = okPatch.json()
    assert.equal(updated.id, threadId)
    assert.equal(updated.title, '修改后的标题')
    assert.equal(updated.pinned, true)

    const afterThreads = (await app.req({ path: '/api/threads' })).json().threads
    assert.equal(afterThreads[0].title, '修改后的标题')
    assert.equal(afterThreads[0].pinned, true)

    const batch = (action,ids=[threadId],headers={'x-ai-hub':'1'}) => app.req({
      path:'/api/threads/batch',method:'POST',headers,body:JSON.stringify({ids,action})
    })
    assert.equal((await batch('delete',[threadId],{})).status,403)
    assert.equal((await batch('delete',[threadId],{'x-ai-hub':'1',Origin:'http://evil.example'})).status,403)
    assert.equal((await batch('delete',[])).status,400)
    for(const op of ['unpin','pin','archive','unarchive']){
      const result=await batch(op)
      assert.equal(result.status,200,result.text)
      assert.deepEqual(result.json().done,[threadId])
      const row=(await app.req({path:'/api/threads?all=1'})).json().threads[0]
      assert.equal(row.pinned,op!=='unpin')
      assert.equal(row.archived,op==='archive')
    }
    const removed=(await batch('delete',[threadId,threadId,'missing'])).json()
    assert.deepEqual(removed.done,[threadId])
    assert.deepEqual(removed.skipped,[{id:'missing',reason:'not_found'}])
    const list=async path=>(await app.req({path})).json()
    assert.equal((await list('/api/threads?all=1')).threads.length,0)
    assert.equal((await list('/api/threads?mine=1&trash=1')).threads[0].id,threadId)
    assert.equal((await list('/api/search?q=hello')).results.length,0)
    assert.equal((await list('/api/threads/'+threadId+'/items')).thread.id,threadId)
    assert.deepEqual((await batch('restore')).json().done,[threadId])
    assert.equal((await list('/api/threads')).threads[0].id,threadId)

    for (const travPath of ['/..%2fpackage.json', '/%2e%2e/package.json']) {
      const res = await app.req({ path: travPath })
      assert.equal(res.status, 404, `${travPath} should be rejected`)
      assert.ok(!res.text.includes('"engines"'))
      assert.ok(!res.text.includes('"ai-hub"'))
    }
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('SSE：恢复旧备份后，超前的游标要重新同步并收到下一次改名', async t => {
  const env = makeEnv('ai-hub-sse-restore-')
  writeLines(claudePath(env.sourceHome,'sse','restore.jsonl'), [
    {type:'user',uuid:'u',message:{role:'user',content:'恢复前'}}
  ])
  const app = await startApp(env)
  t.after(async () => { await app.close(); env.cleanup() })
  const seq = (await app.req({path:'/api/state'})).json().seq
  const thread = (await app.req({path:'/api/threads'})).json().threads[0]
  const sse = await openSse(app.port,{headers:{'Last-Event-ID':String(seq+10)}})
  try {
    assert.equal((await sse.nextEvent(e=>e.event!=='progress')).event,'resync')
    await app.req({method:'PATCH',path:'/api/threads/'+thread.id,headers:{'x-ai-hub':'1'},body:{title:'恢复后'}})
    const update = await sse.nextEvent(e=>e.event==='thread.updated')
    assert.equal(JSON.parse(update.data).threadId,thread.id)
  } finally {
    sse.close()
  }
})

test('SSE：带 Last-Event-ID 补发后续事件；调大 meta.events_pruned_to 后旧游标收到 resync', async () => {
  const env = makeEnv('ai-hub-sse-')
  let app
  let db
  let sse1
  let sse2
  try {
    writeLines(claudePath(env.sourceHome, 'sse', 'sess-sse.jsonl'), [
      { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: 'SSE测试会话' } },
    ])

    app = await startApp(env)
    const baseSeq = (await app.req({ path: '/api/state' })).json().seq
    const threadId = (await app.req({ path: '/api/threads' })).json().threads[0].id

    const p1 = await app.req({
      method: 'PATCH',
      path: `/api/threads/${threadId}`,
      headers: { 'x-ai-hub': '1' },
      body: { pinned: true },
    })
    assert.equal(p1.status, 200)

    const p2 = await app.req({
      method: 'PATCH',
      path: `/api/threads/${threadId}`,
      headers: { 'x-ai-hub': '1' },
      body: { title: 'SSE新标题' },
    })
    assert.equal(p2.status, 200)

    const afterSeq = (await app.req({ path: '/api/state' })).json().seq
    assert.equal(afterSeq, baseSeq + 2)

    sse1 = await openSse(app.port, { headers: { 'Last-Event-ID': String(baseSeq) } })
    const ev1 = await sse1.nextEvent(e => e.event !== 'progress')
    const ev2 = await sse1.nextEvent(e => e.event !== 'progress')
    assert.equal(ev1.event, 'thread.updated')
    assert.equal(Number(ev1.id), baseSeq + 1)
    assert.deepStrictEqual(JSON.parse(ev1.data), { threadId })
    assert.equal(ev2.event, 'thread.updated')
    assert.equal(Number(ev2.id), baseSeq + 2)
    assert.deepStrictEqual(JSON.parse(ev2.data), { threadId })
    sse1.close()
    sse1 = null

    db = open(env.home)
    db.prepare("UPDATE meta SET value=? WHERE key='events_pruned_to'").run(String(afterSeq + 10))
    db.close()
    db = null

    sse2 = await openSse(app.port, { headers: { 'Last-Event-ID': String(baseSeq) } })
    const resync = await sse2.nextEvent(e => e.event !== 'progress')
    assert.equal(resync.event, 'resync')
    assert.deepStrictEqual(JSON.parse(resync.data), {})
    sse2.close()
    sse2 = null
  } finally {
    sse1?.close()
    sse2?.close()
    db?.close()
    await app?.close()
    env.cleanup()
  }
})

test('超过 4000 字的 Claude 工具输出：items 截断，/full 取回全文，删原文件后 /full 返回 410', async () => {
  const env = makeEnv('ai-hub-fullout-')
  let app
  try {
    const longOutput = `PREFIX_${'0123456789'.repeat(450)}_SUFFIX`
    assert.equal(longOutput.length, 4514)

    const file = writeLines(claudePath(env.sourceHome, 'long', 'sess-long.jsonl'), [
      { type: 'user', uuid: 'u1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '看长输出' } },
      {
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:00:02.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_long', name: 'Bash', input: { command: 'cat big.log' } }],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        timestamp: '2026-01-01T00:00:03.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_long', content: longOutput, is_error: false }],
        },
      },
    ])

    app = await startApp(env)
    const threadId = (await app.req({ path: '/api/threads' })).json().threads[0].id
    const { items } = (await app.req({ path: `/api/threads/${threadId}/items` })).json()
    const toolItem = items.find(i => i.kind === 'tool')
    assert.ok(toolItem)
    assert.equal(toolItem.truncated, true)
    assert.equal(toolItem.toolOutput.length, 4000)
    assert.equal(toolItem.toolOutput, longOutput.slice(0, 4000))

    const fullRes = await app.req({ path: `/api/items/${toolItem.id}/full` })
    assert.equal(fullRes.status, 200)
    const fullData = fullRes.json()
    assert.equal(fullData.toolOutput.length, longOutput.length)
    assert.equal(fullData.toolOutput, longOutput)
    assert.equal(fullData.toolInput, '{"command":"cat big.log"}')

    fs.unlinkSync(file)
    const goneRes = await app.req({ path: `/api/items/${toolItem.id}/full` })
    assert.equal(goneRes.status, 410)
  } finally {
    await app?.close()
    env.cleanup()
  }
})

test('工具截图按顺序取，全文不塞图，通知不算提问', async t => {
  const env = makeEnv()
  const image = media_type => ({type:'image',source:{type:'base64',media_type,data:'YWJj'}})
  writeLines(claudePath(env.sourceHome,'pics','pics.jsonl'), [
    {type:'user',uuid:'u',message:{content:'看图'}},
    {type:'assistant',uuid:'a',message:{content:[{type:'tool_use',name:'Read',id:'r',input:{}}]}},
    {type:'user',uuid:'b',message:{content:[{type:'tool_result',tool_use_id:'r',content:[{type:'text',text:'x'.repeat(5000)},image('image/png'),image('image/jpeg'),image('image/svg+xml')]}]}},
    {type:'user',uuid:'c',origin:{kind:'task-notification'},message:{content:'提醒'}},
    {type:'assistant',uuid:'d',message:{model:'<synthetic>',content:[{type:'text',text:'No response requested.'}]}}
  ])
  writeLines(codexPath(env.sourceHome,'2026','01','01','rollout-2026-01-01T00-00-00-00000000-0000-4000-8000-000000000001.jsonl'),[
    {type:'session_meta',payload:{id:'00000000-0000-4000-8000-000000000001'}},
    {type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',text:'看图',id:'m'}}},
    {type:'event_msg',payload:{type:'item_completed',item:{type:'McpToolCall',id:'r',tool:'截屏',result:'失败',status:'failed'}}},
    {type:'response_item',payload:{type:'custom_tool_call_output',call_id:'r',output:[{type:'input_image',image_url:'data:image/png;base64,YWJj'}]}}
  ])
  const app = await startApp(env)
  t.after(async () => { await app.close(); env.cleanup() })
  const threads = (await app.req({path:'/api/threads'})).json().threads
  assert.equal(threads.length,2)
  for (const thread of threads) {
    const {items} = (await app.req({path:'/api/threads/'+thread.id+'/items'})).json()
    const tool = items.find(i=>i.toolOutput?.startsWith('[')), path='/api/items/'+tool.id
    assert.equal((await app.req({path:path+'/image?n=0'})).status,200)
    assert.ok(!(await app.req({path:path+'/full'})).text.includes('YWJj'))
    const mcp = items.find(i=>i.toolName==='McpToolCall')
    if (mcp) assert.deepEqual([mcp.toolStatus,mcp.toolOutput],['failed','失败'])
    if (tool.toolName==='Read') {
      assert.equal(items.length,3)
      assert.equal(items.at(-1).kind,'notice')
      assert.ok(tool.toolOutput.startsWith('['+Array(3).fill('{"type":"image"}').join(',')))
      for (const n of [1,2,3]) assert.equal((await app.req({path:path+'/image?n='+n})).status,n===1?200:404)
    }
  }
})
