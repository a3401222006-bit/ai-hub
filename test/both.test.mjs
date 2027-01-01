import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {makeEnv,writeFile,writeLines,waitUntil} from './helper.mjs'
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {busy,missing,ours} from '../server/both.mjs'
import {strip,repair} from '../server/card.mjs'
import * as codex from '../server/runners/codex.mjs'

const fake=fileURLToPath(new URL('./fake-cli.mjs',import.meta.url))
function rig(t){
  const env=makeEnv(),cwd=path.join(env.root,'work'),log=path.join(env.sourceHome,'.claude','projects',cwd.replace(/[^a-zA-Z0-9]/g,'-'),'log')
  fs.mkdirSync(cwd)
  process.env.AI_HUB_SOURCE_HOME=env.sourceHome
  const cmd=id=>[process.execPath,fake,id,'--log',log]
  const db=open(env.home),chat=new Chat(db,{...env,cli:{claude:cmd('claude'),codex:cmd('codex'),antigravity:cmd('agy')}})
  chat.snaps.take=async()=>null
  chat.snaps.diff=async()=>[]
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const logs=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
  const create=async(provider,text)=>{
    const [, {threadId:id}]=await chat.create({provider,text,cwd,permission:'full'})
    await chat.active.get(id)?.finished // 机器快的话已经答完了
    db.prepare('UPDATE natives SET path=? WHERE thread_id=?').run(file,id)
    db.prepare('UPDATE threads SET updated_at=? WHERE id=?').run(Date.now()+6000,id)
    return id
  }
  const file=writeFile(log+'.desktop','')
  const run=opts=>codex.run({cmd:cmd('codex'),cwd,nativeId:'thread',nativePath:file,text:'问题',onProc(){},live:{tool(){},text(){}},...opts})
  return {run,log,logs,file,create,chat,db}
}
const event=payload=>JSON.stringify({type:'event_msg',payload})+'\n'
const response=payload=>JSON.stringify({type:'response_item',payload})+'\n'
const picked=client_id=>event({type:'item_completed',turn_id:'t',item:{type:'UserMessage',client_id}})

test('GPT 两分钟内也能发送，桌面版分两次写进一个汉字，界面只收自己的回答',async t=>{
  const {chat,create,file,logs}=rig(t)
  const id=await create('codex','开始')
  await codex.close()
  await chat.send(id,{text:'问题'})
  const r=chat.active.get(id),add=logs().find(x=>x.event==='add')
  assert.equal(await r.handle.steer('中途补充'),false)
  const data=Buffer.from(picked('other')+event({type:'task_complete',turn_id:'other'})+
    picked(add.params.clientUserMessageId)+response({type:'function_call',name:'shell',arguments:'ls'})+
    response({type:'message',role:'assistant',content:[{type:'output_text',text:'桌面回答'}]})+
    event({type:'task_complete',turn_id:'t',last_agent_message:'桌面回答'}))
  const i=data.indexOf('桌面回答')+1
  fs.appendFileSync(file,data.subarray(0,i))
  await waitUntil(()=>chat.view(id).active?.live.some(b=>b.text.includes('shell')))
  const at=r.proc.at
  await new Promise(ok=>setTimeout(ok,50))
  fs.appendFileSync(file,data.subarray(i,i+4))
  await waitUntil(()=>r.proc.at>at) // 进程放掉了，动静要从文件里看
  fs.appendFileSync(file,data.subarray(i+4))
  await r.finished
  assert.equal(chat.view(id).runs[0].status,'done')
  assert.deepEqual(r.live.filter(b=>b.kind==='text').map(b=>b.text),['桌面回答'])
})

test('GPT 桌面版先报进度，结束时补上只在完成事件里的答案',async t=>{
  const {run,file,logs}=rig(t)
  const out=[]
  const h=await run({live:{tool(){},text:s=>out.push(s)}})
  fs.appendFileSync(file,picked(logs().find(x=>x.event==='add').params.clientUserMessageId)+
    response({type:'message',role:'assistant',phase:'commentary',content:[{type:'output_text',text:'正在检查'}]})+
    event({type:'task_complete',turn_id:'t',last_agent_message:'检查完了'}))
  assert.equal((await h.done).status,'done')
  assert.deepEqual(out,['正在检查','检查完了'])
})

test('没人接就撤回，删除时被接走就继续等',async t=>{
  const {run,log,logs}=rig(t)
  const r=await (await run({queueMs:0})).done
  assert.equal(r.status,'error')
  assert.match(r.error,/未发送/)
  assert.equal(logs().find(x=>x.event==='delete').params.queuedSubmissionId,'q')
  writeFile(log+'.race','')
  let answer
  const h=await run({queueMs:0,live:{tool(){},text:s=>answer=s}})
  assert.equal((await h.done).status,'done')
  assert.equal(answer,'接到了')
  assert.equal(logs().filter(x=>x.event==='add').length,2)
})

test('排队时停止会删除，取走后只能到桌面版停止，只读和复核不排队',async t=>{
  const {run,logs,file}=rig(t)
  const a=await run()
  a.stop()
  assert.equal((await a.done).status,'interrupted')
  assert.ok(logs().some(x=>x.event==='delete'))
  const b=await run()
  fs.appendFileSync(file,picked(logs().at(-1).params.clientUserMessageId))
  await sleep(450)
  b.stop()
  assert.match((await b.done).error,/前往该应用停止/)
  for(const opts of [{readOnly:true},{reviewId:'r'}])await assert.rejects(run(opts),{code:'open_elsewhere',status:409})
  assert.equal(logs().filter(x=>x.event==='add').length,2)
})

const msg=(uuid,parentUuid,at,text)=>({uuid,parentUuid,timestamp:new Date(at).toISOString(),
  type:text?'user':'assistant',message:{content:text??[{type:'text',text:'完成'}]}})
test('Claude 沿当前分支认原话，短句对时间，压缩前和坏文件跳过',async t=>{
  const {file}=rig(t),now=Date.now(),old=now-600000
  const runs=[{started_at:now,text:'继续',answer:'好'}]
  const rows=[msg('a',null,old,'继续'),msg('b','a',now,'继续'),msg('c','b',now)]
  writeLines(file,rows)
  assert.deepEqual(await missing(file,runs),[])
  writeLines(file,[...rows,{...msg('tool','c',now),message:{content:[{type:'tool_use'}]}}])
  assert.equal(await busy(file),true)
  rows.push(msg('d','a',now+1,'桌面'))
  writeLines(file,rows)
  assert.deepEqual(await missing(file,runs),runs)
  writeLines(file,[...rows,msg('told','d',now+2,repair(runs)+'下一句')])
  assert.deepEqual(await missing(file,runs),[]) // 补过一次就不再补
  rows.push({...msg('e','d',now+2,'摘要'),isCompactSummary:true})
  writeLines(file,rows)
  assert.deepEqual(await missing(file,runs),[])
  writeFile(file,'{')
  assert.deepEqual(await missing(file,runs),[])
  const prefix=repair(Array.from({length:20},(_,i)=>({text:'原话'+i,answer:'字'.repeat(5000)})))
  assert.ok(prefix.length<=8000)
  assert.ok(/省略了 \d+ 轮/.test(prefix)&&prefix.includes('原话0'))
  assert.equal(strip(prefix+'新问题'),'新问题')
})

test('Claude 用户刚问时拦，答完就放行，补话只发给命令行',async t=>{
  const {create,chat,file,logs,db}=rig(t)
  const id=await create('claude','总管说过')
  const at=db.prepare('SELECT started_at FROM runs WHERE thread_id=?').get(id).started_at
  const rows=[msg('a',null,at-1000,'最早'),msg('b','a',at,'总管说过'),msg('c','b',at),msg('d','a',at+1,'桌面')]
  const calls=[]
  chat.warmUp=o=>{calls.push(o.nativeId)}
  writeLines(file,rows)
  await chat.warm(id,{})
  assert.equal(calls.length,0)
  writeLines(file,[...rows,{...msg('h','d',at+2),entrypoint:'sdk-cli'}])
  await chat.warm(id,{})
  assert.equal(calls.length,1)
  db.prepare('UPDATE runs SET ended_at=? WHERE thread_id=?').run(Date.now()-3600000,id)
  db.prepare('UPDATE threads SET updated_at=? WHERE id=?').run(Date.now()-1800000,id)
  writeLines(file,[...rows,{type:'assistant',message:{model:'<synthetic>',content:[]}}])
  await assert.rejects(chat.send(id,{text:'新问题'}),{code:'recently_active'})
  await chat.send(id,{text:'强制',force:true})
  await chat.active.get(id).finished
  db.prepare('UPDATE threads SET updated_at=? WHERE id=?').run(Date.now()+6000,id)
  writeLines(file,[...rows,msg('e','d',at+2)])
  await chat.send(id,{text:'新问题'})
  await chat.active.get(id).finished
  const text=logs().findLast(x=>x.event==='prompt').text
  assert.match(text,/用户：总管说过/)
  assert.match(text,/你：claude-ok:总管说过/)
  assert.equal(strip(text),'新问题')
})

test('桌面版发话前补上总管里新聊的，补过不重复，别人的不补',async t=>{
  const {create,db,file}=rig(t),id=await create('claude','记住 22'),config=path.join(path.dirname(file),'cfg')
  const native=db.prepare('SELECT native_id FROM natives WHERE thread_id=?').get(id).native_id
  const {ended_at:end}=db.prepare('SELECT ended_at FROM runs WHERE thread_id=?').get(id),home=path.dirname(db.location())
  const register=(startedAt,sessionId=native)=>writeFile(path.join(config,'sessions','7.json'),JSON.stringify({sessionId,startedAt}))
  const ask=(entry='claude-desktop',hub=home)=>{
    const r=spawnSync(process.execPath,['--no-warnings',fileURLToPath(new URL('../server/recall.mjs',import.meta.url))],{encoding:'utf8',
      input:JSON.stringify({session_id:native,transcript_path:file}),env:{...process.env,AI_HUB_HOME:hub,CLAUDE_CONFIG_DIR:config,CLAUDE_PID:'7',CLAUDE_CODE_ENTRYPOINT:entry}})
    assert.equal(r.status,0)
    assert.equal(r.stderr,'')
    return r.stdout&&JSON.parse(r.stdout).hookSpecificOutput.additionalContext
  }
  writeLines(file,[msg('a',null,end-9000,'早')])
  register(end-5000)
  const card=ask()
  assert.match(card,/^【交接卡 · 补回对话】[^]*用户：记住 22\n你：/)
  assert.equal(ask('sdk-cli'),'')
  assert.equal(ask('claude-desktop',path.join(home,'没有')),'')
  register(end-5000,'其他会话')
  assert.equal(ask(),'')
  register(end-5000)
  const hook={uuid:'h',parentUuid:'a',type:'attachment',timestamp:new Date(end+5).toISOString(),attachment:{type:'hook_additional_context',content:[card]}}
  writeLines(file,[msg('a',null,end-9000,'早'),hook,{...msg('b','h',end+6,'下一句'),entrypoint:'claude-desktop'}])
  assert.equal(ask(),'')
  // 总管这边也认得桌面版补过的
  assert.deepEqual(await missing(file,db.prepare('SELECT text,answer,started_at,ended_at FROM runs WHERE thread_id=?').all(id)),[])
})

test('分叉后不管 Claude 接哪条线都补齐，桌面版说过的也算，用户改掉的不捡',async t=>{
  const {file}=rig(t),now=Date.now(),row=(id,parent,at,text,entrypoint)=>({...msg(id,parent,at,text),entrypoint})
  const hub=(id,parent,at,text)=>row(id,parent,at,text,'sdk-cli'),desk=(id,parent,at,text)=>row(id,parent,at,text,'claude-desktop')
  const runs=[{started_at:now+20,ended_at:now+21,text:'三三',answer:'好'},{started_at:now,ended_at:now+1,text:'一一',answer:'好'}]
  const base=[hub('u1',null,now,'一一'),hub('a1','u1',now+1),desk('u2','a1',now+10,'二二'),desk('a2','u2',now+11)]
  const forked=[...base,hub('u3','a2',now+20,'三三'),{type:'last-prompt',leafUuid:'u3'},hub('a3','u3',now+21),desk('u4','a2',now+30,'四四'),desk('a4','u4',now+31)]
  const texts=async(rows,since)=>{writeLines(file,rows);return (await missing(file,runs,since)).map(r=>r.text)}
  assert.deepEqual(await texts(base.concat(hub('u3','a2',now+20,'三三'),{type:'last-prompt',leafUuid:'u3'},hub('a3','u3',now+21))),[])
  assert.deepEqual(await texts(forked),['四四','三三']) // 接 u3 会缺四四，接 a4 会缺三三
  assert.equal((await missing(file,runs))[0].answer,'完成')
  assert.deepEqual(await texts(forked,now+5),['三三'])   // 桌面版进程一直开着：只缺总管那句
  assert.deepEqual(await texts(forked,now+40),['四四','三三']) // 桌面版刚重开，还没说话
  assert.deepEqual(await texts([...forked,desk('u5','u3',now+50,'五五')],now+40),['四四'])
  // 桌面版里改掉重说：旧的那句不再捡回来
  assert.deepEqual(await texts([...forked,desk('u5','a4',now+50,'五五'),desk('a5','u5',now+51),desk('u6','a1',now+60,'改了'),desk('a6','u6',now+61),desk('u7','a6',now+70,'七七')],now+40),['三三'])
})

test('总管连说两次继续，分叉只保留第二次时补回第一次',async t=>{
  const {file}=rig(t),now=Date.now()
  const first={text:'继续',answer:'第一段',started_at:now,ended_at:now+1}
  const second={text:'继续',answer:'第二段',started_at:now+30000,ended_at:now+30001}
  const hub=(...args)=>({...msg(...args),entrypoint:'sdk-cli'})
  writeLines(file,[msg('a',null,now-1000,'开头'),hub('b','a',now,'继续'),hub('c','a',now+30000,'继续')])
  assert.deepEqual(await missing(file,[second,first]),[first])
})

test('正忙只看真人的话；没有文件的会话算总管自己开的',async t=>{
  const env=makeEnv(),file=path.join(env.root,'one.jsonl'),say=(content,more)=>({type:'user',uuid:'u',message:{content},...more})
  t.after(env.cleanup)
  const done={type:'assistant',message:{stop_reason:'end_turn',content:[]}}
  writeLines(file,[done,say('<task-notification>好了</task-notification>')])
  assert.equal(await busy(file),false)
  writeLines(file,[done,say('提醒',{origin:{kind:'task-notification'}})])
  assert.equal(await busy(file),false)
  writeLines(file,[done,say('下一句')])
  assert.equal(await busy(file),true)
  assert.equal(await ours(file),false)
  assert.equal(await ours(file+'.none'),true)
  assert.equal(await ours(null),true)
})
