import test from 'node:test'
import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { makeEnv, startApp } from './helper.mjs'
import { lastSaid, keptKey, toggleKept, nextFile, samePart, remarkText } from '../web/panel.js'
import { tokens, csv, locationOf, references, changedWords, products } from '../web/code.js'

test('首次按行号打开 Markdown，点一次就能切回预览', () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const noop = () => {}
  const el = () => ({setAttribute:noop,append:noop,replaceChildren:noop,querySelector:()=>null,paint:noop})
  const d = {box:el(),path:'a.md',jump:8,data:{kind:'markdown',text:'标题'}}
  let toggle, rendered = false
  const ctx = {el,trr:t=>t,codeView:el,preview:()=>{ rendered = true },
    button:(label,click)=>{ toggle ??= click }}
  vm.runInNewContext(src.slice(src.indexOf('  function drawFile('),src.indexOf('  function codeView(')),ctx)
  ctx.drawFile({},d)
  assert.equal(rendered,false)
  toggle()
  assert.equal(rendered,true)
})

test('Markdown 编辑时不能切预览丢掉草稿', () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const el = () => ({
    dataset:{},setAttribute(){},focus(){},paint(){},querySelector:()=>null,
    append(){},replaceChildren(first){ this.firstChild = first }
  })
  const d = {box:el(),path:'a.md',raw:true,data:{kind:'markdown',text:'标题'}}
  const buttons = {}
  const ctx = {el,trr:t=>t,codeView:el,preview:()=>{},titles:()=>{},
    button:(label,click)=>buttons[label] = {click}}
  vm.runInNewContext(src.slice(src.indexOf('  function drawFile('),src.indexOf('  function codeView(')),ctx)
  ctx.drawFile({},d)
  buttons['编辑'].click()
  d.editor.value = '草稿'
  d.editor.oninput()
  if (!buttons['看预览'].hidden) buttons['看预览'].click()
  assert.equal(d.editor?.value,'草稿')
})

test('文件正在显示且没有编辑时自动换成磁盘新版', () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const d = {path:'a.txt',box:{hidden:false},data:{hash:'旧'}}
  let shown
  const ctx = {encode:encodeURIComponent,document:{activeElement:{}},
    request:(s,path,box,done)=>done({hash:'新'}),conflict:()=>{},
    drawFile:(s,doc)=>{ shown = doc.data.hash }}
  vm.runInNewContext(src.slice(src.indexOf('  function checkFile('),src.indexOf('  function conflict(')),ctx)
  ctx.checkFile({docs:new Map([[d.path,d]])},d)
  assert.equal(shown,'新')
})

test('保存途中继续输入，旧请求成功时不能提示已保存', async () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const d = {path:'a.txt',box:{querySelector:()=>null},data:{hash:'旧'},dirty:true,
    editor:{value:'第一版'},save:{},note:{}}
  const current = {docs:new Map([[d.path,d]])}
  const ctx = {current,opened:true,api:async()=>({hash:'新'}),titles:()=>{},trr:t=>t}
  vm.runInNewContext(src.slice(src.indexOf('  async function save('),src.indexOf('  function drawFile(')),ctx)
  const saving = ctx.save(current,d)
  d.editor.value = '第二版'
  await saving
  assert.equal(d.dirty,true)
  assert.notEqual(d.note.textContent,'已保存')
})

test('保存途中撤回到原文，关标签仍要确认，保存成功后能再存原文', async () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const el = () => ({
    dataset:{},setAttribute(){},focus(){},paint(){},querySelector:()=>null,
    append(){},replaceChildren(first){ this.firstChild = first }
  })
  const d = {box:el(),path:'a.txt',data:{hash:'旧',text:'原文'}}
  const current = {docs:new Map([[d.path,d]])}
  const buttons = {}
  const ctx = {current,opened:true,el,trr:t=>t,codeView:el,titles:()=>{},
    api:async()=>({hash:'新'}),button:(label,click)=>buttons[label] = {click}}
  vm.runInNewContext(src.slice(src.indexOf('  async function save('),src.indexOf('  function codeView(')),ctx)
  ctx.drawFile(current,d)
  buttons['编辑'].click()
  d.editor.value = '修改'
  d.editor.oninput()
  const saving = buttons['保存'].click()
  d.editor.value = '原文'
  d.editor.oninput()
  assert.equal(d.dirty,true)
  await saving
  assert.equal(d.dirty,true)
  assert.equal(d.save.hidden,false)
})

test('保存前发出的磁盘检查晚到，不能把刚保存的内容报成冲突', async () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const d = {path:'a.txt',box:{querySelector:()=>null},data:{hash:'旧'},dirty:true,
    editor:{value:'修改'},save:{},note:{}}
  const current = {docs:new Map([[d.path,d]])}
  let reply
  const ctx = {current,opened:true,encode:encodeURIComponent,api:async()=>({hash:'新'}),
    request:(s,path,box,done)=>{ reply = done },titles:()=>{},trr:t=>t}
  vm.runInNewContext(src.slice(src.indexOf('  function checkFile('),src.indexOf('  function conflict('))+
    src.slice(src.indexOf('  async function save('),src.indexOf('  function drawFile(')),ctx)
  ctx.conflict = () => {}
  ctx.checkFile(current,d)
  await ctx.save(current,d)
  reply({hash:'旧'})
  assert.equal(d.latest,undefined)
})

test('保存前的读取失败晚到，不能盖掉已保存提示', async () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const d = {path:'a.txt',box:{querySelector:()=>null},data:{hash:'旧'},dirty:true,
    editor:{value:'修改'},save:{},note:{}}
  const current = {docs:new Map([[d.path,d]])}
  let fail
  const ctx = {current,opened:true,encode:encodeURIComponent,api:async()=>({hash:'新'}),
    request:(s,path,box,done,error)=>{ fail = error },titles:()=>{},trr:t=>t}
  vm.runInNewContext(src.slice(src.indexOf('  function checkFile('),src.indexOf('  function drawFile(')),ctx)
  ctx.checkFile(current,d)
  await ctx.save(current,d)
  fail(Error('读取失败'))
  assert.equal(d.note.textContent,'已保存')
})

test('冲突后读取失败，再读到同一新版时恢复冲突按钮', () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const note = {replaceChildren(...items){ this.textContent = items.join('') }}
  const d = {path:'a.txt',box:{querySelector:()=>null},data:{hash:'旧'},editor:{},note}
  const s = {docs:new Map([[d.path,d]])}
  const ctx = {encode:encodeURIComponent,trr:t=>t,button:t=>t,
    request:(s,path,box,done,error)=>{ ctx.done = done; ctx.error = error }}
  vm.runInNewContext(src.slice(src.indexOf('  function checkFile('),src.indexOf('  async function save(')),ctx)
  ctx.checkFile(s,d)
  ctx.done({hash:'新'})
  ctx.checkFile(s,d)
  ctx.error(Error('读取失败'))
  ctx.checkFile(s,d)
  ctx.done({hash:'新'})
  assert.match(note.textContent,/看看新的/)
})

test('覆盖保存还在途中时，采用新版不能销毁正在保存的编辑器', async () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const el = () => ({append(){},replaceChildren(){},setAttribute(){},paint(){},querySelector:()=>null})
  const d = {path:'a.txt',box:el(),note:el(),data:{hash:'旧'},latest:{hash:'新',text:'磁盘'},
    editor:{value:'修改'},save:{},dirty:true}
  const current = {docs:new Map([[d.path,d]])}
  const buttons = {}
  const ctx = {current,opened:true,el,row:el,codeView:el,trr:t=>t,titles:()=>{},
    api:async()=>({hash:'已写入'}),button:(label,click)=>buttons[label] = {click}}
  vm.runInNewContext(src.slice(src.indexOf('  function conflict('),src.indexOf('  function codeView(')),ctx)
  ctx.conflict(current,d)
  const saving = buttons['用我的盖掉'].click()
  buttons['看看新的'].click()
  buttons['采用新版'].click()
  await saving
  assert.equal(d.data.text,'修改')
  assert.equal(d.editor.value,'修改')
})

test('着色只分文字，保留原字符和空白', () => {
  for (const ext of 'js ts json css html py c cpp java go rs sh ps1 sql yaml toml m'.split(' ')) {
    for (const line of ['  if (a < 10) return "<script>&\\""; // 注释', '中文 😀\t<svg onload="x">', '', 'x = 2 # 注']) {
      const parts = tokens(line,'a.'+ext)
      assert.equal(parts.map(p => p[1]).join(''),line)
      for (const [kind] of parts) assert.ok(['','comment','number','string','keyword'].includes(kind))
    }
  }
  assert.ok(tokens('const x = 4 // ok','a.js').some(([k,v]) => k === 'comment' && v === '// ok'))
})

test('CSV 支持引号内的逗号、双引号、换行和末尾空列', () => {
  assert.deepEqual(csv('标题,说明,值\r\n"a,b","一""二\n三",\r\n'),[['标题','说明','值'],['a,b','一"二\n三','']])
  assert.deepEqual(csv('""'),[['']])
  assert.deepEqual(csv(''),[])
})

test('网址查询参数里的文件名不链接到会话文件', () => {
  assert.deepEqual(references('https://example.com/?file=demo.js'),[])
})

test('会话在根目录时能打开绝对路径', () => {
  assert.deepEqual(locationOf('/src/a.js:5','/'),{path:'src/a.js',line:5})
})

test('消息中大小写不同的绝对目录不能跳到项目内同名文件', () => {
  assert.deepEqual(references('/Work/a.js:5','/work'),[])
})

test('识别路径和行号，去掉会话根目录，跳过网址和越界路径', () => {
  assert.deepEqual(locationOf('C:\\项目\\src\\a.ts:17:4','c:\\项目'),{path:'src/a.ts',line:17})
  assert.deepEqual(locationOf('./资料/a.md#L4-L8'),{path:'资料/a.md',line:4})
  assert.equal(locationOf('../a.js'),null)
  assert.deepEqual(references('看 web/app.js:12 和 a.py(5,3) https://example.com/a.txt').map(r => [r.path,r.line]),[['web/app.js',12],['a.py',5]])
})

test('只标出改过的词，拼起来还是原文', () => {
  const [left,right] = changedWords('let name = "小明"','let name = "小林"')
  assert.equal(left.filter(([v]) => v).map(p => p[1]).join(''),'明')
  assert.equal(right.filter(([v]) => v).map(p => p[1]).join(''),'林')
  assert.equal(right.map(p => p[1]).join(''),'let name = "小林"')
})

test('成品按最近改动去重，排除已删、已撤回和源码', () => {
  const files = (...paths) => paths.map(path => ({path,status:'edit'}))
  assert.deepEqual(products([
    {files:[...files('新.HTML','a.csv','b.js'),{path:'已删.png',status:'gone'}]},
    {undone:true,files:files('撤回.mp4')},
    {files:files('a.csv','说明.md','已删.png','图.png','声音.wav','图纸.pdf')}
  ]),['新.HTML','a.csv','说明.md','图.png','声音.wav','图纸.pdf'])
})

test('面板脚本和样式可从临时服务读取', async t => {
  const env = makeEnv()
  let app
  t.after(async () => { await app?.close(); env.cleanup() })
  app = await startApp(env)
  for (const path of ['/panel.css','/panel.js','/code.js','/terminal.js','/xterm/xterm.mjs','/xterm/addon-fit.mjs','/xterm/xterm.css']) {
    const res = await app.req({path})
    assert.equal(res.status,200,path)
    assert.ok(res.text.length > 100)
    assert.doesNotMatch(res.text,/<!doctype html/i)
  }
})

import { destination, homeTarget, changedFiles, recentTabs, closeTab } from '../web/panel.js'

test('收下按轮次和路径区分，取消和淘汰都不改原列表', () => {
  const keys = Array.from({length:300},(_,i) => keptKey(i,'a'))
  const id = keptKey(300,'a')
  const list = toggleKept(keys,id)
  assert.deepEqual(list,[...keys.slice(1),id])
  assert.deepEqual(toggleKept(list,id),keys.slice(1))
  assert.notEqual(keptKey(1,'a'),keptKey(1,'b'))
})

test('从当前文件往后找，跳过已退回和收下的文件，末尾绕回开头', () => {
  const files = ['a','b','c','d'].map(path => ({run:'r',path}))
  files[2].reverted = true
  const kept = [keptKey('r','b')]
  assert.equal(nextFile(files,kept,'r','a'),files[3])
  assert.equal(nextFile(files,kept,'r','d'),files[0])
  assert.equal(nextFile(files.slice(0,3),kept,'r','a'),undefined)
})

test('合并只取最新有效轮的退回标记，产物跳过已退回的轮次和文件', () => {
  const runs = [
    {runId:'b',files:[{path:'a.md',status:'edit',reverted:true},{path:'b.md',status:'edit'}]},
    {runId:'a',files:[{path:'a.md',status:'edit'},{path:'b.md',status:'edit',reverted:true}]}
  ]
  assert.deepEqual(changedFiles(runs).map(f => !!f.reverted),[true,false])
  assert.deepEqual(products(runs),['b.md','a.md'])
})

test('小段两侧的位置和行数都要相同，允许纯新增', () => {
  const p = {oldStart:2,oldCount:0,newStart:2,newCount:1}
  assert.ok(samePart(p,{...p}))
  for (const k of Object.keys(p)) assert.equal(samePart(p,{...p,[k]:p[k]+1}),false)
})

test('意见保留原行缩进，标明删行，多条间空一行', () => {
  assert.equal(remarkText([
    {path:'a.js',line:12,sign:'-',code:'  x',text:'保留'},
    {path:'b.js',line:3,sign:' ',code:'y',text:'换名'}
  ]),'请按这些意见改：\n\na.js 第 12 行（已删）\n>   x\n保留\n\nb.js 第 3 行\n> y\n换名')
})

test('首页搜索框：网址打开，文件名去找', () => {
  for (const v of ['example.com','https://a.b/c','localhost:3000','127.0.0.1:80/x','github.com/a/app.js'])
    assert.ok(homeTarget(v).url,v)
  for (const v of ['app.js','README.md','登录','server main'])
    assert.deepEqual(homeTarget(' '+v+' '),{search:v})
  assert.deepEqual(homeTarget(' '),{search:''})
})
test('改过的文件：几轮合成一行，点开是最近那轮，撤回的不算', () => {
  assert.deepEqual(changedFiles([
    {runId:'3',undone:true,files:[{path:'b',add:9,del:9}]},
    {runId:'2',files:[{path:'a',add:1,del:2}]},
    {runId:'1',files:[{path:'a',add:3},{path:'c',add:1,del:0}]},
  ]),[{path:'a',run:'2',add:4,del:2},{path:'c',run:'1',add:1,del:0}])
})

test('切换后关闭回到最近标签，取消放弃编辑保留原顺序', () => {
  const keys = recentTabs(['file','terminal','diff'],'file')
  assert.equal(closeTab(keys,'file',true,false),keys)
  assert.deepEqual(closeTab(keys,'file',true,true),['terminal','diff'])
  assert.equal(closeTab(keys,'terminal').at(-1),'file')
  assert.deepEqual(closeTab(['terminal'],'terminal'),[])
})

test('收起面板后，晚到的网址检查不能再打开标签', async () => {
  const src = fs.readFileSync(new URL('../web/panel.js', import.meta.url),'utf8')
  const current = {}
  let added = false
  const ctx = {current,epoch:0,pages:false,route:()=>false,embeddable:()=>true,
    encode:encodeURIComponent,api:async()=>({ok:true}),addProduct:()=>{ added = true }}
  vm.runInNewContext(src.slice(src.indexOf('  async function visit('),src.indexOf('  function addProduct(')),ctx)
  const opening = ctx.openProduct(current,{url:'https://example.org/'})
  ctx.epoch++
  await opening
  assert.equal(added,false)
})

test('地址栏分得清网址和要搜的词',() => {
  assert.equal(destination('github.com/a'),'https://github.com/a')
  assert.equal(destination(' localhost:5173/x '),'http://localhost:5173/x')
  assert.equal(destination('http://a.test/'),'http://a.test/')
  assert.equal(destination('192.168.5.19'),'https://192.168.5.19/')
  assert.equal(destination(''),'')
  for (const q of ['今天天气','node 24.1 release','3.14','javascript:alert(1)','file:///c:/x','a@b.com'])
    assert.equal(destination(q),'https://www.bing.com/search?q='+encodeURIComponent(q))
})

import { validTransfer, acceptedTransfer } from '../web/panel.js'

test('交接只接收同源、同一轮、内容完整的终端', () => {
  const origin = 'http://127.0.0.1:9888'
  const token = crypto.randomUUID()
  const handle = {id:crypto.randomUUID(),key:'a'.repeat(64),resize:true}
  const tab = {kind:'terminal',key:'terminal:1',handle}
  const data = {type:'offer',token,thread:'t',sessions:[{id:'t',recent:[],tab:tab.key,tabs:[tab]}]}
  assert.equal(validTransfer({origin,data},origin,token),true)
  assert.equal(validTransfer({origin:'https://example.org',data},origin,token),false)
  assert.equal(validTransfer({origin,data},origin,crypto.randomUUID()),false)
  for (const patch of [{id:'../x'},{key:'bad'},{resize:'yes'}]) {
    tab.handle = {...handle,...patch}
    assert.equal(validTransfer({origin,data},origin,token),false)
  }
})

test('交接失败、超时、旧确认都不能让原窗口放手', () => {
  const origin = 'http://127.0.0.1:9888'
  const token = crypto.randomUUID()
  const event = {origin,data:{type:'accepted',token}}
  assert.equal(acceptedTransfer(event,origin,token),true)
  assert.equal(acceptedTransfer(event,origin,null),false)
  assert.equal(acceptedTransfer(event,origin,crypto.randomUUID()),false)
  assert.equal(acceptedTransfer({...event,origin:'null'},origin,token),false)
  assert.equal(acceptedTransfer({origin,data:{type:'cancel',token}},origin,token),false)
})

import { validShot } from '../web/panel.js'
test('shot attachment limits', () => {
  const png = size => new Blob([new Uint8Array(size)], {type:'image/png'})
  assert.ok(validShot(png(10485760)))
  for (const value of [png(0), png(10485761), new Blob(['x']), {type:'image/png',size:1}]) assert.equal(validShot(value),false)
})

test('放大时那行最新的话：取最后一条有字的消息的最后一段',() => {
  const node = (text,children = []) => ({textContent:text,children})
  const msg = (names,body) => ({classList:Object.assign(names.split(' '),{contains(c){ return this.includes(c) }}),querySelector:() => body})
  const box = (...list) => ({querySelectorAll:() => list})
  const claude = msg('msg claude p-claude',node('第一段最后\n 一段',[node('第一段'),node('最后\n 一段')]))
  assert.deepEqual(lastSaid(box(claude)),{mine:false,who:'claude',text:'最后 一段'})
  assert.equal(lastSaid(box(claude,msg('msg gpt p-codex',node(' ')))).who,'claude') // 还没写出字的不算
  assert.deepEqual(lastSaid(box(claude,msg('msg user p-user',node('好')))),{mine:true,who:'user',text:'好'})
  assert.equal(lastSaid(box()),null)
})

test('嵌进来的网站能开新窗口（搜索结果点得动），但不能带走总管；自己的网页照旧不许弹窗', async () => {
  const text = await (await import('node:fs/promises')).readFile(new URL('../web/panel.js',import.meta.url),'utf8')
  const boxes = [...text.matchAll(/setAttribute\('sandbox',([^\n]+)/g)].map(m => m[1])
  const site = boxes.filter(x => x.includes('allow-popups'))
  assert.equal(site.length,1)
  assert.match(site[0],/allow-popups allow-popups-to-escape-sandbox/)
  assert.ok(boxes.every(x => !x.includes('allow-top-navigation')))
})
