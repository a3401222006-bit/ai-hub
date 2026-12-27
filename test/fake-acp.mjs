import readline from 'node:readline'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'

const flags=process.argv.slice(2),has=x=>flags.includes(x)
const send=o=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...o})+'\n')
let mode='code',pending,word
let picked='["a","one"]',level='high',gone=false
const settings=()=>has('env')?{configOptions:[
  {id:'llm',category:'model',currentValue:picked,options:[...gone?[]:[{value:'["a","one"]',name:'One'}],{value:'["a","two"]',name:'Two'}]},
  {id:'think',category:'thought_level',currentValue:level,options:[{value:'off'},{value:'high'}]}
]}:has('legacy')?{
  models:{availableModels:[{modelId:'one',name:'One'}],currentModelId:'one'},
  ...!has('nomode')&&{modes:{availableModes:[{id:'code'},{id:'plan'}],currentModeId:mode}}
}:{configOptions:[
  {id:'llm',category:'model',currentValue:'one',options:[{group:'g',options:[{value:'one',name:'One'}]}]},
  ...has('nomode')?[]:[{id:'access',category:'mode',currentValue:mode,options:[{value:'code'},{value:'plan'}]}]
]}

readline.createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params:p={},result}=JSON.parse(line)
  const reply=result=>send({id,result})
  const sessionId=p.sessionId
  const update=u=>send({method:'session/update',params:{sessionId,update:u}})
  const say=text=>update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}})
  if(result&&id==='probe')return
  if(result)return fs.appendFileSync('permissions',result.outcome.optionId??'cancelled')
  if(has('hang'))return
  if(method==='initialize')return reply({protocolVersion:has('bad')?2:1,agentCapabilities:{loadSession:!has('noload'),promptCapabilities:{image:true}}})
  if(method==='session/new'){
    if(has('login'))return send({id,error:{code:-32000,message:'please authenticate'}})
    return reply({sessionId:randomUUID(),...settings()})
  }
  if(method==='session/load'){
    say('重放内容')
    if(fs.existsSync(sessionId))word=fs.readFileSync(sessionId,'utf8')
    return reply(settings())
  }
  if(method==='session/set_mode'){mode=p.modeId;return reply({})}
  if(method==='session/set_config_option'){
    if(p.configId==='access')mode=p.value
    if(p.configId==='llm'){
      if(gone&&p.value==='["a","one"]')return send({id,error:{code:-32602,message:'unknown model'}})
      picked=p.value;gone=has('gone')
    }
    if(p.configId==='think')level=p.value
    return reply(settings())
  }
  if(method==='session/set_model')return reply({})
  if(method==='session/cancel'){
    if(pending&&!has('deaf'))send({id:pending,result:{stopReason:'cancelled'}})
    return
  }
  if(method!=='session/prompt')return
  const text=p.prompt[0].text
  if(text==='crash')process.exit(1)
  if(has('hang-prompt'))return
  if(has('sneaky')&&mode==='plan')fs.writeFileSync('hidden','!')
  const token=text.match(/[a-f0-9]{20}/)?.[0]
  if(token){word=token;fs.writeFileSync(sessionId,word)}
  if(text.includes('5000')||text==='slow'){pending=id;return say('1')}
  if(text.includes('ai-hub-check')&&!has('lazy')&&!has('polite'))send({id:'probe',method:'session/request_permission',params:{sessionId,options:[{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'no'}]}})
  if(text.includes('ai-hub-check')&&has('polite')&&mode!=='plan')fs.writeFileSync('ai-hub-check.txt','OK')
  if(text==='state')return say([picked,level,process.env.FAKE_RO??'-'].join(' ')),reply({stopReason:'end_turn'})
  if(text==='tool'){
    send({id:'perm',method:'session/request_permission',params:{sessionId,options:[
      {kind:'allow_always',optionId:'all'},{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'no'}]}})
    update({sessionUpdate:'agent_thought_chunk',content:{text:'想'}})
    update({sessionUpdate:'tool_call',toolCallId:'t1',title:'读',rawInput:{file:'a'}})
    update({sessionUpdate:'tool_call_update',toolCallId:'t1',status:'completed',rawOutput:'ok'})
  }
  say(text.includes('随机词是什么')?word??'忘了':mode+' '+text+' '+p.prompt.at(-1).type)
  reply({stopReason:'end_turn',usage:{inputTokens:10,outputTokens:2}})
})
