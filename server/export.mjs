import {setImmediate} from 'node:timers/promises'
import {pipeline} from 'node:stream/promises'
import {DatabaseSync} from 'node:sqlite'
import {mask} from './mask.mjs'
import {widgetText} from '../web/widget-markers.js'

export function readItems(db,id,start,end){
  const items=db.prepare(`SELECT id,ord,kind,author,text,tool_name toolName,tool_status toolStatus,
    tool_input toolInput,tool_output toolOutput,truncated,created_at createdAt,
    (SELECT model FROM turns WHERE id=items.turn_id) model
    FROM items WHERE thread_id=? AND ord>=? AND ord<? ORDER BY ord LIMIT 300`).all(id,start,end)
  for(const item of items){
  item.truncated=!!item.truncated
  // 入库时截到 4000 字，密钥可能正好被切断，剩下半截 mask() 认不出来
  if(item.truncated)for(const k of ['toolInput','toolOutput'])if(item[k]?.length===4000)
   item[k]=item[k].replace(/(?:\bBearer\s+|(?<![\w-])(?:sk-|gh[pousr]_|github_pat_|AKIA|AIza|xox[a-z]-|eyJ))[^\s"'\\]*$/,'[已遮住]')
 }
  return items
}

const names={claude:'Claude',codex:'GPT',antigravity:'Gemini',user:'你',peer:'其他会话'}
const date=ms=>ms==null?'':new Date(ms).toLocaleString('zh-CN')
const json=value=>JSON.stringify(value,(_,v)=>mask(widgetText(v)))
function markdown(i){
  if(i.kind==='message')return `## ${names[i.author]??mask(i.author)} · ${date(i.createdAt)}\n\n${mask(i.text)??''}\n\n`
  if(i.kind!=='tool')return ''
  return '运行命令：'+mask([i.toolName,i.toolInput].filter(Boolean).join(' ')).replace(/[\r\n]+/g,' ')+'\n\n'
}

export async function exportThread(main,res,t,format){
  const db=new DatabaseSync(main.location(),{readOnly:true,timeout:5000}) // 单独一个只读连接，导出途中会话被重新导入也不会串
  try{
  db.exec('BEGIN')
  const max=db.prepare('SELECT max(ord) m FROM items WHERE thread_id=?').get(t.id).m??0
  const md=format==='md'
  res.writeHead(200,{'Content-Type':(md?'text/markdown':'application/json')+'; charset=utf-8','Cache-Control':'no-store'})
  async function* chunks(){
    yield md?`# ${mask(t.title)}\n\nAI：${(t.providers??[t.provider]).map(p=>names[p]??mask(p)).join('、')}  \n项目：${mask(t.project)||'无'}  \n导出时间：${date(Date.now())}\n\n`:
      `{"thread":${json(t)},"items":[`
    let start=1
    while(start<=max&&!res.destroyed){
      const rows=readItems(db,t.id,start,max+1)
      if(md)for(const i of rows)i.text=widgetText(i.text)
      if(!rows.length)break
      yield md?rows.map(markdown).join(''):(start===1?'':',')+rows.map(json).join(',')
      start=rows.at(-1).ord+1
      await setImmediate()
    }
    if(!md)yield ']}'
  }
  await pipeline(chunks(),res)
  }finally{db.close()}
}
