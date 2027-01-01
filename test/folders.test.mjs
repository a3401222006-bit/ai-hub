import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { open } from '../server/db.mjs'
import { Chat } from '../server/chat.mjs'
import { foldersFor, autoFolder, usedFolder } from '../web/sidebar.js'
import { makeEnv } from './helper.mjs'

test('options 的文件夹带上哪几家用过、各自最近时间；已经删掉的文件夹不列', async t => {
  const env = makeEnv(), db = open(env.home)
  t.after(() => { db.close(); env.cleanup() })
  const both = path.join(env.root, 'both'), only = path.join(env.root, 'only'), seen = path.join(env.root, 'imported')
  for (const dir of [both, only, seen]) fs.mkdirSync(dir)
  const add = (id, provider, cwd, at, origin = 'app') => {
    db.prepare('INSERT INTO threads(id,machine,created_at,updated_at) VALUES(?,?,?,?)').run(id, 'm', at, at)
    db.prepare('INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,cwd,adapter_version) VALUES(?,?,?,?,?,?,?,1)').run('n' + id, id, provider, origin, id, 'm', cwd)
  }
  add('a', 'claude', both, 10); add('b', 'codex', both, 20); add('c', 'claude', both, 30)
  add('d', 'codex', only, 40); add('e', 'claude', seen, 50, 'subagent'); add('f', 'claude', path.join(env.root, '删掉了'), 60)
  const chat = Object.assign(Object.create(Chat.prototype), {
    db, trees: { treeOf: () => null }, members: () => [], agents: { state: {}, summary: () => [] },
    models: Promise.resolve([]), modelMembers: '', modelsAt: Date.now()
  })
  assert.deepEqual((await chat.options()).folders, [
    { name: 'only', cwd: only, used: { codex: 40 } },
    { name: 'both', cwd: both, used: { claude: 30, codex: 20 } }
  ])
})

const folders = [
  { name: 'c', cwd: 'D:/c', used: { claude: 90 } },
  { name: 'both', cwd: 'D:\\both', used: { claude: 80, codex: 10 } },
  { name: 'g', cwd: 'D:/g', used: { codex: 50 } },
  { name: 'g-p-ab12', cwd: 'D:/x/g-p-ab12', used: { codex: 99 } }
]
const cwds = list => list.map(f => f.cwd)

test('选了一家只列它用过的，最近的在前；没用过或没有单独一家就列全部', () => {
  assert.deepEqual(cwds(foldersFor(folders, 'codex')), ['D:/g', 'D:\\both'])
  assert.deepEqual(cwds(foldersFor(folders, 'claude')), ['D:/c', 'D:\\both'])
  for (const who of ['antigravity', null, undefined])
    assert.deepEqual(cwds(foldersFor(folders, who)), ['D:/c', 'D:\\both', 'D:/g'])
  // 连着的旧版电脑没有 used 字段
  assert.deepEqual(cwds(foldersFor([{ cwd: 'D:/old' }], 'codex')), ['D:/old'])
})

test('自动填这家最近用过的；没用过退回上次发出去的那个', () => {
  assert.equal(autoFolder(folders, 'codex', 'D:/last'), 'D:/g')
  assert.equal(autoFolder(folders, 'claude', 'D:/last'), 'D:/c')
  assert.equal(autoFolder(folders, 'antigravity', 'D:/last'), 'D:/last')
  assert.equal(autoFolder(folders, null, 'D:/last'), 'D:/last')
  assert.equal(autoFolder([{ cwd: 'D:/old' }], 'codex', ''), '')
  assert.equal(autoFolder(undefined, 'codex', 'D:/last'), 'D:/last')
})

test('刚开过会话的文件夹马上算这家最近的', () => {
  const next = usedFolder(folders, 'd:/BOTH/', 'codex', 100)
  assert.equal(next.length, folders.length)
  assert.deepEqual(next[0], { name: 'both', cwd: 'D:\\both', used: { claude: 80, codex: 100 } })
  assert.equal(autoFolder(next, 'codex', ''), 'D:\\both')
  assert.equal(autoFolder(usedFolder(next, 'D:/new', 'antigravity', 101), 'antigravity', ''), 'D:/new')
})
