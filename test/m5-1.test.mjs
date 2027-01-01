import { test, assert, path, fs, makeEnv, writeFile, logEvent, verdict, chooseReviewer, materials, lastAnswer, pass, setup, change } from './m5-helper.mjs'

test('长回答保留末尾时不留下半个表情',()=>{
  const answer=lastAnswer([{kind:'text',text:'😀'+'字'.repeat(199999)}])
  assert.equal(answer.isWellFormed(),true)
})

test('复核材料截断时不留下半个表情',()=>{
  const prompt=materials({text:'字'.repeat(7999)+'😀',answer:'',files:[],diff:''})
  assert.equal(prompt.isWellFormed(),true)
})

test('结论、顺序、额度和材料',()=>{
  assert.equal(verdict('**【 结论 : 通过 】**'), '通过')
  assert.equal(verdict(pass+'\n'+change),null)
  assert.equal(verdict('> **【结论：要改】**。'),'要改')
  assert.equal(verdict('文件里的“【结论：要改】”是示例。\n材料不足，没法判断。'),null)
  assert.equal(verdict(pass+'\na\nb\nc\nd\ne'),null)
  const options={claude:{used:0},codex:{used:0},antigravity:{used:0}}
  for(const [owner,next] of [['claude','codex'],['codex','claude'],['antigravity','codex']])
    assert.equal(chooseReviewer(owner,'auto',options,70).reviewer,next)
  options.codex.used=70
  assert.equal(chooseReviewer('claude','codex',options,70).reviewer,'antigravity')
  assert.equal(chooseReviewer('claude','auto',{codex:options.codex},70).reviewer,null)
  const prompt=materials({text:'sk-'+'a'.repeat(40),answer:'b'.repeat(8100),files:[],diff:'d'.repeat(40001)})
  assert.ok(!prompt.includes('sk-')&&!prompt.includes('b'.repeat(8001))&&!prompt.includes('d'.repeat(40001)))
  assert.equal(lastAnswer([{kind:'text',text:'old'},{kind:'tool'},{kind:'text',text:'new'}]),'new')
})
test('要改、修改、接着复核通过，流程和只读沙箱',async t=>{
  const {create,review,wait,events,api,db}=await setup(t,[change,pass])
  const c=await create()
  await review(c)
  const r=await wait(c.threadId,x=>x.review?.status==='passed')
  assert.equal(r.review.status,'passed',JSON.stringify(r.review))
  assert.equal(r.review.round,2)
  assert.equal(r.runs.length,2)
  assert.equal(db.prepare("SELECT count(*) n FROM natives WHERE origin='review'").get().n,1)
  assert.equal(events().find(x=>x.event==='sandbox').params.sandbox,'read-only')
  assert.deepEqual((await api('flows/'+c.threadId)).steps.map(s=>s.label),['复核 · 第 1 次','发回复核意见 · 第 1 次','复核 · 第 2 次'])
})
test('主次：只有小问题算通过，写轻了的按要改算',()=>{
  const small='【结论：小问题】'
  assert.equal(verdict('【次要】名字不好懂\n'+small),'小问题')
  assert.equal(verdict('- **【主要】** 空文件会崩\n【次要】名字\n'+small),'要改')
  assert.equal(verdict('2. 【主要】：会丢数据\n'+small),'要改')
  for(const none of ['【主要】无','【主要】：没有问题。','没有【主要】问题'])assert.equal(verdict(none+'\n【次要】名字\n'+small),'小问题',none)
  assert.equal(verdict('【主要】空文件会崩\n'+change),'要改')
  const one=materials({text:'a',answer:'b',files:[],diff:''}),two=materials({text:'a',answer:'b',files:[],diff:'',round:2})
  assert.match(one,/【主要】[\s\S]*【次要】[\s\S]*【结论：小问题】/)
  assert.doesNotMatch(one,/第 2 次复核/)
  assert.match(two,/不要再找新的次要问题/)
})
test('只有小问题：不打回去改；点了才改一次；聊过别的就不提',async t=>{
  const small='【次要】名字不好懂\n- 【次要】注释多余\n【结论：小问题】'
  const x=await setup(t,[small,small]),c=await x.create()
  await x.review(c)
  let r=await x.wait(c.threadId,r=>r.review?.status==='passed')
  assert.equal(r.review.minor,2)
  assert.equal(r.runs.length,1)
  assert.equal((await x.api('inbox')).items.some(i=>i.kind==='needs_you'),false)
  await x.api('reviews/'+r.review.id+'/resolve',{action:'fix'})
  r=await x.wait(c.threadId,r=>!r.active&&r.review?.status==='passed'&&r.review.note)
  assert.equal(r.runs.length,2)
  assert.match(r.review.note,/已按你的选择修改。$/)
  assert.equal(r.review.minor,0)
  assert.equal(r.review.round,1)
  assert.match(x.db.prepare('SELECT text FROM runs WHERE thread_id=? ORDER BY started_at DESC LIMIT 1').get(c.threadId).text,/用户看过了/)
  const again=await x.app.req({path:'/api/reviews/'+r.review.id+'/resolve',method:'POST',headers:{'x-ai-hub':'1'},body:{action:'fix'}})
  assert.equal(again.status,409)

  await x.api('runs/'+r.runs[0].id+'/review',{})
  r=await x.wait(c.threadId,r=>r.review?.status==='passed'&&r.review.minor)
  const id=r.review.id
  await x.api('threads/'+c.threadId+'/send',{text:'聊别的'})
  r=await x.wait(c.threadId,r=>!r.active&&r.runs.length===3)
  assert.equal(r.review.minor,0)
  assert.equal((await x.app.req({path:'/api/reviews/'+id+'/resolve',method:'POST',headers:{'x-ai-hub':'1'},body:{action:'fix'}})).status,409)
})
test('运行日志轮转',t=>{
  const e=makeEnv()
  t.after(()=>e.cleanup())
  writeFile(path.join(e.home,'hub.log'),'a'.repeat(1024*1024))
  logEvent(e.home,'启动')
  assert.equal(fs.statSync(path.join(e.home,'hub.log.1')).size,1024*1024)
  assert.match(fs.readFileSync(path.join(e.home,'hub.log'),'utf8'),/启动/)
})
