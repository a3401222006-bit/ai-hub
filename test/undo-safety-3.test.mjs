import { fs, path, test, assert, writeFile, setup } from './undo-safety-helper.mjs'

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
