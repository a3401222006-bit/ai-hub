import {safe} from './card.mjs'
import {HubError} from './snapshot.mjs'
import {mask} from './mask.mjs'
import {words} from './lang.mjs'

// 目标模式：一轮做完就接着叫它做下一轮，直到它说达成、要用户定，或者到了轮数、出错、被停下。三家通用，不靠哪家自带的
const MAX=10
const brief=text=>'【目标模式】\n目标：'+safe(text)+'\n\n总管会一轮一轮叫你接着做，直到达成，中间用户不一定在看。每轮做出一段实在的进展再停，停之前说清这轮做了什么、还差什么。不要自己把目标扩大。\n'+
  '- 全做完了，而且真的核对过（跑过测试，或看过结果），最后一行单独写：【目标达成】\n'+
  '- 遇到只有用户能定的事（花钱、删除、发布、要账号、方向不清），写清要定什么，最后一行单独写：【等你决定】\n'+
  '- 还没做完就正常收尾，不写这两个标记，总管会接着叫你。\n【目标模式到此】\n\n'
const said=answer=>{
  const last=(answer??'').trim().split('\n').at(-1).replace(/[\s*_`#>。.！!]/g,'') // 后面还带着话的，多半是在解释这个标记，不算
  return last==='【目标达成】'?'done':last==='【等你决定】'?'ask':null
}
export class Goals{
  constructor(chat){
    this.chat=chat
    chat.db.prepare("UPDATE goals SET status='paused',why='restart' WHERE status='on'").run() // 后台重开过，不自己接着花额度
  }
  row(id){return this.chat.db.prepare('SELECT * FROM goals WHERE thread_id=?').get(id)}
  begin(id,text){
    this.chat.db.prepare("INSERT OR REPLACE INTO goals(thread_id,text,status,rounds,max_rounds,started_at) VALUES(?,?,'on',0,?,?)").run(id,mask(text),MAX,Date.now())
  }
  set(id,status,why=null){
    return this.chat.db.prepare('UPDATE goals SET status=?,why=? WHERE thread_id=?').run(status,why,id).changes
  }
  put(id,g){ // 没发出去，恢复成发之前的样子
    const P=s=>this.chat.db.prepare(s)
    P('DELETE FROM goals WHERE thread_id=?').run(id)
    if(g)P('INSERT INTO goals(thread_id,text,status,why,rounds,max_rounds,started_at) VALUES(?,?,?,?,?,?,?)').run(id,g.text,g.status,g.why,g.rounds,g.max_rounds,g.started_at)
  }
  pause(id,why){return this.row(id)?.status==='on'&&!!this.set(id,'paused',why)}
  // 这一轮要不要带上目标；复核、定时、群聊和手机上只读的那句不算
  brief(o){
    if(o.compare||o.reviewId||o.scheduleId||o.grp||o.limit||o.permission==='plan')return ''
    const g=this.row(o.threadId)
    return g?.status==='on'?brief(g.text):o.goal?brief(o.text):''
  }
  round(id){this.chat.db.prepare('UPDATE goals SET rounds=rounds+1 WHERE thread_id=?').run(id)}
  // 一轮收尾时问一声，返回要不要接着发下一轮
  after(run,status,answer){
    const id=run.threadId,g=this.row(id)
    if(g?.status!=='on'||this.chat.closing)return false
    if(!run.goal){
      const o=run.o
      if(!run.queue.length&&!o.compare&&!o.reviewId&&!o.scheduleId&&!o.grp)
        this.pause(id,o.permission==='plan'||this.chat.permission(id)==='plan'?'plan':'stopped')
      return false
    }
    if(status==='error'){this.pause(id,'error');return false}
    if(run.queue.length){ // 用户还有话排着，先做那句，做完再看；轮数用完了就别再带着目标
      if(g.rounds>=g.max_rounds)this.pause(id,'limit')
      return false
    }
    if(run.stopped||status!=='done'){this.pause(id,'stopped');return false}
    const end=said(answer)
    if(end){this.set(id,end);return false}
    const why=!answer?.trim()?'empty':g.rounds>=g.max_rounds?'limit':this.chat.permission(id)==='plan'?'plan':null
    if(why){this.pause(id,why);return false}
    return true
  }
  // 沿用上一轮的模型和强度
  next(id){
    const last=this.chat.db.prepare('SELECT provider,model,effort FROM runs WHERE thread_id=? ORDER BY started_at DESC,rowid DESC LIMIT 1').get(id)
    const same=last&&last.provider===this.chat.current(id)?.provider
    const going=this.chat.send(id,{text:words(this.chat.settings.values.language).t('继续朝目标推进。'),mode:'queue',...same&&{model:last.model,effort:last.effort}})
      .catch(e=>{if(this.pause(id,'error'))console.error('goal: next round not sent '+(e.code??''));this.chat.emit('run',{threadId:id});return Promise.reject(e)})
    const done=going.catch(()=>{}).then(()=>this.chat.starts.delete(done))
    this.chat.starts.add(done)
    return going
  }
  view(id){
    const g=this.row(id)
    if(!g)return
    const P=s=>this.chat.db.prepare(s)
    const {used}=P('SELECT coalesce(sum(u.tok_new+u.tok_out),0) used FROM usage u JOIN natives v ON v.id=u.native_ref WHERE v.thread_id=? AND u.at>=?').get(id,g.started_at)
    const {ms}=P('SELECT coalesce(sum(coalesce(ended_at,?)-started_at),0) ms FROM runs WHERE thread_id=? AND started_at>=?').get(Date.now(),id,g.started_at)
    return {text:g.text,status:g.status,why:g.why,rounds:g.rounds,max:g.max_rounds,used,ms}
  }
  async request(id,{action}){
    const g=this.row(id)
    if(!g)throw new HubError(404,'not_found','未找到该目标')
    if(action==='clear'){
      if(g.status==='on')throw new HubError(409,'goal_on','请先停止运行，再结束目标。')
      this.chat.db.prepare('DELETE FROM goals WHERE thread_id=?').run(id)
      this.chat.emit('run',{threadId:id})
      return [200,{}]
    }
    if(action!=='resume')throw new HubError(400,'bad_request','unknown action')
    if(g.status==='on')return [200,{}]
    if(this.chat.permission(id)==='plan')throw new HubError(409,'goal_plan','计划模式仅生成计划，请先切换权限再启动目标。')
    this.chat.db.prepare("UPDATE goals SET status='on',why=NULL,max_rounds=CASE WHEN rounds>=max_rounds THEN rounds+? ELSE max_rounds END WHERE thread_id=?").run(MAX,id)
    return this.next(id)
  }
}
