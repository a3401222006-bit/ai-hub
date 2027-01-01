import test from 'node:test'
import assert from 'node:assert/strict'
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
  assert.match(btn.children[0].title,/今天用了 42 token/)
  assert.match(btn['aria-label'],/今天用了 42 token/)
})
