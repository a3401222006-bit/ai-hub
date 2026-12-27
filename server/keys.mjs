import fs from 'node:fs'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'

const cache=new Map()
const win=process.platform==='win32'
const ps=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
function fileOf(home,id){
  if(!/^[a-z][a-z0-9-]{1,23}$/.test(id))throw new Error('AI 编号无效')
  return path.resolve(home,'keys',id+'.bin')
}
function convert(bytes,action){
  if(!win)return Promise.resolve(bytes)
  const code="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;"+
    '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());'+
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::'+action+"($b,$null,'CurrentUser')))"
  return new Promise((resolve,reject)=>{
    const p=execFile(ps,['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,timeout:15000},(err,out)=>{
      if(err||!out)return reject(new Error('系统无法处理密钥，请用当前账户重新保存'))
      resolve(Buffer.from(out,'base64'))
    })
    p.stdin.on('error',()=>{})
    p.stdin.end(bytes.toString('base64'))
  })
}
export const has=(home,id)=>fs.existsSync(fileOf(home,id))
export function drop(home,id){
  const file=fileOf(home,id)
  fs.rmSync(file,{force:true})
  cache.delete(file)
}
export async function save(home,id,key){
  const file=fileOf(home,id),temp=file+'.'+randomUUID()
  const bytes=await convert(Buffer.from(key),'Protect')
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
  try{
    fs.writeFileSync(temp,bytes,{mode:0o600,flag:'wx'})
    fs.renameSync(temp,file)
    cache.set(file,{bytes,key})
  }finally{fs.rmSync(temp,{force:true})}
}
export async function load(home,id){
  const file=fileOf(home,id)
  let bytes
  try{bytes=fs.readFileSync(file)}catch(e){if(e.code==='ENOENT')return null;throw e}
  const hit=cache.get(file)
  if(hit?.bytes.equals(bytes))return hit.key
  const key=(await convert(bytes,'Unprotect')).toString()
  cache.set(file,{bytes,key})
  return key
}
