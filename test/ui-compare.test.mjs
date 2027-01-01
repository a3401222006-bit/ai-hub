import test from 'node:test'
import assert from 'node:assert/strict'
import {answerOf,otherAnswers,busy,elapsed,comparePage} from '../web/compare.js'
import {clean} from '../web/ui.js'

async function column(t,member){
  const nodes={}, noop=()=>{}
  const el=(tag,cls,text)=>({dataset:{},classList:{toggle:noop},children:[],append(...items){this.children.push(...items)},setAttribute:noop,
    querySelector:el,replaceChildren(...children){this.children=children},textContent:text})
  globalThis.window=new EventTarget()
  globalThis.document={addEventListener:noop,createElementNS:el}
  t.after(()=>{delete globalThis.window; delete globalThis.document})
  const $=id=>nodes[id]??=el()
  const api=async()=>({title:'问',question:'问',images:[],members:[{provider:'codex',threadId:'a',startedAt:1,status:'running',answer:'',...member}]})
  const page=comparePage({$,el,api,NAME:{codex:'GPT'},enter:noop,renderList:noop,storeLocal:noop,pageHead:noop,markdown:()=>({childNodes:[]}),readLocal:noop,copyButton:noop})
  t.after(page.leave)
  page.show('a')
  await new Promise(resolve=>setImmediate(resolve))
  return $('compare').children[3].children[0].children[0].children[1]
}

test('finished columns stop ticking',async t=>{
  const timer=t.mock.method(globalThis,'setInterval')
  await column(t,{status:'done',answer:'ok'})
  assert.equal(timer.mock.callCount(),0)
})

test('列头显示模型和强度',async t=>{
  const meta=await column(t,{model:'gpt-5',effort:'high'})
  assert.match(meta.children[1],/5 · 高 · 正在回答/)
})

test('没有新消息时，列头的静默时间也会走',async t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now:660000})
  const meta=await column(t,{live:{quietAt:60000,live:[]}})
  assert.match(meta.children[1],/10 分钟无响应/)
  t.mock.timers.tick(60000)
  assert.match(meta.children[1],/11 分钟无响应/)
})

test('标为已读失败后，窗口再次聚焦能重试',async t=>{
  const win=new EventTarget(), nodes={}
  globalThis.window=win
  globalThis.document={addEventListener(){},hasFocus:()=>true}
  t.after(()=>{delete globalThis.window; delete globalThis.document})
  const el=()=>({dataset:{},append(){},replaceChildren(){},setAttribute(){}})
  const $=id=>nodes[id]??=el()
  const calls=[]
  const api=async(path,body)=>{
    if(!body)return {title:'问',question:'问',images:[],members:[],unseen:true,updatedAt:123}
    calls.push(body.at)
    if(calls.length===1)throw Error('断线')
  }
  const noop=()=>{}
  const page=comparePage({$,el,api,enter:noop,renderList:noop,storeLocal:noop,pageHead:noop,markdown:noop,reload:noop})
  t.after(page.leave)
  page.show('a')
  await new Promise(resolve=>setImmediate(resolve))
  win.dispatchEvent(new Event('focus'))
  assert.deepEqual(calls,[123,123])
})

test('只带已答完的其他家正文，不把草稿发出去',()=>{
  const names={claude:'Claude',codex:'GPT',antigravity:'Gemini'}
  const members=Object.keys(names).map(provider=>({provider,status:'done',answer:provider+'回答'}))
  const draft=()=>otherAnswers(members,'claude',names)
  assert.match(draft(),/codex回答[\s\S]+antigravity回答/)
  assert.doesNotMatch(draft(),/claude回答/)
  members[1].status='running'
  assert.doesNotMatch(draft(),/codex回答/)
  members[2].status='error'
  assert.equal(draft(),'')
  assert.equal(clean('__new__',{who:'compare',text:'问'}).who,'compare')
})

test('直播快照只读正文，计时在结束时停住',()=>{
  const m={status:'starting',startedAt:1000,live:{live:[{kind:'user',text:'问'},{kind:'text',text:'甲'},{kind:'tool',text:'读取文件中'},{kind:'text',text:'乙'}]}}
  assert.ok(busy(m))
  assert.equal(answerOf(m),'甲\n\n乙')
  assert.equal(elapsed(m,63000),'1 分 2 秒')
  Object.assign(m,{answer:'甲\n\n乙',endedAt:3000,status:'done'})
  assert.equal(answerOf(m),'甲\n\n乙')
  assert.equal(elapsed(m,63000),'2 秒')
  assert.ok(!busy(m))
})
