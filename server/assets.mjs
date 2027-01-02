// 网页文件带着内容指纹发：浏览器存过的不再下载，更新后指纹变了自动取新的
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'

const seen=new Map(),sha=(data,to)=>createHash('sha256').update(data).digest(to)
export function mark(file){
  const s=fs.statSync(file),hit=seen.get(file)
  if(hit?.size===s.size&&hit.mtimeMs===s.mtimeMs)return hit.mark
  const mark=sha(fs.readFileSync(file),'hex').slice(0,12)
  seen.set(file,{size:s.size,mtimeMs:s.mtimeMs,mark})
  return mark
}
// 首页：样式和脚本的地址都换成带指纹的。模块之间互相引用靠 importmap 换，不用改各个文件
export function home(web){
  const version=new Map(fs.readdirSync(web).filter(n=>/\.(?:js|css)$/.test(n)).map(n=>['/'+n,'/'+n+'?v='+mark(path.join(web,n))]))
  const map=JSON.stringify({imports:Object.fromEntries([...version].filter(([n])=>n.endsWith('.js')))})
  const first=['/app.js',...fs.readFileSync(path.join(web,'app.js'),'utf8').matchAll(/^} from '(\/[\w-]+\.js)'|^import .* from '(\/[\w-]+\.js)'/gm).map(m=>m[1]??m[2])]
  const html=fs.readFileSync(path.join(web,'index.html'),'utf8')
    .replace(/(src|href)="(\/[\w-]+\.(?:js|css))"/g,(all,k,n)=>version.has(n)?`${k}="${version.get(n)}"`:all)
    .replace('<title>',()=>`<script type="importmap">${map}</script>\n${first.filter(n=>version.has(n)).map(n=>`<link rel="modulepreload" href="${version.get(n)}">`).join('')}\n<title>`)
  return {html,script:"'sha256-"+sha(map,'base64')+"'"}
}
