import { lang } from './i18n.js';
import { BUILTINS } from './roster.js';
const emptyDay = { new: 0, out: 0, cache: 0, replies: 0 };
import { compact, modelName, ticks, linePath, midnights, dayName } from './usage-fmt.js';
import { reading, when, meterOf, meterCard } from './quota.js';
import { face } from './faces.js';

export function usagePage({ $, el, api, NAME, PROVIDERS, shown = () => PROVIDERS, readLocal, storeLocal, enter }) {
  const root = $('usage'), head = el('div', 'page-top'), back = el('button', 'mob-back', '会话');
  back.onclick = () => document.body.classList.remove('reading');
  const status = el('small'), cards = el('div', 'u-cards'), filters = el('div', 'u-row');
  const title = el('h1', '', '用量统计'); title.tabIndex = -1;
  status.setAttribute('role', 'status');
  head.append(back, title, status);
  const summary = el('p'), tools = el('div', 'u-row'), legend = el('div', 'u-row');
  const plot = el('div', 'u-plot'), axis = el('div', 'u-axis'), bars = el('div', 'u-bars');
  const detail = el('div', 'u-detail'), scale = el('div', 'u-scale'), ranks = el('div', 'u-ranks');
  const toggle = el('button', '', '看表格'), table = el('div', 'u-table');
  let data, timer, request = 0, quotaRequest = 0, last = 0, index, previous = '', loadedUrl;
  function select(label, key, options, change) {
    const field = el('select');
    field.setAttribute('aria-label', label);
    for (const [value, name] of options) field.add(new Option(name, value));
    const saved = readLocal(key);
    if (options.some(([v]) => v === saved)) field.value = saved;
    field.onchange = () => { storeLocal(key, field.value); change() };
    return field;
  }
  const days = select('时间', 'usage-days', [['7', '7 天'], ['1', '今天'], ['30', '30 天'], ['90', '90 天'], ['0', '全部']], () => refresh(true));
  const who = select('谁发起的', 'usage-who', [['all', '全部'], ['me', '我聊的'], ['ai', 'AI 自己跑的']], () => refresh(true));
  const metric = select('指标', 'usage-metric', [['tokens', '处理量'], ['replies', '回复次数']], paint);
  const value = r => metric.value === 'tokens' ? r.new + r.out : r.replies;
  const number = n => {
    const span = el('span', '', compact(n));
    span.title = n.toLocaleString(lang);
    return span;
  };
  filters.append(days, who);
  const heading = el('h2', '', '每天');
  tools.append(heading, metric);
  let visible = shown();
  function drawLegend() {
    legend.replaceChildren();
    for (const p of visible) {
      const name = el('span', 'p-' + p);
      name.append(el('i', 'dot'), NAME[p]); legend.append(name);
    }
  }
  bars.tabIndex = 0;
  bars.setAttribute('role', 'group');
  bars.setAttribute('aria-label', '用左右键看每一栏的数字');
  detail.setAttribute('aria-live', 'polite');
  plot.append(axis, bars);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.onclick = () => {
    const open = table.classList.toggle('expanded');
    toggle.textContent = open ? '收起表格' : '看表格';
    toggle.setAttribute('aria-expanded', String(open));
  };
  root.append(head, el('h2', '', '额度'), cards, filters, summary, tools, legend, plot, scale, detail,
    el('h2', '', '花在哪了'), ranks, el('p', 'u-note', '处理量 = 新输入 + 输出，不含反复读取的缓存。它和订阅额度不是一回事，还剩多少以上面的额度为准。'), toggle, table);

  let quotaSignature = '';
  function quota(current, history, meters) {
    const now = Date.now(), start = now - 7 * 86400000;
    const signature = JSON.stringify([shown(), current, history, meters, Math.floor(now / 60000)]);
    if (signature === quotaSignature) return;
    quotaSignature = signature;
    cards.replaceChildren();
    cards.style.setProperty('--members', shown().length);
    for (const p of shown()) {
      const meter = meterOf(meters, current, p);
      if (!BUILTINS.includes(p) && !meter && !current.some(q => q.provider === p)) continue;
      const card = el('section', 'p-' + p);
      const name = el('b', 'u-who'); name.append(face(p, 'idle', { size: 26, key: p }), NAME[p]); card.append(name);
      if (meter) { card.append(meterCard(meter), el('small', '', '按公开价格估的，只算在总管里聊的')); cards.append(card); continue }
      for (const [label, pool] of [['5 小时', '300m'], ['每周', '10080m']]) {
        const q = reading(current, p, pool), row = el('div', 'q-row');
        if (!q && !BUILTINS.includes(p)) continue;
        row.append(el('span', '', label));
        if (q) {
          const bar = el('span', 'q-bar'), fill = el('i');
          fill.style.width = Math.min(100, Math.max(0, 100 - q.used)) + '%';
          bar.append(fill);
          row.append(bar, el('span', '', '剩 ' + (100 - q.used) + '%'), el('small', '', when(q.resetsAt)));
        } else row.append(el('small', '', '还没查到'));
        card.append(row);
      }
      const { segments = [], since } = history.find(g => g.provider === p && g.pool.endsWith('/10080m')) || {};
      if (segments.length) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 300 100'); svg.setAttribute('preserveAspectRatio', 'none');
        const line = document.createElementNS(svg.namespaceURI, 'path');
        const grid = document.createElementNS(svg.namespaceURI, 'path'), days = midnights(start, now);
        grid.setAttribute('class', 'u-grid');
        grid.setAttribute('d', [0, 25, 50, 75, 100].map(y => 'M0 ' + y + 'H300').join('') + days.map(m => 'M' + (m.x * 3).toFixed(2) + ' 0V100').join(''));
        const chart = el('div', 'u-line'), marks = el('div', 'u-marks'), dates = el('div', 'u-dates');
        for (const n of [100, 50, 0]) marks.append(el('span', '', n + '%'));
        for (const m of days) if (m.x < 95) { const s = el('span', '', m.label); s.style.left = m.x + '%'; dates.append(s) }
        marks.setAttribute('aria-hidden', 'true'); dates.setAttribute('aria-hidden', 'true'); svg.setAttribute('aria-hidden', 'true');
        svg.append(grid); chart.append(marks, svg, dates);
        line.setAttribute('d', linePath(segments.map(s => s.map(r => ({ ...r, usedPct: 100 - r.usedPct }))), start, now)); svg.append(line);
        const d = new Date(since);
        card.append(chart, el('small', '', since > start + 86400000 ? '每周还剩多少，从 ' + (lang === 'zh-CN' ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' })) + ' 开始记' : '近 7 天，每周额度还剩多少'));
      } else card.append(el('small', '', '还没有每周额度记录'));
      cards.append(card);
    }
  }
  function rank(title, list) {
    const box = el('section');
    box.append(el('h3', '', title));
    const rows = list.map(r => ({ label: r.name || modelName(r.model), hint: r.path || (r.model ? NAME[r.provider] + ' · ' + r.model : ''), n: value(r),
      parts: visible.map(p => r.byProvider ? value(r.byProvider[p] || emptyDay) : r.provider === p ? value(r) : 0) }))
      .sort((a, b) => b.n - a.n);
    if (rows.length > 8) {
      const rest = rows.splice(8);
      rows.push({ label: '其他 ' + rest.length + ' 个', n: rest.reduce((sum, r) => sum + r.n, 0), parts: visible.map((p, i) => rest.reduce((sum, r) => sum + r.parts[i], 0)) });
    }
    if (!rows.length) box.append('这段时间没有记录');
    const max = Math.max(1, ...rows.map(r => r.n));
    for (const r of rows) {
      const row = el('div', 'u-rank'), label = el('span', '', r.label), bar = el('div', 'u-hbar');
      label.title = r.hint || r.label;
      visible.forEach((p, i) => {
        if (!r.parts[i]) return;
        const part = el('i', 'p-' + p);
        part.style.width = r.parts[i] / max * 100 + '%'; bar.append(part);
      });
      row.append(label, bar, number(r.n)); box.append(row);
    }
    return box;
  }
  function inspect(i) {
    if (!data) return;
    index = Math.max(0, Math.min(i, data.days.length - 1));
    const day = data.days[index];
    bars.querySelector('.active')?.classList.remove('active');
    bars.children[index].classList.add('active');
    detail.replaceChildren(el('b', '', dayName(day.day) + (data.unit === 'week' ? ' 起的一周' : '')));
    for (const p of visible) {
      const r = day[p] || emptyDay, line = el('span');
      line.append(NAME[p] + '　处理 ', number(r.new + r.out), '，回复 ', number(r.replies), ' 次，读缓存 ', number(r.cache));
      detail.append(line);
    }
  }
  bars.onkeydown = e => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault(); inspect(index + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  };
  bars.onpointermove = bars.onpointerdown = e => {
    if (!data) return;
    const rect = bars.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left) * data.days.length / rect.width);
    if (i !== index) inspect(i);
  };
  function paint() {
    if (!data) return;
    visible = PROVIDERS.filter(p => shown().includes(p) || data.days.some(d => Object.values(d[p] || {}).some(Number)));
    drawLegend();
    const { totals, prev, unit } = data, n = data.range; // 按这份数据自己的时间段说，不看下拉框
    const span = n === '0' ? '到现在一共' : n === '1' ? '今天' : '这 ' + n + ' 天';
    summary.replaceChildren(span + '回了 ', number(totals.replies), ' 次，处理 ', number(totals.new + totals.out), ' token');
    const before = prev && prev.new + prev.out;
    if (before) {
      const diff = Math.round(((totals.new + totals.out) / before - 1) * 100);
      summary.append('，比' + (n === '1' ? '昨天' : '前 ' + n + ' 天') + (diff ? (diff > 0 ? '多 ' : '少 ') + Math.abs(diff) + '%' : '差不多'));
    }
    summary.append('。');
    heading.textContent = unit === 'week' ? '每周' : '每天';
    const sums = data.days.map(d => visible.reduce((sum, p) => sum + value(d[p] || emptyDay), 0));
    const grid = ticks(Math.max(...sums)), limit = grid.at(-1);
    axis.replaceChildren(...grid.map(number));
    while (bars.childElementCount > sums.length) bars.lastChild.remove();
    const dates = [], rows = [], header = el('tr');
    for (const title of [heading.textContent, '哪家', '新输入', '输出', '读缓存', '回复次数']) header.append(el('th', '', title));
    rows.push(header);
    data.days.forEach((d, i) => {
      let bar = bars.children[i];
      if (!bar) {
        bar = el('div');
        bars.append(bar);
      }
      if (bar.dataset.providers !== visible.join()) {
        bar.dataset.providers = visible.join();
        bar.replaceChildren(...visible.map(p => el('i', 'p-' + p)));
      }
      const gap = Math.max(0, visible.filter(p => value(d[p] || emptyDay)).length - 1) * 2;
      for (const [j, p] of visible.entries()) {
        const r = d[p] || emptyDay, part = bar.children[j], share = value(r) / (sums[i] || 1);
        part.style.height = 'calc(' + value(r) / limit * 100 + '% - ' + gap * share + 'px)';
        part.style.marginTop = value(r) && visible.slice(j + 1).some(k => value(d[k] || emptyDay)) ? '2px' : '0';
        const row = el('tr');
        for (const v of [d.day, NAME[p], r.new, r.out, r.cache, r.replies]) row.append(el('td', '', v.toLocaleString(lang)));
        rows.push(row);
      }
      if (i % Math.ceil(sums.length / 5) === 0) {
        const label = el('span', '', d.day.slice(5).replace('-', '/'));
        label.style.left = i / sums.length * 100 + '%'; dates.push(label);
      }
    });
    scale.replaceChildren(...dates);
    inspect(index ?? sums.length - 1);
    ranks.replaceChildren(rank('项目', data.projects), rank('模型', data.models));
    const gridTable = el('table'); gridTable.append(...rows); table.replaceChildren(gridTable);
  }
  const query = () => '/api/usage?days=' + days.value + '&who=' + who.value;
  async function refresh(filter = false) {
    const token = ++request;
    const url = query(), range = days.value;
    if (url !== loadedUrl) { status.textContent = '正在读取…'; root.classList.add('u-stale') }
    try {
      const result = await api(url);
      if (token !== request) return;
      if (filter || url !== loadedUrl) index = null;
      root.classList.remove('u-stale');
      const { done, total } = result.backfill;
      status.textContent = done < total ? '正在整理旧记录 ' + done + '/' + total : '';
      const signature = JSON.stringify({ ...result, members: shown(), backfill: null });
      if (url !== loadedUrl || signature !== previous) {
        data = { ...result, range }; paint(); previous = signature; loadedUrl = url;
      }
    } catch { if (token === request) status.textContent = data ? '没读到新的，下面还是之前的数字。' : '没读到用量，稍后再试。' }
  }
  function update() {
    last = Date.now();
    refresh();
    const token = ++quotaRequest;
    Promise.all([api('/api/quotas'), api('/api/usage/quota?days=7')])
      .then(([current, history]) => { if (token === quotaRequest) quota(current.quotas, history.quotas, current.meters) }).catch(() => { if (token === quotaRequest && !cards.children.length) cards.textContent = '没读到额度，稍后再试。' });
    timer = setTimeout(update, 30000);
  }
  function show() {
    if (enter() === false) return; storeLocal('thread', '__usage__');
    root.hidden = false; document.title = '用量统计 · AI 总管'; title.focus({ preventScroll: true });
    if (loadedUrl !== query() || Date.now() - last >= 30000) update();
    else timer = setTimeout(update, 30000 - (Date.now() - last));
  }
  function leave() {
    root.hidden = true; clearTimeout(timer); ++request; ++quotaRequest;
  }
  function membersChanged() {
    last = 0;
    if (!root.hidden) { clearTimeout(timer); update() }
  }
  return { show, leave, membersChanged };
}
