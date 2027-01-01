import {undoneText,strip} from '../server/card.mjs'
import {fs,path,test,assert} from './chat-helper.mjs'
import {project,middle} from './revert-helper.mjs'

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
