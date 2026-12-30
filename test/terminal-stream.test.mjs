import test from 'node:test'
import assert from 'node:assert/strict'
import {events,inputQueue} from '../web/terminal.js'

test('终端输出任意字节断开，保留原始字节、缺口和退出码',()=>{
  const raw=Buffer.from([0,255,240,159,152,128])
  const wire=Buffer.from('event: gap\ndata: 80\n\nid: 86\ndata: '+raw.toString('base64')+'\n\nevent: exit\ndata: -1\n\n')
  for(let i=0;i<=wire.length;i++){
    const result=[]
    const parse=events((...args)=>result.push(args))
    parse(wire.subarray(0,i))
    parse(wire.subarray(i))
    assert.deepEqual(result,[['gap',80],['output',86,new Uint8Array(raw)],['exit',-1]])
  }
})

test('合并按键，限流重发同一块，粘贴按顺序切块且不拆代理对',async()=>{
  const calls=[]
  let enqueue
  enqueue=inputQueue(async data=>{
    assert.ok(Buffer.byteLength(JSON.stringify({data}))<=65536)
    assert.ok(data.isWellFormed())
    calls.push(data)
    if(calls.length===1){
      enqueue('尾')
      return 429
    }
    return 200
  })
  const done=enqueue('a')
  enqueue('b')
  const paste='\0'.repeat(10897)+'😀中文'.repeat(12000)
  enqueue(paste)
  await done
  assert.ok(calls.length>3)
  assert.ok(calls[0].startsWith('ab'))
  assert.equal(calls[0],calls[1])
  assert.equal(calls.slice(1).join(''),'ab'+paste+'尾')
})
