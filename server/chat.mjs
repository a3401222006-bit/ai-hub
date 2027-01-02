// 发话、排队、插话、停止、撤回。每轮启动一次原厂命令行，跑完就退。
import {words} from './lang.mjs'
import {loose,projectOf} from './place.mjs'
import {Approvals,modes,permissionFor,liveSwitch} from './approvals.mjs'
import {guess} from './suggest.mjs'
import {createHash} from 'node:crypto'
import {isSession} from './runners/claude.mjs'
import {Worktrees} from './worktrees.mjs'
import {Compares} from './compare.mjs'
import {Schedules} from './schedule.mjs'
import {Reviews,lastAnswer} from './review.mjs'
import {mask} from './mask.mjs'
import {busy,missing,ours,desktopTail} from './both.mjs'
import {Settings,roleOf,roleName,roleNames,needsRead,effectiveRole} from './settings.mjs'
import {card,repair,undoneText,rolePrefix,roleOff,roleKey,sinceFor} from './card.mjs'
import {validate,route,rules,relay} from './group.mjs'
import {auto,latestQuota,quotaPool} from './auto.mjs'
import {Goals} from './goals.mjs'
import {health} from './health.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os,{hostname} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {uid,tx,event,quotaInsert} from './db.mjs'
import {find,childEnv} from './cli.mjs'
import {readers,redeem} from './quota.mjs'
import {Snapshots,HubError,folderKey,repoName} from './snapshot.mjs'
import {Agents,BUILTIN,builtin,external} from './agents.mjs'

import {pictures,recover,cleanPictures} from './attach.mjs'
import {decisionText} from './decisions.mjs'
import {commandLists,local,refuse,slashName,squeeze,withCommand} from './commands.mjs'
import {DesktopSync,desktopApps,noApps} from './desktop.mjs'

const readsOnly=(provider,permission,role,def)=>permission==='read'||permission==='plan'&&provider!=='claude'||def?.readOnly||external(provider)&&needsRead(role,def)
const runners=Object.fromEntries(Object.entries(BUILTIN).map(([id,x])=>[id,x.runner]))
const SECRETISH=/(?<![\w-])(?:sk-|gh[pousr]_|github_pat_|AKIA|AIza|xox[a-z]-|eyJ|Bearer)/
const bad=m=>new HubError(400,'bad_request',m)
const encode=dir=>dir.replace(/[^a-zA-Z0-9]/g,'-') // Claude 给项目文件夹起名的办法

function check(b,dir){
  if(b.permission!==undefined&&!modes.includes(b.permission))throw bad('权限无效')
  b.images=pictures(dir,b.images)
  if(b.images.length&&b.text==null)b.text=''
  if(typeof b.text!=='string'||!b.text.trim()&&!b.images.length)throw bad('没有内容')
  if(b.goal===true&&!b.text.trim())throw bad('请先输入目标。')
  if(b.provider!==undefined&&!builtin(b.provider)&&!external(b.provider))throw bad('未找到该 AI')
  if(b.auto===true&&!external(b.provider))return
  if(b.model!=null&&!/^\w[\w.:[\]/@-]{0,79}$/.test(b.model))throw bad('模型名称无效')
  if(b.effort!=null&&!/^[a-z]{1,10}$/.test(b.effort))throw bad('思考强度无效')
}
const QUIET_MS=600000 // 这么久一点输出都没有，提醒用户看一眼
const START_MS=120000 // 命令行这么久还没准备好就算启动失败
const inside=(a,b)=>a===b||b.startsWith(a.endsWith(path.sep)?a:a+path.sep)
// 后续点名和接力只是转发，草稿只收回用户自己排的那一份。
const REPORT='【接力报告】\n{0} 的额度恢复了，用户下一句起换回 {0}。它没看到你替它答的这段。请写一份报告给它，让它能直接接着聊，不用再问用户。\n'+
  '只写你替它答的这段：用户要做什么、现在进行到哪；定下的结论和要求；用户答错、没弄懂或纠正过你的地方；你拿不准的；下一步该做什么。\n'+
  '题号、答案、数字、文件名照原样写。不超过 1500 字。不要用工具，不要改文件，不要接着做别的。\n【接力报告到此】\n\n'
const waitingWords=queue=>queue.filter(q=>!q.relay?.hidden).map(recover)
function missed(run,reason,queue=waitingWords(run.queue)){
  const dropped=run.dropped??[],waiting=[...(run.cleared??[]),...queue]
  const words=[...dropped,...waiting].map(mask)
  const note=[reason,dropped.length&&'有 '+dropped.length+' 条消息被后续打断取代，未发送',
    waiting.length&&'有 '+waiting.length+' 条排队中的消息未发送'].filter(Boolean).join('\n')
  return {words,error:mask(note||null),json:words.length?JSON.stringify(words):null}
}
// 没有自带计划模式、或自带的会另写文件等批准的，用一段话说清楚
const PLAN='【计划模式】\n这一轮只出计划：不改文件，也不运行终端命令，看文件用读文件的工具。先看清楚相关文件，再把完整计划直接写在回复里（不要另建文件）：要做的步骤、动哪些文件、做完怎么验、有什么风险。拿不准的先问。用户看过点头后才动手。\n【计划模式到此】\n\n'
export class Chat{
  constructor(db,{home,sourceHome,classify,cli={},runners:injected,agents,keys,check:agentCheck,now,minuteMs,treeBase,apps,appsMs}){ // injected：测试里换假的 runner
    Object.assign(this,{db,sourceHome,cli,runners:injected??runners,active:new Map(),suggestions:new Map(),guesser:guess,starts:new Set(),asking:new Set(),folders:new Set(),emit:()=>{}})
    this.home=home
    this.trees=new Worktrees({home,base:treeBase,chat:this})
    this.classify=classify
    this.attachDir=path.join(home,'attachments')
    this.agents=agents??new Agents(home,{keys,check:agentCheck})
    this.approvals=new Approvals((type,data)=>this.emit?.(type,data))
    this.agents.emit=(type,data)=>this.emit(type,data)
    this.loaded=new Map()
    this.settings=new Settings(home,this.agents)
    // 只有家目录是真的才碰真的桌面应用
    this.apps=apps??(!process.env.AI_HUB_SOURCE_HOME&&sourceHome&&path.resolve(sourceHome)===path.resolve(os.homedir())?desktopApps():noApps)
    this.desk=new DesktopSync(this,{every:appsMs})
    this.guessed=new Map()
    this.guesses=new Set()
    this.reviews=new Reviews(this)
    this.compares=new Compares(this,check)
    this.schedules=new Schedules(this,{now,minuteMs})
    this.goals=new Goals(this)
    const handoffs=db.prepare("SELECT key,value FROM meta WHERE key GLOB 'handoff:*'").all()
    if(handoffs.length)tx(db,()=>{
      for(const {key,value} of handoffs){
        const id=key.slice('handoff:'.length)
        const old=db.prepare('SELECT unsent FROM runs WHERE id=?').get(id)
        if(old)db.prepare('UPDATE runs SET unsent=? WHERE id=?').run(JSON.stringify([...JSON.parse(old.unsent??'[]'),...JSON.parse(value)]),id)
      }
      db.prepare("DELETE FROM meta WHERE key GLOB 'handoff:*'").run()
    })
    // 上次还没登记成一轮就退出了：补一条，让排着的话能领回
    const early=db.prepare("SELECT key,value FROM meta WHERE key GLOB 'waiting:*'").all()
    if(early.length)tx(db,()=>{
      for(const {key,value} of early){
        const w=JSON.parse(value)
        if(db.prepare('SELECT 1 FROM threads WHERE id=?').get(w.threadId))db.prepare("INSERT OR IGNORE INTO runs(id,thread_id,cwd,status,started_at,provider,unsent,sent) VALUES(?,?,?,'running',?,?,?,0)").run(key.slice(8),w.threadId,w.cwd,w.at,w.provider,JSON.stringify(w.words))
      }
      db.prepare("DELETE FROM meta WHERE key GLOB 'waiting:*'").run()
    })
    this.health=health(db,cli)
    this.snaps=new Snapshots(path.join(home,'snapshots'),sourceHome)
    db.prepare("UPDATE runs SET status='error',error='GluB 中途退出，本轮未完成',ended_at=? WHERE status='running'").run(Date.now())
  }
  listen(f,watched){
    this.emit=f
    this.quietTick=Date.now()
    this.quietTimer=setInterval(()=>this.checkQuiet(),30000).unref()
    this.agents.timer=setInterval(()=>this.agents.scan(),1500).unref()
    this.schedules.start()
    this.firstClean=setTimeout(()=>{
      this.clean()
      this.cleanTimer=setInterval(()=>this.clean(),86400000)
    },60000)
    if(Object.keys(this.cli).length)return // 测试里不查真额度
    // 有人开着界面才查，每 5 分钟一次
    const tick=()=>{if(watched()&&Date.now()-(this.quotaAt??0)>300000)this.quotas()}
    this.quotaTimer=setInterval(tick,5000)
  }
  // 十分钟一点输出都没有：只提醒，不替用户停，可能真是在跑很慢的命令
  checkQuiet(now=Date.now()){
    if(now-(this.quietTick??now)>120000)this.wokeAt=now // 电脑睡过一觉，睡着的时间不算
    this.quietTick=now
    for(const run of this.active.values()){
      if(run.approval)continue
      const last=Math.max(run.startedAt,run.proc?.at??now,run.approvalEnd??0) // 没有进程的（直连 API）自己有超时
      if(run.quietAt&&run.status==='running'&&last<=run.quietAt)continue // 提醒过了，睡醒也不再响一次
      const at=Math.max(last,this.wokeAt??0)
      const quiet=run.status==='running'&&now-at>=QUIET_MS?at:null
      if(quiet===(run.quietAt??null))continue
      run.quietAt=quiet
      this.push(run)
      this.emit('run',{threadId:run.o.job?.row.thread_id??run.threadId,quiet:quiet&&run.id})
    }
  }
  clean(){
    if(this.closing||this.cleaning)return this.cleaning
    const days=this.settings.values.snapshotDays
    const images=cleanPictures(this.attachDir,days,this.active,this.sending).catch(e=>console.error('图片清理未完成',e.message))
    const snapshots=this.snaps.clean(this.db,days,(key,name)=>{
      if(this.closing||[...this.folders].some(k=>repoName(k)===name))return
      try{
        this.cleaningRepo=name
        const unlock=key?this.lockKey(key):null
        return ()=>{unlock?.();this.cleaningRepo=null}
      }catch{this.cleaningRepo=null}
    }).catch(e=>console.error('快照清理未完成',e.message))
    this.cleaning=Promise.all([images,snapshots]).finally(()=>{this.cleaning=null})
    return this.cleaning
  }
  // 用一张 GPT 重置卡。必须指明哪一张：一张只能用一次，重试、两个窗口、两台电脑一起点都不会扣到别的卡
  async useReset(creditId,use=redeem){
    if(this.closing)throw new HubError(409,'conflict','GluB 正在关闭。')
    if(this.resetting)throw new HubError(409,'conflict','正在使用重置卡，请等待结果。')
    const last=this.resetTry // 上次没得到准信的那张；之后又查到过新的卡列表，就以列表为准
    if(last&&last.id!==creditId&&!(this.cardsAt>last.at))throw new HubError(409,'conflict','上一张重置卡的使用状态尚未确认，请先重试该卡，或待额度刷新后再试。')
    if(!last||last.id!==creditId){
      if(!this.resetCards?.list?.some(c=>c.id===creditId))throw new HubError(409,'no_card','此重置卡当前不可用，请关闭窗口后重新查看。')
      this.resetTry={id:creditId,key:uid()}
    }
    this.resetting=true
    let outcome
    try{
      try{outcome=await use(this.cmd('codex'),this.resetTry.key,creditId)}
      catch(e){
        this.resetTry.at=Date.now()
        if(/method not found|unknown variant/i.test(e.message)){this.resetTry=null;throw new HubError(409,'too_old','当前电脑上的 Codex 版本过旧，不支持使用重置卡，请先更新 Codex。')}
        throw new HubError(502,'unsure','未收到响应，无法确认是否使用成功。你可以重试，同一张卡不会重复扣除。')
      }
      if(!['reset','alreadyRedeemed','nothingToReset','noCredit'].includes(outcome)){this.resetTry.at=Date.now();throw new HubError(502,'unsure','无法识别 Codex 的返回结果，请前往官方页面确认重置卡是否仍可用。')}
      this.resetTry=null;this.resetDone=Date.now()
      const c=this.resetCards // 先从手里的列表划掉，刷新失败也不会还显示着
      if(outcome!=='nothingToReset'&&c?.list?.some(x=>x.id===creditId))this.resetCards={count:Math.max(0,c.count-1),list:c.list.filter(x=>x.id!==creditId)}
    }finally{this.resetting=false}
    this.emit('quota',{provider:'codex'})
    this.quotas(['codex'])
    return outcome
  }
  async quotas(ids=Object.keys(readers)){
    const all=ids.length>1
    if(all)this.quotaAt=Date.now()
    this.members()
    await Promise.all([this.agents.refreshBalances(all?null:ids).catch(e=>console.error('余额查询失败',e.message)),...ids.filter(id=>this.installed.includes(id)).map(async id=>{
      try{
        const started=Date.now(),rows=await readers[id](this.cmd(id)),now=Date.now()
        if(this.closing)return
        if(id==='codex'&&!this.resetting&&!(started<=this.resetDone)){ // 用卡之前就发出的查询，回来晚了也不能把用掉的卡写回来
          this.resetCards=rows.cards;this.cardsAt=started}
        if(rows.length){
          const quota=quotaInsert(this.db),batch=uid()
          const save=(pool,used,resets)=>quota.run(uid(),id,pool,used,resets,now,'live:'+batch+':'+pool)
          tx(this.db,()=>{
            for(const [pool,used,resets] of rows)save(pool,used,resets)
            // 查到了别的窗口，这次没返回的就记一条空值，免得再显示旧读数。
            for(const w of ['300m','10080m']){
              const pool=quotaPool(id,w)
              if(!rows.some(([p])=>p===pool))save(pool,null,null)
            }
          })
          ;(this.readAt??={})[id]=now // 数字没变时不写库，查询时间另记
        }
        this.emit('quota',{provider:id})
      }catch(e){console.error('额度查询失败',id,e.message)}
    })])
  }
  members(fresh=false){
    if(fresh||!this.installed||Date.now()-this.checkedAt>=10000){
      this.installed=Object.keys(BUILTIN).filter(id=>{
        try{this.cmd(id);return true}catch{return false}
      })
      this.checkedAt=Date.now()
    }
    const extra=this.agents.summary().filter(a=>a.ready).map(a=>a.id)
    const base=this.installed.length||extra.length?this.installed:Object.keys(BUILTIN)
    return [...base,...extra]
  }
  role(key){
    const role=roleOf(this.settings.values,key)
    const members=this.members().filter(id=>builtin(id)||!needsRead(key,role)||this.agents.get(id).canReadOnly)
    if(role&&!members.length)throw bad('没有通过只读检测的 AI。')
    return effectiveRole(role,members)
  }
  forRole(b,now){
    const key=b.role===undefined?now?.role:b.role
    if(key==null)return b
    const def=roleOf(this.settings.values,key)
    if(!def){
      if(key===now?.role)return {...b,role:null}
      throw bad('未找到该角色')
    }
    if(!def.provider){
      const provider=b.provider??now?.provider??this.members()[0]
      if(needsRead(key,def)&&external(provider))this.agents.ready(provider,true)
      return {...b,provider}
    }
    if(b.role===undefined)return b
    const role=this.role(key)
    if(role===def)return b
    return {...b,provider:role.provider,model:null,effort:null,auto:false}
  }
  cmd(id){
    const c=!builtin(id)?this.agents.ready(id).cmd:Object.hasOwn(this.cli,id)?this.cli[id]:find(id)
    if(!c)throw new HubError(409,'no_cli',BUILTIN[id].missing)
    return Object.defineProperty([...c],'home',{value:this.home})
  }
  // 现在由谁接话；换过 AI 的会话还挂着别家的原厂会话
  current(id){return this.db.prepare('SELECT v.*,t.updated_at,t.role,t.grp FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=?').get(id)}
  native(id){const n=this.current(id);return n?.state==='missing'?undefined:n}
  other(id,provider){return this.db.prepare("SELECT * FROM natives WHERE thread_id=? AND provider=? AND state!='missing' ORDER BY rowid DESC LIMIT 1").get(id,provider)}
  lock(cwd){
    const key=folderKey(cwd)
    if(this.cleaningRepo===repoName(key))throw new HubError(409,'folder_busy','正在清理这个文件夹的快照，稍后再试。')
    return this.lockKey(key)
  }
  lockKey(key){
    for(const k of this.folders)if(inside(k,key)||inside(key,k))
      throw new HubError(409,'folder_busy','该文件夹中还有其他会话正在运行，请等待其结束或先停止。')
    this.folders.add(key)
    return ()=>this.folders.delete(key)
  }
  available(cwd){
    if(this.trees?.treeOf(cwd)?.gone)throw new HubError(409,'tree_gone','该会话的独立副本已清理，可在原项目中新建会话继续聊天。')
    if(!cwd||!this.trees?.cleaning.size)return
    let k
    try{k=folderKey(cwd)}catch{return} // 文件夹不在，由后面的检查去说
    for(const p of this.trees.cleaning)if(inside(p,k)||inside(k,p))throw new HubError(409,'folder_busy','正在清理这个文件夹。')
  }
  dir(cwd){
    if(typeof cwd!=='string'||!path.isAbsolute(cwd))throw bad('文件夹须填写完整路径')
    let ok
    try{ok=fs.statSync(cwd).isDirectory()}catch{}
    if(!ok)throw bad('这个文件夹不存在：'+cwd)
    this.available(cwd)
    return path.resolve(cwd)
  }
  async cwdOf(n){
    let cwd=n.cwd
    if(n.provider==='claude'&&n.path&&cwd){ // 会话中途可能换过文件夹，接旧会话要回到最初那个
      const want=path.basename(path.dirname(n.path))
      let d=cwd
      while(encode(d)!==want&&path.dirname(d)!==d)d=path.dirname(d)
      if(encode(d)!==want)throw new HubError(409,'no_folder','未找到该会话的原文件夹，无法继续。')
      cwd=d
    }
    if(!cwd&&n.provider==='antigravity'){
      cwd=await BUILTIN.antigravity.runner.folderOf(this.cmd(n.provider),n.native_id,this.desktop(n),p=>{
        this.asking.add(p)
        p.exited.then(()=>this.asking.delete(p))
        if(this.closing)p.kill()
      })
      if(this.closing)throw new HubError(503,'closing','GluB 正在关闭')
      if(cwd)this.db.prepare('UPDATE natives SET cwd=? WHERE id=?').run(cwd,n.id)
    }
    if(!cwd)throw new HubError(409,'no_folder','无法确定该会话所属的文件夹，无法继续。')
    this.available(cwd)
    return this.dir(cwd)
  }
  gemini(...p){return path.join(this.sourceHome??os.homedir(),'.gemini',...p)}
  // path 要等导入才有；刚建的会话看它的记录落在哪个文件夹
  desktop(n){
    if(n.provider!=='antigravity')return false
    if(n.path)return /[\\/]\.gemini[\\/]antigravity[\\/]/.test(n.path)
    return !!n.native_id&&fs.existsSync(this.gemini('antigravity','brain',n.native_id))
  }
  // 我们上一轮之后别处写过，或从没在这里聊过
  wroteElsewhere(id,n){
    const last=this.db.prepare("SELECT max(ended_at) e FROM runs WHERE thread_id=? AND provider='antigravity' AND sent=1").get(id)?.e
    if(!last)return true
    const file=n.path??this.gemini('antigravity','brain',n.native_id,'.system_generated','logs','transcript_full.jsonl')
    return (fs.statSync(file,{throwIfNoEntry:false})?.mtimeMs??0)>last+5000
  }

  writable(id){
    if(this.compares?.hidden(id))throw new HubError(409,'read_only','请先在对比中选择此项，再继续对话。')
  }
  group(id,b){
    this.writable(id)
    const old=this.current(id)?.grp
    if(!old)throw bad('只能修改已有的群聊。')
    if(this.active.has(id)||this.sending?.has(id)||this.reviews.jobs.has(id)||this.reviews.waiting.has(id))
      throw new HubError(409,'group_busy','当前有 AI 正在回复，请等回复完成后再修改成员。')
    const grp=validate(this,b.grp??b,JSON.parse(old))
    if(JSON.stringify(grp)===old)return [200,{grp}]
    tx(this.db,()=>{
      this.db.prepare('UPDATE threads SET grp=? WHERE id=?').run(JSON.stringify(grp),id)
      this.db.prepare('UPDATE natives SET role_key=NULL WHERE thread_id=?').run(id)
      event(this.db,id)
    })
    this.emit('run',{threadId:id})
    return [200,{grp}]
  }
  // 只有后台能指定接力次数、去向和后续队列。
  turn(b){
    return b.grp?{grp:b.grp,to:b.to,relay:b.relay,tail:b.tail}:{}
  }
  async create(b,cwd=this.dir(b.cwd),parent=null){
    check(b,this.attachDir)
    b={...this.forRole(b),decisions:decisionText(this.db,b.decisions)}
    if(b.side!==undefined&&!(b.side===true&&parent&&b.grp==null))throw bad('请先打开一个会话，再开启侧边会话。')
    if(b.limit&&b.grp!=null)throw bad('此设备仅支持查看和只读对话。')
    if(b.goal===true&&(b.side||b.limit||b.grp!=null||(b.permission??this.settings.values.defaultPermission)==='plan'))throw bad('此处不支持目标模式。')
    if(b.grp!=null)b=route(this,validate(this,b.grp),b)
    if(!b.provider)throw bad('未选择 AI')
    if(!this.agents.known(b.provider))throw bad('未找到该 AI')
    const cmd=this.cmd(b.provider),threadId=uid(),now=Date.now()
    const plan=parent&&this.branchPlan(parent,b.provider,b.upto)
    if(parent&&b.version!=null&&b.version!==plan.version)throw new HubError(409,'moved','该消息位置已变更，请刷新后重新选择。')
    const before=parent&&!plan.forkFrom&&card(this.db,parent,{names:this.agents.names(),to:b.provider,upto:this.spot(parent,b.upto),branch:true})
    const options={threadId,side:b.side,permission:b.permission??this.settings.values.defaultPermission,provider:b.provider,cmd,role:b.role,card:before||null,forkFrom:plan?.forkFrom,...this.turn(b),...this.pick(b)}
    if(b.grp&&options.permission==='plan')options.permission='read'
    if(b.tree!=null&&typeof b.tree!=='boolean')throw bad('请选择是否使用独立副本。')
    const tree=b.tree===true&&!parent?await this.trees.create(cwd):null
    if(tree)cwd=tree.cwd
    const ordinary=!b.side&&b.grp==null // 只有普通的新会话放进桌面应用
    if(ordinary&&b.provider==='antigravity'&&this.settings.values.desktopSync&&fs.existsSync(this.gemini('antigravity')))options.desktop=true
    try{
      const register=this.register(threadId,{...b,permission:options.permission},cwd,now,'app',parent)
      const fresh=ordinary&&b.provider==='claude'?nativeId=>{register(nativeId);this.desk.mark(threadId)}:register
      const r=await this.start({...options,cwd,fresh})
      return [202,{threadId,runId:r.id}]
    }catch(e){
      if(tree&&!this.current(threadId))await this.trees.remove({...tree,fresh:true}).catch(()=>{})
      throw e
    }
  }
  // 另开会话：原会话不动，只能看的也行
  async branch(id,b){
    if(!b.provider&&!b.role&&!b.side)throw bad('未选择 AI')
    const n=this.current(id)
    if(!n)throw new HubError(404,'not_found','未找到该会话')
    this.spot(id,b.upto)
    const tree=this.trees.treeOf(n.cwd)
    return this.create({...b,permission:b.side?'read':b.permission??this.permission(id),provider:b.provider??n.provider},tree?.gone?tree.home:await this.cwdOf(n),id)
  }
  // 「从这里另开」认的是消息编号；顺序号会随重排变
  spot(id,item){
    if(item==null)return null
    const ord=this.db.prepare('SELECT ord FROM items WHERE id=? AND thread_id=?').get(item,id)?.ord
    if(ord==null)throw new HubError(409,'moved','该消息位置已变更，请刷新后重新选择。')
    return ord
  }
  // 能不能整段带走：只有 Claude 接 Claude、停在一轮回答的末尾、原文件逐行核对得上才行，否则带摘要
  branchPlan(id,provider,upto){
    const ord=this.spot(id,upto)
    const n=this.current(id)
    const summary=reason=>({reason,version:'summary:'+(upto??'')})
    if(provider!=='claude'||n?.provider!=='claude'||n.grp||this.db.prepare('SELECT count(*) c FROM natives WHERE thread_id=?').get(id).c!==1)return summary('provider')
    if(this.active.has(id)||this.sending?.has(id)||this.reviews.jobs.has(id)||this.reviews.waiting.has(id))return summary('busy')
    if(!isSession(n.native_id)||!n.path||n.state!=='active'||this.trees.treeOf(n.cwd)?.gone)return summary('source')
    const item=this.db.prepare('SELECT * FROM items WHERE thread_id=? AND (? IS NULL OR ord=?) ORDER BY ord DESC LIMIT 1').get(id,ord,ord)
    if(item?.native_ref!==n.id||item.kind!=='message'||item.author!=='claude'||item.raw_offset==null)return summary('boundary')
    try{
      const stat=fs.statSync(n.path)
      if(stat.size!==n.read_offset||stat.size>32*1024*1024)return summary('source')
      // 原厂日志只追加，按字节偏移和块编号双重核对。
      const data=fs.readFileSync(n.path)
      let at=0,uuid,last
      const seen=new Set()
      while(at<data.length){
        const end=data.indexOf(10,at)
        if(end<0)return summary('source')
        const row=JSON.parse(data.toString('utf8',at,end))
        if(row.type==='assistant'||row.type==='user'){
          if(row.sessionId!==n.native_id||row.isSidechain||!isSession(row.uuid)||seen.has(row.uuid))return summary('source')
          seen.add(row.uuid)
          last=row
        }
        if(at===item.raw_offset){
          const blocks=row.message?.content
          if(row.type!=='assistant'||row.message?.stop_reason!=='end_turn'||blocks?.at(-1)?.type!=='text'||
            item.native_key!==row.uuid+':'+(blocks.length-1)||blocks.some(b=>b.type==='tool_use'))return summary('boundary')
          uuid=row.uuid
        }
        if(row.isCompactSummary||row.subtype==='compact_boundary')return summary('source')
        at=end+1
      }
      if(!uuid||stat.mtimeMs!==fs.statSync(n.path).mtimeMs)return summary('source')
      if(last.type!=='assistant'||last.message.stop_reason!=='end_turn')return summary('busy')
      const version=createHash('sha256').update(n.id+':'+uuid+':'+stat.mtimeMs).update(data).digest('hex')
      return {version,forkFrom:{parent:n.native_id,uuid}}
    }catch{return summary('source')}
  }
  cardText(id,{provider,branch,upto}){
    if(!builtin(provider)&&!external(provider)||!this.current(id))return null
    const n=!branch&&this.other(id,provider)
    return card(this.db,id,{names:this.agents.names(),to:provider,since:n?sinceFor(this.db,id,n.id):0,upto:this.spot(id,upto),branch,
      roomy:!branch&&(!!this.full(this.current(id).provider)||this.standIn(id,this.current(id).provider)?.from===provider)})
  }
  // 换来的 AI：原厂会话挂在同一个会话下
  join(o){
    return nativeId=>{
      o.joined=uid()
      this.db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,cwd,adapter_version,state) VALUES(?,?,?,'app',?,?,?,0,'detached')")
        .run(o.joined,o.threadId,o.provider,nativeId,hostname(),o.cwd)
    }
  }
  register(threadId,b,cwd,now,origin='app',parent=null){
    return nativeId=>{
      tx(this.db,()=>{
        const ref=uid()
        const title=b.title||Array.from((b.text||'[图片]').replace(/\s+/g,' ').trim()).slice(0,40).join('')
        this.db.prepare('INSERT INTO threads(id,title,title_by_user,project,machine,created_at,updated_at,current_ref,parent_thread_id) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(threadId,title,b.title?1:0,projectOf(this.home,cwd),hostname(),now,now,ref,parent)
        this.db.prepare("INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,cwd,adapter_version,state) VALUES(?,?,?,?,?,?,?,0,'detached')")
          .run(ref,threadId,b.provider,origin,nativeId,hostname(),cwd)
        if(origin==='app')this.db.prepare('UPDATE threads SET permission=? WHERE id=?').run(b.permission??this.settings.values.defaultPermission,threadId)
        if(b.goal===true)this.goals.begin(threadId,b.text)
        if(b.side)this.db.prepare("UPDATE threads SET side=1 WHERE id=?").run(threadId)
        if(origin==='compare')this.db.prepare("UPDATE threads SET kind='compare' WHERE id=?").run(threadId)
        if(b.grp)this.db.prepare("UPDATE threads SET kind='group',grp=? WHERE id=?").run(JSON.stringify(b.grp),threadId)
        event(this.db,threadId)
      })
    }
  }
  pick(b){
    const automatic=b.auto===true&&!external(b.provider)
    return {text:b.text,images:b.images,...(typeof b.decisions==='string'&&b.decisions&&{decisions:b.decisions}),auto:automatic,pick:null,model:automatic?null:b.model||null,effort:automatic?null:b.effort||null,force:b.force===true,limit:b.limit,...b.goal===true&&{goal:true}}
  }

  async send(id,b){
    this.available(this.current(id)?.cwd)
    check(b,this.attachDir)
    if(b.provider!==undefined&&!this.agents.known(b.provider)&&b.provider!==this.current(id)?.provider)throw bad('未找到该 AI')
    b={...b,decisions:decisionText(this.db,b.decisions)}
    this.writable(id)
    const activeRun=this.active.get(id)
    if(activeRun?.o.readOnly)throw new HubError(409,'read_only',activeRun.o.scheduleId?'定时任务正在以只读模式运行，请等待其结束或先停止后再继续对话。':'复核会话仅支持查看。')
    const grp=this.current(id)?.grp
    if(grp&&b.limit)throw new HubError(403,'device_level','群聊仅支持在电脑端使用。')
    if(grp)b=route(this,JSON.parse(grp),b)
    else if(b.grp!=null)throw bad('普通会话不能改成群聊。')
    if(b.goal===true&&(b.limit||grp||this.sideOf(id)||this.permission(id)==='plan'))throw bad('此处不支持目标模式。')
    const mode=b.goal===true&&b.mode!=='interrupt'?'queue':b.mode??'steer'
    if(!['steer','queue','interrupt'].includes(mode))throw bad('未知的发送方式')
    this.sending??=new Map()
    const pending=this.sending.get(id)??new Set()
    refuse(b.provider??this.current(id)?.provider,b.text)
    if(mode==='steer'&&slashName(b.text)&&((b.provider??this.current(id)?.provider)!=='codex'||squeeze(b.text)))b={...b,mode:'queue'} // 命令要在一轮的开头才认
    const token={images:b.images}
    this.sending.set(id,pending)
    pending.add(token)
    const checkStop=()=>{
      if(token.cancel)throw new HubError(409,'stopped','已停止，该消息未发送。')
    }
    try{
      // 要赶在 user() 前面：它会把正在改文件的复核停掉
      if(b.limit&&this.reviews?.jobs.has(id))throw new HubError(409,'device_level','电脑端当前轮次允许修改文件，请等待其完成后再在此对话。')
      const back=this.returning?.get(id)
      if(back){await back;checkStop()} // 正在写接力报告：排到它后面，不然这句会发给要走的那家
      const w=this.reviews?.user(id)
      const from=this.current(id)?.provider
      const swapBack=!grp&&!this.active.has(id)&&b.provider&&b.provider!==from&&this.standIn(id,from)?.from===b.provider
      const send=async()=>{
        if(swapBack){await this.report(id,from,b.provider);checkStop()}
        return this.deliver(id,b,b.mode==='queue'?'queue':mode,checkStop)
      }
      const sent=w?this.reviews.after(id,w,send):send()
      if(swapBack){
        const over=sent.catch(()=>{}).then(()=>{if(this.returning.get(id)===over)this.returning.delete(id)})
        ;(this.returning??=new Map()).set(id,over) // 正在换回原来那家的那句话，发完为止
      }
      const r=await sent
      if(!grp)this.swapped(id,from,b)
      return r
    }finally{
      pending.delete(token)
      if(!pending.size)this.sending.delete(id)
    }
  }
  async deliver(id,b,mode,checkStop){
    checkStop()
    const run=this.active.get(id)
    if(run&&external(run.o.provider))this.cmd(run.o.provider)
    if(run&&b.limit&&run.o.permission!=='read')throw new HubError(409,'device_level','电脑端当前轮次允许修改文件，请等待其完成后再在此对话。')
    if(run){
      if(b.grp){
        // 多人点名的第一家可能也还排着，留下原话，把后面的转发撤销。
        run.queue=run.queue.filter(q=>!q.relay?.hidden)
        for(const q of run.queue)q.tail=null
        run.skipReview=true
        this.remember(run)
        if(mode==='steer'&&(b.to!==run.o.provider||b.relay.multi))mode='queue'
      }else if(b.role!=null&&b.role!==run.o.role&&!roleOf(this.settings.values,b.role))throw bad('未找到该角色')
      else if(b.provider&&b.provider!==run.o.provider||b.role!==undefined&&b.role!==run.o.role)
        throw new HubError(409,'switch_busy','请等本轮完成后（或先停止）再切换。')
      if(run.cancel&&!run.handle)throw new HubError(409,'stopping','上一条消息正在停止，请稍后再发送。')
      run.skipReview=true
      if(run.status==='finishing')return this.enqueue(run,b,mode==='interrupt') // 答完了、改动后快照还在存，话先排着，存完接着跑
      if(run.status==='starting'&&mode==='interrupt')return this.enqueue(run,b,true)
      if(run.status==='stopping'&&mode==='steer'||run.status==='starting')return this.enqueue(run,b)
      if(mode==='interrupt'){this.enqueue(run,b,true);this.halt(run);return [202,{runId:run.id,queued:true}]}
      if(run.o.role&&mode==='steer'){
        const def=roleOf(this.settings.values,run.o.role)
        if(!def||def.readOnly&&!run.roleReadOnly)mode='queue'
      }
      let steered=false
      if(mode==='steer'&&b.limit&&!run.o.limit)mode='queue' // 那一轮可能带着右侧栏工具
      if(mode==='steer'&&!liveSwitch(run.o.permission,b.limit??permissionFor(run.o.provider,this.permission(id))))mode='queue'
      if(mode==='steer'){
        // 已接收的插话仍要记下，停止只拦住没送到的那句。
        try{steered=await run.handle.steer((b.decisions||'')+b.text,b.images)}finally{if(!steered)checkStop()}
      }
      if(steered){
        if(b.images.length)(run.o.images??=[]).push(...b.images)
        if(run.o.relay?.hidden)run.o.relay.extra=[run.o.relay.extra,mask(b.text||'[图片]')].filter(Boolean).join('\n')
        run.o.text=(run.o.text||'[图片]')+'\n'+(b.text||'[图片]')
        this.db.prepare('UPDATE runs SET text=?,relay=? WHERE id=?').run(mask(run.o.text),run.o.relay?JSON.stringify(run.o.relay):null,run.id) // 当场记下，中途停了或退出也不丢
        run.live.push({kind:'user',steered:true,...run.o.provider==='claude'&&{read:false},...b.decisions&&{decisions:b.decisions},text:b.text||'[图片]'})
        run.block=null
        this.push(run)
        return [202,{runId:run.id,steered:true}]
      }
      if(this.active.get(id)===run)return this.enqueue(run,b)
    }
    const now=this.native(id)
    if(!now)throw new HubError(404,'not_found','未找到该会话，或其原文件已不存在。')
    const why=this.reason(now)
    if(why)throw new HubError(409,'read_only',why)
    b=this.forRole(b,now)
    const provider=b.provider??now.provider,swap=provider!==now.provider
    const n=swap?this.other(id,provider):now,cmd=this.cmd(provider) // 换来的那家以前没聊过就没有 n
    if(b.force!==true){
      const last=this.db.prepare('SELECT max(ended_at) e FROM runs WHERE thread_id=?').get(id).e??0
      if(n&&provider!=='codex'&&now.updated_at>Date.now()-(provider==='claude'?3600000:120000)&&now.updated_at>last+5000&&
        (provider!=='claude'||await busy(n.path)))
        throw new HubError(409,'recently_active',provider==='claude'?'该会话在别处还有一轮未完成。同时在两处对话可能导致记录错乱，请确认别处已停止后再继续。':'该会话在 2 分钟内曾在其他位置活跃。同时对话可能导致记录错乱，请确认另一处已停止后再继续。')
      // 查不出来按开着算
      if(n&&this.desktop(n)&&this.wroteElsewhere(id,n)&&await this.apps.open('antigravity')!==false)throw new HubError(409,'desktop_session','这是 Antigravity 桌面版的会话。请先关闭桌面版再继续，避免同时写入导致冲突。')
    }
    let cwd
    try{cwd=await this.cwdOf(n??now)}finally{checkStop()}
    const o={threadId:id,direct:true,provider,cwd,cmd,role:b.role===undefined?now.role:b.role,...this.turn(b),...this.pick({...b,provider})}
    if(swap)o.card=card(this.db,id,{names:this.agents.names(),to:provider,since:n?sinceFor(this.db,id,n.id):0,roomy:b.standIn===true||this.standIn(id,now.provider)?.from===provider})
    if(n)Object.assign(o,{nativeId:n.native_id,desktop:this.desktop(n)})
    else o.fresh=this.join(o)
    const r=await this.start(o)
    this.reviews?.took(id)
    return [202,{runId:r.id}]
  }
  enqueue(run,b,first){
    const item={id:uid(),direct:true,...this.pick({...b,provider:b.provider??run.o.provider}),...this.turn(b)}
    const queue=run.queue.slice(),dropped=run.dropped?.slice()??[]
    if(first){
      if(queue[0]?.jump)dropped.push(recover(queue.shift()))
      queue.unshift({...item,jump:true})
    }else queue.push(item)
    this.remember({...run,dropped},queue)
    run.queue=queue
    if(dropped.length)run.dropped=dropped
    if(first&&run.status==='starting')run.replaced=true
    this.push(run)
    return [202,{runId:run.id,queued:true}]
  }
  queue(id,body){
    const run=[...this.active.values()].find(r=>r.id===id)
    const index=run?.queue.findIndex(q=>q.id&&q.id===body?.id&&!q.relay?.hidden&&!q.reviewId&&!run.o.reviewId)
    if(!(index>=0))throw new HubError(409,'already_sent','该消息正在发送中')
    // 写库和换队列之间不能让出执行权，写失败时原队列还在。
    const item=run.queue[index],queue=run.queue.toSpliced(index,1)
    this.remember(run,queue)
    run.queue=queue
    if(item.jump)run.replaced=false
    this.pushNow(run)
    return [200,{text:item.text,...item.images?.length&&{attachments:item.images.map(p=>path.parse(p.path).name)}}]
  }
  // 后台意外退出时也能领回排队的话。只存遮盖后的用户原话，重开时不会自动启动。
  remember(run,queue=run.queue){
    const {o}=run
    if((o.grp||o.previous)&&!run.handle)queue=[o,...queue] // 接着跑的这句还没送到，也要能领回
    const pending=missed(run,null,waitingWords(queue))
    if(!run.saved){ // 还在选档、存快照，这一轮没登记：先记在上一轮名下，没有上一轮就单独记
      const put=(key,v)=>this.db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run(key,JSON.stringify(v))
      if(o.previous?.words)put('handoff:'+o.previous.id,pending.words)
      else if(o.previous)this.db.prepare('UPDATE runs SET unsent=? WHERE id=?').run(pending.json,o.previous.id)
      else if(pending.json)put('waiting:'+run.id,{threadId:o.threadId,cwd:o.cwd,provider:o.provider,at:run.startedAt,words:pending.words})
      else this.forget(run)
      return
    }
    this.db.prepare('UPDATE runs SET unsent=? WHERE id=?').run(pending.json,run.id)
  }
  forget(run){this.db.prepare('DELETE FROM meta WHERE key=?').run('waiting:'+run.id)}
  // 额度用完了就返回什么时候恢复；两个窗口都满了，要等晚的那个
  full(provider){
    const q=['300m','10080m'].map(w=>latestQuota(this.db,provider,w)).filter(q=>q?.used_pct>=99&&q.resets_at>Date.now()).map(q=>q.resets_at)
    return q.length?Math.max(...q):0
  }
  // 谁在替谁、到几点。换回原来那家后就不算了
  standIn(id,provider){
    const v=this.db.prepare('SELECT value FROM meta WHERE key=?').get('standin:'+id)?.value,s=v&&JSON.parse(v)
    return s&&s.from!==provider?s:null
  }
  // 换回原来那家之前，先让替它的那家写一份接力报告。写不成就算了，照样带原文过去
  async report(id,by,to){
    const {at}=this.db.prepare('SELECT max(started_at) at FROM runs WHERE thread_id=? AND provider=? AND sent=1').get(id,to)
    const {n}=this.db.prepare('SELECT count(*) n FROM runs WHERE thread_id=? AND provider=? AND sent=1 AND started_at>?').get(id,by,at??0)
    if(n<2||this.full(by))return // 只问过一句，原文就够了
    const last=this.db.prepare('SELECT model,effort FROM runs WHERE thread_id=? AND provider=? ORDER BY started_at DESC,rowid DESC LIMIT 1').get(id,by)
    const name=this.agents.names()[to]??to
    try{
      const [,{runId}]=await this.deliver(id,{text:REPORT.replaceAll('{0}',name)+words(this.settings.values.language).t('写一份接力报告。'),images:[],decisions:'',limit:'read',model:last?.model,effort:last?.effort},'queue',()=>{})
      for(const end=Date.now()+120000;this.active.get(id)?.id===runId;await new Promise(r=>setTimeout(r,100).unref?.()))
        if(Date.now()>end){this.halt(this.active.get(id));break}
      for(let i=0;i<100&&this.active.has(id);i++)await new Promise(r=>setTimeout(r,100))
    }catch(e){console.error('stand-in report: '+(e.code??e.message))}
  }
  // 换回原来那家时记录先留着（standIn 自己会当它不算）：那家万一没答成、退回代答的，还能再换
  swapped(id,from,b){
    const until=b.standIn===true&&b.provider&&b.provider!==from&&this.full(from)
    if(until)this.db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run('standin:'+id,JSON.stringify({from,until}))
    else if(b.standIn===false||b.provider&&b.provider!==from&&this.standIn(id,from)?.from!==b.provider)this.db.prepare('DELETE FROM meta WHERE key=?').run('standin:'+id)
  }
  reason(n){return ['app','scheduled'].includes(n.origin)?null:'这是委派任务或子 Agent的会话，仅支持查看。'}

  // 返回时：快照已存好、命令行已启动、会话编号已知
  start(o,queue=[]){
    const p=this.launch(o,queue)
    this.starts.add(p)
    p.catch(()=>{}).then(()=>this.starts.delete(p))
    return p
  }
  async runner(id){
    if(builtin(id))return this.runners[id]
    const {agent}=this.agents.ready(id),kind=agent.kind
    let runner=this.runners[id]??this.runners[kind]??this.loaded.get(kind)
    if(!runner){
      runner=await import('./runners/'+kind+'.mjs')
      this.loaded.set(kind,runner)
    }
    this.byProvider??=new Map()
    this.byProvider.set(id,runner)
    return runner
  }
  connection(id,readOnly){
    if(this.closing)throw new HubError(503,'closing','GluB 正在关闭')
    return this.agents.ready(id,readOnly)
  }
  sideOf(id){return this.db.prepare('SELECT side FROM threads WHERE id=?').get(id)?.side===1}
  permission(id){
    const t=this.db.prepare('SELECT permission,side,grp FROM threads WHERE id=?').get(id)
    return t?.side||t?.grp&&t.permission==='plan'?'read':t?.permission??'ask'
  }
  async launch(o,queue){
    if(o.direct||o.grp&&o.chained)o.permission=o.limit??this.permission(o.threadId)
    if(o.compare||o.scheduleId||o.reviewId||o.job||o.help)o.permission=o.reviewId&&!o.readOnly?this.permission(o.threadId):undefined // 意见发回来那轮照会话自己的权限走
    // 侧边会话只问不改：一直只读，也就不用等文件夹空出来
    const side=o.side||this.sideOf(o.threadId)
    if(side)o.limit=o.permission='read'
    o.permission=permissionFor(o.provider,o.permission)
    if(this.closing)throw new HubError(503,'closing','GluB 正在关闭')
    refuse(o.provider,o.text)
    if(this.active.has(o.threadId))throw new HubError(409,'thread_busy','该会话刚刚开始运行，请稍后再发送。')
    if(!roleOf(this.settings.values,o.role))o.role=null
    if(external(o.provider)){
      o.auto=false
      o.cmd=this.agents.ready(o.provider).cmd
    }
    this.available(o.cwd)
    const unlock=o.compare||side||(o.scheduleId&&o.readOnly)?()=>{}:this.lock(o.cwd),P=s=>this.db.prepare(s)
    const run={id:uid(),threadId:o.threadId,o,startedAt:Date.now(),status:'starting',live:[{kind:'user',text:o.text||'[图片]'}],queue,block:null,quit:new AbortController()}
    if(o.tail?.length){
      o.relay.first=run.id
      for(const q of o.tail)q.relay.first=run.id
      queue.unshift(...o.tail)
    }
    if(o.relay?.hidden)run.live=[]
    this.active.set(o.threadId,run)
    this.cancelGuesses(o.threadId)
    let saved=false,timer,slow=false
    const onProc=p=>{
      run.proc=p
      run.exited=false
      p.exited?.then(()=>{
        if(run.proc!==p)return
        run.exited=true
        if(run.approval)this.approvals.end(run)
      })
      if(run.cancel)p.kill()
      clearTimeout(timer)
      if(run.status==='starting')timer=setTimeout(()=>{slow=true;p.kill()},START_MS) // 常驻进程中途死了会重开再叫一次，已经在答就不计时
    }
    let priorGoal,changedGoal=false
    const save=()=>{
      if(!o.grp&&!o.previous)return insert()
      tx(this.db,()=>{
        insert()
        if(o.previous){
          if(o.previous.words)this.db.prepare('DELETE FROM meta WHERE key=?').run('handoff:'+o.previous.id)
          else this.db.prepare('UPDATE runs SET unsent=NULL WHERE id=?').run(o.previous.id)
        }
      })
    }
    const insert=()=>{
      P('INSERT INTO runs(id,thread_id,cwd,status,model,effort,before_ref,started_at,pick,text,review_id,review_round,provider,role,relay,sent) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)').run(run.id,o.threadId,o.cwd,'running',o.model,o.effort,run.before??null,run.startedAt,o.pick&&JSON.stringify(o.pick),mask(o.text||'[图片]'),o.reviewId??null,o.round??null,o.provider,o.role,o.relay?JSON.stringify(o.relay):null)
      saved=run.saved=true
      this.forget(run)
      if(run.goal)this.goals.round(o.threadId)
      this.remember(run)
    }
    const live={
      begin:()=>{run.block=null},
      ask:()=>{
        const waiting=run.live.filter(b=>b.read===false)
        if(waiting.length){for(const b of waiting)b.read=true;this.push(run)}
      },
      text:(t,key)=>{
        const fresh=!run.block||key!==run.key
        if(fresh){run.block={kind:'text',text:''};run.key=key;run.live.push(run.block)}
        run.block.text+=t
        if(fresh)this.pushNow(run) // 新的一段：整份发一次，首个字马上出来
        else this.delta(run) // 接着长的一段：只发新增的字
      },
      tool:(name,text)=>{run.block=null;run.live.push({kind:'tool',text:text?name+'：'+text:name});this.push(run)}
    }
    try{
      if(o.direct&&(o.goal||!o.limit&&this.goals.row(o.threadId)?.status==='ask')){
        priorGoal=this.goals.row(o.threadId)
        changedGoal=true
        if(o.goal)this.goals.begin(o.threadId,o.text)
        else this.goals.set(o.threadId,'on')
      }
      run.goal=this.goals.brief(o)
      if(o.grp&&(o.chained||!o.fresh))save()
      this.emit('run',{threadId:o.threadId});this.push(run)
      const role=o.role&&this.role(o.role)
      const planning=o.permission==='plan' // Claude 用自带的计划模式，别家都按只读跑
      let readOnly=o.readOnly||readsOnly(o.provider,o.permission,o.role,role)
      run.roleReadOnly=!!readOnly
      if(!o.auto)run.warm=this.warmUp(o,o.model,o.effort,readOnly,run.quit.signal) // 自动选档要等选完才知道模型；手选的现在就能备
      // 选档、发送前快照、备命令行并行。快照必须在命令行动文件之前存好（撤回靠它），下面 await 完才往下走
      const picking=o.auto?auto(this,o).then(p=>{Object.assign(o,p);run.warm=this.warmUp(o,p.model,p.effort,readOnly,run.quit.signal);this.push(run)}):null
      const taking=o.compare||side||(o.scheduleId&&o.readOnly)?null:this.snaps.take(o.cwd).then(ref=>{run.before=ref},e=>{if(!o.force||e.code!=='no_snapshot')throw e})
      const [pk,tk]=await Promise.allSettled([picking,taking])
      for(const x of [pk,tk])if(x.status==='rejected')throw x.reason
      if(run.cancel)await Promise.race([run.warm,new Promise(r=>setTimeout(r,3000))]) // 等预热的进程退干净，再说「已停止」
      if(run.cancel)throw new HubError(409,'stopped','已停止')
      let runner=this.runners[o.provider]
      if(external(o.provider)){
        runner=await this.runner(o.provider)
        if(run.cancel)throw new HubError(409,'stopped','已停止')
      }
      // 等快照、选档时角色可能刚被改成只读：只收紧，不放宽
      if(!readOnly&&o.role&&roleOf(this.settings.values,o.role)?.readOnly){
        if(external(o.provider))this.agents.ready(o.provider,true)
        run.roleReadOnly=readOnly=true
      }
      if(external(o.provider)){
        Object.assign(o,this.connection(o.provider,readOnly))
      }
      if(!o.fresh&&!saved)save()
      else if(saved)P('UPDATE runs SET model=?,effort=?,before_ref=?,pick=? WHERE id=?').run(o.model,o.effort,run.before??null,o.pick&&JSON.stringify(o.pick),run.id)
      const native=o.nativeId&&this.other(o.threadId,o.provider)
      const had=!o.grp&&o.prior?o.prior.back.key:native?.role_key
      if(native?.path){
        o.nativePath=native.path
        if(o.provider==='claude'&&!o.card&&!o.reviewId)o.repair=async()=>{
          const runs=P(`SELECT text,answer,started_at,ended_at FROM runs WHERE thread_id=? AND provider='claude'
            AND sent=1 AND review_id IS NULL AND started_at>=? AND coalesce(json_extract(relay,'$.hidden'),0)=0
            ORDER BY started_at DESC,rowid DESC LIMIT 20`)
            .all(o.threadId,Date.now()-7*86400000)
          return repair(await missing(native.path,runs))
        }
      }
      // Gemini 在只读模式下爱写「实施计划」等人确认（2026-12-27 实测），要说明白；选中后接着聊时会撤掉这段
      const prompt=o.compare&&o.provider==='antigravity'?'这次只是问答：不要写实施计划，不要生成文档，也不要等确认，直接在回复里把完整答案写出来。这里不能运行终端命令、不能改文件，要看文件就用读文件工具。':(role?.prompt.trim()??'')+(role?.readOnly&&o.provider==='antigravity'?'\n这里不能运行终端命令，要看文件就用读文件工具。':'') // 它一碰命令被拒，整轮就白跑
      const name=o.grp?'群规':o.compare?'同题对比':roleName(this.settings.values,o.role)??'普通'
      run.canAsk=!run.goal&&!o.limit&&!o.compare&&!o.grp&&!o.scheduleId&&this.settings.values.delegate&&!o.reviewId&&this.members().length>1
      const hint=run.canAsk?'只有真需要第二意见时，才在最后一个非空行写【请帮忙：'+roleName(this.settings.values,'advise')+'】一句问题。可请'+Object.values(roleNames(this.settings.values)).slice(0,12).join('、')+'，一次只问一个问题，每句用户消息最多请一次。':''
      const instructions=[prompt,hint,o.grp&&rules(o.grp,this.agents.names())].filter(Boolean).join('\n\n')
      // 发回和复核修改沿用原会话的说明，免得下次用户说话又发一遍。
      const hash=(role||instructions)&&roleKey({name,prompt:instructions})
      const slash=!o.reviewId&&!o.grp&&!!slashName(o.text)&&await this.commands.has(o.provider,o.cwd,o.text),plain=slash&&local(o.text)
      if(run.cancel)throw new HubError(409,'stopped','已停止') // 查命令最多要等 8 秒，这当口点了停止就别再交给 AI
      const key=o.reviewId&&o.nativeId||plain?had||null:run.canAsk?'help:'+hash:hash||null
      const off=!run.canAsk&&!o.reviewId&&had?.startsWith('help:')?'之前互相请教的说明不再适用。\n':''
      const intro=key===(had||null)?'':key?rolePrefix(name,off+instructions):roleOff()
      const undone=!plain&&(o.nativeId||o.card)?undoneText(this.db,o.threadId,o.provider):''
      if(undone)run.told='undone:'+o.threadId+':'+o.provider
      if(o.provider==='claude'&&o.nativePath){
        try{run.tail={offset:fs.statSync(o.nativePath).size}}catch{}
      }
      const approve=!readOnly&&['ask','plan','auto'].includes(o.permission)?data=>!run.stopped&&!run.closed&&!run.cancel&&o.permission!=='plan'&&!o.reviewId&&this.permission(o.threadId)==='full'?'allow':this.approvals.ask(run,data):undefined // 半路放开成完全权限，马上就不再问
      const panel=this.panelFor(o)
      const before=intro+(o.card??'')+undone+(o.decisions??'')+(o.scheduleIntro??'')+(planning&&!['claude','codex'].includes(o.provider)?PLAN:'')+run.goal
      run.handle=await runner.run({...o,approve,panel,slash,text:slash?withCommand(o.text,before):before+o.text,readOnly,live,onProc,onNative:id=>{if(o.provider==='claude')run.sessionId=id;o.fresh(id);if(!saved)save()},
        ...this.canSuggest(o)&&{suggest:true,onSuggest:t=>this.suggested(o.threadId,run.id,t)}})
      tx(this.db,()=>{
        this.remember(run)
        if(run.told&&!run.handle.desktop)P('INSERT OR REPLACE INTO meta VALUES(?,?)').run(run.told,String(run.startedAt)) // 一个字没答就被打断，也算说过了。桌面版可能还没取走，不算：宁可多说一遍
        if(o.grp){o.relay.given=true;P('UPDATE runs SET relay=? WHERE id=?').run(JSON.stringify(o.relay),run.id)} // 真送到了，没答完也要让别家知道说过这句
        if(!o.scheduleId&&!o.reviewId&&!o.compare)P("UPDATE natives SET origin='app' WHERE thread_id=? AND origin='scheduled'").run(o.threadId)
        const id=this.other(o.threadId,o.provider)?.id
        if(!id)return
        o.back=o.prior?.back??{...P('SELECT current_ref ref,role FROM threads WHERE id=?').get(o.threadId),id,key:had||null}
        P('UPDATE natives SET role_key=? WHERE id=?').run(key,id)
        P('UPDATE threads SET current_ref=?,role=? WHERE id=?').run(id,o.role,o.threadId)
        event(this.db,o.threadId)
      })
    }catch(err){
      this.approvals.end(run)
      const e=run.cancel?new HubError(409,'stopped','已停止'):slow?new Error('等待超过 2 分钟仍未就绪'):err
      if(run.proc){run.proc.kill();await Promise.race([run.proc.exited,new Promise(r=>setTimeout(r,5000).unref())])} // 退干净了再放开文件夹
      const given=!!run.handle,rest=waitingWords(run.queue) // 有 handle 就是已经送到了，只是登记没成，不能叫人重发
      const own=saved&&o.chained&&!given?waitingWords([o]):[]
      const lost=missed(run,e.message,[...own,...rest]) // 排队接着跑的这句没人在等回音，它自己没发成也要能找回
      if(changedGoal&&!given&&!run.cancel)this.goals.put(o.threadId,priorGoal)
      else if(run.goal)this.goals.pause(o.threadId,run.cancel?'stopped':'error')
      this.active.delete(o.threadId);unlock() // 先放开，后面写库就算出错也不会一直锁着
      if(!saved)try{this.forget(run)}catch{}
      let kept=false // 记下了才算数，没记下就交给等着的人（网页或上一轮）
      if(saved)try{P("UPDATE runs SET status=?,error=?,unsent=?,ended_at=?,sent=? WHERE id=?").run(run.cancel?'interrupted':'error',lost.error,lost.json,Date.now(),+given,run.id);kept=true}catch(x){console.error('未能保存启动失败记录 '+(x.code??''))}
      if(o.joined&&!given)try{P('DELETE FROM natives WHERE id=? AND NOT EXISTS(SELECT 1 FROM items WHERE native_ref=natives.id) AND NOT EXISTS(SELECT 1 FROM turns WHERE native_ref=natives.id)').run(o.joined)}catch{}
      this.emit('live',{threadId:o.threadId,active:null});this.emit('run',{threadId:o.threadId,ended:!o.compare&&kept&&!run.cancel&&run.id})
      const failure=e.status?e:new HubError(502,'start_failed',given?'该消息已发送给 '+(this.agents.names()[o.provider]??o.provider)+'，但 GluB 保存失败。请暂勿重发，稍后刷新查看：'+e.message:(this.agents.names()[o.provider]??o.provider)+' 启动失败：'+e.message)
      failure.saved=kept;failure.given=given
      if(!kept)failure.unsent=missed(run,null,rest).words
      throw failure
    }finally{clearTimeout(timer)}
    run.status='running'
    if(run.cancel||run.replaced||this.closing)this.halt(run)
    this.push(run)
    run.finished=this.finish(run,unlock).catch(e=>{ // 收尾时写库失败（比如磁盘满）：放开会话和文件夹，不能让整个后台退出
      if(this.active.get(run.threadId)===run){this.active.delete(run.threadId);unlock()}
      const lost=missed(run,'本轮结果保存失败：'+(e?.code??e?.message??e))
      try{this.db.prepare("UPDATE runs SET status=CASE status WHEN 'running' THEN 'error' ELSE status END,error=?,unsent=?,ended_at=?,sent=? WHERE id=?").run(lost.error,lost.json,Date.now(),+!!run.said,run.id)}catch{}
      if(!run.said&&run.o.back)try{this.back({...run.o,joined:run.o.joined??run.o.prior?.joined})}catch{}
      console.error('本轮结果保存失败 '+(e?.code??'')) // 日志里不放对话内容
      this.emit('live',{threadId:run.threadId,active:null});this.emit('run',{threadId:run.threadId,ended:!run.o.compare&&!run.stopped&&run.id})
      if(run.o.compare)this.compares.ended(run.o.compare)
    })
    return run
  }
  async finish(run,unlock){
    const {o}=run
    let r
    try{r=await run.handle.done}catch(e){r={status:'error',error:e.message}}
    this.approvals.end(run)
    const said=run.said=r.sent??(r.status==='done'||run.live.some(b=>b.kind!=='user'))
    // 答完了：先告诉界面 status='finishing'（答案都在了，可以当完成显示），不等改动后快照。
    // active 仍在、文件夹仍锁着，直到快照存完；这期间发来的话一律排队。「能否撤回」和改动清单也要等快照存完才写
    if(r.status==='error'){
      run.cleared=[...run.cleared??[],...waitingWords(run.queue)]
      run.queue=[]
    }
    run.status='finishing'
    clearTimeout(run.timer);run.timer=null;clearTimeout(run.dtimer);run.dtimer=null
    this.emitLive(run)
    let after=null,files=[],note=r.error
    if(run.before)try{after=await this.snaps.take(o.cwd);files=await this.snaps.diff(o.cwd,run.before,after)}
      catch(e){after=null;note=[note,'修改后的快照保存失败，本轮操作无法撤回：'+e.message].filter(Boolean).join('\n')}
    const answer=o.compare?mask(run.live.filter(b=>b.kind==='text').map(b=>b.text).join('\n\n')):lastAnswer(run.live)
    if(o.grp&&!this.closing&&!run.stopped&&!run.skipReview&&!run.queue.length&&r.status==='done'){
      const why=relay(this,run,answer)
      if(why)note=[note,why].filter(Boolean).join('\n')
    }
    const initial=missed(run,note,[])
    // 新一轮登记成功之前，重开后台仍能从这一轮找回原话。
    const holding=run.queue.length?missed(run,note).json:initial.json
    // 已退回的话可以单独被领取，不能让领取接口顺带把正在接力的话也拿走。
    const split=initial.json&&run.queue.length
    const status=run.stopped&&!run.handle.desktop?'interrupted':r.status
    const persist=()=>this.db.prepare('UPDATE runs SET status=?,error=?,after_ref=?,changed_files=?,ended_at=?,text=?,answer=?,sent=?,unsent=?,relay=? WHERE id=?').run(status,initial.error,after,JSON.stringify(files),Date.now(),mask(o.text||'[图片]'),answer,+said,split?initial.json:holding,o.relay?JSON.stringify(o.relay):null,run.id)
    if(split)tx(this.db,()=>{
      persist()
      this.db.prepare('INSERT INTO meta VALUES(?,?)').run('handoff:'+run.id,JSON.stringify(waitingWords(run.queue).map(mask)))
    })
    else persist()
    if(run.told&&!said&&(r.status==='error'||r.sent===false))this.db.prepare('DELETE FROM meta WHERE key=?').run(run.told) // 其实没送到，下一句再说
    if(!said&&o.back&&(o.grp||r.status==='error'||!run.queue.length))this.back({...o,joined:o.joined??o.prior?.joined})
    if(o.readOnly&&o.job)this.reviews.changed(run,after,files)
    const more=this.goals.after(run,status,answer)
    if(more)run.skipReview=true // 复核留到最后一轮
    unlock()
    this.active.delete(run.threadId)
    this.desk?.ended(o,status)
    if(o.compare)this.compares.ended(o.compare)
    else if(!o.scheduleId)this.reviews?.finished(run,r,files)
    clearTimeout(run.timer);run.timer=null
    this.emit('live',{threadId:run.threadId,active:null})
    this.emit('run',{threadId:run.threadId,ended:!run.o.compare&&!run.stopped&&!more&&!run.queue.length&&run.id})
    if(more)return void this.goals.next(run.threadId).catch(()=>{})
    if(this.quotaTimer)this.quotas([o.provider])
    const [next,...rest]=run.queue // 先不取出：下面要是写库失败，兜底那里还找得到
    if(!next)return
    const prior=!o.grp&&!said&&o.back?{threadId:o.threadId,joined:o.joined??o.prior?.joined,back:o.back}:null // 前一句没送到，接着的这句也不成就一起退回
    const lost=(why,remaining=waitingWords(rest),given)=>{
      this.goals.pause(run.threadId,'error')
      if(prior&&r.status!=='error'&&!given)this.back(prior)
      if(!this.db.prepare('SELECT unsent FROM runs WHERE id=?').get(run.id)?.unsent)run.dropped=run.cleared=null // 等接力的工夫已经被领走了，别再记一遍
      const pending=missed(run,[note,why].filter(Boolean).join('\n'),[...given?[]:waitingWords([next]),...remaining])
      const restore=()=>this.db.prepare('UPDATE runs SET error=?,unsent=? WHERE id=?').run(pending.error,pending.json,run.id)
      if(split)tx(this.db,()=>{
        restore()
        this.db.prepare('DELETE FROM meta WHERE key=?').run('handoff:'+run.id)
      })
      else restore()
      this.emit('run',{threadId:run.threadId,ended:!run.o.compare&&!run.stopped&&run.id})
    }
    // 出错就不接着跑排队的话，免得一连串失败；打断后要接着跑
    if(this.closing||o.grp&&r.status!=='done'&&!run.stopped)return lost()
    const n=this.native(run.threadId)
    if(!n)return lost('会话文件不存在')
    run.queue=[]
    const resume=()=>{
      if(!o.grp)return this.start({threadId:o.threadId,provider:o.provider,cwd:o.cwd,cmd:o.cmd,chained:true,previous:{id:run.id,words:initial.json},role:o.role,card:said?null:o.card,prior,nativeId:n.native_id,desktop:this.desktop(n),...next},rest)
      const provider=next.to,target=this.other(o.threadId,provider)
      const turn={threadId:o.threadId,provider,cwd:o.cwd,cmd:this.cmd(provider),chained:true,grp:o.grp,previous:{id:run.id,words:initial.json},...next}
      if(provider!==n.provider||!said)turn.card=card(this.db,o.threadId,{names:this.agents.names(),to:provider,since:target?sinceFor(this.db,o.threadId,target.id):0,repeat:next.relay.first})
      if(target)Object.assign(turn,{nativeId:target.native_id,desktop:this.desktop(target)})
      else turn.fresh=this.join(turn)
      return this.start(turn,rest)
    }
    let started
    try{started=resume()}catch(e){return lost(e.message)}
    const going=started.catch(e=>{
      if(!e.saved)return lost(e.message,e.unsent,e.given)
      if(prior&&!e.given){this.back(prior);this.emit('run',{threadId:run.threadId})} // 那一轮自己记下了错误，这里只管退回原来的 AI
    }).catch(e=>console.error('未发送消息保存失败 '+(e?.code??''))).then(()=>this.starts.delete(going))
    this.starts.add(going) // 关后台时也等这几笔写完
  }
  // 没答上来就不算换成，退回原来那家；原厂要是其实记下了，导入时会把它找回来
  back({threadId,joined,back:{ref,role,id,key}}){
    const P=s=>this.db.prepare(s)
    tx(this.db,()=>{
      P('UPDATE natives SET role_key=? WHERE id=?').run(key,id)
      P('UPDATE threads SET current_ref=?,role=? WHERE id=?').run(ref,role,threadId)
      if(joined&&ref!==joined)P("UPDATE natives SET state='missing' WHERE id=? AND state='detached'").run(joined)
      event(this.db,threadId)
    })
  }
  halt(run){
    this.approvals.end(run)
    run.stopped=true
    if(run.status==='finishing')return // 已经答完，只剩存快照，没什么可停的
    run.status='stopping'
    if(run.handle)run.handle.stop()
    else{run.cancel=true;run.quit.abort();run.proc?.kill()}
    this.push(run)
  }
  hurry(id){
    const run=this.active.get(id),waiting=run?.live.some(b=>b.read===false)
    return [200,{done:!!(waiting&&run.status==='running'&&run.handle?.hurry?.())}]
  }
  goal(id,b){return this.goals.request(id,b)}
  async stop(id){
    this.goals.pause(id,'stopped')
    for(const token of this.sending?.get(id)??[])token.cancel=true
    this.reviews.stop(id)
    const run=this.active.get(id)
    if(run&&!run.o.reviewId){
      (run.cleared??=[]).push(...waitingWords(run.queue.splice(0)))
      this.remember(run)
      this.halt(run)
    } // 答完存快照时 halt 只记一笔，不改状态
    return [200,{}]
  }
  async checkDesktop(file){
    for(const run of this.active.values()){
      const o=run.o
      if(o.provider!=='claude'||run.elsewhere||run.handle?.desktop||run.status==='finishing')continue
      const session=run.sessionId??o.nativeId
      if(!session||path.basename(file)!==session+'.jsonl')continue
      const tail=run.tail??={offset:0}
      if(tail.reading){tail.again=true;continue}
      tail.reading=true
      try{
        do{
          tail.again=false
          if(await desktopTail(o.nativePath||file,tail,run.startedAt)){
            if(this.active.get(run.threadId)!==run||run.status==='finishing')break
            run.elsewhere=true
            this.pushNow(run)
            break
          }
        }while(tail.again&&this.active.get(run.threadId)===run)
      }catch{}finally{tail.reading=false}
    }
  }
  shape(run){return {waitingApproval:!!run.approval,permission:run.o.permission,...run.elsewhere&&{elsewhere:true},provider:run.o.provider,role:run.o.role,runId:run.id,startedAt:run.startedAt,status:run.status,model:run.o.model,effort:run.o.effort,pick:run.o.pick,auto:!!run.o.auto,...run.quietAt&&{quietAt:run.quietAt},...(run.o.decisions&&{decisions:run.o.decisions}),live:this.shown(run),relay:run.o.relay,queued:run.queue.filter(q=>!q.relay?.hidden).map(q=>({id:q.id,text:q.text||'[图片]',editable:!q.reviewId&&!run.o.reviewId}))}}
  // 记下客户端手里有的是什么（遮盖后的字），之后的 delta 才接得上
  mark(run){const b=run.block,l=run.live;run.sent=b&&l[l.length-1]===b?{i:l.length-1,m:mask(b.text.slice(0,this.safe(run,b.text)))}:null}
  shown(run){
    const l=run.live,b=l[l.length-1]
    return b&&b===run.block?[...l.slice(0,-1),{...b,text:b.text.slice(0,this.safe(run,b.text))}]:l
  }
  // 还在往外吐字时，末尾像密钥开头的词先扣着，认得出来再说；答完了就全给（那时能整个遮住）
  safe(run,text){
    if(run.status==='finishing')return text.length
    let s=text.length
    for(const lim=Math.max(0,s-256);s>lim&&!/\s/.test(text[s-1]);)s--
    const tail=text.slice(s),key=process.env.TYPESAFE_API_KEY,h=/\bBearer\s+$/.exec(text.slice(Math.max(0,s-32),s))
    if(h)return s-h[0].length
    return tail&&(SECRETISH.test(tail)||key&&tail.length>=4&&key.startsWith(tail))?s:text.length
  }
  emitLive(run){
    if(this.active.get(run.threadId)!==run)return
    this.mark(run)
    this.emit('live',{threadId:run.threadId,active:this.shape(run)})
  }
  push(run){ // 合并 120ms 内的小片段
    run.timer??=setTimeout(()=>{run.timer=null;this.emitLive(run)},120)
  }
  pushNow(run){clearTimeout(run.timer);run.timer=null;this.emitLive(run)}
  // 长回答只发新增的字：首个字马上发，之后 30ms 合并一次
  delta(run){
    if(run.dtimer)return
    const again=()=>{run.dtimer=setTimeout(()=>{run.dtimer=null;if(this.sendDelta(run))again()},30)}
    if(this.sendDelta(run))again()
  }
  sendDelta(run){
    const b=run.block,l=run.live,i=l.length-1
    if(!b||l[i]!==b||run.status==='finishing'||this.active.get(run.threadId)!==run)return false
    const sent=run.sent?.i===i?run.sent.m:'',m=mask(b.text.slice(0,this.safe(run,b.text)))
    if(sent.startsWith(m))return false
    if(!m.startsWith(sent)){this.pushNow(run);return false} // 后来才认出是密钥：遮盖改了已发的字，整份重发
    this.emit('delta',{threadId:run.threadId,runId:run.id,i,at:sent.length,text:m.slice(sent.length)})
    run.sent={i,m}
    return true
  }
  view(id){
    const n=this.native(id),run=this.active.get(id)
    if(!n&&!run&&!this.compares.idOf(id)&&!this.db.prepare('SELECT 1 FROM threads WHERE id=?').get(id))return null
    const compareId=this.compares.idOf(id)
    const reason=this.compares.hidden(id)?'请先在对比中选择此项，再继续对话。':n?this.reason(n):run?null:'原会话文件已不存在，仅支持查看。'
    // 老轮次也要能找回，直到用户把话放回草稿。
    const runs=this.db.prepare('SELECT * FROM runs WHERE thread_id=? AND (unsent IS NOT NULL OR rowid IN (SELECT rowid FROM runs WHERE thread_id=? ORDER BY started_at DESC,rowid DESC LIMIT 20)) ORDER BY started_at DESC,rowid DESC').all(id,id).map(r=>{
      const changedFiles=JSON.parse(r.changed_files)
      if(run?.o.previous?.id===r.id&&!run.o.previous.words)r.unsent=null
      const q=r.status==='error'&&this.full(r.provider)
      return {...r.relay&&{relay:JSON.parse(r.relay)},...r.unsent&&{unsent:JSON.parse(r.unsent)},...q&&{quota:{resetsAt:q}},id:r.id,provider:r.provider,role:r.role,status:r.status,model:r.model,effort:r.effort,pick:JSON.parse(r.pick),error:r.error,startedAt:r.started_at,endedAt:r.ended_at,changedFiles,undone:!!r.undone_at,
        canUndo:!!(r.after_ref&&!r.undone_at&&changedFiles.length)}
    }).filter(r=>r.status!=='running')
    const latest=this.reviews.latest(id)
    const seenAt=Math.max(this.reviews.last(id)?.ended_at??0,latest?.updated_at??0)
    const helper=[...this.active.values()].find(r=>r.quietAt&&r.threadId!==id&&r.o.job?.row.thread_id===id) // 复核的那家卡住了，在原会话里说
    const hint=this.suggestions.get(id),suggestion=!run&&hint?.runId===runs[0]?.id&&runs[0]?.status==='done'?hint?.text:undefined
    const goal=this.goals.view(id)
    const cur=this.current(id),full=!run&&cur&&!cur.grp&&this.full(cur.provider),standIn=cur&&this.standIn(id,cur.provider)
    return {...full&&{full:{provider:cur.provider,resetsAt:full}},...standIn&&{standIn},...compareId&&{compareId},...goal&&{goal},...suggestion&&{suggestion},seenAt,review:this.reviews.view(id,latest),...helper&&{quietAt:helper.quietAt},canSend:!reason,reason,active:run?(this.mark(run),this.shape(run)):null,runs}
  }
  // 用户正开着刚答完的 GPT 会话时，界面来叫一声；一轮只猜一次，额度紧就不猜。总是回 202
  async guess(id,body){
    const now=Date.now()
    for(const [key,at] of this.guessed)if(now-at>300000)this.guessed.delete(key)
    if(!body?.runId||this.closing||this.active.has(id)||this.sending?.has(id)||this.guessed.has(body.runId))return [202,{}]
    const run=this.db.prepare('SELECT id,provider,status,ended_at,answer,review_id,relay FROM runs WHERE thread_id=? ORDER BY started_at DESC,rowid DESC LIMIT 1').get(id)
    if(run?.id!==body.runId||run.provider!=='codex'||run.status!=='done'||!run.answer||!run.ended_at||run.ended_at>now||now-run.ended_at>120000)return [202,{}]
    const n=this.native(id)
    if(!n||this.reason(n)||this.compares.hidden(id)||this.trees.treeOf(n.cwd)?.gone
      ||!this.canSuggest({grp:n.grp||run.relay,compare:this.compares.idOf(id),scheduleId:n.origin==='scheduled',job:run.review_id}))return [202,{}]
    const quota=latestQuota(this.db,'codex','300m')
    if(quota?.resets_at>Date.now()&&quota.used_pct>=this.settings.values.lowQuota)return [202,{}]
    const q=this.db.prepare("SELECT text FROM items WHERE thread_id=? AND kind='message' AND author='user' ORDER BY ord DESC LIMIT 1").get(id)?.text??''
    const cmd=this.cmd('codex'),task={id,controller:new AbortController()}
    this.guessed.set(run.id,now)
    this.guesses.add(task)
    task.done=Promise.resolve().then(()=>this.guesser(cmd,mask(q),mask(run.answer),30000,task.controller.signal))
      .then(t=>{if(!task.controller.signal.aborted)this.suggested(id,run.id,t)},()=>{}).finally(()=>this.guesses.delete(task))
    return [202,{}]
  }
  cancelGuesses(id){
    for(const task of this.guesses??[])if(!id||task.id===id)task.controller.abort()
  }
  canSuggest(o){return !!this.settings.values.suggest&&!o.compare&&!o.scheduleId&&!o.job&&!o.grp}
  // 猜到的下一句：只留在内存里，新的一轮开始就作废
  suggested(threadId,runId,text){
    text=typeof text==='string'?mask(text.replace(/\s+/g,' ').trim()):''
    if(!text||text.length>200||this.closing||!this.settings.values.suggest)return
    this.suggestions.delete(threadId);this.suggestions.set(threadId,{runId,text})
    if(this.suggestions.size>50)this.suggestions.delete(this.suggestions.keys().next().value)
    this.emit('run',{threadId})
  }
  // 会话里的 AI 才给用右侧栏；对比、复核、定时任务跑的时候用户不在看
  panelFor(o){return o.limit||o.compare||o.reviewId||o.scheduleId?undefined:this.panelAi?.of(o.threadId)}
  // 每家自己的「/」命令和技能
  get commands(){
    return this.commandLists??=commandLists(async(provider,cwd)=>{
      if(external(provider)){
        const {agent,cmd}=this.agents.ready(provider)
        return agent.kind==='acp'?{kind:'acp',cmd,cwd}:null
      }
      const cmd=this.cmd(provider)
      return provider==='antigravity'?{kind:'acp',cmd,args:['acp'],cwd}:{kind:provider,cmd,cwd}
    })
  }
  async commandList(provider,thread,cwd){
    if(!builtin(provider)&&!this.agents.known(provider))throw bad('未找到该 AI')
    if(thread){const n=this.current(thread);if(!n)throw new HubError(404,'not_found','未找到该会话');cwd=await this.cwdOf(n)}
    cwd||=os.homedir() // 新会话还没选文件夹
    if(typeof cwd!=='string'||!path.isAbsolute(cwd)||!fs.existsSync(cwd))return []
    return this.commands.list(provider,cwd)
  }
  // 提前备好命令行（不发话、不花额度）；备不成也不影响正常发送
  warmUp(o,model,effort,readOnly,signal){
    if(this.closing)return
    try{
      if(external(o.provider))return this.runner(o.provider).then(r=>{
        if(!signal?.aborted)return r.warm?.({permission:o.permission,panel:this.panelFor(o),...this.connection(o.provider,readOnly),cwd:o.cwd,nativeId:o.nativeId,readOnly:!!readOnly,model,effort,signal})
      }).catch(()=>{})
      return Promise.resolve(this.runners[o.provider].warm?.({permission:o.permission,panel:this.panelFor(o),cmd:o.cmd,cwd:o.cwd,nativeId:o.nativeId,desktop:o.desktop,readOnly:!!readOnly,model:model??null,effort:effort??null,signal,suggest:this.canSuggest(o)})).catch(()=>{})
    }catch{}
  }
  // 用户点开会话时，界面先叫一声；总是回 202，备不备得成都不报错
  async warm(id,b){
    try{
      if(this.closing||this.active.has(id)||!b||typeof b!=='object'||b.provider!==undefined&&!builtin(b.provider)&&!external(b.provider))return [202,{}]
      const now=this.native(id)
      if(!now||this.reason(now))return [202,{}]
      b=now.grp?{provider:b.provider??JSON.parse(now.grp).host,role:null}:this.forRole(b,now)
      const provider=b.provider??now.provider,n=provider!==now.provider?this.other(id,provider):now
      if(n?.provider==='claude'&&n.native_id&&!await ours(n.path))return [202,{}]
      const from=n??now
      if(!from.cwd&&from.provider==='antigravity')return [202,{}] // 要先开命令行才查得到文件夹，不为备机去做这件事
      const role=b.role===undefined?now.role:b.role,def=roleOf(this.settings.values,role)
      const ok=x=>typeof x==='string'&&/^[\w.:[\]/@-]{1,80}$/.test(x)?x:null
      const permission=this.compares.idOf(id)||now.origin==='scheduled'? undefined:permissionFor(provider,this.permission(id))
      this.warmUp({threadId:id,permission,provider,cwd:await this.cwdOf(from),cmd:this.cmd(provider),nativeId:n?.native_id,desktop:n?this.desktop(n):false,grp:now.grp,compare:this.compares.idOf(id),scheduleId:now.origin==='scheduled'},ok(b.model),ok(b.effort),readsOnly(provider,permission,role,def))
    }catch{}
    return [202,{}]
  }
  // 常用的列表缓存一小时，选档时不用再等命令行列一遍
  cached(id){
    const c=this.listed??={},e=c[id]
    if(e&&Date.now()-e.at<3600000)return e.p
    const p=this.list(id);c[id]={at:Date.now(),p};p.catch(()=>{delete c[id]})
    return p
  }
  undo(id,b){
    return this.withUndo(id,async (r,cwd)=>{
      const result=await this.snaps.undo(cwd,r.before_ref,r.after_ref,b.force===true)
      this.db.prepare('UPDATE runs SET undone_at=? WHERE id=?').run(Date.now(),id)
      return result
    })
  }
  async revert(id,b){
    if(!b||typeof b.path!=='string'||!b.path||b.path.includes('\0')||Object.keys(b).some(k=>!['path','part','back','force'].includes(k))||
      'back' in b&&typeof b.back!=='boolean'||'force' in b&&typeof b.force!=='boolean')throw bad('撤回参数无效')
    const {path,back=false}=b
    let part
    if('part' in b){
      const p=b.part
      if(!p||Object.keys(p).length!==4)throw bad('行号无效')
      const {oldStart,oldCount,newStart,newCount}=p
      part={oldStart,oldCount,newStart,newCount}
      if(!Object.values(part).every(n=>Number.isSafeInteger(n)&&n>=0))throw bad('行号无效')
    }
    const key=part?JSON.stringify(part):''
    return this.withUndo(id,async (r,cwd)=>{
      const a=r.before_ref,z=r.after_ref
      const file=(await this.snaps.diff(cwd,a,z)).find(f=>f.path===path)
      if(!file)throw new HubError(404,'not_found','这一轮没有改这个文件')
      const active=k=>!!this.db.prepare('SELECT 1 FROM reverts WHERE run_id=? AND path=? AND part=? AND back_at IS NULL').get(id,path,k)
      if(part&&file.status!=='M')throw new HubError(409,'cannot_undo','新建或删除的文件只能整个撤回')
      if(part&&active(''))throw new HubError(409,'cannot_undo','整个文件已撤回')
      if(back!==active(key))throw new HubError(409,'cannot_undo',back?'此处尚未撤回':'此处已撤回')
      if(part)await this.snaps.revertPart(cwd,a,z,path,part,back)
      else{
        const result=await this.snaps.undo(cwd,back?z:a,back?a:z,!back&&b.force===true,path)
        if(result.kept.length)throw new HubError(409,'undo_failed','这个文件受保护，无法撤回。',[path])
      }
      const now=Date.now()
      if(back)this.db.prepare('UPDATE reverts SET back_at=? WHERE run_id=? AND path=? AND part=?').run(now,id,path,key)
      else this.db.prepare(`INSERT INTO reverts(run_id,path,part,at) VALUES(?,?,?,?)
        ON CONFLICT(run_id,path,part) DO UPDATE SET at=excluded.at,back_at=NULL`).run(id,path,key,now)
      // 整个文件的状态已经覆盖各段，避免再发逐段放回的通知。
      if(!part)this.db.prepare("DELETE FROM reverts WHERE run_id=? AND path=? AND part!=''").run(id,path)
      return {path,...part&&{part},reverted:!back}
    })
  }
  async withUndo(id,apply){
    const r=this.db.prepare('SELECT * FROM runs WHERE id=?').get(id)
    if(!r)throw new HubError(404,'not_found','未找到该轮对话')
    this.available(r.cwd)
    if(!r.before_ref||!r.after_ref||r.undone_at)throw new HubError(409,'cannot_undo','这一轮不能撤回')
    const job=this.reviews?.jobs.get(r.thread_id)
    if(job){this.reviews.stop(r.thread_id);await job.done}
    const cwd=this.dir(r.cwd),unlock=this.lock(cwd)
    try{
      // 先放开这个会话占着的常驻进程，免得它缓存着旧文件内容
      await Promise.allSettled(this.db.prepare("SELECT provider,native_id FROM natives WHERE thread_id=? AND state!='missing'").all(r.thread_id).map(n=>(builtin(n.provider)?this.runners[n.provider]:this.byProvider?.get(n.provider))?.release?.({nativeId:n.native_id,cwd})))
      const r2=await apply(r,cwd)
      this.emit('run',{threadId:r.thread_id})
      return [200,r2]
    }finally{unlock()}
  }
  async options(){
    const folders=[],seen=new Map()
    // used：哪几家在这个文件夹里干过活、各自最近一次是什么时候
    for(let {cwd,provider,u} of this.db.prepare(`SELECT v.cwd,v.provider,max(t.updated_at) u FROM natives v JOIN threads t ON t.id=v.thread_id
      WHERE v.origin='app' AND v.cwd IS NOT NULL GROUP BY v.cwd,v.provider ORDER BY u DESC`).all()){
      try{
        cwd=this.trees.treeOf(cwd)?.root??cwd
        if(loose(cwd))continue // 没选文件夹时自动建的，选了也没意思
        const key=folderKey(cwd)
        let folder=seen.get(key)
        if(!folder){folder={name:path.basename(cwd),cwd,used:{}};seen.set(key,folder);folders.push(folder)}
        folder.used[provider]=Math.max(folder.used[provider]??0,u??0)
      }catch{}
    }
    const gone=await Promise.all(folders.map(f=>fs.promises.access(f.cwd).then(()=>false,e=>e.code==='ENOENT'))) // 已经删掉的文件夹选了也开不了
    const members=this.members(true)
    const now=members.map(id=>id+(this.agents.state[id]?.check?.at??'')).join() // 重新自检过的也要重查
    if(!this.models||this.modelMembers!==now||Date.now()-this.modelsAt>3600000){
      this.modelMembers=now
      this.modelsAt=Date.now()
      this.models=Promise.all([...Object.keys(BUILTIN),...members.filter(external)].map(async id=>{
        try{return {id,ok:true,message:'',models:await this.list(id)}}
        catch(e){return {id,ok:e.code!=='no_cli',message:e.code==='no_cli'?e.message:'模型列表加载失败，仅可使用默认模型',models:[]}}
      }))
      this.models.then(l=>{if(l.some(p=>p.ok&&p.message))this.models=null}) // 没读全就下次再试；没装的不算，装上后 members 会变
    }
    return {providers:await this.models,folders:folders.filter((_,i)=>!gone[i]),members,agents:this.agents.summary()}
  }
  // 命令行只认「opus」这种叫法，不说是几点几；看最近一次真用的是哪版，出了新版自己会变
  version(family){
    const {model}=this.db.prepare('SELECT model FROM usage WHERE model LIKE ? ORDER BY at DESC LIMIT 1').get('claude-'+family+'-%')??{}
    const v=/^claude-[a-z]+-(\d{1,2})(?:-(\d{1,2}))?(?:-|$)/.exec(model)
    return v?' '+[v[1],v[2]].filter(Boolean).join('.'):''
  }
  async list(id,signal){
    if(!builtin(id)){
      const saved=this.agents.state[id]?.check?.models // 自检时已经问过一遍，不用再启动它
      if(saved?.length)return saved
      const runner=await this.runner(id)
      return runner.models({...this.connection(id),signal})
    }
    const cmd=this.cmd(id)
    if(id==='claude')return ['opus','sonnet','haiku','fable'].map(m=>({id:m,name:m[0].toUpperCase()+m.slice(1)+this.version(m),efforts:m==='haiku'?[]:['low','medium','high','xhigh','max']}))
    if(id==='codex')return BUILTIN.codex.runner.models(cmd,signal)
    const {stdout}=await promisify(execFile)(cmd[0],[...cmd.slice(1),'models'],{windowsHide:true,signal,timeout:20000,env:await childEnv()})
    return stdout.split('\n').map(l=>l.trim().split('\t')).filter(x=>x.length===2).map(([id,name])=>({id,name,efforts:[]}))
  }
  async close(){
    this.closing=true
    for(const run of this.active.values())this.approvals.end(run)
    this.cancelGuesses()
    const checks=this.agents?.close()
    this.schedules?.shutdown()
    this.reviews?.shutdown()
    clearTimeout(this.firstClean)
    clearInterval(this.cleanTimer)
    clearInterval(this.quotaTimer)
    clearInterval(this.quietTimer)
    for(const r of this.active.values())if(r.handle)r.handle.kill();else{r.cancel=true;r.proc?.kill()}
    for(const p of this.asking)p.kill()
    await Promise.allSettled([...this.starts,...[...this.asking].map(p=>p.exited),...[...this.guesses??[]].map(t=>t.done)]) // 还在启动的也等它退干净
    const all=[...this.active.values()]
    for(const r of all)r.handle.kill()
    const down=Promise.allSettled([...new Set([...Object.values(this.runners),...(this.loaded?.values()??[])])].map(x=>x.close?.())) // 常驻进程也要退干净
    await Promise.allSettled(all.map(r=>r.finished))
    await checks
    await down
    await this.desk?.close()
    await this.schedules?.idle()
    await this.reviews?.idle()
    await this.cleaning
    await this.health?.idle()
  }
}
