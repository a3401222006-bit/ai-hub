import {t as tr} from './i18n.js'

function el(tag,cls,value){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(value!=null)node.textContent=value
  return node
}

export function lanesView({data,faces,onOpen,onFiles,open,onToggle,trees}){
  const view=el('div','lanes')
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
    panel.replaceChildren(el('strong','',tr('{0} 个会话',b.sessionCount)))
    for(const s of b.sessions){
      const link=el('button','',s.title||tr('未命名'))
      link.type='button'
      link.onclick=()=>onOpen(s.threadId)
      panel.append(link)
    }
    const list=el('div','',tr('正在加载…'))
    list.setAttribute('aria-live','polite')
    panel.append(el('strong','',tr('改动的文件')),list)
    async function load(){
      try{
        const {files,more}=await onFiles(repo.id,b.branch)
        list.textContent=files.length?'':tr('没有改动的文件')
        for(const f of files)list.append(el('div','',f.committed?f.path:tr('{0}（未存档）',f.path)))
        if(more)list.append(el('div','',tr('还有 {0} 个文件',more)))
      }catch{list.textContent=tr('加载失败，请收起后重新展开试试。')}
    }
    load()
    if(b!==repo.main)trees?.single(panel,repo,b)
  }
  for(const repo of data.repos){
    const card=el('section','lane-repo'),header=el('header')
    header.append(el('strong','',repo.name),el('span','',[tr('{0} 个工作文件夹',repo.worktrees),tr('{0} 条分支',repo.branches)].join(' · ')))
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
      button.append(name,el('span','',i?[b.ahead&&tr('领先 {0} 次改动',b.ahead),b.behind&&tr('落后 {0} 次',b.behind)].filter(Boolean).join(' · ')||tr('与主线一致'):[tr('主线'),b.tag].filter(Boolean).join(' · ')))
      if(b.dirty)button.append(el('span','',tr('{0} 个文件未存档',b.dirty)))
      for(const id of new Set(b.sessions.filter(s=>s.running).map(s=>s.provider)))track.append(faces(id))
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
      for(const {track} of rows)track.querySelector('.lane-line')?.remove() // 表情球也是 svg，别删错
      const boxes=rows.map(r=>r.track.getBoundingClientRect()) // 先一起量完再画，不来回重排
      for(const [i,{track,b}] of rows.entries()){
        const box=boxes[i],y=box.top-top.top,w=box.width-8
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
        svg.setAttribute('aria-hidden','true')
        svg.setAttribute('class','lane-line')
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
    if(trees)trees.history(card,repo)
    else if(repo.merged.length){
      const old=el('details')
      old.append(el('summary','',tr('{0} 条旧分支已全部合并到主线',repo.merged.length)))
      for(const b of repo.merged)old.append(el('div','',b.branch))
      card.append(old)
    }
  }
  return view
}
