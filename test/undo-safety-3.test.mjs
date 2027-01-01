import { fs, path, test, assert, writeFile, setup } from './undo-safety-helper.mjs'

test('快照排除清单损坏时，撤回不能删掉原有的忽略文件', () => setup(async ({ dir, snaps, put, read }) => {
  put('.gitignore', 'private\n'); put('private', 'mine')
  const before = await snaps.take(dir)
  put('.gitignore', '')
  const after = await snaps.take(dir)
  fs.writeFileSync(path.join(await snaps.init(dir), 'outside', before + '.json'), '[')
  await assert.rejects(snaps.undo(dir, before, after, true), { code: 'undo_failed' })
  assert.equal(read('private'), 'mine')
}))

test('撤回扫描后用户又删了文件，不把它写回来', () => setup(async ({ dir, snaps, put, has, read }) => {
  put('a', 'old'); put('z', 'old')
  const before = await snaps.take(dir)
  put('a', 'new'); put('z', 'new')
  const after = await snaps.take(dir)
  const git = snaps.git
  snaps.git = async function (...args) {
    const result = await git.apply(this, args)
    if (args[1][0] === 'checkout-index') fs.unlinkSync(path.join(dir, 'z'))
    return result
  }
  await assert.rejects(snaps.undo(dir, before, after, false), { code: 'undo_failed' })
  assert.deepEqual([read('a'), has('z')], ['new', false])
}))

test('还原到一半失败，已经放好的也退回去（文件夹变文件）', () => setup(async ({ dir, snaps, put, read }) => {
  put('x/y', 'inner'); put('z', 'old')
  const a = await snaps.take(dir)
  fs.rmSync(path.join(dir, 'x'), { recursive: true }); put('x', 'file'); put('z', 'new')
  const b = await snaps.take(dir)
  const real = fs.renameSync
  fs.renameSync = (from, to) => { if (/[\\/]new[\\/]z$/.test(from)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(from, to) }
  try { await assert.rejects(snaps.undo(dir, a, b, false), e => e.code === 'undo_failed' && e.status === 409) } finally { fs.renameSync = real }
  assert.deepEqual([read('x'), read('z'), fs.readdirSync(dir).sort()], ['file', 'new', ['x', 'z']])
  await snaps.undo(dir, a, b, false)
  assert.deepEqual([read('x/y'), read('z'), fs.readdirSync(dir).sort()], ['inner', 'old', ['x', 'z']])
}))

test('撤回途中文件夹被换成外部联接，外部文件不动', () => setup(async ({ env, dir, snaps, put }) => {
  put('d/x', '1'); put('z', '1')
  const a = await snaps.take(dir)
  put('d/x', '2'); put('z', '2')
  const b = await snaps.take(dir)
  const outside = writeFile(path.join(env.root, 'outside', 'x'), 'precious'), git = snaps.git
  snaps.git = async function (...args) {
    const r = await git.apply(this, args)
    if (args[1][0] === 'read-tree') { fs.renameSync(path.join(dir, 'd'), path.join(env.root, 'moved')); fs.symlinkSync(path.join(env.root, 'outside'), path.join(dir, 'd'), 'junction') }
    return r
  }
  await assert.rejects(snaps.undo(dir, a, b, true), e => e.code === 'undo_failed')
  assert.equal(fs.readFileSync(outside, 'utf8'), 'precious')
  assert.equal(fs.readFileSync(path.join(dir, 'z'), 'utf8'), '2')
}))
