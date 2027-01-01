import path from 'node:path'
import {uid,tx} from './db.mjs'
import {HubError} from './snapshot.mjs'
import {safe} from './card.mjs'

import {builtin} from './agents.mjs'
const bad=m=>new HubError(400,'bad_request',m)
const conflict=m=>new HubError(409,'conflict',m)
const notFound=m=>new HubError(404,'not_found',m)
const len=s=>[...s].length
const projectName=p=>p?path.win32.basename(p.replace(/[\\/]+$/,''))||p:'通用'

// 拼成和交接卡一样的边界标记，导入和界面都能把它和用户原话分开
export function decisionText(db,ids){
  if(ids==null)return ''
  if(!Array.isArray(ids)||ids.some(x=>typeof x!=='string'||!x.trim()))throw bad('附带的决定格式不正确。')
  if(ids.length>20)throw bad('一次最多附带 20 条决定。')
  const unique=[...new Set(ids)]
  if(!unique.length)return ''
  const get=db.prepare('SELECT id,text,why FROM decisions WHERE id=? AND state=\'on\'')
  const rows=unique.map(id=>get.get(id))
  if(rows.some(r=>!r))throw bad('所选决定中存在已作废、被替代或已删除的内容，请重新选择。')
  let total=0
  const lines=rows.map((r,i)=>{
    total+=len(r.text)+len(r.why)
    const t=safe(r.text),w=r.why?safe(r.why):''
    return `${i+1}. ${t}${w?' 理由：'+w:''}`
  })
  if(total>6000)throw bad('附带的决定总字数不能超过 6000 字。')
  return `【已定下的事 · ${rows.length} 条】\n这个项目已经定下的事（用户定的，照着来；觉得不合适先说，不要自己改）：\n${lines.join('\n')}\n【已定下的事到此】\n\n`
}

export function decisionsApi(db,emit,agents,trees){
  const original=p=>trees?.treeOf(p)?.root??p
  const known=id=>builtin(id)||agents?.known(id)
  const P=s=>db.prepare(s)
  const ONE=`SELECT d.*,t.title threadTitle,
    (SELECT ord FROM items WHERE id=d.item_id AND thread_id=d.thread_id) itemOrd,
    (SELECT id FROM decisions WHERE replaced_by=d.id LIMIT 1) replaces,
    (SELECT text FROM decisions WHERE replaced_by=d.id LIMIT 1) replacesText
    FROM decisions d LEFT JOIN threads t ON t.id=d.thread_id`
  const shape=r=>({
    id:r.id,project:r.project??null,projectName:projectName(r.project),text:r.text,why:r.why,
    threadId:r.thread_id??null,threadTitle:r.threadTitle??null,itemId:r.item_id??null,
    itemOrd:r.itemOrd??null,provider:r.provider??null,state:r.state,
    replacedBy:r.replaced_by??null,replaces:r.replaces??null,replacesText:r.replacesText??null,
    createdAt:r.created_at,updatedAt:r.updated_at
  })
  const one=id=>{const r=P(ONE+' WHERE d.id=?').get(id);return r&&shape(r)}

  function list(q){
    const allRaw=q.get('all')
    if(allRaw!=null&&allRaw!==''&&!['0','1'].includes(allRaw))throw bad('参数无效。')
    const all=allRaw==='1',proj=q.get('project'),term=(q.get('q')??'').trim()
    const where=[],params=[]
    if(!all)where.push("d.state='on'")
    if(proj==='__none__')where.push('d.project IS NULL')
    else if(proj){where.push('d.project=?');params.push(original(proj))}
    if(term){
      const pat='%'+term.replace(/[%_\\]/g,'\\$&')+'%'
      where.push("(d.text LIKE ? ESCAPE '\\' OR d.why LIKE ? ESCAPE '\\')")
      params.push(pat,pat)
    }
    const items=P(ONE+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY d.created_at DESC,d.rowid DESC LIMIT 500').all(...params).map(shape)
    // 项目下拉始终列全，免得选了一个项目后切不回别的
    const projects=P(`SELECT project,count(*) count FROM decisions WHERE (?=1 OR state='on') GROUP BY project ORDER BY count DESC,project ASC`).all(+all)
      .map(r=>({project:r.project??null,name:projectName(r.project),count:r.count}))
    return [200,{items,projects}]
  }

  function create(body){
    if(!body||typeof body!=='object'||Array.isArray(body))throw bad('请填写决定内容。')
    const allowed=new Set(['threadId','itemId','project','text','why','replaces','provider'])
    if(Object.keys(body).some(k=>!allowed.has(k)))throw bad('包含未知字段。')
    if(typeof body.text!=='string')throw bad('决定内容不能为空。')
    const text=body.text.trim()
    if(!text||len(text)>500)throw bad('决定内容须为 1 至 500 字。')
    let why=''
    if(body.why!=null){
      if(typeof body.why!=='string')throw bad('理由格式不正确。')
      why=body.why.trim()
      if(len(why)>1000)throw bad('理由不能超过 1000 字。')
    }
    const threadId=body.threadId==null||body.threadId===''?null:body.threadId
    if(threadId!==null&&typeof threadId!=='string')throw bad('会话编号不对。')
    const itemId=body.itemId==null||body.itemId===''?null:body.itemId
    if(itemId!==null&&(typeof itemId!=='string'||itemId.length>128))throw bad('消息编号不对。')
    const replaces=body.replaces==null||body.replaces===''?null:body.replaces
    if(replaces!==null&&typeof replaces!=='string')throw bad('要替代的决定编号不对。')
    const givenProvider=body.provider==null||body.provider===''?null:body.provider
    if(givenProvider!==null&&!known(givenProvider))throw bad('未知的 AI。')
    if(body.project!==undefined&&body.project!==null&&(typeof body.project!=='string'||body.project.length>500))throw bad('项目路径不对。')

    let created
    tx(db,()=>{
      let thread=null
      if(threadId){
        thread=P(`SELECT t.id,v.provider,coalesce(v.cwd,(SELECT cwd FROM natives WHERE thread_id=t.id AND cwd IS NOT NULL ORDER BY rowid LIMIT 1)) cwd
          FROM threads t LEFT JOIN natives v ON v.id=t.current_ref WHERE t.id=?`).get(threadId)
        if(!thread)throw notFound('找不到这个会话。')
      }
      let old=null
      if(replaces){
        old=P('SELECT id,state,project FROM decisions WHERE id=?').get(replaces)
        if(!old||old.state!=='on')throw conflict('这条决定已经被替代或作废了，不能再替代。')
      }
      const project=original(thread?(thread.cwd||null):body.project!==undefined?(body.project?.trim()||null):(old?.project??null))
      let provider=givenProvider
      if(!provider&&thread){
        const author=itemId&&P('SELECT author FROM items WHERE id=? AND thread_id=?').get(itemId,threadId)?.author
        provider=known(author)?author:known(thread.provider)?thread.provider:null
      }
      const id=uid(),now=Date.now()
      P('INSERT INTO decisions(id,project,text,why,thread_id,item_id,provider,state,replaced_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,\'on\',NULL,?,?)')
        .run(id,project,text,why,threadId,itemId,provider,now,now)
      if(replaces){
        const u=P("UPDATE decisions SET state='replaced',replaced_by=?,updated_at=? WHERE id=? AND state='on'").run(id,now,replaces)
        if(u.changes!==1)throw conflict('这条决定已经被替代或作废了，不能再替代。')
      }
      created=one(id)
    })
    emit('decisions',{})
    return [201,created]
  }

  function patch(id,body){
    if(!body||typeof body!=='object'||Array.isArray(body)||!Object.keys(body).length)throw bad('没有要修改的内容。')
    const allowed=new Set(['text','why','state','project'])
    if(Object.keys(body).some(k=>!allowed.has(k)))throw bad('包含未知字段。')
    const sets=[],vals=[]
    if('text' in body){
      if(typeof body.text!=='string')throw bad('决定内容不能为空。')
      const t=body.text.trim()
      if(!t||len(t)>500)throw bad('决定内容须为 1 至 500 字。')
      sets.push('text=?');vals.push(t)
    }
    if('why' in body){
      if(typeof body.why!=='string')throw bad('理由格式不正确。')
      const w=body.why.trim()
      if(len(w)>1000)throw bad('理由不能超过 1000 字。')
      sets.push('why=?');vals.push(w)
    }
    if('project' in body){
      if(body.project!==null&&(typeof body.project!=='string'||body.project.length>500))throw bad('项目路径不对。')
      sets.push('project=?');vals.push(original(body.project?.trim()||null))
    }
    if('state' in body){
      if(!['on','dropped'].includes(body.state))throw bad('状态只能改成有效或作废。')
    }
    let updated
    tx(db,()=>{
      const row=P('SELECT * FROM decisions WHERE id=?').get(id)
      if(!row)throw notFound('找不到这条决定。')
      if('state' in body){
        if(row.state==='replaced'){
          const rep=row.replaced_by&&P('SELECT state FROM decisions WHERE id=?').get(row.replaced_by)
          if(rep&&rep.state!=='dropped')throw conflict('这条已被新决定替代，要先作废或删掉新决定才能恢复。')
          sets.push('replaced_by=NULL')
        }
        sets.push('state=?');vals.push(body.state)
      }
      sets.push('updated_at=?');vals.push(Date.now())
      P('UPDATE decisions SET '+sets.join(',')+' WHERE id=?').run(...vals,id)
      updated=one(id)
    })
    emit('decisions',{})
    return [200,updated]
  }

  function remove(id){
    tx(db,()=>{
      const row=P('SELECT id,state,replaced_by FROM decisions WHERE id=?').get(id)
      if(!row)throw notFound('找不到这条决定。')
      const now=Date.now()
      if(row.state==='replaced'&&row.replaced_by){
        // 删掉中间环节时把更早的旧条改指向最新的那条，别让旧条跟着复活
        P("UPDATE decisions SET replaced_by=?,updated_at=? WHERE replaced_by=? AND state='replaced'").run(row.replaced_by,now,id)
      }else{
        P("UPDATE decisions SET state='on',replaced_by=NULL,updated_at=? WHERE replaced_by=? AND state='replaced'").run(now,id)
      }
      P('DELETE FROM decisions WHERE id=?').run(id)
    })
    emit('decisions',{})
    return [200,{}]
  }

  return {list,create,patch,remove}
}
