import fs from 'node:fs'
import {randomBytes} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {mask} from './mask.mjs'
import {showWidget,splitWidgets} from '../web/widget-markers.js'

const limit=1024*1024
const css=fs.readFileSync(new URL('../web/widget.css',import.meta.url),'utf8')
const bridge=fs.readFileSync(new URL('../web/widget-frame.js',import.meta.url),'utf8')
export const cdn='https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://esm.sh https://fonts.googleapis.com https://fonts.gstatic.com https://fonts.bunny.net https://persistent.oaistatic.com/plugins/visualize/'
export const lockNetwork=`for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebTransport']){
  try{Object.defineProperty(window,key,{value:undefined,writable:false,configurable:false})}catch{}
}`

function relay(key){
  const frame=document.querySelector('iframe')
  addEventListener('message',e=>{
    if(e.source===parent)frame.contentWindow.postMessage(e.data,'*',e.ports)
    else if(e.source===frame.contentWindow)parent.postMessage(e.data,'*',e.ports)
  })
  addEventListener('securitypolicyviolation',e=>{
    if(e.effectiveDirective==='frame-src')parent.postMessage({hub:'blocked'},'*')
  })
  const url=new URL(location.href)
  url.searchParams.set('inner',key)
  frame.src=url.href
}

export function shell(host,sandbox,parents,key='1'){
  const nonce=randomBytes(16).toString('base64')
  const policy="sandbox "+sandbox+"; default-src 'none'; frame-src http://"+host+
    "; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; base-uri 'none'; form-action 'none'"+
    (parents?"; frame-ancestors 'self'"+(parents==="'none'"?'':' '+parents):'')
  const html='<!doctype html><style nonce="'+nonce+'">iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>'+
    '<iframe sandbox="'+sandbox+'"></iframe><script nonce="'+nonce+'">('+relay+')("'+key+'")</script>'
  return {html,policy}
}

// 外壳也没有来源，内层检查祖先来源会把它一起拦掉。
export function widgetPolicy(){
  return "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' "+cdn+"; style-src 'unsafe-inline' "+cdn+
    "; font-src data: "+cdn+"; img-src data: blob: "+cdn+"; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'"
}

function inside(dir,file,project=false){
  const rel=path.relative(dir,file)
  return rel&&!path.isAbsolute(rel)&&!rel.split(path.sep).some(s=>s==='..'||project&&s.startsWith('.'))
}
function allowed(i,file,requested){
  let dir=path.dirname(i.path)
  while(dir!==path.dirname(dir)){
    if(/^(?:archived_)?sessions$/i.test(path.basename(dir))){
      const root=path.join(fs.realpathSync.native(path.dirname(dir)),'visualizations')
      if(inside(root,file))return true
      break
    }
    dir=path.dirname(dir)
  }
  if(!i.cwd||!path.isAbsolute(i.cwd))return false
  const cwd=fs.realpathSync.native(i.cwd),home=fs.realpathSync.native(os.homedir())
  if(cwd===path.parse(cwd).root||!path.relative(cwd,home)||inside(cwd,home))return false
  // 链接两端都要检查，避免经隐藏目录里的别名读取项目文件。
  return inside(cwd,file,true)&&inside(i.cwd,requested,true)
}
function codex(i,n){
  const name=splitWidgets(i.text).find(p=>p.n===n)?.path
  if(!name||name.split(/[\\/]/).includes('..')||!/\.html?$/i.test(name))return
  if(!path.isAbsolute(name)&&(!i.cwd||!path.isAbsolute(i.cwd)))return
  const requested=path.isAbsolute(name)?name:path.resolve(i.cwd,name)
  if(process.platform==='win32'&&!/^[a-z]:[\\/][^:]*$/i.test(requested))return
  const file=fs.realpathSync.native(requested)
  if(!/\.html?$/i.test(file)||!allowed(i,file,requested))return
  const stat=fs.statSync(file)
  if(!stat.isFile()||stat.size>limit)return
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0))
  try{
    const opened=fs.fstatSync(fd)
    if(opened.isFile()&&opened.size<=limit&&opened.dev===stat.dev&&opened.ino===stat.ino)return fs.readFileSync(fd,'utf8')
  }finally{fs.closeSync(fd)}
}
export function widget(i,n,dark,line){
  let code
  if(i?.provider==='claude'&&i.kind==='tool'&&showWidget(i.tool_name)&&n===0&&i.raw_offset!=null){
    const fd=fs.openSync(i.path,'r')
    try{
      const block=line(fd,i.raw_offset).message.content.find(b=>b.id===i.native_key&&showWidget(b.name))
      code=block?.input?.widget_code
    }finally{fs.closeSync(fd)}
  }else if(i?.provider==='codex'&&i.kind==='message'&&i.author==='codex')code=codex(i,n)
  if(typeof code!=='string'||!code.trim()||Buffer.byteLength(code)>limit)return
  code=mask(code)
  const tabler=code.includes('ti ti-')?'<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3/dist/tabler-icons.min.css">':''
  const lucide=code.includes('data-lucide')?'<script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js"></script><script>window.lucide?.createIcons({attrs:{width:16,height:16}})</script>':''
  const arrow=code.includes('url(#arrow)')&&!/(?:^|\s)id\s*=\s*["']?arrow(?:["'\s>])/.test(code)?
    '<svg width="0" height="0" style="position:absolute"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" stroke-width="1.5"/></marker></defs></svg>':''
  return '<!doctype html><html data-mode="'+(dark?'dark':'light')+'"><head><meta charset="utf-8"><style>'+css+'</style><script>'+lockNetwork+'\n'+bridge+'</script>'+tabler+'</head><body>'+arrow+code+lucide+'</body></html>'
}
