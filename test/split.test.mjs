import test from 'node:test'
import assert from 'node:assert/strict'
import {clickPlace} from '../web/split.js'

test('按着什么键点会话：Ctrl 新窗口，Alt 放右边，Shift 留给多选', () => {
  assert.equal(clickPlace({},false),'')
  assert.equal(clickPlace({ctrlKey:true},false),'new')
  assert.equal(clickPlace({altKey:true},false),'right')
  assert.equal(clickPlace({shiftKey:true},false),'')
  assert.equal(clickPlace({shiftKey:true,ctrlKey:true},false),'')
  assert.equal(clickPlace({metaKey:true},true),'new')
  assert.equal(clickPlace({ctrlKey:true},true),'','Mac 上 Ctrl 点是右键')
})
