// 主页上的桌面水滴：水面、相融、碰撞和小鱼的动作照 launcher/overlay.cs 的规格简化而来
import { FISH, ART } from './art.js'
import { face, setArt, setMood } from './faces.js'
setArt(ART, false)
const { PI, max, min, abs, sin, cos, hypot, exp, atan2, round, random } = Math
const R = 26, N = 24, clamp = (x, a, b) => max(a, min(b, x)), rnd = (a, b) => a + random() * (b - a), ease = x => x * x * (3 - 2 * x)
const rgb = (c, a = 1) => `rgba(${c.map(round)},${a})`
const INK = '#211b18', still = matchMedia('(prefers-reduced-motion:reduce)')
const AIS = [['claude', 'Claude', .62, [217, 119, 87], [67, 43, 38]], ['codex', 'GPT', .74, [77, 184, 146], [33, 60, 53]],
  ['antigravity', 'Gemini', .9, [217, 138, 230], [62, 48, 72]], ['deepseek', 'DeepSeek', .5, [74, 134, 255], [22, 38, 74]]]
// 相融时围着团心坐一圈，坐哪个位子看谁离得近，拖动时会换
const REACH = R * 1.3, RING = [-.75, -.25, .25, .75].map(a => a * PI) // 四个位子的方向，从左上角顺时针
const ORDERS = [0, 1, 2, 3].flatMap(a => [0, 1, 2, 3].flatMap(b => [0, 1, 2, 3].filter(c => new Set([a, b, c]).size === 3).map(c => [a, b, c, 6 - a - b - c])))
const SCENES = { help: { busy: [0, 2, 3, 1], join: RING }, work: { busy: [0, 3] }, wait: { busy: [0], wait: 1 }, done: { done: 2 }, out: { dry: 0 } }
const MOOD = { help: d => d.talk > .5 ? 'write' : 'listen', work: d => d.busy ? 'think' : 'idle', wait: d => d.bead ? 'wait' : d.busy ? 'think' : 'idle', done: d => d.spinner ? 'done' : 'idle', out: d => d.dry ? 'out' : 'idle' }

function shapes(rows) {
  return rows.map(row => {
    const [part, color, alpha, d] = row.split('|'), e = /^E (\S+) (\S+) (\S+) (\S+)/.exec(d)
    let path
    if (e) { path = new Path2D(); path.ellipse(+e[1], +e[2], +e[3], +e[4], 0, 0, 7) } else path = new Path2D(d)
    return { part, color: '#' + color, alpha: +alpha, path, eye: part === 'eye' && e ? e.slice(1).map(Number) : null }
  })
}

export function tank(canvas, faces) {
  const G = canvas.getContext('2d'), layer = () => { const c = document.createElement('canvas'); return [c, c.getContext('2d')] }
  const [Mc, M] = layer(), [Ac, A] = layer()
  let W = 340, H = 130, z = 4, dpr = 1, scene = 'help', t = 0, ph = 0, joined = false, pool = 0, flow = [], mem = [], links = [], cast = [], seat = [], hub = { x: 0, y: 0, vx: 0, vy: 0 }, level = 0, held = null, showFaces = false, seen = true, last = 0, acc = 0, running = false
  const D = AIS.map(([id, name, quota, c, k], i) => ({ id, name, quota, q: quota, c, k, i, x: 0, y: 0, vx: 0, vy: 0, hx: 0, hy: 0, m2: 0, v2: 0, sa: 0, m3: 0, v3: 0, lag: 0, h: new Float32Array(N), v: new Float32Array(N), b: [], next: 0, stir: 0, talk: 0,
    fish: { art: shapes(FISH[id][0].shapes), x: 0, y: 4, dir: 1, tilt: 0, p: i * 1.9, hop: 0, air: 0, turn: 0, land: 1, mx: 0, my: 0 }, el: face(id, 'idle', { live: true, key: id }) }))
  for (const d of D) { d.el.classList.add(d.id); faces.append(d.el) }

  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight, narrow = w < 640
    dpr = min(2, devicePixelRatio || 1); canvas.width = round(w * dpr); canvas.height = round(h * dpr)
    const r = narrow ? min(w * .165, h * .165) : min(w * .088, h * .2)
    z = r / R; W = w / z; H = h / z
    SCENES.help.busy = narrow ? [0, 1, 3, 2] : [0, 2, 3, 1] // 从左上角顺时针；照各自的家排，聚拢散开时不交叉
    D.forEach((d, i) => {
      const ox = d.hx, oy = d.hy
      d.hx = narrow ? W * (i % 2 ? .74 : .26) : W * (.14 + .24 * i); d.hy = narrow ? H * (i < 2 ? .28 : .72) : H * (i % 2 ? .44 : .54)
      if (!ox) { d.x = d.hx; d.y = d.hy } else { d.x = clamp(d.x + d.hx - ox, R, W - R); d.y = clamp(d.y + d.hy - oy, R, H - R) }
      d.el.setAttribute('width', r * 2); d.el.setAttribute('height', r * 2)
    })
  }

  const own = d => d.y + R - 2 * R * (.035 + d.q * .87)
  const at = (d, x) => { const i = clamp((x - d.x + R) / (2 * R), 0, .9999) * (N - 1), a = i | 0; return d.h[a] + (d.h[a + 1] - d.h[a]) * (i - a) }
  const shared = x => { let w = 1e-4, q = 0; for (const d of mem) { const k = exp(-(((x - d.x) / (R * .7)) ** 2)) * exp(-(((level - d.y) / R) ** 2)); w += k; q += k * at(d, x) } return level + q / w }
  const surf = (d, x) => { const e = mem.includes(d) ? pool : 0; return (own(d) + at(d, x)) * (1 - e) + (e ? shared(x) * e : 0) }
  const push = (d, x, p) => { const i = (x - d.x + R) / (2 * R) * (N - 1); for (let j = 0; j < N; j++) d.v[j] += p * exp(-((j - i) ** 2) / 5) }
  const dent = (d, angle, v) => { d.sa = angle; d.v2 = clamp(d.v2 - min(2.8, v * .014), -3, 3); d.v3 += rnd(-.5, .5) * min(1, v / 120); push(d, d.x + cos(angle) * R * .8, -min(90, v * .5)) }

  function step(dt) {
    t += dt; ph += dt
    const S = SCENES[scene], turns = S.join?.length ?? 0, end = 1 + turns * 1.9
    if (joined && held && mem.includes(held)) ph = min(ph, end - 2.5) // 正玩着，别散；松手后再待三秒多
    if (S.join) {
      if (!joined && ph > .9 && ph < 1.4) { joined = true; cast = S.busy.map(i => D[i]); mem = [...cast]; seat = [0, 1, 2, 3]; hub = { x: W / 2, y: H / 2, vx: 0, vy: 0 }; links = mem.flatMap((a, i) => mem.slice(i + 1).map(b => ({ a, b, hit: false }))) }
      if (joined && ph > end + 1 && !held) { joined = false; for (const d of mem) d.v2 -= .9 }
      if (ph > end + 4.5) ph = 0
    } else joined = false
    const turn = joined ? Math.floor((ph - 1.6) / 1.9) : -1, who = turn >= 0 && turn < turns ? cast[turn] : null
    if (who && pool > .6 && (ph - 1.6) % 1.9 < 1.35 && random() < dt * 11) {
      const to = mem.filter(d => d !== who)[random() * (mem.length - 1) | 0]
      flow.push({ a: who, b: to, u: 0, s: rnd(.55, .85), r: rnd(2.6, 5.6), o: rnd(-7, 7), p: rnd(0, 6) })
    }
    if (joined) gather(dt)
    for (const d of D) {
      const j = joined ? cast.indexOf(d) : -1, spot = j < 0 ? null : place(j)
      d.busy = !!S.busy?.includes(d.i); d.bead = S.wait === d.i; d.dry = S.dry === d.i; d.spinner = S.done === d.i
      d.talk += ((d === who ? 1 : 0) - d.talk) * dt * 3
      d.q += ((d.dry ? 0 : d.quota) - d.q) * dt * (d.dry ? 1.3 : 2)
      if (d === held) { d.vx += ((held.px - d.x) * 520 - d.vx * 38) * dt; d.vy += ((held.py - d.y) * 520 - d.vy * 38) * dt }
      else if (d.free > 0 && j < 0) { // 甩出去的：滑一阵，慢下来再回家
        const f = exp(-.9 * dt); d.vx *= f; d.vy *= f
        if (hypot(d.vx, d.vy) < 14) d.free -= dt
      } else {
        const tx = spot ? spot[0] : d.hx, ty = spot ? spot[1] : d.hy + sin(t * .9 + d.i * 1.7) * 1.2, dx = tx - d.x, dy = ty - d.y, far = hypot(dx, dy)
        if (far > 70) { const v = min(520, 3.2 * far); d.vx += (dx / far * v - d.vx) * 5 * dt; d.vy += (dy / far * v - d.vy) * 5 * dt }
        else { const k = j < 0 ? 40 : 26, c = j < 0 ? 9 : 5.2; d.vx += (dx * k - d.vx * c) * dt; d.vy += (dy * k - d.vy * c) * dt }
      }
      d.x += d.vx * dt; d.y += d.vy * dt
      for (const [p, v, hi, a] of [['x', 'vx', W, 0], ['y', 'vy', H, PI / 2]]) { // 撞墙
        const edge = R + 2, lo = d[p] < edge, over = d[p] > hi - edge
        if (!lo && !over) continue
        d[p] = lo ? edge : hi - edge
        if (lo ? d[v] < 0 : d[v] > 0) { if (abs(d[v]) > 25) dent(d, a, abs(d[v])); d[v] *= -.75 }
      }
      d.stir += ((d.busy ? 1 : 0) - d.stir) * dt * 2
      d.v2 += (-d.m2 * 190 - d.v2 * 3.4) * dt; d.m2 += d.v2 * dt; d.v3 += (-d.m3 * 420 - d.v3 * 4.6) * dt; d.m3 += d.v3 * dt
      d.lag += (d.vx - d.lag) * 4 * dt
      const pull = clamp(d.vx - d.lag, -250, 250) * 1.6
      let sum = 0
      for (let q = 0; q < N; q++) { const l = d.h[q ? q - 1 : 1], r = d.h[q < N - 1 ? q + 1 : N - 2], u = q / (N - 1) - .5; d.v[q] += ((l + r - 2 * d.h[q]) * 800 - d.h[q] * 26 - d.v[q] * 2.6 - u * pull + u * sin(t * 2.1 + d.i * 1.7) * (4 + 15 * d.stir)) * dt }
      for (let q = 0; q < N; q++) { d.h[q] = clamp(d.h[q] + d.v[q] * dt, -14, 14); sum += d.h[q] }
      for (let q = 0; q < N; q++) d.h[q] -= sum / N
      swim(d, dt); bubbles(d, dt)
    }
    for (let i = 0; i < D.length; i++) for (let j = i + 1; j < D.length; j++) { // 互撞
      const a = D[i], b = D[j]
      const team = joined && mem.includes(a) && mem.includes(b), dx = b.x - a.x, dy = b.y - a.y, gap = hypot(dx, dy) || 1, deep = 2 * R - gap
      if (team) { // 一团里的可以挤在一起，挤太紧就互相让开
        const tight = 1.7 * R - gap
        if (tight > 0) { const p = tight * 150 * dt / gap; if (a !== held) { a.vx -= dx * p; a.vy -= dy * p } if (b !== held) { b.vx += dx * p; b.vy += dy * p } }
        continue
      }
      if (deep <= 0) continue
      const nx = dx / gap, ny = dy / gap, wa = a === held ? 0 : b === held ? 1 : .5, v = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny
      a.x -= nx * deep * wa; a.y -= ny * deep * wa; b.x += nx * deep * (1 - wa); b.y += ny * deep * (1 - wa)
      if (v <= 0) continue
      a.vx -= nx * v * 1.8 * wa; a.vy -= ny * v * 1.8 * wa; b.vx += nx * v * 1.8 * (1 - wa); b.vy += ny * v * 1.8 * (1 - wa)
      if (v > 25) { dent(a, atan2(ny, nx), v); dent(b, atan2(-ny, -nx), v); if (v > 60) for (const d of [a, b]) if (d !== held && !d.free) d.free = .5 }
    }
    if (mem.length > 2) { const x = mem.reduce((q, d) => q + d.x, 0) / mem.length, y = mem.reduce((q, d) => q + d.y, 0) / mem.length; mem.sort((a, b) => atan2(a.y - y, a.x - x) - atan2(b.y - y, b.x - x)) }
    for (const l of links) { // 碰上时抖一下，扯开了再碰还会抖
      const gap = hypot(l.a.x - l.b.x, l.a.y - l.b.y)
      if (l.hit) { if (gap > 2.75 * R) l.hit = false }
      else if (joined && gap < 2.05 * R) { l.hit = true; for (const d of [l.a, l.b]) { d.v2 += .9; d.v3 += rnd(-.9, .9); push(d, (l.a.x + l.b.x) / 2, -18) } }
    }
    const near = joined && mem.every((d, i) => { const e = mem[(i + 1) % mem.length]; return hypot(d.x - e.x, d.y - e.y) < 2.7 * R })
    pool += ((near ? 1 : 0) - pool) * dt * (near ? 4.5 : 5)
    if (mem.length) { const ys = mem.map(d => d.y), lo = max(...ys) + R, hi = min(...ys) - R; level = lo - (lo - hi) * (.08 + mem.reduce((q, d) => q + d.q, 0) / mem.length * .84) }
    if (!joined && pool < .02) { pool = 0; if (mem.every(d => mem.every(e => d === e || hypot(d.x - e.x, d.y - e.y) > 2.8 * R))) { mem = []; links = [] } }
    for (const f of flow) f.u += f.s * dt
    flow = flow.filter(f => f.u < 1 && joined)
  }

  // 一团的走法：整团慢慢晃、一胀一缩；拖着其中一颗，近处在团里换位子，拖远了整团跟过来
  const place = j => {
    const a = RING[seat[j]] + sin(t * .55) * .3 + sin(t * 1.27) * .1, r = REACH * (1 + sin(t * 1.1 + j * 2.1) * .07) - cast[j].talk * 3
    return [hub.x + cos(a) * r + sin(t * .83 + j * 1.9) * 2, hub.y + sin(a) * r + cos(t * .71 + j * 2.7) * 2]
  }
  function gather(dt) {
    let tx = W / 2, ty = H / 2
    if (held && mem.includes(held)) {
      const dx = held.x - hub.x, dy = held.y - hub.y, far = hypot(dx, dy), pull = max(0, far - R * 1.75) / (far || 1)
      tx = hub.x + dx * pull; ty = hub.y + dy * pull
    }
    const k = held ? 30 : 7, c = held ? 8 : 2.6
    hub.vx += ((tx - hub.x) * k - hub.vx * c) * dt; hub.vy += ((ty - hub.y) * k - hub.vy * c) * dt
    hub.x = clamp(hub.x + hub.vx * dt, R, W - R); hub.y = clamp(hub.y + hub.vy * dt, R, H - R)
    const old = seat, cost = o => { seat = o; return cast.reduce((q, d, j) => { const [x, y] = place(j); return q + ((d.x - x) ** 2 + (d.y - y) ** 2) * (d === held ? 3 : 1) }, 0) }
    let best = old, low = cost(old) - R * R * .5 // 差得够多才换，免得来回抢
    if (held) for (const o of ORDERS) { const v = cost(o); if (v < low) { low = v; best = o } }
    seat = best
  }

  function swim(d, dt) {
    const f = d.fish, T = t + f.p, top = surf(d, d.x + f.x) - d.y, since = ph
    if (d.dry && d.q < .1) { // 搁浅：蹦几下，喘一会儿
      f.stranded = true; f.land += dt
      if (f.air > 0) { f.vy += 260 * dt; f.y += f.vy * dt; f.x += f.vx * dt; f.turn += f.vt * dt; if (f.y > 13) { f.y = 13; f.air = 0; f.land = 0; push(d, d.x + f.x, -30); d.v2 += .25 } }
      else { f.y += (13 - f.y) * min(1, dt * 8); f.turn += ((f.dir > 0 ? 20 : -20) - f.turn) * min(1, dt * 6); if (f.land > (f.hop % 4 ? .28 : 2.6)) { f.hop++; f.air = 1; f.vy = -rnd(62, 84); f.vx = clamp(-f.x * 2, -10, 10) + rnd(-8, 8); f.vt = rnd(-90, 90) } }
      f.x = clamp(f.x, -7, 7); f.tilt = f.turn; f.spin = 0
      return
    }
    if (f.stranded) { f.stranded = false; f.tilt = 0; d.v2 += .8 }
    let gx = sin(T * .7) * 5, gy = (top + R) / 2 + sin(T * 1.1) * 2, tilt = sin(T * 1.1) * 4, dir = cos(T * .7) >= 0 ? 1 : -1, beat = 5
    f.spin = 0
    const mate = joined && near2(d)
    if (d.bead) { gx = -2; gy = top + 10; tilt = -16 + sin(T * 1.6) * 3; beat = 2.6; dir = 1 }
    else if (mate) { const a = atan2(mate.y - d.y, mate.x - d.x); dir = cos(a) < 0 ? -1 : 1; gx = cos(a) * 9 + sin(T * 2.2) * 1.4; gy = sin(a) * 8; tilt = clamp(sin(a) * 45, -45, 45); beat = 8 }
    else if (d.busy) { gx = -2 + sin(T * .5) * 3; tilt = -9 + sin(T * 1.3) * 3; beat = 4; dir = 1 }
    if (d.spinner && since % 5 < 1.3) { const u = since % 5 / 1.3; f.spin = -360 * ease(u); gy -= sin(u * PI) * 6; beat = 13; dir = 1 }
    gx -= clamp(d.vx * .02, -6, 6); gy = clamp(gy - clamp(d.vy * .02, -5, 5), max(-9, top + 7), 11)
    const k = 1 - exp(-dt * 3.2)
    f.x += (gx - f.x) * k; f.y += (gy - f.y) * k; f.tilt += (tilt - f.tilt) * k * 1.6; f.dir += (dir - f.dir) * (1 - exp(-dt * 7)); f.beat = beat
  }
  const near2 = d => { const k = mem.indexOf(d), talker = mem.find(e => e !== d && e.talk > .5); return k < 0 ? null : talker && links.some(l => l.a === d && l.b === talker || l.b === d && l.a === talker) ? talker : mem[(k + 1) % mem.length] }

  function bubbles(d, dt) {
    d.next -= dt
    const f = d.fish, done = d.spinner && ph % 5 > 1.1 && ph % 5 < 1.6
    if ((d.busy || done) && !d.dry && d.next < 0) {
      const side = f.dir < 0 ? -1 : 1, a = f.tilt * PI / 180, x = showFaces ? d.x + rnd(-11, 11) : d.x + f.x + side * cos(a) * 17, y = showFaces ? d.y + 18 : d.y + f.y + sin(a) * 17
      if (y - surf(d, x) > 3) for (let k = 0, n = random() < .3 ? 3 : 1; k < n; k++) d.b.push({ x: x + rnd(-1, 1), y: y + k * 2, r: .2, R: done || random() < .2 ? rnd(2.6, 3.8) : rnd(.8, 2.1), v: 0, p: rnd(0, 6), w: rnd(5, 8), top: 0 })
      d.next = rnd(.2, .8) * (joined ? 1.9 : 1)
    }
    for (const b of d.b) {
      const top = surf(d, b.x) + b.r * .5
      if (!b.top) { b.r += (b.R - b.r) * dt * 3.5; b.v += (13 + 12 * b.r ** .5 - b.v) * dt * 2.6; b.y += (d.vy - b.v) * dt; b.p += b.w * dt; b.x += (cos(b.p) * b.r * 2.4 + d.vx) * dt; if (b.y <= top) { b.top = 1e-6; b.life = .06 + b.R * .09; push(d, b.x, -b.R * 3) } }
      else { b.top += dt; b.y = top; b.x += d.vx * dt; if (b.top > b.life) { b.dead = true; push(d, b.x, b.R * 10) } }
    }
    d.b = d.b.filter(b => !b.dead)
  }

  // —— 画 ——
  function outline(d) {
    const p = new Path2D(), speed = hypot(d.vx, d.vy), long = min(.13, speed / 3200), va = atan2(d.vy, d.vx)
    for (let i = 0; i < 64; i++) { const a = i / 32 * PI, r = R * (1 + d.m2 * cos(2 * (a - d.sa)) + d.m3 * cos(3 * a) + long * cos(2 * (a - va))); p.lineTo(d.x + cos(a) * r, d.y + sin(a) * r) }
    p.closePath(); return p
  }
  function neck(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, d = hypot(dx, dy), r = R * .985
    if (d > R * 2.7 || d < 1) return null
    const an = atan2(dy, dx), u = d < 2 * r ? Math.acos(d / (2 * r)) : 0, k = .5 * (1 - max(0, (d - 2 * r) / (R * .72)) ** 1.4), q = u + (PI / 2 - u) * k, h = min(1.2, (d - 2 * r * cos(q)) / (2 * r)) * min(1, d / r) * r * .9
    const T = (x, y) => [a.x + x * cos(an) - y * sin(an), a.y + x * sin(an) + y * cos(an)], S = sin(q), c = cos(q), x1 = r * c, y1 = r * S, x2 = d - r * c, P = new Path2D()
    if (c * h * .75 > y1 * .92) return null // 扯到中间没宽度了，就断开
    P.moveTo(...T(x1, -y1)); P.bezierCurveTo(...T(x1 + S * h, -y1 + c * h), ...T(x2 - S * h, -y1 + c * h), ...T(x2, -y1)); P.lineTo(...T(x2, y1)); P.bezierCurveTo(...T(x2 - S * h, y1 - c * h), ...T(x1 + S * h, y1 - c * h), ...T(x1, y1)); P.closePath(); return P
  }
  const glass = d => showFaces ? d.c.map((v, i) => v * .74 + d.k[i] * .26) : d.k
  function water(g, f, x0, x1, lift, bottom) { g.beginPath(); g.moveTo(x0, bottom); for (let i = 0; i <= 30; i++) { const x = x0 + (x1 - x0) * i / 30; g.lineTo(x, f(x) - lift) } g.lineTo(x1, bottom); g.closePath(); g.fill() }
  function bubble(g, b) {
    const pop = b.top ? min(1, b.top / b.life) : 0, w = .12 * sin(b.p * 1.7)
    g.beginPath(); g.ellipse(b.x, b.y, b.r * (1 + w + pop * .25), b.r * (1 - w), 0, 0, 7); g.fillStyle = 'rgba(255,255,255,.18)'; g.fill(); g.lineWidth = .5; g.strokeStyle = `rgba(255,255,255,${.8 * (1 - pop * .5)})`; g.stroke()
  }
  function single(d) {
    const p = outline(d)
    G.save(); G.fillStyle = rgb(glass(d)); G.fill(p); G.clip(p)
    for (const [lift, a] of [[2.2, .42], [0, 1]]) { G.fillStyle = rgb(d.c, a); water(G, x => surf(d, x), d.x - R * 1.4, d.x + R * 1.4, lift, d.y + R * 1.5) }
    d.b.forEach(b => bubble(G, b)); fish(d); G.restore(); shine(d)
  }
  function group() {
    const x0 = min(...mem.map(d => d.x)) - R * 1.5, y0 = min(...mem.map(d => d.y)) - R * 1.5, w = max(...mem.map(d => d.x)) + R * 1.5 - x0, h = max(...mem.map(d => d.y)) + R * 1.5 - y0, k = z * dpr
    const X = Math.floor(x0 * k), Y = Math.floor(y0 * k), pw = Math.ceil(w * k) + 1, phh = Math.ceil(h * k) + 1
    for (const [c, g] of [[Mc, M], [Ac, A]]) { if (c.width < pw || c.height < phh) { c.width = max(c.width, pw); c.height = max(c.height, phh) } g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, c.width, c.height); g.setTransform(k, 0, 0, k, -X, -Y) }
    const body = mem.map(outline), necks = links.map(l => [neck(l.a, l.b), l]).filter(x => x[0]), ring = mem.every((d, i) => necks.some(([, l]) => l.a === d && l.b === mem[(i + 1) % mem.length] || l.b === d && l.a === mem[(i + 1) % mem.length])), avg = f => [0, 1, 2].map(i => mem.reduce((q, d) => q + f(d)[i], 0) / mem.length)
    let core = null
    if (ring && mem.length > 2) { core = new Path2D(); mem.forEach((d, i) => i ? core.lineTo(d.x, d.y) : core.moveTo(d.x, d.y)); core.closePath() }
    const tint = (g, f) => { g.globalCompositeOperation = 'source-atop'; for (const d of [...mem].sort((a, b) => a.talk - b.talk)) { const r = R * (1.5 + 1.5 * d.talk), m = g.createRadialGradient(d.x, d.y, R * .35, d.x, d.y, r); m.addColorStop(0, rgb(f(d))); m.addColorStop(.42, rgb(f(d), .82)); m.addColorStop(1, rgb(f(d), 0)); g.fillStyle = m; g.fillRect(x0, y0, w, h) } }
    M.fillStyle = rgb(avg(glass)); for (const p of [...body, ...necks.map(n => n[0]), ...core ? [core] : []]) M.fill(p); tint(M, glass)
    const parts = [...mem.map((d, i) => [body[i], x => surf(d, x)]), ...necks.map(([p, { a, b }]) => [p, x => { const u = ease(clamp(abs(b.x - a.x) < 8 ? .5 : (x - a.x) / (b.x - a.x), 0, 1)), A1 = surf(a, x), B1 = surf(b, x), q = (1 - pool) * clamp(abs(b.y - a.y) / R * 1.4 - .3, 0, 1); return (A1 * (1 - u) + B1 * u) * (1 - q) + max(A1, B1) * q }])]
    if (core) parts.push([core, x => { const l = mem.map(d => surf(d, x)); return max(...l) * (1 - pool) + min(...l) * pool }])
    for (const lift of [2.2, 0]) {
      A.fillStyle = '#fff'; for (const [p, f] of parts) { A.save(); A.clip(p); water(A, f, x0, x0 + w, lift, y0 + h + 9); A.restore() }
      if (lift) { A.globalCompositeOperation = 'destination-in'; A.fillStyle = 'rgba(0,0,0,.42)'; A.fillRect(x0, y0, w, h); A.globalCompositeOperation = 'source-over' }
    }
    A.globalCompositeOperation = 'source-atop'; A.fillStyle = rgb(avg(d => d.c)); A.fillRect(x0, y0, w, h); tint(A, d => d.c)
    const mx = mem.reduce((q, d) => q + d.x, 0) / mem.length, my = mem.reduce((q, d) => q + d.y, 0) / mem.length
    for (const f of flow) { const e = ease(f.u), v = 1 - e; A.beginPath(); A.arc(v * v * f.a.x + 2 * v * e * (mx + f.o) + e * e * f.b.x, v * v * f.a.y + 2 * v * e * (my + f.o) + e * e * f.b.y + sin(f.p + f.u * 6) * 1.5, f.r, 0, 7); A.fillStyle = rgb(f.a.c, sin(PI * f.u) * .95); A.fill() }
    for (const d of mem) d.b.forEach(b => bubble(A, b))
    G.save(); G.setTransform(1, 0, 0, 1, 0, 0); G.drawImage(Mc, X, Y); G.drawImage(Ac, X, Y); G.restore()
    mem.forEach(d => { fish(d); shine(d) })
  }
  function shine(d) { G.beginPath(); G.ellipse(d.x - R * .42, d.y - R * .58, R * .22, R * .1, -.6, 0, 7); G.fillStyle = 'rgba(255,255,255,.42)'; G.fill() }
  function fish(d) {
    if (showFaces) return
    const f = d.fish, T = t + f.p, side = abs(f.dir) < .12 ? .12 * Math.sign(f.dir || 1) : f.dir, S = .35, w = sin(T * (f.beat || 5)), squash = f.stranded && f.land < .12
    G.save(); G.translate(d.x + f.x, d.y + f.y); G.rotate((f.tilt + (f.spin || 0)) * PI / 180); G.scale(S * side * (squash ? 1.12 : 1), S * (squash ? .8 : f.stranded && !f.air ? 1 + .04 * sin(t * 7) : 1)); G.translate(-62, -40)
    const blink = T % 4.3 < .13 ? .12 : 1, first = f.art.find(a => a.eye)
    for (const a of f.art) {
      G.save()
      if (a.part === 'tail') { G.translate(36, 40); G.scale(.86 + .16 * w, 1); G.rotate(w * (f.air ? 18 : 7) * PI / 180); G.translate(-36, -40) }
      else if (a.part === 'fin') { G.translate(70, 42); G.rotate(sin(T * (f.beat || 5) * .6 + 1) * 5 * PI / 180); G.translate(-70, -42) }
      else if (a.part === 'eye') { if (f.stranded) { G.restore(); continue } G.translate(0, 36 * (1 - blink)); G.scale(1, blink) }
      G.globalAlpha = a.alpha; G.fillStyle = a.color; G.fill(a.path); G.restore()
    }
    if (f.stranded && first) { const [x, y, r] = first.eye, e = max(5, r * 1.4); G.strokeStyle = INK; G.lineWidth = 3; G.lineCap = G.lineJoin = 'round'; G.beginPath(); if (f.air) { G.moveTo(x + e, y - e); G.lineTo(x - e * .6, y); G.lineTo(x + e, y + e) } else if (f.land < .25) { G.moveTo(x - e, y - e); G.lineTo(x + e, y + e); G.moveTo(x + e, y - e); G.lineTo(x - e, y + e) } else { G.moveTo(x - e, y); G.lineTo(x + e, y) } G.stroke() }
    G.restore()
  }
  function draw() {
    G.setTransform(1, 0, 0, 1, 0, 0); G.clearRect(0, 0, canvas.width, canvas.height); G.setTransform(z * dpr, 0, 0, z * dpr, 0, 0)
    const merged = mem.length > 0 && links.some(l => neck(l.a, l.b))
    if (merged) group()
    for (const d of D) if (!merged || !mem.includes(d)) single(d)
    G.textAlign = 'center'; G.fillStyle = INK; G.font = `700 ${max(14, min(19, z * 4.4)) / z}px "Segoe UI","PingFang SC",sans-serif`
    for (const d of D) {
      const up = joined && mem.length ? d.y < mem.reduce((q, e) => q + e.y, 0) / mem.length : d.y > H - R * 1.35
      d.tag = clamp((d.tag ?? 1) + (up ? -.07 : .07), -1, 1) // 名字换到另一边时先淡出再淡入
      G.globalAlpha = min(1, abs(d.tag) * 1.4); G.fillText(d.name, d.x, d.tag < 0 ? d.y - R - 3.2 : d.y + R + 6.4); G.globalAlpha = 1
      if (d.bead) { const y = d.y - R - 9 + sin(t * 4.2) * 1.6; G.beginPath(); G.arc(d.x, y, 4.4, 0, 7); G.fillStyle = '#ffa800'; G.fill(); G.lineWidth = 1; G.strokeStyle = INK; G.stroke(); G.fillStyle = INK }
      d.el.style.display = showFaces ? '' : 'none'
      if (showFaces) { setMood(d.el, d.id, MOOD[scene](d), d.id); d.el.style.transform = `translate(${(d.x - R) * z}px,${(d.y - R) * z}px) rotate(${d.spinner && ph % 5 < 1.3 ? 0 : clamp(d.vx * .05, -14, 14)}deg)` }
    }
  }
  function frame(now) {
    if (!seen || still.matches && !held) { running = false; return }
    acc += min(.05, (now - last) / 1000); last = now
    while (acc > 1 / 120) { step(1 / 120); acc -= 1 / 120 }
    draw(); requestAnimationFrame(frame)
  }
  const wake = () => { if (!running) { running = true; last = performance.now(); acc = 0; requestAnimationFrame(frame) } }
  const settle = () => { if (still.matches) { for (let i = 0; i < 330; i++) step(1 / 120); draw() } else wake() }

  // —— 手 ——
  const where = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / z, (e.clientY - r.top) / z] }
  const hit = (x, y) => D.find(d => hypot(d.x - x, d.y - y) < R * 1.08)
  let trail = []
  canvas.addEventListener('touchstart', e => { const c = e.touches[0]; if (hit(...where(c))) e.preventDefault() }, { passive: false })
  canvas.addEventListener('pointerdown', e => {
    const [x, y] = where(e), d = hit(x, y)
    if (!d) return
    canvas.setPointerCapture(e.pointerId); held = d; d.ox = d.x - x; d.oy = d.y - y; d.px = d.x; d.py = d.y; d.free = 0; trail = [[e.timeStamp, x, y]]; canvas.style.cursor = 'grabbing'; wake()
  })
  canvas.addEventListener('pointermove', e => {
    const [x, y] = where(e)
    if (!held) { canvas.style.cursor = hit(x, y) ? 'grab' : ''; return }
    held.px = clamp(x + held.ox, R, W - R); held.py = clamp(y + held.oy, R, H - R); trail.push([e.timeStamp, x, y]); trail = trail.filter(p => e.timeStamp - p[0] < 80)
  })
  const drop = e => {
    if (!held) return
    const d = held, a = trail[0], b = trail.at(-1), dt = (b[0] - a[0]) / 1000
    held = null; canvas.style.cursor = ''
    if (e.type === 'pointerup' && dt > .01 && e.timeStamp - b[0] < 60) { let vx = (b[1] - a[1]) / dt, vy = (b[2] - a[2]) / dt; const v = hypot(vx, vy), cap = min(1, 900 / (v || 1)); if (v > 60 && !still.matches) { d.vx = vx * cap; d.vy = vy * cap; if (joined && mem.includes(d)) { hub.vx += d.vx * .5; hub.vy += d.vy * .5 } else d.free = .6 } }
    else if (!dt) { d.v2 += .9; push(d, d.x, -50); d.fish.land = 9 }
    if (still.matches) settle()
  }
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(n, drop)

  new ResizeObserver(() => { size(); if (!running) draw() }).observe(canvas)
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && !still.matches) wake() }).observe(canvas)
  size(); settle()
  return {
    play(name) { scene = name; ph = 0; joined = false; flow = []; settle() },
    inside(f) { showFaces = f; if (!running) draw() },
    keep(id, index) { const d = D.find(x => x.id === id); d.fish.art = shapes(FISH[id][index].shapes); d.fish.y = -14; d.v2 += .6; push(d, d.x, 40); if (!running) draw() }
  }
}
