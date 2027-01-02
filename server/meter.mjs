// 按量计费的 AI 没有「剩多少额度」，改看花了多少。钱是用记下的 token 数乘公开价格估的。
export function rate(price,model,at){
  const name=String(model??'').split('/').at(-1)
  if(!price||!Object.hasOwn(price.models,name))return null
  const m=price.models[name]
  const p=price.peak
  if(!p)return m
  const d=new Date(at+p.zone*3600000),h=d.getUTCHours()
  const busy=p.days.includes(d.getUTCDay())&&p.hours.some(([a,b])=>h>=a&&h<b)
  return busy?m.map(x=>x*p.times):m
}
export function meters(db,agents,now=Date.now()){
  const t=new Date(now),day=i=>new Date(t.getFullYear(),t.getMonth(),t.getDate()+i)
  const month=+new Date(t.getFullYear(),t.getMonth(),1),starts=Array.from({length:7},(_,i)=>+day(i-6))
  const rows=db.prepare('SELECT u.key,u.at,u.model,u.tok_new input,u.tok_cache cache,u.tok_out output FROM natives n JOIN usage u ON u.native_ref=n.id WHERE n.provider=? AND u.at>=? AND u.at<?')
  const empty=()=>({cost:0,tokens:0,count:0})
  return Object.fromEntries(agents.map(({id,price,balance=null})=>{
    const days=starts.map(at=>({day:stamp(new Date(at)),...empty()})),total=empty(),seen=new Set()
    let unpriced=0
    for(const r of rows.iterate(id,Math.min(month,starts[0]),+day(1))){
      if(seen.has(r.key))continue
      seen.add(r.key)
      const m=rate(price,r.model,r.at)
      const cost=m?(r.input*m[0]+r.cache*m[1]+r.output*m[2])/1e6:0
      if(!m)unpriced++
      const into=[r.at>=month&&total,days[starts.findLastIndex(s=>r.at>=s)]]
      for(const a of into)if(a){a.cost+=cost;a.tokens+=r.input+r.output;a.count++}
    }
    return [id,{unit:price?.unit??null,page:price?.page??null,days,month:total,unpriced,balance}]
  }))
}
const stamp=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
