import test from 'node:test'
import assert from 'node:assert/strict'
import {clickPlace, splitUi} from '../web/split.js'

test('关闭和对调先接回右侧贴图，上传中取消后保留原窗口', async t => {
  let frame, left = 'a', allow = false, asked = 0
  const drafts = new Map(), buttons = []
  const noop = () => {}
  function el(tag) {
    const node = {dataset:{}, style:{setProperty:noop}, classList:{contains:()=>false,toggle:noop},
      append:noop, after:noop, addEventListener:noop, setAttribute:noop, remove(){this.removed=true}}
    if (tag === 'iframe') {
      frame = node
      node.contentWindow = {hubFlush:()=>node.pics}
    }
    if (tag === 'button') buttons.push(node)
    return node
  }
  const globals = {document:{body:el()}, window:{dispatchEvent:noop}, matchMedia:()=>({matches:true}),
    confirm:()=>{ asked++; return allow }}
  for (const [key,value] of Object.entries(globals)) {
    const old = globalThis[key]
    globalThis[key] = value
    t.after(()=>{ if (old === undefined) delete globalThis[key]; else globalThis[key] = old })
  }
  const split = splitUi({$:el,el,thread:()=>null,current:()=>left,open:id=>{left=id},
    flush:key=>drafts.get(key),reread:(id,pics)=>drafts.set(id,pics),readLocal:noop,
    storeLocal:noop,changed:noop,hidePanel:noop,notify:noop})
  split.put('b')
  frame.pics = [{id:'pic'},{}]
  assert.equal(split.close(), false)
  assert.equal(asked,1)
  assert.equal(split.id,'b')
  assert.ok(!frame.removed)
  frame.pics[1].id = 'done'
  buttons.find(b=>b.dataset.icon==='compare').onclick()
  await Promise.resolve()
  assert.equal(left,'b')
  assert.equal(split.id,'a')
  assert.deepEqual(drafts.get('b').map(p=>p.id),['pic','done'])
  frame.pics = [{id:'left'},{}]
  allow = true
  assert.equal(split.close(),true)
  assert.equal(asked,2)
  assert.deepEqual(drafts.get('a').map(p=>p.id),['left'])
})

test('按着什么键点会话：Ctrl 新窗口，Alt 放右边，Shift 留给多选', () => {
  assert.equal(clickPlace({},false),'')
  assert.equal(clickPlace({ctrlKey:true},false),'new')
  assert.equal(clickPlace({altKey:true},false),'right')
  assert.equal(clickPlace({shiftKey:true},false),'')
  assert.equal(clickPlace({shiftKey:true,ctrlKey:true},false),'')
  assert.equal(clickPlace({metaKey:true},true),'new')
  assert.equal(clickPlace({ctrlKey:true},true),'','Mac 上 Ctrl 点是右键')
})
