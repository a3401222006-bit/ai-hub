import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import {makeEnv,writeLines,writeFile,claudePath,codexPath,startApp} from './helper.mjs'
import {splitWidgets,widgetText,showWidget} from '../web/widget-markers.js'
import {appendWidgetPrompt,readWidgetStates,saveWidgetState} from '../web/widget.js'

const mark=(file,extra={})=>'\ue200visualize\ue202'+JSON.stringify({path:file,...extra})+'\ue201'
test('标记和正文共用编号，坏标记不露出来',()=>{
  const text=['前',mark('a.html',{mode:'wide',title:'A'}),'中','\ue200visualize\ue202bad\ue201',mark('b.htm'),'后'].join('\n')
  const parts=splitWidgets(text)
  assert.deepEqual(parts.filter(x=>typeof x==='object'),[{path:'a.html',title:'A',wide:true,n:0},{path:'b.htm',title:'',wide:false,n:1}])
  assert.equal(parts.filter(x=>typeof x==='string').join(''),'前\n\n中\n\n\n后')
  assert.equal(widgetText(mark('a')+'\n'+mark('b')),'[互动演示]\n[互动演示]')
  assert.equal(widgetText('没有标记'),'没有标记')
  assert.ok(showWidget('show_widget')&&showWidget('mcp__visualize__show_widget')&&!showWidget('other_show_widget'))
})

test('只保留最近 50 份状态，按 UTF-8 字节限制，草稿接在后面',()=>{
  const states=readWidgetStates('{')
  assert.equal(states.size,0)
  for(let n=0;n<50;n++)assert.ok(saveWidgetState(states,String(n),JSON.stringify({n})))
  assert.ok(saveWidgetState(states,'0','false'))
  assert.ok(saveWidgetState(states,'50',JSON.stringify('a'.repeat(16382))))
  assert.equal(saveWidgetState(states,'50',JSON.stringify('字'.repeat(6000))),false)
  assert.equal(saveWidgetState(states,'x',{a:1}),false) // 只收文字，不展开对方给的对象
  assert.equal(saveWidgetState(states,'x','{坏'),false)
  const restored=readWidgetStates(JSON.stringify([...states]))
  assert.equal(restored.size,50)
  assert.equal(restored.get('0'),'false')
  assert.ok(!restored.has('1'))
  assert.equal(restored.get('50').length,16384)
  assert.equal(appendWidgetPrompt('草稿','问题'),'草稿\n问题')
  assert.equal(appendWidgetPrompt('','a'.repeat(3000)),'a'.repeat(2000))
})

test('桥接脚本先就绪，只接收父页初始化，换主题时保留操作',async t=>{
  const events=[],hello=[],sent=[],vars={},until=async ok=>{for(let i=0;i<500&&!ok();i++)await new Promise(r=>setTimeout(r,10))} // 机器慢时消息到得晚，等到为止
  const parent={postMessage:(d,_,ports)=>hello.push([d,ports[0]])}
  const root={dataset:{mode:'light'},style:{setProperty:(k,v)=>vars[k]=v}}
  const window={}
  const document={documentElement:root,addEventListener(){}}
  vm.runInNewContext(fs.readFileSync(new URL('../web/widget-frame.js',import.meta.url),'utf8'),{
    document,window,parent,MessageChannel,matchMedia:()=>({matches:true}),
    CustomEvent:class{constructor(type,opts){this.type=type;this.detail=opts.detail}},dispatchEvent:e=>events.push(e)
  })
  assert.equal(hello.length,1)
  assert.equal(hello[0][0].type,'ready')
  const port=hello[0][1]
  t.after(()=>port.close()) // 不关的话，失败后进程退不出去
  port.onmessage=e=>sent.push(e.data)
  const init=async extra=>{port.postMessage({type:'init',vars:{'--bg':'#000'},dark:true,...extra});const n=events.length;await until(()=>events.length>n)}
  const api=window.openai
  assert.equal(api.widgetState,null)
  await init({state:'saved'})
  assert.equal(api.widgetState,'saved')
  assert.equal(vars['--bg'],'#000')
  const promise=api.setWidgetState('new')
  assert.equal(api.widgetState,'new')
  await promise
  await init({dark:false})
  assert.equal(events.at(-1).type,'openai:set_globals')
  assert.equal(events.at(-1).detail.globals.widgetState,'new')
  assert.equal(api.theme,'light')
  window.sendPrompt('a')
  await api.sendFollowUpMessage({prompt:'b'})
  window.openLink('https://example.com/')
  await until(()=>sent.length>=4)
  assert.deepEqual(sent.map(d=>d.type),['state','prompt','prompt','link'])
  assert.equal(sent[0].state,'"new"')
})

test('演示只取对应原文件，沙箱隔离，拒绝越界文件和其他条目',async t=>{
  const env=makeEnv()
  let app
  t.after(async()=>{try{await app?.close()}finally{env.cleanup()}})
  const cwd=path.join(env.root,'work'),viz=path.join(env.sourceHome,'.codex','visualizations')
  const html='<svg>'+'x'.repeat(5000)+'</svg>'
  const source=claudePath(env.sourceHome,'p','demo.jsonl')
  writeLines(source,[
    {type:'user',uuid:'u',cwd,message:{content:'演示'}},
    {type:'assistant',uuid:'a',message:{content:[
      {type:'tool_use',name:'Read',id:'r',input:{widget_code:'oops'}},
      {type:'tool_use',name:'mcp__visualize__show_widget',id:'w',input:{title:'图',widget_code:html}}
    ]}}
  ])
  const one=writeFile(path.join(viz,'id','a.html'),'<p>one</p>')
  const two=writeFile(path.join(viz,'b.htm'),'<p>two</p>')
  const project=writeFile(path.join(cwd,'ok.html'),'<p>cwd</p>')
  const other=writeFile(path.join(env.root,'outside','escape.html'),'outside')
  const link=path.join(viz,'link')
  try{fs.symlinkSync(path.dirname(other),link,process.platform==='win32'?'junction':'dir')}
  catch(e){
    if(e.code!=='EPERM')throw e
    // 禁止创建联接的环境里，模拟该路径解析到外面。
    const real=fs.realpathSync.native
    t.mock.method(fs.realpathSync,'native',(file,...args)=>file===path.join(link,'escape.html')?other:real(file,...args))
  }
  const bad=[other,viz+'/id/../b.htm',path.join(viz,'link','escape.html'),writeFile(path.join(viz,'x.txt'),'bad'),
    writeFile(path.join(viz,'big.html'),'x'.repeat(1024*1024+1)),path.join(viz,'missing.html'),writeFile(path.join(cwd,'.hidden','a.html'),'bad')]
  const uuid='00000000-0000-4000-8000-000000000001'
  const message=(type,text)=>({type:'event_msg',payload:{type:'item_completed',item:{type,text,id:type}}})
  writeLines(codexPath(env.sourceHome,'2026','01','01','rollout-2026-01-01T00-00-00-'+uuid+'.jsonl'),[
    {type:'session_meta',payload:{id:uuid,cwd}},
    message('UserMessage',mark(one)),message('AgentMessage',['开始',...[one,two,project,...bad].map(p=>mark(p))].join('\n'))
  ])
  app=await startApp(env,{cli:{}})
  const get=s=>app.req({path:'/api/'+s})
  const items=[]
  for(const thread of (await get('threads')).json().threads)items.push(...(await get('threads/'+thread.id+'/items')).json().items)
  const url=(i,n=0)=>'/api/items/'+i.id+'/widget?n='+n+'&dark=1'
  const demo=async(i,n)=>{
    const outer=await app.req({path:url(i,n)}),key=/\)\("(\w+)"\)/.exec(outer.text)?.[1]
    if(!key)return outer
    return app.req({path:url(i,n)+'&inner='+key,headers:{'Sec-Fetch-Dest':'iframe','Sec-Fetch-Site':'cross-site'}})
  }
  const tool=items.find(i=>showWidget(i.toolName))
  assert.ok(tool.truncated)
  const outer=await app.req({path:url(tool)})
  assert.match(outer.headers['content-security-policy'],/frame-ancestors 'self'/)
  assert.ok(outer.headers['content-security-policy'].includes('frame-src http://127.0.0.1:'+app.port+';'))
  assert.ok(!outer.text.includes(html))
  assert.equal((await app.req({path:url(tool)+'&inner=1'})).status,403)
  const res=await demo(tool)
  const window={}
  vm.runInNewContext(res.text.split('<script>')[1].split('(() => {')[0],{window})
  for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebTransport'])
    assert.throws(()=>Object.defineProperty(window,key,{value:1}),TypeError)
  assert.equal(res.status,200)
  assert.ok(res.text.includes(html))
  assert.ok(res.text.startsWith('<!doctype html><html data-mode="dark">'))
  const policy=res.headers['content-security-policy']
  assert.match(policy,/sandbox allow-scripts;/)
  assert.match(policy,/connect-src 'none'/)
  assert.doesNotMatch(policy,/allow-same-origin/)
  assert.equal(res.headers['x-content-type-options'],'nosniff')
  assert.equal(res.headers['cache-control'],'no-store')
  assert.equal(res.headers['referrer-policy'],'no-referrer')
  const answer=items.find(i=>i.author==='codex')
  const thread=(await get('threads')).json().threads.find(r=>r.provider==='codex')
  const exported=await app.req({path:'/api/threads/'+thread.id+'/export?format=md',headers:{'x-ai-hub':'1'}})
  assert.equal(exported.status,200)
  assert.ok(exported.text.includes('[互动演示]')&&!exported.text.includes('\ue200'))
  for(const [n,word] of ['one','two','cwd'].entries()){
    const r=await demo(answer,n)
    assert.equal(r.status,200)
    assert.ok(r.text.includes('<p>'+word+'</p>'))
  }
  for(const n of [...bad.keys()].map(k=>k+3).concat([-1,3+bad.length]))assert.equal((await demo(answer,n)).status,404,'n='+n)
  for(const i of items.filter(i=>i.author==='user'||i.toolName==='Read'))assert.equal((await demo(i)).status,404)
  fs.unlinkSync(source)
  assert.equal((await demo(tool)).status,404)
})

test('快到开头时，「更早」只取还没显示的',async t=>{
  const env=makeEnv()
  let app
  t.after(async()=>{try{await app?.close()}finally{env.cleanup()}})
  writeLines(claudePath(env.sourceHome,'p','long.jsonl'),Array.from({length:12},(_,n)=>(
    {type:'user',uuid:'u'+n,cwd:env.root,message:{content:'第 '+n+' 句'}})))
  app=await startApp(env,{cli:{}})
  const get=async s=>(await app.req({path:'/api/'+s})).json()
  const {threads:[{id}]}=await get('threads')
  const last=await get('threads/'+id+'/items?limit=10')
  const older=await get('threads/'+id+'/items?limit=10&before='+last.items[0].ord)
  const ords=[...older.items,...last.items].map(i=>i.ord)
  assert.deepEqual(ords,Array.from({length:12},(_,n)=>n+1))
  assert.equal(older.hasOlder,false)
  assert.equal(older.hasNewer,true)
})
