import {test,assert,makeEnv,startApp,path,fs,waitUntil} from './chat-helper.mjs'
import {writeLines,codexPath} from './helper.mjs'

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
test('GPT 画的图：列成「生成图片」，取得到原图，自己又看一遍的那张不重复；没画成写原因',async()=>{
  const env=makeEnv('hub-drawn-'),cwd=path.join(env.root,'w');fs.mkdirSync(cwd)
  const at=i=>new Date(Date.now()-60000+i*1000).toISOString(),ev=(i,payload)=>({timestamp:at(i),type:'event_msg',payload})
  const item=(i,x)=>ev(i,{type:'item_completed',turn_id:'t',item:x}),draw=(id,more)=>({type:'Extension',kind:'image_gen.generation',id,status:'completed',revisedPrompt:'红点',failure:null,...more})
  const look=(i,id)=>({timestamp:at(i),type:'response_item',payload:{type:'custom_tool_call_output',call_id:id,output:[{type:'input_text',text:'ok'},{type:'input_image',image_url:'data:image/png;base64,'+png}]}})
  writeLines(codexPath(env.sourceHome,'rollout-2026-01-01T00-00-00-11111111-1111-4111-8111-111111111111.jsonl'),[
    {timestamp:at(0),type:'session_meta',payload:{id:'11111111-1111-4111-8111-111111111111',cwd,source:'vscode'}},
    ev(1,{type:'task_started',turn_id:'t'}),item(2,{type:'UserMessage',id:'u',content:[{type:'text',text:'画个红点'}]}),
    item(3,draw('d1',{result:png})),look(4,'c1'),look(5,'c2'),
    item(6,draw('d2',{status:'failed',failure:{message:'额度不足'}})),item(7,draw('d3',{savedPath:path.join(env.root,'偷看.png')})),
    item(8,{type:'AgentMessage',id:'a',content:[{type:'text',text:'好'}]}),ev(9,{type:'task_complete',turn_id:'t'})])
  fs.writeFileSync(path.join(env.root,'偷看.png'),Buffer.from(png,'base64'))
  const app=await startApp(env,{})
  try{
    const get=async p=>(await fetch(app.url+p,{headers:{'x-ai-hub':'1'}}))
    const id=await waitUntil(async()=>(await (await get('/api/threads?all=1')).json()).threads[0]?.id,{label:'导入'})
    const tools=(await (await get('/api/threads/'+id+'/items')).json()).items.filter(x=>x.kind==='tool')
    assert.deepEqual(tools.map(x=>[x.toolName,x.toolOutput.slice(0,18)]),[
      ['generate_image','[{"type":"image"}]'],['ImageView','[{"type":"image"},'],['generate_image','额度不足'],['generate_image','[{"type":"image"}]']])
    assert.match(tools[0].toolInput,/红点/)
    const pic=await get('/api/items/'+tools[0].id+'/image?n=0')
    assert.equal(pic.headers.get('content-type'),'image/png')
    assert.equal(Buffer.from(await pic.arrayBuffer()).toString('base64'),png)
    assert.equal((await get('/api/items/'+tools[2].id+'/image?n=0')).status,404)
    assert.equal((await get('/api/items/'+tools[3].id+'/image?n=0')).status,404,'别处的文件不给看')
  }finally{await app.close();env.cleanup?.()}
})
