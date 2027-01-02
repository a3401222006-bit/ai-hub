import { face, setMood } from './faces.js'
import { tank } from './drops.js'
const $ = (s, el = document) => [...el.querySelectorAll(s)]
const { scenes, names, questions, kept, backed } = JSON.parse(document.getElementById('demo').textContent)
const press = (list, b) => list.forEach(x => x.setAttribute('aria-pressed', x === b))
const water = tank(document.getElementById('tank'), document.getElementById('faces')), plays = $('[data-scene]'), insides = $('[data-inside]')
for (const b of plays) b.onclick = () => { press(plays, b); water.play(b.dataset.scene); document.getElementById('say').textContent = scenes[b.dataset.scene] }
for (const b of insides) b.onclick = () => { press(insides, b); water.inside(!!b.dataset.inside) }
for (const b of $('[data-fish]')) b.onclick = () => { press($(`[data-fish=${b.dataset.fish}]`), b); water.keep(b.dataset.fish, +b.dataset.n); if (insides[1].ariaPressed === 'true') insides[0].click() }
for (const box of $('[data-face]')) box.append(face(box.dataset.face, box.dataset.mood, { live: true }))

// 点一个问题：三张脸先想，再各按自己的速度说，说完换表情
const still = matchMedia('(prefers-reduced-motion:reduce)'), chips = $('#chips button'), cols = $('#three article')
let round = 0
const sleep = ms => new Promise(ok => setTimeout(ok, ms))
async function answer(col, who, text, i, mine) {
  if (col.className !== who) { // 换一家上场
    col.className = who; col.querySelector('h2').textContent = names[who]
    col.querySelector('i').replaceChildren(face(who, 'think', { live: true }))
  }
  const box = col.querySelector('svg'), p = col.querySelector('p'), mood = m => setMood(box, who, m, 'q' + mine)
  if (still.matches) { p.textContent = text; return mood('done') }
  p.textContent = ''; p.className = 'caret'; mood('think')
  await sleep([700, 1100, 450][i])
  if (mine !== round) return
  mood('write')
  const step = /[一-鿿]/.test(text) ? 1 : 3
  for (let n = step; n < text.length + step; n += step) {
    p.textContent = text.slice(0, n)
    await sleep([42, 50, 36][i])
    if (mine !== round) return
  }
  p.className = ''; mood('done')
}
chips.forEach((chip, k) => chip.onclick = () => {
  const mine = ++round
  press(chips, chip)
  cols.forEach((col, i) => answer(col, questions[k].who[i], questions[k].a[i], i, mine))
})

for (const hunk of $('[data-hunk]')) for (const b of $('button', hunk)) b.onclick = () => {
  hunk.dataset.state = b.dataset.do
  for (const x of $('button', hunk)) x.setAttribute('aria-pressed', x === b)
  hunk.querySelector('output').textContent = b.dataset.do === 'keep' ? kept : backed
}

// 能问到最新版就直接给下载地址，问不到仍是发布页
fetch('https://api.github.com/repos/a3401222006-bit/ai-hub/releases/latest').then(r => r.ok ? r.json() : null).then(r => {
  for (const a of $('[data-asset]')) { const hit = r?.assets?.find(x => x.name.endsWith(a.dataset.asset)); if (hit) a.href = hit.browser_download_url }
}).catch(() => { })
const ua = navigator.userAgent
document.getElementById('dl').href = /Windows/.test(ua) ? '#win' : /Mac/.test(ua) ? '#mac' : /Linux|X11/.test(ua) && !/Android/.test(ua) ? '#linux' : '#get'
