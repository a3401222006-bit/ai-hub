import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import * as art from '../server/art.mjs'
import {meters,rate} from '../server/meter.mjs'
import {read,frame} from '../server/usage-dsh.mjs'
import {Agents} from '../server/agents.mjs'
import {NAMES,setArt,artwork} from '../web/faces.js'
globalThis.document={addEventListener(){}}
const {spent,meterOf}=await import('../web/quota.js')
delete globalThis.document
import {open} from '../server/db.mjs'

const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'ai-hub-art-t-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true,maxRetries:5}));return d}
const faces=art.NAMES.map((n,i)=>`@${n}\neye|ink|fill|E -6 -2 ${2+i*.1} 3\nmouth|ink|s2.4|M-3,6 L 3 6`).join('\n')
const whale='@小鱼 小蓝\ntail|#1f4e57|1|M 36 40 L 10 20 L 10 60 Z\nbody|1F4E57|.9|M 30 40 Q 60 10 110 40 Q 60 70 30 40 Z\nfin|F2C063|1|M 60 50 L 50 70 L 70 55 Z\neye|000000|1|E 94 32 4 4'
const good='```\n# 设定：安静的鲸\n'+faces+'\n'+whale+'\n```'

test('画稿：名单和网页一致，写法统一，说明文件里的例子都合格',()=>{
  assert.deepEqual(art.NAMES,NAMES)
  const p=art.parse(good)
  assert.deepEqual(art.problems(p),[])
  assert.equal(p.note,'安静的鲸')
  assert.equal(p.faces['离线1'][1],'mouth|ink|s2.4|M -3 6 L 3 6')
  assert.equal(p.fish.shapes[1].split('|')[2],'0.9')
  assert.deepEqual(art.problems(art.parse(art.print(p))),[])
  const g=art.parse(art.guide())
  assert.deepEqual(g.errors,{})
  assert.equal(Object.keys(g.faces).length,3)
  assert.ok(g.fish)
})
test('画稿：出圈、怪命令、脚本、缺张、重复都拦下',()=>{
  const wrong=row=>art.parse('@待机1\neye|ink|fill|E 0 0 3 3\n'+row).errors['待机1']
  for(const row of ['eye|ink|fill|E 16 0 4 4','mouth|ink|s2.4|M 0 0 H 5','mouth|url(x)|fill|M 0 0 L 1 1','mouth|ink|s9|M 0 0 L 1 1','script|ink|fill|M 0 0 L 1 1',
    'mouth|ink|s2.4|M 0 0 L 1','mouth|ink|s2.4|M 0 0 L <a> 1','mouth|ink|s2.4|L 0 0 L 1 1'])assert.ok(wrong(row),row)
  assert.match(art.problems(art.parse(faces))[0],/^小鱼：没有画/)
  const same=art.parse(good);same.faces['睡着2']=same.faces['睡着1']
  assert.match(art.problems(same)[0],/一模一样/)
  assert.ok(art.parse('@小鱼 左\n'+whale.split('\n').slice(1).join('\n').replace('94 32','20 32')).errors['小鱼'])
})
test('画稿：小鱼眼睛的半径取整后为零，不能当作画好了',()=>{
  assert.ok(art.parse(good.replace('94 32 4 4','94 32 0.004 4')).errors['小鱼'])
})
test('画稿：自己的先用，坏的不用，能恢复上一套',t=>{
  const dir=tmp(t),text=art.print(art.parse(good))
  assert.equal(art.load(dir,'qwen').text,null)
  art.save(dir,'qwen',text)
  assert.deepEqual(art.load(dir,'qwen'),{text,back:false})
  const next=text.replace('小蓝','小红')
  art.save(dir,'qwen',next)
  assert.deepEqual(art.load(dir,'qwen'),{text:next,back:true})
  art.swap(dir,'qwen')
  assert.equal(art.load(dir,'qwen').text,text)
  fs.writeFileSync(path.join(dir,'qwen.art.txt'),'乱写')
  assert.equal(art.load(dir,'qwen').wrong.length,40)
  setArt({qwen:text,bad:'@待机1\nx'},false)
  assert.equal(artwork('qwen'),'qwen')
  assert.notEqual(artwork('bad'),'bad')
  setArt({},false)
  assert.notEqual(artwork('qwen'),'qwen')
})

const price={unit:'¥',models:{'ds-flash':[1,.02,4]},peak:{times:2,zone:8,days:[1,2,3,4,5],hours:[[9,12],[14,18]]}}
test('计价：高峰翻倍，周末不翻，前缀不影响，不认识的不猜',()=>{
  const at=s=>Date.parse(s+'+08:00')
  assert.deepEqual(rate(price,'official/ds-flash',at('2026-12-28T10:00')),[2,.04,8])
  assert.deepEqual(rate(price,'ds-flash',at('2026-12-28T12:00')),[1,.02,4])
  assert.deepEqual(rate(price,'ds-flash',at('2026-12-27T10:00')),[1,.02,4])
  assert.equal(rate(price,'other',at('2026-12-27T10:00')),null)
})
test('花费：按天、按月、去重，没有价格只记 token',t=>{
  let db
  t.after(()=>db.close()) // 先关库，再删文件夹
  const dir=tmp(t);db=open(dir)
  db.exec(`INSERT INTO threads(id,machine) VALUES('t','pc');INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES('n','t','dsh','app','n','pc',1),('m','t','dsh','app','m','pc',1)`)
  const now=+new Date(2026,11,27,22),put=db.prepare('INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)')
  put.run('a','n',now-1000,'x/ds-flash',null,1e6,1e6,1e6)
  put.run('a','m',now-1000,'x/ds-flash',null,1e6,1e6,1e6)
  put.run('b','n',now-1000,'other',null,5,0,5)
  put.run('c','n',+new Date(2026,11,2,12),'ds-flash',null,0,0,0)
  const {dsh}=meters(db,[{id:'dsh',price}],now)
  assert.equal(dsh.days.length,7)
  assert.ok(Math.abs(dsh.days[6].cost-5.02)<1e-9)
  assert.equal(dsh.days[6].count,2)
  assert.equal(dsh.month.count,3)
  assert.equal(dsh.unpriced,1)
  assert.equal(spent(dsh,dsh.days[6]),'¥5.02')
  assert.equal(spent(dsh,{cost:.001}),'不到 ¥0.01')
  const plain=meters(db,[{id:'dsh'}],now).dsh
  assert.equal(spent(plain,plain.days[6]),compact(2000010)+' token')
  assert.equal(meterOf({dsh},[{provider:'dsh'}],'dsh'),null)
})
import {compact} from '../web/usage-fmt.js'
test('花费：上月末有未知价格，月初仍显示今天的费用',()=>{
  const now=+new Date(2026,11,1,12)
  const db={prepare:()=>({iterate:()=>[
    {key:'a',at:now-86400000,model:'other',input:10,cache:0,output:0},
    {key:'b',at:now,model:'ds-flash',input:1e6,cache:0,output:0}
  ]})}
  const {dsh}=meters(db,[{id:'dsh',price}],now)
  assert.equal(spent(dsh,dsh.days.at(-1)),'¥1.00')
})

test('DeepSeek 会话记录：一段一段压缩的也读得全，只算这一轮',t=>{
  const root=tmp(t),dir=path.join(root,'--p--','abcdefgh-1')
  fs.mkdirSync(dir,{recursive:true})
  const row=(time,n)=>zlib.zstdCompressSync(JSON.stringify({type:'assistant/message',time,data:{message:{source:{model:'m'}},usage:{inputTokens:n,outputTokens:2,cacheReadTokens:3,cacheWriteTokens:1}}})+'\n')
  fs.writeFileSync(path.join(dir,'session.v4.jsonl.zstd'),Buffer.concat([row(1,10),row(5,20),row(6,30),row(7,40).subarray(0,20)]))
  assert.deepEqual(read('abcdefgh-1',5,root).map(r=>[r.input,r.cache,r.output]),[[21,3,2],[31,3,2]])
  assert.deepEqual(read('../../x',0,root),[])
})
test('压缩数据分段：大小、有没有校验都切得准，半段不算',()=>{
  for(const size of [0,1,200,300,70000,400000])for(const sum of [0,1])for(const fill of ['a','x1y2']){
    const z=zlib.zstdCompressSync(fill==='a'?Buffer.alloc(size,'a'):Buffer.from(Array.from({length:size},(_,i)=>i*7919%251)),{params:{[zlib.constants.ZSTD_c_checksumFlag]:sum}})
    assert.equal(frame(Buffer.concat([z,z])),z.length)
    assert.equal(frame(Buffer.concat([z,z]),z.length),z.length)
    assert.equal(frame(z.subarray(0,-1)),0)
  }
  assert.equal(frame(Buffer.from('not zstd')),0)
})
test('说明文件的 price：好的收，乱写的拦；自带的价格不写进文件',t=>{
  const home=tmp(t),a=new Agents(home,{keys:null})
  const spec={id:'qwen',name:'Q',kind:'openai',baseUrl:'https://x.example',model:'m'}
  for(const bad of [{},{unit:'¥',models:{}},{...price,unit:'<b>'},{...price,page:'javascript:1'},{...price,models:{m:[1,2]}},{...price,peak:{}},{...price,x:1}])
    assert.throws(()=>a.add({spec:{...spec,price:bad}}),/price/)
  a.add({spec:{...spec,price}})
  a.add({preset:'deepseek'})
  assert.equal('price' in JSON.parse(fs.readFileSync(path.join(a.dir,'deepseek.json'))),false)
  const m=Object.fromEntries(a.meters().map(x=>[x.id,x.price?.unit]))
  assert.deepEqual(m,{deepseek:'¥',qwen:'¥'})
})
