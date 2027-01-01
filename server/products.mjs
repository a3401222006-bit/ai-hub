import path from 'node:path'
import {mask} from './mask.mjs'
import {showWidget,splitWidgets} from '../web/widget-markers.js'

const deliverable=/\.(html?|md|pdf|png|jpe?g|gif|webp|svg|mp4|webm|mp3|wav|csv|docx|xlsx|pptx)$/i
const publish=/^(?:mcp__claude-artifacts__)?(?:publish_files|publish_version|edit_version)$/
const artifact=/https:\/\/claude\.ai\/(?:[^\s"'<>\\]*\/)?artifacts?\/[a-z0-9-]{8,}(?=[/?#\s"'<>\\)\]}]|$)[^\s"'<>\\)\]}]*/i
const titleOf=s=>s?.match(/"title"\s*:\s*"([^"]+)"/)?.[1]
const fold=s=>process.platform==='linux'?s:s.toLowerCase() // Windows 和 Mac 的磁盘默认不分大小写

async function* extract(i,cwd,input,full){
  const name=i.tool_name
  if(i.kind==='message'){
    for(const w of splitWidgets(i.text))if(typeof w==='object')yield {kind:'widget',n:w.n,title:w.title||'互动演示'}
    return
  }
  const page=name==='Artifact'||publish.test(name)
  let out=i.tool_output??''
  if((page||name.startsWith('mcp__')||name==='McpToolCall')&&full&&i.truncated&&out.length===4000&&i.output_offset!=null){
    try{out=full({...i,path:i.log}).toolOutput??out}catch{}
  }
  if(!page&&name!=='SendUserFile'&&!showWidget(name)&&!['Write','write_file','FileChange'].includes(name)){
    if(!name.startsWith('mcp__')&&name!=='McpToolCall')return
    const url=out.replaceAll('\\"','"').match(/"artifactUrl"\s*:\s*"(https:\/\/claude\.ai\/[^"\s]+)"/)?.[1]
    if(url&&url.match(artifact)?.[0]===url)yield {kind:'link',n:0,url,title:titleOf(out)||titleOf(i.tool_input)||'在线文档'}
    return
  }
  let x=await input(i).catch(()=>null)
  if(typeof x==='string')try{x=JSON.parse(x)}catch{return}
  if(showWidget(name)){
    yield {kind:'widget',n:0,title:typeof x?.title==='string'&&x.title||'互动演示'}
    return
  }
  if(!x||typeof x!=='object')return
  function local(file,n,explicit){
    if(typeof file!=='string'||!file.trim())return
    if(!path.isAbsolute(file)&&(!cwd||!path.isAbsolute(cwd)))return
    // 设备前缀和盘符相对路径在 resolve 后可能看着像普通文件。
    if(/^[\\/]{2}|^[a-z]:(?![\\/])/i.test(file)||!path.isAbsolute(file)&&file.includes(':')){
      if(explicit)return {kind:'file',n,title:path.basename(file),inside:false,path:file}
      return
    }
    const full=path.resolve(cwd||'',file)
    const rel=cwd&&path.isAbsolute(cwd)?path.relative(cwd,full):null
    const inside=!!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
    if(!explicit&&(!inside||!deliverable.test(full)))return
    return {kind:'file',n,path:full,inside,title:path.basename(full)}
  }
  if(name==='SendUserFile'){
    if(!Array.isArray(x.files))return
    for(const [n,f] of x.files.entries()){
      const row=local(typeof f==='string'?f:f?.path??f?.file_path,n,true)
      if(row)yield {...row,note:String(f?.caption??x.caption??'').slice(0,200)}
    }
  }else if(page){
    if(name==='Artifact'&&(x.action!=='publish'||x.asset===true))return
    const url=out.match(artifact)?.[0]??JSON.stringify(x).match(artifact)?.[0]
    if(!url)return
    const index=Array.isArray(x.files)&&x.files.find(f=>f?.as==='index.html')
    const original=local(name==='Artifact'?x.file_path:index?.path??index?.file_path,0,true)
    yield {...original,kind:'link',n:0,url,title:x.title||titleOf(out)||'发布的网页'}
  }else if(name==='FileChange'){
    const files=x.changes??x
    const entries=Array.isArray(files)?files.map(c=>[c?.path,c]):Object.entries(files)
    for(const [n,[key,c]] of entries.entries()){
      if(!c||typeof c!=='object'||['delete','remove','gone'].includes(c.kind?.type??c.kind??c.type))continue
      const row=local(c.file_path??c.path??key,n,false)
      if(row)yield row
    }
  }else{
    const row=local(x.file_path??x.path??x.TargetFile,0,false)
    if(row)yield row
  }
}

export async function products(db,id,cwd,action,q,input,full,open){
  const one=action==='product',items=[],seen=new Set()
  const sql=`SELECT i.id,i.kind,i.ord,i.created_at,i.text,i.tool_name,i.tool_input,i.tool_output,
    i.truncated,i.raw_offset,i.output_offset,i.native_key,v.provider,v.path log FROM items i JOIN natives v ON v.id=i.native_ref
    WHERE i.thread_id=? AND coalesce(lower(i.tool_status),'') NOT IN ('failed','error','declined')
    AND ((i.kind='message' AND i.author='codex' AND instr(i.text,'\ue200visualize'))
      OR (i.kind='tool' AND (i.tool_name IN ('SendUserFile','Artifact','Write','FileChange','write_file',
        'publish_files','publish_version','edit_version','show_widget') OR i.tool_name GLOB '*__show_widget'
        OR i.tool_name GLOB 'mcp__claude-artifacts__*' OR instr(i.tool_output,'artifactUrl')
        OR (i.truncated AND (i.tool_name GLOB 'mcp__*' OR i.tool_name='McpToolCall') AND length(i.tool_output)=4000))))
    ${one?'AND i.id=?':'ORDER BY i.ord DESC'}`
  const rows=db.prepare(sql).iterate(id,...one?[q.get('item')]:[])
  for(const i of rows){
    for await(const row of extract(i,cwd,input,full)){
      if(one){
        if(String(row.n)===q.get('n'))return open(row.path)
        continue
      }
      const keys=[row.url,row.path&&fold(row.path)].filter(Boolean)
      if(keys.some(k=>seen.has(k)))continue
      for(const k of keys)seen.add(k)
      items.push({...row,key:i.id+':'+row.n,item:i.id,ord:i.ord,at:i.created_at,provider:i.provider,
        title:mask(row.title),note:mask(row.note),path:mask(row.path),url:mask(row.url)})
      if(items.length===200)return {items}
    }
  }
  return one?open():{items}
}
