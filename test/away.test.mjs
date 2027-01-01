import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {Away} from '../server/away.mjs'
import {waitUntil as waitFor} from './helper.mjs'
const waitUntil=(fn,opts)=>waitFor(fn,{timeoutMs:30000,...opts})
import {wire} from '../web/away.js'
import {families} from '../web/sidebar.js'

test('那台的列表只取认识的几样，坏数据丢掉；推送有变化才说一声，断开就收',async t=>{
  let streams=[],threads=[
    {id:'a',title:'x'.repeat(999),project:'p',provider:'claude',origin:'app',updatedAt:5,tags:['好',3],nestId:'b',cwd:'/secret',grp:{members:['claude','codex',7]}},
    {id:'../b',provider:'claude'},{id:'c',provider:'<img>'},null]
  const server=http.createServer((req,res)=>{
    if(req.url==='/api/events'){res.writeHead(200);res.flushHeaders();streams.push(res);return}
    if(req.url==='/api/settings')return res.end(JSON.stringify({settings:{sidebar:{projects:{q:{top:true},r:{name:'重命名'}},order:['p','q',7]}}}))
    res.end(JSON.stringify(req.url==='/api/inbox'?{running:['a','?'],items:[{threadId:'a',kind:'needs_you'},{threadId:'a',kind:'nope'}]}:{threads}))
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const h={id:'habcdef',state:'connected',base:server.address().port},told=[]
  const away=new Away({hosts:new Map([[h.id,h]])},x=>told.push(x))
  t.after(()=>{away.close();server.close();server.closeAllConnections()})
  const r=await away.list(h.id)
  assert.equal(r.threads.length,1)
  assert.equal(r.threads[0].title.length,300)
  assert.deepEqual([r.threads[0].tags,r.threads[0].grp,'cwd' in r.threads[0]],[['好'],{members:['claude','codex']},false])
  assert.deepEqual([r.running,r.items],[['a'],[{threadId:'a',kind:'needs_you'}]])
  assert.deepEqual(r.order,['q','p','q'],'钉住的在前，再是拖出来的顺序')
  await assert.rejects(away.list('hnope00'),{status:404})
  away.sync()
  await waitUntil(()=>streams.length===1&&told.length>=2,{label:'接上推送'})
  const n=told.length,say=(type,data)=>streams[0].write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n')
  say('live',{threadId:'a',active:null});say('quota',{})
  await new Promise(ok=>setTimeout(ok,1200))
  assert.equal(told.length,n,'没开始也没结束，不吵')
  for(let i=0;i<5;i++)say('live',{threadId:'a',active:{text:'字'.repeat(i)}})
  await waitUntil(()=>told.length===n+1,{label:'开始了'})
  const w=away.watching.get(h.id)
  say('thread.updated',{})
  await waitUntil(()=>w.delay===4000)
  say('approvals',{})
  await waitUntil(()=>told.length===n+2)
  streams[0].end()
  await waitUntil(()=>streams.length===2&&told.length===n+3)
  assert.equal(w.type,null)
  streams[1].write('event: live\ndata: {"threadId":"a","active":true}\n\n')
  await waitUntil(()=>told.length===n+4)
  h.state='retrying';away.sync()
  await waitUntil(()=>streams[0].destroyed||streams[0].closed,{label:'收掉'})
  await assert.rejects(away.list(h.id),{status:409})
})
test('编号带上那台的名字：同一个编号在两台上也不会混，嵌套关系还在',()=>{
  const mine=[{id:'a',updatedAt:1}],theirs=wire('h1',[{id:'a',updatedAt:2},{id:'k',nestId:'a',updatedAt:3}]),all=[...mine,...theirs]
  const out=families(all,all,[])
  assert.deepEqual(out.map(f=>[f.id,f.kids.map(k=>k.id)]),[['a',[]],['h1~a',['h1~k']]])
  assert.equal(theirs[0].realId,'a')
})
