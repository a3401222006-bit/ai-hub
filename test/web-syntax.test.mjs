// 网页脚本没有打包这一步，写错一个名字整页就打不开：这里让 Node 先把每个文件解析一遍，并核对互相引用的名字真的存在
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const web=fileURLToPath(new URL('../web/',import.meta.url))
const files=fs.readdirSync(web).filter(f=>/\.m?js$/.test(f))

test('网页脚本都能解析',()=>{
  for(const f of files){
    const r=spawnSync(process.execPath,['--input-type=module','--check'],{input:fs.readFileSync(path.join(web,f)),encoding:'utf8'})
    assert.equal(r.status,0,f+'\n'+r.stderr)
  }
})

test('网页脚本互相引用的名字都有导出，页面用到的脚本和样式都在',()=>{
  const read=f=>fs.readFileSync(path.join(web,f),'utf8')
  for(const f of files)for(const m of read(f).matchAll(/^import\s*\{([^}]*)\}\s*from\s*'(?:\.?\/)([\w.-]+)'/gm)){
    assert.ok(files.includes(m[2]),f+' 引用了不存在的 '+m[2])
    const src=read(m[2])
    for(const n of m[1].split(',').map(s=>s.trim().split(/\s+as\s+/)[0]).filter(Boolean))
      assert.ok(new RegExp('export\\s+(?:async\\s+)?(?:function\\*?|const|let|class)\\s+'+n.replace('$','\\$')+'\\b').test(src)||new RegExp('export\\s*\\{[^}]*\\b'+n+'\\b').test(src),`${f} 要的 ${n} 在 ${m[2]} 里没有导出`)
  }
  for(const m of read('index.html').matchAll(/(?:src|href)="\/([\w.-]+\.(?:js|css|svg|png|ico))"/g))assert.ok(fs.existsSync(path.join(web,m[1])),'缺 '+m[1])
})

// 局部变量和顶层函数重名、同一块里又拿它当函数调用：语法没错，一点就报错
test('app.js 里没有局部变量盖住顶层函数',()=>{
  const lines=fs.readFileSync(new URL('../web/app.js',import.meta.url),'utf8').split(/\r?\n/)
  const top=new Set(lines.map(l=>/^(?:async )?function (\w+)/.exec(l)?.[1]).filter(Boolean))
  const bad=[]
  lines.forEach((l,i)=>{
    const m=/^(\s+)(?:for \()?(?:const|let) (.*)/.exec(l)
    if(!m)return
    const names=[...m[2].matchAll(/(?:^|, )(\w+) = /g)].map(x=>x[1]).filter(n=>top.has(n))
    for(const n of names)for(let j=i+1;j<lines.length;j++){
      if(lines[j].trim()&&/^\s*/.exec(lines[j])[0].length<m[1].length)break
      if(new RegExp('(?<![.\\w])'+n+'\\(').test(lines[j])&&!new RegExp(n+' = (?:async )?(?:\\(|\\w+ =>|function)').test(l))bad.push((j+1)+': '+n)
    }
  })
  assert.deepEqual(bad,[])
})

test('首页里只念不显示的字，用随首页加载的 vh，不用别的样式表里的类',()=>{
  const html=fs.readFileSync(new URL('../web/index.html',import.meta.url),'utf8')
  assert.doesNotMatch(html,/class="[^"]*\bsr-only\b/)
})
