import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../server/db.mjs'
import {flows} from '../server/flows.mjs'
import {flowProjects,flowSections,flowHighlights} from '../web/ui.js'
import {makeEnv,startApp} from './helper.mjs'

function fixture(t){
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  function thread(id,project=null,origin='app',parent=null){
    db.prepare("INSERT INTO threads(id,title,project,machine,current_ref,updated_at) VALUES(?,?,?,'m',?,1)").run(id,id,project,id)
    db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version,parent_native_id) VALUES(?,?,'claude',?,?,'m',1,?)").run(id,id,origin,id,parent)
  }
  function say(id,at,text){
    db.prepare("INSERT INTO items(id,thread_id,native_ref,kind,author,text,created_at,ord) VALUES(?,?,?,'message','claude',?,?,?)").run(id+at,id,id,text,at,at)
  }
  function call(id,at,name,input,output){
    db.prepare("INSERT INTO items(id,thread_id,native_ref,native_key,kind,author,tool_name,tool_input,tool_output,created_at,ord) VALUES(?,?,?,?,'tool','claude',?,?,?,?,?)").run(id+at,id,id,id+at,name,JSON.stringify(input),output,at,at)
  }
  return {env,db,thread,say,call,flow:flows(db)}
}

test('工具返回 failed 时派活显示错误',t=>{
  const {db,thread,call,flow}=fixture(t)
  thread('root')
  call('root',1,'mcp__gpt__ask_gpt',{task:'检查文件'},'失败')
  db.prepare("UPDATE items SET tool_status='failed'").run()
  assert.equal(flow.one('root').steps[0].status,'error')
})

test('派活报错后，子会话刚更新也应显示错误',t=>{
  const {db,thread,call,flow}=fixture(t)
  thread('root')
  thread('root/agent-abc',null,'subagent')
  call('root',1,'Agent',{prompt:'检查文件'},'agentId: abc')
  db.prepare("UPDATE items SET tool_status='error'").run()
  db.prepare('UPDATE threads SET updated_at=?').run(Date.now())
  assert.equal(flow.one('root').steps[0].status,'error')
})

test('Jev 还在判断时显示进行中',t=>{
  const {db,thread,call,flow}=fixture(t)
  thread('root')
  call('root',Date.now(),'mcp__jev__ask_jev',{questions:{x:{instructions:'检查文件'}}},null)
  db.prepare("UPDATE items SET tool_status='running'").run()
  assert.equal(flow.one('root').steps[0].status,'running')
})

test('Jev 长回答只搜流程里展示的部分',t=>{
  const {thread,call,flow}=fixture(t)
  thread('root')
  call('root',1,'mcp__jev__ask_jev',{questions:{x:{instructions:'检查文件'}}},JSON.stringify({answers:{x:{choice:'字'.repeat(3000)+'隐藏末尾'}}}))
  assert.equal(flow.search('隐藏末尾').results.length,0)
  assert.equal(flow.one('root').steps[0].answer,'x：'+'字'.repeat(2998)+'…')
})

test('Jev 问题为空项时仍能查看和搜索其他步骤',t=>{
  const {thread,call,flow}=fixture(t)
  thread('root')
  call('root',1,'mcp__jev__ask_jev',{questions:{x:null}},'参数错误')
  call('root',2,'Agent',{prompt:'检查项目'},'完成')
  assert.equal(flow.one('root').steps[1].answer,'完成')
  assert.equal(flow.search('检查项目').results.length,1)
})

test('派活参数误传对象时仍能查看其他步骤',t=>{
  const {thread,call,flow}=fixture(t)
  thread('root')
  call('root',1,'Agent',{prompt:{text:'检查文件'}},'参数错误')
  call('root',2,'Agent',{prompt:'检查项目'},'完成')
  assert.equal(flow.one('root').steps[1].answer,'完成')
})

test('子会话按最上层项目归并，只取最近命中，排除普通聊天和密钥',t=>{
  const {thread,say,flow}=fixture(t)
  thread('root','甲')
  thread('child','乙','subagent','root')
  thread('nested',null,'subagent','child')
  thread('lost',null,'subagent')
  say('root',9,'普通聊天 检查结果')
  say('nested',1,'检查结果')
  say('nested',2,'新检查结果 % _ " \\ sk-abcdefghijklmnopqrstuv')
  say('lost',3,'检查结果')
  assert.deepEqual(flow.list().map(r=>r.project),['甲',null])
  const [r]=flow.search(' 检查结果 ','甲').results
  assert.deepEqual([r.flowId,r.childThreadId,r.itemId,r.ord,r.hits],['root','nested','nested2',2,2])
  assert.ok(r.snippet.includes('[已遮住]'))
  assert.equal(flow.search('检查结果','乙').results.length,0)
  assert.equal(flow.search('检查结果','').results[0].flowId,'unlinked')
  for(const term of ['普通聊天','abcdef','  ','x','%x','_x'])assert.deepEqual(flow.search(term),{results:[],more:false})
  for(const term of ['新','新检','%','_','"','\\','_ "'])assert.equal(flow.search(term).results.length,1)
})

test('先按项目过滤再限制 50 条，未关联的派活和 Jev 只搜展示的问答',t=>{
  const {thread,call,flow}=fixture(t)
  thread('a','甲');thread('b')
  for(let n=1;n<=51;n++)call('a',n,'Agent',{prompt:'派活测试'},'收到')
  call('b',0,'Agent',{prompt:'/plan 派活测试',private:'隐藏字段'},'步骤回复')
  call('b',1,'mcp__jev__ask_jev',{questions:{x:{instructions:'判断对错'}}},'{"answers":{"x":{"choice":"通过"}}}')
  const all=flow.search('派活测试')
  assert.equal(all.more,true)
  assert.equal(all.results.length,50)
  assert.equal(all.results[0].stepId,'a51')
  const only=flow.search('派活测试','')
  assert.equal(only.more,false)
  assert.deepEqual(only.results.map(r=>[r.stepId,r.childThreadId,r.itemId,r.snippet]),[['b0',null,null,'派活测试']])
  for(const q of ['隐藏字段','/plan','instructions'])assert.equal(flow.search(q).results.length,0)
  for(const q of ['判断','通过','步骤回复'])assert.equal(flow.search(q).results.length,1)
})

test('多条链取最近一次派活，接口按项目查询',async t=>{
  const {env,thread,say,call}=fixture(t)
  thread('b','乙');thread('b/agent-abc',null,'subagent')
  // 相同原厂会话前缀下的两次调用
  thread('b/early','甲')
  call('b/early',1,'Agent',{prompt:'已委派'},'agentId: abc')
  call('b',2,'Agent',{prompt:'已委派'},'agentId: abc')
  say('b/agent-abc',3,'项目验收')
  const app=await startApp(env)
  try{
    const get=async project=>(await app.req({path:'/api/flow-search?'+new URLSearchParams({q:'项目验收',project})})).json()
    assert.deepEqual(await get('甲'),{results:[],more:false})
    assert.equal((await get('乙')).results[0].flowId,'b')
  }finally{await app.close()}
})

test('项目按最近动静排序，分段随范围变化，标记按原文切分',()=>{
  const rows=[{project:'甲',title:'甲组',updatedAt:1},{project:null,title:'无',updatedAt:2},{project:'甲',title:'新',updatedAt:3}]
  assert.deepEqual(flowProjects(rows).map(p=>[p.name,p.count]),[['甲',2],['没有项目',1]])
  assert.deepEqual(flowSections(rows,'甲',null,[{}]).map(s=>s[0]),['项目','标题','聊天内容'])
  assert.deepEqual(flowSections(rows,'甲','甲',[]).map(s=>s[0]),['标题'])
  assert.deepEqual(flowSections(rows,'甲','',[]),[])
  assert.deepEqual(flowHighlights('<a>A%a%','a%').map(p=>[p.text,p.hit]),[['<a>',false],['A%',true],['a%',true]])
  assert.deepEqual(flowHighlights('İstanbul 文档','文').filter(p=>p.hit).map(p=>p.text),['文'])
})

test('回答很长、密钥正好被截断时，搜不出它的开头',t=>{
  const {thread,call,flow}=fixture(t)
  thread('a')
  call('a',1,'Agent',{prompt:'已委派'},'字'.repeat(2989)+' sk-abcdefghijklmnopqrstuv')
  assert.equal(flow.search('sk-abcdef').results.length,0)
  assert.equal(flow.search('已委派').results.length,1)
})
