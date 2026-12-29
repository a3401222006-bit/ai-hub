import test from 'node:test'
import assert from 'node:assert/strict'
import {compact,modelName,ticks,linePath,midnights,dayName,spanName,axisLabels} from '../web/usage-fmt.js'

test('小数字留全，大数字用万和亿',()=>{
  assert.equal(compact(1234),'1,234')
  assert.equal(compact(8200000),'820 万')
  assert.equal(compact(123000000),'1.2 亿')
})
test('模型名和审批',()=>{
  assert.equal(modelName('gpt-6.2-sol'),'GPT-6.2 Sol')
  assert.equal(modelName('claude-opus-5-6'),'Claude Opus 5.6')
  assert.equal(modelName('claude-haiku-4-5-20251001'),'Claude Haiku 4.5 20251001')
  assert.equal(modelName('gemini-4-neon-high'),'Gemini 4 Neon High')
  assert.equal(modelName('codex-auto-review'),'自动审批')
  assert.ok(modelName(null))
})
test('刻度等距，空图也能画',()=>{
  for(const n of [0,1,17,299,34500000]){
    const grid=ticks(n)
    assert.ok(grid.at(-1)>=n&&grid[1]>0)
    grid.forEach((v,i)=>assert.equal(v,i*grid[1]))
  }
})
test('每段额度各起一笔',()=>{
  const point=(at,usedPct)=>({at,usedPct})
  assert.equal(linePath([[point(0,10),point(5,90)],[point(10,2)]],0,10),'M0.00 90L150.00 10M300.00 98L300.00 98')
  assert.equal(linePath([],0,10),'')
  const marks=midnights(+new Date(2026,11,29,12),+new Date(2027,0,2,12))
  assert.deepEqual(marks.map(m=>[m.x,m.label]),[[12.5,'12/30'],[37.5,'31'],[62.5,'1/1'],[87.5,'2']])
})
test('日期说人话',()=>{
  const now=new Date(2026,11,27,3)
  assert.equal(dayName('2026-12-27',now),'12月27日 今天')
  assert.equal(dayName('2026-12-26',now),'12月26日 昨天')
  assert.equal(dayName('2026-12-21',now),'12月21日 周一')
  assert.equal(dayName('2025-12-31',now),'2025年12月31日 周三')
})

test('各时间段的栏名和横轴：小时、天、周、月，最后一栏一定有名字',()=>{
  const day=i=>+new Date(2026,11,24+i),seven=Array.from({length:7},(_,i)=>day(i))
  assert.equal(axisLabels('day',seven)[0],'12/24 周四')
  assert.equal(spanName('week',day(0),day(7)),'12/24 – 12/30')
  assert.equal(spanName('month',+new Date(2026,11),+new Date(2027,0)),'2026年12月')
  assert.equal(spanName('hour',day(0),day(0)+3600000),'00:00 – 01:00')
  const month=axisLabels('day',Array.from({length:30},(_,i)=>day(i)))
  assert.equal(month.filter(Boolean).length,6)
  assert.ok(month.at(-1))
  assert.equal(axisLabels('month',Array.from({length:12},(_,i)=>+new Date(2026,i))).join(),'1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月')
})
