// 只拿正在跑的标题和关系，别把整段对话发给桌面。
export function overlay(chat){
  const {db,active,reviews}=chat
  const title=db.prepare('SELECT title FROM threads WHERE id=?')
  const running=Array.from(active,([threadId,{o}])=>({
    threadId,provider:o.provider,title:title.get(threadId)?.title
  }))
  const links=[]
  for(const [id,{row}] of reviews.jobs){
    if(row.reviewer && ['reviewing','fixing'].includes(row.status))
      links.push({from:chat.current(id)?.provider,to:row.reviewer})
  }
  const quotas=db.prepare('SELECT provider,pool,used_pct usedPct,resets_at resetsAt,max(taken_at) takenAt FROM quotas GROUP BY provider,pool').all()
  const pending=reviews.inbox().items.filter(i=>i.kind!=='done').map(({threadId,title,provider,kind})=>({threadId,title,provider,kind}))
  return {providers:['claude','codex','antigravity'],quotas,running,links,pending}
}
