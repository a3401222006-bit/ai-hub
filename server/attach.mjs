import fs from 'node:fs'
import path from 'node:path'
import {uid} from './db.mjs'
import {HubError} from './snapshot.mjs'

const types={png:'image/png',jpg:'image/jpeg',webp:'image/webp',gif:'image/gif'}
// uid() 在 UUID 的版本位前插了 7，后面的 4 也保留下来。
const valid=/^[0-9a-f]{8}-[0-9a-f]{4}-74[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const limit=10*1024*1024
function format(data){
  const head=data.subarray(0,12).toString('hex')
  if(head.startsWith('89504e470d0a1a0a'))return 'png'
  if(head.startsWith('ffd8ff'))return 'jpg'
  if(/^52494646.{8}57454250/.test(head))return 'webp'
  if(/^474946383[79]61/.test(head))return 'gif'
}
export async function attachment(req,res,send,dir,id){
  try{
    if(req.method==='GET'&&id){
      const pic=lookup(dir,id)
      if(!pic)return send(404)
      const data=await fs.promises.readFile(pic.path)
      res.writeHead(200,{'Content-Type':pic.type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'})
      return res.end(data)
    }
    if(req.method!=='POST'||id!==undefined)return send(405)
    const chunks=[]
    let size=0
    // 先把错误送回去再关连接，否则浏览器只能看到网络断开。
    for await(const chunk of req.iterator({destroyOnReturn:false})){
      size+=chunk.length
      if(size>limit){
        res.setHeader('Connection','close')
        return send(413,{message:'单张图片不超过 10 MB。'})
      }
      chunks.push(chunk)
    }
    const data=Buffer.concat(chunks),ext=format(data)
    if(!ext)return send(415,{message:'请粘贴 PNG、JPEG、WebP 或 GIF 格式的图片。'})
    await fs.promises.mkdir(dir,{recursive:true})
    if(!fs.lstatSync(dir).isDirectory())throw new Error('图片目录无效')
    const key=uid(),tmp=path.join(dir,key+'.tmp')
    try{
      await fs.promises.writeFile(tmp,data,{flag:'wx'})
      await fs.promises.rename(tmp,path.join(dir,key+'.'+ext))
    }finally{await fs.promises.rm(tmp,{force:true})}
    send(201,{id:key,type:types[ext],size})
  }catch{if(!res.headersSent)send(500,{message:'图片保存失败，请重新粘贴。'})}
}
function lookup(dir,id){
  if(typeof id!=='string'||!valid.test(id)||!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())return
  for(const [ext,type] of Object.entries(types)){
    const file=path.join(dir,id+'.'+ext)
    if(fs.lstatSync(file,{throwIfNoEntry:false})?.isFile())return {path:file,type}
  }
}
export function pictures(dir,ids=[]){
  if(!Array.isArray(ids)||ids.length>6)throw new HubError(400,'bad_images','一次最多添加 6 张图片。')
  return ids.map(id=>{
    const pic=lookup(dir,id)
    if(!pic)throw new HubError(400,'bad_image','未找到该图片，请重新粘贴。')
    return pic
  })
}
export function recover(q){
  return q.images?.length?[q.text,'有 '+q.images.length+' 张图片需要重新粘贴'].filter(Boolean).join('\n'):q.text
}
export async function cleanPictures(dir,days,active,sending=new Map()){
  if(!days||!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())return
  const cutoff=Date.now()-days*86400000
  const names=await fs.promises.readdir(dir),keep=new Set()
  // 复核结束前，发来的话还没进队列，也得留着。
  function keepFor(q){for(const p of q.images??[])keep.add(p.path)}
  for(const r of active.values()){keepFor(r.o);r.queue.forEach(keepFor)}
  for(const pending of sending.values())pending.forEach(keepFor)
  for(const name of names){
    const [id,ext,extra]=name.split('.')
    if(!valid.test(id)||extra!==undefined||!Object.hasOwn(types,ext))continue
    const file=path.join(dir,name)
    try{
      if(fs.lstatSync(file).mtimeMs>=cutoff)continue
      if(!keep.has(file))fs.unlinkSync(file)
    }catch(e){if(e.code!=='ENOENT')console.error('图片删除失败',e.message)}
  }
}
