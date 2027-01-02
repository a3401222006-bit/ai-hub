import { t, lang, ts, sep, tn } from './i18n.js';
import { BUILTINS } from './roster.js';
const emptyDay = { new: 0, out: 0, cache: 0, replies: 0 };
import { compact, modelName, linePath, midnights, spanName, monthSums } from './usage-fmt.js';
import { reading, when, meterOf, meterCard } from './quota.js';
import { face } from './faces.js';
import { drawPlot } from './usage-plot.js';

export function usagePage({ $, el, api, NAME, PROVIDERS, shown = () => PROVIDERS, readLocal, storeLocal, enter }) {
  const root = $('usage'), head = el('div', 'page-top'), back = el('button', 'mob-back', t('会话'));
  back.onclick = () => document.body.classList.remove('reading');
  const status = el('small'), cards = el('div', 'u-cards'), filters = el('div', 'u-row');
  const title = el('h1', '', t('用量统计')); title.tabIndex = -1;
  status.setAttribute('role', 'status');
  head.append(back, title, status);
  const summary = el('p'), tools = el('div', 'u-row'), legend = el('div', 'u-legend');
  const plot = el('div', 'u-plot'), note = el('div', 'u-plot-note'), bars = el('div', 'u-bars'), foot = el('div', 'u-month-sums');
  const detail = el('div', 'u-detail'), scale = el('div', 'u-scale'), ranks = el('div', 'u-ranks');
  const toggle = el('button', '', t('展开表格')), table = el('div', 'u-table');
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
  const days = select(t('时间'), 'usage-days', [['7', t('7 天')], ['1', t('今天')], ['30', t('30 天')], ['90', t('90 天')], ['365', t('一年')]], () => refresh(true));
  const year = el('select'); // 选了「一年」才出现，挑哪一年
  year.setAttribute('aria-label', t('年份')); year.hidden = days.value !== '365';
  year.onchange = () => { storeLocal('usage-year', year.value); refresh(true) };
  const yearName = y => new Date(y, 0).toLocaleDateString(lang, { year: 'numeric' });
  const savedYear = readLocal('usage-year');
  if (/^20\d\d$/.test(savedYear)) year.add(new Option(yearName(Number(savedYear)), savedYear));
  const who = select(t('发起方'), 'usage-who', [['all', t('全部')], ['me', t('我的对话')], ['ai', t('AI 自动运行')]], () => refresh(true));
  const metric = select(t('指标'), 'usage-metric', [['tokens', t('读写量')], ['all', t('含重看前文')], ['replies', t('步数')]], paint);
  const size = r => r.new + r.out + (metric.value === 'all' ? r.cache : 0), value = r => metric.value === 'replies' ? r.replies : size(r);
  const percent = n => n && n < 1 ? '<1%' : Math.round(n) + '%';
  const number = n => {
    const span = el('span', '', compact(n));
    span.title = n.toLocaleString(lang);
    return span;
  };
  filters.append(days, year, who);
  const heading = el('h2', '', t('每天'));
  tools.append(heading, metric, legend);
  let visible = shown();
  function drawLegend() {
    const all = data.days.reduce((sum, d) => sum + visible.reduce((n, p) => n + value(d[p] || emptyDay), 0), 0);
    legend.replaceChildren();
    for (const p of visible) {
      const n = data.days.reduce((sum, d) => sum + value(d[p] || emptyDay), 0);
      if (!n) continue;
      const name = el('span', 'p-' + p);
      name.append(el('i', 'dot'), NAME[p] + ' ' + percent(n / all * 100)); legend.append(name);
    }
  }
  bars.tabIndex = 0;
  bars.setAttribute('role', 'group');
  bars.setAttribute('aria-label', t('按左右方向键查看各项数值'));
  detail.setAttribute('aria-live', 'polite');
  plot.append(bars);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.onclick = () => {
    const open = table.classList.toggle('expanded');
    if (open && data) paint();
    toggle.textContent = open ? t('收起表格') : t('展开表格');
    toggle.setAttribute('aria-expanded', String(open));
  };
  root.append(head, el('h2', '', t('额度')), cards, filters, summary, tools, note, plot, scale, foot, detail,
    el('h2', '', t('费用分布')), ranks, el('p', 'u-note', t('Token 是 AI 计算字数的单位。新读：首次读取的内容。写出：AI 生成的回复和思考内容。重看前文：AI 每执行一步都需要重新读取之前的对话，因此数值较大；其成本低得多，在图表中勾选「含重看前文」才会统计。一步：AI 的一次思考或操作。以上均非订阅额度，剩余额度请看上方。')), toggle, table);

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
      if (meter) { card.append(meterCard(meter), el('small', '', t('按公开价格估算，仅统计在 GluB 内的对话'))); cards.append(card); continue }
      for (const [label, pool] of [[t('5 小时'), '300m'], [t('每周'), '10080m']]) {
        const q = reading(current, p, pool), row = el('div', 'q-row');
        if (!q && (!BUILTINS.includes(p) || current.some(r => r.provider === p))) continue;
        row.append(el('span', '', label));
        if (q) {
          const bar = el('span', 'q-bar'), fill = el('i');
          fill.style.width = Math.min(100, Math.max(0, 100 - q.used)) + '%';
          bar.append(fill);
          row.append(bar, el('span', '', t('剩余 {0}%', 100 - q.used)), el('small', '', when(q.resetsAt)));
        } else row.append(el('small', '', t('尚未查询')));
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
        card.append(chart, el('small', '', since > start + 86400000 ? t('每周剩余额度，自 {0} 起记录', lang === 'zh-CN' ? t('{0}月{1}日', d.getMonth() + 1, d.getDate()) : d.toLocaleDateString(lang, { month: 'numeric', day: 'numeric' })) : t('近 7 天每周剩余额度')));
      } else card.append(el('small', '', t('暂无每周额度记录')));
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
      rows.push({ label: t('其他 {0} 个', rest.length), n: rest.reduce((sum, r) => sum + r.n, 0), parts: visible.map((p, i) => rest.reduce((sum, r) => sum + r.parts[i], 0)) });
    }
    if (!rows.length) box.append(t('这段时间没有记录'));
    const max = Math.max(1, ...rows.map(r => r.n));
    for (const r of rows) {
      const row = el('div', 'u-rank'), label = el('span', '', ts(r.label)), bar = el('div', 'u-hbar');
      label.title = r.hint || ts(r.label);
      visible.forEach((p, i) => {
        if (!r.parts[i]) return;
        const part = el('i', 'p-' + p);
        part.style.width = r.parts[i] / max * 100 + '%'; bar.append(part);
      });
      row.append(label, bar, number(r.n)); box.append(row);
    }
    return box;
  }
  const endOf = i => data.days[i + 1]?.at ?? (data.unit === 'hour' ? data.days[i].at + 3600000 : Date.now());
  function inspect(i) {
    if (!data) return;
    index = Math.max(0, Math.min(i, data.days.length - 1));
    const day = data.days[index];
    for (const c of bars.querySelectorAll('.active')) c.classList.remove('active');
    for (const c of bars.querySelectorAll('[data-i="' + index + '"]')) c.classList.add('active');
    detail.replaceChildren(el('b', '', spanName(data.unit, day.at, endOf(index))));
    const work = d => PROVIDERS.reduce((sum, p) => sum + (d[p] ? size(d[p]) : 0), 0), all = work(day);
    const others = data.days.slice(0, -1).filter(d => d !== day && work(d)), usual = others.reduce((sum, d) => sum + work(d), 0) / others.length;
    // 今天还没过完，不拿来比；不是一天一栏时也不比
    if (all && data.unit === 'day' && others.length > 1 && index < data.days.length - 1) detail.append(el('span', '', t('为其他日期平均的 {0} 倍', (all / usual).toLocaleString(lang, { maximumFractionDigits: 1 }))));
    const used = visible.filter(p => day[p]?.replies);
    if (!used.length) detail.append(el('span', '', t('未使用 AI')));
    for (const p of used) {
      const r = day[p], share = size(r) / (all || 1) * 100, line = el('div', 'p-' + p);
      line.append(el('i', 'dot'), ...tn('{0} 占 {1}：新读 {2}，写出 {3}，重看前文 {4}，共 {5} 步', NAME[p], percent(share), number(r.new), number(r.out), number(r.cache), number(r.replies)));
      detail.append(line);
    }
  }
  bars.onkeydown = e => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault(); tip.remove(); inspect(index + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  };
  bars.onpointermove = bars.onpointerdown = e => {
    if (!data) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-i]'); // 手指划动时事件一直发给起点那一格，所以按位置找
    if (!hit || !bars.contains(hit)) return;
    const i = Number(hit.dataset.i);
    if (i !== index) inspect(i);
    if (e.pointerType === 'mouse') tell(e, i);
  };
  // 鼠标旁边也说一句，不用低头看图下面
  const tip = el('div', 'u-tip');
  function tell(e, i) {
    const day = data.days[i], all = PROVIDERS.reduce((sum, p) => sum + (day[p] ? size(day[p]) : 0), 0);
    tip.replaceChildren(el('b', '', spanName(data.unit, day.at, endOf(i))), el('span'));
    tip.lastChild.append(...all ? [number(all), ' token'] : [t('未使用 AI')]);
    if (!tip.isConnected) document.body.append(tip);
    const { width, height } = tip.getBoundingClientRect();
    tip.style.left = (e.clientX + 14 + width > innerWidth ? e.clientX - 14 - width : e.clientX + 14) + 'px';
    tip.style.top = (e.clientY - 12 - height < 0 ? e.clientY + 18 : e.clientY - 12 - height) + 'px';
  }
  bars.onpointerleave = () => tip.remove();
  function paint() {
    tip.remove();
    if (!data) return;
    visible = PROVIDERS.filter(p => shown().includes(p) || data.days.some(d => Object.values(d[p] || {}).some(Number)));
    drawLegend();
    const { totals, prev, unit } = data, n = data.range; // 按这份数据自己的时间段说，不看下拉框
    const span = unit === 'hour' ? t('今天') : unit === 'year' ? yearName(data.year) : t('近 {0} 天', n);
    summary.replaceChildren(...tn('{0} AI 读写 {1} Token，共 {2} 步', span, number(size(totals)), number(totals.replies)));
    if (prev?.replies) {
      const before = number(size(prev));
      summary.append(...unit === 'hour' ? tn('，昨日此时为 {0}', before) : unit === 'year' ? tn('，前一年同期是 {0}', before) : tn('，再往前 {1} 天是 {0}', before, n));
    }
    summary.append(sep.stop);
    if (data.first > data.days[0].at && ['week', 'year'].includes(unit)) summary.append(' ', el('small', '', t('自 {0} 起开始记录', new Date(data.first).toLocaleDateString(lang, { month: 'long', day: 'numeric' }))));
    heading.textContent = { hour: t('每小时'), day: t('每天'), week: t('每周'), year: t('每天') }[unit];
    const sums = drawPlot({ el, bars, scale, note, foot, data, visible, value, NAME });
    inspect(index ?? Math.max(sums.findLastIndex(Boolean), 0));
    ranks.replaceChildren(rank(t('项目'), data.projects), rank(t('模型'), data.models));
    if (!table.classList.contains('expanded')) return;
    const rows = [], header = el('tr');
    for (const title of [unit === 'year' ? t('每月') : heading.textContent, t('AI'), t('新读'), t('写出'), t('重看前文'), t('步数')]) header.append(el('th', '', title));
    rows.push(header);
    const line = (name, p, r) => { const row = el('tr'); for (const v of [name, NAME[p], r.new, r.out, r.cache, r.replies]) row.append(el('td', '', v.toLocaleString(lang))); rows.push(row) };
    if (unit === 'year') { // 一年按月列，按天列太长
      const of = (p, k) => monthSums(data.days, data.days.map(d => d[p]?.[k] ?? 0)), all = visible.map(p => ['new', 'out', 'cache', 'replies'].map(k => of(p, k)));
      for (let m = 0; m < 12; m++) visible.forEach((p, i) => { const [a, b, c, d] = all[i].map(list => list[m]); line(spanName('month', a.at), p, { new: a.sum, out: b.sum, cache: c.sum, replies: d.sum }) });
    } else data.days.forEach((d, i) => { for (const p of visible) line(spanName(unit, d.at, endOf(i)), p, d[p] || emptyDay) });
    const gridTable = el('table'); gridTable.append(...rows); table.replaceChildren(gridTable);
  }
  const query = () => '/api/usage?days=' + days.value + '&who=' + who.value + (days.value === '365' && year.value ? '&year=' + year.value : '');
  async function refresh(filter = false) {
    const token = ++request;
    year.hidden = days.value !== '365';
    const url = query(), range = days.value;
    if (url !== loadedUrl) { status.textContent = t('正在加载…'); root.classList.add('u-stale') }
    try {
      const result = await api(url);
      if (token !== request) return;
      if (filter || url !== loadedUrl) index = null;
      root.classList.remove('u-stale');
      const { done, total } = result.backfill;
      status.textContent = done < total ? t('正在整理旧记录 {0}/{1}', done, total) : '';
      const signature = JSON.stringify({ ...result, members: shown(), backfill: null });
      if (url !== loadedUrl || signature !== previous) {
        if (result.unit === 'year') {
          year.replaceChildren(...result.years.map(y => new Option(yearName(y), y)));
          year.value = result.year;
        }
        data = { ...result, range }; paint(); previous = signature; loadedUrl = url;
      }
    } catch { if (token === request) status.textContent = data ? t('加载最新数据失败，下方仍显示之前的数据。') : t('用量加载失败，请稍后重试。') }
  }
  function update() {
    if (document.hidden || root.hidden) return;
    last = Date.now();
    refresh();
    const token = ++quotaRequest;
    Promise.all([api('/api/quotas'), api('/api/usage/quota?days=7')])
      .then(([current, history]) => { if (token === quotaRequest) quota(current.quotas, history.quotas, current.meters) }).catch(() => { if (token === quotaRequest && !cards.children.length) cards.textContent = t('额度加载失败，请稍后重试。') });
    timer = setTimeout(update, 30000);
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden && !root.hidden) update();
  });
  function show() {
    if (enter() === false) return; storeLocal('thread', '__usage__');
    root.hidden = false; document.title = t('用量统计 · GluB'); title.focus({ preventScroll: true });
    if (document.hidden) return;
    if (loadedUrl !== query() || Date.now() - last >= 30000) update();
    else timer = setTimeout(update, 30000 - (Date.now() - last));
  }
  function leave() {
    tip.remove(); root.hidden = true; clearTimeout(timer); ++request; ++quotaRequest;
  }
  function membersChanged() {
    last = 0;
    if (!root.hidden) { clearTimeout(timer); update() }
  }
  return { show, leave, membersChanged };
}
