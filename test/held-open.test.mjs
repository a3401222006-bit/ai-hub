import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {makeEnv,writeLines,claudePath,startApp,waitUntil} from './helper.mjs'

test('AI 一直开着文件写，新的一句也很快进来',async t=>{
  const env=makeEnv(),line=(uuid,content)=>JSON.stringify({type:'user',uuid,message:{role:'user',content}})+'\n'
  const file=claudePath(env.sourceHome,'p','held.jsonl')
  writeLines(file,[JSON.parse(line('a','首条消息'))])
  const app=await startApp(env),fd=fs.openSync(file,'a')
  t.after(async()=>{fs.closeSync(fd);await app.close();env.cleanup()})
  const {threads}=(await app.req({path:'/api/threads'})).json()
  for(const text of ['第二句','第三句','第四句']){
    await new Promise(r=>setTimeout(r,1500)) // 刚建好、刚打开时的通知先过去
    fs.writeSync(fd,line(text,text))
    await waitUntil(async()=>(await app.req({path:'/api/threads/'+threads[0].id+'/items'})).json().items.some(i=>i.text===text),{timeoutMs:6000,label:text})
  }
  assert.equal(threads.length,1)
})
