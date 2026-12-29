import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {makeEnv,writeFile} from './helper.mjs'
import {tree,register} from '../server/children.mjs'

test('登记的进程还在才动手，跳过更早的子进程，先停孙进程；对不上一个都不动',()=>{
  const root={pid:10,name:'node',at:5000}
  const rows=[{pid:11,parent:10,at:5000},{pid:12,parent:11,at:5001},{pid:13,parent:10,at:4999}]
  assert.deepEqual(tree(root,rows),[])
  assert.deepEqual(tree(root,[...rows,root]).map(r=>r.pid),[12,11,10])
  for(const change of [{name:'other.exe'},{at:1999}])
    assert.deepEqual(tree(root,[...rows,{...root,...change}]),[])
})

const alive=pid=>{
  try{process.kill(pid,0);return true}catch{return false}
}
async function until(check){
  for(let i=0;i<300;i++){
    if(check())return
    await delay(50)
  }
  assert.fail('等待超时 '+check)
}

test('正常退出删登记，登记目录不可写也能运行',async t=>{
  const {home,cleanup}=makeEnv()
  t.after(cleanup)
  const dir=path.join(home,'children')
  const p=spawn(process.execPath,['-e','process.stdin.resume()'])
  t.after(()=>p.kill())
  register(p,home,process.execPath)
  const file=path.join(dir,p.pid+'.json')
  await until(()=>fs.existsSync(file)&&fs.statSync(file).size)
  p.stdin.end()
  await until(()=>!fs.existsSync(file))
  fs.rmdirSync(dir)
  writeFile(dir,'')
  const q=spawn(process.execPath,['-e','process.exit(0)'])
  register(q,home,process.execPath)
  assert.equal((await once(q,'exit'))[0],0)
})

test('强杀后台后重开，清掉命令行和孙进程，保留被占用的 PID',{skip:process.platform!=='win32'},async t=>{
  const {home,sourceHome,root,cleanup}=makeEnv()
  const dir=path.join(home,'children'),ready=path.join(root,'ready')
  const fake=writeFile(path.join(root,'fake.cjs'),`
    const p=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})
    require('fs').writeFileSync(process.argv[2],JSON.stringify([process.pid,p.pid]))
  `)
  const cli=new URL('../server/cli.mjs',import.meta.url)
  const hook=writeFile(path.join(root,'hook.mjs'),`
    import {launch} from '${cli}'
    import cp from 'node:child_process'
    import {syncBuiltinESMExports} from 'node:module'
    // Windows 上脱离 Node 的作业对象，让假命令行能活过后台崩溃。
    process.once('message',file=>{
      const spawn=cp.spawn
      cp.spawn=(cmd,args,opts)=>spawn(cmd,args,{...opts,detached:true})
      syncBuiltinESMExports()
      launch([process.execPath,file],[process.env.READY])
    })
  `)
  let server,pids=[]
  async function stop(){
    if(server&&server.exitCode===null&&server.signalCode===null){
      const done=once(server,'exit')
      server.kill('SIGKILL')
      await done
    }
  }
  t.after(async()=>{
    await stop()
    for(const pid of pids)if(alive(pid))process.kill(pid,'SIGKILL')
    cleanup()
  })
  async function boot(){
    server=spawn(process.execPath,['--import',pathToFileURL(hook).href,'server/main.mjs'],{
      env:{...process.env,AI_HUB_HOME:home,AI_HUB_SOURCE_HOME:sourceHome,AI_HUB_PORT:'0',AI_HUB_ONLY:'none',READY:ready},
      stdio:['ignore','pipe','inherit','ipc'],windowsHide:true})
    let output=''
    server.stdout.on('data',d=>output+=d)
    await until(()=>output.includes('http://127.0.0.1:'))
    assert.doesNotMatch(output,/:4777\b/)
  }
  await boot()
  server.send(fake)
  await until(()=>fs.existsSync(ready)&&fs.statSync(ready).size)
  pids=JSON.parse(fs.readFileSync(ready))
  const file=path.join(dir,pids[0]+'.json')
  await until(()=>fs.existsSync(file)&&fs.statSync(file).size)
  assert.ok(pids.every(alive),String(pids.map(alive)))
  await stop()
  assert.ok(pids.every(alive),String(pids.map(alive)))
  writeFile(path.join(dir,'1.json'),'{')
  const other=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})
  t.after(()=>other.kill())
  writeFile(path.join(dir,other.pid+'.json'),JSON.stringify({pid:other.pid,name:'node.exe',at:Date.now()-60000}))
  await boot()
  await delay(200)
  assert.ok(pids.every(pid=>!alive(pid)),fs.readFileSync(path.join(home,'hub.log'),'utf8'))
  assert.ok(alive(other.pid))
  assert.deepEqual(fs.readdirSync(dir),[])
})
