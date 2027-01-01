import http from 'node:http'
import {api} from '../server/http.mjs'
import {rawRequest} from './helper.mjs'
import {fs,path,test,assert} from './chat-helper.mjs'
import {project,middle} from './revert-helper.mjs'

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

test('HTTP 权限、文件面板和删除记录',async t=>{
  const {db,chat,env}=await project(t)
  const handler=api(db,chat,env.home,{port:()=>server.address().port,gate:{token:'paired'}}),server=http.createServer(handler.handle)
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  t.after(async()=>{server.close();await handler.stop()})
  const req=(url,body,level='full')=>rawRequest(server.address().port,{path:'/api/'+url,method:body?'POST':'GET',body,
    headers:{'x-ai-hub':'1','x-ai-hub-gate':'paired','x-ai-hub-level':level}})
  const post=(body,level)=>req('runs/r/revert',body,level)
  for(const [url,max] of [['threads/a/file',13*1024*1024],['panel/unknown',4*1024*1024],['runs/r/revert',1048576]]){
    const res=await rawRequest(server.address().port,{path:'/api/'+url,method:'POST',body:'x'.repeat(max+1),headers:{'x-ai-hub':'1'},timeoutMs:30000})
    assert.equal(res.status,413,url)
    if(url.endsWith('/file'))assert.equal(res.json().message,'文件太大了。')
  }
  const git=chat.snaps.git.bind(chat.snaps)
  let calls=0
  t.mock.method(chat.snaps,'git',(cwd,args,...rest)=>{
    if(args.includes('--numstat'))calls++
    return git(cwd,args,...rest)
  })
  const changes=async()=>(await req('threads/a/changes')).json().changes[0]
  assert.equal((await changes()).files.some(f=>f.reverted),false)
  for(const level of ['view','chat'])assert.equal((await post({path:'other'},level)).status,403)
  const r=await post({path:'other'})
  assert.equal(r.status,200,r.body?.toString())
  assert.deepEqual(r.json(),{path:'other',reverted:true})
  assert.equal((await post({path:'d/x',part:middle})).status,200)
  const a=(await req('threads/a/changes')).json().changes[0]
  assert.equal(a.files.find(f=>f.path==='other').reverted,true)
  assert.equal(calls,1)
  db.exec("UPDATE reverts SET back_at=10 WHERE path='other' AND part=''")
  assert.equal((await changes()).files.some(f=>f.reverted),false)
  assert.equal(calls,1)
  db.exec("UPDATE reverts SET back_at=NULL WHERE path='other' AND part=''")
  const d=(await req('threads/a/diff?run=r&path=d%2Fx')).json()
  assert.equal(d.canRevert,true)
  assert.deepEqual(d.parts,[middle])
  assert.equal((await req('threads/batch',{action:'delete',ids:['a']})).status,200)
  db.exec("DELETE FROM runs WHERE id='r'")
  assert.equal(db.prepare('SELECT count(*) n FROM reverts').get().n,0)
})
