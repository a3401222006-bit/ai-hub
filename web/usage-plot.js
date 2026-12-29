import { t, lang } from './i18n.js';
import { compact, axisLabels, heatLevels, monthSums } from './usage-fmt.js';

// 每个时间段要看清的事不一样，图也不一样：今天、7 天、30 天是一根根柱，90 天每家一行，一年是每天一格。
// 带 data-i 的格子都能用鼠标、手指、左右键看明细。
export function drawPlot({ el, bars, scale, note, foot, data, visible, value, NAME }) {
  const { days, unit } = data, amount = (d, p) => d[p] ? value(d[p]) : 0;
  const sums = days.map(d => visible.reduce((sum, p) => sum + amount(d, p), 0)), max = Math.max(...sums, 1);
  const pct = n => n * 100 + '%';
  const column = i => { const c = el('div', 'u-col'); c.dataset.i = i; return c };
  const text = (className, words, left) => { const s = el('span', className, words); if (left != null) s.style.left = pct(left); return s };
  bars.className = 'u-bars u-' + unit; bars.replaceChildren(); scale.replaceChildren(); note.replaceChildren(); foot.replaceChildren();
  scale.className = 'u-scale' + (unit === 'week' ? ' u-inset' : unit === 'year' ? ' u-months' : days.length === 7 ? ' u-seven' : '');

  if (unit === 'year') {
    // 一列一周，从周一开始；格子越亮用得越多
    const row = at => (new Date(at).getDay() + 6) % 7, lead = row(days[0].at), columns = Math.ceil((lead + days.length) / 7);
    const levels = heatLevels(sums), now = Date.now(), grid = el('div', 'u-heat'), names = el('div', 'u-weekdays');
    for (let r = 0; r < 7; r++) names.append(el('span', '', r % 2 || r > 4 ? '' : new Date(days[(r - lead + 7) % 7].at).toLocaleDateString(lang, { weekday: 'short' })));
    grid.style.setProperty('--columns', columns);
    days.forEach((d, i) => {
      const cell = el('i', d.at > now || d.at + 86400000 <= data.first ? 'u-off' : '');
      cell.dataset.i = i; cell.dataset.level = levels[i];
      if (!i) cell.style.gridRowStart = lead + 1;
      grid.append(cell);
      const day = new Date(d.at);
      if (day.getDate() === 1) scale.append(text('', day.toLocaleDateString(lang, { month: 'short' }), Math.floor((lead + i) / 7) / columns));
    });
    bars.append(names, grid);
    const key = el('span', 'u-key', t('少'));
    for (let i = 0; i < 5; i++) { const c = el('i'); c.dataset.level = i; key.append(c) }
    key.append(t('多')); note.append(key);
    for (const m of monthSums(days, sums)) {
      if (!m.sum) continue;
      const cell = el('div'); cell.append(el('span', '', new Date(m.at).toLocaleDateString(lang, { month: 'short' })), el('b', '', compact(m.sum))); foot.append(cell);
    }
    return sums;
  }

  if (unit === 'week') {
    const used = visible.filter(p => days.some(d => amount(d, p))), top = Math.max(1, ...days.flatMap(d => used.map(p => amount(d, p))));
    for (const p of used) {
      const row = el('div', 'u-lane p-' + p), name = el('b'), plot = el('div', 'u-cols'), total = el('div', 'u-total');
      name.append(el('i', 'dot'), NAME[p]);
      days.forEach((d, i) => {
        const c = column(i), n = amount(d, p);
        if (n) { const part = el('i', 'u-top'); part.style.height = 'max(2px,' + pct(n / top) + ')'; c.append(part) }
        plot.append(c);
      });
      total.append(el('b', '', compact(days.reduce((sum, d) => sum + amount(d, p), 0))), el('small', '', t('最近 7 天 {0}', compact(amount(days.at(-1), p)))));
      row.append(name, plot, total); bars.append(row);
    }
  } else {
    const cols = el('div', 'u-cols'), peak = sums.indexOf(Math.max(...sums)), few = days.length <= 7;
    days.forEach((d, i) => {
      const c = column(i), used = visible.filter(p => amount(d, p) / max > .004);
      for (const p of used) {
        const part = el('i', 'p-' + p + (p === used.at(-1) ? ' u-top' : ''));
        part.style.height = pct(amount(d, p) / max); c.append(part);
      }
      if (sums[i] && (few || i === peak)) c.append(el('span', i > days.length - 3 && !few ? 'u-end' : i < 2 && !few ? 'u-start' : '', compact(sums[i])));
      cols.append(c);
    });
    const start = days[0].at, now = (Date.now() - start) / (days.length * 3600000);
    if (unit === 'hour' && now < 1) { const line = text('u-now', '', now); line.append(el('small', '', t('现在'))); cols.append(line) }
    if (days.length === 30) {
      const kept = days.filter((d, i) => (days[i + 1]?.at ?? Infinity) > data.first).length, average = sums.reduce((a, b) => a + b, 0) / kept;
      if (average) {
        const line = el('div', 'u-average'); line.style.bottom = pct(average / max); cols.append(line);
        note.append(el('i', 'u-dash'), t('平均每天 {0}', compact(Math.round(average))));
      }
    }
    bars.append(cols);
  }
  axisLabels(unit, days.map(d => d.at)).forEach((name, i) => { if (name) scale.append(text('', name, (i + .5) / days.length)) });
  return sums;
}
