import fs from 'node:fs'
import path from 'node:path'
import {Snapshots} from '../server/snapshot.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../server/db.mjs'
import {makeEnv,writeLines,claudePath,startApp} from './helper.mjs'
import {filename} from '../web/filename.js'

const headers={'x-ai-hub':'1'}
const user=n=>({type:'user',uuid:'u'+n,promptId:'p'+n,timestamp:1000+n,message:{content:'问题'+n}})
async function setup(t,lines){
  const env=makeEnv('hub-m4-')
  let app,db
  t.after(async()=>{
    db?.close()
    await app?.close()
    env.cleanup()
  })
  const file=writeLines(claudePath(env.sourceHome,'project','sample.jsonl'),lines)
  app=await startApp(env)
  db=open(env.home)
  const list=async()=> (await app.req({path:'/api/threads'})).json().threads[0]
  const path='/api/threads/'+(await list()).id
  const get=async suffix=>(await app.req({path:path+suffix,headers})).json()
  const patch=body=>app.req({path,method:'PATCH',headers,body})
  async function restart(records){
    await app.close()
    writeLines(file,records)
    app=await startApp(env)
  }
  return {app,db,path,get,patch,list,file,restart}
}

test('上下文取最近非空值，允许没有上限，列表省略用量',async t=>{
  const {get,list,db}=await setup(t,[user(1),user(2),user(3)])
  const context=async()=>(await get('/items')).thread.context
  assert.equal(await context(),null)
  db.exec('UPDATE turns SET context_used=started_at,context_limit=2000 WHERE started_at<1003')
  assert.deepEqual(await context(),{used:1002,limit:2000})
  db.exec('UPDATE turns SET context_limit=NULL WHERE started_at=1002')
  assert.deepEqual(await context(),{used:1002,limit:null})
  assert.ok(!('context' in await list()))
})

test('两种导出按顺序遮密，Markdown 只留对话和工具输入',async t=>{
  const key='sk-'+'z'.repeat(24)
  const {app,path,get}=await setup(t,[
    {...user(1),cwd:'C:/demo'},
    {type:'assistant',uuid:'a',timestamp:2000,message:{content:[
      {type:'thinking',thinking:'想法'},
      {type:'tool_use',id:'tool1',name:'Bash',input:{command:'echo '+key}},
      {type:'text',text:'回答 '+key}
    ]}},
    {type:'user',uuid:'out',message:{content:[{type:'tool_result',tool_use_id:'tool1',content:'输出'+key+'a'.repeat(4500)}]}},
    {...user(2),isMeta:true}
  ])
  for(const format of ['md','json']){
    const url=path+'/export?format='+format
    assert.equal((await app.req({path:url})).status,403)
    const r=await app.req({path:url,headers})
    assert.equal(r.status,200)
    assert.ok(!r.text.includes(key))
    if(format==='json'){
      const {thread,items}=await get('/items')
      assert.deepEqual(r.json(),{thread,items})
      assert.equal(items[2].truncated,true)
      assert.match(items[2].toolOutput,/输出/)
    }else{
      assert.match(r.text,/# 问题1[\s\S]*AI：Claude[\s\S]*项目：demo[\s\S]*导出时间[\s\S]*你[\s\S]*问题1[\s\S]*运行命令：Bash .*echo \[已遮住\][\s\S]*Claude[\s\S]*回答 \[已遮住\]/)
      assert.doesNotMatch(r.text,/想法|问题2|输出/)
    }
  }
  assert.equal((await app.req({path:path+'/export?format=pdf',headers})).status,400)
})

test('1200 条跨批导出不缺不重',async t=>{
  const rows=Array.from({length:1200},(_,i)=>user(i+1))
  const {get,app,path}=await setup(t,rows)
  const {items}=await get('/export?format=json')
  assert.deepEqual(items.map(i=>i.ord),rows.map((_,i)=>i+1))
  const md=await app.req({path:path+'/export?format=md',headers})
  assert.deepEqual(md.text.match(/^问题\d+$/gm),rows.map(r=>r.message.content))
})

test('标签整体校验、坏数据、跨站检查和重导',async t=>{
  const {patch,list,db,app,path,file,restart}=await setup(t,[user(1)])
  db.exec("UPDATE threads SET tags='{'")
  assert.deepEqual((await list()).tags,[])
  const tags=['甲','乙']
  assert.deepEqual((await patch({tags:[' 甲 ','乙','甲',' ']})).json().tags,tags)
  for(const invalid of [null,'甲',[3],['长'.repeat(21)],Array.from('123456789')]){
    assert.equal((await patch({title:'重命名',tags:invalid})).status,400)
  }
  assert.equal((await patch({tags:[],pinned:1})).status,400)
  assert.equal((await app.req({path,headers:{...headers,Origin:'https://example.com'},method:'PATCH',body:{tags:[]}})).status,403)
  assert.equal((await list()).title,'问题1')
  assert.deepEqual((await list()).tags,tags)
  await restart([user(9)])
  assert.equal((await list()).title,'问题9')
  assert.deepEqual((await list()).tags,tags)
})

test('文件名清理保留名、非法字符、末尾句点和长度',()=>{
  assert.equal(filename('CON.txt','md'),'会话.md')
  assert.equal(filename('lpt1','json'),'会话.json')
  assert.equal(filename('a<>:/?*b. ','md'),'ab.md')
  assert.equal(filename('字'.repeat(80),'json').length,60)
})

test('密钥正好被 4000 字截断时，剩下半截也遮掉',async t=>{
  const input='x'.repeat(3985)+' sk-'+'z'.repeat(40)
  const {app,path,get}=await setup(t,[user(1),{type:'assistant',uuid:'a1',timestamp:1002,message:{content:[{type:'tool_use',id:'t1',name:'Bash',input}]}}])
  const out=[JSON.stringify(await get('/items'))]
  for(const f of ['md','json'])out.push((await app.req({path:path+'/export?format='+f,headers})).text)
  for(const s of out){assert.ok(s.includes('xxx'));assert.ok(!s.includes('sk-z'))}
})
test('撤回扫描之后、动手之前文件又被保存，就不盖掉',async t=>{
  const env=makeEnv('hub-race-'),cwd=path.join(env.root,'w'),f=path.join(cwd,'a.txt')
  t.after(()=>env.cleanup())
  fs.mkdirSync(cwd);const snaps=new Snapshots(path.join(env.home,'snapshots'),env.sourceHome)
  fs.writeFileSync(f,'旧');const before=await snaps.take(cwd)
  fs.writeFileSync(f,'新');const after=await snaps.take(cwd)
  const git=snaps.git;let hit=0
  snaps.git=async function(c,a,...r){const x=await git.call(this,c,a,...r);if(a[0]==='checkout-index'){hit++;fs.writeFileSync(f,'刚保存的')}return x}
  for(const force of [false,true]){
    fs.writeFileSync(f,'新')
    await assert.rejects(snaps.undo(cwd,before,after,force),/刚刚又被改过/)
    assert.equal(fs.readFileSync(f,'utf8'),'刚保存的')
  }
  assert.equal(hit,2);assert.deepEqual(fs.readdirSync(cwd),['a.txt'])
  snaps.git=git;fs.writeFileSync(f,'新');await snaps.undo(cwd,before,after,false)
  assert.equal(fs.readFileSync(f,'utf8'),'旧')
})
