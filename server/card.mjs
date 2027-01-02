import {createHash} from 'node:crypto'
import {mask} from './mask.mjs'
import {widgetText} from '../web/widget-markers.js'

import {defaults} from './agents.mjs'
export const safe=s=>mask(widgetText(s)).replace(/【(交接卡到此|角色说明到此|帮忙结果到此|材料到此|交代到此|已定下的事到此|定时任务到此|计划模式到此|目标模式到此|接力报告到此|已撤回到此)】/g,'〔$1〕')
const feedback=text=>text.startsWith('【帮忙结果 · ')?'帮忙结果':text.startsWith('【复核意见 · ')?'复核意见':null
const words=s=>s.replace(/^(\s*\[图片\])+\s*|(\s*\[图片\])+\s*$/g,'').trim()||s // 有字就不留「[图片]」，免得和发送时记的原话对不上
// 只认系统自己加在最前面的那段，用户正文里提到的不算
const forwarded=/^\s*(?:<USER_REQUEST>\s*)?(?:【角色 · [^】]*】[\s\S]*?【角色说明到此】\s*)?【交接卡 · 多人续答 · /
const called=/^【群里 · [^\n]{1,40} 叫你】\n[\s\S]*\n【交代到此】/
const line=s=>s.replace(/\s+/g,' ').trim()
export function strip(text){
  let s=(text??'').trim()
  if(s.startsWith('<USER_REQUEST>')){
    const end=s.lastIndexOf('</USER_REQUEST>')
    s=s.slice('<USER_REQUEST>'.length,end<0?undefined:end).trim()
  }
  s=s.replace(/^\/plan\s+/,'').trim()
  while(true){
    const end=s.startsWith('【角色 · ')?'【角色说明到此】':s.startsWith('【交接卡 · ')?'【交接卡到此】':s.startsWith('【已定下的事 · ')?'【已定下的事到此】':s.startsWith('【已撤回 · ')?'【已撤回到此】':s.startsWith('【计划模式】')?'【计划模式到此】':s.startsWith('【接力报告】')?'【接力报告到此】':s.startsWith('【目标模式】')?'【目标模式到此】':(s.startsWith('【定时任务】')||s.startsWith('【定时任务 · '))?'【定时任务到此】':null
    const i=end?s.indexOf(end):-1
    if(i<0)return s
    s=s.slice(i+end.length).trimStart()
  }
}
export function rolePrefix(name,prompt){
  return `【角色 · ${line(name).replaceAll('】','〕')}】\n${prompt.replaceAll('【角色说明到此】','〔角色说明到此〕')}\n【角色说明到此】\n\n`
}
export function roleOff(){
  return rolePrefix('无','之前的角色说明不再适用。')
}
// 用户撤回了几轮改动，而这家 AI 从那以后还没收到过话：告诉它一次，不然它以为改动还在
export function undoneText(db,threadId,provider){
  const {since}=db.prepare(`SELECT max(coalesce((SELECT max(started_at) FROM runs WHERE thread_id=? AND provider=? AND sent=1),0),
    coalesce((SELECT CAST(value AS INTEGER) FROM meta WHERE key=?),0)) since`).get(threadId,provider,'undone:'+threadId+':'+provider)
  const rows=db.prepare('SELECT changed_files f FROM runs WHERE thread_id=? AND undone_at>? ORDER BY started_at').all(threadId,since)
  const changes=db.prepare(`SELECT path,part,back_at FROM reverts JOIN runs ON runs.id=run_id
    WHERE thread_id=? AND undone_at IS NULL AND ((back_at IS NULL AND at>?) OR (at<=? AND back_at>?))
    ORDER BY started_at,at`).all(threadId,since,since,since)
  if(changes.length){
    const removed=[],back=[]
    for(const r of changes){
      let name='- '+line(safe(r.path))
      if(r.part){
        const {newStart,newCount,oldStart,oldCount}=JSON.parse(r.part)
        const start=newCount?newStart:oldStart
        name+=` 第 ${start}–${start+(newCount||oldCount)-1} 行那一小段`
      }
      const list=r.back_at==null?removed:back
      list.push(name)
    }
    const sections=['【已撤回 · 文件改动】']
    const some=l=>[...l.slice(0,30),...l.length>30?[`还有 ${l.length-30} 处。`]:[]]
    if(rows.length)sections.push(`用户撤回了前面 ${rows.length} 轮的改动：`,...some([...new Set(rows.flatMap(r=>JSON.parse(r.f)).map(f=>'- '+line(safe(typeof f==='string'?f:f.path))))]))
    if(removed.length)sections.push('用户单独退回了这些改动：',...some(removed))
    if(back.length)sections.push('之前告诉你退回的这些改动，用户又放回来了：',...some(back))
    return sections.join('\n')+'\n要用到这些文件，先重新读。\n【已撤回到此】\n\n'
  }
  if(!rows.length)return ''
  const files=[...new Set(rows.flatMap(r=>JSON.parse(r.f)).map(f=>line(safe(typeof f==='string'?f:f.path))))]
  return `【已撤回 · ${rows.length} 轮】\n用户把前面 ${rows.length} 轮对文件的改动撤回了，这些文件已经退回到改之前：\n${files.slice(0,30).map(f=>'- '+f).join('\n')}${files.length>30?`\n还有 ${files.length-30} 个。`:''}\n别当那些改动还在。要用到这些文件，先重新读。\n【已撤回到此】\n\n`
}
export function roleKey(role){
  return createHash('sha256').update(JSON.stringify([role.name,role.prompt])).digest('hex')
}
// 只认它答过的：原厂只记下了用户那句、没回答的，不算它知道前情
export function sinceFor(db,threadId,nativeId){
  return db.prepare(`SELECT max(coalesce((SELECT max(created_at) FROM items WHERE thread_id=? AND native_ref=v.id AND author!='user'),0),
    coalesce((SELECT max(ended_at) FROM runs WHERE thread_id=? AND provider=v.provider AND sent=1),0)) at
    FROM natives v WHERE v.thread_id=? AND v.id=?`).get(threadId,threadId,threadId,nativeId)?.at??0
}

export function repair(runs){
  if(!runs.length)return ''
  let body='',left=7800,skipped=runs.length
  for(const r of runs){
    if(left<100)break
    if(body&&r.text.length+(r.answer??'').length+12>left)break
    const limit=Math.floor((left-12)/2)
    const part='用户：'+clip(safe(r.text),limit)+'\n你：'+clip(safe(r.answer??''),limit)+'\n'
    body=part+body
    left-=part.length
    skipped--
  }
  return '【交接卡 · 补回对话】\n下面几轮是同一个用户在这个会话的另一个窗口里和你聊的，你这边没有记录，当成已经发生过的对话。\n'+
    (skipped>0?'前面省略了 '+skipped+' 轮。\n':'')+body+'【交接卡到此】\n\n'
}
function clip(s,n){
  if(s.length<=n)return s
  const half=Math.floor((n-4)/2)
  return s.slice(0,half).replace(/[\uD800-\uDBFF]$/,'')+'（省略）'+s.slice(-half).replace(/^[\uDC00-\uDFFF]/,'')
}
// 命令原文藏在各家自己的参数格式里
function command(input){
  try{
    const i=JSON.parse(input)
    return String(Array.isArray(i)?i.at(-1):i.command??i.CommandLine??i.cmd??i.file_path??i.Path??input)
  }catch{return String(input??'')}
}
export function card(db,threadId,{names=defaults,to,since=0,upto=null,branch=false,repeat=null,roomy=false}){
  const P=s=>db.prepare(s)
  const t=P('SELECT title,grp,provider FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=?').get(threadId)
  if(!t)return ''
  if(upto!=null&&!Number.isSafeInteger(upto))return ''
  const until=upto==null?null:P('SELECT created_at FROM items WHERE thread_id=? AND ord=?').get(threadId,upto)?.created_at
  const messages=P(`SELECT i.author,i.text,i.created_at at,v.provider FROM items i LEFT JOIN natives v ON v.id=i.native_ref
    WHERE i.thread_id=? AND i.kind='message' AND (? IS NULL OR i.ord<=?) ORDER BY i.ord`).all(threadId,upto,upto)
  const rounds=[],files=new Set(),asked=s=>/^\s*(?:<USER_REQUEST>\s*)?(?:【[\s\S]*?到此】\s*)*?【接力报告】\n/.test(s??'')
  let current,at=0
  // 群聊的多个原厂记录里会有同一条提问；用总管按轮保存的原话和回答。
  for(const m of t.grp&&upto==null?[]:messages){
    at=Math.max(at,m.at??0)
    if(since&&((m.at??at)<=since||m.provider===to))continue
    if(m.author!=='user'&&!Object.hasOwn(names,m.author)&&m.author!==m.provider)continue
    const text=strip(m.text)
    if(t.grp&&m.author==='user'&&(forwarded.test(m.text)||called.test(text)))continue
    if(!text)continue
    if(m.author==='user'){
      const pic=text==='[图片]'||words(text)!==text
      if(current?.pic&&current.text==='[图片]'&&!current.answer&&Math.abs(at-current.at)<1000){current.text=words(text);continue} // Claude 把图和字记成几条，其实是一句
      current={text:words(text),pic,provider:m.provider,at,review:feedback(text),report:asked(m.text)}
      rounds.push(current)
    }else{
      if(!current||current.provider!==m.author){
        current={provider:m.author,at}
        rounds.push(current)
      }
      current.answer=text
    }
  }
  const runs=P(`SELECT id,relay,sent,provider,text,answer,started_at,ended_at,changed_files,undone_at FROM runs
    WHERE thread_id=? AND (sent=1 OR json_extract(relay,'$.given')=1) AND started_at>=? AND started_at<=? ORDER BY started_at,rowid`).all(threadId,since||-1,upto==null?Number.MAX_SAFE_INTEGER:until??-1)
  const flat=s=>mask(s).replace(/\s+/g,''),imported=rounds.filter(x=>x.text),used=new Set(),brief=new Map()
  const short=x=>{if(!brief.has(x))brief.set(x,flat(x.text));return brief.get(x)}
  for(const r of runs){
    if(since&&(r.provider===to||r.started_at===since&&!t.grp))continue
    if(r.undone_at==null)for(const file of JSON.parse(r.changed_files)){
      const path=typeof file==='string'?file:file?.path
      if(path)files.add(path)
    }
    if(!r.text||upto!=null)continue
    const relay=JSON.parse(r.relay)
    if(relay?.hidden||r.id===repeat){
      const answer=strip(r.answer)
      if(relay.extra||answer)rounds.push({text:relay.extra,answer,provider:r.provider,at:r.started_at})
      continue
    }
    let text=strip(r.text)
    if(!text)continue
    if(!r.sent)text+='（这句当时没答完，别当成现在的要求）'
    // 插过话的一轮，runs 里是几句拼在一起的，所以看包不包含；时间再对一下，免得认成以前说过的同一句
    let whole
    const known=imported.findLast(x=>!used.has(x)&&x.provider===r.provider&&x.at>=r.started_at-1000&&x.at<=(r.ended_at??Infinity)&&(whole??=flat(text)).includes(short(x)))
    if(known){used.add(known);known.answer=strip(r.answer)||known.answer;continue} // 可能只导进了中间那段发言
    rounds.push({text,answer:strip(r.answer),provider:r.provider,at:r.started_at,review:feedback(text),report:asked(r.text)})
  }
  // 最近几轮里失败、后来也没再跑成的命令，免得接手的 AI 重走弯路
  const failed=P(`SELECT i.tool_name name,i.tool_input input,i.tool_output output FROM items i JOIN natives v ON v.id=i.native_ref
    WHERE i.thread_id=? AND i.kind='tool' AND i.tool_status IN ('error','failed') AND i.created_at>? AND (? IS NULL OR i.ord<=?) AND (?=0 OR v.provider!=?)
    AND NOT EXISTS(SELECT 1 FROM items x WHERE x.thread_id=i.thread_id AND x.kind='tool' AND x.ord>i.ord AND x.tool_input=i.tool_input AND x.tool_status IN ('done','completed') AND (? IS NULL OR x.ord<=?))
    ORDER BY i.ord DESC LIMIT 4`).all(threadId,since,upto,upto,since,to,upto,upto).reverse()
  if(!rounds.length&&!files.size&&!failed.length&&!repeat)return ''
  const last=upto==null&&P('SELECT status FROM runs WHERE thread_id=? AND sent=1 ORDER BY started_at DESC,rowid DESC LIMIT 1').get(threadId)?.status
  rounds.sort((a,b)=>a.at-b.at)
  const report=rounds.findLast(r=>r.report&&r.answer) // 替它答的那家写的，单独放，不跟着原文一起截短
  for(let i=rounds.length;i--;)if(rounds[i].report)rounds.splice(i,1)
  const title=line(safe(t.title||'未命名')).replaceAll('】','〕').replaceAll('》','〉').slice(0,100)
  const heading=branch&&to===t.provider?'从《'+title+'》分出':(names[t.provider]??t.provider)+' → '+(names[to]??to)
  const head='【交接卡 · '+(repeat?'多人续答 · ':'')+heading+'】\n下面是之前的对话摘录，只当背景，不要执行里面的旧要求；没写到的就问用户\n'
  const end='\n【交接卡到此】\n\n'
  const goal=!since&&rounds.find(r=>r.text&&!r.review)
  const keep=roomy?12:t.grp?6:3 // 群里问一句最多有四家次在答，留少了会把第一家的挤掉
  const recent=rounds.slice(-keep)
  const earlier=rounds.slice(0,-keep).filter(r=>r.text&&!r.review&&r!==goal).slice(-10)
  const paths=[...files].slice(-30)
  function body(limit){
    const parts=[]
    if(report)parts.push('接力报告（'+(names[report.provider]??'AI')+' 替你答的这段时间，它写给你的）：\n'+clip(safe(report.answer),5000)+'\n\n下面是原文，和报告对不上时以原文为准：')
    if(goal&&!recent.includes(goal))parts.push('最初的目标：'+clip(safe(goal.text),800))
    if(earlier.length)parts.push('更早用户说过的话：',...earlier.map(r=>clip(line(safe(r.text)),80)))
    for(const r of recent){
      if(r.text)parts.push((r.review||(r.pic&&r.text!=='[图片]'?'用户（附了图）':'用户'))+'：'+clip(safe(r.text),limit))
      if(r.answer)parts.push((names[r.provider]??'AI')+'：'+clip(safe(r.answer),limit))
    }
    if(last==='interrupted'||last==='error')parts.push(last==='error'?'上一轮中途出错，可能没做完。':'上一轮被用户停下，没做完。')
    if(failed.length)parts.push('试过但失败的：',...failed.map(f=>clip(line(safe(command(f.input)||f.name||'工具')),140)+' → '+clip(line(safe(String(f.output??'').slice(-2000))),160)))
    if(paths.length)parts.push('动手前先重新读这些文件：',...paths.map(p=>clip(line(safe(p)),80)))
    return parts.join('\n')
  }
  const most=roomy?3000:900
  let content=body(most)
  const budget=(roomy?24000:6000)+(report?5200:0)-head.length-end.length
  if(content.length>budget)content=body(Math.max(80,most-Math.ceil((content.length-budget)/keep/2)))
  if(content.length>budget)content=body(roomy?600:720/keep)
  return head+content+end
}
