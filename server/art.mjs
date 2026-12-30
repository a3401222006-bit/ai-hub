// 外接 AI 自己画的表情和小鱼：一家一个文本文件，桌面水滴和网页用同一份。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as acp from './runners/acp.mjs'
import * as openai from './runners/openai.mjs'

export const NAMES=['离线1','用完1','用完2','用完3','撞1','撞2','撞3','拖1','拖2','等你定1','等你定2','等你定3','做完1','做完2','做完3','做完4',
  '说话1','说话2','说话3','倾听1','倾听2','干活1','干活2','干活3','干活4','干活5','低额度1','低额度2',
  '待机1','待机2','待机3','待机4','待机5','待机6','待机7','待机8','犯困1','睡着1','睡着2']
const need={M:2,L:2,Q:4,C:6,Z:0,E:4}
const shorten=n=>String(Math.round(n*100)/100)
// 换成统一写法：一个命令一个字母，数字之间一个空格。认不出就报错。
function shape(d,inside){
  const tokens=d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)|[^\s,]/g)??[],out=[]
  let op='',points=0
  for(let i=0;i<tokens.length;){
    if(/^[A-Za-z]$/.test(tokens[i])){
      op=tokens[i++]
      if(!Object.hasOwn(need,op))throw Error('命令只能用 M L Q C Z E，不能用 '+op)
      if(op==='Z'){out.push('Z');op='';continue}
    }
    if(!op)throw Error('命令要以字母开头')
    const n=tokens.slice(i,i+need[op]).map(Number)
    if(n.length<need[op]||n.some(x=>!Number.isFinite(x)))throw Error(op+' 后面要跟 '+need[op]+' 个数字')
    i+=need[op]
    if(op==='E'){
      if(out.length||i<tokens.length)throw Error('椭圆 E 要单独写一行')
      if(!(shorten(n[2])>0&&shorten(n[3])>0))throw Error('椭圆的半径要大于 0')
      for(const [x,y] of [[n[0]-n[2],n[1]],[n[0]+n[2],n[1]],[n[0],n[1]-n[3]],[n[0],n[1]+n[3]]])inside(x,y)
    }else{
      if(!out.length&&op!=='M')throw Error('路径要从 M 开始')
      for(let k=0;k<n.length;k+=2)inside(n[k],n[k+1])
    }
    out.push(op,...n.map(shorten))
    points++
    if(op==='M')op='L'
  }
  if(!points||points>40||out[0]==='M'&&points<2)throw Error('形状太少或太多')
  return out.join(' ')
}
const FACE=new Set(['eye','pupil','brow','mouth','cheek','still','float','drop','burst','rise'])
function faceRow(line){
  const f=line.split('|').map(s=>s.trim())
  if(f.length!==4)throw Error('一行要有 4 格，用 | 隔开')
  if(!FACE.has(f[0]))throw Error('不认识部位 '+f[0])
  const color=/^(ink|white)$/.test(f[1])?f[1]:f[1].replace(/^#/,'').toUpperCase()
  if(!/^(ink|white|[A-F\d]{6})$/.test(color))throw Error('颜色要写 ink、white 或六位十六进制')
  const w=/^s(\d(?:\.\d+)?)$/.exec(f[2])
  if(f[2]!=='fill'&&!(w&&w[1]>=1&&w[1]<=4))throw Error('画法要写 fill 或 s1 到 s4')
  return [f[0],color,f[2],shape(f[3],(x,y)=>{if(Math.hypot(x,y)>17.6)throw Error('超出半径 17 的圆：'+x+' '+y)})].join('|')
}
function fishRow(line){
  const f=line.split('|').map(s=>s.trim())
  if(f.length!==4)throw Error('一行要有 4 格，用 | 隔开')
  if(!['tail','body','fin','eye'].includes(f[0]))throw Error('不认识部位 '+f[0])
  const color=f[1].replace(/^#/,'').toUpperCase()
  if(!/^[A-F\d]{6}$/.test(color))throw Error('颜色要写六位十六进制')
  if(!/^(1|0?\.\d+)$/.test(f[2])||f[2]<.2)throw Error('透明度要在 0.2 到 1 之间')
  return [f[0],color,f[2].replace(/^\./,'0.'),shape(f[3],(x,y)=>{if(x<0||x>120||y<0||y>80)throw Error('超出 120×80 的画布：'+x+' '+y)})].join('|')
}
// 一段一段地收：合格的留下，不合格的记下为什么
export function parse(text){
  const faces={},errors={}
  let fish=null,note=''
  text=String(text).replace(/\r/g,'')
  note=/^#\s*设定[:：]\s*(.{1,120})/m.exec(text)?.[1].trim()??''
  for(const block of text.split(/^\s*@/m).slice(1)){
    const [title,...lines]=block.split('\n')
    const name=title.trim(),rows=lines.map(l=>l.trim()).filter(l=>/^[A-Za-z]+\s*\|/.test(l))
    try{
      if(name.startsWith('小鱼')){
        const label=name.slice(2).trim()
        if(!/^[\p{L}\p{N}]{1,8}$/u.test(label))throw Error('要给小鱼起个 1–8 个字的名字，写成 @小鱼 名字')
        const shapes=rows.map(fishRow)
        if(shapes.length<4||shapes.length>16)throw Error('要 4–16 个形状')
        for(const part of ['tail','body','eye'])if(!shapes.some(s=>s.startsWith(part+'|')))throw Error('缺 '+part)
        const eyes=shapes.filter(s=>s.startsWith('eye|')).map(s=>/\|E (\S+)/.exec(s)?.[1])
        if(eyes.some(x=>!(x>60)))throw Error('头要朝右，眼睛要用 E 画，而且在 x 大于 60 的地方')
        fish={name:label,shapes}
        delete errors['小鱼']
      }else if(NAMES.includes(name)){
        const shapes=rows.map(faceRow)
        if(shapes.length<2||shapes.length>14)throw Error('要 2–14 个形状')
        faces[name]=shapes
        delete errors[name]
      }
    }catch(e){errors[name.startsWith('小鱼')?'小鱼':name]=e.message}
  }
  return {faces,fish,errors,note}
}
export function problems({faces,fish,errors}){
  const seen=new Map(),out=[]
  for(const n of NAMES){
    if(!faces[n]){out.push(n+'：'+(errors[n]??'没有画'));continue}
    const key=faces[n].join()
    if(seen.has(key))out.push(n+'：和 '+seen.get(key)+' 一模一样')
    else seen.set(key,n)
  }
  if(!fish)out.push('小鱼：'+(errors['小鱼']??'没有画'))
  return out
}
export const print=({faces,fish,note})=>(note?'# 设定：'+note+'\n':'')+NAMES.map(n=>'@'+n+'\n'+faces[n].join('\n')+'\n').join('')+'@小鱼 '+fish.name+'\n'+fish.shapes.join('\n')+'\n'

const files=(dir,id)=>({mine:path.join(dir,id+'.art.txt'),old:path.join(dir,id+'.art.old.txt'),bundled:path.join(import.meta.dirname,'art',(id==='deepseek'?'dsh':id)+'.txt')})
const cache=new Map()
export function load(dir,id){
  const f=files(dir,id)
  for(const file of [f.mine,f.bundled])try{
    const s=fs.statSync(file),tag=s.mtimeMs+'/'+s.size
    if(!s.isFile()||s.size>131072)continue
    if(cache.get(file)?.tag!==tag){
      const p=parse(fs.readFileSync(file,'utf8')),wrong=problems(p)
      cache.set(file,{tag,text:wrong.length?null:print(p),wrong})
    }
    const {text,wrong}=cache.get(file)
    if(text)return {text,back:fs.existsSync(f.old)||file===f.mine&&fs.existsSync(f.bundled)}
    if(file===f.mine)return {text:null,wrong}
  }catch(e){if(e.code!=='ENOENT')throw e}
  return {text:null}
}
export function save(dir,id,text){
  const f=files(dir,id),tmp=f.mine+'.tmp'
  fs.writeFileSync(tmp,text)
  if(fs.existsSync(f.mine))fs.renameSync(f.mine,f.old)
  fs.renameSync(tmp,f.mine)
  cache.delete(f.mine) // 连着存两次，时间和大小可能都一样
}
export function swap(dir,id){
  const f=files(dir,id),tmp=f.mine+'.tmp',had=fs.existsSync(f.mine)
  if(had)fs.renameSync(f.mine,tmp)
  if(fs.existsSync(f.old))fs.renameSync(f.old,f.mine)
  if(had)fs.renameSync(tmp,f.old)
  cache.delete(f.mine)
}

export const guide=()=>fs.readFileSync(path.join(import.meta.dirname,'art','guide.md'),'utf8')
// 让它自己画：把说明和素材发给它，逐张检查，不合格的让它重画，最多三轮
export async function draw({home,agent,cmd,readOnly,model,signal,onStep=()=>{}}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ai-hub-art-')),cwd=path.join(root,'work')
  const runner=agent.kind==='openai'?openai:acp
  let proc,nativeId,got={faces:{},fish:null,errors:{},note:''}
  const abort=()=>proc?.kill()
  signal.addEventListener('abort',abort,{once:true})
  try{
    fs.mkdirSync(cwd)
    let text=guide()+'\n\n你是 '+agent.name+(agent.color?'，你那颗水滴的颜色是 '+agent.color:'')+'。不要用工具，不要写文件，直接在回答里输出一个代码块，39 张表情和小鱼一次画全。'
    for(let round=1;round<=3;round++){
      signal.throwIfAborted()
      let answer='',seen=-1
      const handle=await runner.run({home:root,keyHome:home,agent,cmd,cwd,nativeId,text,readOnly,model,onNative:id=>nativeId=id,
        onProc:p=>{proc=p;if(signal.aborted)abort()},
        live:{text(t){answer+=t;const n=Object.keys({...got.faces,...parse(answer).faces}).length;if(n!==seen)onStep(seen=n)},tool(){},denied(){}}})
      const r=await handle.done
      signal.throwIfAborted()
      if(r.status!=='done')throw new Error(r.error??'它没画完')
      const p=parse(answer)
      got={faces:{...got.faces,...p.faces},fish:p.fish??got.fish,errors:p.errors,note:got.note||p.note}
      const wrong=problems(got)
      if(!wrong.length)return print(got)
      if(round===3)throw new Error('还有 '+wrong.length+' 张不合格，比如 '+wrong[0])
      for(const w of wrong)delete got.faces[w.split('：')[0]]
      text='下面这些没通过检查，请只重画这些，格式不变，仍然只输出一个代码块：\n'+wrong.join('\n')
    }
  }finally{
    signal.removeEventListener('abort',abort)
    proc?.kill()
    await proc?.exited
    await runner.release({nativeId,cwd})
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5})
  }
}
