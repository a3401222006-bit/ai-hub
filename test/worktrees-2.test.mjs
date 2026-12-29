import { test, assert, fs, path, Chat, open, uid, makeEnv, folderKey, run } from './worktrees-helper.mjs'

test('两份并行、忙碌检查和启动失败收回',async t=>{
  const env=makeEnv('hub-parallel-'),cwd=path.join(env.root,'repo')
  fs.mkdirSync(cwd)
  run(cwd,'init','-b','main')
  run(cwd,'commit','--allow-empty','-m','base')
  const db=open(env.home)
  const runner={async run(o){
    if(o.text.endsWith('fail'))throw Error('start')
    o.onNative(uid())
    const {promise,resolve}=Promise.withResolvers()
    const stop=()=>resolve({status:'interrupted'})
    return {done:promise,stop,kill:stop}
  }}
  const chat=new Chat(db,{...env,cli:{claude:['fake']},runners:{claude:runner}})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const body={cwd,provider:'claude',text:'SLOW',tree:true}
  await assert.rejects(chat.create({...body,text:'fail'}),/start/)
  assert.equal(run(cwd,'branch','--list','ai/*'),'')
  const jobs=await Promise.all([chat.create({...body}),chat.create({...body})])
  assert.equal(chat.active.size,2)
  const data=JSON.parse(fs.readFileSync(path.join(env.home,'worktrees.json')))
  assert.equal(data.trees.filter(t=>!t.goneAt).length,2)
  const tree=data.trees[0]
  assert.equal(db.prepare('SELECT project FROM threads').get().project,'repo')
  const check=()=>chat.trees.check(tree)
  assert.ok((await check()).reasons.some(r=>r.code==='running'))
  for(const [,j] of jobs)await chat.stop(j.threadId)
  await Promise.all([...chat.active.values()].map(r=>r.finished))
  for(const [,j] of jobs)chat.reviews.waiting.set(j.threadId,{})
  assert.ok((await check()).reasons.some(r=>r.code==='running'))
  chat.reviews.waiting.clear()
  db.prepare("INSERT INTO schedules(id,name,text,provider,cwd,rule,created_at,updated_at) VALUES('s','s','x','claude',?,'{}',1,1)").run(tree.path)
  assert.ok((await check()).reasons.some(r=>r.code==='schedule'))
  db.exec('DELETE FROM schedules')
  // 正在清的时候谁也进不来
  const thread=db.prepare('SELECT t.id FROM threads t JOIN natives n ON n.thread_id=t.id WHERE n.cwd=?').get(tree.path).id
  chat.trees.cleaning.add(folderKey(tree.path))
  await assert.rejects(chat.send(thread,{text:'x'}),{code:'folder_busy'})
  assert.throws(()=>chat.dir(tree.path),{code:'folder_busy'})
  chat.trees.cleaning.clear()
  const item=await check()
  await chat.trees.remove({...item,root:cwd})
  assert.equal(chat.folders.size,0)
  await assert.rejects(chat.send(thread,{text:'x'}),{code:'tree_gone'})
  const [,next]=await chat.branch(thread,{text:'SLOW',provider:'claude'})
  assert.equal(db.prepare('SELECT cwd FROM natives WHERE thread_id=?').get(next.threadId).cwd,cwd)
  await chat.stop(next.threadId)
})
