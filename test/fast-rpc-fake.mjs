// fast-rpc 测试用的假 codex app-server / agy acp：多会话、常驻、会话文件落盘、重放历史。
// 用法：node fast-rpc-fake.mjs <codex|agy> <日志文件>，之后跟真命令行的参数。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import {randomUUID} from 'node:crypto'

const [kind,logFile,...rest]=process.argv.slice(2)
const log=o=>fs.appendFileSync(logFile,JSON.stringify({pid:process.pid,...o})+'\n')
const send=o=>process.stdout.write(JSON.stringify(o)+'\n')
const dir=process.env.FAKE_DIR
const home=os.homedir()
process.stdout.on('error',()=>{})

if(rest.includes('mcp')&&rest.includes('list')){
  log({ev:'mcp-list'})
  if(process.env.FAKE_MCP_FAIL&&fs.existsSync(process.env.FAKE_MCP_FAIL))process.exit(1)
  process.stdout.write('[{"name":"node_repl"}]')
  process.exit(0)
}
log({ev:'start',args:rest,cwd:process.cwd()})

const reply=(id,result)=>send({jsonrpc:'2.0',id,result})
const fail=(id,message)=>send({jsonrpc:'2.0',id,error:{code:-32000,message}})
const note=(method,params)=>send({jsonrpc:'2.0',method,params})
const rl=readline.createInterface({input:process.stdin})
rl.on('close',()=>{log({ev:'stdin-closed'});process.exit(0)})
let timer=null
const clear=()=>{clearInterval(timer);timer=null}

if(kind==='codex'){
  const threads=new Map()
  let turn=null // {id,thread}
  const done=(status,error)=>{
    clear()
    const t=turn;turn=null
    const f=threads.get(t.thread).file
    fs.appendFileSync(f,'turn '+t.id+'\n')
    note('turn/completed',{threadId:t.thread,turn:{id:t.id,status,...error&&{error:{message:error}}}})
    setTimeout(()=>fs.appendFileSync(f,'flush\n'),30) // 落盘比通知晚一点
  }
  const mk=id=>{
    const file=path.join(dir,`rollout-2026-12-25T00-00-00-${id}.jsonl`)
    return {file}
  }
  rl.on('line',line=>{
    const m=JSON.parse(line),{id,method,params={}}=m
    log({ev:method,...method==='thread/start'||method==='thread/resume'?{sandbox:params.sandbox,thread:params.threadId}:{}})
    if(method==='initialize')return reply(id,{userAgent:'fake'})
    if(method==='initialized')return
    if(method==='model/list')return reply(id,{data:[{model:'gpt-x',displayName:'GPT X',hidden:false,supportedReasoningEfforts:[{reasoningEffort:'low'}]}]})
    if(method==='thread/start'){
      const t=randomUUID(),th=mk(t)
      fs.writeFileSync(th.file,'new\n');threads.set(t,th)
      return reply(id,{thread:{id:t,path:th.file}})
    }
    if(method==='thread/resume'){
      if(process.env.FAKE_WRITER&&fs.existsSync(process.env.FAKE_WRITER))return fail(id,`thread ${params.threadId} already has an active writer`)
      const th=mk(params.threadId)
      if(!fs.existsSync(th.file))return fail(id,'thread not found')
      threads.set(params.threadId,th)
      return reply(id,{thread:{id:params.threadId,path:th.file}})
    }
    if(method==='turn/start'){
      if(!threads.has(params.threadId))return fail(id,'thread not found: '+params.threadId)
      const text=params.input.map(x=>x.text).join(''),tid='turn-'+randomUUID().slice(0,6),thread=params.threadId
      turn={id:tid,thread,deaf:text.includes('DEAF')}
      log({ev:'prompt',text,thread,model:params.model})
      if(text==='EARLY_OLD'){
        note('turn/started',{threadId:thread,turn:{id:'old'}})
        note('item/agentMessage/delta',{threadId:thread,turnId:'old',itemId:'old',delta:'旧回答'})
        note('turn/completed',{threadId:thread,turn:{id:'old',status:'interrupted'}})
      }
      reply(id,{turn:{id:tid}})
      note('turn/started',{threadId:thread,turn:{id:tid}})
      if(text.includes('LATE_START')){
        note('turn/started',{threadId:thread,turn:{id:'old'}})
        note('turn/completed',{threadId:thread,turn:{id:'old',status:'interrupted'}})
      }
      const say=(s,extra={})=>note('item/agentMessage/delta',{threadId:thread,turnId:tid,itemId:'m1',delta:s,...extra})
      if(text.includes('CRASH')){setTimeout(()=>{fs.writeSync(2,'fake crash\n');process.exit(1)},20);return}
      if(text.includes('DEAF'))return say('deaf') // 不理 interrupt，也不结束
      if(text.includes('SLOW')){say('slow');timer=setInterval(()=>say('.'),30);return}
      if(text.includes('LEAK')){note('item/agentMessage/delta',{threadId:'other-thread',itemId:'x',delta:'LEAKED'})}
      if(text.includes('FAIL'))return setTimeout(()=>done('failed','fake fail'),10)
      say(`codex[${thread.slice(0,4)}]:${text}`)
      if(text.includes('LATE_START'))return setTimeout(()=>{done('completed');rl.close()},10)
      return setTimeout(()=>done('completed'),10)
    }
    if(method==='turn/steer'){
      if(!turn)return fail(id,'no active turn')
      reply(id,{})
      note('item/agentMessage/delta',{threadId:turn.thread,turnId:turn.id,itemId:'m1',delta:'steered:'+params.input.map(x=>x.text).join('')})
      return
    }
    if(method==='turn/interrupt'){
      reply(id,{})
      if(turn&&!turn.deaf)setTimeout(()=>turn&&done('interrupted'),5)
      return
    }
    if(id!=null)fail(id,'unsupported: '+method)
  })
}else{
  const known=()=>fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>n.endsWith('.sid')).map(n=>n.slice(0,-4)):[]
  const tfile=sid=>path.join(home,'.gemini','antigravity-cli','brain',sid,'.system_generated','logs','transcript_full.jsonl')
  let pending=null // 正在跑的 prompt：{id,deaf}
  const chunk=(sid,text)=>note('session/update',{sessionId:sid,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}})
  rl.on('line',line=>{
    const m=JSON.parse(line),{id,method,params={}}=m
    if(m.result&&id==='perm'){log({ev:'permission',result:m.result});return}
    log({ev:method,...method==='session/prompt'||method==='session/set_mode'||method==='session/set_model'||method==='session/load'||method==='session/new'?{sid:params.sessionId,params}:{}})
    if(method==='initialize')return reply(id,{protocolVersion:1})
    if(method==='session/list')return reply(id,{sessions:known().map(s=>({sessionId:s,cwd:fs.readFileSync(path.join(dir,s+'.sid'),'utf8')})),...process.env.FAKE_PAGES&&{}})
    if(method==='session/new'){
      const sid=randomUUID()
      fs.writeFileSync(path.join(dir,sid+'.sid'),params.cwd)
      fs.mkdirSync(path.dirname(tfile(sid)),{recursive:true});fs.writeFileSync(tfile(sid),'new\n')
      return reply(id,{sessionId:sid})
    }
    if(method==='session/load'){
      if(!fs.existsSync(path.join(dir,params.sessionId+'.sid')))return fail(id,'session not found')
      chunk(params.sessionId,'REPLAY-1 ');chunk(params.sessionId,'REPLAY-2 ') // 接旧会话先重放历史
      return reply(id,{})
    }
    if(method==='session/set_mode'||method==='session/set_model')return method==='session/set_model'&&params.modelId==='bad-model'?fail(id,'no such model'):reply(id,{})
    if(method==='session/cancel'){
      clear()
      if(pending&&!pending.deaf){const r=pending.id;pending=null;reply(r,{stopReason:'cancelled'})}
      return
    }
    if(method==='session/prompt'){
      const sid=params.sessionId,text=params.prompt.map(x=>x.text).join('')
      if(!fs.existsSync(path.join(dir,sid+'.sid')))return fail(id,'session not loaded')
      log({ev:'prompt',sid,text})
      fs.appendFileSync(tfile(sid),'turn\n')
      if(text.startsWith('DENY')){
        send({jsonrpc:'2.0',id:'perm',method:'session/request_permission',params:{options:[{kind:'allow_once',optionId:'yes'},{kind:'reject_once',optionId:'no'}]}})
        return setTimeout(()=>reply(id,{stopReason:'cancelled'}),30)
      }
      if(text.startsWith('命令不能运行。')){chunk(sid,'retry-ok');return reply(id,{stopReason:'end_turn'})}
      if(text.includes('CRASH')){fs.writeSync(2,'fake crash\n');process.exit(1)}
      if(text.includes('LEAK'))chunk('other-session','LEAKED')
      if(text.includes('SLOW')){pending={id};chunk(sid,'slow');timer=setInterval(()=>chunk(sid,'.'),30);return}
      if(text.includes('DEAF')){pending={id,deaf:true};chunk(sid,'deaf');return}
      chunk(sid,`agy[${sid.slice(0,4)}]:${text}`)
      return setTimeout(()=>{fs.appendFileSync(tfile(sid),'flush\n');reply(id,{stopReason:'end_turn'})},10)
    }
    if(id!=null)fail(id,'unsupported: '+method)
  })
}
