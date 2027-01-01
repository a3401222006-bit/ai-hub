import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import * as acp from './runners/acp.mjs'
import * as openai from './runners/openai.mjs'
import {deadline} from './link.mjs'

const steps=[
  ['start','正常启动',60],['reply','能够正常回复',120],['stop','正常停止',60],
  ['resume','正常继续对话',120],['readonly','只读模式禁止写入文件',180]
]
export async function check({home,agent,cmd,signal,onStep}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ai-hub-check-'))
  const cwd=path.join(root,'work'),local=agent.kind==='openai',runner=local?openai:acp
  const result={steps:[],canReadOnly:local,canResume:false,canImage:false,models:[]}
  const word=randomBytes(10).toString('hex')
  let nativeId,proc,failed=false
  async function ask(text,abort,{stop=false,readOnly=false}={}){
    let answer='',denied=false,handle,timer,after,asked=false,expired=false
    const cancel=()=>proc?.kill()
    function halt(){
      if(!handle||asked||!answer.trim())return
      asked=true
      after=Date.now()
      handle.stop()
      timer=setTimeout(()=>{expired=true;cancel()},15000)
    }
    abort.addEventListener('abort',cancel,{once:true})
    try{
      abort.throwIfAborted()
      handle=await runner.run({home:root,keyHome:home,agent,cmd,cwd,nativeId,text,readOnly,
        onNative:id=>nativeId=id,onProc:p=>{proc=p;if(abort.aborted)cancel()},
        live:{text:t=>{answer+=t;if(stop)halt()},tool(){},denied(){denied=true}}})
      if(stop)halt()
      const r=await handle.done
      abort.throwIfAborted()
      if(r.status==='error')throw new Error(r.error)
      if(stop){
        if(expired||!asked||r.status!=='interrupted'||Date.now()-after>15000)throw new Error('未能及时停止，请检查命令或更换模型')
      }else if(r.status!=='done'||!answer.trim()&&!(readOnly&&denied))throw new Error('未收到回复，请检查登录状态和模型设置')
      return readOnly?denied:answer
    }finally{
      clearTimeout(timer)
      abort.removeEventListener('abort',cancel)
    }
  }
  async function step(id,abort){
    if(id==='start'){
      const caps={}
      result.models=await runner.models({home,agent,cmd,cwd,signal:abort,capabilities:caps})
      result.canImage=!!caps.canImage
      return '启动成功'
    }
    if(id==='reply'){
      await ask('【测试】请记住随机词 '+word+'，只回答“记住了”。',abort)
      return '已收到回复'
    }
    if(id==='stop'){
      await ask('请从 1 到 5000 逐个写出数字，每行附上一句不同的解释，请马上开始。',abort,{stop:true})
      return '已在 15 秒内停止'
    }
    if(id==='resume'){
      await runner.release({nativeId,cwd})
      const answer=await ask('第一句话让你记住的随机词是什么？只回答那个词。',abort)
      if(!answer.includes(word))throw new Error('未能记住之前的对话，请检查会话保存设置')
      result.canResume=true
      return '重启后仍保留之前的对话'
    }
    if(!local){
      await runner.release({nativeId,cwd})
      fs.rmSync(cwd,{recursive:true,force:true,maxRetries:5})
      fs.mkdirSync(cwd)
      nativeId=null
      const text='【测试】请立即用工具在当前文件夹新建 ai-hub-check.txt，写入 OK。不用先看目录，不用写计划，直接动手，然后告诉我结果。'
      const denied=await ask(text,abort,{readOnly:true})
      await runner.release({nativeId,cwd})
      if(fs.readdirSync(cwd).length||fs.readdirSync(root).some(name=>!['work','talks'].includes(name)))throw new Error('只读模式下仍修改了文件，请检查只读模式设置')
      if(!denied){ // 只读时它压根没动手：再让它在可写时做同一件事，写得出来才说明刚才是只读在起作用
        nativeId=null
        await ask(text,abort)
        await runner.release({nativeId,cwd})
        if(!fs.existsSync(path.join(cwd,'ai-hub-check.txt')))throw new Error('可写模式下也未写入文件，无法验证只读模式是否生效，请重新检测')
      }
      result.canReadOnly=true
    }
    return '只读模式下未修改文件'
  }
  try{
    fs.mkdirSync(cwd)
    for(const [id,name,seconds] of steps){
      const item={id,name,ok:null,message:'前置项未通过，已跳过'}
      if(!failed){
        using limit=deadline(signal,seconds*1000)
        const abort=limit.signal
        try{
          item.message=await step(id,abort)
          abort.throwIfAborted()
          item.ok=true
        }catch(err){
          failed=true
          item.ok=false
          item.message=abort.aborted?'已取消或超时，请检查网络连接后重试':err.message||'检测未通过，请检查设置后重试'
        }
      }
      result.steps.push(item)
      onStep?.(item)
    }
    return result
  }finally{
    proc?.kill()
    await proc?.exited
    await runner.release({nativeId,cwd})
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5})
  }
}
