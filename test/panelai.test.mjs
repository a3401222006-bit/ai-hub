import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil} from './chat-helper.mjs'
import {PanelAi,TOOLS} from '../server/panelai.mjs'
import {ownTool} from '../server/approvals.mjs'

function localPage(run={o:{}}){
  const url='http://localhost/',sent=[]
  const panel=new PanelAi({port:()=>1,active:()=>run,windows:()=>1,emit:(_,m)=>{
    sent.push(m)
    if(m.action==='list')panel.reply(m.id,{open:true,tabs:[{id:'1',url,current:true}]})
    if(m.action==='text')panel.reply(m.id,{text:'字'.repeat(13000)})
    if(m.action==='act')panel.reply(m.id,{url})
  }})
  panel.of('a')
  return {sent,call:(name,args)=>panel.call('a',name,args)}
}

test('打开、查看和操作右侧栏时所有请求都能随本轮停止',async()=>{
  const run={o:{}},panel=new PanelAi({active:()=>run,port:()=>1})
  panel.of('a')
  const actions=[]
  panel.request=async(id,action,data,current)=>{
    assert.equal(current,run)
    actions.push(action)
    return {open:true,tabs:[{id:'1',url:'http://localhost/',current:true}],text:'ok'}
  }
  await panel.open('a',run,{target:'http://localhost/'})
  await panel.look('a',run,{what:'text'})
  await panel.act('a',run,{do:'reload'})
  assert.deepEqual(actions,['open','list','text','list','act'])
})

test('网页正文保留前 12000 字',async()=>{
  const {call}=localPage()
  const r=await call('panel_look',{what:'text'})
  assert.equal(r.content[0].text.match(/字{2,}/)[0].length,12000)
})

test('等标签列表时停止，不再发出网页操作',async()=>{
  const run={o:{}}
  const {sent,call}=localPage(run)
  const result=call('panel_act',{do:'reload'})
  run.stopped=true
  assert.equal((await result).isError,true)
  assert.deepEqual(sent.map(m=>m.action),['list'])
})

test('手机和电脑同时开着：听电脑上总管的；只有手机就用手机的',async()=>{
  const url='http://localhost/',tabs=id=>({open:true,tabs:[{id,url,current:true}]})
  const make=(windows,answer)=>{
    const panel=new PanelAi({port:()=>1,active:()=>({o:{}}),windows:()=>windows,waitMs:300,emit:(_,m)=>answer(panel,m)})
    panel.of('a')
    return async what=>(await panel.call('a','panel_look',{what})).content[0].text
  }
  const phone=(p,m)=>p.reply(m.id,{...m.action==='list'?tabs('手机'):{error:'app'},plain:true})
  const both=make(2,(p,m)=>{phone(p,m);setTimeout(()=>p.reply(m.id,m.action==='list'?tabs('电脑'):m.tab==='电脑'?{text:'正文'}:{error:'changed'}),30)})
  assert.match(await both('text'),/正文/)
  const alone=make(2,(p,m)=>{phone(p,m);p.reply(m.id,{away:true})})
  assert.match(await alone('list'),/正在看/)
  assert.match(await alone('text'),/联网工具/)
  const asleep=make(2,phone) // 另一台手机锁着屏，一直不回
  assert.match(await asleep('list'),/正在看/)
})

// 一个假窗口：连上推送，按 answer 回话
async function windowOf(app,answer){
  const stop=new AbortController()
  const res=await fetch(app.url+'/api/events?ui=1',{signal:stop.signal})
  ;(async()=>{
    let text=''
    for await(const chunk of res.body){
      text+=Buffer.from(chunk)
      for(let m;m=/event: panel\ndata: (.*)\n\n/.exec(text);text=text.slice(m.index+m[0].length)){
        const ask=JSON.parse(m[1]),body=answer(ask)
        if(body)await fetch(app.url+'/api/panel/'+ask.id,{method:'POST',headers:{'x-ai-hub':'1'},body:JSON.stringify(body)})
      }
    }
  })().catch(()=>{})
  return ()=>stop.abort()
}

test('AI 用右侧栏：钥匙、越界、先问、多窗口、截图',async()=>{
  const env=makeEnv('hub-panel-'),log=path.join(env.root,'log'),cwd=path.join(env.root,'项目')
  fs.mkdirSync(cwd)
  fs.writeFileSync(path.join(cwd,'a.txt'),'a')
  fs.writeFileSync(path.join(env.root,'out.txt'),'secret')
  const app=await startApp(env,{cli:makeCli(log)})
  const closers=[]
  try{
    const gate=path.join(env.root,'gate')
    const res=await post(app,'/api/chats',{provider:'claude',cwd,text:'WAIT:'+gate})
    assert.equal(res.status,202,res.body)
    const {threadId}=res.json()
    const args=await waitUntil(()=>readLog(log).find(x=>x.event==='start'&&x.args.includes('--mcp-config'))?.args,{label:'mcp-config'})
    const {url,headers}=JSON.parse(args[args.indexOf('--mcp-config')+1]).mcpServers['ai-hub']
    const rpc=(body,more={})=>fetch(url,{method:'POST',headers:{...headers,...more},body:JSON.stringify({jsonrpc:'2.0',id:1,...body})})
    const call=async(name,args)=>{const r=(await (await rpc({method:'tools/call',params:{name,arguments:args}})).json()).result;return {error:!!r.isError,text:r.content[0].text,content:r.content}}
    assert.equal((await rpc({method:'ping'},{Authorization:'Bearer '+'0'.repeat(64)})).status,403)
    assert.equal((await rpc({method:'ping'},{origin:'http://127.0.0.1'})).status,403)
    assert.match((await (await rpc({method:'initialize',params:{}})).json()).result.instructions,/AI 总管/)
    assert.deepEqual((await (await rpc({method:'tools/list'})).json()).result.tools,TOOLS)
    assert.match((await call('panel_look',{})).text,/没开着/)

    const seen=[]
    let page='https://example.com/a?token=x',tab='1',mute=false
    closers.push(await windowOf(app,()=>({away:true})))
    closers.push(await windowOf(app,ask=>{
      seen.push(ask)
      if(ask.threadId!==threadId)return {away:true}
      if(ask.action==='list')return {open:true,tabs:[{id:tab,kind:'product',title:'例子',url:page,current:true}]}
      if(ask.action==='shot')return {image:'data:image/jpeg;base64,AAAA'}
      if(ask.action==='text')return {text:'你好',items:[{kind:'按钮',name:'下一步'},{kind:'按钮',name:'提交订单'},{kind:'密码框',name:'密码'},{kind:'输入框',name:'留言'},{kind:'下拉框',name:'口味'},{kind:'按钮',name:'Absenden',submit:true}]}
      if(ask.action==='act'&&mute)return null
      if(ask.action==='act')return ask.text==='没有'?{error:'options',options:['甜','咸']}:{title:'新页',url:page}
      return {behind:false}
    }))
    await waitUntil(async()=>/例子/.test((await call('panel_look',{})).text),{label:'two windows'})
    assert.doesNotMatch((await call('panel_look',{})).text,/token/)
    for(const target of ['../out.txt',path.join(env.root,'out.txt'),'没有.txt','.'])assert.ok((await call('panel_open',{target})).error,target)
    assert.equal((await call('panel_open',{target:path.join(cwd,'a.txt'),line:3})).error,false)
    assert.deepEqual([seen.at(-1).path,seen.at(-1).line],['a.txt',3])
    assert.equal((await call('panel_open',{target:'http://localhost:3000/x'})).error,false)

    const answer=async choice=>{
      const item=await waitUntil(async()=> (await app.req({path:'/api/approvals'})).json().items[0],{label:'approval'})
      await post(app,'/api/approvals/'+item.id+'/resolve',{choice})
      return item
    }
    let asked=call('panel_look',{what:'text'})
    const item=await answer('deny')
    assert.equal(item.detail,'https://example.com/a')
    assert.match((await asked).text,/没有同意/)
    asked=call('panel_look',{what:'text'})
    await answer('allow')
    assert.match((await asked).text,/资料[\s\S]*你好/)
    const shot=await call('panel_look',{what:'shot'}) // 同一个网站刚同意过，不再问
    assert.deepEqual(shot.content[1],{type:'image',data:'AAAA',mimeType:'image/jpeg'})
    // 点和填：编号要先看过；别的网站先问；收不回来的每次都问；密码框不填
    const act=args=>call('panel_act',args),pending=async()=>(await app.req({path:'/api/approvals'})).json().items.length
    assert.match((await act({do:'click',on:9})).text,/先用/)
    assert.match((await act({do:'type',on:2,text:'x'})).text,/自己填/)
    asked=act({do:'click',on:0})
    assert.match((await answer('allow-session')).detail,/「下一步」/)
    assert.match((await asked).text,/做了/)
    assert.deepEqual([seen.at(-1).op,seen.at(-1).index,seen.at(-1).label],['click',0,'下一步'])
    assert.equal((await act({do:'click',on:0})).error,false)
    assert.equal(await pending(),0)
    for(const on of [1,1,5]){
      asked=act({do:'click',on})
      await answer('allow-session')
      assert.equal((await asked).error,false)
    }
    asked=act({do:'type',on:3,text:'你好',enter:true})
    assert.match((await answer('deny')).detail,/你好 ⏎/)
    assert.match((await asked).text,/没有同意/)
    asked=act({do:'type',on:4,text:'没有'})
    await answer('allow-session')
    assert.match((await asked).text,/甜、咸/)
    tab='2' // 同一个网站的另一个标签，编号不通用
    assert.match((await act({do:'click',on:0})).text,/先用/)
    tab='1'
    page='https://other.example/'
    assert.match((await act({do:'click',on:0})).text,/先用/)
    page='http://localhost:3000/'
    mute=true // 窗口不回话时点停止，不用等满 20 秒
    asked=act({do:'scroll'})
    await waitUntil(()=>seen.at(-1).action==='act',{label:'act sent'})
    const began=Date.now()
    await post(app,'/api/threads/'+threadId+'/stop',{})
    assert.match((await asked).text,/停下/)
    assert.ok(Date.now()-began<5000)
    await waitUntil(()=>seen.at(-1).action==='drop',{label:'drop'})
    fs.writeFileSync(gate,'')
    await waitUntil(async()=>!(await app.req({path:'/api/threads/'+threadId+'/run'})).json().active,{label:'done'})
    assert.match((await call('panel_look',{})).text,/结束/)
  }finally{for(const c of closers)c();await app.close();env.cleanup()}
})

test('Gemini 只自动放行总管自己的工具',()=>{
  const ask=(name,server,tool='panel_look')=>ownTool({toolCall:{name,rawInput:{ServerName:server,ToolName:tool}},options:[{kind:'allow_once',optionId:'x'}]})
  assert.equal(ask('call_mcp_tool','ai-hub'),true)
  assert.equal(ask('call_mcp_tool','ai-hub_594fd837'),true)
  assert.equal(ask('call_mcp_tool','ai-hub','rm'),false)
  assert.equal(ask('call_mcp_tool','other'),false)
  assert.equal(ask('run_command','ai-hub'),false)
})
