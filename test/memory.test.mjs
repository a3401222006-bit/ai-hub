import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { extractImports, parseMeta, estimateContext as serverEstimate, memoryApi } from '../server/memory.mjs'
import { open } from '../server/db.mjs'
import { estimateContext, diffLines } from '../web/memory.js'
import { makeEnv, writeFile, writeLines, claudePath, startApp } from './helper.mjs'

const fakeCliPath = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url))
const H = { 'x-ai-hub': '1' }
const WIN = process.platform === 'win32'

function makeCli() {
  return {
    claude: [process.execPath, fakeCliPath, 'claude'],
    codex: [process.execPath, fakeCliPath, 'codex'],
    antigravity: [process.execPath, fakeCliPath, 'agy'],
  }
}

function encodeProj(dir) {
  return dir.replace(/[^a-zA-Z0-9]/g, '-')
}

function linkDir(target, linkPath) {
  fs.symlinkSync(target, linkPath, WIN ? 'junction' : 'dir')
}

function seedProjectSession(sourceHome, projDir, folderName = 'proj-sess') {
  writeLines(claudePath(sourceHome, folderName, 's1.jsonl'), [
    { type: 'user', uuid: 'u1', cwd: projDir, timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '测试项目会话' } },
    { type: 'assistant', uuid: 'a1', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '收到' }] } },
  ])
}

test('名单：全局、嵌套导入最多 5 层、循环、代码块里的 @、项目规则和记忆（过滤临时目录）', async t => {
  const env = makeEnv('ai-hub-mem-list-')
  const projA = path.join(env.root, 'proj-alpha')
  const projUnknown = path.join(env.root, 'proj-unknown')
  fs.mkdirSync(projA, { recursive: true })
  fs.mkdirSync(projUnknown, { recursive: true })
  seedProjectSession(env.sourceHome, projA, encodeProj(projA))

  // 全局规则 + 嵌套 6 层 + 循环 + 代码块 / 行内代码里的 @ + ~/ 导入
  writeFile(path.join(env.sourceHome, '.claude', 'CLAUDE.md'), [
    '# 全局主规则',
    '引用 @./sub/l1.md 和 @~/shared/home-rule.md',
    '行内代码 `@./sub/fake-inline.md` 不算，邮箱 user@example.md 不算，非 md @./sub/note.txt 不算',
    '```md',
    '@./sub/fake-fence.md',
    '```',
    '~~~',
    '@./sub/fake-tilde.md',
    '~~~',
  ].join('\n'))
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'fake-inline.md'), '假导入')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'fake-fence.md'), '假导入')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'fake-tilde.md'), '假导入')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'note.txt'), '不是 md')
  writeFile(path.join(env.sourceHome, 'shared', 'home-rule.md'), '# 家目录共享规则\n你好')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'l1.md'), '第 1 层 @./l2.md 循环回指 @../CLAUDE.md')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'l2.md'), '第 2 层 @./l3.md')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'l3.md'), '第 3 层 @./l4.md')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'l4.md'), '第 4 层 @./l5.md')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'l5.md'), '第 5 层 @./l6.md')
  writeFile(path.join(env.sourceHome, '.claude', 'sub', 'l6.md'), '第 6 层（超过上限不该出现）')

  writeFile(path.join(env.sourceHome, '.codex', 'AGENTS.md'), '# Codex 全局规则')
  writeFile(path.join(env.sourceHome, '.gemini', 'GEMINI.md'), '# Gemini 全局规则')

  // 项目规则（projA 已知，projUnknown 未知）
  writeFile(path.join(projA, 'CLAUDE.md'), '# 项目规则\n参考 @./docs/guide.md @~/shared/team.md')
  writeFile(path.join(env.sourceHome, 'shared', 'team.md'), '@./steps.md')
  writeFile(path.join(env.sourceHome, 'shared', 'steps.md'), '# 操作步骤')
  writeFile(path.join(projA, 'docs', 'guide.md'), '# 项目指南')
  writeFile(path.join(projA, 'AGENTS.md'), '# 项目 Codex 规则')
  writeFile(path.join(projA, '.claude', 'CLAUDE.md'), '# 隐藏目录里的规则')
  writeFile(path.join(projA, 'README.md'), '普通说明，不应出现在名单里')
  writeFile(path.join(projUnknown, 'CLAUDE.md'), '未知项目的规则，不应出现')

  // 记忆（正常项目 + 临时目录 Temp / scratch）
  writeFile(path.join(env.sourceHome, '.claude', 'projects', encodeProj(projA), 'memory', 'MEMORY.md'), '# 记忆索引\n- [偏好](pref.md)')
  writeFile(path.join(env.sourceHome, '.claude', 'projects', encodeProj(projA), 'memory', 'pref.md'), '---\nname: pref\ndescription: 回答用简体中文大白话\n---\n详细内容')
  writeFile(path.join(env.sourceHome, '.claude', 'projects', 'C--Users-foo-Temp-123', 'memory', 'tmp.md'), '临时目录不该列')
  writeFile(path.join(env.sourceHome, '.claude', 'projects', 'my-scratch-dir', 'memory', 's.md'), 'scratch 目录不该列')

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const res = await app.req({ path: '/api/memory' })
  assert.equal(res.status, 200)
  const { files } = res.json()
  const names = files.map(f => `${f.group}:${f.name}`)

  // 全局 3 个 + ~/shared/home-rule.md + l1..l5
  assert.ok(names.includes('global:CLAUDE.md'))
  assert.ok(names.includes('global:AGENTS.md'))
  assert.ok(names.includes('global:GEMINI.md'))
  assert.ok(names.includes('global:home-rule.md'))
  assert.ok(names.includes('project:steps.md'))
  for (let i = 1; i <= 5; i++) assert.ok(names.includes(`global:sub/l${i}.md`), `缺 l${i}`)
  assert.ok(!names.some(n => n.includes('l6.md')), '超过 5 层不应出现')
  assert.ok(!names.some(n => n.includes('fake-')), '代码块里的 @ 不应导入')
  assert.ok(!names.some(n => n.includes('note.txt')), '非 .md 不应导入')

  // importedBy 链完整
  const gMain = files.find(f => f.group === 'global' && f.name === 'CLAUDE.md')
  const gL1 = files.find(f => f.group === 'global' && f.name === 'sub/l1.md')
  const gL2 = files.find(f => f.group === 'global' && f.name === 'sub/l2.md')
  assert.equal(gMain.importedBy, null)
  assert.equal(gL1.importedBy, gMain.id)
  assert.equal(gL2.importedBy, gL1.id)
  assert.deepEqual(gMain.providers, ['claude'])

  // 项目规则只含已知项目
  assert.ok(names.includes('project:CLAUDE.md'))
  assert.ok(names.includes('project:docs/guide.md'))
  assert.ok(names.includes('project:AGENTS.md'))
  assert.ok(names.includes('project:.claude/CLAUDE.md'))
  assert.ok(!names.some(n => n.includes('README.md')))
  assert.ok(!files.some(f => f.path.includes('proj-unknown')))

  // 记忆：对上已知文件夹显示文件夹名，取 frontmatter description 和第一个标题，过滤 Temp/scratch
  const mems = files.filter(f => f.group === 'memory')
  assert.equal(mems.length, 2)
  const pref = mems.find(f => f.name === 'pref.md')
  const idx = mems.find(f => f.name === 'MEMORY.md')
  assert.equal(pref.project, 'proj-alpha')
  assert.equal(pref.title, '回答用简体中文大白话')
  assert.equal(idx.project, 'proj-alpha')
  assert.equal(idx.title, '记忆索引')
})

test('名单外的 id 404，改名换链接后拒绝 403，合法的目录链接正常可用', async t => {
  const env = makeEnv('ai-hub-mem-sec-')
  const proj = path.join(env.root, 'proj-sec')
  const outsideDir = path.join(env.root, 'outside-dir')
  const outsideFile = path.join(outsideDir, 'secret.md')
  const realMemDir = path.join(env.root, 'real-linked-memory')
  fs.mkdirSync(proj, { recursive: true })
  writeFile(outsideFile, '外面的机密文件')
  writeFile(path.join(outsideDir, 'CLAUDE.md'), '外面的 CLAUDE.md')
  writeFile(path.join(proj, '.claude', 'CLAUDE.md'), '项目内原本的规则')
  writeFile(path.join(realMemDir, 'linked-ok.md'), '# 链接目录里的记忆\n原本内容')
  seedProjectSession(env.sourceHome, proj, encodeProj(proj))

  // 允许 memory 目录本身是链接
  const memParent = path.join(env.sourceHome, '.claude', 'projects', encodeProj(proj))
  fs.mkdirSync(memParent, { recursive: true })
  linkDir(realMemDir, path.join(memParent, 'memory'))

  // 再放一个普通记忆文件用于硬链接替换测试
  const hardTarget = path.join(realMemDir, 'will-link.md')
  writeFile(hardTarget, '准备被硬链接替换')

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  // 1. 名单外 id 返回 404
  const randomId = createHash('sha256').update(outsideFile).digest('hex')
  assert.equal((await app.req({ path: `/api/memory/${randomId}` })).status, 404)
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${randomId}`, headers: H, body: { text: 'x', hash: 'abc' } })).status, 404)
  assert.equal((await app.req({ method: 'POST', path: `/api/memory/${randomId}/delete`, headers: H, body: { hash: 'abc' } })).status, 404)
  assert.equal((await app.req({ path: `/api/memory/not-even-hex` })).status, 404)

  // 2. 合法链接记忆目录可正常读写
  const list1 = (await app.req({ path: '/api/memory' })).json().files
  const linkedOk = list1.find(f => f.name === 'linked-ok.md')
  assert.ok(linkedOk, '记忆目录本身是链接时应能列出')
  const detailOk = (await app.req({ path: `/api/memory/${linkedOk.id}` })).json()
  assert.equal(detailOk.readOnly, false)
  const saveOk = await app.req({ method: 'PATCH', path: `/api/memory/${linkedOk.id}`, headers: H, body: { text: '# 链接目录里的记忆\n改过的内容', hash: detailOk.hash } })
  assert.equal(saveOk.status, 200)
  assert.equal(fs.readFileSync(path.join(realMemDir, 'linked-ok.md'), 'utf8'), '# 链接目录里的记忆\n改过的内容')

  // 3. 把项目里的 .claude 改名并换成指向 outsideDir 的目录联接 → 拒绝 403
  const hiddenRule = list1.find(f => f.group === 'project' && f.name === '.claude/CLAUDE.md')
  assert.ok(hiddenRule)
  const dotClaude = path.join(proj, '.claude')
  fs.renameSync(dotClaude, path.join(proj, '.claude.bak'))
  linkDir(outsideDir, dotClaude)

  const afterSwapGet = await app.req({ path: `/api/memory/${hiddenRule.id}` })
  assert.equal(afterSwapGet.status, 403)
  const afterSwapPatch = await app.req({ method: 'PATCH', path: `/api/memory/${hiddenRule.id}`, headers: H, body: { text: '试图篡改外部', hash: 'any' } })
  assert.equal(afterSwapPatch.status, 403)
  assert.equal(fs.readFileSync(path.join(outsideDir, 'CLAUDE.md'), 'utf8'), '外面的 CLAUDE.md')

  // 4. 把记忆文件换成指向外部的硬链接 → 拒绝 403
  const willLink = list1.find(f => f.name === 'will-link.md')
  assert.ok(willLink)
  fs.unlinkSync(hardTarget)
  fs.linkSync(outsideFile, hardTarget)
  assert.equal((await app.req({ path: `/api/memory/${willLink.id}` })).status, 403)
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), '外面的机密文件')
})

test('哈希冲突 409、BOM 和换行保留、混合换行存时统一、二进制/超 1MB 只读、跨源拦截', async t => {
  const env = makeEnv('ai-hub-mem-edit-')
  const bomFile = path.join(env.sourceHome, '.claude', 'CLAUDE.md')
  const mixedFile = path.join(env.sourceHome, '.codex', 'AGENTS.md')
  const binFile = path.join(env.sourceHome, '.gemini', 'GEMINI.md')

  // UTF-8 BOM + CRLF
  writeFile(bomFile, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('第一行\r\n第二行\r\n', 'utf8')]))
  // 混合换行（\r\n 和 \n 混用）
  writeFile(mixedFile, '第一行\r\n第二行\n第三行')
  // 二进制控制字节
  writeFile(binFile, Buffer.from([0x23, 0x20, 0x00, 0x01, 0x02]))

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const files = (await app.req({ path: '/api/memory' })).json().files
  const fBom = files.find(f => f.name === 'CLAUDE.md')
  const fMixed = files.find(f => f.name === 'AGENTS.md')
  const fBin = files.find(f => f.name === 'GEMINI.md')

  // 缺头或跨源 403
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${fBom.id}`, headers: {}, body: { text: 'a', hash: 'b' } })).status, 403)
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${fBom.id}`, headers: { ...H, Origin: 'http://evil.example' }, body: { text: 'a', hash: 'b' } })).status, 403)

  // 1. BOM + CRLF 保留
  const d1 = (await app.req({ path: `/api/memory/${fBom.id}` })).json()
  assert.equal(d1.readOnly, false)
  const save1 = await app.req({ method: 'PATCH', path: `/api/memory/${fBom.id}`, headers: H, body: { text: '改过一\n改过二\n', hash: d1.hash } })
  assert.equal(save1.status, 200)
  const rawBytes = fs.readFileSync(bomFile)
  assert.deepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], '应保留 UTF-8 BOM')
  assert.equal(rawBytes.subarray(3).toString('utf8'), '改过一\r\n改过二\r\n', '应保留 CRLF 换行')

  // 2. 哈希冲突 409 带最新内容和哈希
  const clash = await app.req({ method: 'PATCH', path: `/api/memory/${fBom.id}`, headers: H, body: { text: '旧版本试图覆盖', hash: d1.hash } })
  assert.equal(clash.status, 409)
  const clashBody = clash.json()
  assert.equal(clashBody.hash, save1.json().hash)
  assert.equal(clashBody.text, '改过一\r\n改过二\r\n')
  // 用冲突返回的新哈希覆盖成功
  const save2 = await app.req({ method: 'PATCH', path: `/api/memory/${fBom.id}`, headers: H, body: { text: '确认覆盖', hash: clashBody.hash } })
  assert.equal(save2.status, 200)

  // 3. 混合换行存时统一、二进制只读
  const dMixed = (await app.req({ path: `/api/memory/${fMixed.id}` })).json()
  assert.equal(dMixed.readOnly, false)
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${fMixed.id}`, headers: H, body: { text: dMixed.text + '\n第四行', hash: dMixed.hash } })).status, 200)
  assert.equal(fs.readFileSync(mixedFile, 'utf8'), '第一行\n第二行\n第三行\n第四行', '统一成占多数的换行')

  fs.writeFileSync(mixedFile, '甲\r乙\n丙\n丁')
  const dCr = (await app.req({ path: `/api/memory/${fMixed.id}` })).json()
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${fMixed.id}`, headers: H, body: { text: '甲\n乙\n丙\n丁', hash: dCr.hash } })).status, 200)
  assert.equal(fs.readFileSync(mixedFile, 'utf8'), '甲\n乙\n丙\n丁')

  const dBin = (await app.req({ path: `/api/memory/${fBin.id}` })).json()
  assert.equal(dBin.readOnly, true)
  assert.equal(dBin.text, null)
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${fBin.id}`, headers: H, body: { text: '编辑', hash: dBin.hash } })).status, 403)

  // 4. 超过 1MB 只读
  writeFile(bomFile, 'a'.repeat(1024 * 1024 + 100))
  const dBig = (await app.req({ path: `/api/memory/${fBom.id}` })).json()
  assert.equal(dBig.readOnly, true)
  assert.equal((await app.req({ method: 'PATCH', path: `/api/memory/${fBom.id}`, headers: H, body: { text: '小', hash: dBig.hash } })).status, 403)
})

test('备份与恢复、只留 20 份', async t => {
  const env = makeEnv('ai-hub-mem-bak-')
  const ruleFile = path.join(env.sourceHome, '.claude', 'CLAUDE.md')
  writeFile(ruleFile, '版本 0')

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const f = (await app.req({ path: '/api/memory' })).json().files[0]
  let curHash = (await app.req({ path: `/api/memory/${f.id}` })).json().hash

  // 连续修改 23 次，应只保留最近 20 份备份
  for (let i = 1; i <= 23; i++) {
    const r = await app.req({ method: 'PATCH', path: `/api/memory/${f.id}`, headers: H, body: { text: `版本 ${i}`, hash: curHash } })
    assert.equal(r.status, 200)
    curHash = r.json().hash
  }

  const histRes = await app.req({ path: `/api/memory/${f.id}/history` })
  assert.equal(histRes.status, 200)
  const { items } = histRes.json()
  assert.equal(items.length, 20)
  assert.equal(items[0].text, '版本 22')
  assert.equal(items[19].text, '版本 3')

  const bakDir = path.join(env.home, 'memory-backup', f.id.slice(0, 16))
  const bakFiles = fs.readdirSync(bakDir).filter(x => /^\d+\.md$/.test(x))
  assert.equal(bakFiles.length, 20)

  // 恢复到「版本 10」，同时把当前的「版本 23」备份下来
  const v10 = items.find(x => x.text === '版本 10')
  assert.ok(v10)
  // 哈希不对 409
  assert.equal((await app.req({ method: 'POST', path: `/api/memory/${f.id}/restore`, headers: H, body: { at: v10.at, hash: 'wrong' } })).status, 409)

  const restored = await app.req({ method: 'POST', path: `/api/memory/${f.id}/restore`, headers: H, body: { at: v10.at, hash: curHash } })
  assert.equal(restored.status, 200)
  assert.equal(restored.json().text, '版本 10')
  assert.equal(fs.readFileSync(ruleFile, 'utf8'), '版本 10')

  const histAfter = (await app.req({ path: `/api/memory/${f.id}/history` })).json().items
  assert.equal(histAfter.length, 20)
  assert.equal(histAfter[0].text, '版本 23')

  const binary = Buffer.from([0, 1, 2, 3])
  fs.writeFileSync(ruleFile, binary)
  const current = (await app.req({ path: `/api/memory/${f.id}` })).json()
  assert.equal(current.readOnly, true)
  const blocked = await app.req({ method: 'POST', path: `/api/memory/${f.id}/restore`, headers: H, body: { at: v10.at, hash: current.hash } })
  assert.equal(blocked.status, 403)
  assert.deepEqual(fs.readFileSync(ruleFile), binary)
})

test('双反引号包住的代码里可以有单反引号', () => {
  assert.deepEqual(extractImports('``示例 @fake.md ` 内容`` @real.md'), ['real.md'])
})

test('空元数据后的分隔线不吞掉正文标题', () => {
  assert.equal(parseMeta('---\n---\n# 发布步骤\n---\n正文'), '发布步骤')
})

test('记忆标题保留 C# 末尾的井号', () => {
  assert.equal(parseMeta('# 学习 C#'), '学习 C#')
  assert.equal(parseMeta('# 学习 C# ##'), '学习 C#')
})

test('记忆标题跳过围栏代码里的注释', () => {
  assert.equal(parseMeta('~~~sh\n# 示例注释\n~~~\n## 正文标题'), '正文标题')
})

test('空标题下的正文不当作记忆标题', () => {
  assert.equal(parseMeta('#\n正文\n## 真正的标题'), '真正的标题')
})

test('记忆描述留空时取正文标题', () => {
  assert.equal(parseMeta('---\ndescription:\ntype: user\n---\n# 正文标题'), '正文标题')
})

test('删除只限记忆（可 restore 撤销），新建只限名单', async t => {
  const env = makeEnv('ai-hub-mem-cd-')
  const projKnown = path.join(env.root, 'proj-known')
  const projUnknown = path.join(env.root, 'proj-unknown')
  fs.mkdirSync(projKnown, { recursive: true })
  fs.mkdirSync(projUnknown, { recursive: true })
  seedProjectSession(env.sourceHome, projKnown, encodeProj(projKnown))

  writeFile(path.join(env.sourceHome, '.claude', 'CLAUDE.md'), '全局规则不能删')
  writeFile(path.join(projKnown, 'CLAUDE.md'), '项目规则不能删')
  writeFile(path.join(env.sourceHome, '.claude', 'projects', encodeProj(projKnown), 'memory', 'note-a.md'), '# 笔记 A\n内容 A')

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const post = (p, body) => app.req({ method: 'POST', path: p, headers: H, body })
  const list = (await app.req({ path: '/api/memory' })).json().files
  const gRule = list.find(f => f.group === 'global')
  const pRule = list.find(f => f.group === 'project')
  const mem = list.find(f => f.group === 'memory')

  // 1. 删除只限记忆
  const gHash = (await app.req({ path: `/api/memory/${gRule.id}` })).json().hash
  const pHash = (await app.req({ path: `/api/memory/${pRule.id}` })).json().hash
  assert.equal((await post(`/api/memory/${gRule.id}/delete`, { hash: gHash })).status, 403)
  assert.equal((await post(`/api/memory/${pRule.id}/delete`, { hash: pHash })).status, 403)

  const mHash = (await app.req({ path: `/api/memory/${mem.id}` })).json().hash
  const del = await post(`/api/memory/${mem.id}/delete`, { hash: mHash })
  assert.equal(del.status, 200)
  const { backupAt } = del.json()
  assert.ok(backupAt > 0)
  assert.equal((await app.req({ path: `/api/memory/${mem.id}` })).status, 404)

  // 用 restore 撤销删除
  const undo = await post(`/api/memory/${mem.id}/restore`, { at: backupAt, hash: null })
  assert.equal(undo.status, 200)
  assert.equal(undo.json().text, '# 笔记 A\n内容 A')

  // 2. 新建项目规则：只限已知文件夹和 5 种文件名
  const createdRule = await post('/api/memory', { group: 'project', cwd: projKnown, name: 'GEMINI.md', text: '# Gemini 规则' })
  assert.equal(createdRule.status, 201)
  assert.equal(createdRule.json().name, 'GEMINI.md')
  assert.equal((await post('/api/memory', { group: 'project', cwd: projKnown, name: 'GEMINI.md', text: '重复' })).status, 409)

  assert.equal((await post('/api/memory', { group: 'project', cwd: projUnknown, name: 'CLAUDE.md', text: '未知项目' })).status, 403)
  assert.equal((await post('/api/memory', { group: 'project', cwd: projKnown, name: 'README.md', text: '不在名单' })).status, 400)
  assert.equal((await post('/api/memory', { group: 'project', cwd: projKnown, name: '../evil.md', text: '越界' })).status, 400)

  // 3. 新建记忆：同目录 + 名字只许小写字母数字和 -
  const createdMem = await post('/api/memory', { group: 'memory', like: mem.id, name: 'deploy-2026', text: '# 发布步骤' })
  assert.equal(createdMem.status, 201)
  assert.equal(createdMem.json().name, 'deploy-2026.md')
  assert.equal((await post('/api/memory', { group: 'memory', like: mem.id, name: 'deploy-2026', text: '重名' })).status, 409)

  for (const badName of ['', 'UpperCase', 'under_score', '-leading', '../escape', 'a/b', '中文']) {
    assert.equal((await post('/api/memory', { group: 'memory', like: mem.id, name: badName, text: '' })).status, 400, badName)
  }
  assert.equal((await post('/api/memory', { group: 'memory', like: pRule.id, name: 'ok-name', text: '' })).status, 400)
})

test('有密钥只读不泄露、搜索、纯函数核对', async t => {
  const env = makeEnv('ai-hub-mem-secret-')
  const secret = 'sk-' + 'AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  const secretFile = path.join(env.sourceHome, '.claude', 'CLAUDE.md')
  const cleanFile = path.join(env.sourceHome, '.codex', 'AGENTS.md')
  writeFile(secretFile, `不要泄露\ntoken=${secret}\n结束`)
  writeFile(cleanFile, '# 协作守则\n提交前必须跑完整单元测试\n保持界面简洁')

  const app = await startApp(env, { cli: makeCli() })
  t.after(async () => {
    await app.close()
    env.cleanup()
  })

  const files = (await app.req({ path: '/api/memory' })).json().files
  const fSec = files.find(f => f.name === 'CLAUDE.md')
  const fClean = files.find(f => f.name === 'AGENTS.md')

  // 1. 有密钥只读且已遮盖
  const resSec = await app.req({ path: `/api/memory/${fSec.id}` })
  assert.equal(resSec.status, 200)
  assert.ok(!resSec.text.includes(secret), '返回内容绝不能包含密钥原文')
  const dSec = resSec.json()
  assert.equal(dSec.readOnly, true)
  assert.match(dSec.text, /\[已遮住\]/)

  // 拒绝把遮住后的内容存回去
  const trySave = await app.req({ method: 'PATCH', path: `/api/memory/${fSec.id}`, headers: H, body: { text: dSec.text, hash: dSec.hash } })
  assert.equal(trySave.status, 403)
  assert.ok(fs.readFileSync(secretFile, 'utf8').includes(secret), '磁盘原文件不应被改写')

  // 搜索不能侧信道搜出密钥原文
  const sSecret = (await app.req({ path: '/api/memory/search?q=' + encodeURIComponent(secret) })).json()
  assert.equal(sSecret.results.length, 0)

  // 2. 正常搜索
  const sHit = (await app.req({ path: '/api/memory/search?q=' + encodeURIComponent('单元测试') })).json()
  assert.equal(sHit.results.length, 1)
  assert.equal(sHit.results[0].id, fClean.id)
  assert.equal(sHit.results[0].line, 2)
  assert.match(sHit.results[0].snippet, /单元测试/)

  const sEmpty = (await app.req({ path: '/api/memory/search?q=' })).json()
  assert.deepEqual(sEmpty.results, [])

  // 3. 纯函数核对
  assert.deepEqual(extractImports('@./a.md\n```\n@./b.md\n```\n`@./c.md` @~/d.md'), ['./a.md', '~/d.md'])
  assert.equal(parseMeta('---\ndescription: "简短说明"\n---\n# 标题'), '简短说明')
  assert.equal(parseMeta('# 正文标题\n内容'), '正文标题')
  assert.deepEqual(estimateContext('中文abcd'), { chars: 6, tokens: 3 })
  assert.deepEqual(serverEstimate('中文abcd'), { chars: 6, tokens: 3 })
  const d = diffLines('a\nb\nc', 'a\nx\nc')
  assert.deepEqual(d, [[' ', 'a'], ['-', 'b'], ['+', 'x'], [' ', 'c']])
})

test('仅用回车换行的记忆优先显示描述', () => {
  assert.equal(parseMeta('---\rdescription: 发布步骤\r---\r# 正文'), '发布步骤')
})

test('AI 正在改这个项目时不让存规则，也不多留备份；项目外面导入的文件照常能存', async t => {
  const env = makeEnv('ai-hub-mem-lock-'), proj = path.join(env.root, 'proj')
  writeFile(path.join(proj, 'CLAUDE.md'), '规则\n@~/shared.md')
  writeFile(path.join(env.sourceHome, 'shared.md'), '共用')
  seedProjectSession(env.sourceHome, proj)
  await (await startApp(env, { cli: makeCli() })).close()
  const db = open(env.home)
  t.after(() => { db.close(); env.cleanup() })
  let busy = true
  const locked = [], api = memoryApi(db, { home: env.home, sourceHome: env.sourceHome, lock: dir => {
    locked.push(dir)
    if (busy) throw Object.assign(Error(), { code: 'folder_busy' })
    return () => {}
  } })
  const { files } = (await api.list())[1]
  const rule = files.find(f => f.path.endsWith('CLAUDE.md')), shared = files.find(f => f.path.endsWith('shared.md'))
  const save = async (f, text) => api.patch(f.id, { text, hash: (await api.get(f.id))[1].hash })
  await assert.rejects(save(rule, '新\n@~/shared.md'), { code: 'folder_busy' })
  assert.equal((await api.history(rule.id))[1].items.length, 0)
  assert.equal((await save(shared, '新共用'))[0], 200)
  assert.deepEqual(locked, [fs.realpathSync(proj)])
  busy = false
  assert.equal((await save(rule, '新'))[0], 200)
  assert.equal((await api.history(rule.id))[1].items.length, 1)
})
