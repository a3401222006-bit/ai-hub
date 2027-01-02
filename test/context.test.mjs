import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectContext,close,warm} from '../server/runners/claude.mjs'
import {DatabaseSync} from 'node:sqlite'
import {breakdown,threadContext} from '../server/context.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

test('只读恢复只发送两次控制请求',async t=>{
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'ctx-'))
  t.after(async()=>{
    await close()
    fs.rmSync(cwd,{recursive:true,force:true,maxRetries:6,retryDelay:50})
  })
  const file=path.join(cwd,'session.jsonl')
  fs.writeFileSync(file,'original')
  const fake=path.join(cwd,'fake.mjs')
  fs.writeFileSync(fake,`
import readline from 'node:readline'
import fs from 'node:fs'
const args=process.argv
const warm=args.includes('another')
if(!warm&&!['--resume','--no-session-persistence','--tools'].every(a=>args.includes(a)))process.exit(1)
let index=warm?1:0
for await(const line of readline.createInterface({input:process.stdin})){
 const m=JSON.parse(line)
 if(m.type!=='control_request'||m.request.subtype!==['initialize','get_context_usage','get_context_usage'][index++])fs.appendFileSync('session.jsonl','bad')
 console.log(JSON.stringify({type:'control_response',response:{request_id:m.request_id,subtype:'success',response:{totalTokens:42}}}))
 if(index===(warm?3:2))break
}
`)
  const r=await inspectContext({cwd,cmd:[process.execPath,fake],nativeId:'12345678-1234-4234-8234-123456789abc'})
  assert.equal(r?.totalTokens,42)
  assert.equal(fs.readFileSync(file,'utf8'),'original')
  const opts={cwd,cmd:[process.execPath,fake],nativeId:'another'}
  await warm(opts)
  assert.equal((await inspectContext(opts))?.totalTokens,42)
  assert.equal((await inspectContext(opts))?.totalTokens,42)
  assert.equal(fs.readFileSync(file,'utf8'),'original')
})
test('消息按比例分配，排除缓冲区',()=>{
  const data=breakdown({totalTokens:100,categories:[{kind:'used',id:'messages',tokens:100},{kind:'buffer',tokens:50}],
    messageBreakdown:{userMessageTokens:100,toolResultTokens:300,toolCallsByType:[{name:'Bash',resultTokens:200}]}})
  assert.deepEqual(data.parts,[{id:'tools',tokens:75},{id:'chat',tokens:25}])
  assert.equal(data.top[0].tokens,50)
})

test('压缩前的工具不计入，已知用量按中英文权重分配',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`
    CREATE TABLE threads(id,current_ref);
    CREATE TABLE natives(id,provider);
    CREATE TABLE turns(native_ref,context_used,context_limit,model,started_at);
    CREATE TABLE items(thread_id,ord,kind,author,text,tool_name,tool_input,tool_output,created_at,native_ref DEFAULT 'n');
    CREATE TABLE usage(native_ref,model,at);
    INSERT INTO usage VALUES('n','model',3);
    INSERT INTO threads VALUES('t','n');
    INSERT INTO natives VALUES('n','codex');
    INSERT INTO turns VALUES('n',100,200,'model',3);
    INSERT INTO items(thread_id,ord,kind,author,text,tool_name,tool_input,tool_output,created_at) VALUES
      ('t',1,'tool','codex','','old','','old',1),
      ('t',2,'notice','system','上下文已压缩',NULL,NULL,NULL,2),
      ('t',3,'message','user','好',NULL,NULL,NULL,3),
      ('t',4,'tool','codex','','Bash','','abcd',4);
  `)
  db.exec("INSERT INTO items(thread_id,ord,kind,author,text,tool_name,created_at,native_ref) VALUES('t',5,'tool','claude','别家的很长很长','Read',5,'other')") // 换过 AI：别家的不算
  const data=await threadContext(db,'t',{})
  assert.equal(data.model,'model')
  assert.equal(data.compactedAt,2)
  assert.equal(data.exact,false)
  assert.deepEqual(data.top,[{name:'Bash',tokens:50}])
  db.exec('DELETE FROM turns')
  assert.equal((await threadContext(db,'t',{})).used,2)
})
