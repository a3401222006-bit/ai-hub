import { test, assert, path, fs, makeEnv, writeFile, waitUntil, Chat, open, pass, setup, end } from './m5-helper.mjs'

test('复核期间用户自己改的文件不动；连发两句都发出去；停止后等着的那句不发',async t=>{
  const {api,create,review,wait,events,log,cwd,view}=await setup(t,[pass])
  const c=await create(),id=c.threadId,at=f=>path.join(cwd,f)
  writeFile(log+'.hold','yes')
  const start=async run=>{
    const n=events().filter(x=>x.text?.startsWith('只读复核，')).length
    await api('runs/'+run+'/review',{})
    await waitUntil(()=>events().filter(x=>x.text?.startsWith('只读复核，')).length>n)
  }
  await wait(id);await start(c.runId)
  fs.writeFileSync(at('a.txt'),'USER EDIT');fs.writeFileSync(at('mine.txt'),'mine')
  await Promise.all(['one','two'].map(text=>api('threads/'+id+'/send',{text,mode:'queue'})))
  const v=await wait(id,r=>!r.active&&r.runs.length===3)
  assert.equal(v.review.status,'stopped');assert.match(v.review.note,/mine\.txt/)
  assert.equal(fs.readFileSync(at('a.txt'),'utf8'),'USER EDIT');assert.equal(fs.readFileSync(at('mine.txt'),'utf8'),'mine')
  assert.deepEqual(events().filter(x=>x.event==='prompt'&&/^(one|two)$/.test(x.text)).map(x=>x.text),['one','two'])
  await start(v.runs[0].id)
  const late=api('threads/'+id+'/send',{text:'late'}).then(()=>'sent',e=>e.message)
  await waitUntil(async()=>(await view(id)).review.status==='stopped')
  await api('threads/'+id+'/stop',{})
  assert.match(await late,/已停止|sent/)
  await waitUntil(async()=>!(await api('inbox')).running.length)
  assert.equal((await view(id)).active,null)
})
test('等你定时：话没发出去就不算接手；撤回后不能再按意见改',async t=>{
  const {api,create,review,wait,view,db}=await setup(t,['看不出结论'])
  const c=await create('WRITE'),id=c.threadId
  await review(c)
  const {review:v}=await wait(id,end('needs_you'))
  db.prepare('UPDATE natives SET cwd=? WHERE thread_id=?').run('Z:\\没有这个文件夹',id)
  await assert.rejects(api('threads/'+id+'/send',{text:'hi'}))
  assert.equal((await view(id)).review.status,'needs_you')
  await api('runs/'+c.runId+'/undo',{})
  await assert.rejects(api('reviews/'+v.id+'/resolve',{action:'fix'}),/撤回/)
  await assert.rejects(api('runs/'+c.runId+'/review',{}),/撤回/)
})
test('复核在启动的任何时刻被停，都不留进程、不占文件夹',async t=>{
  const {api,create,wait,log,db}=await setup(t)
  const c=await create();writeFile(log+'.hold','yes');await wait(c.threadId)
  for(const ms of [0,60,150,300,400,500,600,800]){
    await api('runs/'+c.runId+'/review',{})
    await new Promise(r=>setTimeout(r,ms))
    await api('stop-all',{})
    await waitUntil(async()=>!(await api('inbox')).running.length,{timeoutMs:6000})
    assert.equal(db.prepare("SELECT count(*) n FROM runs WHERE status='running'").get().n,0)
    assert.equal(db.prepare('SELECT status FROM reviews ORDER BY rowid DESC LIMIT 1').get().status,'stopped')
  }
  await api('threads/'+c.threadId+'/send',{text:'still works'})
  assert.equal((await wait(c.threadId,r=>!r.active&&r.runs.length===2)).runs[0].status,'done')
})
test('迁移旧库、旧会话算看过、重启打断复核',async t=>{
  const env=makeEnv()
  let db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec(`DROP TABLE reviews;DROP TABLE seen;DROP INDEX runs_review;
    ALTER TABLE runs DROP COLUMN review_id;ALTER TABLE runs DROP COLUMN review_round;
    ALTER TABLE runs DROP COLUMN text;ALTER TABLE runs DROP COLUMN answer;
    INSERT INTO threads(id,machine) VALUES('a','b');
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1,2);
    PRAGMA user_version=4;`)
  db.close()
  db=open(env.home)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
  assert.ok(db.prepare('SELECT at FROM seen').get().at>=2)
  db.exec("INSERT INTO reviews(id,thread_id,run_id,status,updated_at) VALUES('v','a','u','fixing',3)")
  const c=new Chat(db,{...env,cli:{claude:[process.execPath]}})
  assert.equal(c.view('a').review.status,'error')
  await c.close()
})
