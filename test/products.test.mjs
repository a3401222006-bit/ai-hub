import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {makeEnv,writeFile,writeLines,claudePath,codexPath,antigravityPath,startApp} from './helper.mjs'

test('成品跨轮次收集、去重，外部文件只能按本会话记录只读预览',async t=>{
  const env=makeEnv()
  let app
  t.after(async()=>{try{await app?.close()}finally{env.cleanup()}})
  const cwd=path.join(env.root,'work'),outside=path.join(env.root,'sent')
  const html=writeFile(path.join(outside,'page.html'),'<p>demo</p>')
  const png=writeFile(path.join(outside,'a.png'),'image')
  const sibling=writeFile(path.join(outside,'other.txt'),'private')
  const bad=[path.join(outside,'.env'),path.join(outside,'id_rsa'),path.join(env.home,'private.txt'),
    path.join(outside,'a.txt:x'),String.raw`\\server\share\a.txt`,path.join(outside,'link','a.txt')]
  const secret=writeFile(path.join(outside,'.hidden','a.txt'),'hidden')
  try{fs.symlinkSync(path.dirname(secret),path.join(outside,'link'),process.platform==='win32'?'junction':'dir')}
  catch(e){
    if(e.code!=='EPERM')throw e
    const real=fsp.realpath
    t.mock.method(fsp,'realpath',(p,...args)=>p===bad.at(-1)?Promise.resolve(secret):real(p,...args))
  }
  const lines=[{type:'user',uuid:'u',cwd,message:{content:'开始'}}]
  function tool(name,input,content,is_error=false){
    const id='tool'+lines.length
    lines.push({type:'assistant',uuid:'a'+id,message:{content:[{type:'tool_use',id,name,input}]}})
    if(content)lines.push({type:'user',uuid:'r'+id,message:{content:[{type:'tool_result',tool_use_id:id,content,is_error}]}})
  }
  tool('Write',{file_path:'old.md'})
  for(let j=0;j<5000;j++)tool('Read',{file_path:'ignore.txt'})
  tool('Write',{file_path:png})
  tool('Write',{file_path:path.join(outside,'omit.md')})
  tool('Write',{file_path:'a.md'})
  tool('Write',{file_path:path.join(cwd,'a.md')})
  tool('Write',{file_path:'failed.md'},'failure',true)
  tool('SendUserFile',{padding:'x'.repeat(5000),files:[png,...bad,html].map(path=>({path,caption:'y'.repeat(250)}))},'未送达')
  const url='https://claude.ai/public/artifacts/example-'
  tool('Bash',{},JSON.stringify({artifactUrl:url+'bash'}))
  tool('mcp__docs__create',{},JSON.stringify({artifactUrl:'https://claude.ai/…'}))
  tool('mcp__docs__create',{},JSON.stringify({artifactUrl:'https://claude.ai/artifact/short'}))
  tool('Artifact',{action:'publish',file_path:html,title:'发布'},url+'1')
  tool('Artifact',{action:'publish',asset:true},url+'skip')
  tool('mcp__claude-artifacts__publish_files',{files:[{as:'index.html',path:sibling}]},url+'2')
  tool('mcp__claude-artifacts__publish_version',{url:url+'3'})
  tool('mcp__claude-artifacts__edit_version',{title:'更新'},url+'3')
  tool('mcp__docs__create',{},JSON.stringify({padding:'x'.repeat(4100),artifactUrl:'https://claude.ai/artifact/abcd1234'}))
  tool('mcp__visualize__show_widget',{title:'互动',widget_code:'x'.repeat(5000)})
  writeLines(claudePath(env.sourceHome,'p','one.jsonl'),lines)
  const uuid='00000000-0000-4000-8000-000000000001'
  const event=(type,data)=>({type:'event_msg',payload:{type:'item_completed',item:{type,id:type,...data}}})
  const marker='\ue200visualize\ue202'+JSON.stringify({path:html,title:'动画'})+'\ue201'
  writeLines(codexPath(env.sourceHome,'2026','01','01','rollout-2026-01-01T00-00-00-'+uuid+'.jsonl'),[
    {type:'session_meta',payload:{id:uuid,cwd}},event('UserMessage',{text:'演示'}),
    event('AgentMessage',{text:marker+marker}),event('FileChange',{changes:[{path:'demo.pdf',kind:'add'}]})
  ])
  writeLines(antigravityPath(env.sourceHome,'demo'),[
    {type:'USER_INPUT',step_index:1,content:'生成'},
    {type:'PLANNER_RESPONSE',step_index:2,tool_calls:[{name:'write_file',args:{path:path.join(cwd,'report.csv')}}]}
  ])
  app=await startApp(env,{cli:{}})
  // Antigravity 的导入器不记工作目录，补上绑定项目后的状态。
  const db=new DatabaseSync(path.join(env.home,'hub.db'))
  try{db.prepare("UPDATE natives SET cwd=? WHERE provider='antigravity'").run(cwd)}finally{db.close()}
  const get=(id,s)=>app.req({path:'/api/threads/'+id+'/'+s})
  const threads=(await app.req({path:'/api/threads'})).json().threads
  const all={}
  for(const thread of threads){
    const start=performance.now()
    const res=await get(thread.id,'products')
    const elapsed=performance.now()-start
    if(thread.provider==='claude')t.diagnostic('5000 条普通工具记录加成品查询 '+elapsed.toFixed(1)+' ms')
    assert.ok(elapsed<1000)
    assert.equal(res.status,200,res.text)
    const {items}=res.json()
    assert.ok(items.length,JSON.stringify(thread))
    all[items[0].provider]={id:thread.id,items}
  }
  const {id,items}=all.claude
  assert.deepEqual(items.map(i=>i.title),['互动','在线文档','更新','发布的网页','发布','a.png',...bad.map(p=>path.basename(p)),'a.md','old.md'])
  assert.equal(items[3].path,sibling)
  assert.equal(items[4].path,html)
  assert.equal(items[5].note.length,200)
  assert.equal(items[5].inside,false)
  assert.equal(items.at(-1).inside,true)
  assert.deepEqual(all.codex.items.map(i=>i.title),['demo.pdf','动画','动画'])
  assert.equal(all.antigravity.items[0].title,'report.csv')
  const view=(i,thread=id)=>get(thread,'product?item='+i.item+'&n='+i.n+'&path='+encodeURIComponent(sibling))
  assert.equal((await view(items[5],all.codex.id)).status,404)
  for(const i of items.slice(6,-2))assert.equal((await view(i)).status,403,i.path)
  for(const i of [items[4],items[5]]){
    const res=await view(i)
    assert.equal(res.status,200,res.text)
    const v=res.json()
    assert.equal(v.readOnly,true)
    const r=await fetch(v.url)
    assert.equal(r.status,200)
    assert.match(await r.text(),i.path===html?/demo/:/image/)
    assert.ok([403,404].includes((await fetch(new URL('other.txt',v.url))).status))
  }
})
