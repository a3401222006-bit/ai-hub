// 右上角的余量：平时每家一条 5 小时还剩多少，点开看 5 小时、每周和重置时间。
import { face } from './faces.js';
import { NAME, BUILTINS, PROVIDERS } from './roster.js';
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n };
export function when(ms) {
  if (!ms) return '还没开始计时'; const m = Math.max(1, Math.round((ms - Date.now()) / 60000)), d = new Date(ms);
  const at = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (m < 60) return `${m} 分钟后重置（${at}）`;
  if (m < 1440) return `${Math.floor(m / 60)} 小时 ${m % 60} 分后重置（${at}）`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${at} 重置`;
}
export function reading(quotas, id, w) {
  const q = quotas.find(q => q.provider === id && q.pool.endsWith('/' + w));
  return q && { ...q, used: q.resetsAt && q.resetsAt <= Date.now() ? 0 : Math.round(q.usedPct), resetsAt: q.resetsAt > Date.now() ? q.resetsAt : null };
}
const left = q => Math.max(0, 100 - q.used);
export function drawQuota(root, quotas, lowQuota = 70, members = PROVIDERS) {
  const level = q => q.used >= 90 ? ' full' : q.used >= lowQuota ? ' warn' : '';
  function bar(q) {
    const b = el('span', 'q-bar' + level(q)), i = el('i');
    i.style.width = Math.max(left(q), 3) + '%'; b.append(i); return b;
  }
  const num = q => el('span', 'q-num' + level(q), `剩 ${left(q)}%`);
  const open = root.querySelector('.q-pop')?.hidden === false, focused = root.contains(document.activeElement), onUsage = document.activeElement?.classList.contains('q-usage');
  const btn = el('button', 'q-btn'), pop = el('div', 'q-pop'); btn.type = 'button';
  // 过了重置时间的旧读数不能当真，按没用过显示
  const read = (id, w) => reading(quotas, id, w);
  const said = []; let least, best;
  for (const id of members) {
    const h = read(id, '300m'), w = read(id, '10080m'), pill = el('span', 'q-pill p-' + id);
    // 平时看 5 小时的；每周的更紧就看每周的
    const top = h && w ? (w.used >= 90 && w.used > h.used ? w : h) : h ?? w;
    if (!top && !BUILTINS.includes(id)) continue;
    if (top && (!least || top.used > least.used)) least = top;
    pill.append(el('span', 'dot drop p-' + id)); pill.title = NAME[id];
    if (top) pill.append(el('span', 'q-who', NAME[id]), bar(top), num(top)); else pill.append(el('span', 'q-num', '…'));
    btn.append(pill); if (top && top === least) best = pill; said.push(`${NAME[id]} ${top ? '剩 ' + left(top) + '%' : '还没查到'}`);
    const card = el('section', 'q-card p-' + id), worst = Math.max(h?.used ?? 0, w?.used ?? 0);
    card.append(face(id, !h && !w ? 'sleepy' : worst >= 100 ? 'out' : worst >= lowQuota ? 'low' : 'idle', { size: 32 }), el('h3', '', NAME[id]));
    for (const [n, q] of [['5 小时', h], ['每周', w]]) {
      if (!q && !BUILTINS.includes(id)) continue;
      const r = el('div', 'q-row'); r.append(el('span', '', n)); if (q) r.append(bar(q), el('b', 'q-num' + level(q), `剩 ${left(q)}%`), el('small', '', when(q.resetsAt))); else r.append(el('small', '', '还没查到'));
      card.append(r);
    }
    pop.append(card);
  }
  best?.classList.add('q-least'); // 地方小时只留最紧的那家，免得看错是谁的
  if (least) { const s = num(least); s.classList.add('q-sum'); btn.append(s) }
  const foot = el('div', 'q-foot'), at = Math.max(0, ...quotas.map(q => q.takenAt));
  foot.append(el('small', '', at ? new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 查的' : ''));
  const set = on => { pop.hidden = !on; btn.setAttribute('aria-expanded', String(on)) };
  const usage = el('button', 'q-usage', '用量统计');
  usage.type = 'button'; usage.onclick = () => set(false); foot.append(usage); pop.append(foot);
  btn.setAttribute('aria-label', '还剩多少额度：' + said.join('，')); btn.onclick = () => set(pop.hidden); set(open);
  root.onkeydown = e => { if (e.key === 'Escape' && !pop.hidden && !e.repeat && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); set(false); btn.focus() } };
  root.replaceChildren(btn, pop); if (focused) (open && onUsage ? usage : btn).focus();
}
document.addEventListener('pointerdown', e => { const r = document.getElementById('quota'); if (r && !r.contains(e.target)) { const p = r.querySelector('.q-pop'); if (p) { p.hidden = true; r.querySelector('.q-btn').setAttribute('aria-expanded', 'false') } } });
