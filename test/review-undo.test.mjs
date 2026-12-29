import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../server/db.mjs'
import {Reviews} from '../server/review.mjs'
import {makeEnv} from './helper.mjs'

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
