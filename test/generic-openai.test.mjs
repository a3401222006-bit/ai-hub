import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import {once} from 'node:events'
import {makeEnv} from './helper.mjs'
import * as keys from '../server/keys.mjs'
import * as api from '../server/runners/openai.mjs'
import {read} from '../server/talks.mjs'
import {check} from '../server/agent-check.mjs'

async function fixture(t,respond){
  const env=makeEnv(),requests=[]
  const srv=http.createServer(async(req,res)=>{
    let body=''
    for await(const chunk of req)body+=chunk
    if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'one'}]}))
    const data=JSON.parse(body)
    requests.push(data)
    respond(data,res,req)
  })
  srv.listen(0,'127.0.0.1')
  await once(srv,'listening')
  const agent={id:'demo',kind:'openai',model:'demo-model',baseUrl:'http://127.0.0.1:'+srv.address().port+'/v1'}
  const o={home:env.home,agent,cwd:env.sourceHome,text:'你好',requests,onNative:id=>o.nativeId=id,live:{}}
  t.after(async()=>{await api.close();srv.closeAllConnections();srv.close();env.cleanup()})
  return o
}
const data=x=>'data: '+JSON.stringify(x)+'\r\n\r\n'
const say=text=>data({choices:[{delta:{content:text}}]})
for(const finish_reason of ['length','content_filter'])test('保留部分回答并说明 '+finish_reason,async t=>{
  const o=await fixture(t,(_,res)=>res.end(say('开头')+data({choices:[{finish_reason}]})+'data: [DONE]\n\n'))
  const result=await (await api.run(o)).done
  assert.equal(result.status,'error')
  assert.match(result.error,finish_reason==='length'?/truncated \(length\)/:/blocked \(content_filter\)/)
  assert.equal(read(o.home,o.agent.id,o.nativeId).rows[1].text,'开头')
})

test('列模型不依赖组合信号，结束后解除取消监听',async t=>{
  const o=await fixture(t,()=>{}),control=new AbortController()
  const {getEventListeners}=await import('node:events')
  t.mock.method(AbortSignal,'timeout',()=>{throw Error()})
  t.mock.method(AbortSignal,'any',()=>{throw Error()})
  assert.equal((await api.models({...o,signal:control.signal}))[0].id,'one')
  assert.equal(getEventListeners(control.signal,'abort').length,0)
})

test('模型、流式分片、历史、图片和用量',async t=>{
  const o=await fixture(t,(b,res)=>{
    if(b.stream_options){res.writeHead(400);return res.end('unknown stream_options')}
    const bytes=Buffer.from(data({choices:[{delta:{reasoning_content:'想法'}}]})+say('收到')+
      data({usage:{prompt_tokens:8,prompt_tokens_details:{cached_tokens:3},completion_tokens:2}})+'data: [DONE]\n\n')
    const i=bytes.indexOf('收')+1
    res.write(bytes.subarray(0,i))
    setImmediate(()=>res.end(bytes.subarray(i)))
  })
  assert.equal((await api.models(o))[0].id,'one')
  o.agent.models=['configured']
  assert.equal((await api.models(o))[0].id,'configured')
  const file=path.join(o.cwd,'image.png')
  fs.writeFileSync(file,'pic')
  let answer=''
  const first=await api.run({...o,images:[{path:file,type:'image/png'}],live:{text:s=>answer+=s}})
  assert.deepEqual(await first.done,{status:'done'})
  assert.equal(answer,'收到')
  assert.match(o.requests[1].messages[0].content[1].image_url.url,/cGlj$/)
  const rows=read(o.home,o.agent.id,o.nativeId).rows
  assert.deepEqual(rows.map(r=>r.type),['user','thinking','text','usage','end'])
  assert.equal(rows[3].input,5)
  await (await api.run({...o,text:'继续'})).done
  assert.deepEqual(o.requests.at(-1).messages.map(m=>m.content),['你好','收到','继续'])
})
test('密钥存取、拒绝跳转、错误不回显密钥',async t=>{
  const secret='sample-'+Date.now()
  let code=401
  const o=await fixture(t,(b,res,req)=>{
    assert.equal(req.headers.authorization,'Bearer '+secret)
    res.writeHead(code,{Location:'/elsewhere'})
    res.end(secret)
  })
  const args=[o.home,o.agent.id]
  await keys.save(...args,secret)
  assert.equal(keys.has(...args),true)
  assert.equal(await keys.load(...args),secret)
  const fresh=await import('../server/keys.mjs?read-from-disk')
  assert.equal(await fresh.load(...args),secret)
  const stored=fs.readFileSync(path.join(o.home,'keys',o.agent.id+'.bin'))
  if(process.platform==='win32')assert.ok(!stored.includes(secret))
  else assert.equal(fs.statSync(path.join(o.home,'keys',o.agent.id+'.bin')).mode&0o777,0o600)
  for(const [status,pattern] of [[401,/密钥/],[403,/密钥/],[402,/余额/],[429,/额度/],[503,/503/],[307,/连接/]]){
    code=status
    const r=await (await api.run(o)).done
    assert.equal(r.status,'error')
    assert.match(r.error,pattern)
    assert.ok(!r.error.includes(secret))
  }
  assert.equal(o.requests.length,6)
  keys.drop(...args)
  assert.equal(await keys.load(...args),null)
  o.agent.baseUrl='https://example.invalid/v1'
  assert.match((await (await api.run(o)).done).error,/密钥/)
})
test('自检能停止、回忆，且用临时会话',async t=>{
  const o=await fixture(t,(b,res)=>{
    const text=b.messages.at(-1).content
    if(text.includes('5000'))return res.write(say('1'))
    const word=b.messages[0].content.match(/[a-f0-9]{20}/)?.[0]
    res.end(say(word??'好')+'data: [DONE]\n\n')
  })
  const r=await check(o)
  assert.deepEqual(r.steps.map(x=>x.ok),[true,true,true,true,true],JSON.stringify(r))
  assert.equal(fs.existsSync(path.join(o.home,'talks')),false)
})

test('本机请求绕过代理',async t=>{
  const o=await fixture(t,(b,res)=>res.end(say('OK')+'data: [DONE]\n\n'))
  const prior=process.env.HTTP_PROXY
  try{
    process.env.HTTP_PROXY='http://127.0.0.1:1'
    assert.equal((await (await api.run(o)).done).status,'done')
    assert.equal(o.requests.length,1)
  }finally{
    if(prior===undefined)delete process.env.HTTP_PROXY
    else process.env.HTTP_PROXY=prior
  }
})
