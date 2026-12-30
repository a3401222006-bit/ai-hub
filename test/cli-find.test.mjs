import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {find,addDirs,refreshPath,launch} from '../server/cli.mjs'

test('命令行报错：分两次写出的汉字也显示完整',async()=>{
  const p=await launch([process.execPath],['-e',`
    const b=Buffer.from('登录失败')
    process.stderr.write(b.subarray(0,2))
    setTimeout(()=>process.stderr.end(b.subarray(2)),200)
  `])
  await p.exited
  assert.equal(p.errorText(),'登录失败')
})

const win=process.platform==='win32'
function sandbox(t){ // 假装一台什么都没装的电脑
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hub-find-')),old={...process.env}
  t.after(()=>{for(const k of ['PATH','LOCALAPPDATA','USERPROFILE','HOME'])if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];fs.rmSync(root,{recursive:true,force:true})})
  Object.assign(process.env,{PATH:path.join(root,'bin'),LOCALAPPDATA:path.join(root,'local'),USERPROFILE:root,HOME:root})
  return (...p)=>{const f=path.join(root,...p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'');return f}
}
test('PATH 前面的同名目录不挡住后面的程序',t=>{
  const put=sandbox(t),name=win?'codex.exe':'codex'
  put('bin',name,'占位')
  const f=put('.local','bin',name)
  assert.deepEqual(find('codex'),[f])
})
test('用 npm 装的 Claude 和 Codex 都找得到',{skip:!win},t=>{
  const put=sandbox(t)
  assert.equal(find('claude'),undefined)
  put('bin','claude.cmd');put('bin','codex.cmd')
  assert.equal(find('claude'),undefined,'只剩壳、程序不在，不能算装了')
  const claude=put('bin','node_modules','@anthropic-ai','claude-code','bin','claude.exe'),codex=put('bin','node_modules','@openai','codex','bin','codex.js')
  assert.deepEqual(find('claude'),[claude])
  assert.deepEqual(find('codex'),[process.execPath,codex])
})
test('官方安装程序没加 PATH 也找得到',{skip:!win},t=>{
  const put=sandbox(t),a=put('.local','bin','claude.exe'),b=put('local','Microsoft','WinGet','Links','codex.exe'),c=put('local','agy','bin','agy.exe')
  assert.deepEqual([find('claude'),find('codex'),find('antigravity')],[[a],[b],[c]])
})
test('补 PATH：不重复、不改先后、不收相对路径',{skip:!win},()=>{
  assert.equal(addDirs('C:\\a;C:\\b',['c:\\A\\','C:\\c','.','','C:\\c']),'C:\\a;C:\\b;C:\\c')
})
test('重新检查时，从系统设置里拿到新的 PATH',{skip:!win},async t=>{
  sandbox(t)
  const before=process.env.PATH
  await refreshPath()
  assert.ok(process.env.PATH.startsWith(before))
  assert.match(process.env.PATH.toLowerCase(),/system32/)
})

test('Linux 和 Mac：从登录 shell 补上 nvm、npm 的目录，它启动时打印的话不混进来，坏了也不影响',{skip:win},async t=>{
  sandbox(t)
  const shell=process.env.SHELL,dir=process.env.HOME,sh=path.join(dir,'sh'),before=process.env.PATH
  t.after(()=>{if(shell===undefined)delete process.env.SHELL;else process.env.SHELL=shell})
  const fake=body=>{fs.writeFileSync(sh,'#!/bin/sh\n'+body,{mode:0o755});process.env.SHELL=sh}
  fake('echo 欢迎; PATH="$PATH:/Opt/x:/opt/x:rel:/usr/bin:/bin"; export PATH; shift; eval "$1"')
  await refreshPath()
  assert.equal(process.env.PATH,before+':/Opt/x:/opt/x:/usr/bin:/bin')
  fake('exit 3')
  await refreshPath()
  assert.equal(process.env.PATH,before+':/Opt/x:/opt/x:/usr/bin:/bin')
})
