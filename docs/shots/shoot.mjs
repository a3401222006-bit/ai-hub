// 重拍各语言 README 里的两张图：node docs/shots/shoot.mjs [语言…]
// 加 --gif 改录 README 顶上的动图 demo.gif（要装 ffmpeg）
// 用假数据和假 AI 起演示后台，不碰真会话，也不花额度。演示文字在 text.json
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createServer} from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {open,uid} from '../../server/db.mjs'
import {Chat} from '../../server/chat.mjs'
import {api} from '../../server/http.mjs'

const texts=JSON.parse(fs.readFileSync(new URL('./text.json',import.meta.url),'utf8'))
const args=process.argv.slice(2),gif=args.includes('--gif'),picked=args.filter(a=>a!=='--gif'),langs=picked.length?picked:gif?['zh-CN','en']:Object.keys(texts)
const docs=path.dirname(import.meta.dirname),root=fs.mkdtempSync(path.join(os.tmpdir(),'ai-hub-shots-'))
const providers=['claude','codex','antigravity'],MIN=60000
const until=async(f,what)=>{for(let i=0;i<200;i++){const v=await f();if(v)return v;await sleep(100)}throw new Error('等不到：'+what)}

async function demo(lang){
  const x=texts[lang],home=path.join(root,lang),dir=n=>{const d=path.join(home,n);fs.mkdirSync(d,{recursive:true});return d}
  const shop=dir('coffee-shop'),ledger=dir('ledger'),db=open(home),now=Date.now()
  const runner={async run(o){
    if(!o.nativeId)o.onNative(uid())
    const {promise,resolve}=Promise.withResolvers(),stop=()=>resolve({status:'interrupted'})
    if(o.compare&&gif)(async()=>{
      const [wait,step]={claude:[900,75],codex:[1300,95],antigravity:[600,65]}[o.provider]
      await sleep(wait)
      for(const part of x[{claude:'claude',codex:'gpt',antigravity:'gemini'}[o.provider]].match(/[\s\S]{1,4}/g)){o.live.text(part);await sleep(step*(lang==='zh-CN'?1:.6))}
      resolve({status:'done'})
    })()
    else if(o.compare){o.live.text(x[{claude:'claude',codex:'gpt',antigravity:'gemini'}[o.provider]]);setTimeout(()=>resolve({status:'done'}),50)}
    else if(o.provider==='codex')o.live.tool('运行命令','npm test')
    else o.live.tool('Edit','hours.js')
    return {done:promise,stop,kill:stop}
  }}
  const chat=new Chat(db,{home,sourceHome:dir('source'),cli:Object.fromEntries(providers.map(p=>[p,['fake']])),runners:Object.fromEntries(providers.map(p=>[p,runner]))})
  chat.settings.patch({autoPick:false})
  for(const [p,pool,used] of [['claude','claude',28],['codex','codex',46],['antigravity','gemini',12]])
    db.prepare('INSERT INTO quotas VALUES(?,?,?,?,?,?,?)').run(uid(),p,pool+'/300m',used,now+150*MIN,now,'demo:'+p)
  for(const [key,p,cwd,ago] of [['menu','claude',shop,4],['booking','codex',shop,18],['copy','antigravity',shop,42],['map','claude',shop,130],
    ['csv','codex',ledger,200],['palette','antigravity',ledger,400],['a11y','claude',ledger,1500]]){
    const id=uid(),ref=uid(),at=now-ago*MIN
    db.prepare("INSERT INTO threads(id,kind,title,project,machine,created_at,updated_at,current_ref) VALUES(?,'single',?,?,?,?,?,?)").run(id,x[key],path.basename(cwd),os.hostname(),at,at,ref)
    db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,cwd,adapter_version) VALUES(?,?,?,'app',?,?,?,2)").run(ref,id,p,uid(),os.hostname(),cwd)
    db.prepare("INSERT INTO items(id,thread_id,native_ref,native_key,kind,author,text,created_at,ord) VALUES(?,?,?,'k','message','user',?,?,1)").run(uid(),id,ref,x[key],at)
    db.prepare('INSERT INTO seen VALUES(?,?)').run(id,now)
  }
  chat.health=Object.assign(async()=>({items:[]}),{idle(){}})
  const app=api(db,chat,home),server=createServer(app.handle)
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  app.update({scanning:false,filesDone:0,filesTotal:0})
  const url='http://127.0.0.1:'+server.address().port
  const post=async(route,body)=>{
    const r=await fetch(url+'/api/'+route,{method:'POST',headers:{'x-ai-hub':'1'},body:JSON.stringify(body)}),d=await r.json()
    if(!r.ok)throw new Error(JSON.stringify(d))
    return d
  }
  const close=async()=>{await chat.close();app.stop();server.close();server.closeAllConnections();db.close()}
  const answered=()=>db.prepare("SELECT count(*) n FROM runs WHERE status='done'").get().n===3&&!chat.active.size
  if(gif)return {url,shop,answered,close}
  const {id}=await post('compares',{providers,cwd:shop,text:x.question})
  await until(answered,'三家答完')
  for(const [p,s] of [['claude',14],['codex',23],['antigravity',9]])
    db.prepare('UPDATE runs SET started_at=ended_at-? WHERE thread_id=(SELECT thread_id FROM compare_members WHERE provider=?)').run(s*1000,p)
  await post('chats',{provider:'claude',cwd:shop,text:x.hours})
  await post('chats',{provider:'codex',cwd:ledger,text:x.test})
  await until(()=>chat.active.size===2&&[...chat.active.values()].every(r=>r.status==='running'),'两件在跑')
  for(const r of chat.active.values())r.startedAt=Date.now()-7000
  return {url,id,close}
}

const exe=process.env.BROWSER_EXE||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(f=>fs.existsSync(f))
if(!exe)throw new Error('没找到 Edge 或 Chrome，用 BROWSER_EXE 指定')
const browser=spawn(exe,['--headless=new','--remote-debugging-port=0','--user-data-dir='+path.join(root,'browser'),'--no-first-run','--hide-scrollbars','about:blank'],{stdio:'ignore'})
const portFile=path.join(root,'browser','DevToolsActivePort')
const [port,wsPath]=(await until(()=>{try{const s=fs.readFileSync(portFile,'utf8').split('\n');return s[1]&&s}catch{}},'浏览器'))
const ws=new WebSocket('ws://127.0.0.1:'+port+wsPath.trim()),calls=new Map()
await once(ws,'open')
let n=0
ws.onmessage=e=>{const m=JSON.parse(e.data),c=calls.get(m.id);if(c){calls.delete(m.id);m.error?c.reject(new Error(m.error.message)):c.resolve(m.result)}}
const cdp=(method,params={},sessionId)=>{const c=Promise.withResolvers();calls.set(++n,c);ws.send(JSON.stringify({id:n,method,params,sessionId}));return c.promise}

async function shoot(lang){
  const d=await demo(lang),{browserContextId}=await cdp('Target.createBrowserContext')
  const {targetId}=await cdp('Target.createTarget',{url:'about:blank',browserContextId})
  const {sessionId}=await cdp('Target.attachToTarget',{targetId,flatten:true}),tab=(m,p)=>cdp(m,p,sessionId)
  const js=async expression=>(await tab('Runtime.evaluate',{expression,returnByValue:true})).result.value
  try{
    await tab('Emulation.setDeviceMetricsOverride',{width:1265,height:822,deviceScaleFactor:1.5,mobile:false})
    await tab('Emulation.setFocusEmulationEnabled',{enabled:true})
    await tab('Page.addScriptToEvaluateOnNewDocument',{source:"localStorage.setItem('hub:arrived','1');localStorage.setItem('hub:groupBy:all','project')"})
    if(gif)return await record(lang,d,tab,js)
    for(const [name,thread,ready] of [['board','__board__',"document.querySelectorAll('#board article').length>1"],['compare','compare.'+d.id,"document.querySelector('#compare')?.innerText.includes('menu.json')"]]){
      await tab('Page.navigate',{url:d.url+'/?lang='+lang+'&thread='+thread})
      await until(()=>js("document.readyState==='complete'&&document.querySelectorAll('#list button').length>5&&"+ready),lang+' '+name)
      await js('document.fonts.ready.then(()=>1)');await sleep(1500)
      const {data}=await tab('Page.captureScreenshot',{format:'jpeg',quality:88})
      const file=lang==='zh-CN'?path.join(docs,name+'.jpg'):path.join(docs,'i18n',name+'.'+lang+'.jpg')
      fs.writeFileSync(file,Buffer.from(data,'base64'));console.log(file)
    }
  }finally{await d.close()}
}
// 打字、发送、三家一起答、挑一个：按真实时间间隔拼成动图
async function record(lang,d,tab,js){
  const dir=path.join(root,'frames-'+lang),shots=[],click=s=>js(`document.querySelector('${s}').click()`);fs.mkdirSync(dir)
  await tab('Page.navigate',{url:d.url+'/?thread=__new__&lang='+lang})
  await until(()=>js("document.querySelectorAll('#modes button').length===3&&!document.querySelector('#modes button:last-child').disabled"),'新会话页')
  await click('#modes button:last-child');await js("{const c=document.querySelector('#cwd');c.value="+JSON.stringify(d.shop)+";c.oninput()};document.querySelector('#input').focus()");await sleep(800)
  let on=true
  const loop=(async()=>{while(on){const at=Date.now(),{data}=await tab('Page.captureScreenshot',{format:'png'}),file=path.join(dir,shots.length+'.png');fs.writeFileSync(file,Buffer.from(data,'base64'));shots.push([file,at]);await sleep(Math.max(0,100-(Date.now()-at)))}})()
  await sleep(700)
  for(const c of texts[lang].question){await tab('Input.insertText',{text:c});await sleep(lang==='zh-CN'?80:40)}
  await sleep(500);await click('#send')
  await until(d.answered,'三家答完')
  await sleep(3500);on=false;await loop
  const list=path.join(dir,'list.txt'),out=lang==='zh-CN'?path.join(docs,'demo.gif'):path.join(docs,'i18n','demo.'+lang+'.gif')
  fs.writeFileSync(list,shots.map(([f,at],i)=>`file '${f.replaceAll('\\','/')}'\nduration ${((shots[i+1]?.[1]??at+100)-at)/1000}`).join('\n'))
  execFileSync('ffmpeg',['-y','-v','error','-f','concat','-safe','0','-i',list,'-vf','fps=10,scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',out])
  console.log(out,shots.length,fs.statSync(out).size)
}
let failed
try{await Promise.all(langs.map(shoot))}catch(e){failed=e}
await cdp('Browser.close').catch(()=>{});ws.close()
if(browser.exitCode===null)await Promise.race([once(browser,'exit'),sleep(5000)])
for(let i=0;i<20;i++)try{fs.rmSync(root,{recursive:true,force:true});break}catch{await sleep(300)} // 浏览器退出后还会占着文件一会儿
if(failed)throw failed
process.exit()
