import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {EventEmitter} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {start} from '../server/main.mjs'
import {keep} from '../server/keep.mjs'
import {makeEnv,writeLines,claudePath,waitUntil} from './helper.mjs'

const fake=()=>Object.assign(new EventEmitter(),{threadId:-1})
test('线程意外退出：重开三次，第四次停手并说明；主动关不重开',async()=>{
  const made=[],lost=[]
  const stop=keep(()=>{const w=fake();made.push(w);return w},{onMessage(){},onLost:x=>lost.push(x),wait:5})
  for(let i=1;i<=4;i++){
    await waitUntil(()=>made.length===i)
    made.at(-1).emit('exit',1)
  }
  await wait(80)
  assert.equal(made.length,4)
  assert.deepEqual(lost,[true,true,true,false])
  await stop()
  const one=[]
  const end=keep(()=>{const w=fake();one.push(w);return w},{onMessage(){},onLost(){assert.fail()},wait:5})
  await end()
  one[0].emit('exit',0)
  await wait(30)
  assert.equal(one.length,1)
})
test('隔得久的退出不累计',async()=>{
  let time=0
  const made=[],lost=[]
  const stop=keep(()=>{const w=fake();made.push(w);return w},{onMessage(){},onLost:x=>lost.push(x),wait:1,windowMs:1000,now:()=>time})
  for(let i=1;i<=6;i++){
    await waitUntil(()=>made.length===i)
    time+=2000
    made.at(-1).emit('exit',1)
  }
  await waitUntil(()=>made.length===7)
  assert.ok(lost.every(Boolean))
  await stop()
})
test('数据库被别的程序占住十几秒：放开后新会话照样读进来',async()=>{
  const env=makeEnv()
  const say=(id,text)=>writeLines(claudePath(env.sourceHome,'p',id+'.jsonl'),[{type:'user',uuid:id,sessionId:id,cwd:env.root,timestamp:new Date().toISOString(),message:{role:'user',content:text}}])
  say('11111111-1111-4111-8111-111111111111','alpha')
  const app=await start({port:0,home:env.home,sourceHome:env.sourceHome})
  try{
    const db=new DatabaseSync(path.join(env.home,'hub.db'),{timeout:5000}) // 软件可能还在写，等它写完再占
    const texts=()=>db.prepare('SELECT text FROM items').all().map(x=>x.text)
    await waitUntil(()=>texts().includes('alpha'))
    db.exec('BEGIN IMMEDIATE')
    say('22222222-2222-4222-8222-222222222222','second')
    await wait(12000) // 库的忙等待是 5 秒，读文件和收尾各等一次
    db.exec('COMMIT')
    say('33333333-3333-4333-8333-333333333333','third')
    await waitUntil(()=>texts().includes('second')&&texts().includes('third'),{timeoutMs:20000})
    db.close()
    const state=await (await fetch(app.url+'/api/state')).json()
    assert.ok(!state.stuck)
  }finally{await app.close();env.cleanup()}
})
