import { fs, path, test, assert, writeFile, setup } from './undo-safety-helper.mjs'

test('文件夹被换成指向外部的目录联接后，强制撤回也不碰外部文件', () => setup(async ({ env, dir, snaps, put }) => {
  put('keep.txt', '1')
  const a = await snaps.take(dir)
  put('d/x.txt', 'new')
  const b = await snaps.take(dir)
  fs.renameSync(path.join(dir, 'd'), path.join(env.root, 'moved'))
  const outside = writeFile(path.join(env.root, 'outside', 'x.txt'), 'precious')
  fs.symlinkSync(path.join(env.root, 'outside'), path.join(dir, 'd'), 'junction')
  await snaps.undo(dir, a, b, true).catch(() => {})
  assert.equal(fs.readFileSync(outside, 'utf8'), 'precious')
}))

test('目录联接里的外部文件不进快照，撤回也不改它', () => setup(async ({ env, dir, snaps, put }) => {
  const outside = writeFile(path.join(env.root, 'outside', 'x.txt'), 'v1')
  put('a.txt', '1')
  fs.symlinkSync(path.join(env.root, 'outside'), path.join(dir, 'link'), 'junction')
  const a = await snaps.take(dir)
  fs.writeFileSync(outside, 'v2'); put('a.txt', '2')
  const b = await snaps.take(dir)
  assert.deepEqual(await snaps.diff(dir, a, b), [{ status: 'M', path: 'a.txt' }])
  await snaps.undo(dir, a, b, true)
  assert.equal(fs.readFileSync(outside, 'utf8'), 'v2')
}))

test('这一轮取消忽略的旧文件，撤回时不能删', () => setup(async ({ dir, snaps, put, read }) => {
  put('.gitignore', 'secret.txt\nold/\n'); put('secret.txt', 'mine'); put('old/a.txt', 'mine too')
  const a = await snaps.take(dir)
  put('.gitignore', '')
  const b = await snaps.take(dir)
  await snaps.undo(dir, a, b, false)
  assert.equal(read('secret.txt'), 'mine'); assert.equal(read('old/a.txt'), 'mine too'); assert.equal(read('.gitignore'), 'secret.txt\nold/\n')
}))

test('新增后来被忽略的文件：不算删除，撤回时留着并告知', () => setup(async ({ dir, snaps, put, read }) => {
  put('a.txt', '1')
  const a = await snaps.take(dir)
  put('secret.txt', 'key'); put('a.txt', '2')
  const b = await snaps.take(dir)
  put('.gitignore', 'secret.txt\n')
  const c = await snaps.take(dir)
  assert.deepEqual(await snaps.diff(dir, b, c), [{ status: 'A', path: '.gitignore' }])
  const r = await snaps.undo(dir, a, b, true)
  assert.equal(read('secret.txt'), 'key'); assert.equal(read('a.txt'), '1'); assert.deepEqual(r.kept, ['secret.txt'])
}))

test('只改大小写也算改动，能撤回', () => setup(async ({ dir, snaps, put }) => {
  put('Foo.txt', 'x')
  const a = await snaps.take(dir)
  fs.renameSync(path.join(dir, 'Foo.txt'), path.join(dir, 'tmp')); fs.renameSync(path.join(dir, 'tmp'), path.join(dir, 'foo.txt'))
  const b = await snaps.take(dir)
  assert.equal((await snaps.diff(dir, a, b)).length, 2)
  await snaps.undo(dir, a, b, false)
  assert.deepEqual(fs.readdirSync(dir), ['Foo.txt'])
}))

test('文件变文件夹后能撤回；里面有被忽略的文件时整个不动', () => setup(async ({ dir, snaps, put, read, has }) => {
  put('x', 'file'); put('.gitignore', '*.log\n')
  const a = await snaps.take(dir)
  fs.rmSync(path.join(dir, 'x')); put('x/y.txt', 'in dir')
  const b = await snaps.take(dir)
  put('x/z.log', 'log')
  await assert.rejects(snaps.undo(dir, a, b, false), e => e.code === 'undo_failed')
  assert.equal(read('x/y.txt'), 'in dir'); assert.ok(has('x/z.log'))
  fs.rmSync(path.join(dir, 'x', 'z.log'))
  await snaps.undo(dir, a, b, false)
  assert.equal(read('x'), 'file')
}))
