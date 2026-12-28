// 右上角的余量：平时每家一条 5 小时还剩多少，点开看 5 小时、每周和重置时间。
import { face } from './faces.js';
import { NAME, BUILTINS, PROVIDERS } from './roster.js';
import { compact } from './usage-fmt.js';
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
// 按量计费的没有额度，看花了多少；没有价格的只报 token
const priced = m => m.unit && (m.unpriced < m.month.count || !m.month.count);
export function spent(m, d) {
  if (!priced(m)) return compact(d.tokens) + ' token';
  return d.cost > 0 && d.cost < .01 ? `不到 ${m.unit}0.01` : m.unit + d.cost.toFixed(d.cost < 100 ? 2 : 0);
}
export const meterOf = (meters, quotas, id) => quotas?.some(q => q.provider === id) ? null : meters?.[id];
export function meterCard(m) {
  const today = m.days.at(-1), box = el('div', 'q-meter'), bars = el('div', 'q-days');
  const size = d => priced(m) ? d.cost : d.tokens, max = Math.max(1e-9, ...m.days.map(size));
  for (const d of m.days) {
    const b = el('i'), text = `${d === today ? '今天' : d.day.slice(5).replace('-', '月') + '日'} ${spent(m, d)} · ${d.count} 次`;
    b.style.height = Math.max(4, 100 * Math.sqrt(size(d) / max)) + '%'; b.title = text; bars.append(b);
  }
  bars.setAttribute('role', 'img'); bars.setAttribute('aria-label', '近 7 天每天的用量');
  box.append(el('span', '', priced(m) ? '今天约花' : '今天用了'), el('b', '', spent(m, today)), bars,
    el('small', '', `本月 ${spent(m, m.month)} · ${m.month.count} 次`));
  if (m.page) { const a = el('a', '', '看账单和余额'); a.href = m.page; a.target = '_blank'; a.rel = 'noopener noreferrer'; box.append(a) }
  if (priced(m)) box.title = '按公开价格和 token 数估的，只算在总管里聊的；以官网账单为准' + (m.unpriced ? `。有 ${m.unpriced} 次不知道价格，没算进来` : '');
  return box;
}
const left = q => Math.max(0, 100 - q.used);
export function drawQuota(root, quotas, lowQuota = 70, members = PROVIDERS, meters = {}, scoped = false) {
  const level = q => q.used >= 90 ? ' full' : q.used >= lowQuota ? ' warn' : '';
  function bar(q) {
    const b = el('span', 'q-bar' + level(q)), i = el('i');
    i.style.width = Math.max(left(q), 3) + '%'; b.append(i); return b;
  }
  const open = root.querySelector('.q-pop')?.hidden === false, focused = root.contains(document.activeElement), onUsage = document.activeElement?.classList.contains('q-usage');
  const btn = el('button', 'q-btn'), pop = el('div', 'q-pop'); btn.type = 'button';
  // 过了重置时间的旧读数不能当真，按没用过显示
  const read = (id, w) => reading(quotas, id, w);
  const said = []; let least, best;
  for (const id of members) {
    const h = read(id, '300m'), w = read(id, '10080m'), pill = el('span', 'q-pill p-' + id);
    // 平时看 5 小时的；每周的更紧就看每周的
    const top = h && w ? (w.used >= 90 && w.used > h.used ? w : h) : h ?? w;
    const meter = !top && meterOf(meters, quotas, id);
    if (!scoped && !top && !meter && !BUILTINS.includes(id)) continue;
    if (top && (!least || top.used > least.used)) least = top;
    pill.append(el('span', 'dot drop p-' + id));
    if (top) pill.append(el('span', 'q-num' + level(top), (scoped ? '剩 ' : '') + left(top) + '%'));
    else if (meter) pill.append(el('span', 'q-num', spent(meter, meter.days.at(-1))));
    else pill.append(el('span', 'q-num', '…'));
    btn.append(pill); if (top && top === least) best = pill;
    said.push(`${NAME[id]} ${top ? '剩 ' + left(top) + '%' : meter ? '今天约花 ' + spent(meter, meter.days.at(-1)) : '还没查到'}`);
    pill.title = said.at(-1);
    const card = el('section', 'q-card p-' + id), worst = Math.max(h?.used ?? 0, w?.used ?? 0);
    card.append(face(id, meter ? 'idle' : !h && !w ? 'sleepy' : worst >= 100 ? 'out' : worst >= lowQuota ? 'low' : 'idle', { size: 32 }), el('h3', '', NAME[id]));
    for (const [n, q] of [['5 小时', h], ['每周', w]]) {
      if (!q && !BUILTINS.includes(id)) continue;
      const r = el('div', 'q-row'); r.append(el('span', '', n)); if (q) r.append(bar(q), el('b', 'q-num' + level(q), `剩 ${left(q)}%`), el('small', '', when(q.resetsAt))); else r.append(el('small', '', '还没查到'));
      card.append(r);
    }
    if (meter) card.append(meterCard(meter));
    pop.append(card);
  }
  (best || btn.firstElementChild)?.classList.add('q-least'); // 地方小时只留最紧的那家，免得看错是谁的
  const foot = el('div', 'q-foot'), at = Math.max(0, ...quotas.map(q => q.takenAt));
  foot.append(el('small', '', at ? new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 查的' : ''));
  const set = on => { pop.hidden = !on; btn.setAttribute('aria-expanded', String(on)) };
  const usage = el('button', 'q-usage', '用量统计');
  usage.type = 'button'; usage.onclick = () => set(false); foot.append(usage); pop.append(foot);
  btn.setAttribute('aria-label', '额度和花费：' + said.join('，')); btn.onclick = () => set(pop.hidden); set(open);
  root.onkeydown = e => { if (e.key === 'Escape' && !pop.hidden && !e.repeat && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); set(false); btn.focus() } };
  root.replaceChildren(btn, pop); if (focused) (open && onUsage ? usage : btn).focus();
  root._size?.disconnect();
  const size = new ResizeObserver(() => {
    root.classList.remove('tight');
    const few = btn.scrollWidth > root.clientWidth;
    root.classList.toggle('tight', few);
  });
  root._size = size; size.observe(root);
}
document.addEventListener('pointerdown', e => { const r = document.getElementById('quota'); if (r && !r.contains(e.target)) { const p = r.querySelector('.q-pop'); if (p) { p.hidden = true; r.querySelector('.q-btn').setAttribute('aria-expanded', 'false') } } });
