import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {find,childEnv} from './cli.mjs'

const providers={
  claude:['Claude Code','claude',['auth','status'],'claude auth login','npm install -g @anthropic-ai/claude-code'],
  codex:['Codex','codex',['login','status'],'codex login','npm install -g @openai/codex'],
  antigravity:['Antigravity','agy',['usage'],'agy','winget install Google.Antigravity'],
  git:['Git','git',null,'','winget install Git.Git']
}
const item=(id,state,message,fix='',version=null)=>({id,name:providers[id]?.[0]??'Jev',state,version,message,fix})
async function check(db,cli,id){
  const [,bin,args,login,install]=providers[id]
  const cmd=Object.hasOwn(cli,id)?cli[id]:id==='git'?['git']:find(id)
  const missing=()=>item(id,'bad',id==='git'?'找不到 Git，没法存快照和撤回':'没找到 '+bin,install)
  if(!cmd?.length)return missing()
  let version=null
  const run=async args=>{
    const p=promisify(execFile)(cmd[0],[...cmd.slice(1),...args],{windowsHide:true,timeout:20000,env:await childEnv()})
    p.child.stdin?.end()
    return p
  }
  try{
    const {stdout,stderr}=await run(['--version'])
    version=(stdout||stderr).match(/\b\d+(?:\.\d+){1,4}\b/)?.[0]
    if(!version)throw Error()
    if(!args)return item(id,'ok','能存快照和撤回','',version)
    let logged
    try{
      const {stdout}=await run(args)
      logged=id==='claude'?JSON.parse(stdout).loggedIn:id==='codex'||!!stdout.trim()
    }catch(e){
      if(e.code!==1||e.killed)throw e
      logged=false
    }
    if(typeof logged!=='boolean')throw Error()
    if(!logged)return item(id,'bad','还没登录，在终端里运行下面的命令登录。',login,version)
    const key='cli_version:'+id
    const old=db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value
    let record={version:old}
    if(old?.startsWith('{'))record=JSON.parse(old)
    if(record.version!==version){
      record={version,previous:record.version,at:Date.now()}
      db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run(key,JSON.stringify(record))
    }
    if(record.previous&&Date.now()-record.at<86400000)
      return item(id,'warn','从 '+record.previous+' 变成 '+version+'，聊天不正常时先怀疑它','',version)
    return item(id,'ok','已登录','',version)
  }catch(e){
    return e.code==='ENOENT'?missing():item(id,'warn','没查成，请稍后再试。','',version??null)
  }
}
export function health(db,cli){
  let cached,pending
  const get=fresh=>{
    if(pending)return pending
    if(!fresh&&cached&&Date.now()-cached.checkedAt<600000)return cached
    pending=Promise.all(Object.keys(providers).map(id=>check(db,cli,id))).then(items=>{
      items.push(process.env.TYPESAFE_API_KEY?item('jev','ok','已设置密钥'):item('jev','warn','没设置密钥，自动选档用不了','请先设置环境变量 TYPESAFE_API_KEY。'))
      return cached={checkedAt:Date.now(),items}
    }).finally(()=>{pending=null})
    return pending
  }
  get.idle=()=>pending
  return get
}
