import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {open} from '../server/db.mjs'
import {overlay} from '../server/overlay.mjs'

function fixture(t){
  const dir=mkdtempSync(join(process.cwd(),'.overlay-'))
  const db=open(dir)
  t.after(()=>{
    db.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  db.exec(`
    INSERT INTO threads(id,machine,updated_at) VALUES('t','pc',1000000);
    INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version)
      VALUES('n','t','claude','app','n','pc',1);
    UPDATE threads SET current_ref='n';
  `)
  return {db,read:()=>overlay(db,[],1000000)}
}

test('最近一轮结束覆盖最后记录，后续新消息重新唤醒',t=>{
  const {db,read}=fixture(t)
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at)
    VALUES('a','t','n','message','user',1,999000)`)
  assert.equal(read().running.length,1)
  db.exec(`INSERT INTO runs(id,thread_id,cwd,status,provider,started_at,ended_at)
    VALUES('r','t','.','done','claude',998000,999000)`)
  assert.deepEqual(read().running,[])
  db.exec("UPDATE items SET created_at=999001")
  assert.equal(read().running.length,1)
  db.exec("UPDATE runs SET status='running',ended_at=NULL,relay='{\"from\":\"codex\"}'")
  assert.deepEqual(read().links,[{from:'codex',to:'claude'}])
})

test('同一会话后续用户消息结束等待，助手消息保留连线',t=>{
  const {db,read}=fixture(t)
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at,tool_name,tool_status)
    VALUES('a','t','n','tool','claude',1,998000,'mcp__gpt__ask_gpt','running'),
          ('b','t','n','message','claude',2,999000,NULL,NULL)`)
  assert.deepEqual(read().running.map(r=>r.provider),['claude','codex'])
  assert.deepEqual(read().links,[{from:'claude',to:'codex'}])
  db.exec("UPDATE items SET author='user' WHERE id='b'")
  assert.deepEqual(read().links,[])
  assert.deepEqual(read().running.map(r=>r.provider),['claude'])
})
