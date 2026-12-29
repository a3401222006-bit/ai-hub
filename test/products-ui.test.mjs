import test from 'node:test'
import assert from 'node:assert/strict'
import { embeddable, recentTabs, productRequest } from '../web/panel.js'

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
