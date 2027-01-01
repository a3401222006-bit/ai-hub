import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {open} from '../server/db.mjs'
import {Chat} from '../server/chat.mjs'
import {command,run,isOpen,desktopApps,noApps} from '../server/desktop.mjs'
import {makeEnv,writeFile,waitUntil} from './helper.mjs'

const fake=fileURLToPath(new URL('./fake-cli.mjs',import.meta.url))
const ID='11111111-2222-4333-8444-555555555555'

// 假的桌面应用：开没开、成不成都由测试说了算，登记只记下来
function apps(more){
  const a={platform:'win32',claude:true,antigravity:true,calls:[],asked:[],fail:false,most:0,now:0,wait:0,
    async open(name){this.asked.push(name);return this[name]},
    async register(o){
      this.calls.push(o);this.most=Math.max(this.most,++this.now)
      try{
        if(this.wait)await new Promise(r=>setTimeout(r,this.wait))
        if(this.fail)throw Object.assign(new Error('不行'),{code:'exit_1'})
      }finally{this.now--}
    }}
  return Object.assign(a,more)
}
function rig(t,more){
  const env=makeEnv('ai-hub-desk-'),log=path.join(env.root,'log.jsonl'),cwd=path.join(env.root,'proj')
  fs.mkdirSync(cwd)
  const old={...process.env}
  Object.assign(process.env,{AI_HUB_SOURCE_HOME:env.sourceHome,HUB_FAKE_BRAIN:env.sourceHome})
  const cli=Object.fromEntries([['claude','claude'],['codex','codex'],['antigravity','agy']].map(([k,v])=>[k,[process.execPath,fake,v,'--log',log]]))
  const r={env,log,cwd,apps:apps(more),db:open(env.home)}
  const make=()=>new Chat(r.db,{home:env.home,sourceHome:env.sourceHome,cli,apps:r.apps,appsMs:20})
  r.chat=make()
  r.restart=async()=>{await r.chat.close();r.chat=make()}
  r.done=async id=>{
    await waitUntil(()=>!r.chat.active.has(id),{label:'这一轮答完'})
    await r.chat.desk.busy
  }
  r.create=async(b={})=>{
    const id=(await r.chat.create({provider:'claude',cwd,text:'hi',...b}))[1].threadId
    await r.done(id)
    return id
  }
  r.send=async(id,b={})=>{await r.chat.send(id,{text:'again',...b});await r.done(id)}
  r.mark=id=>r.chat.desk.get(id)
  r.marks=()=>r.db.prepare("SELECT substr(key,9) id FROM meta WHERE key GLOB 'deskapp:*'").all().map(x=>x.id)
  r.native=id=>r.db.prepare('SELECT * FROM natives WHERE thread_id=?').get(id)
  r.starts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(l=>JSON.parse(l)).filter(l=>l.provider==='agy'&&l.event==='start'&&l.args[0]==='acp')
  r.status=id=>r.db.prepare('SELECT status FROM runs WHERE thread_id=? ORDER BY rowid DESC LIMIT 1').get(id).status
  t.after(async()=>{
    await r.chat.close();r.db.close()
    for(const k of ['AI_HUB_SOURCE_HOME','HUB_FAKE_BRAIN'])if(k in old)process.env[k]=old[k];else delete process.env[k]
    env.cleanup()
  })
  return r
}
const pause=()=>new Promise(r=>setTimeout(r,100))

test('Claude：第一轮结束登记一次，第二轮不再登记',async t=>{
  const r=rig(t),id=await r.create()
  await waitUntil(()=>r.mark(id)==='done')
  assert.equal(r.apps.calls.length,1)
  const [c]=r.apps.calls
  assert.equal(c.id,r.native(id).native_id)
  assert.equal(c.cwd,r.cwd)
  assert.equal(c.cmd[1],fake)
  await r.send(id);await pause()
  assert.equal(r.apps.calls.length,1)
})

test('Claude：手机只读新建的、另开的普通会话也算',async t=>{
  const r=rig(t),id=await r.create({limit:'read'})
  await waitUntil(()=>r.mark(id)==='done')
  const other=(await r.chat.branch(id,{provider:'claude',text:'另开'}))[1].threadId
  await r.done(other)
  await waitUntil(()=>r.mark(other)==='done')
  assert.equal(r.apps.calls.length,2)
})

test('Claude：桌面版没开先留着，不算失败；开了再补',async t=>{
  const r=rig(t,{claude:false}),id=await r.create()
  await waitUntil(()=>r.apps.asked.length>8)
  assert.equal(r.apps.calls.length,0)
  assert.equal(r.mark(id),'todo:0')
  r.apps.claude=null // 查不出来也不跑，免得把它启动起来
  await pause()
  assert.equal(r.apps.calls.length,0)
  r.apps.claude=true
  await waitUntil(()=>r.mark(id)==='done')
  assert.equal(r.apps.calls.length,1)
})

test('Claude：失败重试到 5 次为止，聊天不受影响',async t=>{
  const errors=t.mock.method(console,'error',()=>{})
  const r=rig(t,{fail:true}),id=await r.create({text:'不能进日志的话'})
  await waitUntil(()=>r.mark(id)==='gave')
  await pause()
  assert.equal(r.apps.calls.length,5)
  assert.equal(r.status(id),'done')
  await r.send(id);await pause()
  assert.equal(r.status(id),'done')
  assert.equal(r.apps.calls.length,5)
  assert.equal(r.chat.desk.timer,null) // 没有待办就不查了
  assert.equal(errors.mock.calls.length,5)
  assert.doesNotMatch(errors.mock.calls.map(c=>c.arguments.join(' ')).join(),/不能进日志/)
})

test('Claude：一次只登记一个',async t=>{
  const r=rig(t,{claude:false,wait:80}),a=await r.create()
  const other=path.join(r.env.root,'other');fs.mkdirSync(other)
  const b=await r.create({cwd:other})
  r.apps.claude=true
  await waitUntil(()=>r.mark(a)==='done'&&r.mark(b)==='done')
  assert.equal(r.apps.calls.length,2)
  assert.equal(r.apps.most,1)
})

test('Claude：后台重启后待办还在',async t=>{
  const r=rig(t,{claude:false}),id=await r.create()
  await r.restart()
  assert.equal(r.mark(id),'todo:0')
  r.apps.claude=true
  await waitUntil(()=>r.mark(id)==='done')
  assert.equal(r.apps.calls.length,1)
})

test('Claude：第一轮没答完的，之后正常答完再登记',async t=>{
  t.mock.method(console,'error',()=>{})
  const r=rig(t),id=(await r.chat.create({provider:'claude',cwd:r.cwd,text:'SLOW'}))[1].threadId
  await r.chat.stop(id);await r.done(id)
  assert.equal(r.mark(id),'new')
  assert.equal(r.apps.calls.length,0)
  await r.send(id)
  await waitUntil(()=>r.mark(id)==='done')
})

test('Claude：设置关掉不做',async t=>{
  const r=rig(t)
  r.chat.settings.patch({desktopSync:false})
  const id=await r.create();await pause()
  assert.equal(r.mark(id),'off')
  r.chat.settings.patch({desktopSync:true})
  await r.send(id);await pause()
  assert.equal(r.apps.calls.length,0)
})

test('Claude：桌面版登记表里已经有、或文件夹不在了，都不再跑命令',async t=>{
  const r=rig(t,{claude:false}),a=await r.create()
  const gone=path.join(r.env.root,'gone');fs.mkdirSync(gone)
  const b=await r.create({cwd:gone})
  writeFile(path.join(r.env.sourceHome,'AppData','Roaming','Claude','claude-code-sessions','x','y','local_1.json'),JSON.stringify({sessionId:'local_1',cliSessionId:r.native(a).native_id}))
  r.db.prepare('UPDATE natives SET cwd=? WHERE thread_id=?').run(path.join(gone,'没了'),b) // 刚用过的文件夹在 Windows 上删不掉，改记录
  r.apps.claude=true
  await waitUntil(()=>r.mark(a)==='done'&&r.mark(b)==='skip')
  assert.equal(r.apps.calls.length,0)
})

test('Claude：Linux 上不记待办',async t=>{
  const r=rig(t,{platform:'linux'}),id=await r.create()
  assert.equal(r.mark(id),undefined)
})

test('侧边会话、群聊、对比、定时、复核都不放进桌面应用',async t=>{
  // 建好桌面版的数据文件夹，才能看出 Gemini 有没有被排除
  const r=rig(t)
  fs.mkdirSync(path.join(r.env.sourceHome,'.gemini','antigravity'),{recursive:true})
  const main=await r.create({provider:'codex',text:'WRITE'})
  await r.chat.reviews.begin(r.db.prepare('SELECT id FROM runs WHERE thread_id=?').get(main).id)
  await waitUntil(()=>!r.chat.active.size&&!r.chat.reviews.jobs.size,{label:'复核做完'})
  assert.ok(r.db.prepare("SELECT 1 FROM natives WHERE origin='review' AND provider='claude'").get(),'复核确实走了 Claude')
  for(const provider of ['claude','antigravity']){
    const side=(await r.chat.branch(main,{provider,side:true,text:'问一句'}))[1].threadId
    await r.done(side)
    await r.create({provider:undefined,grp:{members:[provider,'codex'],host:provider}})
  }
  r.chat.compares.request(null,undefined,{providers:['claude','antigravity'],text:'比一比',cwd:r.cwd})
  await waitUntil(()=>!r.chat.active.size&&!r.chat.starts.size,{label:'对比做完'})
  const s=r.chat.schedules.create({name:'定时',text:'查',provider:'claude',cwd:r.cwd,rule:{type:'every',hours:1}})[1]
  r.chat.schedules.runNow(s.id)
  await r.chat.schedules.idle()
  await waitUntil(()=>!r.chat.active.size&&!r.chat.starts.size,{label:'定时做完'})
  assert.ok(r.db.prepare("SELECT 1 FROM natives WHERE origin='scheduled'").get())
  await pause()
  assert.deepEqual(r.marks(),[])
  assert.equal(r.apps.calls.length,0)
  const gem=r.db.prepare("SELECT native_id id FROM natives WHERE provider='antigravity'").all()
  assert.ok(gem.length>=3) // 侧边、群聊、对比各建了一个
  for(const {id} of gem)assert.ok(fs.existsSync(path.join(r.env.sourceHome,'.gemini','antigravity-cli','brain',id)))
  for(const s of r.starts())assert.ok(!s.args.includes('--app-data-dir'),s.args.join(' '))
})

const gemini=async(t,more,setup=r=>fs.mkdirSync(path.join(r.env.sourceHome,'.gemini','antigravity'),{recursive:true}))=>{
  const r=rig(t,more)
  setup(r)
  r.id=await r.create({provider:'antigravity'})
  r.file=app=>path.join(r.env.sourceHome,'.gemini',app,'brain',r.native(r.id).native_id,'.system_generated','logs','transcript_full.jsonl')
  r.touch=()=>{const at=new Date(Date.now()+60000);fs.utimesSync(r.file('antigravity'),at,at)}
  return r
}

test('Gemini：建在桌面版的文件夹里，第二句还在那里，也不报 409',async t=>{
  const r=await gemini(t)
  assert.ok(fs.existsSync(r.file('antigravity')))
  assert.equal(r.native(r.id).path,null)
  assert.equal(r.chat.desktop(r.native(r.id)),true)
  r.chat.runners.antigravity.release({nativeId:r.native(r.id).native_id,cwd:r.cwd}) // 换新进程，看第二句带的参数
  await new Promise(done=>setTimeout(done,300))
  await r.send(r.id)
  assert.equal(r.status(r.id),'done')
  assert.ok(r.starts().length>=2)
  for(const s of r.starts())assert.deepEqual(s.args.slice(-2),['--app-data-dir','antigravity'])
  assert.deepEqual(r.apps.asked,[]) // 没被别处写过，不用查进程
})

test('Gemini：桌面版开着且别处写过才报 409，force 可以过',async t=>{
  const r=await gemini(t)
  r.touch()
  await assert.rejects(r.chat.send(r.id,{text:'x'}),{code:'desktop_session'})
  r.apps.antigravity=null // 查不出来按开着算
  await assert.rejects(r.chat.send(r.id,{text:'x'}),{code:'desktop_session'})
  await r.send(r.id,{force:true})
  assert.equal(r.status(r.id),'done')
  r.touch();r.apps.antigravity=false
  await r.send(r.id)
  assert.equal(r.status(r.id),'done')
})

test('Gemini：从没在这里聊过的桌面版会话，开着就报、没开不报',async t=>{
  const r=await gemini(t)
  r.db.prepare('DELETE FROM runs WHERE thread_id=?').run(r.id)
  r.db.prepare('UPDATE threads SET updated_at=0 WHERE id=?').run(r.id) // 不然先撞上「两分钟内别处有动静」
  await assert.rejects(r.chat.send(r.id,{text:'x'}),{code:'desktop_session'})
  r.apps.antigravity=false
  await r.send(r.id)
  assert.equal(r.status(r.id),'done')
})

for(const [name,setup] of [['桌面版数据文件夹不存在',()=>{}],['设置关掉',r=>{
  fs.mkdirSync(path.join(r.env.sourceHome,'.gemini','antigravity'),{recursive:true});r.chat.settings.patch({desktopSync:false})}]])
  test('Gemini：'+name+'时照旧建在命令行的文件夹',async t=>{
    const r=await gemini(t,{},setup)
    assert.ok(fs.existsSync(r.file('antigravity-cli')))
    assert.equal(r.chat.desktop(r.native(r.id)),false)
    await r.send(r.id)
    for(const s of r.starts())assert.ok(!s.args.includes('--app-data-dir'))
  })

test('认桌面版进程：Claude 靠程序路径，和命令行版分开',async()=>{
  const cli='claude|C:\\Users\\me\\AppData\\Local\\Claude-Data\\x\\claude-code\\2.1\\h\\claude.exe'
  const desk='claude|C:\\Program Files\\WindowsApps\\Claude_1.0_x64__x\\app\\claude.exe'
  assert.equal(isOpen('claude','win32',[cli,'claude|']),false)
  assert.equal(isOpen('claude','win32',[cli,desk]),true)
  assert.equal(isOpen('antigravity','win32',['Antigravity|C:\\a\\Antigravity.exe']),true)
  assert.equal(isOpen('antigravity','win32',['agy|C:\\a\\agy.exe']),false)
  assert.equal(isOpen('claude','darwin',['/Applications/Claude.app/Contents/MacOS/Claude']),true)
  assert.equal(isOpen('claude','darwin',['/Users/u/Library/Application Support/Claude/claude-code/2.1/claude.app/Contents/MacOS/claude']),false)
  assert.equal(isOpen('antigravity','darwin',['/Applications/Antigravity.app/Contents/MacOS/Electron']),true)
  assert.equal(isOpen('antigravity','linux',['/usr/share/antigravity/antigravity']),true)
  let asked=0
  const a=desktopApps('win32',async()=>{asked++;return [desk]})
  assert.equal(await a.open('claude'),true)
  assert.equal(await a.open('antigravity'),false)
  assert.equal(asked,1) // 一次查完，缓存几秒
  assert.equal(await desktopApps('win32',async()=>{throw new Error('查不了')}).open('claude'),null)
})

test('测试环境默认不碰真的桌面应用',async t=>{
  const r=rig(t)
  await r.chat.close()
  assert.equal(new Chat(r.db,{home:r.env.home,sourceHome:r.env.sourceHome,cli:{}}).apps,noApps)
})

test('登记命令的拼法',()=>{
  const win=command('win32',['C:\\Program Files\\node.exe','C:\\a b\\cli.js'],ID,'C:\\w [1]')
  assert.match(win.file,/powershell\.exe$/)
  assert.deepEqual(win.args.slice(0,3),['-NoProfile','-NonInteractive','-Command'])
  assert.match(win.args[3],/Start-Process .*-WindowStyle Hidden -PassThru.*exit \$p\.ExitCode/)
  for(const secret of [ID,'cli.js','C:\\w'])assert.ok(!win.args[3].includes(secret)) // 一律走环境变量
  assert.deepEqual(win.env,{AIHUB_DESK_FILE:'C:\\Program Files\\node.exe',AIHUB_DESK_ARGS:'"C:\\a b\\cli.js" --desktop --resume '+ID,AIHUB_DESK_DIR:'C:\\w [1]'})
  assert.equal(command('win32',['claude.exe'],ID,'C:\\w').env.AIHUB_DESK_ARGS,'--desktop --resume '+ID)
  assert.deepEqual(command('darwin',['/x/claude'],ID,'/w'),{file:'/usr/bin/script',args:['-q','/dev/null','/x/claude','--desktop','--resume',ID],cwd:'/w',env:{}})
  assert.throws(()=>command('win32',['claude.exe'],'x; calc','C:\\w'))
})

// 用假命令行真跑一遍 PowerShell：终端、引号、目录、退出码、超时
test('Windows 上启动器真能跑',{skip:process.platform!=='win32'},async t=>{
  const env=makeEnv('ai-hub-desk-run-')
  t.after(()=>env.cleanup())
  const dir=path.join(env.root,'项目 [1] & $x'),log=path.join(env.root,'a b','log.jsonl')
  fs.mkdirSync(dir)
  const c=command('win32',[process.execPath,fake,'claude','--log',log],ID,dir)
  await run(c)
  const entry=fs.readFileSync(log,'utf8').trim().split('\n').map(l=>JSON.parse(l)).find(l=>l.event==='desktop')
  assert.deepEqual(entry.args,['--desktop','--resume',ID])
  assert.equal(fs.realpathSync.native(entry.cwd),fs.realpathSync.native(dir))
  assert.equal(entry.tty,true)
  writeFile(path.join(dir,'desktop-fail'),'')
  await assert.rejects(run(c),{code:'exit_3'})
  const hang=writeFile(path.join(env.root,'hang.mjs'),"import fs from 'node:fs'\nfs.writeFileSync('pid',String(process.pid))\nsetInterval(()=>{},1000)\n")
  await assert.rejects(run(command('win32',[process.execPath,hang],ID,dir),{timeout:8000}))
  const pid=+fs.readFileSync(path.join(dir,'pid'),'utf8')
  await waitUntil(()=>{try{process.kill(pid,0);return false}catch{return true}},{label:'超时后整棵进程都没了'})
})
