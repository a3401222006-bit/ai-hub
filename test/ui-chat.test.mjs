import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')
function part(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + start.length)
  assert.ok(i >= 0 && j > i, start)
  return source.slice(i, j)
}
const noop = () => {}
const stub = new Proxy({}, {get: () => noop})
const fn = name => source.match(new RegExp('(?:async )?function ' + name + '\\([^]*?\\n}', 'm'))[0]
const tick = () => new Promise(resolve => setImmediate(resolve))

test('新群和已有群显示权限，不提供计划，自动确认不随主持人降档，只读设备不能切换', () => {
  const button = { dataset: {} }, S = { newChat: true }, settings = { defaultPermission: 'plan' }
  const ui = runInNewContext(part('const permissionModes =', 'const sureFull =') + fn('renderPermission') +
    '\n({ renderPermission, permissionModes })', { S, settings, $: () => button, tr: x => x, groupInfo: () => true,
    curProvider: () => 'antigravity', comparing: () => false, renderGoal: noop })
  ui.renderPermission()
  assert.equal(button.hidden, false)
  assert.equal(button.dataset.mode, 'read')
  assert.deepEqual(Array.from(ui.permissionModes(), x => x[0]), ['read', 'ask', 'auto', 'full'])
  S.newChat = false
  S.thread = { grp: {}, permission: 'auto' }
  S.run = { active: { provider: 'antigravity', permission: 'ask' } }
  ui.renderPermission()
  assert.equal(button.hidden, false)
  assert.equal(button.textContent, '自动确认')
  S.level = 'chat'
  ui.renderPermission()
  assert.equal(button.dataset.mode, 'read')
  assert.equal(button.disabled, true)
})

test('压缩不取输入框的图', () => {
  const call = runInNewContext(part('const syncContext =', '\n\n') + '\nsyncContext', {
    bindContext: opts => opts.squeeze, api:noop, el:noop, tr:noop, steps:{}, Event,
    send: (_,card) => card, draftKey: () => 'a'
  })
  const card = call.run()
  assert.equal(card.line.value, '/compact')
  assert.equal(card.draft.pics.length, 0)
})

function chat() {
  const m = {scrollTop:0, scrollHeight:1000, clientHeight:400, close:noop, replaceChildren:noop,
    querySelector:()=>null, getBoundingClientRect:()=>({top:10})}
  const S = {token:0,threads:[],items:[]}, views = new Map(), requests = [], win = new EventTarget()
  const ui = {S, views, $:()=>m, desktop:{}, memory:{confirmLeave:()=>true}, split:null,
    setUnread:noop, storeLocal:noop, decisions:stub, schedules:stub, saveDraft:noop,
    saveView:noop, leaveFlows:noop, dropHold:noop, silence:noop, newView:()=>({}),
    document:{body:{classList:stub}},liveEl:m,runFootEl:m,reviewEl:m,clearNext:noop,
    mount:noop,setErr:noop,renderList:noop,renderHead:noop,restoreDraft:noop,renderComposer:noop,
    renderPending:noop,todo:stub,loadRun:()=>new Promise(()=>{}),renderItems:noop,renderModels:noop,
    renderLive:noop,renderRunFoot:noop,markSeen:noop,latest:noop,setThread:noop,window:win,AbortController,
    api(url) { const r=Promise.withResolvers(); requests.push({url,...r}); return r.promise },
    stickEnd:()=>{m.scrollTop=600}, atEnd:()=>m.scrollTop >= 480, itemsVersion:0,itemsReady:-1,reloading:0}
  const code = [part('let endWatch, openingWatch;', 'function stickEnd('), fn('open'),
    part('let refreshSeq =', 'const draftKey =')].join('\n')
  const actions = runInNewContext(code + '\n({open,refresh,watchEnd,watch:()=>openingWatch})',ui)
  return { ...actions, m, S, views, requests, win }
}

test('首屏期间合并刷新，响应期间尊重滚动', async () => {
  const {open,refresh,requests,m,watch} = chat()
  const opening = open('a')
  await refresh()
  await refresh()
  assert.equal(requests.length,1)
  const data = {thread:{id:'a'}, items:[{ord:431}]}
  requests[0].resolve(data)
  await opening
  assert.equal(watch(),null)
  assert.equal(requests.length,2)
  assert.match(requests[1].url,/after=430$/)
  m.scrollTop = 90
  requests[1].resolve(data)
  await tick()
  assert.equal(m.scrollTop,90)
  const again = refresh()
  m.scrollTop = 600
  m.scrollHeight = 1100
  requests[2].resolve(data)
  await again
  assert.equal(m.scrollTop,1100)
})

test('用户操作清除打开时的跟底监听，旧监听不能清掉新的', () => {
  const {watchEnd,watch,win} = chat()
  const old = watchEnd(), current = watchEnd()
  old.abort()
  assert.equal(watch(),current)
  win.dispatchEvent(new Event('wheel'))
  assert.equal(watch(),null)
})

test('旧锚点缺页时补取，失败回底部', async () => {
  for (const found of [true,false]) {
    const {open,views,m,requests,S} = chat()
    views.set('a',{end:false,ord:13,offset:-20,y:100,items:[{ord:13}]})
    m.querySelector = selector => selector.includes('"13"') && S.items[0].ord===13
      ? {getBoundingClientRect:()=>({top:40})} : null
    const opening = open('a')
    requests[0].resolve({thread:{id:'a'},items:[{ord:800}],hasOlder:true})
    await tick()
    assert.match(requests[1].url,/around=13$/)
    if (found) requests[1].resolve({items:[{ord:13}],hasNewer:true,thread:{id:'a'}})
    else requests[1].reject(new Error('offline'))
    await opening
    assert.equal(m.scrollTop,found ? 150 : 600)
    assert.equal(S.items[0].ord,found ? 13 : 800)
  }
})

test('离开中间页保存首条可见消息的相对位置，并解除跟底', () => {
  const {m,S,views,watchEnd,watch} = chat()
  const stop = watchEnd()
  m.querySelectorAll = () => [0,1].map(i=>({dataset:{ord:30+i},
    getBoundingClientRect:()=>({top:i ? -15 : -200,bottom:i ? 100 : 5})}))
  Object.assign(S,{cur:'a',thread:{id:'a'},items:[{ord:30},{ord:31}],newer:true})
  const save = runInNewContext(fn('saveView')+';saveView',{
    endWatch:stop,S,views,view:{box:m},$:()=>m,atEnd:()=>true})
  save()
  assert.equal(watch(),null)
  assert.equal(views.get('a').ord,31)
  assert.equal(views.get('a').offset,-25)
  assert.equal(views.get('a').end,false)
})

test('左右互换按会话传图，文字没变时也能接回图片', () => {
  const S = {drafts:new Map([['a',{text:'abc',pics:[{id:'1'}]}]])}
  const ctx = {S,desktop:{},window:{},split:{id:'a'},readLocal:()=>'',dirty:new Set(),written:new Map()}
  const reread = runInNewContext(part('if (desktop.only) window.hubFlush', '\nsplit = desktop.only')+';rereadDraft',ctx)
  assert.equal(ctx.window.hubTakePics('b'),undefined)
  const pics = ctx.window.hubTakePics('a')
  assert.equal(pics[0].id,'1')
  assert.equal(S.drafts.get('a').pics.length,0)
  reread('a',pics)
  assert.equal(S.drafts.get('a').pics[0].id,'1')
  assert.equal(S.drafts.get('a').text,'abc')
})

function events(extra = {}) {
  const listeners = {}, es = {addEventListener:(name,f)=>{listeners[name]=f}}
  const ctx = {desktop:{stream:()=>es,on:noop},devices:null,updates:null,machines:null,away:null,
    compare:stub,board:stub,schedules:stub,reloadSettings:noop,syncInbox:noop,syncApprovals:noop,resuming:null,
    S:{token:1,cur:'a'},...extra}
  runInNewContext(fn('connect')+'\nconnect()',ctx)
  return (name, data) => listeners[name]({data:JSON.stringify(data)})
}

test('同步锁按打开次数隔离，迟到的旧请求不能解开新锁', async () => {
  const S = {token:1,cur:'a'}, calls = []
  const emit = events({S,loadRun(id){ const r=Promise.withResolvers(); calls.push({id,...r}); return r.promise }})
  const delta = () => emit('delta',{threadId:S.cur})
  delta(); delta()
  S.cur='b'; S.token++
  delta()
  calls[0].resolve()
  await tick()
  delta()
  assert.deepEqual(calls.map(c=>c.id),['a','b'])
  S.token++
  delta()
  assert.equal(calls.length,3)
})

test('连续增量一帧只更新当前块一次', () => {
  const block = {text:'a'}, rec = {}, frames = [], edits = []
  const S = {cur:'a', token:1,run:{active:{runId:'r',live:[block]}}}
  const ctx = {S,liveFrame:0,lv:{cache:new Map([['t0',rec]])},requestAnimationFrame:f=>frames.push(f),
    followEnd:()=>true,$:()=>({}),seenOf:()=>new Set(),readable:x=>x,setMd:(r,x)=>edits.push([r,x]),
    renderLive:()=>assert.fail('full render'),latest:()=>assert.fail('latest')}
  const scheduleLive = runInNewContext('let liveDirty=false, liveDelta=null;'+fn('scheduleLive')+';scheduleLive',ctx)
  const emit = events({S,scheduleLive})
  for (let at=1;at<=20;at++) emit('delta',{threadId:'a',runId:'r',i:0,at,text:'x'})
  assert.equal(frames.length,1)
  frames[0]()
  assert.deepEqual(edits,[[rec,'a'+'x'.repeat(20)]])
})

test('切换会话保留侧栏，离开聊天清空侧栏，派活只保留同一条的展开状态', async () => {
  const sessions = [], S = {token:0, flowId:'a', flowExpanded:new Set(['old'])}
  const ctx = {S, pageHead:noop, panel:{session:id=>sessions.push(id)},usage:stub,board:stub,
    decisions:stub,schedules:stub,memory:stub,compare:stub,away:null,cancelFlowRefresh:noop,
    $:()=>({removeAttribute:noop,focus:noop}),document:{},tr:x=>x,renderFlow:noop,api:async()=>({})}
  const {leaveFlows,openFlow} = runInNewContext(`let flowSeq=0, appliedFlow=0;
    ${fn('leaveFlows')} ${fn('openFlow')}
    function enterFlows(view,id){leaveFlows(); S.flowId=id; return true}
    ({leaveFlows,openFlow})`,ctx)
  leaveFlows(true)
  assert.deepEqual(sessions,[])
  S.flowId='a'
  await openFlow('a')
  assert.deepEqual(sessions,[null])
  assert.ok(S.flowExpanded.has('old'))
  await openFlow('b')
  assert.equal(S.flowExpanded.size,0)
})

test('向上翻页先登记旧答案，再绘制', async () => {
  const S = {cur:'a',token:1,items:[{ord:40}]}, calls = []
  const more = runInNewContext(fn('more')+';more',{S,itemsVersion:0,$:()=>({}),view:{cache:new Map()},
    pageFailures:new Set(),api:async()=>({items:[{ord:39}]}),keepPlace:()=>()=>true,
    decisions:{rememberAnswers:items=>calls.push(items[0].ord)},renderHead:noop,renderModels:noop,
    renderComposer:noop,renderItems:()=>calls.push('draw'),renderLive:noop,renderRunFoot:noop,latest:noop,setErr:assert.fail})
  await more('older')
  assert.deepEqual(calls,[39,'draw'])
})

test('启动、重连和会话更新的请求及列表绘制次数', async t => {
  const requests = [], pending = [], S = {threads:[]}
  let draws = 0
  const ctx = {S,settings:{sidebar:{}},special:'',listCache:new Map(),marks:new Map(),currentMarks:()=>new Map(),
    renderList:()=>draws++,renderRail:noop,lensMarks:noop,filterNow:noop,renderFilters:noop,renderWelcome:noop,
    visibleThread:()=>true,viewPrefs:()=>({}),api:async url=>{requests.push(url);return {threads:[{tags:[]}],compares:[]}}}
  const {loadThreads,syncSidebar} = runInNewContext(`let listVersion=0, comparisons, tagsAvailable, sidebarSnapshot='';
    ${fn('updateMarks')} ${fn('syncSidebar')} ${fn('loadThreads')}
    ({loadThreads,syncSidebar})`,ctx)
  const renderStatus = runInNewContext(fn('renderStatus')+';renderStatus',{S,api:ctx.api,
    $:()=>({replaceChildren:noop,children:[]}),setProjectNames:()=>false,setMembers:noop,
    refreshQuota:noop,board:stub,tr:assert.fail})
  const emit = events({S,lazyThreads:()=>pending.push(loadThreads()),lazyStatus:()=>pending.push(renderStatus())})
  await loadThreads()
  assert.equal(draws,1)
  t.diagnostic(`loadThreads renderList=${draws}`)
  syncSidebar()
  emit('open')
  await Promise.all(pending)
  assert.equal(requests.length,2)
  const count = prefix => requests.filter(url=>url.startsWith(prefix)).length
  assert.equal(count('/api/threads?'),1)
  assert.equal(count('/api/compares'),1)
  t.diagnostic(`startup threads=${count('/api/threads?')} compares=${count('/api/compares')}`)
  emit('thread.updated',{threadId:'b'})
  await Promise.all(pending)
  assert.equal(requests.length,4)
  assert.ok(!requests.includes('/api/state') && !requests.includes('/api/quotas'))
  t.diagnostic(`thread.updated state=${count('/api/state')} quotas=${count('/api/quotas')}`)
  emit('open')
  await Promise.all(pending)
  assert.equal(requests.length,6)
})

test('以前也说过的话，这次发的不会被当成已经显示', () => {
  const S = {items:[], run:null}
  const act = {startedAt:100000}
  const say = (text, createdAt, author='user') => ({kind:'message',author,text,createdAt})
  const seenOf = runInNewContext(part('let lv =', 'let liveDirty') + ';seenOf', {S, userMessage:x=>x, Map})
  S.items = [say('继续',5000), say('好的',6000,'codex')]
  assert.equal(seenOf(act).get('user\0继续'), undefined)
  assert.equal(seenOf(act).has('codex\0好的'), false)
  // 存进记录后才收起直播里的那句；有的时间只到秒，会比开始早一点
  S.items = [...S.items, say('继续\n',99200)]
  assert.equal(seenOf(act).get('user\0继续'), 1)
  S.items.push(say('继续',101000))
  assert.equal(seenOf(act).get('user\0继续'), 2)
  assert.equal(seenOf({startedAt:200000}).size, 0)
})
