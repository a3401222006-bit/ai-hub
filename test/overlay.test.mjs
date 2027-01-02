import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {open} from '../server/db.mjs'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {overlay,detail,members,roster} from '../server/overlay.mjs'

test('members and pending fallback',t=>{
  const all=['claude','codex','antigravity']
  assert.deepEqual(members(()=>false),all)
  assert.deepEqual(members(()=>true),all)
  const ids=members(id=>id!=='claude')
  assert.deepEqual(ids,['codex','antigravity'])
  const pending=[{provider:'claude',threadId:'t'},{provider:'antigravity',threadId:'u'}]
  const state=overlay(fixture(t).db,pending,1000000,ids)
  assert.deepEqual(state.providers,ids)
  assert.deepEqual(state.pending,[{provider:'codex',threadId:'t'},pending[1]])
  assert.equal(pending[0].provider,'claude')
})

test('另外接的 AI：名字、颜色照总管给的，没准备好的不出现',()=>{
  const r=roster({members:['claude','qwen'],agents:[{id:'qwen',name:'Qwen Code',color:'#010203',ready:true},{id:'kimi',name:'Kimi',ready:false}]})
  assert.deepEqual(r,{ids:['claude','qwen'],agents:[{id:'qwen',name:'Qwen Code',color:0x8d8d8e}]})
  assert.equal(roster({agents:[{id:'x1',name:'X',ready:true}]}).agents[0].color>0,true)
  assert.equal(roster({}).ids,null)
})

function fixture(t,finish){
  const dir=mkdtempSync(join(process.cwd(),'.overlay-'))
  const db=open(dir)
  t.after(async()=>{
    if(finish)await finish()
    db.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  db.exec(`
    INSERT INTO threads(id,machine,updated_at) VALUES('t','pc',1000000);
    INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version)
      VALUES('n','t','claude','app','n','pc',1);
    UPDATE threads SET current_ref='n';
  `)
  return {db,dir,read:()=>overlay(db,[],1000000)}
}

test('最近一轮结束覆盖最后记录，后续新消息重新唤醒',t=>{
  const {db,read}=fixture(t)
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at)
    VALUES('a','t','n','message','user',1,999000)`)
  assert.equal(read().running.length,1)
  db.exec(`INSERT INTO runs(id,thread_id,cwd,status,provider,started_at,ended_at)
    VALUES('r','t','.','done','claude',998000,999000)`)
  assert.deepEqual(read().running,[])
  db.exec("UPDATE items SET created_at=999001")
  assert.equal(read().running.length,1)
  db.exec("UPDATE runs SET status='running',ended_at=NULL,relay='{\"from\":\"codex\"}'")
  assert.deepEqual(read().links,[{from:'codex',to:'claude'}])
})

test('中断派活后残留的工具记录不再点亮水滴',t=>{
  const {db,read}=fixture(t)
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at,tool_name,tool_status)
    VALUES('a','t','n','tool','claude',1,998000,'mcp__gpt__ask_gpt','running');
    INSERT INTO runs(id,thread_id,cwd,status,provider,started_at,ended_at)
    VALUES('r','t','.','interrupted','claude',997000,999000)`)
  assert.deepEqual(read().running,[])
  assert.deepEqual(read().links,[])
})

function caller(db,origin,at){ // 另一家的会话，被叫起来的
  db.prepare("INSERT INTO threads(id,machine,updated_at) VALUES('g','pc',1000000)").run()
  db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES('gn','g','codex',?,'gn','pc',1)").run(origin)
  db.exec("UPDATE threads SET current_ref='gn' WHERE id='g'")
  db.prepare("INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at) VALUES('gi','g','gn','message','user',1,?)").run(at)
}
test('命令行叫起来的别家也连上，答完再连一会儿，没人叫就不连',t=>{
  const {db,read}=fixture(t)
  caller(db,'ask_gpt',1000000-4*60000)
  assert.deepEqual(read().links,[{from:'claude',to:'codex'}]) // 想了四分钟也算在忙
  assert.deepEqual(read().running.map(r=>r.provider),['codex'])
  db.exec("UPDATE items SET author='codex',created_at=970000 WHERE id='gi'")
  assert.deepEqual(read().links,[{from:'claude',to:'codex'}])
  assert.deepEqual(read().running,[])
  db.exec("UPDATE items SET created_at=950000 WHERE id='gi'")
  assert.deepEqual(read().links,[])
  db.exec("UPDATE natives SET origin='exec' WHERE id='gn'; UPDATE items SET author='user',created_at=999000 WHERE id='gi'")
  assert.deepEqual(read().links,[]) // 用户自己在命令行跑的
  db.exec("INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at) VALUES('c','t','n','message','user',1,999000)")
  assert.deepEqual(read().links,[{from:'claude',to:'codex'}])
  db.exec("UPDATE natives SET origin='app' WHERE id='gn'")
  assert.deepEqual(read().links,[]) // 两边各聊各的
})

test('群里接着上一家说的连上，交完棒再连一会儿',t=>{
  const {db,read}=fixture(t)
  db.exec(`UPDATE threads SET grp='{"members":["claude","codex"],"host":"claude"}';
    INSERT INTO runs(id,thread_id,cwd,status,provider,started_at,ended_at) VALUES('r1','t','.','done','codex',900000,910000),('r2','t','.','running','claude',990000,NULL)`)
  assert.deepEqual(read().links,[{from:'codex',to:'claude'}])
  db.exec(`UPDATE runs SET status='done',ended_at=980000,relay='{"n":1,"from":"codex","multi":false}' WHERE id='r2'`)
  assert.deepEqual(read().links,[{from:'codex',to:'claude'}])
  db.exec("UPDATE runs SET ended_at=950000 WHERE id='r2'")
  assert.deepEqual(read().links,[])
})

test('同一会话后续用户消息结束等待，助手消息保留连线',t=>{
  const {db,read}=fixture(t)
  db.exec(`INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at,tool_name,tool_status)
    VALUES('a','t','n','tool','claude',1,998000,'mcp__gpt__ask_gpt','running'),
          ('b','t','n','message','claude',2,999000,NULL,NULL)`)
  assert.deepEqual(read().running.map(r=>r.provider),['claude','codex'])
  assert.deepEqual(read().links,[{from:'claude',to:'codex'}])
  db.exec("UPDATE items SET author='user' WHERE id='b'")
  assert.deepEqual(read().links,[])
  assert.deepEqual(read().running.map(r=>r.provider),['claude'])
})

test('详情按本地日去重，不计读缓存，排除派活、复核和对比',t=>{
  const {db,read}=fixture(t)
  const now=+new Date(2026,5,6,12)
  db.exec(`UPDATE threads SET title='桌面',project='水滴';
    INSERT INTO runs(id,thread_id,cwd,status,provider,started_at,model)
      VALUES('run','t','.','running','claude',900000,'opus');
    INSERT INTO items(id,thread_id,native_ref,kind,author,ord,created_at,tool_name,tool_status)
      VALUES('i','t','n','tool','claude',1,999000,'Edit','running')`)
  for(const id of ['app','review','compare','subagent','ask_gpt']){
    db.prepare('INSERT INTO threads(id,machine,updated_at) VALUES(?,?,?)').run(id,'pc',now)
    db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version) VALUES(?,?,'claude',?,?,'pc',1)").run(id,id,id,id)
    db.prepare('UPDATE threads SET current_ref=? WHERE id=?').run(id,id)
  }
  const put=db.prepare('INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)')
  put.run('k','n',now,'opus',null,10,999,2)
  put.run('k','app',now,'opus',null,10,999,2)
  put.run('old','n',now-7*86400000,'old',null,2,3,4)
  const info=detail(db,read(),'claude',now)
  assert.equal(info.model,'opus')
  assert.deepEqual(info.tasks,[{threadId:'t',title:'桌面',project:'水滴',since:900000,tool:'编辑文件',from:null,to:null,mine:true}])
  assert.deepEqual(info.recent.map(r=>[r.threadId,r.kind,r.unread]),[['app','chat',true]])
  assert.equal(info.days.length,7)
  assert.deepEqual(info.days.at(-1),{day:'2026-06-06',tokens:12,count:1})
  assert.equal(info.days.reduce((n,d)=>n+d.tokens,0),12)
  assert.equal(info.last,'t')
})

test('最近五个目录都已删除时，卡片继续找上一个可用目录',t=>{
  const {db,dir,read}=fixture(t)
  db.prepare("UPDATE natives SET cwd=? WHERE id='n'").run(dir)
  for(let i=1;i<=5;i++){
    const id='t'+i
    db.prepare('INSERT INTO threads(id,machine,updated_at) VALUES(?,?,?)').run(id,'pc',1000000+i)
    db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,adapter_version,cwd) VALUES(?,?,'claude','app',?,'pc',1,?)").run(id,id,id,join(dir,id))
    db.prepare('UPDATE threads SET current_ref=? WHERE id=?').run(id,id)
  }
  assert.equal(detail(db,read(),'claude').folder,dir)
})

test('助手串行返回状态、详情和动作，失败发送仅请求一次',{timeout:10000},async t=>{
  let child,exit
  const {dir,db}=fixture(t,async()=>{
    if(child){child.stdin.end();assert.deepEqual(await exit,[0,null])}
  })
  db.exec("UPDATE threads SET current_ref='n',title='中文标题'")
  const calls=[]
  let connected
  const ready=new Promise(resolve=>{connected=resolve})
  const server=createServer(async(req,res)=>{
    if(req.url==='/api/events'){res.writeHead(200).flushHeaders();connected();return}
    if(req.url==='/api/inbox'){
      const body=Buffer.from('{"items":[{"threadId":"t","title":"中文标题","provider":"claude","kind":"needs_you"}]}')
      const split=body.indexOf('中')+1
      res.write(body.subarray(0,split))
      setTimeout(()=>res.end(body.subarray(split)),20)
      return
    }
    if(req.url==='/api/quotas'){res.end('{"members":["claude"],"agents":[]}');return}
    if(req.url==='/api/art'){res.end('{"art":{"dsh":"@x"}}');return}
    let body=''
    req.setEncoding('utf8')
    for await(const chunk of req)body+=chunk
    calls.push([req.method,req.url,req.headers['x-ai-hub'],JSON.parse(body)])
    if(req.url.endsWith('/send')){res.statusCode=409;res.end('{"message":"正在忙，请稍后"}')}
    else res.end('{"windows":0}')
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections();server.close()})
  writeFileSync(join(dir,process.platform==='win32'?'claude.exe':'claude'),'')
  child=spawn(process.execPath,['--no-warnings','server/overlay.mjs','http://127.0.0.1:'+server.address().port+'/'],
    {env:{...process.env,AI_HUB_HOME:dir,PATH:dir,AI_HUB_ONLY:'claude'},windowsHide:true})
  child.stderr.pipe(process.stderr,{end:false})
  exit=once(child,'exit')
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  async function ask(req){
    child.stdin.write((req?JSON.stringify(req):'')+'\n')
    const s=JSON.parse((await lines.next()).value)
    if(s.art)drawn.push(s.art)
    return s
  }
  const drawn=[]
  await Promise.race([ready,exit.then(()=>{throw Error('helper exited')})])
  for(let i=0;i<100;i++){
    const state=await ask()
    if(!state.offline){assert.equal(state.detail,undefined);break}
  }
  assert.equal((await ask({want:'claude'})).detail.recent[0].title,'中文标题')
  let pending=[]
  for(let i=0;i<100&&!pending.length;i++){
    await new Promise(resolve=>setTimeout(resolve,10))
    pending=(await ask()).pending
  }
  assert.equal(pending[0]?.title,'中文标题')
  assert.deepEqual(await ask({do:'open',id:'t'}),{done:true,message:'',windows:0})
  assert.deepEqual(await ask({do:'stop',id:'t'}),{done:true,message:''})
  const text='第一行\n第二行 🐟'
  assert.deepEqual(await ask({do:'send',thread:'t',text}),{done:false,message:'正在忙，请稍后'})
  assert.deepEqual(await ask({do:'send',provider:'codex',text,cwd:'C:/x'}),{done:true,message:''})
  for(let i=0;i<3;i++)await ask()
  assert.deepEqual(drawn,[{dsh:'@x'}]) // 画稿只带一次
  assert.deepEqual(calls,[
    ['POST','/api/open','1',{threadId:'t'}],['POST','/api/threads/t/stop','1',{}],
    ['POST','/api/threads/t/send','1',{text}],['POST','/api/chats','1',{provider:'codex',text,cwd:'C:/x'}]
  ])
})

test('后台被强行关掉几次，水滴也只留一条连接',{timeout:40000},async t=>{
  const {dir}=fixture(t)
  let open=new Set(),seen=0,child
  const serve=port=>new Promise(resolve=>{
    const s=createServer((req,res)=>{
      if(req.url!=='/api/events'){res.end('{}');return}
      seen++;open.add(res);res.on('close',()=>open.delete(res))
      res.writeHead(200).flushHeaders();res.write(': hi\n\n')
    })
    s.listen(port,'127.0.0.1',()=>resolve(s))
  })
  let server=await serve(0)
  const port=server.address().port
  t.after(()=>{child?.kill();server.closeAllConnections();server.close()})
  child=spawn(process.execPath,['--no-warnings','server/overlay.mjs','http://127.0.0.1:'+port+'/'],
    {env:{...process.env,AI_HUB_HOME:dir,PATH:dir,AI_HUB_ONLY:'claude'},windowsHide:true})
  const until=async n=>{for(let i=0;i<200&&seen<n;i++)await new Promise(r=>setTimeout(r,50))}
  await until(1)
  for(let round=0;round<3;round++){
    const before=seen
    for(const res of open)res.socket.resetAndDestroy() // 和强行结束后台一样：连接是被掐断的
    await until(before+1)
    await new Promise(r=>setTimeout(r,500))
    assert.equal(open.size,1)
  }
  assert.equal(seen,4)
})
