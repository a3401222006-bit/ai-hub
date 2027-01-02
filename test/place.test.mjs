import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {open} from '../server/db.mjs'
import {scan} from '../server/importer.mjs'
import {projectOf} from '../server/place.mjs'
import {makeEnv,writeLines,codexPath,antigravityPath} from './helper.mjs'

test('没选文件夹的不算项目，仓库里的子文件夹算仓库',t=>{
  const env=makeEnv('hub-place-'),repo=path.join(env.root,'repo'),sub=path.join(repo,'games','方舟'),guide=path.join(env.root,'guide'),deep=path.join(guide,'a','b'),tree=path.join(repo,'.claude','worktrees','x'),own=path.join(repo,'wt')
  t.after(()=>env.cleanup())
  for(const d of [path.join(repo,'.git'),sub,tree,own,path.join(deep,'.git')])fs.mkdirSync(d,{recursive:true})
  for(const d of [tree,own])fs.writeFileSync(path.join(d,'.git'),'gitdir: x')
  fs.writeFileSync(path.join(guide,'CLAUDE.md'),'x')
  const p=cwd=>projectOf(env.home,cwd)
  for(const cwd of ['C:\\Users\\me','/Users/me','/home/me/','C:\\Users\\me\\Documents\\Codex\\2026-08-17\\zhe-g',
    'C:\\Users\\me\\AppData\\Local\\Claude-Data\\x\\scratch-workspaces\\a\\b\\scratch-2026-11-27-80e840',null])assert.equal(p(cwd),null,cwd)
  assert.deepEqual(['C:\\Users\\me\\Documents\\ChatGPT\\毕设','/Users/me/app',sub,tree,own,deep].map(p),['毕设','app','repo','repo','wt','guide'])
})
test('别的程序一次性发起的不进主列表，自己聊的留着',t=>{
  const env=makeEnv('hub-exec-'),db=open(env.home),at='2026-12-24T02:43:36.000Z'
  t.after(()=>{db.close();env.cleanup()})
  const codex=(id,originator)=>writeLines(codexPath(env.sourceHome,'2026','12','24','rollout-2026-12-24T02-43-36-'+id+'.jsonl'),[
    {type:'session_meta',timestamp:at,payload:{cwd:'C:\\work\\x',source:'exec',originator}},
    {type:'event_msg',timestamp:at,payload:{type:'item_completed',item:{id:'m',type:'UserMessage',content:[{type:'Text',text:'hi'}]}}}])
  const A='01a2a437-4b87-74d3-9ded-7a646f930cf9',B='01a2a437-537e-7263-acda-c58da8d1c11c'
  codex(A,'codex_exec');codex(B,'ai-hub')
  writeLines(path.join(env.sourceHome,'.claude','projects','p','human.jsonl'),[{type:'user',uuid:'h',timestamp:at,cwd:'C:\\work\\x',entrypoint:'sdk-cli',origin:{kind:'human'},message:{role:'user',content:'手机上只说一句'}}])
  const claude=(id,n)=>writeLines(path.join(env.sourceHome,'.claude','projects','p',id+'.jsonl'),Array.from({length:n},(_,i)=>(
    {type:'user',uuid:id+i,timestamp:at,cwd:'C:\\work\\x',entrypoint:'sdk-cli',message:{role:'user',content:'第'+i}})))
  claude('one',1);claude('phone',2)
  for(const id of ['g1','g2','g3','g4'])writeLines(antigravityPath(env.sourceHome,id).replace('antigravity','antigravity-cli'),[{step_index:0,type:'USER_INPUT',source:'USER_EXPLICIT',created_at:at,content:'<USER_REQUEST>\nhi\n</USER_REQUEST>'}])
  const s=new DatabaseSync(path.join(env.sourceHome,'.gemini','antigravity-cli','conversation_summaries.db'))
  s.exec("CREATE TABLE conversation_summaries(conversation_id,title,source,parent_conversation_id);INSERT INTO conversation_summaries VALUES('g1','','CORTEX_TRAJECTORY_SOURCE_CLI',''),('g2','聊天','CORTEX_TRAJECTORY_SOURCE_CLI',''),('g3','','','g2')")
  const origins=()=>Object.fromEntries(db.prepare('SELECT native_id i,origin o FROM natives').all().map(r=>[r.i.slice(-5),r.o]))
  scan(db,env.sourceHome,undefined,true,env.home)
  const want={'30cf9':'exec','1c11c':'app',one:'exec',phone:'app',human:'app',g1:'exec',g2:'app',g3:'exec',g4:'app'}
  assert.deepEqual(origins(),want)
  const seq=()=>db.prepare('SELECT max(seq) s FROM events').get().s,was=seq()
  scan(db,env.sourceHome,undefined,true,env.home)
  assert.deepEqual([origins(),seq()],[want,was]) // 没变化就不打扰界面
  claude('one',2);s.exec("UPDATE conversation_summaries SET title='起了名' WHERE conversation_id='g1'");s.close()
  scan(db,env.sourceHome,undefined,true,env.home)
  assert.deepEqual([origins().one,origins().g1],['app','app']) // 接着聊了就放回来
})
