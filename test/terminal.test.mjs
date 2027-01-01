import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once,EventEmitter} from 'node:events'
import {readFileSync,mkdirSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {runInNewContext} from 'node:vm'
import path from 'node:path'
import {open} from '../server/db.mjs'
import {api} from '../server/http.mjs'
import {makeEnv,rawRequest} from './helper.mjs'

test('终端只收本机会话编号，按顺序在当前副本启动',async t=>{
  const env=makeEnv(),db=open(env.home)
  t.after(()=>{db.close();env.cleanup()})
  const cwd=path.join(env.root,"单独 一份's")
  mkdirSync(cwd)
  db.exec("INSERT INTO threads(id,machine,current_ref) VALUES('t','pc','n')")
  db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version,cwd) VALUES('n','t','dsh','app','n','pc',1,?)").run(cwd)
  const calls=[]
  let found=true,finished
  function launch(name,args,opts){
    calls.push(name)
    assert.deepEqual(args,[])
    assert.deepEqual(opts,{cwd,detached:true,stdio:'ignore'})
    if(found&&name==='xterm'){
      const child=spawn(process.execPath,['-e',"require('fs').writeFileSync('cwd.txt',process.cwd())"],opts)
      finished=once(child,'exit')
      return child
    }
    const child=new EventEmitter()
    child.unref=()=>{}
    queueMicrotask(()=>child.emit('error',Object.assign(new Error(),{code:'ENOENT'})))
    return child
  }
  async function serve(options){
    const app=api(db,null,env.home,{platform:'linux',launch,...options})
    const server=createServer(app.handle)
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{server.close();return app.stop()})
    return (body={threadId:'t'},headers={})=>rawRequest(server.address().port,{path:'/api/terminal',method:'POST',headers:{'x-ai-hub':'1',...headers},body})
  }
  const post=await serve({gate:{token:'test'}})
  assert.equal((await post(undefined,{'x-ai-hub-gate':'test'})).status,403)
  for(const key of ['path','cwd','command'])assert.equal((await post({threadId:'t',[key]:'x'})).status,400)
  assert.equal((await post()).status,200)
  assert.equal((await finished)[0],0)
  assert.equal(readFileSync(path.join(cwd,'cwd.txt'),'utf8'),cwd)
  assert.deepEqual(calls,['x-terminal-emulator','gnome-terminal','konsole','xfce4-terminal','kitty','alacritty','xterm'])
  found=false
  assert.match((await post()).json().message,/未找到终端/)
  const remote=await serve({socket:path.join(env.root,'remote')})
  assert.equal((await remote()).status,403)
  const win=await serve({platform:'win32'})
  assert.equal((await win()).status,405)
})

test('窗口、本机网页和远程或嵌入网页的终端按钮',()=>{
  const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8')
  const code=source.slice(source.indexOf('function terminalButtons()'),source.indexOf('async function openTerminal('))
  for(const [inApp,terminal,embedded,normal,admin] of [
    [true,false,false,true,true],[false,true,false,true,false],
    [false,false,false,false,false],[true,true,true,false,false]
  ]){
    const buttons={}
    runInNewContext(code+'terminalButtons()',{$:id=>buttons[id]??={},S:{thread:{},options:{terminal}},desktop:{inApp,embedded}})
    assert.equal(buttons.terminal.hidden,!normal)
    assert.equal(buttons['in-terminal'].hidden,!normal)
    assert.equal(buttons['terminal-admin'].hidden,!admin)
  }
})
