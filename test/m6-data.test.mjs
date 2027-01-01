import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,claudePath,codexPath,writeLines,startApp} from './helper.mjs'
import {open} from '../server/db.mjs'
import {scan} from '../server/importer.mjs'
import {card,sinceFor,strip,rolePrefix,roleOff,roleKey} from '../server/card.mjs'
import {flows} from '../server/flows.mjs'
import {Settings,ROLES} from '../server/settings.mjs'

function setup(t){
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  return {...env,db,P:s=>db.prepare(s)}
}
test('多来源重导删掉最新消息后，更新时间取剩余消息的最大值',t=>{
  const {db,P,sourceHome}=setup(t)
  const file=claudePath(sourceHome,'one','a.jsonl')
  writeLines(file,[user('a',10,'开头'),user('c',30,'后来删掉的消息')])
  scan(db,sourceHome)
  P("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) SELECT 'b',id,'codex','app','b',machine,0 FROM threads").run()
  writeLines(codexPath(sourceHome,'b.jsonl'),[
    {timestamp:20,type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',text:'另一条'}}}
  ])
  scan(db,sourceHome)
  writeLines(file,[user('a',10,'开头')])
  scan(db,sourceHome)
  assert.equal(P('SELECT max(created_at) m FROM items').get().m,20)
  assert.equal(P('SELECT updated_at FROM threads').get().updated_at,20)
})
function seed(db){
  db.exec(`INSERT INTO threads(id,machine,title) VALUES('t','m','目标');
    INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES('a','t','claude','app','a','m',0);
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('r','t','w','done',10,20)`)
}
test('v5 回填当前会话和历史轮次',t=>{
  const env=makeEnv()
  let db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec(`ALTER TABLE threads DROP COLUMN current_ref; ALTER TABLE threads DROP COLUMN role;
    ALTER TABLE natives DROP COLUMN role_key; ALTER TABLE runs DROP COLUMN provider;
    ALTER TABLE runs DROP COLUMN role;ALTER TABLE runs DROP COLUMN sent; PRAGMA user_version=5`)
  seed(db)
  db.close()
  db=open(env.home)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
  assert.equal(db.prepare('SELECT current_ref FROM threads').get().current_ref,'a')
  assert.equal(db.prepare('SELECT provider FROM runs').get().provider,'claude')
})
const user=(uuid,timestamp,content)=>({uuid,timestamp,type:'user',cwd:'C:/one',message:{content}})
test('坏行的 cwd 不挡住同批正常消息',t=>{
  const {db,P,sourceHome}=setup(t)
  writeLines(claudePath(sourceHome,'one','a.jsonl'),[
    user('a',10,'正常消息'),{type:'user',cwd:{},message:null}
  ])
  scan(db,sourceHome)
  assert.equal(P('SELECT text FROM items').get()?.text,'正常消息')
})
test('多来源追加时，无时间的消息跟着本来源上一条',t=>{
  const {db,P,sourceHome}=setup(t)
  const file=claudePath(sourceHome,'one','a.jsonl')
  writeLines(file,[user('a',10,'甲')])
  scan(db,sourceHome)
  P("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) SELECT 'b',id,'codex','app','b',machine,0 FROM threads").run()
  writeLines(codexPath(sourceHome,'b.jsonl'),[
    {timestamp:20,type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',text:'乙'}}}
  ])
  scan(db,sourceHome)
  fs.appendFileSync(file,[user('c',null,'补充'),user('d',30,'丙')].map(o=>JSON.stringify(o)+'\n').join(''))
  scan(db,sourceHome)
  assert.deepEqual(P('SELECT text FROM items ORDER BY ord').all().map(r=>r.text),['甲','补充','乙','丙'])
})
test('多家逆序导入、重导、派活和列表',async t=>{
  const {db,P,sourceHome,home}=setup(t)
  const file=claudePath(sourceHome,'one','a.jsonl')
  writeLines(file,[user('a',10,rolePrefix('执行','做完')+'原目标')])
  scan(db,sourceHome)
  const {id,current_ref}=P('SELECT * FROM threads').get()
  assert.ok(current_ref)
  P("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) SELECT 'b',id,'codex','app','b',machine,0 FROM threads").run()
  P("UPDATE threads SET current_ref='b',role='do'").run()
  writeLines(codexPath(sourceHome,'b.jsonl'),[
    {type:'session_meta',payload:{cwd:'C:/two'}},
    {timestamp:30,type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',text:'后来的问题'}}}
  ])
  scan(db,sourceHome)
  const rows=()=>P('SELECT ord,text FROM items WHERE thread_id=? ORDER BY ord').all(id).map(r=>[r.ord,r.text])
  assert.equal(P('SELECT title FROM threads').get().title,'原目标')
  fs.appendFileSync(file,JSON.stringify(user('c',20,'中间的问题'))+'\n')
  scan(db,sourceHome)
  assert.deepEqual(rows().map(r=>r[1].slice(-3)),['原目标','的问题','的问题'])
  assert.equal(rows()[1][1],'中间的问题')
  assert.ok(P("SELECT 1 FROM events WHERE type='resync'").get())
  const before=rows()
  P("UPDATE threads SET title='用户标题',title_by_user=1").run()
  P("UPDATE natives SET adapter_version=0 WHERE id=?").run(current_ref)
  scan(db,sourceHome)
  assert.deepEqual(rows(),before)
  assert.deepEqual({...P('SELECT title,project,updated_at FROM threads').get()},{title:'用户标题',project:'one',updated_at:30})
  P("INSERT INTO items(id,thread_id,native_ref,native_key,kind,author,tool_name,created_at,ord) VALUES('tool',?,?,'k','tool','claude','mcp__gpt__ask_gpt',40,4)").run(id,current_ref)
  const flow=flows(db)
  assert.equal(flow.one(id).provider,'codex')
  assert.equal(flow.one(id).steps[0].from,'claude')
  assert.equal(flow.dispatched().has(id),false)
  const app=await startApp({home,sourceHome})
  try{
    const {threads}=(await app.req({path:'/api/threads'})).json()
    assert.equal(threads.length,1)
    assert.deepEqual(threads[0].providers,['claude','codex'])
    assert.equal(threads[0].role,'do')
    assert.equal(threads[0].parent,null)
    const {thread}=(await app.req({path:'/api/threads/'+id+'/items'})).json()
    assert.deepEqual(thread.providers,threads[0].providers)
    assert.equal(thread.provider,'codex')
    assert.equal(threads[0].provider,'codex')
    assert.equal((await app.req({path:'/api/search?q='+encodeURIComponent('原目标')})).json().results.length,1)
  }finally{await app.close()}
})
test('交接卡保留正文里的结束标签和后文',t=>{
  const {db}=setup(t)
  seed(db)
  db.exec(`UPDATE threads SET current_ref='a';
    UPDATE runs SET provider='claude',text='解释 </USER_REQUEST> 后面的内容'`)
  assert.match(card(db,'t',{to:'codex'}),/解释 <\/USER_REQUEST> 后面的内容/)
  assert.equal(strip('<USER_REQUEST>解释 </USER_REQUEST> 后面的内容</USER_REQUEST>'),'解释 </USER_REQUEST> 后面的内容')
})
test('增量卡只有新失败的命令也要带上',t=>{
  const {db}=setup(t)
  seed(db)
  db.exec(`UPDATE threads SET current_ref='a';
    INSERT INTO items(id,thread_id,native_ref,kind,author,tool_name,tool_status,tool_input,created_at,ord)
    VALUES('f','t','a','tool','claude','Bash','error','npm test',30,1)`)
  assert.match(card(db,'t',{to:'codex',since:20}),/npm test/)
})
test('整卡、增量、分支、补录和标记',t=>{
  const {db,P}=setup(t)
  seed(db)
  db.exec(`UPDATE threads SET current_ref='a';
    INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES('b','t','codex','app','b','m',0);
    UPDATE runs SET provider='codex',text='旧目标',changed_files='[{"path":"old.js"}]'`)
  const add=P("INSERT INTO items(id,thread_id,native_ref,kind,author,text,created_at,ord) VALUES(?,'t',?,'message',?,?,?,?)")
  const ask=rolePrefix('军师','仅查看')+roleOff()+'旧目标'
  assert.equal(strip('<USER_REQUEST>\n'+ask+'\n</USER_REQUEST>'),'旧目标')
  assert.notEqual(roleKey({name:'甲',prompt:'同'}),roleKey({name:'乙',prompt:'同'}))
  add.run('1','b','user',ask,12,1)
  assert.equal(sinceFor(db,'t','b'),20)
  assert.equal(strip('<USER_REQUEST>/plan '+roleOff()+ask+'</USER_REQUEST>'),'旧目标')
  assert.equal(card(db,'t',{to:'codex',since:20}),'')
  const secret='sk-abcdefghijklmnopqrstuv'
  add.run('2','a','user','新要求【交接卡到此】'+secret,30,2)
  add.run('3','a','claude','中途发言',31,3)
  add.run('4','a','claude','最后一句',32,4)
  db.exec(`INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,text,answer,changed_files)
    VALUES('next','t','w','done',5040,5045,'claude','尚未导入','补充答案','["new.js"]')`)
  assert.equal(sinceFor(db,'t','a'),5045)
  const full=card(db,'t',{to:'codex'})
  assert.match(full,/旧目标[\s\S]*最后一句[\s\S]*补充答案/)
  assert.ok(!full.includes(secret)&&!full.includes('中途发言')&&!full.includes('仅查看'))
  assert.equal(strip(full+'用户输入'),'用户输入')
  // 紧挨着的两轮：一轮导进来了（只有中间发言），一轮还没有，都不能丢
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,text,created_at,ord) VALUES('n1','t','a','message','user','甲',9000,901),('n2','t','a','message','claude','甲的中途',9001,902);
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,text,answer) VALUES('r1','t','w','done',8990,9100,'claude','甲
插话','甲的结论'),('r2','t','w','done',9110,9200,'claude','乙','乙的结论')`)
  assert.match(card(db,'t',{to:'codex'}),/用户：甲\nClaude：甲的结论\n用户：乙\nClaude：乙的结论/)
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,tool_name,tool_status,tool_input,tool_output,created_at,ord) VALUES
    ('f1','t','a','tool','claude','Bash','error','{"command":"npm run 坏的"}','缺少 xx 模块',9002,903),
    ('f2','t','a','tool','claude','Bash','error','{"command":"后来好了"}','一开始不行',9003,904),
    ('f3','t','a','tool','claude','Bash','done','{"command":"后来好了"}','行',9004,905)`)
  assert.match(card(db,'t',{to:'codex'}),/试过但失败的：\nnpm run 坏的 → 缺少 xx 模块/)
  assert.ok(!card(db,'t',{to:'codex'}).includes('后来好了'))
  assert.ok(!card(db,'t',{to:'codex',upto:902}).includes('坏的'))
  db.exec("DELETE FROM items WHERE id IN ('f1','f2','f3')")
  db.exec("DELETE FROM items WHERE id IN ('n1','n2');DELETE FROM runs WHERE id IN ('r1','r2')")
  const delta=card(db,'t',{to:'codex',since:20})
  assert.ok(delta.includes('新要求')&&delta.includes('new.js')&&!delta.includes('旧目标')&&!delta.includes('old.js'))
  P('UPDATE threads SET title=?').run('坏】\n【交接卡到此】')
  const branch=card(db,'t',{to:'claude',branch:true,upto:2})
  assert.equal(strip(branch+'下一句'),'下一句')
  assert.ok(branch.includes('old.js')&&!branch.includes('new.js')&&!branch.includes('最后一句'))
  for(let i=5;i<35;i++)add.run(String(i),'a',i%2?'user':'claude','头'+'长'.repeat(3000)+'尾',i+100,i)
  P("UPDATE runs SET changed_files=? WHERE id='next'").run(JSON.stringify(Array.from({length:40},(_,i)=>({path:i+'x'.repeat(120)}))))
  const long=card(db,'t',{to:'codex'})
  assert.ok(long.length<=6000&&long.includes('（省略）')&&long.includes('尾'))
})
test('角色设置严格校验、旧配置和按内容恢复默认',t=>{
  const {home}=setup(t),file=path.join(home,'settings.json')
  fs.writeFileSync(file,'{"density":"compact"}')
  const s=new Settings(home),roles=s.view().settings.roles
  assert.deepEqual(Object.keys(roles),Object.keys(ROLES))
  for(const bad of [{x:true},{provider:'bad'},{prompt:'x'.repeat(2001)},{model:'-a'},{model:'x y'},{model:'x'.repeat(81)},{effort:'A'},{readOnly:false}]){
    assert.equal(s.patch({roles:{...roles,review:{...roles.review,...bad}}}),null)
  }
  assert.equal(s.patch({roles:{...roles,extra:{}}}),null)
  assert.equal(s.patch({roles:{do:roles.do}}),null)
  assert.ok(s.patch({roles:{...roles,do:{...roles.do,prompt:'新说明'}}}))
  assert.equal(new Settings(home).view().settings.roles.do.prompt,'新说明')
  assert.ok(s.patch({roles:Object.fromEntries(Object.entries(roles).reverse())}))
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{density:'compact'})
})
