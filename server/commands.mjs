import {randomUUID} from 'node:crypto'
import {launch,rpc} from './cli.mjs'
import {HubError} from './snapshot.mjs'

// 打「/」时列出这家自己的命令和技能。只握手问一声，不发话，不花额度
const SHAPE=/^\/([\w:.-]{1,80})(?=\s|$)/
// 这些要么只在 Claude 自己的窗口里有意义，要么会换掉会话、改掉它的设置，总管里不列也不放行
const BLOCK=new Set(('clear reset new config settings model effort fast color focus output-style mcp import rename autocompact auto-mode-setup heapdump advisor permissions hooks login logout '+
  'reload-skills reload-plugins remote-control remote-env usage-credits extra-usage ultrareview resume exit quit workflow-launch-exec update').split(' '))
const HIDE=new Set('agents debug loop schedule list-agents design-sync run-skill-generator plugin-authoring team-onboarding fewer-permission-prompts skill-doctor eval-builder claude-approvals update-config workflow-authoring'.split(' '))
const LOCAL=new Set('compact context usage cost recap'.split(' ')) // 说明、摘要这些不用跟着它们一起送

export const slashName=text=>SHAPE.exec(text??'')?.[1]
export function refuse(provider,text){
  const name=slashName(text)
  if(provider==='claude'&&name&&BLOCK.has(name))throw new HubError(400,'bad_request','「/'+name+'」无法在 AI 总管中使用，请在 Claude 原生窗口中使用。')
}
// 命令必须在最前面才认，别的说明只能跟在后面
export const withCommand=(text,rest)=>rest.trim()&&!LOCAL.has(slashName(text))?text+'\n\n'+rest.trim():text
// 只有单独一句「/compact」才算
export const squeeze=text=>/^\/compact\s*$/.test(text??'')
export const local=text=>LOCAL.has(slashName(text))

const one=s=>typeof s==='string'?s.replace(/\s+/g,' ').trim().slice(0,300):''
const tidy=list=>(Array.isArray(list)?list:[]).filter(c=>typeof c?.name==='string'&&/^[\w:.-]{1,80}$/.test(c.name))

async function ask(cmd,args,cwd,env,talk){
  const p=await launch(cmd,args,cwd,env)
  const timer=setTimeout(p.kill,20000)
  try{return await Promise.race([talk(p),p.exited.then(()=>{throw new Error('no commands')})])}
  finally{clearTimeout(timer);p.kill();await p.exited}
}
const probes={
  claude:({cmd,cwd})=>ask(cmd,['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--no-session-persistence','--strict-mcp-config','--settings','{"disableAllHooks":true}'],cwd,undefined,p=>new Promise((ok,no)=>{
    const id=randomUUID()
    p.onMessage(m=>{
      if(m.type!=='control_response'||m.response?.request_id!==id)return
      if(m.response.subtype!=='success')return no(new Error('no commands'))
      ok(tidy(m.response.response?.commands).filter(c=>!BLOCK.has(c.name)&&!HIDE.has(c.name)&&!c.name.startsWith('_')).map(c=>({name:c.name,hint:one(c.argumentHint),text:one(c.description)})))
    })
    p.send({type:'control_request',request_id:id,request:{subtype:'initialize'}})
  })),
  codex:({cmd,cwd})=>ask(cmd,['app-server'],cwd,undefined,async p=>{
    const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify(){}})
    await c.call('initialize',{clientInfo:{name:'ai-hub',title:'AI Hub',version:'0.2.0'},capabilities:{experimentalApi:true}})
    c.notify('initialized')
    const r=await c.call('skills/list',{cwds:[cwd]})
    return [{name:'compact',hint:'',text:'Free up context'},...tidy(r.data?.flatMap(x=>x.skills)).filter(s=>s.enabled!==false).map(s=>({name:s.name,hint:'',text:one(s.interface?.shortDescription||s.shortDescription||s.description),insert:'$'+s.name}))]
  }),
  acp:({cmd,args=[],cwd,env})=>ask(cmd,args,cwd,env,async p=>{
    let got
    const list=new Promise(ok=>{got=ok})
    const c=rpc(p,{onRequest:()=>({error:{code:-32601,message:'not supported'}}),onNotify:(method,x)=>{if(x?.update?.sessionUpdate==='available_commands_update')got(x.update.availableCommands)}})
    await c.call('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'ai-hub',version:'1'}})
    await c.call('session/new',{cwd,mcpServers:[]})
    setTimeout(got,4000).unref() // 有的没有这一项，别一直等
    return tidy(await list).filter(x=>!['schedule','usage'].includes(x.name)).map(x=>({name:x.name,hint:one(x.input?.hint),text:one(x.description)}))
  }),
}

// 记十分钟；过了先给旧的，同时重新问
export function commandLists(target){
  const kept=new Map()
  function start(key,provider,cwd,old){
    const e={at:Date.now(),old}
    e.p=(async()=>{const o=await target(provider,cwd);return o?await probes[o.kind](o):[]})()
    e.p.then(x=>{e.old=x},()=>{if(!old)kept.delete(key);else e.at=Date.now()-540000}) // 没问到：旧的先用着，一分钟后再试
    kept.delete(key);kept.set(key,e)
    if(kept.size>40)kept.delete(kept.keys().next().value)
    return e
  }
  const entry=(provider,cwd)=>{
    const key=provider+'\0'+cwd,e=kept.get(key)
    return !e?start(key,provider,cwd):Date.now()-e.at>600000?start(key,provider,cwd,e.old):e
  }
  const list=async(provider,cwd)=>{const e=entry(provider,cwd);return e.old??await e.p}
  return {
    list,
    // 这句是不是这家认得的命令；问不到就当普通话
    async has(provider,cwd,text){
      const name=slashName(text)
      if(!name)return false
      if(provider==='codex')return squeeze(text) // Codex 的命令行不认斜杠命令，只有压缩我们替它接到接口上
      let timer
      try{
        const found=await Promise.race([list(provider,cwd),new Promise(ok=>{timer=setTimeout(ok,8000,[])})])
        return found.some(c=>c.name===name)
      }catch{return false}finally{clearTimeout(timer)}
    },
  }
}
