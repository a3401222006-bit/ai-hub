import http from 'node:http'
import {api} from '../server/http.mjs'
import {Chat} from '../server/chat.mjs'
import {undoneText,strip} from '../server/card.mjs'
import {rawRequest,writeFile} from './helper.mjs'
import {fs,path,test,assert,open,makeEnv} from './chat-helper.mjs'

const middle={oldStart:2,oldCount:1,newStart:2,newCount:1}
async function project(t,old='a\nb\nc\nd\ne\n',next='a\nB\nc\nd\nE\n'){
  const env=makeEnv(),db=open(env.home),chat=new Chat(db,{...env,cli:{}})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const cwd=path.join(env.root,'work'),put=(f,data)=>writeFile(path.join(cwd,f),data)
  const read=f=>fs.readFileSync(path.join(cwd,f),'utf8')
  put('d/x',old)
  put('gone','old')
  put('other','1')
  chat.register('a',{provider:'claude'},cwd,1)('native')
  const a=await chat.snaps.take(cwd)
  put('d/x',next)
  put('added','new')
  put('other','2')
  fs.unlinkSync(path.join(cwd,'gone'))
  const b=await chat.snaps.take(cwd)
  db.prepare("INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,before_ref,after_ref) VALUES('r','a',?,'done',1,2,'claude',?,?)").run(cwd,a,b)
  const revert=(file,opts={})=>chat.revert('r',{path:file,...opts})
  return {db,chat,cwd,put,read,revert,env}
}

test('整文件退回、放回、再整轮撤回',async t=>{
  const {chat,read,revert,cwd,put,db}=await project(t)
  await revert('added')
  assert.equal(fs.existsSync(path.join(cwd,'added')),false)
  await revert('gone')
  assert.equal(read('gone'),'old')
  await revert('other')
  assert.equal(read('other'),'1')
  assert.equal(read('d/x'),'a\nB\nc\nd\nE\n')
  await assert.rejects(revert('other'),{code:'cannot_undo'})
  put('other','3')
  await assert.rejects(revert('other',{back:true}),{code:'changed_since'})
  put('other','1')
  for(const f of ['added','gone','other'])await revert(f,{back:true})
  assert.equal(read('added'),'new')
  assert.equal(fs.existsSync(path.join(cwd,'gone')),false)
  assert.equal(read('other'),'2')
  await revert('other')
  await chat.undo('r',{})
  assert.equal(read('d/x'),'a\nb\nc\nd\ne\n')
  assert.equal(read('other'),'1')
  await assert.rejects(revert('other',{back:true}),{code:'cannot_undo'})
  assert.equal(db.prepare("SELECT count(*) n FROM reverts").get().n,3)
})

test('中间一段保留其他改动，按每家收到话的时间提示',async t=>{
  const {db,revert,put,read}=await project(t)
  const tell=provider=>undoneText(db,'a',provider)
  put('d/x','a\nB\nc\nd\n后来\n')
  await revert('d/x',{part:middle})
  await assert.rejects(revert('d/x',{part:middle}),{status:409})
  assert.equal(read('d/x'),'a\nb\nc\nd\n后来\n')
  assert.match(tell('claude'),/第 2–2 行那一小段/)
  assert.equal(strip(tell('claude')+'正文'),'正文')
  db.exec("UPDATE reverts SET at=5;UPDATE runs SET started_at=6")
  assert.equal(tell('claude'),'')
  await revert('d/x',{part:middle,back:true})
  assert.equal(read('d/x'),'a\nB\nc\nd\n后来\n')
  assert.match(tell('claude'),/放回/)
  assert.equal(tell('codex'),'')
  await revert('other')
  assert.match(tell('claude'),/- other/)
  db.exec("UPDATE runs SET undone_at=9")
  assert.doesNotMatch(tell('claude'),/other/)
})

test('同一段冲突时强制也保留原字节',async t=>{
  const {revert,put,read}=await project(t)
  const data='a\n后改\nc\nd\nE\n'
  put('d/x',data)
  await assert.rejects(revert('d/x',{part:middle,force:true}),{status:409,code:'changed_since',files:['d/x']})
  assert.equal(read('d/x'),data)
})

for(const [name,old,next,part] of [
  ['新增','a\nc\n','a\nb\nc\n',{...middle,oldCount:0}],
  ['删除','a\nb\nc\n','a\nc\n',{...middle,newCount:0}],
  ['GBK 和 CRLF，末尾没换行',Buffer.from([214,208,13,10,192,207]),Buffer.from([214,208,13,10,208,194]),middle]
])test(name,async t=>{
  const {revert,cwd}=await project(t,old,next)
  const bytes=()=>fs.readFileSync(path.join(cwd,'d/x'))
  await revert('d/x',{part})
  assert.deepEqual(bytes(),Buffer.from(old))
  await revert('d/x',{part,back:true})
  assert.deepEqual(bytes(),Buffer.from(next))
})

test('拒绝链接、无效段和快照外的路径',async t=>{
  const {revert,cwd,env}=await project(t)
  await assert.rejects(revert('../x'),{status:404})
  await assert.rejects(revert('d/x',{part:{...middle,newCount:-1}}),{status:400})
  await assert.rejects(revert('d/x',{part:{...middle,newCount:3}}),{status:404})
  await assert.rejects(revert('added',{part:middle}),{status:409})
  await assert.rejects(revert('gone',{part:middle}),{status:409})
  await assert.rejects(revert('other',{back:true}),{status:409})
  const other=path.join(env.root,'outside')
  fs.renameSync(path.join(cwd,'d'),other)
  try{fs.symlinkSync(other,path.join(cwd,'d'),'junction')}catch(e){
    if(e.code!=='EPERM')throw e
    // 沙箱禁止建联接时，仍检查遇到链接会在读文件之前停下。
    fs.renameSync(other,path.join(cwd,'d'))
    const lstat=fs.lstatSync
    t.mock.method(fs,'lstatSync',(file,...args)=>file===path.join(cwd,'d')?{isSymbolicLink:()=>true}:lstat(file,...args))
  }
  await assert.rejects(revert('d/x',{part:middle}),{status:409})
  assert.equal(fs.readFileSync(path.join(cwd,'d','x'),'utf8'),'a\nB\nc\nd\nE\n')
})

test('HTTP 权限、文件面板和删除记录',async t=>{
  const {db,chat,env}=await project(t)
  const handler=api(db,chat,env.home,{gate:{token:'paired'}}),server=http.createServer(handler.handle)
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  t.after(async()=>{server.close();await handler.stop()})
  const req=(url,body,level='full')=>rawRequest(server.address().port,{path:'/api/'+url,method:body?'POST':'GET',body,
    headers:{'x-ai-hub':'1','x-ai-hub-gate':'paired','x-ai-hub-level':level}})
  const post=(body,level)=>req('runs/r/revert',body,level)
  for(const level of ['view','chat'])assert.equal((await post({path:'other'},level)).status,403)
  const r=await post({path:'other'})
  assert.equal(r.status,200,r.body?.toString())
  assert.deepEqual(r.json(),{path:'other',reverted:true})
  assert.equal((await post({path:'d/x',part:middle})).status,200)
  const a=(await req('threads/a/changes')).json().changes[0]
  assert.equal(a.files.find(f=>f.path==='other').reverted,true)
  const d=(await req('threads/a/diff?run=r&path=d%2Fx')).json()
  assert.equal(d.canRevert,true)
  assert.deepEqual(d.parts,[middle])
  assert.equal((await req('threads/batch',{action:'delete',ids:['a']})).status,200)
  db.exec("DELETE FROM runs WHERE id='r'")
  assert.equal(db.prepare('SELECT count(*) n FROM reverts').get().n,0)
})
