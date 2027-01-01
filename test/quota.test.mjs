import test from 'node:test'
import assert from 'node:assert/strict'
import {Chat} from '../server/chat.mjs'
import {readers} from '../server/quota.mjs'
import {open} from '../server/db.mjs'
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
  assert.deepEqual(db.prepare('SELECT provider FROM quotas ORDER BY provider').all().map(r=>r.provider),['claude','codex'])
  assert.equal(chat.readAt.codex,at) // 数字没变，查询时间也要跟上
  at++
  await Chat.prototype.quotas.call(chat,installed)
  assert.equal(db.prepare('SELECT count(*) n FROM quotas').get().n,4)
})
import {NAME} from '../web/roster.js'

globalThis.document={addEventListener(){}}
const {reading,drawQuota}=await import('../web/quota.js')

test('额度：同一窗口的其他池不能盖掉 GPT 主额度',()=>{
  const quotas=['extra/300m','codex/300m'].map((pool,i)=>({provider:'codex',pool,usedPct:i?85:10}))
  assert.equal(reading(quotas,'codex','300m').used,85)
})

test('额度：没有价格时顶部提示说用了多少 token',t=>{
  const node=()=>({
    children:[],style:{},classList:{add(){}},
    append(...items){this.children.push(...items)},
    replaceChildren(...items){this.children=items},
    setAttribute(k,v){this[k]=v},querySelector:node,contains:()=>false
  })
  NAME.dsh='DeepSeek'
  t.after(()=>{delete NAME.dsh})
  document.createElement=document.createElementNS=node
  globalThis.ResizeObserver=class{observe(){}}
  t.after(()=>{delete document.createElement;delete document.createElementNS;delete globalThis.ResizeObserver})
  const root=node(),today={day:'2026-12-01',tokens:42,count:1,cost:0}
  drawQuota(root,[],70,['dsh'],{dsh:{unit:null,days:[today],month:today,unpriced:1}})
  const btn=root.children[0]
  assert.match(btn.children[0].title,/今日已用 42 token/)
  assert.match(btn['aria-label'],/今日已用 42 token/)
})
