import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {find,childEnv,refreshPath} from './cli.mjs'

const win=process.platform==='win32',mac=process.platform==='darwin'
const providers={
  claude:['Claude Code','claude',['auth','status'],'claude auth login',win?'winget install Anthropic.ClaudeCode':'curl -fsSL https://claude.ai/install.sh | bash'],
  codex:['Codex','codex',['login','status'],'codex login',win?'winget install OpenAI.Codex':'npm install -g @openai/codex'],
  antigravity:['Antigravity','agy',['usage'],'agy',win?'winget install Google.AntigravityCLI':''],
  git:['Git','git',null,'',win?'winget install Git.Git':mac?'xcode-select --install':'sudo apt install git']
}
const item=(id,state,message,fix='',version=null,loggedIn=null)=>({id,name:providers[id]?.[0]??'Jev',state,version,message,fix,...providers[id]?.[2]&&{loggedIn}})
async function jev(real){
  const key=process.env.TYPESAFE_API_KEY,off='自动选择思考强度将改用本地规则判断难度。'
  if(!key)return item('jev','warn','未设置密钥。'+off,'请先设置环境变量 TYPESAFE_API_KEY。')
  if(!real)return item('jev','ok','已设置密钥')
  try{ // 光有密钥不算数：Jev 按地区限制，要真问一次（约 0.00002 美元）
    const {status}=await fetch('https://api.typesafe.ai/v1/systemone',{method:'POST',signal:AbortSignal.timeout(8000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({state:{t:'hi'},model:'jev-latest',questions:{a:{type:'noul',instructions:'Is `t` a greeting?'}}})})
    if(status===200)return item('jev','ok','已连接')
    return item('jev','warn',(status===451?'当前地区无法使用 Jev。':[401,403].includes(status)?'密钥无效或已过期。':'Jev 返回了错误 '+status+'。')+off)
  }catch{return item('jev','warn','无法连接 Jev。'+off)}
}
async function check(db,cli,id){
  const [,bin,args,login,install]=providers[id]
  const cmd=Object.hasOwn(cli,id)?cli[id]:id==='git'?['git']:find(id)
  const missing=()=>item(id,'bad',id==='git'?'未找到 Git，无法保存快照和撤回改动':'没找到 '+bin+(install?'':'，请按它官网的说明安装'),install)
  if(!cmd?.length)return missing()
  let version=null
  const run=async (args,timeout=20000)=>{
    const p=promisify(execFile)(cmd[0],[...cmd.slice(1),...args],{windowsHide:true,timeout,env:await childEnv()})
    p.child.stdin?.end()
    return p
  }
  try{
    const {stdout,stderr}=await run(['--version'])
    version=(stdout||stderr).match(/\b\d+(?:\.\d+){1,4}\b/)?.[0]
    if(!version)throw Error()
    if(!args)return item(id,'ok','可保存快照和撤回','',version)
    let logged
    try{
      const {stdout}=await run(args,id==='antigravity'?60000:20000) // agy usage 实测要 10–25 秒
      if(id==='antigravity'&&!stdout.trim())throw Error()
      logged=id==='claude'?JSON.parse(stdout).loggedIn:true
    }catch(e){
      // 退出码 1 也可能是断网之类，只有它自己说没登录才算
      if(e.killed)throw e
      if(id==='claude'&&JSON.parse(e.stdout).loggedIn===false)logged=false
      else if(/not (?:logged|signed) in|please (?:log|sign) in|unauthenticated/i.test(e.stdout+' '+e.stderr))logged=false
      else throw e
    }
    if(typeof logged!=='boolean')throw Error()
    if(!logged)return item(id,'bad','还没登录，在终端里运行下面的命令登录。',login,version,false)
    const key='cli_version:'+id
    const old=db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value
    let record={version:old}
    if(old?.startsWith('{'))record=JSON.parse(old)
    if(record.version!==version){
      record={version,previous:record.version,at:Date.now()}
      db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run(key,JSON.stringify(record))
    }
    if(record.previous&&Date.now()-record.at<86400000)
      return item(id,'warn','已从 '+record.previous+' 变为 '+version+'，聊天异常时请优先排查此项','',version,true)
    return item(id,'ok','已登录','',version,true)
  }catch(e){
    if(version&&args)return item(id,'warn','已找到工具，暂时无法确认登录状态。','',version)
    return e.code==='ENOENT'?missing():item(id,'warn','检测失败，请稍后再试。若问题持续，请在终端中运行一次查看详情。')
  }
}
export function health(db,cli){
  let cached,pending
  const get=fresh=>{
    if(pending)return pending
    if(!fresh&&cached&&Date.now()-cached.checkedAt<600000)return cached
    const real=!Object.keys(cli).length // 测试里不碰系统设置
    pending=(real&&fresh?refreshPath():Promise.resolve()).then(()=>Promise.all([...Object.keys(providers).map(id=>check(db,cli,id)),jev(real)])).then(items=>{ // 测试里不联网
      return cached={checkedAt:Date.now(),items}
    }).finally(()=>{pending=null})
    return pending
  }
  get.idle=()=>pending
  return get
}
