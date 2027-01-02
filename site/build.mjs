// 拼出主页：node site/build.mjs [输出文件夹] [--serve]。文字都在 text.json，版面只有 page.html 一份
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'

const here = import.meta.dirname, root = path.dirname(here)
const out = path.resolve(process.argv[2]?.startsWith('--') ? 'dist/site' : process.argv[2] || 'dist/site')
const repo = 'https://github.com/a3401222006-bit/ai-hub'
// 前三家自带，其余是设置里能直接加的（server/agents.mjs 的 presets）
const names = { claude: 'Claude', codex: 'GPT', antigravity: 'Gemini', deepseek: 'DeepSeek', grok: 'Grok', qwen: 'Qwen Code', kimi: 'Kimi Code', copilot: 'GitHub Copilot', opencode: 'OpenCode', codebuddy: 'CodeBuddy' }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const page = fs.readFileSync(path.join(here, 'page.html'), 'utf8'), texts = JSON.parse(fs.readFileSync(path.join(here, 'text.json'), 'utf8'))
const put = (from, to) => { to = path.join(out, to); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(root, from), to) }

for (const [id, t] of Object.entries(texts)) {
  const raw = {
    chips: t.questions.map((x, i) => `<button type="button" aria-pressed="${!i}">${esc(x.q)}</button>`).join(''),
    columns: t.questions[0].who.map((p, i) => `<article class="${p}"><i data-face="${p}" data-mood="done"></i><h2>${names[p]}</h2><p>${esc(t.questions[0].a[i])}</p></article>`).join(''),
    ais: Object.entries(names).map(([p, n]) => `<li class="${p}"><i data-face="${p}" data-mood="idle"></i>${n}</li>`).join(''),
    feats: t.featList.map(([q, a]) => `<div><dt>${esc(q)}</dt><dd>${esc(a)}</dd></div>`).join(''),
    trust: t.trustList.map(([q, a]) => `<div><dt>${esc(q)}</dt><dd>${esc(a)}</dd></div>`).join(''),
    demo: JSON.stringify({ names, questions: t.questions, kept: t.kept, backed: t.backed }).replaceAll('<', '\\u003c')
  }
  const html = page.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (k in raw) return raw[k]
    const v = k === 'repo' ? repo : t[k]
    if (v === undefined) throw new Error(`text.json 的 ${id} 少了 ${k}`)
    return esc(v)
  })
  const file = path.join(out, t.base ? id : '', 'index.html')
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, html)
}
for (const f of ['site.css', 'site.js']) put('site/' + f, f)
put('web/faces.js', 'faces.js'); put('web/icon.svg', 'icon.svg')
for (const f of ['board.jpg', 'compare.jpg']) put('docs/' + f, 'img/' + f)
for (const f of ['board.en.jpg', 'compare.en.jpg']) put('docs/i18n/' + f, 'img/' + f)
console.log('主页在 ' + out)

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' }
  http.createServer((q, r) => {
    let f = path.join(out, decodeURIComponent(new URL(q.url, 'http://x').pathname))
    if (f !== out && !f.startsWith(out + path.sep)) return r.writeHead(404).end()
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html')
    if (!fs.existsSync(f)) return r.writeHead(404).end()
    r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(fs.readFileSync(f))
  }).listen(4790, '127.0.0.1', () => console.log('预览 http://127.0.0.1:4790'))
}
