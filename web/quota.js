// 右上角的额度条：平时每家一条 5 小时用量，点开看 5 小时、每周和重置时间。
const NAME = { claude: 'Claude', codex: 'GPT', antigravity: 'Gemini' };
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
export function drawQuota(root, quotas, lowQuota = 70) {
  // 红线固定在 90%，提醒线更高时用双色条同时显示。
  function level(p) {
    if (p < 90) return p >= lowQuota ? ' warn' : '';
    return lowQuota >= 90 && p >= lowQuota ? ' full warn' : ' full';
  }
  function bar(p) {
    const b = el('span', 'q-bar' + level(p)), i = el('i'); i.style.width = Math.min(100, Math.max(p, 2)) + '%'; b.append(i); return b;
  }
  const open = root.querySelector('.q-pop')?.hidden === false, focused = root.contains(document.activeElement), onUsage = document.activeElement?.classList.contains('q-usage');
  const btn = el('button', 'q-btn'), pop = el('div', 'q-pop'); btn.type = 'button';
  // 过了重置时间的旧读数不能当真，按 0 显示
  const read = (id, w) => reading(quotas, id, w);
  const said = [];
  for (const id of Object.keys(NAME)) {
    const h = read(id, '300m'), w = read(id, '10080m'), pill = el('span', 'q-pill p-' + id), top = h ?? w;
    pill.append(el('span', 'dot p-' + id), el('span', 'q-name', NAME[id]));
    if (top) pill.append(bar(top.used), el('span', 'q-num' + level(top.used), top.used + '%')); else pill.append(el('span', 'q-num', '…'));
    btn.append(pill); said.push(`${NAME[id]} ${top ? '已用 ' + top.used + '%' : '还没查到'}`);
    const card = el('section', 'q-card p-' + id); card.append(el('h3', '', NAME[id]));
    for (const [n, q] of [['5 小时', h], ['每周', w]]) {
      const r = el('div', 'q-row'); r.append(el('span', '', n)); if (q) r.append(bar(q.used), el('b', 'q-num' + level(q.used), `已用 ${q.used}%`), el('small', '', when(q.resetsAt))); else r.append(el('small', '', '还没查到'));
      card.append(r);
    }
    pop.append(card);
  }
  const at = Math.max(0, ...quotas.map(q => q.takenAt)); if (at) pop.append(el('small', 'q-at', '最近一次查询：' + new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })));
  const set = on => { pop.hidden = !on; btn.setAttribute('aria-expanded', String(on)) };
  const usage = el('button', 'q-usage', '用量统计');
  usage.type = 'button'; usage.onclick = () => set(false); pop.append(usage);
  btn.setAttribute('aria-label', '额度：' + said.join('，')); btn.onclick = () => set(pop.hidden); set(open);
  root.onkeydown = e => { if (e.key === 'Escape' && !pop.hidden && !e.repeat && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); set(false); btn.focus() } };
  root.replaceChildren(btn, pop); if (focused) (open && onUsage ? usage : btn).focus();
}
document.addEventListener('pointerdown', e => { const r = document.getElementById('quota'); if (r && !r.contains(e.target)) { const p = r.querySelector('.q-pop'); if (p) { p.hidden = true; r.querySelector('.q-btn').setAttribute('aria-expanded', 'false') } } });
