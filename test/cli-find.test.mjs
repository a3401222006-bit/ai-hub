import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {find,addDirs,expand,refreshPath} from '../server/cli.mjs'

const win=process.platform==='win32'
function sandbox(t){ // 假装一台什么都没装的电脑
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hub-find-')),old={...process.env}
  t.after(()=>{for(const k of ['PATH','LOCALAPPDATA','USERPROFILE','HOME'])if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];fs.rmSync(root,{recursive:true,force:true})})
  Object.assign(process.env,{PATH:path.join(root,'bin'),LOCALAPPDATA:path.join(root,'local'),USERPROFILE:root,HOME:root})
  return (...p)=>{const f=path.join(root,...p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'');return f}
}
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
  assert.equal(expand('%systemroot%\\x;%没有%\\y',{SystemRoot:'C:\\W'}),'C:\\W\\x;%没有%\\y')
})
test('重新检查时，从系统设置里拿到新的 PATH',{skip:!win},async t=>{
  sandbox(t)
  const before=process.env.PATH
  await refreshPath()
  assert.ok(process.env.PATH.startsWith(before))
  assert.match(process.env.PATH.toLowerCase(),/system32/)
})
