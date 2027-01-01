import test from 'node:test'
import assert from 'node:assert/strict'
import {folderProbe,selected,confirmation} from '../web/trees.js'

test('换项目、进入对比和另开时丢弃旧回答',async()=>{
  const calls=[],shown=[]
  const probe=folderProbe(url=>{
    const {promise,resolve}=Promise.withResolvers()
    calls.push({url,resolve})
    return promise
  },v=>shown.push(v))
  const first=probe('a & b'),second=probe('b')
  assert.equal(new URL(calls[0].url,'http://localhost').searchParams.get('cwd'),'a & b')
  calls[1].resolve({ok:true,dirty:3})
  await second
  calls[0].resolve({ok:true,dirty:7})
  await first
  assert.equal(shown.at(-1).dirty,3)
  await probe('b',true)
  assert.equal(shown.at(-1),null)
  const pending=probe('c')
  await probe('',false,true)
  calls.at(-1).resolve({ok:true})
  await pending
  assert.equal(shown.at(-1),null)
})
test('只清理勾过且通过检查的，确认列出完整路径和缓存',()=>{
  const item={ok:true,branch:'topic',path:'/project/demo',caches:['node_modules']}
  const blocked={ok:false,branch:'other',reasons:[{message:'锁定',files:['draft']}]}
  assert.deepEqual(selected([item,blocked],new Set(['topic','other'])),[item])
  assert.equal(confirmation([item]),'分支 topic：改动已全部合并到主线。\n将删除此文件夹：/project/demo\n同时删除可重新安装的文件：node_modules')
  assert.equal(confirmation([blocked]),'other\n锁定\ndraft')
})
