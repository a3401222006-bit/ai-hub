import test from 'node:test'
import assert from 'node:assert/strict'

globalThis.document={addEventListener(){}}
const {reading}=await import('../web/quota.js')

test('额度：同一窗口的其他池不能盖掉 GPT 主额度',()=>{
  const quotas=['extra/300m','codex/300m'].map((pool,i)=>({provider:'codex',pool,usedPct:i?85:10}))
  assert.equal(reading(quotas,'codex','300m').used,85)
})
