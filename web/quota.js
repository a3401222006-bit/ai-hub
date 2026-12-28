import { lang } from './i18n.js';
// 右上角的余量：平时每家一条 5 小时还剩多少，点开看 5 小时、每周和重置时间。
import { face } from './faces.js';
import { NAME, BUILTINS, PROVIDERS } from './roster.js';
import { compact } from './usage-fmt.js';
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n };
export function when(ms) {
  if (!ms) return '还没开始计时'; const m = Math.max(1, Math.round((ms - Date.now()) / 60000)), d = new Date(ms);
  const at = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (m < 60) return `${m} 分钟后重置（${at}）`;
  if (m < 1440) return `${Math.floor(m / 60)} 小时 ${m % 60} 分后重置（${at}）`;
  if (lang !== 'zh-CN') return d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' }) + ' ' + at + ' 重置';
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
const money = b => b.unit + (b.left < 100 ? (Math.floor(b.left * 100 + 1e-6) / 100).toFixed(2) : Math.floor(b.left));
export const balance = m => m?.balance?.hasKey && m.balance.rows?.map(money).join(' + ') || '';
const broke = m => m.balance.rows.every(b => b.left <= 0);
// 密钥直接交给后台加密存好，不留在页面上
function askKey(id, m) {
  const d = el('dialog', 'ask'), form = el('form'), input = el('input'), said = el('p', 'ask-error'), foot = el('div');
  const cancel = el('button', '', '取消'), save = el('button', '', '查一下并存好'), link = el('a', '', '去拿密钥');
  d.setAttribute('aria-label', '显示 ' + NAME[id] + ' 余额');
  input.type = 'password'; input.autocomplete = 'off'; input.spellcheck = false; input.placeholder = '粘贴密钥'; input.setAttribute('aria-label', 'DeepSeek 密钥');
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
    } catch (e) { said.textContent = e.message && !(e instanceof TypeError) ? e.message : '没连上总管，请再试一次。' }
    busy = input.readOnly = false;
    for (const b of foot.children) b.disabled = false;
    save.disabled = !input.value.trim();
  };
  save.disabled = true; input.oninput = () => { save.disabled = !input.value.trim() };
  form.onsubmit = e => { e.preventDefault(); if (!save.disabled) post(input.value.trim()) };
  if (m.balance.hasKey) { const drop = el('button', 'danger', '不再显示余额'); drop.type = 'button'; drop.onclick = () => post(''); foot.append(drop) }
  foot.append(cancel, save);
  form.append(el('h2', '', '显示 DeepSeek 余额'), el('p', '', '粘贴你的 DeepSeek 密钥。它只存在这台电脑上，只发给 DeepSeek 官方查余额，不会拿去聊天。'), input, link, said, foot);
  d.append(form); d.onclose = () => { input.value = ''; d.remove() }; document.body.append(d); d.showModal(); input.focus();
}
const day = ms => { const d = new Date(ms); return lang !== 'zh-CN' ? d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' }) : d.getMonth() + 1 + '月' + d.getDate() + '日' };
const DONE = { reset: '已经重置。上面的额度要过一会儿才更新。', alreadyRedeemed: '这张卡之前已经用掉了，没有再扣别的卡。', nothingToReset: '现在没有可以重置的额度，卡没有用掉。', noCredit: '这张卡已经不能用了。' };
// 用卡前先确认：用掉就没了
function askReset(cards, quotas) {
  const d = el('dialog', 'ask'), form = el('form'), pick = el('div', 'ask-pick'), said = el('p', 'ask-error'), foot = el('div');
  const cancel = el('button', '', '先不用'), go = el('button', '', '用掉这张'), list = cards.list;
  const lefts = [['5 小时', '300m'], ['每周', '10080m']].map(([n, w]) => [n, reading(quotas, 'codex', w)]).filter(x => x[1]).map(([n, q]) => n + '剩 ' + left(q) + '%');
  d.setAttribute('aria-label', '用一张 GPT 重置卡'); said.setAttribute('role', 'alert'); cancel.type = 'button';
  list.forEach((c, i) => {
    const row = el('label'), text = el('span'), radio = el('input');
    radio.type = 'radio'; radio.name = 'card'; radio.value = c.id; radio.checked = !i; radio.hidden = list.length < 2;
    text.append(el('b', '', c.title || '重置卡'), el('small', '', [c.about, c.expiresAt ? day(c.expiresAt) + ' 过期' : ''].filter(Boolean).join(' · ')));
    row.append(radio, text); pick.append(row);
  });
  let busy = false, over = false;
  cancel.onclick = () => d.close(); d.oncancel = e => { if (busy) e.preventDefault() };
  form.onsubmit = async e => {
    e.preventDefault(); if (busy || over) return;
    busy = true; go.disabled = cancel.disabled = true; pick.inert = true; go.textContent = '正在用…'; said.textContent = '';
    try {
      const r = await fetch('/api/quotas/reset', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ai-hub': '1' }, body: JSON.stringify({ creditId: pick.querySelector('input:checked').value }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(b.message || '没办成，请再试一次。');
      if (!DONE[b.outcome]) throw Error('没收到结果，不确定用掉没有。可以再点一次，同一张卡不会扣两回。');
      over = true; form.replaceChildren(el('h2', '', b.outcome === 'reset' || b.outcome === 'alreadyRedeemed' ? '好了' : '没有用成'), el('p', '', DONE[b.outcome]), foot);
      go.remove(); cancel.textContent = '知道了';
    } catch (err) { said.textContent = err instanceof TypeError ? '没连上总管，不确定用掉没有。可以再点一次，同一张卡不会扣两回。' : err.message; go.textContent = '再试一次' }
    busy = false; go.disabled = cancel.disabled = false; if (over) cancel.focus();
  };
  foot.append(cancel, go);
  form.append(el('h2', '', '用一张 GPT 重置卡？'), el('p', '', (lefts.length ? '现在 ' + lefts.join('，') + '。' : '') + '用掉就没了，不能撤回。' + (list.length < cards.count ? '另有 ' + (cards.count - list.length) + ' 张官方没给明细，这里看不到。' : '')), pick, said, foot);
  d.append(form); d.onclose = () => d.remove(); document.body.append(d); d.showModal(); cancel.focus();
}
function cardRow(cards, quotas) {
  const row = el('div', 'q-cards'), first = cards.list?.find(c => c.expiresAt);
  row.append(el('span', '', '重置卡 ' + cards.count + ' 张' + (first && cards.list.length >= cards.count ? '，最早 ' + day(first.expiresAt) + ' 过期' : '')));
  if (cards.count && !cards.list?.length) { const a = el('a', '', '去官方页面用'); a.href = 'https://chatgpt.com/codex/settings/usage'; a.target = '_blank'; a.rel = 'noopener noreferrer'; row.append(a) }
  if (cards.list?.length) { const b = el('button', '', '用一张'); b.type = 'button'; b.onclick = () => askReset(cards, quotas); row.append(b) }
  return row;
}
export const meterOf = (meters, quotas, id) => quotas?.some(q => q.provider === id) ? null : meters?.[id];
export function meterCard(m, id) {
  const today = m.days.at(-1), box = el('div', 'q-meter'), bars = el('div', 'q-days');
  const size = d => priced(m) ? d.cost : d.tokens, max = Math.max(1e-9, ...m.days.map(size));
  for (const d of m.days) {
    const b = el('i'), text = `${d === today ? '今天' : lang !== 'zh-CN' ? day(new Date(d.day + 'T00:00:00')) : d.day.slice(5).replace('-', '月') + '日'} ${spent(m, d)} · ${d.count} 次`;
    b.style.height = Math.max(4, 100 * Math.sqrt(size(d) / max)) + '%'; b.title = text; bars.append(b);
  }
  bars.setAttribute('role', 'img'); bars.setAttribute('aria-label', '近 7 天每天的用量');
  const left = balance(m);
  if (left) box.append(el('span', '', '余额'), el('b', 'q-left' + (broke(m) ? ' full' : ''), left));
  if (m.balance?.error) box.append(el('small', 'q-bad', m.balance.error + (left ? '上面是之前查到的。' : '')));
  box.append(el('span', '', priced(m) ? '今天约花' : '今天用了'), el('b', '', spent(m, today)), bars,
    el('small', '', `本月 ${spent(m, m.month)} · ${m.month.count} 次`));
  if (m.page) { const a = el('a', '', '看账单和余额'); a.href = m.page; a.target = '_blank'; a.rel = 'noopener noreferrer'; box.append(a) }
  if (m.balance?.own && id) { const b = el('button', 'q-key', m.balance.hasKey ? '换密钥' : '显示剩余余额'); b.type = 'button'; b.onclick = () => askKey(id, m); box.append(b) }
  if (priced(m)) box.title = '按公开价格和 token 数估的，只算在总管里聊的；以官网账单为准' + (m.unpriced ? `。有 ${m.unpriced} 次不知道价格，没算进来` : '');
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
    said.push(`${NAME[id]} ${top ? '剩 ' + left(top) + '%' : meter ? (balance(meter) ? (meter.balance.error ? '上次查到余额 ' : '余额 ') + balance(meter) + '，' : '') + '今天约花 ' + spent(meter, meter.days.at(-1)) : '还没查到'}`);
    pill.title = said.at(-1);
    const card = el('section', 'q-card p-' + id), worst = Math.max(h?.used ?? 0, w?.used ?? 0);
    card.append(face(id, meter ? 'idle' : !h && !w ? 'sleepy' : worst >= 100 ? 'out' : worst >= lowQuota ? 'low' : 'idle', { size: 32 }), el('h3', '', NAME[id]));
    for (const [n, q] of [['5 小时', h], ['每周', w]]) {
      if (!q && !BUILTINS.includes(id)) continue;
      const r = el('div', 'q-row'); r.append(el('span', '', n)); if (q) r.append(bar(q), el('b', 'q-num' + level(q), `剩 ${left(q)}%`), el('small', '', when(q.resetsAt))); else r.append(el('small', '', '还没查到'));
      card.append(r);
    }
    if (id === 'codex' && resetCards) card.append(cardRow(resetCards, quotas));
    if (meter) card.append(meterCard(meter, id));
    pop.append(card);
  }
  (best || btn.firstElementChild)?.classList.add('q-least'); // 地方小时只留最紧的那家，免得看错是谁的
  const foot = el('div', 'q-foot'), at = Math.max(0, ...quotas.map(q => q.takenAt));
  foot.append(el('small', '', at ? new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) + ' 查的' : ''));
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
