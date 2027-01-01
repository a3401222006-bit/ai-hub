import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import * as acp from '../server/runners/acp.mjs'
import {check} from '../server/agent-check.mjs'
import {read} from '../server/talks.mjs'
import {makeEnv} from './helper.mjs'

function fixture(t,...args){
  const env=makeEnv(),cwd=env.sourceHome
  const cmd=[process.execPath,fileURLToPath(new URL('./fake-acp.mjs',import.meta.url)),...args]
  const o={agent:{id:'fake',name:'测试',kind:'acp'},cmd,cwd,home:env.home,text:'你好',live:{},onNative:id=>o.nativeId=id}
  t.after(async()=>{await acp.close();env.cleanup()})
  o.read=()=>read(o.home,o.agent.id,o.nativeId)
  o.ask=async(extra={})=>{
    let answer=''
    const h=await acp.run({...o,live:{text:s=>answer+=s},...extra})
    assert.deepEqual(await h.done,{status:'done'})
    return answer
  }
  return o
}
for(const flag of ['config','legacy'])test('模型、只读、恢复和工具 '+flag,async t=>{
  const o=fixture(t,flag)
  assert.deepEqual(await acp.models(o),[{id:'one',name:'One',efforts:[]}])
  assert.match(await o.ask({text:'tool',readOnly:true,model:'one'}),/^plan/)
  assert.match(await o.ask({text:'tool'}),/^code/)
  // 假命令行收到答复后才写文件，可能比这一轮结束还晚
  const said=()=>fs.readFileSync(path.join(o.cwd,'permissions'),'utf8')
  for(let i=0;i<100&&said()!=='noonce';i++)await new Promise(r=>setTimeout(r,20))
  assert.equal(said(),'noonce')
  assert.equal(o.read().rows.find(x=>x.type==='result').output,'ok')
  assert.equal(o.read().rows.find(x=>x.type==='usage').input,10)
  await acp.release(o)
  assert.equal(await o.ask(),'code 你好 text')
  assert.equal(o.read().rows.filter(x=>x.type==='user').length,3)
})
test('不支持恢复时只补正文',async t=>{
  const o=fixture(t,'noload')
  await o.ask({text:'tool'})
  const old=o.read().session
  await acp.release(o)
  const answer=await o.ask()
  assert.match(answer,/之前的对话/)
  assert.doesNotMatch(answer,/想/)
  assert.notEqual(o.read().session,old)
})
test('补历史时不从半个表情开始',async t=>{
  const o=fixture(t,'noload')
  await o.ask({text:'😀'+'a'.repeat(23994)})
  await acp.release(o)
  const answer=await o.ask()
  assert.equal(answer.isWellFormed(),true)
})
test('登录和版本错误，缺只读模式时不发话',async t=>{
  await assert.rejects(acp.run(fixture(t,'login')),/尚未登录/)
  await assert.rejects(acp.run(fixture(t,'bad')),/版本/)
  await assert.rejects(acp.run({...fixture(t,'nomode'),readOnly:true}),/只读模式/)
})
test('取消、意外退出和图片',async t=>{
  const o=fixture(t)
  const pic=path.join(o.cwd,'a.png')
  fs.writeFileSync(pic,'123')
  assert.match(await o.ask({images:[{type:'image/png',path:pic}]}),/image$/)
  const h=await acp.run({...o,text:'slow'})
  h.stop()
  assert.equal((await h.done).status,'interrupted')
  const crash=await acp.run({...o,text:'crash'})
  assert.equal((await crash.done).status,'error')
})
for(const flag of ['normal','polite','sneaky','lazy'])test('自检 '+flag,async t=>{
  const o=fixture(t,flag),items=[]
  const r=await check({...o,onStep:s=>items.push(s)})
  assert.deepEqual(items.map(x=>x.ok),[true,true,true,true,['normal','polite'].includes(flag)],JSON.stringify(r.steps))
  assert.equal(r.canReadOnly,['normal','polite'].includes(flag))
  assert.equal(fs.existsSync(path.join(o.home,'talks')),false)
})
test('自检取消会清理进程',async t=>{
  const o=fixture(t,'hang')
  const r=await check({...o,signal:AbortSignal.timeout(300)})
  assert.deepEqual(r.steps.map(x=>x.ok),[false,null,null,null,null])
})
test('靠环境变量定只读：另起进程；怪编号的模型换成普通写法；强度可调',async t=>{
  const o=fixture(t,'env')
  o.agent.readOnlyEnv={FAKE_RO:'read-only'}
  assert.deepEqual(await acp.models(o),[{id:'a/one',name:'One',efforts:['off','high']},{id:'a/two',name:'Two',efforts:['off','high']}])
  assert.equal(await o.ask({text:'state',model:'a/two',effort:'off'}),'["a","two"] off -')
  assert.equal(await o.ask({text:'state'}),'["a","one"] high -')
  assert.equal(await o.ask({text:'state',readOnly:true}),'["a","one"] high read-only')
  assert.equal(await o.ask({text:'state'}),'["a","one"] high -')
})
test('默认模型中途下架：接着用现在的，不报错',async t=>{
  const o=fixture(t,'env','gone')
  assert.equal(await o.ask({text:'state',model:'a/two'}),'["a","two"] high -')
  assert.equal(await o.ask({text:'state'}),'["a","two"] high -')
})
