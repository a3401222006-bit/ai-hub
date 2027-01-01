import {test,assert,makeEnv,startApp,makeCli,path,fs,readLog,post,waitUntil} from './chat-helper.mjs'
import {TOOLS} from '../server/panelai.mjs'
import {ownTool} from '../server/approvals.mjs'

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
    let page='https://example.com/a?token=x'
    closers.push(await windowOf(app,()=>({away:true})))
    closers.push(await windowOf(app,ask=>{
      seen.push(ask)
      if(ask.threadId!==threadId)return {away:true}
      if(ask.action==='list')return {open:true,tabs:[{id:'1',kind:'product',title:'例子',url:page,current:true}]}
      if(ask.action==='shot')return {image:'data:image/jpeg;base64,AAAA'}
      if(ask.action==='text')return {text:'你好'}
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
