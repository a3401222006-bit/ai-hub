function el(tag,cls,value){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(value!=null)node.textContent=value
  return node
}

export function lanesView({data,t=s=>s,faces,onOpen,onFiles,open,onToggle}){
  const view=el('div','lanes')
  const tr=(s,vars)=>t(s,vars).replace(/\{(\w+)\}/g,(m,k)=>vars[k]??m)
  let current
  function expand(item){
    if(current){
      current.button.setAttribute('aria-expanded','false')
      current.panel.remove()
    }
    current=item
    if(!item)return
    const {button,panel,b,repo}=item
    button.setAttribute('aria-expanded','true')
    button.after(panel)
    panel.replaceChildren(el('strong','',tr('{n} 条会话',{n:b.sessionCount})))
    for(const s of b.sessions){
      const link=el('button','',s.title||t('未命名会话'))
      link.type='button'
      link.onclick=()=>onOpen(s.threadId)
      panel.append(link)
    }
    const list=el('div','',t('加载中…'))
    list.setAttribute('aria-live','polite')
    panel.append(el('strong','',t('改动文件')),list)
    async function load(){
      try{
        const {files,more}=await onFiles(repo.id,b.branch)
        list.textContent=files.length?'':t('没有改动文件')
        for(const f of files)list.append(el('div','',tr('{status} {path}（{state}）',{
          status:f.status,path:f.path,state:f.committed?t('已存档'):t('没存档')
        })))
        if(more)list.append(el('div','',tr('还有 {n} 个文件',{n:more})))
      }catch{list.textContent=t('加载失败，请重新展开')}
    }
    load()
  }
  for(const repo of data.repos){
    const card=el('section','lane-repo'),header=el('header')
    header.append(el('strong','',repo.name),el('span','',tr('{a} 个工作文件夹 · {b} 条分支',{a:repo.worktrees,b:repo.branches})))
    card.append(header)
    view.append(card)
    const forks=[...new Set(repo.lanes.map(b=>b.forkAt))].sort((a,b)=>a-b)
    const rows=[repo.main,...repo.lanes].map((b,i)=>{
      const row=el('div','lane-row'),track=el('div','lane-track'),button=el('button','lane-button')
      const panel=el('div','lane-panel'),item={button,panel,b,repo}
      button.type='button'
      button.setAttribute('aria-expanded','false')
      const name=el('strong','',b.branch)
      name.title=b.branch
      button.append(name,el('span','',i?tr('多 {a} 次 · 落后 {b} 次',{a:b.ahead,b:b.behind}):t('主线')))
      if(b.dirty)button.append(el('span','',tr('{n} 个文件没存档',{n:b.dirty})))
      for(const s of b.sessions)if(s.running&&faces){
        const face=faces(s.provider)
        face.classList.add('lane-busy')
        track.append(face)
      }
      row.append(track,button)
      card.append(row)
      button.onclick=()=>{
        expand(current===item?null:item)
        onToggle?.(current?{repoId:repo.id,branch:b.branch}:null)
      }
      if(open?.repoId===repo.id&&open.branch===b.branch)expand(item)
      return {b,track}
    })
    // 展开后行距会变，按实际行中心重画分叉
    function draw(){
      const top=rows[0].track.getBoundingClientRect()
      if(!top.width)return
      for(const [i,{track,b}] of rows.entries()){
        track.querySelector('svg')?.remove()
        const box=track.getBoundingClientRect(),y=box.top-top.top,w=box.width-8
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
        svg.setAttribute('aria-hidden','true')
        svg.setAttribute('height',y+12)
        svg.setAttribute('width',box.width)
        function shape(tag,attrs){
          const node=document.createElementNS(svg.namespaceURI,tag)
          for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v)
          svg.append(node)
        }
        const x=5+forks.indexOf(b.forkAt)*w*.45/Math.max(1,forks.length-1)
        shape('path',{d:i?'M'+x+' 6 C'+(x+20)+' 6 '+x+' '+(y+6)+' '+(x+24)+' '+(y+6)+' H'+w:'M2 6 H'+w,
          'stroke-dasharray':b.dirty?'5 4':'none'})
        for(let j=0;j<Math.min(5,b.ahead);j++)shape('circle',{cx:w-22-j*9,cy:y+6,r:3})
        track.prepend(svg)
      }
    }
    const observer=new ResizeObserver(draw)
    observer.observe(card)
    for(const {track} of rows)observer.observe(track)
    if(repo.merged.length){
      const old=el('details')
      old.append(el('summary','',tr('{n} 条旧分支已经全部合进主线',{n:repo.merged.length})))
      for(const b of repo.merged)old.append(el('div','',b.branch))
      card.append(old)
    }
  }
  return view
}
