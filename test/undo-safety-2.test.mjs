import { fs, path, spawn, execFileSync, test, assert, win, setup } from './undo-safety-helper.mjs'

test('撤回不覆盖后来被忽略的已修改文件', () => setup(async ({ dir, snaps, put, read }) => {
  put('x', 'old')
  const a = await snaps.take(dir)
  put('x', 'ai')
  const b = await snaps.take(dir)
  put('.gitignore', 'x\n')
  put('x', 'private')
  const r = await snaps.undo(dir, a, b, true)
  assert.deepEqual([read('x'), r.kept], ['private', ['x']])
}))

test('有文件被别的程序占着时，撤回要么全做要么不动', { skip: !win }, () => setup(async ({ dir, snaps, put, read, has }) => {
  put('c.txt', 'old')
  const a = await snaps.take(dir)
  put('a.txt', 'A'); put('b.txt', 'B'); put('c.txt', 'new')
  const b = await snaps.take(dir)
  const p = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${path.join(dir, 'b.txt')}','Open','Read','Read');'locked';[Console]::In.ReadLine()|Out-Null;$f.Close()`])
  await new Promise(r => p.stdout.once('data', r))
  try {
    await assert.rejects(snaps.undo(dir, a, b, false), e => e.code === 'undo_failed')
    assert.deepEqual([read('a.txt'), read('b.txt'), read('c.txt')], ['A', 'B', 'new'])
  } finally { p.stdin.end('\n'); await new Promise(r => p.once('close', r)) }
  await snaps.undo(dir, a, b, false)
  assert.deepEqual([has('a.txt'), has('b.txt'), read('c.txt')], [false, false, 'old'])
}))

test('已经存过的文件变得太大时也会拦下', () => setup(async ({ dir, snaps, put }) => {
  put('big.bin', 'x')
  await snaps.take(dir)
  fs.truncateSync(path.join(dir, 'big.bin'), 1024 ** 3 + 1)
  await assert.rejects(snaps.take(dir), e => e.code === 'no_snapshot')
}))

test('存过的子文件夹后来变成独立 git 仓库，不算被删；去掉内嵌仓库的 .git 也不会删它的文件', () => setup(async ({ dir, snaps, put, read }) => {
  const init = d => execFileSync('git', ['init', '-q'], { cwd: path.join(dir, d), env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))) })
  put('a/x.txt', '1'); put('b/y.txt', 'mine'); init('b')
  const s1 = await snaps.take(dir)
  init('a'); fs.rmSync(path.join(dir, 'b', '.git'), { recursive: true, force: true }); put('a/x.txt', '2')
  const s2 = await snaps.take(dir)
  assert.deepEqual((await snaps.diff(dir, s1, s2)).map(f => f.status + f.path), ['Ma/x.txt', 'Ab/y.txt'])
  const r = await snaps.undo(dir, s1, s2, false)
  assert.deepEqual([read('a/x.txt'), read('b/y.txt'), r.kept], ['1', 'mine', ['b/y.txt']])
  assert.ok(!fs.readdirSync(dir).some(n => n.startsWith('.ai-hub-undo')))
}))

test('这轮结束后子目录成了独立仓库，强制撤回也保留里面的修改', () => setup(async ({ dir, snaps, put, read }) => {
  put('sub/x', '1')
  const before = await snaps.take(dir)
  put('sub/x', '2')
  const after = await snaps.take(dir)
  execFileSync('git', ['init', '-q'], { cwd: path.join(dir, 'sub'), env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))) })
  put('sub/x', '3')
  await snaps.undo(dir, before, after, true)
  assert.equal(read('sub/x'), '3')
}))

test('删掉后又以忽略文件重建的同名文件，强制撤回也留着', () => setup(async ({ dir, snaps, put, read }) => {
  put('a.txt', '1')
  const a = await snaps.take(dir)
  put('x', 'ai')
  const b = await snaps.take(dir)
  fs.rmSync(path.join(dir, 'x')); put('.gitignore', 'x\n')
  await snaps.take(dir)
  put('x', 'private')
  const r = await snaps.undo(dir, a, b, true)
  assert.deepEqual([read('x'), r.kept], ['private', ['x']])
}))

test('以前存在过的忽略文件，不影响后面轮次撤回新文件', () => setup(async ({ dir, snaps, put, has }) => {
  put('.gitignore', 'x\n'); put('x', 'old')
  await snaps.take(dir)
  fs.rmSync(path.join(dir, 'x'))
  const a = await snaps.take(dir)
  put('.gitignore', ''); put('x', 'new')
  const b = await snaps.take(dir)
  const r = await snaps.undo(dir, a, b, false)
  assert.deepEqual([has('x'), r.kept], [false, []])
}))
