import { t, lang, ts, sep } from './i18n.js';
// 右上角的余量：平时每家一条 5 小时还剩多少，点开看 5 小时、每周和重置时间。
import { face } from './faces.js';
import { NAME, BUILTINS, PROVIDERS } from './roster.js';
import { compact } from './usage-fmt.js';
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n };
export function when(ms) {
  if (!ms) return t('还没开始计时'); const m = Math.max(1, Math.round((ms - Date.now()) / 60000)), d = new Date(ms);
  const at = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (m < 60) return t('{0} 分钟后重置（{1}）', m, at);
  if (m < 1440) return t('{0} 小时 {1} 分后重置（{2}）', Math.floor(m / 60), m % 60, at);
  if (lang !== 'zh-CN') return t('{0} {1} 重置', d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' }), at);
  return t('{0}月{1}日 {2} 重置', d.getMonth() + 1, d.getDate(), at);
}
export function reading(quotas, id, w) {
  const pool = (id === 'antigravity' ? 'gemini' : id) + '/' + w;
  const q = quotas.find(q => q.provider === id && q.pool === pool);
  return q && { ...q, used: q.resetsAt && q.resetsAt <= Date.now() ? 0 : Math.round(q.usedPct), resetsAt: q.resetsAt > Date.now() ? q.resetsAt : null };
}
// 按量计费的没有额度，看花了多少；没有价格的只报 token
// 未知价格次数包含上月末，不能盖掉本月已算出的费用
const priced = m => m.unit && (m.month.cost > 0 || m.unpriced < m.month.count || !m.month.count);
export function spent(m, d) {
  if (!priced(m)) return compact(d.tokens) + ' token';
  return d.cost > 0 && d.cost < .01 ? t('不到 {0}0.01', m.unit) : m.unit + d.cost.toFixed(d.cost < 100 ? 2 : 0);
}
const money = b => b.unit + (b.left < 100 ? (Math.floor(b.left * 100 + 1e-6) / 100).toFixed(2) : Math.floor(b.left));
export const balance = m => m?.balance?.hasKey && m.balance.rows?.map(money).join(' + ') || '';
const broke = m => m.balance.rows.every(b => b.left <= 0);
// 密钥直接交给后台加密存好，不留在页面上
function askKey(id, m) {
  const d = el('dialog', 'ask'), form = el('form'), input = el('input'), said = el('p', 'ask-error'), foot = el('div');
  const cancel = el('button', '', t('取消')), save = el('button', '', t('查询并保存')), link = el('a', '', t('获取密钥'));
  d.setAttribute('aria-label', t('显示 {0} 余额', NAME[id]));
  input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false; input.placeholder = t('粘贴密钥'); input.setAttribute('aria-label', t('DeepSeek 密钥'));
  link.href = 'https://platform.deepseek.com/api_keys'; link.target = '_blank'; link.rel = 'noopener noreferrer';
  said.setAttribute('role', 'alert'); cancel.type = 'button'; cancel.onclick = () => d.close();
  let busy = false; d.oncancel = e => { if (busy) e.preventDefault() }; // 已经交给后台了，关掉也拦不住，等结果
  const post = async key => {
    busy = input.readOnly = true; said.textContent = '';
    for (const b of foot.children) b.disabled = true;
    try {
      const r = await fetch('/api/agents/' + id + '/balance', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-hub': '1' }, body: JSON.stringify({ key }) });
      if (!r.ok) throw Error((await r.json().catch(() => ({}))).message);
      input.value = ''; d.close();
    } catch (e) { said.textContent = e.message && !(e instanceof TypeError) ? e.message : t('连接 GluB 失败，请重试。') }
    busy = input.readOnly = false;
    for (const b of foot.children) b.disabled = false;
    save.disabled = !input.value.trim();
  };
  save.disabled = true; input.oninput = () => { save.disabled = !input.value.trim() };
  form.onsubmit = e => { e.preventDefault(); if (!save.disabled) post(input.value.trim()) };
  if (m.balance.hasKey) { const drop = el('button', 'danger', t('不再显示余额')); drop.type = 'button'; drop.onclick = () => post(''); foot.append(drop) }
  foot.append(cancel, save);
  form.append(el('h2', '', t('显示 DeepSeek 余额')), el('p', '', t('粘贴你的 DeepSeek 密钥。密钥仅保存在本机，仅用于向 DeepSeek 官方查询余额，不会用于对话。')), input, link, said, foot);
  d.append(form); d.onclose = () => { input.value = ''; d.remove() }; document.body.append(d); d.showModal(); input.focus();
}
const day = ms => { const d = new Date(ms); return lang !== 'zh-CN' ? d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' }) : t('{0}月{1}日', d.getMonth() + 1, d.getDate()) };
const DONE = { reset: t('额度已重置，上方数据将稍后更新。'), alreadyRedeemed: t('此重置卡此前已使用，未扣除其他卡。'), nothingToReset: t('当前没有可重置的额度，未消耗重置卡。'), noCredit: t('此重置卡已失效。') };
// 用卡前先确认：用掉就没了
function askReset(cards, quotas) {
  const d = el('dialog', 'ask'), form = el('form'), pick = el('div', 'ask-pick'), said = el('p', 'ask-error'), foot = el('div');
  const cancel = el('button', '', t('暂不使用')), go = el('button', '', t('使用此卡')), list = cards.list;
  const lefts = [[t('5 小时'), '300m'], [t('每周'), '10080m']].map(([n, w]) => [n, reading(quotas, 'codex', w)]).filter(x => x[1]).map(([n, q]) => t('{0}剩余 {1}%', n, left(q)));
  d.setAttribute('aria-label', t('使用 GPT 重置卡')); said.setAttribute('role', 'alert'); cancel.type = 'button';
  list.forEach((c, i) => {
    const row = el('label'), text = el('span'), radio = el('input');
    radio.type = 'radio'; radio.name = 'card'; radio.value = c.id; radio.checked = !i; radio.hidden = list.length < 2;
    text.append(el('b', '', c.title || t('重置卡')), el('small', '', [c.about, c.expiresAt ? t('{0} 过期', day(c.expiresAt)) : ''].filter(Boolean).join(' · ')));
    row.append(radio, text); pick.append(row);
  });
  let busy = false, over = false;
  cancel.onclick = () => d.close(); d.oncancel = e => { if (busy) e.preventDefault() };
  form.onsubmit = async e => {
    e.preventDefault(); if (busy || over) return;
    busy = true; go.disabled = cancel.disabled = true; pick.inert = true; go.textContent = t('正在使用…'); said.textContent = '';
    try {
      const r = await fetch('/api/quotas/reset', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-hub': '1' }, body: JSON.stringify({ creditId: pick.querySelector('input:checked').value }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(ts(b.message) || t('操作失败，请重试。'));
      if (!DONE[b.outcome]) throw Error(t('未收到响应，无法确认是否使用成功。你可以重试，同一张卡不会重复扣除。'));
      over = true; form.replaceChildren(el('h2', '', b.outcome === 'reset' || b.outcome === 'alreadyRedeemed' ? t('完成') : t('使用失败')), el('p', '', DONE[b.outcome]), foot);
      go.remove(); cancel.textContent = t('知道了');
    } catch (err) { said.textContent = err instanceof TypeError ? t('连接 GluB 失败，无法确认是否使用成功。你可以重试，同一张卡不会重复扣除。') : err.message; go.textContent = t('再试一次') }
    busy = false; pick.inert = false; go.disabled = cancel.disabled = false; if (over) cancel.focus();
  };
  foot.append(cancel, go);
  form.append(el('h2', '', t('使用一张 GPT 重置卡？')), el('p', '', t('{0}使用后即消耗，无法撤回。{1}', lefts.length ? t('当前 {0}。', lefts.join(sep.comma)) : '', list.length < cards.count ? t('另有 {0} 张官方未提供明细，此处不显示。', cards.count - list.length) : '')), pick, said, foot);
  d.append(form); d.onclose = () => d.remove(); document.body.append(d); d.showModal(); cancel.focus();
}
function cardRow(cards, quotas) {
  const row = el('div', 'q-cards'), first = cards.list?.find(c => c.expiresAt);
  row.append(el('span', '', t('重置卡 {0} 张{1}', cards.count, first && cards.list.length >= cards.count ? t('，最早 {0} 过期', day(first.expiresAt)) : '')));
  if (cards.count && !cards.list?.length) { const a = el('a', '', t('前往官网使用')); a.href = 'https://chatgpt.com/codex/settings/usage'; a.target = '_blank'; a.rel = 'noopener noreferrer'; row.append(a) }
  if (cards.list?.length) { const b = el('button', '', t('使用一张')); b.type = 'button'; b.onclick = () => askReset(cards, quotas); row.append(b) }
  return row;
}
export const meterOf = (meters, quotas, id) => quotas?.some(q => q.provider === id) ? null : meters?.[id];
export function meterCard(m, id) {
  const today = m.days.at(-1), box = el('div', 'q-meter'), bars = el('div', 'q-days');
  const size = d => priced(m) ? d.cost : d.tokens, max = Math.max(1e-9, ...m.days.map(size));
  for (const d of m.days) {
    const b = el('i'), text = t('{0} {1} · {2} 次', d === today ? t('今天') : lang !== 'zh-CN' ? day(new Date(d.day + 'T00:00:00')) : t('{0}日', d.day.slice(5).replace('-', '月')), spent(m, d), d.count);
    b.style.height = Math.max(4, 100 * Math.sqrt(size(d) / max)) + '%'; b.title = text; bars.append(b);
  }
  bars.setAttribute('role', 'img'); bars.setAttribute('aria-label', t('近 7 天每天的用量'));
  const left = balance(m);
  if (left) box.append(el('span', '', t('余额')), el('b', 'q-left' + (broke(m) ? ' full' : ''), left));
  if (m.balance?.error) box.append(el('small', 'q-bad', ts(m.balance.error) + (left ? t('以上为上次查询的余额。') : '')));
  box.append(el('span', '', priced(m) ? t('今日预估花费') : t('今日已用')), el('b', '', spent(m, today)), bars,
    el('small', '', t('本月 {0} · {1} 次', spent(m, m.month), m.month.count)));
  if (m.page) { const a = el('a', '', t('查看账单余额')); a.href = m.page; a.target = '_blank'; a.rel = 'noopener noreferrer'; box.append(a) }
  if (m.balance?.own && id) { const b = el('button', 'q-key', m.balance.hasKey ? t('更换密钥') : t('显示剩余余额')); b.type = 'button'; b.onclick = () => askKey(id, m); box.append(b) }
  if (priced(m)) box.title = t('按公开价格和 Token 用量估算，仅统计 GluB 内的对话；以官网账单为准{0}', m.unpriced ? t('。另有 {0} 次请求价格未知，未计入统计', m.unpriced) : '');
  return box;
}
const left = q => Math.max(0, 100 - q.used);
export function drawQuota(root, quotas, lowQuota = 70, members = PROVIDERS, meters = {}, resetCards = null) {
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
    if (!top && !meter && !BUILTINS.includes(id)) continue;
    if (top && (!least || top.used > least.used)) least = top;
    pill.append(el('span', 'dot drop p-' + id));
    if (top) pill.append(el('span', 'q-num' + level(top), left(top) + '%'));
    else if (meter) pill.append(el('span', 'q-num' + (balance(meter) && broke(meter) ? ' full' : meter.balance?.error ? ' warn' : ''), (balance(meter) || spent(meter, meter.days.at(-1)))));
    else pill.append(el('span', 'q-num', '…'));
    btn.append(pill); if (top && top === least) best = pill;
    let hint = top ? t('剩余 {0}%', left(top)) : t('尚未查询');
    if (meter) {
      const amount = balance(meter), today = spent(meter, meter.days.at(-1));
      const prefix = amount ? (meter.balance.error ? t('上次查询余额 {0}', amount) : t('余额 {0}', amount)) + sep.comma : '';
      hint = priced(meter) ? t('{0}今日预估花费 {1}', prefix, today) : prefix + t('今日已用 {0}', today);
    }
    said.push(`${NAME[id]} ${hint}`);
    pill.title = said.at(-1);
    const card = el('section', 'q-card p-' + id), worst = Math.max(h?.used ?? 0, w?.used ?? 0);
    card.append(face(id, meter ? 'idle' : !h && !w ? 'sleepy' : worst >= 100 ? 'out' : worst >= lowQuota ? 'low' : 'idle', { size: 32 }), el('h3', '', NAME[id]));
    for (const [n, q] of [[t('5 小时'), h], [t('每周'), w]]) {
      if (!q && (top || !BUILTINS.includes(id))) continue;
      const r = el('div', 'q-row'); r.append(el('span', '', n)); if (q) r.append(bar(q), el('b', 'q-num' + level(q), t('剩余 {0}%', left(q))), el('small', '', when(q.resetsAt))); else r.append(el('small', '', t('尚未查询')));
      card.append(r);
    }
    if (id === 'codex' && resetCards) card.append(cardRow(resetCards, quotas));
    if (meter) card.append(meterCard(meter, id));
    pop.append(card);
  }
  (best || btn.firstElementChild)?.classList.add('q-least'); // 地方小时只留最紧的那家，免得看错是谁的
  const foot = el('div', 'q-foot'), at = Math.max(0, ...quotas.map(q => q.takenAt));
  foot.append(el('small', '', at ? t('{0} 查询', new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })) : ''));
  const set = on => { pop.hidden = !on; btn.setAttribute('aria-expanded', String(on)) };
  const usage = el('button', 'q-usage', t('用量统计'));
  usage.type = 'button'; usage.onclick = () => set(false); foot.append(usage); pop.append(foot);
  btn.setAttribute('aria-label', t('额度和花费：{0}', said.join(sep.comma))); btn.onclick = () => set(pop.hidden); set(open);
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
