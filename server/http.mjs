import {Away} from './away.mjs'
import {shells} from './shells.mjs'
import {PanelAi} from './panelai.mjs'
import {cancelRestore,marker,requestRestore} from './restore.mjs'
import {directory,summary} from './backup.mjs'
import {searchTerm} from './changed.mjs'
import {kept} from './db.mjs'
import {projects} from './names.mjs'
import fs from 'node:fs'
import {threadContext} from './context.mjs'
import {builtin} from './agents.mjs'
import path from 'node:path'
import {meters} from './meter.mjs'
import {fileURLToPath} from 'node:url'
import {createHmac,randomBytes} from 'node:crypto'
import {mask} from './mask.mjs'
import {tx,event,LATEST_QUOTAS} from './db.mjs'
import {flows} from './flows.mjs'
import {attachment} from './attach.mjs'
import {exportThread,readItems} from './export.mjs'
import {usageApi} from './usage.mjs'
import {Bark} from './bark.mjs'
import {panel} from './files.mjs'
import {decisionsApi} from './decisions.mjs'
import {createLanes} from './lanes.mjs'
import {board} from './activity.mjs'
import {memoryApi} from './memory.mjs'
import os from 'node:os'
import {spawn} from 'node:child_process'

async function terminal(cwd,launch){
  for(const name of ['x-terminal-emulator','gnome-terminal','konsole','xfce4-terminal','kitty','alacritty','xterm']){
    try{
      const child=launch(name,[],{cwd,detached:true,stdio:'ignore'})
      await new Promise((resolve,reject)=>{
        child.once('error',reject)
        child.once('spawn',resolve)
      })
      child.unref()
      return true
    }catch(e){if(e.code!=='ENOENT')throw e}
  }
  return false
}
import {widget,widgetPolicy,shell} from './widget.mjs'
import {canEmbed} from './embed.mjs'
import {widgetText} from '../web/widget-markers.js'

const web=fileURLToPath(new URL('../web/',import.meta.url))
const types={'.webmanifest':'application/manifest+json','.json':'application/json','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'}
import {modes} from './approvals.mjs'
import {home as homePage,mark} from './assets.mjs'
async function readBody(req,max){
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    if(size>max)return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString()
}

const threadSQL=`SELECT t.id,t.side,t.permission,t.grp,t.title,t.project,v.cwd treeCwd,v.provider,v.origin,t.role,t.parent_thread_id parentId,
  (SELECT title FROM threads WHERE id=t.parent_thread_id) parentTitle,
  (SELECT json_group_array(provider) FROM (SELECT provider FROM natives WHERE thread_id=t.id ORDER BY rowid)) providers,t.created_at createdAt,updated_at updatedAt,
  (SELECT count(*) FROM items WHERE thread_id=t.id AND kind='message') messageCount,
  pinned,archived,t.tags FROM threads t JOIN natives v ON v.id=t.current_ref`
function tags(value){
  if(!Array.isArray(value)||value.some(s=>typeof s!=='string'))return null
  const list=[...new Set(value.map(s=>s.trim()).filter(Boolean))]
  return list.length<=8&&list.every(s=>[...s].length<=20)?list:null
}
function boolThread(t){
  const {parentId,parentTitle}=t
  t.title=widgetText(t.title)
  t.parent=parentId?{id:parentId,title:widgetText(parentTitle)}:null
  delete t.parentId
  delete t.parentTitle
  if(t.side)t.side=true
  else delete t.side
  if(t.grp)t.grp=JSON.parse(t.grp)
  else delete t.grp
  t.providers=JSON.parse(t.providers)
  let list
  try{list=tags(JSON.parse(t.tags))}catch{}
  return {...t,tags:list??[],pinned:!!t.pinned,archived:!!t.archived}
}
function line(fd,pos){
  const parts=[]
  while(true){
    const buf=Buffer.allocUnsafe(65536)
    const len=fs.readSync(fd,buf,0,buf.length,pos)
    if(!len)throw Error()
    const end=buf.subarray(0,len).indexOf(10)
    if(end>=0)return JSON.parse(Buffer.concat([...parts,buf.subarray(0,end)]).toString())
    parts.push(buf.subarray(0,len))
    pos+=len
  }
}
// 库里只记「[图片]」，图本身回原文件取：第 n 个「[图片]」对应这句话里的第 n 张
import {image,preview,codexOutput,drawn} from './output.mjs'
function result(i,r){
  if(i.provider==='claude')return r.message.content.find(b=>b.tool_use_id===i.native_key)?.content
  if(i.provider==='codex')return codexOutput(r.payload.item??r.payload)
  return builtin(i.provider)?r.content??r.error:r.output
}
// 只认 Codex 自己放图的那个文件夹
function saved(file){
  const root=fs.realpathSync(path.join(os.homedir(),'.codex','generated_images')),real=fs.realpathSync(file)
  const type={'.png':'png','.jpg':'jpeg','.jpeg':'jpeg','.webp':'webp'}[path.extname(real).toLowerCase()]
  if(!type||!real.startsWith(root+path.sep)||fs.statSync(real).size>50e6)throw Error()
  return {type:'image/'+type,data:fs.readFileSync(real)}
}
function picture(i,n){
  const fd=fs.openSync(i.path,'r')
  try{
    const tool=i.kind==='tool'
    if(tool&&i.output_offset==null)throw Error()
    const o=line(fd,tool?i.output_offset:i.raw_offset)
    let list=tool?result(i,o):o.payload?.item?.content??o.attachment?.prompt??o.message?.content
    const at=/:(\d+)$/.exec(i.native_key)?.[1]
    if(!tool&&i.provider==='claude'&&at&&Array.isArray(list))list=[list[at]]
    const b=Array.isArray(list)&&list.filter(image)[n]
    if(b.path)return saved(b.path)
    const [,type,data]=b.source?.type==='base64'?[,b.source.media_type,b.source.data]:/^data:([^;,]+);base64,(.+)$/s.exec(b.image_url)
    if(!/^image\/(?:png|jpeg|gif|webp)$/.test(type))throw Error()
    return {type,data:Buffer.from(data,'base64')}
  }finally{fs.closeSync(fd)}
}
function full(i){
  const fd=fs.openSync(i.path,'r')
  try{
    let input=i.toolInput,output=i.toolOutput
    if(i.kind==='tool'){
      const o=line(fd,i.raw_offset)
      if(i.provider==='claude'){
        input=o.message.content.find(b=>b.id===i.native_key)?.input
      }else if(i.provider==='codex'){
        const x=o.payload.item??o.payload
        input=drawn(x)?{prompt:x.revisedPrompt??''}:x.command??x.changes??x.arguments??x.tool??x.path
        output=codexOutput(x)
      }else if(!builtin(i.provider)){
        input=o.input
      }else{
        const call=o.tool_calls[Number(i.native_key.split(':c')[1])]
        input=call.args??call.arguments
      }
      if(i.output_offset!=null)output=result(i,line(fd,i.output_offset))
    }
    const str=x=>x==null?null:typeof x==='string'?x:JSON.stringify(x)
    return {text:i.text,toolInput:str(input),toolOutput:str(preview(output))}
  }finally{fs.closeSync(fd)}
}
// 选远程文件夹用：正在输入的那一层里有哪些子文件夹
function dirs(text){
  const at=text.replace(/^~(?=\/|$)/,os.homedir())||os.homedir()+'/'
  const full=path.isAbsolute(at)?at:path.join(os.homedir(),at),top=/[\\/]$/.test(full)?full:path.dirname(full),head=/[\\/]$/.test(full)?'':path.basename(full).toLowerCase()
  try{
    return fs.readdirSync(top,{withFileTypes:true}).filter(d=>!d.name.startsWith('.')&&d.name.toLowerCase().startsWith(head)&&(d.isDirectory()||d.isSymbolicLink()&&fs.statSync(path.join(top,d.name),{throwIfNoEntry:false})?.isDirectory()))
      .map(d=>path.join(top,d.name)).sort().slice(0,60)
  }catch{return []}
}
// 从别的设备连进来只管看和聊。会一直留着的东西（定时任务、记忆、通知发到哪、角色）只能在本机改，不然移除了设备，它留下的还在起作用
// 会话的权限例外：「完全控制」的设备可以改（用户 2027-01-02 定，要拿手机当遥控）；默认权限仍只能在本机改
const looks=['language','sidebar','style','fontSize','density','sendKey']
// 权限「只读聊」的设备能发的就这几样，别的改动一律不收
const chatOnly=(method,route,id,action,extra)=>method==='POST'&&extra===undefined&&
  (route==='chats'&&!id||route==='attachments'||route==='threads'&&!!id&&['send','stop','seen'].includes(action))
function localOnly(route,method,body,level){
  if(level!=='full'&&(route==='threads'&&Object.hasOwn(body??{},'permission')||body?.permission==='full'))return true
  if(method==='GET')return false
  if(route==='settings')return !body||Object.keys(body).some(k=>!looks.includes(k))
  return ['schedules','memory','bark'].includes(route)
}
export function api(db,chat,home,{port,platform=process.platform,launch=spawn,restored,restoreError,backupNow,remotes,gate,socket,update,parents:parentFile=socket&&path.join(path.dirname(socket),'parents'),version}={}){
  const usage=usageApi(db)
  const files=chat&&panel(db,chat,home,socket&&(process.platform==='win32'?socket+'-p':path.dirname(socket)),full)
  const claims=new Map() // 哪个窗口领走了哪批没发出的话
  const P=sql=>db.prepare(sql)
  const threadFolder=id=>P('SELECT coalesce(v.cwd,(SELECT cwd FROM natives WHERE thread_id=t.id AND cwd IS NOT NULL ORDER BY rowid LIMIT 1)) cwd FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=?').get(id)
  const terminals=shells(threadFolder),demos=new Set()
  const clients=new Map(),windows=new Set(),flow=flows(db)
  let pendingOpen=null // 没有打开着网页窗口时记住 20 秒，下一个窗口连上就打开
  const emit=(type,data)=>{
    const msg='event: '+type+'\ndata: '+JSON.stringify(data,(_,v)=>mask(v))+'\n\n'
    for(const res of clients.keys()){
      if(res.remoteHub&&['devices','hosts','away','backup','panel'].includes(type))continue
      res.write(msg)
    }
  }
  function threadInfo(row){
    const tree=chat?.trees?.info(row.treeCwd)
    delete row.treeCwd
    if(tree)row.tree=tree
    return boolThread(row)
  }
  const decisions=decisionsApi(db,emit,chat?.agents,chat?.trees)
  const lanes=createLanes({db,file:home&&path.join(home,'lanes.json'),worktrees:chat?.trees,changed:()=>emit('lanes',{})})
  const laneTimer=setTimeout(()=>lanes.list().catch(()=>{}),5000).unref() // 先备好，第一次点开状态台就不用等
  const dataHome=home??(chat&&path.dirname(chat.settings.file))
  const memory=dataHome&&memoryApi(db,{home:dataHome,sourceHome:chat?.sourceHome,emit,lock:cwd=>chat?.lock(cwd)??(()=>{})})
  // 远程界面只许嵌在本机总管的窗口里，端口由 remote-agent 记下来
  const parents=()=>{
    if(!socket)return "'none'"
    try{return fs.readFileSync(parentFile,'utf8').split('\n').filter(p=>/^\d{1,5}$/.test(p)).map(p=>'http://127.0.0.1:'+p+' http://localhost:'+p).join(' ')||"'none'"}catch{return "'none'"}
  }
  // 外壳靠它认出这真是总管的后台，不是占了端口的别的程序：钥匙只在用户自己的文件夹里，不出这台机器
  let secret
  const key=()=>{
    if(secret)return secret
    const file=path.join(dataHome,'shell.key')
    try{fs.writeFileSync(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e}
    return secret=fs.readFileSync(file,'utf8').trim()
  }
  const bark=chat&&new Bark(dataHome,chat.settings,()=>chat.reviews.inbox(true).items,()=>clients.size>0)
  const phoneTimer=setInterval(()=>{
    try{bark?.tick().catch(()=>{})}catch{} // 手机通知出了问题，聊天照常用
  },2000)
  let progress={scanning:true,filesTotal:0,filesDone:0}
  const pruned=()=>Number(P("SELECT value FROM meta WHERE key='events_pruned_to'").get().value)
  const seq=()=>P('SELECT max(seq) s FROM events').get().s??pruned()
  // only：刚连上的那一条，只给它补；别的连接等平时那次，免得连接一多，每来一条就全扫一遍
  function flush(only){
    const low=pruned(),sent=new Map() // 大家通常停在同一处，查一次库、拼一次就够
    for(const [res,last] of only?[[only,clients.get(only)]]:clients){
      let cursor=last
      if(cursor<low||only&&cursor>seq()){ // 恢复旧备份后，浏览器的游标可能超前
        res.write('event: resync\ndata: {}\n\n')
        cursor=seq()
      }
      let news=sent.get(cursor)
      if(!news){
        const rows=P('SELECT * FROM events WHERE seq>? ORDER BY seq').all(cursor)
        news={text:rows.map(e=>'id: '+e.seq+'\nevent: '+e.type+'\ndata: '+JSON.stringify({threadId:e.thread_id})+'\n\n').join(''),seq:rows.at(-1)?.seq??cursor}
        sent.set(cursor,news)
      }
      if(news.text)res.write(news.text)
      if(news.seq!==last)clients.set(res,news.seq)
    }
  }
  chat?.listen(emit,()=>clients.size>0)
  const panelAi=chat&&port&&!socket?chat.panelAi=new PanelAi({port,emit:(type,data)=>{for(const res of windows)res.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n')},
    windows:()=>windows.size,active:id=>chat.active.get(id),approvals:chat.approvals,folder:id=>threadFolder(id)?.cwd}):null
  if(update)update.emit=view=>emit('update',view)
  const away=remotes&&new Away(remotes,data=>emit('away',data))
  if(remotes)remotes.emit=view=>{emit('hosts',view);away.sync()}
  if(gate){
    gate.emit=view=>emit('devices',view)
    gate.preview=slot=>files?.port(slot)
  }
  const timer=setInterval(()=>{for(const res of clients.keys())res.write(': keepalive\n\n')},20000)
  async function handle(req,res){
    const send=(status,obj={})=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj,(_,v)=>mask(v)))
    }
    const host=req.headers.host,port=req.socket.localPort
    // 经 SSH 接过来时没有端口号可对，只认本机地址，照样挡得住别的网站冒名
    if(socket?!/^(?:127\.0\.0\.1|localhost):\d{1,5}$/.test(host):!['127.0.0.1:'+port,'localhost:'+port].includes(host))return send(403)
    if(panelAi&&req.url==='/mcp')return panelAi.handle(req,res)
    const get=req.method==='GET'
    res.remoteHub=!!gate&&req.headers['x-ai-hub-gate']===gate.token
    const hub=socket?Number(host.split(':')[1]):res.remoteHub?Number(req.headers['x-ai-hub-base']):undefined
    if(!get&&(req.headers['x-ai-hub']!=='1'||('origin' in req.headers&&req.headers.origin!=='http://'+host)))return send(403)
    const {pathname,searchParams:q}=new URL(req.url,'http://'+host)
    const [,prefix,route,id,action,extra]=pathname.split('/')
    const level=res.remoteHub?['chat','full'].includes(req.headers['x-ai-hub-level'])?req.headers['x-ai-hub-level']:'view':null
    if(level&&level!=='full'&&!get&&!(level==='chat'&&prefix==='api'&&chatOnly(req.method,route,id,action,extra)))
      return send(403,{error:'device_level',message:level==='view'?'此设备仅支持查看。':'此设备仅支持查看和只读对话。'})
    const localTerminal=!socket&&!res.remoteHub&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    if(prefix==='api'&&route==='terminal'&&!localTerminal)return send(403)
    if(prefix==='api'&&route==='shells'){
      if(!localTerminal||extra!==undefined)return send(403)
      return terminals.handle(req,res,send,id,action,q)
    }
    if(prefix==='api'&&route==='quit'&&!get){ // 托盘里点「全部退出」；测试里没有接收的人，等于没有这个口
      const on=process.listenerCount('SIGTERM')>0
      send(on?200:404,{})
      if(on)setImmediate(()=>process.emit('SIGTERM','SIGTERM'))
      return
    }
    if(prefix==='api'&&route==='hello'&&get)return send(200,{proof:createHmac('sha256',key()).update(String(q.get('n')).slice(0,100)).digest('hex'),...socket&&{version,busy:!!chat?.active.size||terminals.count>0,plain:process.env.AI_HUB_PLAIN==='1'}})
    if(prefix!=='api'){
      if(!get)return send(405)
      const name=decodeURIComponent(pathname.slice(1))||'index.html'
      if(!/^[\w./-]+$/.test(name)||name.includes('..')||name.startsWith('/'))return send(404)
      try{
        const file=fs.realpathSync(path.join(web,name))
        if(!file.startsWith(fs.realpathSync(web)+path.sep))return send(404)
        const front=name==='index.html'?homePage(web):null,tag=front?null:mark(file)
        const headers={'Content-Type':types[path.extname(file)]||'application/octet-stream',
          'Cache-Control':tag&&q.get('v')===tag?'private, max-age=31536000, immutable':'no-cache',...tag&&{ETag:'"'+tag+'"'},
          'Content-Security-Policy':"default-src 'self'; "+(front?"script-src 'self' "+front.script+'; ':'')+"style-src 'self' 'unsafe-inline'; img-src 'self' data: http://127.0.0.1:*; media-src 'self' http://127.0.0.1:*; frame-src http://127.0.0.1:* http://localhost:* https: 'self'; frame-ancestors "+(name==='index.html'&&q.has('only')?"'self' "+parents().replace("'none'",''):parents())+"",
          'X-Content-Type-Options':'nosniff'}
        if(tag&&req.headers['if-none-match']===headers.ETag){res.writeHead(304,headers);return res.end()}
        const data=front?front.html:fs.readFileSync(file)
        res.writeHead(200,headers)
        return res.end(data)
      }catch{return send(404)}
    }
    const demo=get&&action==='widget'&&(req.headers['sec-fetch-dest']==='iframe'||req.headers['x-ai-hub-gate'])&&demos.delete(q.get('inner')) // 套着外壳的演示，里层算外站来的，凭外壳刚发的一次性口令进
    if(!demo&&['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return send(403) // 别的网页连查询也不给，免得被拿来反复启动命令行
    if(route==='attachments'&&chat&&action===undefined)return attachment(req,res,send,chat.attachDir,id)
    const reviewStop=route==='threads'&&id&&action==='review'&&extra==='stop'&&pathname.split('/').length===6
    const clear=route==='runs'&&id&&action==='unsent'&&extra==='clear'&&pathname.split('/').length===6
    if(extra!==undefined&&!reviewStop&&!clear)return send(404)
    if(files&&route==='threads'&&id&&['files','find','file','changes','tasks','diff','products','product'].includes(action)){
      if(get)return files.handle(id,action,q,null,send,hub,level&&level!=='full')
      if(action!=='file'||req.method!=='POST')return send(405)
      const text=await readBody(req,13*1024*1024)
      if(text===null)return send(413,{message:'文件太大了。'})
      const body=JSON.parse(text)
      if(!body||typeof body!=='object')return send(400,{message:'请填文件路径和内容。'})
      return files.handle(id,action,q,body,send,hub)
    }
    if(route==='approvals'&&chat){
      if(level&&level!=='full')return send(403)
      if(get&&!id)return send(200,{items:chat.approvals.list()})
    }
    if(panelAi&&route==='panel'&&req.method==='POST'&&id&&!action){ // 网页回话：右侧栏的事做成没有
      if(res.remoteHub)return send(403)
      const text=await readBody(req,4*1024*1024)
      if(text===null)return send(413)
      return send(panelAi.reply(id,JSON.parse(text))?200:404)
    }
    if(!get){
      const backupPost=backupNow&&req.method==='POST'&&/^\/api\/backup(?:\/(?:now|folder|restore|cancel))?$/.test(pathname)
      const terminalPost=req.method==='POST'&&pathname==='/api/terminal'&&platform==='linux'
      const openPost=req.method==='POST'&&route==='open'&&!id&&!action
      const decisionWrite=route==='decisions'&&(req.method==='POST'&&(!id&&!action||id&&action==='delete')||req.method==='PATCH'&&id&&!action)
      const scheduleWrite=chat&&route==='schedules'&&(req.method==='POST'&&(!id&&!action||id&&['run','pause','resume','delete'].includes(action))||req.method==='PATCH'&&id&&!action)
      const memoryWrite=memory&&route==='memory'&&(req.method==='POST'&&(!id&&!action||id&&['restore','delete'].includes(action))||req.method==='PATCH'&&id&&!action)
      const phone=chat&&req.method==='POST'&&!action&&(route==='bark'&&(!id||id==='test')||route==='presence'&&!id)
      const comparePost=route==='compares'&&(!id&&!action||id&&['stop','retry','pick','seen'].includes(action))
      const reviewPost=clear?'clearUnsent':reviewStop?'stop':route==='runs'&&action==='review'?'begin':
        route==='reviews'&&action==='resolve'?'resolve':route==='threads'&&action==='seen'?'seen':
        route==='stop-all'&&!id?'stopAll':null
      const post=req.method==='POST'&&chat&&(comparePost||reviewPost||(
        route==='approvals'&&id&&action==='resolve'&&extra===undefined?'approve':route==='threads'&&id==='batch'&&!action?'batch':route==='chats'&&!id?'create':route==='threads'&&['send','stop','hurry','branch','warm','guess','group','goal'].includes(action)?action:route==='runs'&&['undo','revert','queue'].includes(action)?action:null))
      const treeWrite=chat?.trees&&req.method==='POST'&&route==='worktrees'&&!action&&['clean','restore'].includes(id)
      const agentWrite=chat&&req.method==='POST'&&route==='agents'&&(!id&&!action||id&&['allow','key','check','remove','draw','undraw','balance'].includes(action))
      const cardWrite=chat&&req.method==='POST'&&route==='quotas'&&id==='reset'&&!action
      const hostWrite=remotes&&req.method==='POST'&&route==='hosts'&&(!id&&!action||id&&['connect','disconnect','stop','remove','poke'].includes(action))
      const deviceWrite=gate&&req.method==='POST'&&route==='devices'&&(!id&&!action||id&&['approve','deny','remove','level'].includes(action))
      const updateWrite=update&&req.method==='POST'&&route==='update'&&['check','download','apply'].includes(id)&&!action
      const settings=route==='settings'&&!id&&chat
      if(!terminalPost&&!backupPost&&!updateWrite&&!treeWrite&&!agentWrite&&!cardWrite&&!hostWrite&&!deviceWrite&&!openPost&&!decisionWrite&&!scheduleWrite&&!memoryWrite&&!phone&&!post&&(req.method!=='PATCH'||!settings&&(route!=='threads'||!id||action)))return send(405)
      const text=await readBody(req,memoryWrite?3*1024*1024:post||scheduleWrite||settings?1048576:65536)
      if(text===null)return send(413)
      let body
      try{body=!text&&(updateWrite||hostWrite&&action==='poke'||deviceWrite||phone||comparePost||reviewPost||post==='warm'||post==='guess'||decisionWrite&&action==='delete'||scheduleWrite&&['run','pause','resume','delete'].includes(action))?{}:JSON.parse(text)}catch(e){
        if(agentWrite||cardWrite||hostWrite)return send(400,{message:'请提交 JSON 对象。'})
        if(settings)return send(400,{error:'bad_request',message:'设置内容的格式不对。'})
        throw e
      }
      if(res.remoteHub&&localOnly(route,req.method,body,level))return send(403,{error:'local_only',message:'此项只能在那台电脑上修改'})
      if(body&&typeof body==='object'){ // 外面写进来的不算，只有这里能定
        delete body.limit
        if(level==='chat')Object.assign(body,{limit:'read'},post==='create'?{permission:'read',tree:false}:{})
      }
      if(post==='approve'){
        if(level&&body?.choice==='allow-session')return send(403,{message:'此项只能在那台电脑上修改'})
        if(!Object.hasOwn(body??{},'choice')||q.size)return send(400)
        if(!body||Object.keys(body).length!==1||!['allow','deny','allow-session'].includes(body.choice))return send(400)
        return chat.approvals.resolve(id,body.choice)?send(200,{ok:true}):send(409,{message:'这次请求已处理。'})
      }
      if(terminalPost){
        if(!body||typeof body.threadId!=='string'||Object.keys(body).length!==1||q.size)return send(400)
        const row=threadFolder(body.threadId)
        if(!row)return send(404,{message:'找不到这个会话。'})
        try{
          if(await terminal(row.cwd||os.homedir(),launch))return send(200,{ok:true})
          return send(503,{message:'未找到终端，请先安装 xterm 或其他终端。'})
        }catch{return send(500,{message:'无法打开终端，请检查会话文件夹。'})}
      }
      if(backupPost){
        if(!localTerminal)return send(403)
        if(id==='restore'){
          if(!body||typeof body.file!=='string'||Object.keys(body).length!==1||q.size)return send(400)
          if(chat.schedules.current||chat.schedules.queue.length)return send(409,{message:'仍有定时任务正在运行，请等待其结束后再恢复。'})
          if(chat.active.size||chat.starts.size||chat.asking.size||chat.sending?.size||chat.reviews.jobs.size||chat.reviews.waiting.size)return send(409,{message:'AI 正在运行，请等待其结束后再恢复。'})
          if(terminals.count)return send(409,{message:'还有终端未关闭，请先关闭后再恢复。'})
          if(!requestRestore(home,body.file))return send(400,{message:'未找到此备份，请重新选择。'})
          return send(200,{...summary(home),pending:true})
        }
        if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)return send(400)
        if(id==='cancel')cancelRestore(home)
        if(id==='folder'){
          const folder=directory(home)
          fs.mkdirSync(folder,{recursive:true})
          return send(200,{folder})
        }
        if(id==='now'&&!await backupNow())return send(500,{error:'backup_failed',message:'备份失败，请检查磁盘空间。'})
        return send(200,{...summary(home),restoreError,pending:fs.existsSync(marker(home))})
      }
      if(treeWrite){
        if(!body||typeof body!=='object')return send(400)
        try{
          if(id==='restore')return send(200,await chat.trees.restore(body.id))
          const repo=lanes.repo(body.repo)
          if(!repo)return send(404)
          if(!Array.isArray(body.items)||body.items.length>50)return send(400)
          const results=[]
          for(const item of body.items){
            const branch=item?.branch
            try{
              if(typeof branch!=='string'||!repo.rest.some(b=>b.branch===branch))throw Error()
              results.push(await chat.trees.remove({root:repo.root,branch,head:item.head,path:item.path,caches:item.caches}))
            }catch(e){results.push({branch,ok:false,message:e.status?e.message:'清理失败，请重新检查分支。'})}
          }
          return send(200,{results})
        }catch(e){return send(409,{message:e.status?e.message:'恢复失败，请检查是否已有同名分支。'})}
        finally{await lanes.refresh().catch(()=>{})}
      }
      if(agentWrite){
        try{return send(...await chat.agents.request(id,action,body))}
        catch(e){return send(e.status??500,{error:e.status?e.code:'agent_error',message:e.status?e.message:'保存失败，请检查文件权限。'})}
      }
      if(cardWrite){
        if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.creditId!=='string'||!body.creditId||body.creditId.length>300)return send(400,{message:'请求格式无效。'})
        try{return send(200,{outcome:await chat.useReset(body.creditId)})}
        catch(e){return send(e.status??500,{error:e.status?e.code:'reset_error',message:e.status?e.message:'操作失败，请重试。'})}
      }
      if(updateWrite&&id==='apply'&&terminals.count)return send(409,{message:`还有 ${terminals.count} 个终端在运行，请先关闭再更新。`})
      if(updateWrite)return send(...update.request(id))
      if(deviceWrite)return send(...gate.request(id,action,body))
      if(hostWrite){
        try{return send(...await remotes.request(id,action,body))}
        catch(e){return send(e.status??500,{error:e.status?e.code:'host_error',message:e.status?e.message:'操作失败，请重试。'})}
      }
      if(openPost){
        if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.threadId!=='string'||!body.threadId.trim())return send(400,{error:'bad_request',message:'请提供会话编号。'})
        const threadId=body.threadId.trim()
        if(!P('SELECT 1 FROM threads WHERE id=?').get(threadId))return send(404,{error:'not_found',message:'找不到这个会话。'})
        const count=windows.size
        if(count){
          pendingOpen=null
          const msg='event: open\ndata: '+JSON.stringify({threadId})+'\n\n'
          for(const w of windows)w.write(msg)
        }else pendingOpen={threadId,until:Date.now()+20000}
        return send(200,{windows:count})
      }
      if(decisionWrite){
        try{
          if(req.method==='PATCH')return send(...decisions.patch(id,body))
          if(action==='delete')return send(...decisions.remove(id))
          return send(...decisions.create(body))
        }catch(e){
          if(!e.status)throw e
          return send(e.status,{error:e.code,message:e.message})
        }
      }
      if(scheduleWrite){
        try{
          if(req.method==='PATCH')return send(...chat.schedules.patch(id,body))
          if(action==='run')return send(...chat.schedules.runNow(id,body))
          if(action==='pause')return send(...chat.schedules.pause(id))
          if(action==='resume')return send(...chat.schedules.resume(id))
          if(action==='delete')return send(...chat.schedules.remove(id))
          return send(...chat.schedules.create(body))
        }catch(e){
          if(!e.status)throw e
          return send(e.status,{error:e.code,message:e.message})
        }
      }
      if(memoryWrite){
        try{
          if(req.method==='PATCH')return send(...await memory.patch(id,body))
          if(action==='restore')return send(...await memory.restore(id,body))
          if(action==='delete')return send(...await memory.remove(id,body))
          return send(...await memory.create(body))
        }catch(e){
          if(!e.status)throw e
          return send(e.status,e.payload??{error:e.code,message:e.message})
        }
      }
      if(phone){
        if(!body||typeof body!=='object'||Array.isArray(body))return send(400)
        if(route==='presence'){bark.presence();return send(200)}
        if(id==='test'){
          if(!bark.target)return send(400,{message:'先粘贴手机上的 Bark 地址。'})
          await bark.test()
        }else{
          if(!bark.save(body.key))return send(400,{message:'请粘贴 Bark 的完整 HTTPS 地址或密钥。'})
          emit('settings',{})
        }
        return send(200,bark.view())
      }
      if(settings){
        const result=chat.settings.patch(body)
        if(!result)return send(400,{error:'bad_request',message:'设置项或选的值不对，请再检查一下。'})
        if(!result.settings.suggest)chat.cancelGuesses()
        if(bark.enabled!==Boolean(bark.target&&result.settings.bark))bark.reset()
        emit('settings',{})
        return send(200,result)
      }
      if(post){
        if(!body||typeof body!=='object')return send(400)
        try{
          if(post==='batch'){
            const {ids,action:op}=body
            if(!Array.isArray(ids)||!ids.length||ids.length>1000||ids.some(x=>typeof x!=='string'||!x.trim())||
              !['archive','unarchive','pin','unpin','delete','restore'].includes(op))return send(400)
            const done=[],skipped=[]
            tx(db,()=>{
              const find=P("SELECT kind FROM threads WHERE id=?"),busy=P("SELECT 1 FROM runs WHERE thread_id=? AND status='running'")
              const sql={archive:'UPDATE threads SET archived=1 WHERE id=?',unarchive:'UPDATE threads SET archived=0 WHERE id=?',
                pin:'UPDATE threads SET pinned=1 WHERE id=?',unpin:'UPDATE threads SET pinned=0 WHERE id=?',
                delete:'INSERT OR IGNORE INTO trash(thread_id,at) VALUES(?,?)',restore:'DELETE FROM trash WHERE thread_id=?'}
              const write=P(sql[op])
              for(const key of new Set(ids)){
                const t=find.get(key)
                if(!t||t.kind==='compare'){skipped.push({id:key,reason:t?'compare':'not_found'});continue}
                if(['archive','delete'].includes(op)&&(chat.active?.has(key)||chat.sending?.has(key)||chat.reviews?.jobs?.has(key)||chat.reviews?.waiting?.has(key)||busy.get(key))){
                  skipped.push({id:key,reason:'running'});continue
                }
                if(write.run(...op==='delete'?[key,Date.now()]:[key]).changes){event(db,key);done.push(key)}
                else skipped.push({id:key,reason:'unchanged'})
              }
            })
            flush()
            return send(200,{done,skipped})
          }
          if(comparePost)return send(...chat.compares.request(id,action,body))
          if(clear){ // 话已经拿回去了，「没有发出」那行也一起收掉
            const had=claims.get(id)
            if(had&&had.key===body.key)return send(200,{unsent:had.unsent}) // 上次的回信没收到，再问一遍还给同一批
            const row=P('SELECT error,unsent FROM runs WHERE id=?').get(id)
            const error=row?.error?.split('\n').filter(l=>!/^有 \d+ (?:句.*没有发出|条.*未发送)$/.test(l)).join('\n')||null
            P('UPDATE runs SET unsent=NULL,error=? WHERE id=?').run(error,id)
            const unsent=JSON.parse(row?.unsent??'[]')
            if(body.key&&unsent.length){claims.set(id,{key:body.key,unsent});if(claims.size>50)claims.delete(claims.keys().next().value)}
            return send(200,{unsent}) // 谁先领到算谁的，两个窗口不会各放一遍
          }
          if(post==='seen')return send(...chat.reviews.seen(id,body.at))
          return send(...await (reviewPost?chat.reviews[post](id,body):post==='create'?chat.create(body):chat[post](id,body)))
        }
        catch(e){
          if(!e.code||!e.status)console.error(e)
          return send(e.status??500,{error:e.status?e.code:'failed',message:e.message,files:e.files,unsent:e.unsent,given:e.given||undefined})
        }
      }
      if(!body||!Object.keys(body).length)return send(400)
      const sets=[],values=[]
      for(const [key,value] of Object.entries(body)){
        if(key==='permission'&&modes.includes(value)&&!chat?.sideOf(id)){
          sets.push('permission=?')
          values.push(value==='plan'&&chat?.current(id)?.grp?'read':value)
        }else if(key==='title'&&typeof value==='string'&&value.trim()){
          sets.push('title=?','title_by_user=1')
          values.push(value.trim())
        }else if(key==='tags'){
          const list=tags(value)
          if(!list)return send(400)
          sets.push('tags=?')
          values.push(JSON.stringify(list))
        }else if(['pinned','archived'].includes(key)&&typeof value==='boolean'){
          sets.push(key+'=?')
          values.push(+value)
        }else return send(400)
      }
      let thread
      tx(db,()=>{
        if(P('UPDATE threads SET '+sets.join(',')+' WHERE id=?').run(...values,id).changes){
          if(['read','ask','plan','auto'].includes(body.permission)){chat.approvals.grants.delete(id);panelAi?.threads.get(id)?.seen.clear()}
          event(db,id)
          thread=P(threadSQL+' WHERE t.id=?').get(id)
        }
      })
      if(thread&&body.permission==='full')chat?.approvals.open(id)
      flush()
      return thread?send(200,threadInfo(thread)):send(404)
    }
    if(route==='usage'&&!action&&(!id||id==='quota')){
      const quota=id==='quota',days=q.get('days')??'7',who=q.get('who')??'all',year=q.get('year')
      const allowed=quota?['7','30']:['1','7','30','90','365']
      if(!allowed.includes(days)||!['all','me','ai'].includes(who)||
        [...q.keys()].some(k=>(k!=='days'&&(quota||!['who','year'].includes(k)))||q.getAll(k).length>1)||
        year!=null&&(days!=='365'||!/^20\d\d$/.test(year)))return send(400)
      return send(200,await usage.query({quota,days:Number(days),who,year:year==null?undefined:Number(year)}))
    }
    if(route==='inbox'&&!id&&chat)return send(200,{...chat.reviews.inbox(),shellCount:terminals.count})
    if(route==='board'&&!id&&!action&&chat)return send(200,board(db,chat))
    if(route==='worktrees'&&chat?.trees&&!action){
      if(id==='probe'){
        const {ok,message,branch,dirty}=await chat.trees.probe(q.get('cwd'))
        return send(200,{ok,message,branch,dirty})
      }
      if(id==='check'){
        const repo=lanes.repo(q.get('repo')),branches=q.getAll('branch')
        if(!repo)return send(404)
        if(!branches.length||branches.length>50)return send(400)
        const items=[]
        for(let i=0;i<branches.length;i+=4)items.push(...await Promise.all(branches.slice(i,i+4).map(branch=>chat.trees.check({root:repo.root,branch}))))
        return send(200,{items})
      }
    }
    if(route==='lanes'&&(!id&&!action||id&&action==='files'&&extra===undefined)){
      if(!id)return send(200,await lanes.list())
      try{return send(200,await lanes.files(id,q.get('branch')))}
      catch(e){if(!e.status)throw e;return send(e.status,{error:'not_found',message:e.message})}
    }
    if(route==='decisions'&&!id&&!action){
      try{return send(...decisions.list(q))}
      catch(e){if(!e.status)throw e;return send(e.status,{error:e.code,message:e.message})}
    }
    if(route==='schedules'&&!id&&!action&&chat)return send(200,chat.schedules.list())
    if(memory&&route==='memory'){
      try{
        if(!id&&!action)return send(...await memory.list())
        if(id==='search'&&!action)return send(...await memory.search(q))
        if(id&&!action)return send(...await memory.get(id))
        if(id&&action==='history')return send(...await memory.history(id,q))
      }catch(e){
        if(!e.status)throw e
        return send(e.status,e.payload??{error:e.code,message:e.message})
      }
    }
    if(route==='events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'})
      res.flushHeaders()
      const ui=!res.remoteHub&&q.get('ui')==='1'
      clients.set(res,Number(req.headers['last-event-id']??seq())||0)
      if(restored&&localTerminal)res.write('event: restored\ndata: '+JSON.stringify(restored)+'\n\n')
      if(ui&&(!level||level==='full'))windows.add(res) // 权限不够的手机回不了话，别等它
      res.on('close',()=>{clients.delete(res);windows.delete(res)})
      flush(res)
      if(ui&&pendingOpen){
        const p=pendingOpen;pendingOpen=null
        if(Date.now()<=p.until)res.write('event: open\ndata: '+JSON.stringify({threadId:p.threadId})+'\n\n')
      }
      return
    }
    if(route==='compares'&&chat&&!action){
      if(!id)return send(200,{compares:chat.compares.list(q.get('all')==='1')})
      try{return send(...chat.compares.request(id))}
      catch(e){if(!e.status)throw e;return send(e.status,{message:e.message})}
    }
    if(route==='state'){
      const sources=P(`SELECT provider,origin,count(*) files,
        count(DISTINCT thread_id) FILTER (WHERE EXISTS(SELECT 1 FROM items WHERE native_ref=v.id AND kind='message')) threads,
        sum(coalesce(json_extract(cursor_state,'$.errors'),0)) errors,
        sum(coalesce(json_extract(cursor_state,'$.unknown'),0)) unknown
        FROM natives v WHERE state='active' GROUP BY provider,origin`).all()
      return send(200,{version:1,seq:seq(),...level&&{level},...progress,sources,projectNames:chat?.sourceHome?projects(chat.sourceHome):{}})
    }
    if(route==='threads'&&!id){
      const mine=q.get('mine')==='1',all=q.get('all')==='1'
      const trash=q.get('trash')==='1'
      const filter=trash?'':all?(mine?" AND origin IN ('app','scheduled')":''):" AND origin='app' AND archived=0"
      const hide=mine?flow.dispatched():new Set()
      let nest
      try{nest=JSON.parse(P("SELECT value FROM meta WHERE key='nest'").get()?.value)}catch{}
      return send(200,{threads:P(threadSQL+" WHERE "+(trash?"NOT ("+kept+")":kept)+" AND t.kind!='compare' AND messageCount>0"+filter+' ORDER BY updatedAt DESC').all().filter(t=>!hide.has(t.id)).map(t=>{
        const parent=nest&&typeof nest==='object'&&!Array.isArray(nest)&&nest[t.id]
        if(typeof parent==='string'&&parent)t.nestId=parent
        else if(t.parentId)t.nestId=t.parentId
        return threadInfo(t)
      })})
    }
    if(route==='threads'&&id&&action==='context'&&!extra){
      if(req.headers['x-ai-hub']!=='1')return send(403)
      const data=await threadContext(db,id,chat,q.has('quick'))
      return data?send(200,data):send(404)
    }
    if(route==='threads'&&['items','export'].includes(action)){
      const format=q.get('format')
      if(action==='export'){
        if(req.headers['x-ai-hub']!=='1')return send(403)
        if(!['md','json'].includes(format))return send(400)
      }
      const t=P(threadSQL+' WHERE t.id=?').get(id)
      if(!t)return send(404)
      t.cwd=threadFolder(id)?.cwd??null
      t.context=P(`SELECT context_used used,context_limit "limit" FROM turns
        WHERE native_ref=(SELECT current_ref FROM threads WHERE id=?) AND context_used IS NOT NULL
        ORDER BY started_at DESC,rowid DESC LIMIT 1`).get(id)??null
      if(action==='export')return exportThread(db,res,threadInfo(t),format)
      const num=(key,d)=>q.has(key)?Number(q.get(key)):d
      const limit=Math.min(300,num('limit',100))
      if(!Number.isInteger(limit)||limit<1)return send(400)
      const max=P('SELECT max(ord) m FROM items WHERE thread_id=?').get(id).m??0
      let start=Math.max(1,num('before',max+1)-limit)
      if(q.has('after'))start=num('after',0)+1
      if(q.has('around'))start=Math.max(1,Math.min(max-limit+1,num('around',1)-Math.floor(limit/2)))
      if(!Number.isSafeInteger(start))return send(400)
      const end=q.has('before')?Math.min(start+limit,num('before',0)):start+limit // 快到开头时不够一页，别把已经显示的又取一遍
      const items=readItems(db,id,start,end)
      return send(200,{thread:threadInfo(t),items,hasOlder:start>1&&max>0,hasNewer:end<=max})
    }
    if(route==='items'&&action==='full'){
      const i=P(`SELECT i.*,v.provider,v.path,tool_input toolInput,tool_output toolOutput
        FROM items i JOIN natives v ON v.id=i.native_ref WHERE i.id=?`).get(id)
      if(!i)return send(404)
      try{return send(200,full(i))}catch{return send(410)}
    }
    if(get&&route==='items'&&action==='widget'){
      if(q.has('inner')&&!demo)return send(403)
      const i=P('SELECT i.*,v.provider,v.path,v.cwd FROM items i JOIN natives v ON v.id=i.native_ref WHERE i.id=?').get(id)
      let html
      try{html=widget(i,Number(q.get('n')??0),q.get('dark')==='1',line)}catch{}
      if(!html)return send(404)
      const key=demo?'':randomBytes(16).toString('hex')
      if(key){
        demos.add(key)
        if(demos.size>200)demos.delete(demos.values().next().value)
      }
      const outer=!demo&&shell(host,'allow-scripts',parents(),key)
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'no-referrer','Cache-Control':'no-store','Content-Security-Policy':outer.policy||widgetPolicy()})
      return res.end(outer.html||html)
    }
    if(route==='items'&&action==='image'){
      const i=P("SELECT i.*,v.provider,v.path FROM items i JOIN natives v ON v.id=i.native_ref WHERE i.id=? AND i.kind IN ('message','tool')").get(id)
      let pic
      try{pic=picture(i,Number(q.get('n')??0))}catch{return send(404)}
      res.writeHead(200,{'Content-Type':pic.type,'Content-Length':pic.data.length,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=86400'})
      return res.end(pic.data)
    }
    if(route==='items'&&action==='child'){
      const threadId=flow.child(id)
      return threadId===undefined?send(404):send(200,{threadId})
    }
    if(route==='search'){
      const term=q.get('q')
      if(!term)return send(200,{results:[]})
      const one=q.get('thread') // 每个会话先给最近一处，长会话才不会占光名额；带 thread 时列它里面的
      const [where,param]=searchTerm(db,term,one||null)
      const mine=q.get('mine')==='1',provider=q.get('provider'),offset=Number(q.get('offset'))
      if(!Number.isSafeInteger(offset)||offset<0)return send(400)
      const hidden=mine?flow.dispatched():new Set()
      const filter=`${kept} AND t.kind!='compare' ${mine?"AND v.origin IN ('app','scheduled')":""} ${hidden.size?'AND t.id NOT IN (SELECT value FROM json_each(:hidden))':''}`
      // 先按会话归并、按群成员筛选，再分页读正文。多取一条判断有没有下一页。
      const matches=!where?'SELECT value->>0 n,value->>1 hits,value->>2 threadId,value->>3 createdAt FROM json_each(?)':
        `SELECT i.n,${one?'1':'count(*)'} hits,i.thread_id threadId,${one?'i.created_at':'max(i.created_at)'} createdAt
         FROM items i WHERE i.kind='message' AND ${where} ${one?'AND i.thread_id=?':'GROUP BY i.thread_id'}`
      const lens=provider?"CASE WHEN t.grp IS NULL THEN v.provider=:provider ELSE :provider IN (SELECT value FROM json_each(t.grp,'$.members')) END":'1'
      const count=provider&&!one&&!offset
      const results=P(`WITH matches AS (${matches}), found AS (
        SELECT m.*,t.title,v.provider,v.origin,${lens} included FROM matches m
        JOIN threads t ON t.id=m.threadId JOIN natives v ON v.id=t.current_ref WHERE ${filter}
      ), page AS (SELECT * FROM found WHERE included ORDER BY createdAt DESC,threadId,n DESC LIMIT 51 OFFSET ?)
      SELECT i.id itemId,p.threadId,i.ord,p.title,p.provider,p.origin,i.author,i.text,p.createdAt,p.hits${count?',rest':''}
      FROM ${count?'(SELECT count(*) rest FROM found WHERE NOT included) LEFT JOIN page p ON true':'page p'}
      LEFT JOIN items i ON i.n=p.n ORDER BY p.createdAt DESC,p.threadId,p.n DESC`)
        .all({...hidden.size&&{hidden:JSON.stringify([...hidden])},...provider&&{provider}},param,...one?[one]:[],offset)
      const rest=results[0]?.rest
      if(count&&results[0].threadId==null)results.pop() // 只有其他 AI 命中时，左连接仍返回计数
      const next=results.length>50?offset+50:null
      if(next)results.pop()
      for(const r of results){
        delete r.rest
        r.title=widgetText(r.title)
        const safe=mask(widgetText(r.text))
        // 长词少留前文，避免截掉命中部分。
        const pos=Math.max(0,safe.toLowerCase().indexOf(term.toLowerCase())-Math.max(0,Math.min(60,200-term.length)))
        // 两端别留下半个表情。
        r.snippet=safe.slice(pos,pos+200).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,'')
        delete r.text
      }
      return send(200,{results,next,rest})
    }
    if(get&&route==='flow-search'&&!id)return send(200,flow.search(q.get('q'),q.get('project')))
    if(route==='flows'&&!action){
      if(!id)return send(200,{flows:flow.list()})
      const f=flow.one(id)
      return f?send(200,f):send(404)
    }
    if(route==='bark'&&!id&&chat)return send(200,bark.view())
    if(route==='settings'&&!id&&chat)return send(200,chat.settings.view())
    if(['agents','options','health','commands'].includes(route)&&req.headers['x-ai-hub']!=='1')return send(403) // 会启动命令行，别的网页带不了这个头
    if(route==='embed'){
      if(!get||req.headers['x-ai-hub']!=='1')return send(403)
      return send(200,{ok:await canEmbed(q.get('url')||'')})
    }
    if(route==='health'&&chat){
      const fresh=q.get('fresh')==='1',result=await chat.health(fresh)
      if(fresh)chat.members(true)
      return send(200,result)
    }
    if(route==='update'&&!id&&update)return send(200,update.view())
    if(route==='devices'&&!id&&gate)return send(200,gate.view())
    if(route==='hosts'&&!id&&remotes)return send(200,remotes.view())
    if(route==='hosts'&&id&&action==='threads'&&!extra&&remotes){
      try{return send(200,await away.list(id))}
      catch(e){return send(e.status??500,{error:e.status?e.code:'host_error',message:e.status?e.message:'操作失败，请重试。'})}
    }
    if(route==='dirs'&&!id&&socket)return send(200,{dirs:dirs(String(q.get('path')??'').slice(0,4000))})
    if(route==='agents'&&!id&&chat)return send(200,chat.agents.view())
    if(route==='commands'&&!id&&chat){
      if(!q.get('thread')&&res.remoteHub)return send(200,{commands:[]}) // 没有会话就是随便一个文件夹，别的设备不给查
      try{return send(200,{commands:await chat.commandList(q.get('provider')??'',q.get('thread'),q.get('cwd')?.slice(0,4000))})}
      catch(e){return send(e.status??502,{error:e.code??'failed',message:e.status?e.message:'获取命令列表失败，请稍后重试。'})}
    }
    if(route==='options'&&chat)return send(200,{...await chat.options(),terminal:localTerminal&&platform==='linux'})
    if(route==='threads'&&action==='card'&&chat){
      try{
        const plan=q.get('branch')==='1'&&P('SELECT 1 FROM threads WHERE id=?').get(id)?chat.branchPlan(id,q.get('provider'),q.get('upto')):null
        const text=plan?.forkFrom?'':chat.cardText(id,{provider:q.get('provider'),branch:!!plan,upto:q.get('upto')}) // 原样分支用不上接力卡，别白算
        if(text==null)return send(404)
        if(!plan)return send(200,{text})
        return send(200,{text,version:plan.version,reason:plan.reason,native:!!plan.forkFrom})
      }catch(e){
        if(!e.status)throw e
        return send(e.status,{error:e.code,message:e.message})
      }
    }
    if(route==='threads'&&action==='run'&&chat){
      const r=chat.view(id)
      return r?send(200,r):send(404)
    }
    if(route==='art'&&!id&&chat)return send(200,{art:chat.agents.arts()})
    if(route==='quotas'&&!id)return send(200,{resetCards:chat?.resetCards??null,meters:chat?meters(db,chat.agents.meters()):{},members:chat?.members(),agents:chat?.agents.summary(),quotas:P(LATEST_QUOTAS).all().map(q=>({...q,takenAt:Math.max(q.takenAt,chat?.readAt?.[q.provider]??0)}))})
    send(404)
  }
  return {
    handle(req,res){handle(req,res).catch(e=>{
      if(res.headersSent)return res.destroy()
      if(e instanceof SyntaxError||e instanceof URIError){res.writeHead(400);res.end('{}')}
      else{console.error(e.code);res.writeHead(500);res.end('{}')}
    })},
    backedUp(files){emit('backup',files)},
    update(p){
      progress=p
      for(const res of clients.keys())res.write('event: progress\ndata: '+JSON.stringify(p)+'\n\n')
      flush()
    },
    stop(){terminals.stop();clearTimeout(laneTimer);clearInterval(timer);clearInterval(phoneTimer);bark?.stop();away?.close();pendingOpen=null;windows.clear();for(const res of clients.keys())res.end();return Promise.all([usage.stop(),files?.stop()])}
  }
}
