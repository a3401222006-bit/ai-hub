import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../server/db.mjs'
import {Reviews} from '../server/review.mjs'
import {makeEnv} from './helper.mjs'

test('旧记录本轮没有文字回答时，不把下一轮的回答交给复核者',async t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec(`INSERT INTO threads(id,machine) VALUES('a','b');
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1000,2000),('v','a','here','done',2100,3000);
    INSERT INTO items(id,thread_id,ord,kind,author,text,created_at) VALUES('1','a',1,'message','claude','下一轮回答',2800)`)
  const reviews=new Reviews({db,native:()=>({provider:'claude'})})
  const prompt=await reviews.prompt(reviews.sql("SELECT * FROM runs WHERE id='u'").get(),1)
  assert.equal(prompt.includes('下一轮回答'),false)
})

test('旧记录复核只取本轮的原话和回答',async t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec("INSERT INTO threads(id,machine) VALUES('a','b')")
  const add=db.prepare("INSERT INTO items(id,thread_id,ord,kind,author,text,created_at) VALUES(?,'a',?,'message',?,?,?)")
  add.run('1',1,'user','上一轮',900)
  add.run('2',2,'user','本轮提问',1100)
  add.run('3',3,'claude','本轮回答',1900)
  add.run('4',4,'claude','下一轮',2200)
  const reviews=new Reviews({db,native:()=>({provider:'claude'})})
  const prompt=await reviews.prompt({thread_id:'a',started_at:1000,ended_at:2000,changed_files:'[]'},1)
  assert.equal(prompt.includes('用户原话\n本轮提问\n\n执行者回答\n本轮回答'),true)
})

test('复核期间文件变了，选了就这样后不再提示改小问题',t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec(`INSERT INTO threads(id,machine) VALUES('a','b');
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1,2);
    INSERT INTO reviews(id,thread_id,run_id,status,touched,opinion,updated_at) VALUES('v','a','u','needs_you',1,'【次要】名字难懂
【结论：小问题】',3)`)
  const reviews=new Reviews({db,active:new Map(),emit(){}})
  reviews.resolve('v',{action:'accept'})
  assert.equal(reviews.view('a').minor,0)
})

test('撤回后不再提示改小问题',t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  db.exec(`INSERT INTO threads(id,machine) VALUES('a','b');
    INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at) VALUES('u','a','here','done',1,2);
    INSERT INTO reviews(id,thread_id,run_id,status,opinion,updated_at) VALUES('v','a','u','passed','【结论：小问题】',3)`)
  const reviews=new Reviews({db})
  assert.equal(reviews.view('a').minor,1)
  db.exec("UPDATE runs SET undone_at=4 WHERE id='u'")
  assert.equal(reviews.view('a').minor,0)
})
