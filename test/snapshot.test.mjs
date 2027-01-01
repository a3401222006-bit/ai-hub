import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Snapshots } from '../server/snapshot.mjs'
import { makeEnv, writeFile } from './helper.mjs'

function makeSnapEnv(prefix = 'ai-hub-snap-') {
  const env = makeEnv(prefix)
  const workDir = path.join(env.root, 'project')
  fs.mkdirSync(workDir, { recursive: true })
  const snaps = new Snapshots(path.join(env.home, 'snapshots'), env.sourceHome)
  return { env, workDir, snaps }
}

function runGit(cwd, args) {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k]
  return execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args],
    { cwd, env, windowsHide: true, stdio: 'pipe' }
  )
}

function snapshotTree(rootDir) {
  const out = []
  function walk(dir, relBase) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        out.push({ path: rel, type: 'dir' })
        walk(full, rel)
      } else {
        out.push({ path: rel, type: 'file', data: fs.readFileSync(full) })
      }
    }
  }
  walk(rootDir, '')
  return out
}

test('改/增/删后 undo 逐字节还原（含 CRLF、二进制、中文名、- 开头与方括号）', async () => {
  const { env, workDir, snaps } = makeSnapEnv('ai-hub-snap-roundtrip-')
  try {
    const origFiles = {
      'crlf.txt': Buffer.from('line1\r\nline2\r\nline3\r\n', 'utf8'),
      'bin.dat': Buffer.from([0x00, 0x01, 0x02, 0x0a, 0x0d, 0x0a, 0x7f, 0x80, 0xfe, 0xff]),
      '中文文件.txt': Buffer.from('第一行内容\r\n第二行内容\r\n', 'utf8'),
      '-dash-file.txt': Buffer.from('starts with dash\r\n', 'utf8'),
      'bracket[1].txt': Buffer.from('has brackets\r\n', 'utf8'),
    }
    for (const [name, buf] of Object.entries(origFiles)) {
      writeFile(path.join(workDir, name), buf)
    }

    const before = await snaps.take(workDir)

    // 改、删、增
    writeFile(path.join(workDir, 'crlf.txt'), Buffer.from('changed-lf-only\n', 'utf8'))
    fs.unlinkSync(path.join(workDir, 'bin.dat'))
    writeFile(path.join(workDir, '中文文件.txt'), Buffer.from('修改后的中文\n', 'utf8'))
    writeFile(path.join(workDir, '-dash-file.txt'), Buffer.from('changed dash\n', 'utf8'))
    fs.unlinkSync(path.join(workDir, 'bracket[1].txt'))

    writeFile(path.join(workDir, 'newdir', '新增中文.txt'), Buffer.from('brand new\r\n', 'utf8'))
    writeFile(path.join(workDir, '-added-dash.txt'), Buffer.from('added dash\n', 'utf8'))
    writeFile(path.join(workDir, 'added[2].bin'), Buffer.from([0xde, 0xad, 0xbe, 0xef]))

    const after = await snaps.take(workDir)
    const diff = (await snaps.diff(workDir, before, after)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    const expectedDiff = [
      { status: 'A', path: '-added-dash.txt' },
      { status: 'M', path: '-dash-file.txt' },
      { status: 'A', path: 'added[2].bin' },
      { status: 'D', path: 'bin.dat' },
      { status: 'D', path: 'bracket[1].txt' },
      { status: 'M', path: 'crlf.txt' },
      { status: 'A', path: 'newdir/新增中文.txt' },
      { status: 'M', path: '中文文件.txt' },
    ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    assert.deepStrictEqual(diff, expectedDiff)

    const { restored } = await snaps.undo(workDir, before, after, false)
    assert.equal(restored, expectedDiff.length)

    for (const [name, buf] of Object.entries(origFiles)) {
      const actual = fs.readFileSync(path.join(workDir, name))
      assert.equal(Buffer.compare(actual, buf), 0, `${name} should be restored byte-for-byte`)
    }
    assert.equal(fs.existsSync(path.join(workDir, 'newdir', '新增中文.txt')), false)
    assert.equal(fs.existsSync(path.join(workDir, 'newdir')), false)
    assert.equal(fs.existsSync(path.join(workDir, '-added-dash.txt')), false)
    assert.equal(fs.existsSync(path.join(workDir, 'added[2].bin')), false)
  } finally {
    env.cleanup()
  }
})

test('项目自己是 git 仓库时，.git 目录内容前后完全不变', async () => {
  const { env, workDir, snaps } = makeSnapEnv('ai-hub-snap-git-')
  try {
    runGit(workDir, ['init', '-q'])
    writeFile(path.join(workDir, 'tracked.txt'), 'v1\n')
    runGit(workDir, ['add', 'tracked.txt'])
    runGit(workDir, ['commit', '-q', '-m', 'init'])

    const gitDir = path.join(workDir, '.git')
    const gitBefore = snapshotTree(gitDir)

    const before = await snaps.take(workDir)
    writeFile(path.join(workDir, 'tracked.txt'), 'v2\n')
    writeFile(path.join(workDir, 'extra.txt'), 'extra\n')
    const after = await snaps.take(workDir)

    const diff = (await snaps.diff(workDir, before, after)).sort((a, b) => (a.path < b.path ? -1 : 1))
    assert.deepStrictEqual(diff, [
      { status: 'A', path: 'extra.txt' },
      { status: 'M', path: 'tracked.txt' },
    ])

    await snaps.undo(workDir, before, after, false)
    assert.equal(fs.readFileSync(path.join(workDir, 'tracked.txt'), 'utf8'), 'v1\n')
    assert.equal(fs.existsSync(path.join(workDir, 'extra.txt')), false)

    const gitAfter = snapshotTree(gitDir)
    assert.deepStrictEqual(gitAfter, gitBefore)
  } finally {
    env.cleanup()
  }
})

test('.gitignore 忽略的文件不在快照中，撤回时也不被动', async () => {
  const { env, workDir, snaps } = makeSnapEnv('ai-hub-snap-ignore-')
  try {
    writeFile(path.join(workDir, '.gitignore'), '*.log\nsecret.env\nignored-dir/\n')
    writeFile(path.join(workDir, 'keep.txt'), 'v1\n')
    writeFile(path.join(workDir, 'app.log'), 'log-v1\n')
    writeFile(path.join(workDir, 'secret.env'), 'TOKEN=1\n')
    writeFile(path.join(workDir, 'ignored-dir', 'a.txt'), 'ign-v1\n')

    const before = await snaps.take(workDir)

    writeFile(path.join(workDir, 'keep.txt'), 'v2\n')
    writeFile(path.join(workDir, 'app.log'), 'log-v2\n')
    writeFile(path.join(workDir, 'secret.env'), 'TOKEN=2\n')
    writeFile(path.join(workDir, 'ignored-dir', 'new.txt'), 'ign-new\n')
    writeFile(path.join(workDir, 'new.log'), 'new-log\n')

    const after = await snaps.take(workDir)
    const diff = await snaps.diff(workDir, before, after)
    assert.deepStrictEqual(diff, [{ status: 'M', path: 'keep.txt' }])

    const { restored } = await snaps.undo(workDir, before, after, false)
    assert.equal(restored, 1)
    assert.equal(fs.readFileSync(path.join(workDir, 'keep.txt'), 'utf8'), 'v1\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'app.log'), 'utf8'), 'log-v2\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'secret.env'), 'utf8'), 'TOKEN=2\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'ignored-dir', 'new.txt'), 'utf8'), 'ign-new\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'new.log'), 'utf8'), 'new-log\n')
  } finally {
    env.cleanup()
  }
})

test('内嵌 git 仓库不进快照且撤回时不被动', async () => {
  const { env, workDir, snaps } = makeSnapEnv('ai-hub-snap-nested-')
  try {
    writeFile(path.join(workDir, 'root.txt'), 'root-v1\n')
    const subrepo = path.join(workDir, 'subrepo')
    fs.mkdirSync(subrepo, { recursive: true })
    runGit(subrepo, ['init', '-q'])
    writeFile(path.join(subrepo, 'inner.txt'), 'inner-v1\n')
    runGit(subrepo, ['add', 'inner.txt'])
    runGit(subrepo, ['commit', '-q', '-m', 'sub init'])

    const before = await snaps.take(workDir)

    writeFile(path.join(workDir, 'root.txt'), 'root-v2\n')
    writeFile(path.join(subrepo, 'inner.txt'), 'inner-v2\n')
    writeFile(path.join(subrepo, 'sub-new.txt'), 'sub-new\n')

    const after = await snaps.take(workDir)
    const diff = await snaps.diff(workDir, before, after)
    assert.deepStrictEqual(diff, [{ status: 'M', path: 'root.txt' }])

    const { restored } = await snaps.undo(workDir, before, after, false)
    assert.equal(restored, 1)
    assert.equal(fs.readFileSync(path.join(workDir, 'root.txt'), 'utf8'), 'root-v1\n')
    assert.equal(fs.readFileSync(path.join(subrepo, 'inner.txt'), 'utf8'), 'inner-v2\n')
    assert.equal(fs.readFileSync(path.join(subrepo, 'sub-new.txt'), 'utf8'), 'sub-new\n')
  } finally {
    env.cleanup()
  }
})

test('后来又已修改的文件不带 force 抛 changed_since 且一个文件都不动，带 force 才还原', async () => {
  const { env, workDir, snaps } = makeSnapEnv('ai-hub-snap-clash-')
  try {
    writeFile(path.join(workDir, 'a.txt'), 'a-orig\n')
    writeFile(path.join(workDir, 'b.txt'), 'b-orig\n')
    writeFile(path.join(workDir, 'c.txt'), 'c-orig\n')

    const before = await snaps.take(workDir)

    writeFile(path.join(workDir, 'a.txt'), 'a-round\n')
    writeFile(path.join(workDir, 'b.txt'), 'b-round\n')
    fs.unlinkSync(path.join(workDir, 'c.txt'))
    writeFile(path.join(workDir, 'd.txt'), 'd-round\n')

    const after = await snaps.take(workDir)

    // 之后用户又改了 a.txt，并新建了无关文件 other.txt
    writeFile(path.join(workDir, 'a.txt'), 'a-later\n')
    writeFile(path.join(workDir, 'other.txt'), 'other-later\n')

    await assert.rejects(
      () => snaps.undo(workDir, before, after, false),
      err => {
        assert.equal(err.status, 409)
        assert.equal(err.code, 'changed_since')
        assert.deepStrictEqual(err.files, ['a.txt'])
        return true
      }
    )

    // 一个文件都不应被动
    assert.equal(fs.readFileSync(path.join(workDir, 'a.txt'), 'utf8'), 'a-later\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'b.txt'), 'utf8'), 'b-round\n')
    assert.equal(fs.existsSync(path.join(workDir, 'c.txt')), false)
    assert.equal(fs.readFileSync(path.join(workDir, 'd.txt'), 'utf8'), 'd-round\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'other.txt'), 'utf8'), 'other-later\n')

    // 带 force 才还原这一轮改动，且保留无关文件 other.txt
    const { restored } = await snaps.undo(workDir, before, after, true)
    assert.equal(restored, 4)
    assert.equal(fs.readFileSync(path.join(workDir, 'a.txt'), 'utf8'), 'a-orig\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'b.txt'), 'utf8'), 'b-orig\n')
    assert.equal(fs.readFileSync(path.join(workDir, 'c.txt'), 'utf8'), 'c-orig\n')
    assert.equal(fs.existsSync(path.join(workDir, 'd.txt')), false)
    assert.equal(fs.readFileSync(path.join(workDir, 'other.txt'), 'utf8'), 'other-later\n')
  } finally {
    env.cleanup()
  }
})

test('家目录拒绝存快照并抛 no_snapshot', async () => {
  const { env, snaps } = makeSnapEnv('ai-hub-snap-home-')
  try {
    await assert.rejects(
      () => snaps.take(env.sourceHome),
      err => {
        assert.equal(err.status, 409)
        assert.equal(err.code, 'no_snapshot')
        return true
      }
    )
  } finally {
    env.cleanup()
  }
})
