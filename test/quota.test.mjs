import test from 'node:test'
import assert from 'node:assert/strict'
import {Chat} from '../server/chat.mjs'
import {readers} from '../server/quota.mjs'
import {open,quotaInsert,LATEST_QUOTAS} from '../server/db.mjs'
import {latestQuota} from '../server/auto.mjs'
import {quotaHistory} from '../server/usage.mjs'
import {makeEnv} from './helper.mjs'

test('实时额度连续查询不重复写，同一毫秒不同提供方各留一条',async t=>{
  const env=makeEnv(),db=open(env.home),now=Date.now()
  t.after(()=>{db.close();env.cleanup()})
  const installed=['codex','claude']
  const chat={db,installed,members(){},cmd(){},emit(){},agents:{async refreshBalances(){}}}
  for(const id of installed)t.mock.method(readers,id,async()=>[['shared/300m',22,null]])
  let at=now
  t.mock.method(Date,'now',()=>at)
  await Chat.prototype.quotas.call(chat,installed)
  at+=3599999
  await Chat.prototype.quotas.call(chat,installed)
  assert.deepEqual(db.prepare('SELECT provider FROM quotas WHERE used_pct IS NOT NULL ORDER BY provider').all().map(r=>r.provider),['claude','codex'])
  assert.equal(chat.readAt.codex,at) // 数字没变，查询时间也要跟上
  at++
  await Chat.prototype.quotas.call(chat,installed)
  assert.equal(db.prepare('SELECT count(*) n FROM quotas WHERE used_pct IS NOT NULL').get().n,4)
})
import {NAME} from '../web/roster.js'

globalThis.document={addEventListener(){}}
const {reading,drawQuota}=await import('../web/quota.js')

test('升 Pro 后只看每周，重启、重读旧记录和过期都不会带回 5 小时窗口',async t=>{
  const env=makeEnv(),start=Date.now(),chat={db:open(env.home),installed:['codex'],members(){},cmd(){},emit(){},agents:{async refreshBalances(){}}}
  t.after(()=>{chat.db.close();env.cleanup()})
  let at=start,rows
  t.mock.method(Date,'now',()=>at)
  t.mock.method(readers,'codex',async()=>{if(!rows)throw Error('查询失败');return rows})
  const refresh=r=>{rows=r;return Chat.prototype.quotas.call(chat,['codex'])}
  const h=['codex/300m',95,start+1000],w=['codex/10080m',25,start+86400000]
  const current=()=>chat.db.prepare(LATEST_QUOTAS).all()
  function weekly(){
    assert.deepEqual(current().map(q=>q.pool),[w[0]])
    assert.equal(reading(current(),'codex','10080m').used,25)
    assert.equal(latestQuota(chat.db,'codex','300m'),undefined)
  }
  await refresh([h,w])
  const history=quotaHistory(chat.db,7)
  at+=500
  await refresh([w])
  weekly()
  assert.deepEqual(quotaHistory(chat.db,7),history)
  chat.db.close()
  chat.db=open(env.home)
  quotaInsert(chat.db).run('old','codex',h[0],96,h[2],start+200,'old')
  weekly()
  at+=1000
  weekly()
  t.mock.method(console,'error',()=>{})
  await refresh()
  weekly()
  await refresh([])
  weekly()
  at++
  await refresh([h,w])
  assert.equal(latestQuota(chat.db,'codex','300m').used_pct,95)
  assert.equal(current().length,2)
  await refresh([h])
  assert.equal(latestQuota(chat.db,'codex','10080m'),undefined)
  assert.deepEqual(current().map(q=>q.pool),[h[0]])
})

test('首次只查到一个窗口，另一个窗口从第一次真读数开始统计',async t=>{
  const env=makeEnv(),db=open(env.home),installed=['claude','antigravity']
  t.after(()=>{db.close();env.cleanup()})
  const chat={db,installed,members(){},cmd(){},emit(){},agents:{async refreshBalances(){}}}
  let at=Date.now(),window='300m'
  t.mock.method(Date,'now',()=>at)
  for(const [id,prefix] of [['claude','claude'],['antigravity','gemini']])
    t.mock.method(readers,id,async()=>[[prefix+'/'+window,20,null]])
  await Chat.prototype.quotas.call(chat,installed)
  at+=1000
  window='10080m'
  await Chat.prototype.quotas.call(chat,installed)
  for(const id of installed){
    assert.equal(latestQuota(db,id,'300m'),undefined)
    assert.equal(latestQuota(db,id,window).used_pct,20)
    assert.equal(quotaHistory(db,7).quotas.find(q=>q.provider===id&&q.pool.endsWith('/10080m')).since,at)
  }
})

test('额度：同一窗口的其他池不能盖掉 GPT 主额度',()=>{
  const quotas=['extra/300m','codex/300m'].map((pool,i)=>({provider:'codex',pool,usedPct:i?85:10}))
  assert.equal(reading(quotas,'codex','300m').used,85)
})

function quotaRoot(t){
  const node=()=>({
    children:[],style:{},classList:{add(){}},
    append(...items){this.children.push(...items)},
    replaceChildren(...items){this.children=items},
    setAttribute(k,v){this[k]=v},querySelector:node,contains:()=>false
  })
  document.createElement=document.createElementNS=node
  globalThis.ResizeObserver=class{observe(){}}
  t.after(()=>{delete document.createElement;delete document.createElementNS;delete globalThis.ResizeObserver})
  return node()
}

test('只有每周额度时，按钮显示每周余量，卡片不留 5 小时占位',t=>{
  const root=quotaRoot(t)
  drawQuota(root,[{provider:'codex',pool:'codex/10080m',usedPct:25}],70,['codex'])
  const [btn,pop]=root.children
  assert.match(btn['aria-label'],/剩余 75%/)
  const rows=pop.children[0].children.filter(r=>r.className==='q-row')
  assert.deepEqual(rows.map(r=>r.children[0].textContent),['每周'])
})

test('额度：没有价格时顶部提示说用了多少 token',t=>{
  NAME.dsh='DeepSeek'
  t.after(()=>{delete NAME.dsh})
  const root=quotaRoot(t),today={day:'2026-12-01',tokens:42,count:1,cost:0}
  drawQuota(root,[],70,['dsh'],{dsh:{unit:null,days:[today],month:today,unpriced:1}})
  const btn=root.children[0]
  assert.match(btn.children[0].title,/今日已用 42 token/)
  assert.match(btn['aria-label'],/今日已用 42 token/)
})
