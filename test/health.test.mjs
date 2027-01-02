import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,startApp,writeFile} from './helper.mjs'

test('自检共用结果，能发现未登录、版本变化和没装的命令行',async t=>{
  const saved=process.env.TYPESAFE_API_KEY
  process.env.TYPESAFE_API_KEY='fake-private-key'
  t.after(()=>{
    if(saved===undefined)delete process.env.TYPESAFE_API_KEY
    else process.env.TYPESAFE_API_KEY=saved
  })
  const env=makeEnv(),script=path.join(env.root,'check.cjs'),log=path.join(env.root,'calls')
  const fake=(version,logged)=>writeFile(script,`
    require('fs').appendFileSync(process.argv[2],'x')
    if(process.env.TYPESAFE_API_KEY)process.exit(2)
    if(process.argv[3]==='--version')console.log('${version}')
    else console.log(JSON.stringify({loggedIn:${logged},email:'private@example.org'}))
  `)
  fake('1.2.3',true)
  const cmd=[process.execPath,script,log]
  const app=await startApp(env,{cli:{claude:cmd,codex:cmd,antigravity:cmd,git:cmd}})
  t.after(async()=>{await app.close();env.cleanup()})
  const get=async(fresh=false)=>(await app.req({path:'/api/health'+(fresh?'?fresh=1':''),headers:{'x-ai-hub':'1'}})).json()
  assert.equal((await app.req({path:'/api/health'})).status,403)
  const [a,b]=await Promise.all([get(true),get(true)])
  assert.deepEqual(a,b)
  assert.equal(fs.readFileSync(log,'utf8').length,7)
  assert.deepEqual(a.items.slice(0,4).map(x=>x.state),['ok','ok','ok','ok'])
  assert.ok(a.items.slice(0,3).every(x=>x.loggedIn===true))
  assert.ok(!JSON.stringify(a).includes('private@'))
  assert.ok(!JSON.stringify(a).includes(process.env.TYPESAFE_API_KEY))
  fake('1.2.4',false)
  assert.deepEqual(await get(),a)
  const out=(await get(true)).items[0]
  assert.deepEqual([out.state,out.loggedIn],['bad',false])
  fake('1.2.4',undefined)
  const unknown=(await get(true)).items[0]
  assert.deepEqual([unknown.state,unknown.version,unknown.loggedIn,unknown.fix],['warn','1.2.4',null,''])
  assert.match(unknown.message,/无法确认登录状态/)
  fake('1.2.4',true)
  assert.match((await get(true)).items[0].message,/1.2.3.*1.2.4/)
  const changed=(await get(true)).items[0]
  assert.deepEqual([changed.state,changed.loggedIn],['warn',true])
  const now=Date.now()
  t.mock.method(Date,'now',()=>now+86401000)
  assert.equal((await get(true)).items[0].state,'ok')
  cmd[0]=path.join(env.root,'missing.exe')
  assert.ok((await get(true)).items.slice(0,4).every(x=>x.state==='bad'&&(x.fix||process.platform!=='win32'&&x.id==='antigravity')))
})
