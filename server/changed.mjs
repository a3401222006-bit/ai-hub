export function changed(db){
  const head=db.prepare("SELECT max(seq) seq,(SELECT value FROM meta WHERE key='events_pruned_to') low FROM events")
  const rows=db.prepare('SELECT DISTINCT thread_id FROM events WHERE seq>? AND thread_id IS NOT NULL')
  let last
  return ()=>{
    const {seq,low}=head.get(),prev=last
    last=seq??Number(low??0)
    if(prev==null||prev<Number(low)||last<prev)return null
    return last===prev?[]:rows.all(prev).map(r=>r.thread_id)
  }
}

const messages=new WeakMap()
function load(db){
  const changes=changed(db),threads=new Map()
  const sql="SELECT n,thread_id,text,created_at FROM items WHERE kind='message'"
  const all=db.prepare(sql),one=db.prepare(sql+' AND thread_id=?')
  return (term,id)=>{
    const ids=changes()
    if(!ids)threads.clear()
    function read(rows){
      for(const r of rows){
        let group=threads.get(r.thread_id)
        if(!group)threads.set(r.thread_id,group=[])
        group.push({n:r.n,at:r.created_at,text:(r.text??'').toLowerCase()})
      }
    }
    if(!ids)read(all.iterate())
    else for(const key of ids){
      threads.delete(key)
      read(one.iterate(key))
    }
    const hits=[],needle=term.toLowerCase()
    for(const [key,group] of id?[[id,threads.get(id)??[]]]:threads){
      let latest,count=0
      for(const r of group)if(r.text.includes(needle)){
        if(id!==null)hits.push(r.n)
        else{
          count++
          if(!latest||r.at!=null&&(latest.at==null||r.at>latest.at))latest=r
        }
      }
      if(latest)hits.push([latest.n,count,key,latest.at])
    }
    return JSON.stringify(hits)
  }
}
export function searchTerm(db,term,id){
  if(Array.from(term).length>=3)return ['i.n IN (SELECT rowid FROM items_fts WHERE items_fts MATCH ?)','"'+term.replaceAll('"','""')+'"']
  if(!messages.has(db))messages.set(db,load(db))
  // HTTP 不带会话时只要每组最新一条，派活搜索要所有命中。
  if(id===null)return ['i.n=hit.n',messages.get(db)(term,id)]
  return ['i.n IN (SELECT value FROM json_each(?))',messages.get(db)(term,id)]
}
