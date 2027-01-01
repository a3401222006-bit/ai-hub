import { test, assert, fs, path, Worktrees, makeEnv, waitUntil, run } from './worktrees-helper.mjs'

test('同名标签不影响预览里的分支名',async t=>{
  const env=makeEnv('hub-hidden-'),root=path.join(env.root,'repo')
  t.after(()=>env.cleanup())
  fs.mkdirSync(root)
  fs.mkdirSync(env.home,{recursive:true})
  run(root,'init','-b','main')
  run(root,'commit','--allow-empty','-m','start')
  const trees=new Worktrees({home:env.home}),item=await trees.create(root)
  run(root,'tag',item.branch)
  fs.writeFileSync(path.join(item.path,'资料�.txt'),'x')
  assert.equal((await trees.probe(item.path)).dirty,1)
  assert.equal((await trees.probe(item.path)).branch,item.branch)
  run(item.path,'switch','--detach')
  assert.equal((await trees.probe(item.path)).branch,null)
})

test('使用独立副本、清理保护和恢复',async t=>{
  const env=makeEnv('hub-trees-'),root=path.join(env.root,'repo'),home=env.home
  t.after(()=>env.cleanup())
  fs.mkdirSync(root)
  fs.mkdirSync(home,{recursive:true})
  const git=(...args)=>run(root,...args)
  const trees=new Worktrees({home})
  assert.equal(trees.treeOf(root),undefined)
  assert.equal((await trees.probe(root)).ok,false)
  git('init','-b','main')
  fs.mkdirSync(path.join(root,'sub'))
  fs.writeFileSync(path.join(root,'sub','f'),'hello')
  fs.writeFileSync(path.join(root,'.gitignore'),'*.secret\nnode_modules/\n')
  git('add','.')
  git('commit','-m','start')
  const item=await trees.create(path.join(root,'sub')),p=item.path
  const file=f=>path.join(p,f)
  const at=(...args)=>run(p,...args)
  const check=()=>trees.check(item)
  async function blocked(code){
    const r=await check()
    assert.ok(!r.ok&&r.reasons.some(x=>x.code===code),JSON.stringify(r))
  }
  assert.equal(trees.treeOf(item.cwd).home,path.join(root,'sub'))
  assert.equal((await trees.check({root,branch:'main'})).reasons[0].code,'main')
  assert.deepEqual((await check()).reasons,[])
  fs.writeFileSync(file('new'),'x')
  await blocked('dirty')
  fs.unlinkSync(file('new'))
  at('mv','sub/f','sub/new')
  assert.deepEqual((await check()).reasons.find(r=>r.code==='dirty').files,['sub/new'])
  at('mv','sub/new','sub/f')
  at('update-index','--skip-worktree','sub/f')
  await blocked('hidden')
  at('update-index','--no-skip-worktree','sub/f')
  const lock=path.join(at('rev-parse','--absolute-git-dir'),'index.lock')
  fs.writeFileSync(lock,'')
  await blocked('busy_git')
  fs.unlinkSync(lock)
  git('worktree','lock',p)
  await blocked('locked')
  git('worktree','unlock',p)
  at('update-index','--add','--cacheinfo','160000,'+item.head+',module')
  await blocked('submodule')
  at('update-index','--force-remove','module')
  fs.writeFileSync(file('a.secret'),'x')
  await blocked('ignored')
  fs.unlinkSync(file('a.secret'))
  await t.test('目录联接保护和缓存清理',async t=>{
    const outside=path.join(env.root,'outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside,'keep'),'safe')
  function junction(to){
    try{fs.symlinkSync(outside,to,'junction')}catch(e){
      if(e.code!=='EPERM')throw e
      // 沙箱不许建联接时，让目录项报告链接，仍在真实工作树上检查和删除
      fs.writeFileSync(to,'')
      const read=fs.promises.readdir
      t.mock.method(fs.promises,'readdir',async(dir,...args)=>{
        const rows=await read(dir,...args)
        for(const row of rows)if(row.name&&path.join(dir,row.name)===to)row.isSymbolicLink=()=>true
        return rows
      })
    }
  }
  junction(file('junction'))
  await blocked('link')
  fs.unlinkSync(file('junction'))
  const extra=await trees.create(root)
  fs.mkdirSync(path.join(extra.path,'node_modules'))
  junction(path.join(extra.path,'node_modules','j'))
  const nested=path.join(extra.path,'node_modules','r')
  fs.mkdirSync(path.join(nested,'.git'),{recursive:true})
  assert.equal((await trees.check(extra)).reasons[0].code,'submodule')
  fs.rmSync(nested,{recursive:true})
  git('init','--bare',path.join(extra.path,'node_modules','bare'))
  assert.equal((await trees.check(extra)).reasons[0].code,'submodule')
  fs.rmSync(path.join(extra.path,'node_modules','bare'),{recursive:true})
  await assert.rejects(trees.remove(extra)) // 确认时没列出缓存
  assert.ok(fs.existsSync(extra.path))
  await trees.remove({...extra,caches:['node_modules']})
  assert.equal(fs.existsSync(extra.path),false)
  assert.equal(fs.readFileSync(path.join(outside,'keep'),'utf8'),'safe')
  })
  at('commit','--allow-empty','-m','more')
  await blocked('unmerged')
  git('merge','--ff-only',item.branch)
  await assert.rejects(trees.remove(item))
  const latest=await check()
  assert.equal(latest.ok,true,JSON.stringify(latest))
  const to=p+'.checking-test'
  trees.save({checking:[{from:p,to}]})
  fs.renameSync(p,to)
  const stuck=new Worktrees({home})
  stuck.rename=()=>{throw Error()}
  assert.equal(fs.readFileSync(file('sub/f'),'utf8'),'hello')
  await assert.rejects(stuck.remove({...latest,root}),{code:'in_use'})
  assert.equal(fs.readFileSync(file('sub/f'),'utf8'),'hello')
  fs.mkdirSync(file('node_modules'))
  fs.writeFileSync(file('node_modules/tmp'),'cached')
  await assert.rejects(trees.remove({...latest,root}))
  assert.equal(fs.readFileSync(file('node_modules/tmp'),'utf8'),'cached')
  // 缓存夹里有存了档的文件，整夹都不能删
  at('add','-f','node_modules/tmp')
  at('commit','-m','tracked')
  git('merge','--ff-only',item.branch)
  fs.writeFileSync(file('node_modules/more'),'x')
  await blocked('ignored')
  fs.unlinkSync(file('node_modules/more'))
  item.head=at('rev-parse','HEAD')
  // 挪开以后才发现不对，要原样放回
  const real=trees.check
  trees.check=function(o){return o.at?{...latest,head:item.head,path:p,reasons:[{code:'dirty',message:'x'}]}:real.call(this,o)}
  await assert.rejects(trees.remove(item))
  delete trees.check
  assert.equal(fs.readFileSync(file('node_modules/tmp'),'utf8'),'cached')
  assert.deepEqual(trees.data.checking,[])
  const removed=await trees.remove(item)
  assert.deepEqual(fs.readdirSync(trees.base),[])
  assert.equal(trees.treeOf(p).gone,true)
  git('branch',item.branch,item.head)
  await assert.rejects(trees.restore(removed.id))
  assert.equal(git('rev-parse',item.branch),item.head)
  await assert.rejects(trees.remove(item)) // 确认的是有文件夹那份
  // 确认时只有分支名，后来又挂上了文件夹
  const late=path.join(env.root,'late')
  git('worktree','add',late,item.branch)
  await assert.rejects(trees.remove({...item,path:null}))
  assert.ok(fs.existsSync(path.join(late,'sub','f')))
  // 变基停在半路，分支名不在 git 的列表里
  // 让两个根提交在同一路径冲突，避免 Windows 沙箱启动不了交互编辑器
  fs.writeFileSync(path.join(late,'sub','f'),'collision')
  run(late,'add','sub/f')
  const onto=run(late,'commit-tree',run(late,'write-tree'),'-m','collision')
  run(late,'reset','--hard','HEAD')
  assert.throws(()=>run(late,'rebase','--onto',onto,'--root'))
  assert.equal(run(late,'rev-parse','--abbrev-ref','HEAD'),'HEAD')
  assert.ok((await check()).reasons.some(r=>r.code==='busy_git'))
  run(late,'rebase','--abort')
  git('worktree','remove',late)
  const branchLock=path.join(root,'.git','refs','heads',item.branch+'.lock')
  fs.writeFileSync(branchLock,'')
  const ids=trees.data.removed.map(r=>r.id)
  try{await assert.rejects(trees.remove({...item,path:null}))}
  finally{fs.unlinkSync(branchLock)}
  assert.deepEqual(trees.data.removed.map(r=>r.id),ids)
  const again=await trees.remove({...item,path:null})
  await trees.restore(again.id)
  assert.equal(git('rev-parse',item.branch),item.head)
  // 起点不在主线上，没起来也收得回；动过就不收
  git('checkout','-b','side')
  git('commit','--allow-empty','-m','side')
  const early=await trees.create(root)
  await assert.rejects(trees.remove(early))
  await trees.remove({...early,fresh:true})
  assert.equal(fs.existsSync(early.path),false)
  assert.equal(git('branch','--list',early.branch),'')
  assert.ok(!trees.data.removed.some(r=>r.branch===early.branch))
  const used=await trees.create(root)
  run(used.path,'commit','--allow-empty','-m','work')
  await assert.rejects(trees.remove({...used,fresh:true}))
  assert.ok(fs.existsSync(used.path))
  git('checkout','main')
  // 别处建的文件夹，清掉以后也能指回原项目
  const own=path.join(env.root,'own')
  git('branch','own')
  git('worktree','add',own,'own')
  assert.equal(trees.treeOf(own),undefined)
  const mine=await trees.check({root,branch:'own'})
  await trees.remove({...mine,root})
  assert.equal(trees.treeOf(own).home,root)
  // 上次没能改回原名，也不能挡住启动
  const from=path.join(env.root,'x'),both=from+'.checking-1'
  fs.mkdirSync(from);fs.mkdirSync(both)
  trees.save({checking:[{from,to:both}]})
  new Worktrees({home})
  assert.ok(fs.existsSync(both))
  trees.save({checking:[]})
  // 删到一半被关掉：不放回残缺的，下次启动接着删完，分支还在
  const half=await trees.create(root),part=half.path+'.checking-2'
  fs.renameSync(half.path,part)
  fs.unlinkSync(path.join(part,'.git'))
  trees.save({checking:[{from:half.path,to:part,root}]})
  const later=new Worktrees({home})
  await waitUntil(async()=>!later.data.checking.length,{timeoutMs:30000,label:'接着删完'})
  assert.ok(!fs.existsSync(part)&&!fs.existsSync(half.path))
  await trees.remove({...half,path:null,fresh:true})
  // 动手前登记写不进去，要放回原处
  const safe=await trees.create(root),save=trees.save
  trees.save=function(x){if(x.trees)throw Error('disk');save.call(this,x)}
  await assert.rejects(trees.remove({...safe,fresh:true}),/disk/)
  delete trees.save
  assert.ok(fs.existsSync(path.join(safe.path,'sub','f')))
  assert.deepEqual(trees.data.checking,[])
  // 登记坏了：当空的，留底
  const book=path.join(home,'worktrees.json'),good=fs.readFileSync(book)
  fs.writeFileSync(book,'{')
  assert.deepEqual(new Worktrees({home}).data.trees,[])
  assert.ok(fs.readdirSync(home).some(f=>f.includes('.bad-')))
  fs.writeFileSync(book,good)
  const lost=await trees.create(root)
  fs.renameSync(lost.path,lost.path+'-moved')
  assert.ok((await trees.check(lost)).reasons.some(x=>x.code==='missing'))
})

test('清理复用同一路径的两份后指回最近的项目',async t=>{
  const env=makeEnv('hub-reuse-'),own=path.join(env.root,'own')
  t.after(()=>env.cleanup())
  const trees=new Worktrees({home:env.home})
  for(const branch of ['first','second']){
    const root=path.join(env.root,branch)
    fs.mkdirSync(root)
    run(root,'init','-b','main')
    run(root,'commit','--allow-empty','-m','start')
    run(root,'worktree','add','-b',branch,own)
    await trees.remove({root,branch,head:run(root,'rev-parse','HEAD'),path:own})
    assert.deepEqual(trees.info(own),{root,branch,gone:true})
  }
})
