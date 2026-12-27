import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {makeEnv,waitUntil} from './helper.mjs'
import {Worker} from 'node:worker_threads'
import {open} from '../server/db.mjs'
import {scan} from '../server/importer.mjs'
import {summarize} from '../server/usage.mjs'
import {create,append,read,fileOf} from '../server/talks.mjs'

test('按行读取、增量导入和用量',t=>{
  const env=makeEnv(),{home,sourceHome}=env,db=open(home)
  t.after(()=>{db.close();env.cleanup()})
  const id=create(home,'demo',{cwd:sourceHome}),args=[home,'demo',id]
  append(...args,{type:'session',session:'old'},{type:'user',id:'u',text:'问题'},
    {type:'tool',id:'t',name:'查找',input:{file:'a'}})
  const sync=()=>scan(db,sourceHome,undefined,false,home)
  sync()
  fs.appendFileSync(fileOf(...args),'bad\n')
  append(...args,{type:'result',tool:'t',status:'done',output:'找到'},
    {type:'text',id:'a',text:'答复'},{type:'usage',id:'u',model:'x',input:10,cache:2,output:3},
    {type:'end',status:'done'},{type:'session',session:'new'})
  const got=read(...args)
  assert.equal(got.session,'new')
  assert.equal(got.meta.cwd,sourceHome)
  assert.equal(got.rows.length,6)
  for(const p of ['user','claude','a','a.b','A1','review']){
    const dir=path.join(home,'talks',p)
    fs.mkdirSync(dir,{recursive:true})
    fs.copyFileSync(fileOf(...args),path.join(dir,'skip.jsonl'))
  }
  sync();sync()
  assert.equal(db.prepare('select count(*) n from natives').get().n,1)
  const items=db.prepare('select * from items order by ord').all()
  assert.deepEqual(items.map(x=>x.author),['user','demo','demo'])
  assert.equal(items[0].text,'问题')
  assert.equal(items[1].tool_output,'找到')
  assert.equal(items[1].tool_status,'done')
  assert.equal(items[2].text,'答复')
  assert.equal(db.prepare('select status from turns').get().status,'done')
  assert.equal(summarize(db,7,'all').totals.out,3)
  assert.throws(()=>fileOf(home,'demo','../x'))
})

test('启动后监听第一句',async t=>{
  const env=makeEnv(),db=open(env.home)
  const worker=new Worker(new URL('../server/importer.mjs',import.meta.url),{workerData:{home:env.home,sourceHome:env.sourceHome}})
  t.after(async()=>{await worker.terminate();db.close();env.cleanup()})
  await new Promise((resolve,reject)=>{
    worker.on('error',reject)
    worker.on('message',p=>{if(!p.scanning)resolve()})
  })
  assert.equal(fs.existsSync(path.join(env.home,'talks')),true)
  const id=create(env.home,'demo',{cwd:env.sourceHome})
  append(env.home,'demo',id,{type:'user',id:'first',text:'first'})
  await waitUntil(()=>db.prepare('select 1 from items where text=?').get('first'),{timeoutMs:5000})
})
