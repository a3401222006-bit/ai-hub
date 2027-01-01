import {t as tr,ts,sep} from './i18n.js'

export function folderProbe(api,show){
  let version=0,current
  return async (cwd,compare=false,reset=false)=>{
    const token=++version
    if(reset||!cwd||compare||current?.cwd!==cwd){
      current=null
      show(null)
    }
    if(!cwd||compare||current)return
    try{
      const answer=await api('/api/worktrees/probe?cwd='+encodeURIComponent(cwd))
      if(token!==version)return
      current={cwd,...answer}
      show(answer.ok?answer:null)
    }catch{}
  }
}

export function selected(items,branches){
  return items.filter(x=>x.ok&&branches.has(x.branch))
}

function el(tag,value,cls){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(value!=null)node.textContent=value
  return node
}
function button(text,run){
  const b=el('button',text)
  b.type='button'
  b.onclick=run
  return b
}
function reasons(item){
  return item.reasons.map(r=>[ts(r.message),...r.files||[]].join('\n')).join('\n')
}
export function confirmation(items){
  return items.map(i=>i.ok?[tr('分支 {0}：改动已全部合并到主线。',i.branch),
    i.path?tr('将删除此文件夹：{0}',i.path):tr('只有分支名，没有文件夹'),
    ...i.caches?.length?[tr('同时删除可重新安装的文件：{0}',i.caches.join(sep.list))]:[]].join('\n'):i.branch+'\n'+reasons(i)).join('\n\n')
}
function confirm(items){
  return new Promise(resolve=>{
    const d=el('dialog',null,'ask'),foot=el('div'),ok=items.every(x=>x.ok)
    const title=el('h2',ok?tr('清理 {0} 条分支？',items.length):tr('暂无法清理'))
    d.setAttribute('aria-label',title.textContent)
    d.append(title,el('p',confirmation(items),'tree-detail'))
    const cancel=button(ok?tr('取消'):tr('知道了'),()=>d.close())
    foot.append(cancel)
    if(ok){
      d.append(el('p',tr('聊天记录会保留，但这几轮将无法再撤回。')))
      const del=button(tr('移除'),()=>d.close('delete'))
      del.className='danger'
      foot.append(del)
    }
    d.append(foot)
    d.onclose=()=>{d.remove();resolve(d.returnValue==='delete')}
    document.body.append(d)
    d.showModal()
    cancel.focus()
  })
}

export function actions({api,notify,refresh,desktop}){
  const lists=new Map() // 状态台隔几秒重画一次，列表没变就沿用，免得正勾着就收起来
  async function check(repo,branches){
    const items=[]
    for(let i=0;i<branches.length;i+=50){
      const q=new URLSearchParams({repo:repo.id})
      for(const b of branches.slice(i,i+50))q.append('branch',b.branch)
      items.push(...(await api('/api/worktrees/check?'+q)).items)
    }
    return items
  }
  async function clean(repo,items){
    if(!items.length||!await confirm(items))return
    const failures=[]
    try{
      for(let i=0;i<items.length;i+=50){
        const batch=items.slice(i,i+50).map(({branch,head,path,caches})=>({branch,head,path,caches}))
        const {results}=await api('/api/worktrees/clean',{repo:repo.id,items:batch},'POST')
        for(const r of results)if(!r.ok)failures.push(r.branch+' '+ts(r.message))
      }
      if(failures.length)notify(failures.join('\n'))
    }catch(e){notify(e.message)}
    finally{lists.delete(repo.id);refresh()}
  }
  function reveal(node,p){
    if(p&&desktop?.inApp&&!desktop.embedded)node.append(button(tr('打开文件夹'),()=>desktop.ask('reveal',{path:p})))
  }
  function single(panel,repo,b){
    const btn=button(tr('清理…'),async()=>{
      btn.disabled=true
      try{await clean(repo,await check(repo,[b]))}
      catch(e){notify(e.message)}
      finally{btn.disabled=false}
    })
    panel.append(btn)
    reveal(panel,b.path)
  }
  function history(card,repo){
    const now=JSON.stringify(repo.merged),last=lists.get(repo.id)
    if(!repo.merged.length)lists.delete(repo.id)
    else if(last?.now===now)card.append(last.old)
    else{
      const old=el('details'),body=el('div')
      old.append(el('summary',tr('{0} 条旧分支已全部合并到主线',repo.merged.length)),body)
      card.append(old)
      lists.set(repo.id,{now,old})
      let version=0
      old.ontoggle=async()=>{
        const v=++version
        if(!old.open)return
        body.replaceChildren(el('p',tr('正在检查…')))
        try{
          const items=await check(repo,repo.merged)
          if(v!==version)return
          body.replaceChildren()
          const picks=new Set(),go=button('',async()=>{
            go.disabled=true
            await clean(repo,selected(items,picks))
            count()
          })
          function count(){
            go.disabled=!picks.size
            go.textContent=tr('清理选中的 {0} 条',picks.size)
          }
          for(const [i,item] of items.entries()){
            const row=el('div',null,'tree-choice'),label=el('label')
            if(item.ok){
              const box=el('input')
              box.type='checkbox'
              box.checked=!!repo.merged[i].pick&&!item.path
              box.onchange=()=>{if(box.checked)picks.add(item.branch);else picks.delete(item.branch);count()}
              box.onchange()
              label.append(box)
            }
            label.append(item.branch)
            row.append(label,el('small',item.path?tr('将一并删除文件夹 {0}',item.path):tr('只有分支名，没有文件夹')))
            if(!item.ok)row.append(el('small',reasons(item),'tree-detail'))
            reveal(row,item.path)
            body.append(row)
          }
          count()
          body.append(go)
        }catch(e){if(v===version)body.textContent=e.message}
      }
    }
    for(const r of repo.removed||[]){
      const row=el('div',r.branch,'tree-choice')
      const restore=button(tr('恢复分支'),async()=>{
        restore.disabled=true
        try{await api('/api/worktrees/restore',{id:r.id},'POST');refresh()}
        catch(e){notify(e.message);restore.disabled=false}
      })
      row.append(restore)
      card.append(row)
    }
  }
  return {single,history}
}
