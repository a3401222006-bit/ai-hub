import test from 'node:test'
import assert from 'node:assert/strict'
import { productGroups, panelCounts, collapseTab, focusTarget, downloadLink, productKey, productTitle, productTime, autoRefresh, embeddable, recentTabs, productRequest } from '../web/panel.js'

test('按完整域名判断网站，保留 gist、Pages 和非观看页', () => {
  for (const host of ['claude.ai','chatgpt.com','github.com','google.com','x.com','twitter.com',
    'linkedin.com','reddit.com','stackoverflow.com','microsoft.com','openai.com','anthropic.com']) {
    assert.equal(embeddable('https://'+host),false,host)
    assert.equal(embeddable('https://www.'+host+'./a'),false,host)
  }
  for (const host of ['gist.github.com','demo.github.io','notgithub.com','github.com.example.org']) {
    assert.equal(embeddable('https://'+host),true,host)
  }
  assert.equal(embeddable('https://www.youtube.com/watch?v=1'),false)
  assert.equal(embeddable('https://youtube.com/embed/1'),true)
})

test('只在本机开发地址允许 HTTP，拒绝总管及其本机别名', () => {
  for (const url of ['http://example.com','javascript:void(0)','file:///a','data:text/html,x','bad',
    'http://127.0.0.1:4777','https://localhost.:4777','http://localhost:9888','http://127.1:9888']) {
    assert.equal(embeddable(url,'http://127.0.0.1:9888'),false,url)
  }
  assert.equal(embeddable('https://hub.test/x','https://hub.test'),false)
  assert.equal(embeddable('http://localhost:3000'),true)
  assert.equal(embeddable('http://127.0.0.1:8080'),true)
})

test('切换标签更新访问顺序，第七个淘汰最久没看的', () => {
  const keys = ['a','b','c','d','e','f']
  const recent = recentTabs(keys,'a')
  assert.deepEqual(recent,['b','c','d','e','f','a'])
  assert.deepEqual(recentTabs(recent,'g'),['c','d','e','f','a','g'])
  assert.equal(keys[0],'a')
})

test('项目内用相对文件路径，外部成品只传条目和序号', () => {
  const file = {path:'C:\\Work\\a b\\demo.html',item:'a&b',n:2}
  assert.equal(productRequest({...file,inside:true},'c:/work/'),'file?path=a%20b%2Fdemo.html')
  assert.equal(productRequest({...file,inside:false}),'product?item=a%26b&n=2')
  assert.equal(productRequest({inside:true,path:'a.png'}),'file?path=a.png')
})

test('区分大小写的目录下，外部成品不能覆盖项目内的同名页签', () => {
  assert.notEqual(productKey({path:'/Work/a.md'},'/work'),productKey({path:'/work/a.md'},'/work'))
})

test('成品按路径认身份，正在操作时不自动重载', () => {
  assert.equal(productKey({key:'a',path:'C:\\Work\\A.md'},'C:/Work'),productKey({key:'b',path:'a.md'},'C:/Work'))
  assert.notEqual(productKey({path:'/A'}),productKey({path:'/a'}))
  for (const kind of ['text','markdown','csv','image']) {
    assert.equal(autoRefresh(kind,false),true)
    assert.equal(autoRefresh(kind,true),false)
  }
  for (const kind of ['widget','html','audio','video']) assert.equal(autoRefresh(kind,false),false)
})

test('下载链接照浏览器默认处理', () => {
  for (const ext of 'zip exe msi dmg 7z rar gz tar apk iso deb rpm docx xlsx pptx'.split(' ')) {
    assert.equal(downloadLink(new URL('https://example.org/a.'+ext.toUpperCase()+'?q=1#b'),false),true)
  }
  const page = new URL('https://example.org/a.zip/page?q=.zip')
  assert.equal(downloadLink(page,false),false)
  assert.equal(downloadLink(page,true),true)
})

test('演示代号换空格，时间按今天、今年、往年显示', () => {
  const title = 'ai_hub_sidebar_redesign'
  assert.equal(productTitle({kind:'widget',title}),'ai hub sidebar redesign')
  assert.equal(productTitle({kind:'file',title}),title)
  for (const value of ['a b_c','\u4e2d_a']) assert.equal(productTitle({kind:'widget',title:value}),value)
  const now = new Date(2026,0,2,15,30)
  assert.equal(productTime(now,now,'en-GB'),'15:30')
  assert.equal(productTime(new Date(2026,0,1),now,'en-US'),'1/1')
  assert.equal(productTime(new Date(2025,11,31),now,'en-US'),'12/31/2025')
})

test('列表重排后焦点回到同一个按钮', () => {
  const back = {}, title = {dataset:{key:'b'},nextElementSibling:back}
  const buttons = [{dataset:{key:'a'}},title]
  assert.equal(focusTarget(buttons,'b','back'),back)
  assert.equal(focusTarget(buttons,'b'),title)
  assert.equal(focusTarget(buttons,'gone','back'),undefined)
})

test('成品按本地零点分组，跨年保留组内顺序', () => {
  const items = [0,1,1,2].map(days => ({at:new Date(2026,0,1-days,23)}))
  assert.deepEqual(productGroups(items,new Date(2026,0,1,23,30)),[[items[0]],items.slice(1,3),[items[3]]])
})

test('角标隐藏未知和零值，跨轮按路径去重', () => {
  assert.deepEqual(panelCounts(),['',''])
  assert.deepEqual(panelCounts([],[]),['',''])
  assert.deepEqual(panelCounts([{}],[{files:[{path:'a'}]},{files:[{path:'a'},{path:'b'}]}]),[1,2])
})

test('仅宽屏重复点击当前打开页时收起', () => {
  assert.equal(collapseTab(true,1,1,false),true)
  assert.equal(collapseTab(false,1,1,false),false)
  assert.equal(collapseTab(true,1,0,false),false)
  assert.equal(collapseTab(true,1,1,true),false)
})
