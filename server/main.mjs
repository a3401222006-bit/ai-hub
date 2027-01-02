import fs from 'node:fs'
import {cleanupChildren} from './children.mjs'
import {createServer} from 'node:http'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import os from 'node:os'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openRestored} from './restore.mjs'
import {api} from './http.mjs'
import {Chat} from './chat.mjs'
import {mask} from './mask.mjs'
import {Remotes} from './remote.mjs'
import {Gate} from './gate.mjs'
import {keep} from './keep.mjs'
import {schedule,summary} from './backup.mjs'
import {refreshPath} from './cli.mjs'
import {Update,versionOf,keepOldName} from './update.mjs'

export async function start({
  port=Number(process.env.AI_HUB_PORT??4777),
  home=process.env.AI_HUB_HOME||path.join(os.homedir(),'.ai-hub'),
  sourceHome=process.env.AI_HUB_SOURCE_HOME||os.homedir(),
  ssh,parents,gate:options,link,socket=process.env.AI_HUB_SOCKET, // 在远程机器上：不开端口，只听这个文件，由 SSH 接回去
  update:updating, // 测试用
  classify,cli,now,minuteMs,lockMs=8000,backupDelayMs,backupIntervalMs // 测试用：{claude:[程序,...参数],…}
}={}){
  // 同一份数据只许一个后台：第二个会把第一个正在干的活记成失败，定时任务也会跑两遍。进程没了锁自动放开
  fs.mkdirSync(home,{recursive:true})
  const lock=new DatabaseSync(path.join(home,'lock.db'))
  try{lock.exec('PRAGMA busy_timeout='+lockMs+'; BEGIN EXCLUSIVE')}catch{lock.close();throw Object.assign(new Error('已经有一个后台在用这份数据了。'),{code:'already_running'})}
  await cleanupChildren(home,label=>logEvent(home,label))
  let db,restoreError,restored
  try{({db,restoreError,restored}=openRestored(home))}catch(e){lock.close();throw e}
  const chat=new Chat(db,{home,sourceHome,cli,classify,now,minuteMs})
  let server
  const root=path.dirname(import.meta.dirname),version=socket?process.env.AI_HUB_VERSION:versionOf(root)
  const remotes=socket?null:new Remotes({home,ssh,...link,root,port:()=>server.address()?.port})
  const gate=socket?null:new Gate({home,hub:()=>server?.address()?.port,version,...options})
  if(!socket)keepOldName(root)
  const update=socket?null:new Update({root,home,auto:()=>chat.settings.values.autoUpdate,...updating})
  const app=api(db,chat,home,{port:()=>server.address()?.port,restored,restoreError,backupNow:()=>stopBackup.now(),remotes,gate,socket,parents,update,version})
  server=createServer(app.handle)
  if(socket){
    if(process.platform!=='win32')fs.rmSync(socket,{force:true}) // 上次没退干净留下的；锁在手里，不会删到别人的
    server.listen(socket)
  }else server.listen(port,'127.0.0.1')
  try{await once(server,'listening')}catch(e){gate?.close();update?.close();await app.stop();await remotes?.close();await chat.close();db.close();lock.close();throw e}
  const stopImport=keep(()=>new Worker(new URL('./importer.mjs',import.meta.url),{workerData:{home,sourceHome}}),{
    onMessage:data=>data.claudeFile?chat.checkDesktop(data.claudeFile):app.update(data),
    onLost:again=>app.update({scanning:false,filesDone:0,filesTotal:0,stuck:again?'retry':'stopped'})
  })
  const stopBackup=schedule(home,backupDelayMs,backupIntervalMs,file=>{
    try{app.backedUp({file,files:summary(home).files.map(f=>f.file)})}catch(e){logEvent(home,e.code)}
  })
  remotes?.resume()
  return {
    url:socket??'http://127.0.0.1:'+server.address().port,
    async close(){
      const importing=stopImport(),saving=stopBackup() // 先说停，免得关到一半又把线程拉起来
      gate?.close()
      update?.close()
      await remotes?.close()
      await chat.close()
      await Promise.all([importing,saving])
      await app.stop()
      const closed=once(server,'close')
      server.close()
      server.closeAllConnections()
      await closed
      db.close()
      lock.close()
    }
  }
}
export function logEvent(home,label){
  try{
    fs.mkdirSync(home,{recursive:true})
    const f=path.join(home,'hub.log'),now=new Date()
    const stamp=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T',' ')
    const line=stamp+' ['+process.pid+'] '+label+'\n'
    if((fs.statSync(f,{throwIfNoEntry:false})?.size??0)+Buffer.byteLength(line)>1024*1024)fs.renameSync(f,f+'.1')
    fs.appendFileSync(f,line)
  }catch{console.error('运行日志没写成')}
}
if(import.meta.main){
  const home=process.env.AI_HUB_HOME||path.join(os.homedir(),'.ai-hub')
  const log=label=>logEvent(home,label)
  process.on('uncaughtException',e=>{ // 只记代码和位置，错误原文里可能带着对话内容
    const summary=mask('未捕获的错误 '+(e?.code??e?.name??'')+' '+(String(e?.stack).match(/[\w-]+\.mjs:\d+/g)??[]).slice(0,4).join(' < '))
    log(summary)
    console.error(summary)
    process.exit(1)
  })
  // 换新版换到一半（或正在退回）断过电：文件和聊天记录可能对不上，不能就这么跑起来。从正常入口打开会先收拾好
  const up=path.join(path.dirname(import.meta.dirname),'.update'),swap=path.join(up,'swap.json')
  const half=()=>{try{return fs.readFileSync(swap,'utf8')}catch{return ''}}
  if(fs.existsSync(swap)&&!half().includes('verify')){
    log('换新版没换完，先不启动')
    console.error('上次换新版没换完。请从软件图标打开（Linux：ai-hub start），会先收拾好。')
    process.exit(1)
  }
  log('启动')
  if(process.platform!=='win32'&&!process.env.AI_HUB_SOCKET)await refreshPath()
  const app=await start({home})
  console.log(app.url)
  // Linux 以后台起得来算换成；记一笔，免得后面用旧备份盖掉新聊天。Windows 由窗口来记
  if(process.platform==='linux'&&half().includes('verify'))fs.writeFileSync(path.join(up,'ok'),'1')
  let closing=false
  for(const signal of ['SIGINT','SIGTERM','SIGHUP','SIGBREAK'])process.on(signal,async()=>{
    log('收到 '+signal)
    if(closing)return
    closing=true
    await app.close()
    log('正常关闭')
  })
}
