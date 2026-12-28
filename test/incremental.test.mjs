import test from 'node:test'
import assert from 'node:assert/strict'
import {makeEnv,writeLines,claudePath} from './helper.mjs'
import {open,event} from '../server/db.mjs'
import {scan} from '../server/importer.mjs'
import {flows} from '../server/flows.mjs'
import {changed,searchTerm} from '../server/changed.mjs'

function setup(t,padding=''){
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  writeLines(claudePath(env.sourceHome,'proj','main.jsonl'),['Ab%_', 'hello'].map((content,i)=>({
    type:'user',uuid:'u'+i,timestamp:new Date(100000+i).toISOString(),message:{content},padding
  })))
  scan(db,env.sourceHome,()=>{},false,env.home)
  const {id}=db.prepare('SELECT id FROM threads').get()
  return {db,id}
}

test('派活新增、回填、重导和清理事件后都和全量一致',t=>{
  const {db,id}=setup(t),f=flows(db)
  function check(){
    const full=flows(db)
    assert.deepEqual(f.list(),full.list())
    assert.deepEqual(f.one(id),full.one(id))
    assert.deepEqual(f.dispatched(),full.dispatched())
  }
  check()
  const insert=db.prepare("INSERT INTO items(id,thread_id,native_ref,native_key,kind,author,tool_name,tool_input,tool_status,created_at,ord) SELECT 'c',thread_id,id,'tool','tool','claude','Agent','{}','running',100000,3 FROM natives")
  insert.run()
  event(db,id)
  check()
  assert.equal(f.one(id).steps.length,1)
  db.exec("UPDATE items SET tool_output='ok',tool_status='error' WHERE id='c'")
  event(db,id)
  check()
  assert.equal(f.one(id).steps[0].answer,'ok')
  db.exec('DELETE FROM items')
  insert.run()
  event(db,id)
  check()
  db.exec('DELETE FROM items')
  event(db,id)
  db.exec("UPDATE meta SET value=(SELECT max(seq) FROM events) WHERE key='events_pruned_to'; DELETE FROM events")
  event(db,null)
  check()
})

test('短词按字面匹配，写入后刷新',t=>{
  const {db,id}=setup(t)
  const hits=q=>JSON.parse(searchTerm(db,q,id)[1]).length
  for(const q of ['ab','%','_'])assert.equal(hits(q),1)
  db.prepare("INSERT INTO items(id,thread_id,kind,author,text,ord) VALUES('m',?,'message','user','XY',3)").run(id)
  event(db,id)
  assert.equal(hits('xy'),1)
  db.exec("UPDATE items SET text='new' WHERE id='m'")
  event(db,id)
  assert.equal(hits('xy'),0)
  assert.equal(hits('NE'),1)
})

test('超过 4 MiB 的两批各有一次事件',t=>{
  const {db,id}=setup(t,'x'.repeat(2200000))
  assert.equal(db.prepare('SELECT count(*) n FROM events WHERE thread_id=?').get(id).n,2)
  const next=changed(db)
  assert.equal(next(),null)
  assert.deepEqual(next(),[])
  event(db,id)
  event(db,id)
  assert.deepEqual(next(),[id])
  db.exec('DELETE FROM events')
  assert.equal(next(),null)
})
