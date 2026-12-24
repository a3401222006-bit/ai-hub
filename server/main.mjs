import {createServer} from 'node:http'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import os from 'node:os'
import path from 'node:path'
import {open} from './db.mjs'
import {api} from './http.mjs'
import {Chat} from './chat.mjs'

export async function start({
  port=Number(process.env.AI_HUB_PORT??4777),
  home=process.env.AI_HUB_HOME||path.join(os.homedir(),'.ai-hub'),
  sourceHome=process.env.AI_HUB_SOURCE_HOME||os.homedir(),
  classify,cli // 测试用：{claude:[程序,...参数],…}
}={}){
  const db=open(home)
  const chat=new Chat(db,{home,sourceHome,cli,classify})
  const app=api(db,chat)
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
      app.stop()
      const closed=once(server,'close')
      server.close()
      server.closeAllConnections()
      await closed
      db.close()
    }
  }
}
if(import.meta.main)console.log((await start()).url)
