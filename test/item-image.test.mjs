import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {makeEnv,writeLines,claudePath,waitUntil} from './helper.mjs'
import {start} from '../server/main.mjs'

test('Claude 应用里发的图：按位置回原文件取，取不到给 404，不认别的类型',async t=>{
  const env=makeEnv(),file=claudePath(env.sourceHome,'p','pic.jsonl')
  const image=(bytes,type='image/png')=>({type:'image',source:{type:'base64',media_type:type,data:Buffer.from(bytes).toString('base64')}})
  const user=(uuid,content)=>({type:'user',uuid,promptId:uuid,cwd:env.root,timestamp:'2026-12-28T10:00:00Z',message:{role:'user',content}})
  writeLines(file,[
    user('u1',[{type:'text',text:'看图'},image([1,2,3]),image([4],'image/svg+xml')]),
    {type:'attachment',uuid:'u2',timestamp:'2026-12-28T10:00:01Z',attachment:{type:'queued_command',origin:{kind:'human'},prompt:[image([5,6]),image([7],'image/webp'),{type:'text',text:'中途插的话'}]}},
    user('u3','手打的[图片]')
  ])
  const app=await start({...env,port:0,cli:{}})
  t.after(async()=>{await app.close();env.cleanup()})
  const get=p=>fetch(app.url+'/api/'+p)
  const items=await waitUntil(async()=>{
    const {threads}=await (await get('threads')).json()
    const list=threads[0]&&(await (await get('threads/'+threads[0].id+'/items')).json()).items
    return list?.length>=5&&list
  })
  const at=(text,skip=0)=>items.filter(i=>i.text.includes(text))[skip].id
  const pic=async(id,n)=>{const r=await get('items/'+id+'/image?n='+n);return [r.status,r.headers.get('content-type'),[...Buffer.from(await r.arrayBuffer())]]}
  const queued=at('中途插的话')
  assert.deepEqual(await pic(at('[图片]'),0),[200,'image/png',[1,2,3]])
  assert.equal((await pic(at('[图片]',1),0))[0],404)
  assert.deepEqual(await pic(queued,0),[200,'image/png',[5,6]])
  assert.deepEqual(await pic(queued,1),[200,'image/webp',[7]])
  for(const n of [2,-1,'x'])assert.equal((await pic(queued,n))[0],404)
  assert.equal((await pic(at('手打的'),0))[0],404)
  assert.equal((await get('items/nope/image')).status,404)
  fs.rmSync(file)
  assert.equal((await pic(queued,0))[0],404)
})
