// 来自 2026-12-24 GPT 复核：撤回不能删错、不能越界、不能停在一半。
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Snapshots } from '../server/snapshot.mjs'
import { makeEnv, writeFile } from './helper.mjs'

const win = process.platform === 'win32'
async function setup(fn) {
  const env = makeEnv('ai-hub-undo-'), dir = path.join(env.root, 'project')
  fs.mkdirSync(dir)
  try { await fn({ env, dir, snaps: new Snapshots(path.join(env.home, 'snapshots'), env.sourceHome), put: (f, s) => writeFile(path.join(dir, f), s), read: f => fs.readFileSync(path.join(dir, f), 'utf8'), has: f => fs.existsSync(path.join(dir, f)) }) }
  finally { env.cleanup() }
}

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
