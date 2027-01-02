import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,startApp,openSse} from './helper.mjs'
import {open} from '../server/db.mjs'
import {Settings} from '../server/settings.mjs'

test('手改设置存成带 BOM 的 UTF-8，重启后仍生效',t=>{
  const env=makeEnv()
  t.after(()=>env.cleanup())
  fs.writeFileSync(path.join(env.home,'settings.json'),'\uFEFF{"snapshotDays":0}')
  assert.equal(new Settings(env.home).values.snapshotDays,0)
  assert.equal(fs.existsSync(path.join(env.home,'settings.bad.json')),false)
})

test('用着已删掉的风格，换成最像的，别的设置不丢',t=>{
  const env=makeEnv(),file=path.join(env.home,'settings.json')
  t.after(()=>env.cleanup())
  for(const [old,now] of Object.entries({tokyonight:'ocean',dawn:'sakura',rack:'claude-dark'})){
    fs.writeFileSync(file,JSON.stringify({style:old,snapshotDays:0}))
    const {values}=new Settings(env.home)
    assert.deepEqual([values.style,values.snapshotDays],[now,0])
  }
  assert.equal(fs.existsSync(path.join(env.home,'settings.bad.json')),false)
})

test('坏设置留底，改设置要全部合法，恢复默认后文件只留差异',async t=>{
  const env=makeEnv(),file=path.join(env.home,'settings.json')
  fs.writeFileSync(file,'{')
  const app=await startApp(env,{cli:{claude:[]}})
  t.after(async()=>{await app.close();env.cleanup()})
  const patch=(body,headers={})=>app.req({path:'/api/settings',method:'PATCH',body,headers:{'x-ai-hub':'1',...headers}})
  const get=async()=>(await app.req({path:'/api/settings'})).json()
  const {settings,defaults}=await get()
  assert.deepEqual(settings,defaults)
  assert.equal(fs.readFileSync(path.join(env.home,'settings.bad.json'),'utf8'),'{')
  assert.equal((await patch({density:'compact'},{origin:'http://bad.test'})).status,403)
  for(const bad of [{lowQuota:49},{snapshotDays:-1},{snapshotDays:2.2},{autoPick:1},{style:'x'},{constructor:null},[]]){
    const r=await patch(Array.isArray(bad)?bad:{density:'compact',...bad})
    assert.equal(r.status,400)
    assert.equal(r.json().error,'bad_request')
    assert.deepEqual((await get()).settings,defaults)
  }
  const sidebar={projects:{'':{name:'  工作  ',top:true}},sections:[]}
  assert.equal((await patch({sidebar})).status,200)
  assert.equal((await patch({density:'compact'})).json().settings.sidebar.projects[''].name,'工作')
  assert.equal((await patch({sidebar:{...sidebar,projects:JSON.parse('{"__proto__":{}}')}})).status,400)
  assert.deepEqual((await get()).settings.sidebar.projects[''],{name:'工作',top:true})
  assert.deepEqual((await patch({sidebar:null})).json().settings.sidebar,{projects:{},sections:[]})
  const stream=await openSse(app.port)
  try{
    assert.equal((await patch({snapshotDays:0,density:'compact'})).status,200)
    assert.equal((await stream.nextEvent(e=>e.event==='settings')).data,'{}')
  }finally{stream.close()}
  assert.equal((await patch({density:null})).json().settings.density,defaults.density)
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{snapshotDays:0})
})

test('旧库从第三版升级，手动轮次的选择理由为空',()=>{
  const env=makeEnv()
  let db=open(env.home)
  try{
    db.exec("DROP TABLE reviews; DROP TABLE seen; DROP INDEX runs_review; ALTER TABLE runs DROP COLUMN review_id; ALTER TABLE runs DROP COLUMN review_round; ALTER TABLE runs DROP COLUMN text; ALTER TABLE runs DROP COLUMN answer; ALTER TABLE runs DROP COLUMN pick; PRAGMA user_version=3; INSERT INTO threads(id,machine) VALUES('t','m'); INSERT INTO runs(id,thread_id,cwd,status,started_at) VALUES('r','t','w','done',1)")
    db.close()
    db=open(env.home)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
    assert.equal(db.prepare('SELECT pick FROM runs').get().pick,null)
  }finally{db.close();env.cleanup()}
})
