import {external} from './agents.mjs'
import path from 'node:path'
import {uid,tx,event} from './db.mjs'
import {HubError} from './snapshot.mjs'
import {mask} from './mask.mjs'

const bad=message=>new HubError(400,'bad_compare',message)
const busy=message=>new HubError(409,'compare_busy',message)
const exited='GluB 中途退出'
const failed=status=>['error','interrupted'].includes(status)

export class Compares{
  constructor(chat,check){
    this.chat=chat
    this.check=check
    this.sql=s=>chat.db.prepare(s)
    // 还没拿到原厂编号时没有 runs，也得能在重启后重试。
    this.sql(`UPDATE compare_members SET error=? WHERE error IS NULL AND NOT EXISTS
      (SELECT 1 FROM runs WHERE thread_id=compare_members.thread_id AND status!='running')`).run(exited)
  }
  hidden(id){
    return !!this.sql(`SELECT 1 FROM threads WHERE id=? AND kind='compare'
      UNION ALL SELECT 1 FROM compare_members WHERE thread_id=? AND picked_at IS NULL`).get(id,id)
  }
  idOf(id){
    return this.sql('SELECT compare_id FROM compare_members WHERE thread_id=?').get(id)?.compare_id
  }
  create({providers,text,images=[],cwd}){
    const c=this.chat
    if(!Array.isArray(providers)||providers.length<2||providers.length>3||new Set(providers).size!==providers.length||
      providers.some(p=>typeof p!=='string'||!c.agents.known(p)))throw bad('请选择 2 至 3 个 AI，且不可重复选择。')
    for(const p of providers)if(external(p))c.agents.ready(p,true)
    const b={text,images}
    this.check(b,c.attachDir)
    cwd=c.dir(cwd)
    const id=uid()
    tx(c.db,()=>{
      this.sql('INSERT INTO compares VALUES(?,?,?,?,?,NULL)').run(id,b.text,JSON.stringify(images),cwd,Date.now())
      providers.forEach((p,i)=>this.sql('INSERT INTO compare_members VALUES(?,?,?,NULL,NULL,?)').run(id,p,uid(),i))
    })
    for(const m of this.members(id))this.launch(id,m,b,cwd)
    return [202,{id}]
  }
  members(id,detail=true){
    // 选完以后可能又聊了好几轮，回看只认第一轮。
    return this.sql(`SELECT m.provider,m.thread_id threadId,m.picked_at pickedAt,m.error failure,
      r.status,r.ended_at endedAt${detail?',r.answer,r.error,r.model,r.effort,r.pick,r.started_at startedAt':''}
      FROM compare_members m LEFT JOIN runs r ON r.rowid=(SELECT rowid FROM runs WHERE thread_id=m.thread_id ORDER BY rowid LIMIT 1)
      WHERE m.compare_id=? ORDER BY m.ord`).all(id)
  }
  launch(id,{threadId,provider},b,cwd){
    const c=this.chat,now=Date.now()
    // 各家单独接住启动错误，连命令行找不到也只影响自己。
    try{
      const fresh=c.register(threadId,{text:b.text,provider},cwd,now,'compare')
      const start=c.start({compare:id,readOnly:true,threadId,provider,cwd,cmd:c.cmd(provider),fresh,
        ...c.pick({...b,provider,auto:c.settings.values.autoPick})})
      start.catch(e=>this.failure(id,threadId,e))
    }catch(e){this.failure(id,threadId,e)}
  }
  failure(id,threadId,e){
    // 启动失败可能没有 runs，单独恢复未读，避免沿用上一次的已读时间。
    this.sql('UPDATE compares SET seen_at=NULL WHERE id=? AND EXISTS(SELECT 1 FROM compare_members WHERE thread_id=?)').run(id,threadId)
    this.sql('UPDATE compare_members SET error=? WHERE thread_id=?').run(e.code==='stopped'?'已停止':mask(e.message||'启动失败'),threadId)
    this.ended(id)
  }
  // 都停下了才算完，界面据此提醒一次
  ended(id){
    this.chat.emit('compare',{id,ended:this.inbox().some(x=>x.compareId===id)})
  }
  one(row,detail=true){
    const {id,question,cwd,created_at:createdAt,seen_at:seen}=row
    const title=Array.from(question.replace(/\s+/g,' ').trim()||'[图片]').slice(0,40).join('')
    const members=this.members(id,detail).map(m=>{
      const {provider,threadId,pickedAt,failure}=m
      const run=this.chat.active.get(threadId)
      const active=run?.o.compare===id?run:null
      const status=active?active.status==='starting'?'starting':'running':failure==='已停止'?'interrupted':failure?'error':m.status==='running'?'error':m.status||'starting' // 库里在跑、实际没有：结果没存成
      const base={provider,threadId,status,picked:!!pickedAt,endedAt:m.endedAt??(failure?createdAt:null)}
      if(!detail)return base
      return {...base,model:active?.o.model??m.model,effort:active?.o.effort??m.effort,pick:active?.o.pick??JSON.parse(m.pick),
        startedAt:active?.startedAt??m.startedAt??createdAt,answer:m.answer??'',error:failure||m.error||(m.status==='running'&&!active?'本轮结果保存失败，可以重试。':null),live:active?(this.chat.mark(active),this.chat.shape(active)):null}
    })
    const running=members.some(m=>['starting','running'].includes(m.status))
    const updatedAt=Math.max(createdAt,...members.map(m=>m.endedAt||0))
    const unseen=members.some(m=>m.endedAt&&(seen==null||m.endedAt>seen))
    return {id,title,project:path.basename(cwd),folder:path.basename(cwd),createdAt,updatedAt,members,running,unseen,...detail&&{question,images:JSON.parse(row.images),cwd}}
  }
  list(all=false){
    return this.sql('SELECT * FROM compares'+(all?'':' WHERE NOT EXISTS(SELECT 1 FROM compare_members WHERE compare_id=compares.id AND picked_at IS NOT NULL)')+' ORDER BY created_at DESC').all().map(row=>this.one(row,false))
  }
  inbox(){
    return this.list().filter(x=>!x.running&&x.unseen&&x.members.some(m=>m.status!=='interrupted')).map(x=>({threadId:x.id,compareId:x.id,title:'同题对比：'+x.title,kind:x.members.some(m=>m.status==='done')?'done':'error',at:x.updatedAt,text:'打开对比各 AI 的回答'}))
  }
  stop(id,provider){
    for(const run of this.chat.active.values())if(run.o.compare===id&&(!provider||run.o.provider===provider)&&!run.stopped)
      this.chat.halt(run)
  }
  request(id,action,b={}){
    if(!id)return this.create(b)
    const row=this.sql('SELECT * FROM compares WHERE id=?').get(id)
    if(!row)throw new HubError(404,'not_found','未找到该次对比。')
    const data=this.one(row,!action||action==='pick')
    if(!action)return [200,data]
    if(action==='seen'){
      if(!Number.isSafeInteger(b.at)||b.at<0)throw bad('已读时间无效。')
      // 只确认看到的那份结果的时间，免得把稍后才答完的也算作看过。
      this.sql('UPDATE compares SET seen_at=max(coalesce(seen_at,0),?) WHERE id=?').run(Math.min(b.at,data.updatedAt),id)
      return [200,{}]
    }
    const m=data.members.find(x=>x.provider===b.provider)
    if(action==='stop'&&b.provider===undefined){this.stop(id);return [200,{}]}
    if(!m)throw bad('该 AI 未参与此次对比。')
    const {provider,threadId}=m
    if(b.threadId!==undefined&&b.threadId!==threadId)throw busy('该 AI 刚重新生成了回答，请先查看最新内容。')
    if(action==='stop'){this.stop(id,provider);return [200,{}]}
    if(action==='retry'){
      if(external(provider))this.chat.agents.ready(provider,true)
      if(!failed(m.status)||m.picked)throw busy('仅可重试出错或已停止的 AI。')
      const next=uid(),body={text:row.question,images:JSON.parse(row.images)}
      this.check(body,this.chat.attachDir)
      this.chat.dir(row.cwd)
      this.sql('UPDATE compare_members SET thread_id=?,error=NULL WHERE thread_id=?').run(next,threadId)
      this.launch(id,{threadId:next,provider},body,row.cwd)
      return [202,{threadId:next}]
    }
    if(action!=='pick')throw bad('不支持此操作。')
    if(m.picked)return [200,{threadId}]
    if(!['done','interrupted'].includes(m.status)||!m.answer.trim())throw busy('请等回复完成并保存后再选择。')
    const now=Date.now()
    tx(this.chat.db,()=>{
      this.sql('UPDATE compare_members SET picked_at=? WHERE thread_id=?').run(now,threadId)
      this.sql("UPDATE threads SET kind='single' WHERE id=?").run(threadId) // 不动更新时间，免得下一句被当成别处在聊
      this.sql("UPDATE natives SET origin='app' WHERE thread_id=?").run(threadId)
      this.sql('INSERT OR REPLACE INTO seen VALUES(?,?)').run(threadId,now)
      event(this.chat.db,threadId)
    })
    this.stop(id)
    this.chat.emit('compare',{id})
    return [200,{threadId}]
  }
}
