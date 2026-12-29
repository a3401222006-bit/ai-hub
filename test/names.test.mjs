import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {open} from '../server/db.mjs'
import {scan} from '../server/importer.mjs'
import {projects} from '../server/names.mjs'
import {projectName,setProjectNames} from '../web/ui.js'
import {makeEnv,writeFile,writeLines,codexPath,antigravityPath} from './helper.mjs'

const A='01a2a437-4b87-74d3-9ded-7a646f930cf9',B='01a2a437-537e-7263-acda-c58da8d1c11c',C='01a2a70c-734c-7af0-8a02-bb14e1d87b94'
test('GPT 会话用它自己的标题：没有第一句话的也有名字，改名跟着变，自己起的名不盖',t=>{
  const env=makeEnv('hub-names-'),file=id=>codexPath(env.sourceHome,'2026','12','24','rollout-2026-12-24T02-43-36-'+id+'.jsonl')
  const say=(id,text,source='cli')=>writeLines(file(id),[
    {type:'session_meta',timestamp:'2026-12-24T02:43:36.000Z',payload:{cwd:'C:\\work\\x',source}},
    {type:'event_msg',timestamp:'2026-12-24T02:43:37.000Z',payload:{type:'item_completed',item:{id:'m',type:text?'UserMessage':'AgentMessage',content:[{type:'Text',text:text||'好的'}]}}}])
  const names=(...rows)=>writeFile(path.join(env.sourceHome,'.codex','session_index.jsonl'),rows.map(([id,thread_name])=>JSON.stringify({id,thread_name})).join('\n')+'\n{"id":"半')
  say(A,'');say(B,'用来复习的真题有多少');say(C,'检查一下',{subagent:'review'})
  const db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  const title=id=>db.prepare('SELECT t.title FROM threads t JOIN natives n ON n.thread_id=t.id WHERE n.native_id LIKE ?').get('%'+id).title
  scan(db,env.sourceHome)
  assert.deepEqual([title(A),title(B)],['未命名','用来复习的真题有多少'])

  names([A,'旧名'],[A,'ELEC3207 复习'],[B,'ELEC3232 复习'],[C,'Guardian review'])
  scan(db,env.sourceHome)
  assert.deepEqual([title(A),title(B),title(C)],['ELEC3207 复习','ELEC3232 复习','检查一下'])

  db.prepare("UPDATE threads SET title='我起的',title_by_user=1 WHERE title='ELEC3207 复习'").run()
  names([A,'又改了'],[B,'又改了'])
  fs.appendFileSync(file(B),JSON.stringify({type:'event_msg',timestamp:'2026-12-24T02:44:00.000Z',payload:{type:'item_completed',item:{id:'m2',type:'UserMessage',content:[{type:'Text',text:'继续'}]}}})+'\n')
  scan(db,env.sourceHome)
  assert.deepEqual([title(A),title(B)],['我起的','又改了'])
  const seq=db.prepare('SELECT max(seq) s FROM events').get().s
  scan(db,env.sourceHome)
  assert.equal(db.prepare('SELECT max(seq) s FROM events').get().s,seq)
})
test('Antigravity 桌面版的会话用它自己的标题，改名跟着变',t=>{
  const env=makeEnv('hub-names-'),dir=path.join(env.sourceHome,'.gemini','antigravity','annotations')
  for(const id of ['ag-1','ag-2'])writeLines(antigravityPath(env.sourceHome,id),[{step_index:0,type:'USER_INPUT',source:'USER',created_at:'2026-01-01T00:00:01.000Z',content:'帮我看看'}])
  const db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  const title=id=>db.prepare('SELECT t.title FROM threads t JOIN natives n ON n.thread_id=t.id WHERE n.native_id=?').get(id).title
  const save=text=>{writeFile(path.join(dir,'ag-1.pbtxt'),text);scan(db,env.sourceHome);return title('ag-1')}
  assert.equal(save('last_user_view_time:{seconds:1}'),'帮我看看')
  assert.equal(save('title:"PCM \\"驱动\\" 报告" last_user_view_time:{seconds:1}'),'PCM "驱动" 报告')
  assert.equal(save('title:"\\346\\212\\245\\345\\221\\212 2"'),'报告 2')
  assert.equal(title('ag-2'),'帮我看看')
})
test('ChatGPT 项目显示真名；读不到就照旧',t=>{
  const env=makeEnv('hub-names-')
  t.after(()=>env.cleanup())
  const id='g-p-6aad8e2831a0'
  assert.deepEqual(projects(env.sourceHome,1),{})
  fs.mkdirSync(path.join(env.sourceHome,'.codex'),{recursive:true})
  const db=new DatabaseSync(path.join(env.sourceHome,'.codex','state_5.sqlite'))
  db.exec('CREATE TABLE projects(id,name,metadata)')
  db.prepare('INSERT INTO projects VALUES(?,?,?)').run('1','学校事务',JSON.stringify({'codex.chatGptBacking':JSON.stringify({projectId:id})}))
  db.prepare('INSERT INTO projects VALUES(?,?,?)').run('2','没绑定','{}')
  db.close()
  assert.deepEqual(projects(env.sourceHome,40000),{[id]:'学校事务'})
  assert.equal(projectName(id),'ChatGPT 项目')
  assert.equal(setProjectNames({[id]:'学校事务'}),true)
  assert.equal(setProjectNames({[id]:'学校事务'}),false)
  assert.equal(projectName(id),'学校事务')
  setProjectNames()
})

import {claudeNest} from '../server/names.mjs'
test('桌面版去重、跳过坏文件和缺失父级、刷新缓存',()=>{
  const env=makeEnv(),root=env.sourceHome
  const file=(id,base='.config/Claude')=>path.join(root,base,'claude-code-sessions/a/b/local_'+id+'.json')
  const data=(id,parent)=>JSON.stringify({sessionId:'local_'+id,cliSessionId:id,spawnedFrom:parent&&{sessionId:'local_'+parent}})
  try{
    writeFile(file('a'),data('a'))
    writeFile(file('b'),data('b','missing'))
    writeFile(file('bad'),'{')
    writeFile(file('c'),data('c','b'))
    fs.utimesSync(file('c'),1,1)
    const copy=writeFile(file('c','AppData/Local/Claude-Data/x'),data('c','a'))
    assert.deepEqual([...claudeNest(root)],[['c','a']])
    writeFile(copy,data('c','b')+' ')
    assert.deepEqual([...claudeNest(root)],[['c','b']])
    writeFile(copy,'{"sessionId":') // 正好写到一半：先用上次的
    assert.deepEqual([...claudeNest(root)],[['c','b']])
    fs.rmSync(copy)
    assert.deepEqual([...claudeNest(root)],[['c','b']]) // 还有旧目录里那份
  }finally{env.cleanup()}
})
