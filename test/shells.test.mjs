import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync} from 'node:fs'
import {rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {Output,shells} from '../server/shells.mjs'

const elevated=()=>process.platform==='win32'&&spawnSync('fltmc',{windowsHide:true}).status===0 // 这个命令只有管理员能跑

test('大量输出只留最后一兆',()=>{
  const out=new Output()
  for(let i=0;i<2000;i++)out.push(Buffer.alloc(16384,i))
  assert.equal(out.bytes.length,1048576)
  assert.equal(out.bytes[(out.end-1)%out.bytes.length],1999%256)
})

test('本机终端、门禁、改尺寸和断线续读',{timeout:45000},async t=>{
  const cwd=mkdtempSync(path.join(tmpdir(),"中文 ' 空格"))
  const hub=shells(id=>({cwd:id==='missing'?path.join(cwd,'missing'):cwd}))
  const server=createServer((req,res)=>{
    const [,id,action]=req.url.split('?')[0].split('/')
    hub.handle(req,res,(status,data={})=>{
      res.writeHead(status)
      res.end(JSON.stringify(data))
    },id||undefined,action,new URL(req.url,'http://localhost').searchParams)
  })
  t.after(async()=>{
    hub.stop()
    server.closeAllConnections()
    server.close()
    // 终端进程刚停，Windows 要过一会儿才放开它所在的文件夹
    for(let i=0;;i++)try{await rm(cwd,{recursive:true,force:true});break}catch(e){if(i>50)throw e;await new Promise(r=>setTimeout(r,100))}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base='http://127.0.0.1:'+server.address().port+'/'
  const headers={'x-ai-hub':'1','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'}
  const call=(url,body,h={})=>fetch(base+url,{headers:{...headers,...h},method:body?'POST':'GET',body:JSON.stringify(body),signal:AbortSignal.timeout(30000)})
  for(const h of [{'sec-fetch-site':'cross-site'},{'x-ai-hub-gate':'device'},{origin:'null'},{'sec-fetch-dest':'iframe'}]){
    for(const body of [undefined,{thread:'a'}])assert.equal((await call('',body,h)).status,403)
  }
  const missing=await call('',{thread:'missing'})
  assert.equal(missing.status,404)
  assert.ok((await missing.json()).message)
  const opened=await call('',{thread:'a'})
  assert.equal(opened.status,200)
  const {id,key,resize}=await opened.json()
  if(elevated()){ // GitHub 的 Windows 机器就是管理员：这时故意不给开终端，只查确实没开成
    const end=await (await call(id+'/output?after=0',undefined,{'x-shell-key':key})).text()
    assert.equal(end,'event: exit\ndata: 1\n\n')
    return
  }
  for(const h of [{},{'x-shell-key':'wrong'}]){
    assert.equal((await call(id+'/output',undefined,h)).status,403)
    assert.equal((await call(id+'/input',{data:'x'},h)).status,403)
  }
  headers['x-shell-key']=key
  let pos=0
  const bytes=[]
  async function read(marker){
    const res=await call(id+'/output?after='+pos)
    assert.equal(res.status,200)
    let pending=''
    for await(const chunk of res.body){
      pending+=Buffer.from(chunk).toString()
      const events=pending.split('\n\n')
      pending=events.pop()
      for(const event of events){
        const [,offset,data]=event.match(/^id: (\d+)\ndata: (.*)$/)??[]
        assert.ok(data,event)
        const b=Buffer.from(data,'base64')
        pos+=b.length
        assert.equal(pos,Number(offset))
        bytes.push(b)
      }
      const text=Buffer.concat(bytes).toString()
      if(marker.test?.(text)??text.includes(marker))return
    }
    assert.fail()
  }
  const input=async data=>assert.equal((await call(id+'/input',{data})).status,200)
  const win=process.platform==='win32'
  assert.equal(resize,process.platform!=='linux')
  if(win)await read('>') // 后面的空格有时画成「光标右移一格」
  assert.equal((await call(id+'/resize',{cols:92,rows:37})).status,resize?200:501)
  await input(win?'echo ("中文😀"+(20+22))\r':"echo 中文😀$((20+22))\n")
  await read('中文😀42')
  await input(win?'echo (300+21)\r':'echo $((300+21))\n')
  await read('321')
  await input(win?'ping -n 30 127.0.0.1\r':'sleep 30\n')
  if(win)await read('TTL=') // 电脑忙时 ping 起得慢，没起来就按 Ctrl+C 会落空
  else await new Promise(r=>setTimeout(r,1500))
  await input('\x03')
  await read(win?/Control-C[^>]*>/:'^C') // 中断那一刻会清掉已打的字，等提示符回来再打
  await input(win?'echo (500+55)\r':'echo $((500+55))\n')
  await read('555')
  assert.equal((await call(id+'/close',{})).status,200)
})
