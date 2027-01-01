// 2026-12-27 独立复核抓到的问题，每条留一个检查
import fs from 'node:fs'
import path from 'node:path'
import {createHmac} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {open,uid} from '../server/db.mjs'
import {start} from '../server/main.mjs'
import {Schedules,nextAt} from '../server/schedule.mjs'
import {decisionText} from '../server/decisions.mjs'
import {memoryApi} from '../server/memory.mjs'
import {overwrite} from '../server/files.mjs'
import {Preview} from '../server/preview.mjs'
import {Bark} from '../server/bark.mjs'
import {Agents} from '../server/agents.mjs'
import {Settings} from '../server/settings.mjs'
import {makeEnv,writeFile,rawRequest} from './helper.mjs'

function schedules(t){
  const env=makeEnv(),db=open(env.home),started=[]
  let time=Date.parse('2026-06-01T00:00:00Z')
  const chat={db,settings:new Settings(env.home),agents:new Agents(env.home),emit(){},dir:x=>x}
  const s=new Schedules(chat,{now:()=>time})
  s.execute=job=>{const p=Promise.withResolvers();started.push({...job,end:p.resolve,fail:p.reject});return p.promise}
  t.after(()=>{s.shutdown();db.close();env.cleanup()})
  const make=(name,more={})=>s.create({name,text:'做'+name,provider:'claude',cwd:env.root,canWrite:true,rule:{type:'every',hours:1},...more})[1].id
  return {s,db,started,make,go:ms=>{time+=ms;s.tick()},now:()=>time}
}
const settle=()=>new Promise(r=>setTimeout(r,20))

test('排队时收回了改文件的权限、改了内容，轮到它时按新的来；暂停了就不跑',async t=>{
  const {s,started,make,go}=schedules(t),a=make('甲'),b=make('乙'),c=make('丙')
  go(3600_000)
  assert.equal(started.length,1)
  s.patch(b,{canWrite:false,text:'新内容'})
  s.pause(c)
  assert.deepEqual([s.one(c).runs[0].status,s.one(c).running],['skipped',false])
  started[0].end();await settle()
  assert.deepEqual([started[1].scheduleId,started[1].canWrite,started[1].text],[b,false,'新内容'])
  started[1].end();await settle()
  assert.equal(started.length,2)
})
test('手动点的「现在跑」不受暂停影响，临时换的那家也留着',async t=>{
  const {s,started,make,go}=schedules(t),a=make('甲'),b=make('乙',{model:'opus'})
  go(3600_000-1);s.runNow(a);s.runNow(b,{provider:'codex'});s.pause(b)
  started[0].end();await settle()
  assert.deepEqual([started[1].provider,started[1].model],['codex',null])
  started[1].end();await settle()
})
test('结果存不进库也不带倒后台，后面的照跑',async t=>{
  const {started,make,go}=schedules(t);make('甲');make('乙')
  t.mock.method(console,'error',()=>{})
  go(3600_000)
  started[0].fail(new Error('磁盘满了'));await settle()
  assert.equal(started.length,2)
  started[1].end();await settle()
})
test('已经开着的任务再点继续，下次时间不往后推',t=>{
  const {s,make,go}=schedules(t),id=make('甲'),next=s.one(id).nextAt
  go(59*60_000)
  assert.equal(s.resume(id)[1].nextAt,next)
})
test('电脑换了时区，每天几点的任务按新地方的钟走，隔几小时的不动',t=>{
  const old=process.env.TZ
  t.after(()=>{if(old===undefined)delete process.env.TZ;else process.env.TZ=old})
  process.env.TZ='Asia/Shanghai'
  const {s,make,go,now}=schedules(t),rule={type:'daily',time:'08:30'},id=make('甲',{rule}),every=make('乙'),next=s.one(every).nextAt
  go(1000)
  assert.equal(s.one(id).nextAt,nextAt(rule,now(),'Asia/Shanghai'))
  process.env.TZ='Europe/London'
  go(1000)
  assert.equal(s.one(id).nextAt,nextAt(rule,now(),'Europe/London'))
  assert.equal(s.one(every).nextAt,next)
})

test('换了时区，新地方五分钟前刚到点的照样补跑一次，不重来',async t=>{
  const old=process.env.TZ
  t.after(()=>{if(old===undefined)delete process.env.TZ;else process.env.TZ=old})
  process.env.TZ='Asia/Shanghai'
  const {started,make,go,s}=schedules(t),id=make('甲',{rule:{type:'daily',time:'01:05'}}) // 现在是上海 08:00、伦敦 01:00
  go(0)
  process.env.TZ='Europe/London'
  go(10*60_000)
  assert.equal(started.length,1)
  started[0].end();await settle()
  process.env.TZ='Asia/Shanghai';go(1000);process.env.TZ='Europe/London';go(1000)
  assert.equal(started.length,1)
  assert.equal(s.one(id).runs.length,1)
})
test('换时区时刚好晚十分钟也补跑',async t=>{
  const old=process.env.TZ
  t.after(()=>{if(old===undefined)delete process.env.TZ;else process.env.TZ=old})
  process.env.TZ='Asia/Shanghai'
  const {started,make,go}=schedules(t)
  make('甲',{rule:{type:'daily',time:'01:05'}})
  go(0)
  process.env.TZ='Europe/London'
  go(15*60_000)
  assert.equal(started.length,1)
  started[0].end();await settle()
})
test('排队时换成额度快用完的那家，轮到时跳过',async t=>{
  const {db,s,started,make,go,now}=schedules(t);make('甲')
  const b=make('乙')
  go(3600_000)
  s.patch(b,{provider:'codex'})
  db.prepare('INSERT INTO quotas VALUES(?,?,?,?,?,?,?)').run(uid(),'codex','codex/300m',99,null,now(),'x')
  started[0].end();await settle()
  assert.equal(started.length,1)
  assert.match(s.one(b).runs[0].note,/额度已达 99%/)
  assert.equal(s.one(b).running,false)
})

test('作废的决定不能再带给 AI',t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  const id=uid()
  db.prepare("INSERT INTO decisions(id,project,text,why,thread_id,item_id,provider,state,replaced_by,created_at,updated_at) VALUES(?,NULL,'用甲','',NULL,NULL,NULL,'on',NULL,1,1)").run(id)
  assert.match(decisionText(db,[id]),/用甲/)
  db.prepare("UPDATE decisions SET state='dropped' WHERE id=?").run(id)
  assert.throws(()=>decisionText(db,[id]),/作废/)
})

test('记忆：太大的不许删，同时存两份只成一份，存完还是原来那个文件',async t=>{
  const env=makeEnv(),db=open(env.home),dir=path.join(env.sourceHome,'.claude','projects','p','memory')
  t.after(()=>{db.close();env.cleanup()})
  const big=writeFile(path.join(dir,'big.md'),'字'.repeat(500_000))??path.join(dir,'big.md')
  writeFile(path.join(dir,'small.md'),'旧内容')
  const small=path.join(dir,'small.md'),ino=fs.statSync(small,{bigint:true}).ino
  const m=memoryApi(db,{home:env.home,sourceHome:env.sourceHome,emit(){}}),files=(await m.list())[1].files
  const id=n=>files.find(f=>f.name===n).id,get=async n=>(await m.get(id(n)))[1]
  await assert.rejects(m.remove(id('big.md'),{hash:(await get('big.md')).hash}),e=>e.status===403)
  assert.equal(fs.statSync(big).size,1_500_000)
  const {hash}=await get('small.md')
  const all=await Promise.allSettled([m.patch(id('small.md'),{hash,text:'甲写的长一点'}),m.patch(id('small.md'),{hash,text:'乙'})])
  assert.deepEqual(all.map(x=>x.status),['fulfilled','rejected'])
  assert.equal(all[1].reason.status,409)
  assert.equal(fs.readFileSync(small,'utf8'),'甲写的长一点')
  assert.equal(fs.statSync(small,{bigint:true}).ino,ino,'原地写，权限和附加信息才留得住')
  const backups=fs.readdirSync(path.join(env.home,'memory-backup',id('small.md').slice(0,16)))
  assert.equal(backups.length,1)
  assert.match(backups[0],/^\d+\.md$/)
})
test('原地写：内容对不上就不写；写到一半出错，把原来的放回去',async t=>{
  const env=makeEnv(),f=path.join(env.root,'a.txt')
  t.after(()=>env.cleanup())
  fs.writeFileSync(f,'原来的内容')
  const fd=await fs.promises.open(f,'r+')
  try{
    assert.equal(await overwrite(fd,Buffer.from('原来'),Buffer.from('新')),false)
    let n=0
    const flaky={read:(...a)=>fd.read(...a),truncate:x=>fd.truncate(x),sync:()=>fd.sync(),
      async write(b,at,len,pos){if(++n===1)return fd.write(b,at,2,pos);if(n===2)throw Object.assign(new Error('满了'),{code:'ENOSPC'});return fd.write(b,at,len,pos)}}
    await assert.rejects(overwrite(flaky,Buffer.from('原来的内容'),Buffer.from('另一份更长更长的内容')),/满了/)
    assert.equal(fs.readFileSync(f,'utf8'),'原来的内容')
    assert.equal(await overwrite(fd,Buffer.from('原来的内容'),Buffer.from('短')),true)
    assert.equal(fs.readFileSync(f,'utf8'),'短')
    const other=await fs.promises.open(f,'r+') // 另一个入口同时存
    try{assert.deepEqual(await Promise.all([overwrite(fd,Buffer.from('短'),Buffer.from('甲'.repeat(50000))),overwrite(other,Buffer.from('短'),Buffer.from('乙'))]),[true,false])}finally{await other.close()}
    assert.equal(fs.readFileSync(f,'utf8'),'甲'.repeat(50000))
  }finally{await fd.close()}
})

test('同一份数据开不出第二个后台，正在跑的活不会被记成失败；对暗号认得出真后台',async t=>{
  const env=makeEnv(),app=await start({...env,port:0,cli:{claude:['x']}})
  let closed=false
  t.after(async()=>{if(!closed)await app.close();env.cleanup()})
  const db=open(env.home)
  db.exec("INSERT INTO threads(id,title,machine,created_at,updated_at) VALUES('t','x','m',1,1)")
  db.exec("INSERT INTO runs(id,thread_id,cwd,status,started_at) VALUES('r','t','C:/','running',1)")
  await assert.rejects(start({...env,port:0,lockMs:50}),e=>e.code==='already_running')
  assert.equal(db.prepare("SELECT status FROM runs WHERE id='r'").get().status,'running')
  db.close()
  const res=await rawRequest(Number(new URL(app.url).port),{path:'/api/hello?n=abc'})
  const key=fs.readFileSync(path.join(env.home,'shell.key'),'utf8')
  assert.equal(JSON.parse(res.text).proof,createHmac('sha256',key).update('abc').digest('hex'))
  await app.close();closed=true
  await (await start({...env,port:0,cli:{claude:['x']}})).close() // 关了就能再开
})

test('预览只留最近 8 个文件夹的端口，最先的那个真关了',async t=>{
  const p=new Preview(x=>x,()=>false),urls=[]
  t.after(()=>p.stop())
  for(let i=0;i<9;i++)urls.push(await p.url({root:'/r'+i,open:async()=>{throw Object.assign(new Error(),{status:404})}},'a.html'))
  assert.equal(p.folders.size,8)
  await settle()
  await assert.rejects(fetch(urls[0]))
  assert.equal((await fetch(urls[8])).status,404)
})
test('手机通知：自动起的标题是原话，不带出去，只写项目',async t=>{
  const env=makeEnv(),settings=new Settings(env.home),sent=[],items=[]
  let time=Date.parse('2026-06-01T12:00:00')
  settings.patch({bark:true,barkWhen:'always'})
  const bark=new Bark(env.home,settings,()=>items,()=>false,{now:()=>time,send:(_,d)=>{sent.push(d.body);return true}})
  t.after(()=>{bark.stop();env.cleanup()})
  bark.save('testkey123')
  items.push({threadId:'1',at:1,provider:'claude',kind:'done',title:'数据库密码是 abc123',named:false,project:'小店'},{threadId:'2',at:2,provider:'claude',kind:'done',title:'我起的名',named:true,project:'小店'})
  await bark.tick();time+=20_000;await bark.tick()
  assert.deepEqual(sent.sort(),['小店','我起的名'].sort())
})
