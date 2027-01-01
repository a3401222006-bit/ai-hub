import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {open,quotaInsert} from '../server/db.mjs'
import {scan,chunks} from '../server/importer.mjs'
import {backfill,summarize,quotaHistory} from '../server/usage.mjs'
import {makeEnv,writeLines,claudePath,codexPath,antigravityPath,startApp} from './helper.mjs'

function setup(t){
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  return {...env,db,run:()=>scan(db,env.sourceHome),rows:()=>db.prepare('SELECT * FROM usage ORDER BY key').all()}
}
const now=+new Date(2026,10,9,12)
const assistant=(id,out=3,at=now)=>({timestamp:new Date(at).toISOString(),type:'assistant',uuid:id+out,
  message:{id,model:'claude-test',content:[{type:'text',text:'好'}],usage:{
    input_tokens:4,cache_creation_input_tokens:2,cache_read_input_tokens:20,output_tokens:out}}})
const event=(type,payload)=>({type,payload,timestamp:new Date(now).toISOString()})
const usage={input_tokens:50,cached_input_tokens:10,output_tokens:6,reasoning_output_tokens:3}
const old=event('event_msg',{type:'token_count',info:{last_token_usage:usage,total_token_usage:{total_tokens:600}}})
const modern=id=>event('token_usage_record',{response_id:id,usage})
const context=event('turn_context',{model:'gpt-6.2-sol',effort:'high'})

test('不同提供方的响应编号相同也各算一次',t=>{
  const {db,sourceHome,run}=setup(t)
  writeLines(claudePath(sourceHome,'p','a.jsonl'),[assistant('same')])
  writeLines(codexPath(sourceHome,'c.jsonl'),[context,modern('same')])
  run()
  assert.equal(summarize(db,1,'all',now).totals.replies,2)
})

test('三家各算各的，重复行只留较大值，旧读数遇到新格式会让位',t=>{
  const {db,sourceHome,run,rows}=setup(t)
  writeLines(claudePath(sourceHome,'p','a.jsonl'),[assistant('c'),assistant('c',5),assistant('c',1),
    {...assistant('fake'),message:{...assistant('fake').message,model:'<synthetic>'}}])
  const file=writeLines(codexPath(sourceHome,'c.jsonl'),[context,old,old])
  writeLines(antigravityPath(sourceHome,'g'),[{type:'PLANNER_RESPONSE',step_index:1,created_at:new Date(now).toISOString(),
    model:'gemini',usage:{input_tokens:9,cache_read_tokens:2,output_tokens:4}}])
  run()
  assert.equal(rows().length,3)
  assert.deepEqual(summarize(db,1,'all',now).totals,{new:55,cache:32,out:15,replies:3})
  fs.appendFileSync(file,JSON.stringify(modern('response'))+'\n'+JSON.stringify(old)+'\n')
  run()
  assert.equal(rows().length,3)
  const r=rows().find(r=>r.key==='response')
  assert.deepEqual([r.model,r.effort,r.tok_new,r.tok_cache,r.tok_out],['gpt-6.2-sol','high',40,10,6])
  assert.equal(summarize(db,7,'all',now).days.length,7)
})

test('子 Agent 跳过父历史，沿父会话找项目，分叉先去重再分来源',t=>{
  const {db,sourceHome,run,rows}=setup(t)
  writeLines(codexPath(sourceHome,'parent.jsonl'),[event('session_meta',{cwd:'C:\\work\\demo'}),modern('forked')])
  writeLines(codexPath(sourceHome,'branch.jsonl'),[event('session_meta',{cwd:'D:\\work\\demo'}),modern('forked'),modern('unique')])
  writeLines(codexPath(sourceHome,'child.jsonl'),[
    event('session_meta',{source:'subagent',parent_thread_id:'parent',subagent_history_start_ordinal:4}),
    event('session_meta',{cwd:'bad'}),modern('copied'),old,context,modern('child')])
  run()
  db.exec("UPDATE threads SET created_at=CASE WHEN id=(SELECT thread_id FROM natives WHERE native_id='parent') THEN 1 ELSE 2 END; UPDATE natives SET origin='compare' WHERE native_id='parent'; UPDATE natives SET origin='scheduled' WHERE native_id='branch'")
  assert.equal(rows().length,4)
  const me=summarize(db,1,'me',now),ai=summarize(db,1,'ai',now)
  assert.equal(me.totals.replies,1)
  assert.equal(ai.totals.replies,2)
  assert.equal(me.projects[0].name,'demo')
  assert.equal(ai.projects.find(p=>p.path===me.projects[0].path).byProvider.codex.replies,1)
  assert.equal(summarize(db,1,'all',now).projects.length,2)
})

test('半行等换行，坏行跳过，追加、截短、换文件头和文件消失',t=>{
  const {sourceHome,run,rows,db}=setup(t)
  const f=writeLines(claudePath(sourceHome,'p','x.jsonl'),[assistant('first'),'{"usage":'])
  const end=fs.statSync(f).size
  fs.appendFileSync(f,JSON.stringify(assistant('next')))
  run()
  assert.equal(db.prepare('SELECT usage_offset FROM natives').get().usage_offset,end)
  fs.appendFileSync(f,'\n')
  run()
  assert.equal(rows().length,2)
  fs.truncateSync(f,end)
  run()
  assert.equal(rows().length,1)
  writeLines(f,[assistant('changed'),assistant('more')])
  run()
  assert.deepEqual(rows().map(r=>r.key),['changed','more'])
  fs.unlinkSync(f)
  run()
  assert.equal(rows().length,2)
})

test('9 升 10 保留消息和轮次，中断后从上次落盘的位置接着补',t=>{
  const env=makeEnv()
  let db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  for(const id of ['a','b']){
    writeLines(claudePath(env.sourceHome,'p',id+'.jsonl'),[
      {type:'user',uuid:id,promptId:id,timestamp:now,message:{content:'你好'}},assistant(id)])
  }
  scan(db,env.sourceHome)
  const original=()=>['items','turns'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY id').all())
  const before=original()
  assert.equal(before[1].length,2)
  db.exec('DROP TABLE usage; ALTER TABLE natives DROP COLUMN usage_state; ALTER TABLE natives DROP COLUMN usage_offset; PRAGMA user_version=9')
  db.close()
  db=open(env.home)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
  assert.equal(backfill(db,chunks,0),true)
  assert.equal(db.prepare('SELECT count(*) n FROM usage').get().n,1)
  db.close()
  db=open(env.home)
  scan(db,env.sourceHome)
  assert.equal(db.prepare('SELECT count(*) n FROM usage').get().n,2)
  assert.deepEqual(original(),before)
})

test('本机零点两边分属今天和昨天，每一段按自己的栏分，一年可以挑哪一年',t=>{
  const {db,sourceHome,run}=setup(t)
  const zero=+new Date(2026,10,9)
  writeLines(claudePath(sourceHome,'p','x.jsonl'),[assistant('prev',2,zero-1),assistant('today',5,zero),assistant('far',1,+new Date(2026,0,1)),
    assistant('early',7,+new Date(2026,10,8,8)),assistant('old',9,+new Date(2025,2,3,15,20)),assistant('oldest',1,+new Date(2024,11,1))])
  run()
  const r=summarize(db,1,'all',now)
  assert.equal(r.days[0].day,'2026-11-09')
  assert.equal(r.totals.out,5)
  assert.equal(r.prev.out,7) // 昨天只算到同一时刻
  assert.equal(r.unit,'hour')
  assert.equal(r.days[0].claude.out,5)
  const outs=(days,year)=>{const r=summarize(db,days,'all',now,year);assert.equal(r.days.reduce((n,d)=>n+d.claude.out,0),r.totals.out);return r}
  const week=outs(90)
  assert.deepEqual([week.unit,week.days.length,week.days.at(-1).day,week.days.at(-1).claude.out],['week',13,'2026-11-03',14])
  assert.equal(outs(30).days.length,30)
  const y=outs(365)
  assert.deepEqual([y.unit,y.days.length,y.year,y.years,y.days[0].claude.out,y.days.filter(d=>d.day.startsWith('2026-11')).reduce((n,d)=>n+d.claude.out,0)],['year',365,2026,[2026,2025,2024],1,14])
  assert.equal(y.prev.out,9)
  assert.equal(outs(365,2025).prev,null) // 2024 年只有尾巴，不拿来比
  assert.equal(outs(365,2025).days.find(d=>d.day==='2025-03-03').claude.out,9) // 记录不在零点也要落进栏里
})

test('切换夏令时后，昨天也只算到本地同一时刻',t=>{
  const zone=process.env.TZ
  process.env.TZ='Europe/London'
  t.after(()=>{if(zone==null)delete process.env.TZ;else process.env.TZ=zone})
  const {db,sourceHome,run}=setup(t)
  writeLines(claudePath(sourceHome,'p','dst.jsonl'),[
    assistant('first',1,+new Date(2026,0,1)),assistant('before',2,+new Date(2026,2,28,11,30)),
    assistant('after',3,+new Date(2026,9,24,12,30))])
  run()
  const yesterday=month=>summarize(db,1,'all',+new Date(2026,month,month===2?29:25,12)).prev.out
  assert.deepEqual([yesterday(2),yesterday(9)],[2,0])
})

test('额度跨重置和长空档断开，同一池最多两百点并保留峰值',t=>{
  const {db}=setup(t)
  const put=db.prepare('INSERT INTO quotas VALUES(?,?,?,?,?,?,?)')
  const point=(i,reset,pct)=>put.run(String(i),'codex','codex/10080m',pct,reset,now+i*60000,String(i))
  for(let i=-500;i<-200;i++)point(i,now+i%2*3000,i===-410?100:20) // 重置时间差几秒，不算换了窗口
  point(-190,now+7*86400000,10)
  point(1300,now+7*86400000,40)
  const {segments,since}=quotaHistory(db,7,now+1300*60000).quotas[0]
  assert.equal(since,now-500*60000)
  assert.equal(segments.length,4) // 从 100 掉回 20 也算重置
  assert.ok(segments.flat().length<=200)
  assert.equal(Math.max(...segments.flat().map(r=>r.usedPct)),100)
})

test('接口校验和缓存更新',async t=>{
  const env=makeEnv()
  const f=writeLines(claudePath(env.sourceHome,'p','main.jsonl'),[assistant('a',1,Date.now())])
  const app=await startApp(env,{timeoutMs:30000,cli:{claude:[]}})
  t.after(async()=>{await app.close();env.cleanup()})
  const get=path=>app.req({path:'/api/usage'+path})
  for(const suffix of ['?days=2','?days=0','?days=7&year=2026','?days=365&year=abc','?days=','?who=you','?days=7&days=1','/quota?days=1','/quota?who=all'])
    assert.equal((await get(suffix)).status,400)
  const res=await get('?days=7&who=me')
  assert.equal(res.status,200)
  assert.equal(res.json().totals.replies,1)
  assert.deepEqual(res.json().backfill,{done:1,total:1})
  assert.equal((await get('?days=365&year='+new Date().getFullYear())).json().totals.replies,1)
  fs.appendFileSync(f,JSON.stringify(assistant('b',1,Date.now()))+'\n')
  const db=open(env.home)
  try{scan(db,env.sourceHome)}finally{db.close()}
  assert.equal((await get('?days=7&who=me')).json().totals.replies,2)
  const db2=open(env.home)
  try{db2.exec("UPDATE natives SET cwd='C:\\换了\\新项目'")}finally{db2.close()}
  assert.equal((await get('?days=7&who=me')).json().projects[0].name,'新项目')
  assert.equal((await get('/quota?days=30')).status,200)
})

test('格式怪的行跳过，不清掉已有读数，后面的照常算',t=>{
  const {sourceHome,run,rows}=setup(t)
  const f=writeLines(codexPath(sourceHome,'odd.jsonl'),[event('session_meta',{}),old])
  run()
  assert.equal(rows().length,1)
  const lines=[event('token_usage_record',{response_id:'bad-model',model:{},usage}),
    event('token_usage_record',{response_id:'empty',usage:{}}),
    event('token_usage_record',{response_id:'minus',usage:{input_tokens:-1,cached_input_tokens:50,output_tokens:1}}),
    {...modern('ancient'),timestamp:-8e15},{...modern('far'),timestamp:9e15},
    {...modern('strange'),timestamp:{toString:null}},event('turn_context',{model:{a:1}}),null,7]
  fs.appendFileSync(f,lines.map(x=>JSON.stringify(x)).join('\n')+'\n')
  run()
  assert.deepEqual(rows().map(r=>r.key),['odd:600'])
  fs.appendFileSync(f,JSON.stringify(modern('good'))+'\n')
  run()
  assert.deepEqual(rows().map(r=>[r.key,r.model]),[['good',null]])
})
test('旧记录还没补完时文件被换短，也从头读',t=>{
  const {db,sourceHome,run,rows}=setup(t)
  const first=assistant('head'),f=writeLines(claudePath(sourceHome,'p','cut.jsonl'),[first,...Array.from({length:20},(_,i)=>assistant('old'+i))])
  run()
  // 装作只补到一半：偏移比换短后的文件还小
  const half=Buffer.byteLength(JSON.stringify(first)+'\n')
  db.prepare("UPDATE natives SET usage_offset=?").run(half)
  writeLines(f,[first,assistant('new1'),assistant('new2')])
  run()
  assert.deepEqual(rows().map(r=>r.key),['head','new1','new2'])
})

test('首行不变，等长改写和截短后写得更长都清掉旧用量',t=>{
  const {db,sourceHome,run,rows}=setup(t)
  const head=assistant('head'),file=writeLines(claudePath(sourceHome,'p','same.jsonl'),[head,assistant('old')])
  run()
  const size=fs.statSync(file).size
  writeLines(file,[head,assistant('new')])
  fs.utimesSync(file,now/1000,now/1000)
  assert.equal(fs.statSync(file).size,size)
  run()
  assert.deepEqual(rows().map(r=>r.key),['head','new'])
  writeLines(file,[head])
  run()
  fs.appendFileSync(file,JSON.stringify(assistant('replacement'))+'\n')
  run()
  assert.deepEqual(rows().map(r=>r.key),['head','replacement'])
  assert.equal(db.prepare('SELECT usage_offset FROM natives').get().usage_offset,fs.statSync(file).size)
})

test('额度按家和池去重，导入和实时查询交替时每小时仍留一点',t=>{
  const {db,sourceHome,run}=setup(t)
  const point=min=>({...old,timestamp:new Date(now+min*60000).toISOString(),
    payload:{...old.payload,rate_limits:{primary:{window_minutes:300,used_percent:20,resets_at:123}}}})
  writeLines(codexPath(sourceHome,'q.jsonl'),[0,59,60,119,120,179,180].map(point))
  run()
  const insert=quotaInsert(db)
  function live(min,used=20,reset=123000,provider='codex',pool='codex/300m'){
    const key='live'+min
    return insert.run(key,provider,pool,used,reset,now+min*60000,key).changes
  }
  assert.equal(live(181),0)
  assert.equal(live(182,21),1)
  assert.equal(live(183,21,124000),1)
  assert.equal(live(184,21,124000,'other'),1)
  assert.equal(live(185,21,124000,'codex','other/300m'),1)
  const q=quotaHistory(db,7,now+181*60000).quotas[0]
  assert.deepEqual(q.segments.map(s=>s.map(r=>(r.at-now)/60000)),[[0,60,120,180]])
  assert.deepEqual(db.prepare("PRAGMA index_info('quotas_pool_time')").all().map(r=>r.name),['provider','pool','taken_at'])
})
