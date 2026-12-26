import fs from 'node:fs'
import {createServer} from 'node:http'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import os from 'node:os'
import path from 'node:path'
import {open} from './db.mjs'
import {api} from './http.mjs'
import {Chat} from './chat.mjs'
import {mask} from './mask.mjs'

export async function start({
  port=Number(process.env.AI_HUB_PORT??4777),
  home=process.env.AI_HUB_HOME||path.join(os.homedir(),'.ai-hub'),
  sourceHome=process.env.AI_HUB_SOURCE_HOME||os.homedir(),
  classify,cli,now,minuteMs // 测试用：{claude:[程序,...参数],…}
}={}){
  const db=open(home)
  const chat=new Chat(db,{home,sourceHome,cli,classify,now,minuteMs})
  const app=api(db,chat,home)
  const server=createServer(app.handle)
  server.listen(port,'127.0.0.1')
  try{await once(server,'listening')}catch(e){app.stop();await chat.close();db.close();throw e}
  const worker=new Worker(new URL('./importer.mjs',import.meta.url),{workerData:{home,sourceHome}})
  worker.on('message',app.update)
  worker.on('error',e=>console.error(e))
  return {
    url:'http://127.0.0.1:'+server.address().port,
    async close(){
      await chat.close()
      await worker.terminate()
      await app.stop()
      const closed=once(server,'close')
      server.close()
      server.closeAllConnections()
      await closed
      db.close()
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
  log('启动')
  const app=await start({home})
  console.log(app.url)
  let closing=false
  for(const signal of ['SIGINT','SIGTERM','SIGHUP','SIGBREAK'])process.on(signal,async()=>{
    log('收到 '+signal)
    if(closing)return
    closing=true
    await app.close()
    log('正常关闭')
  })
}
