import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {makeEnv,writeFile} from './helper.mjs'
import {Preview} from '../server/preview.mjs'
import {relative} from '../server/files.mjs'

const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
test('Edge 隔离页跳转被拦，目标没有收到请求',{skip:!process.env.HUB_TEST_EDGE||!fs.existsSync(edge),timeout:20000},async t=>{
  const env=makeEnv(),preview=new Preview(relative,()=>false)
  const profile=fs.mkdtempSync(path.resolve('edge-preview-'))
  const hits=[],messages=[]
  const done=Promise.withResolvers()
  const server=http.createServer((req,res)=>{
    if(req.url==='/outside')hits.push(req.url)
    if(req.url.startsWith('/event/')){
      messages.push(req.url.slice(7))
      if(messages.includes('blocked'))done.resolve()
    }
    res.setHeader('Content-Type','text/html')
    res.end(req.url==='/'?'<script>onmessage=e=>{if(e.source===frames[0])fetch("/event/"+e.data.hub)}</script>'+
      '<iframe sandbox="allow-scripts allow-forms allow-modals" src="'+src+'"></iframe>':'')
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/'
  const file=writeFile(path.join(env.root,'index.html'),
    '<script>parent.postMessage({hub:"started"},"*");location.href="'+url+'outside"</script>')
  const box={root:env.root,async open(){
    const fd=await fs.promises.open(file)
    return {fd,info:await fd.stat()}
  }}
  const src=preview.isolate(box,await preview.url(box,'index.html'))
  const browser=spawn(edge,['--headless=new','--no-first-run','--disable-background-networking',
    '--user-data-dir='+profile,url],{stdio:'ignore'})
  t.after(async()=>{
    t.diagnostic(JSON.stringify({messages,hits}))
    if(browser.exitCode===null&&browser.signalCode===null){browser.kill();await once(browser,'exit')}
    server.close()
    await preview.stop()
    env.cleanup()
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  })
  t.diagnostic('Edge '+url)
  await Promise.race([done.promise,once(browser,'exit').then(([code])=>assert.fail('Edge exit '+code))])
  await new Promise(resolve=>setTimeout(resolve,500))
  assert.ok(messages.includes('started'))
  assert.deepEqual(hits,[])
})
