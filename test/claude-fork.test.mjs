import {test,assert,setup,fs,path,writeFile} from './m6-helper.mjs'
import {scan} from '../server/importer.mjs'
import {randomUUID} from 'node:crypto'

test('按消息位置分叉并续聊',async t=>{
  const {env,api,raw,idle,row,db,id,cwd,prompts,starts,say,restart}=await setup(t,{once:true})
  const parent=row(id).native_id
  const file=path.join(env.sourceHome,'.claude','projects',cwd.replace(/[^a-zA-Z0-9]/g,'-'),parent+'.jsonl')
  const rows=['user','assistant','user','assistant','user','assistant'].map(type=>({
    sessionId:parent,cwd,type,uuid:randomUUID(),promptId:randomUUID(),timestamp:new Date().toISOString(),
    message:{role:type,content:[{type:'text',text:'重复'}],stop_reason:'end_turn'}
  }))
  writeFile(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
  scan(db,env.sourceHome)
  const items=db.prepare('SELECT * FROM items WHERE thread_id=? ORDER BY ord').all(id)
  const base='threads/'+id
  const preview=i=>api(base+'/card?branch=1&provider=claude&upto='+items[i].id)
  for(const p of ['codex','antigravity']){
    const card=await api(base+'/card?branch=1&provider='+p+'&upto='+items[3].id)
    assert.equal(card.native,false)
    assert.match(card.text,/交接卡/)
  }
  const plan=await preview(3)
  assert.equal(plan.native,true,JSON.stringify([plan,row(id),items.length]))
  const body={provider:'claude',upto:items[3].id,version:plan.version,text:'子第一句'}
  const {threadId}=await api(base+'/branch',body)
  await idle(threadId)
  const child=row(threadId).native_id
  assert.notEqual(child,parent)
  const args=starts().at(-1).args
  assert.deepEqual(args.slice(args.indexOf('--resume')).slice(0,7),['--resume',parent,'--fork-session','--resume-session-at',rows[3].uuid,'--session-id',child])
  assert.equal(prompts().at(-1).session,child)
  assert.doesNotMatch(prompts().at(-1).text,/交接卡/)
  assert.equal(db.prepare('SELECT parent_thread_id FROM threads WHERE id=?').get(threadId).parent_thread_id,id)
  await restart()
  assert.equal(row(threadId).native_id,child)
  await say(threadId,{text:'第二句'})
  assert.ok(starts().at(-1).args.includes('--resume'))
  assert.ok(!starts().at(-1).args.includes('--fork-session'))
  assert.equal(prompts().at(-1).session,child)
  assert.equal(prompts().filter(p=>p.text.includes('子第一句')).length,1)
  assert.equal((await preview(2)).reason,'boundary')
  const before=prompts().length
  fs.appendFileSync(file,'\n')
  assert.equal((await raw(base+'/branch',body)).status,409)
  assert.equal(prompts().length,before)
  const fallback=await preview(3)
  assert.equal(fallback.reason,'source')
  const alt=await api(base+'/branch',{...body,version:fallback.version})
  await idle(alt.threadId)
  assert.match(prompts().at(-1).text,/交接卡/)
})
