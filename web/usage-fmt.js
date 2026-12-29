import { t, lang } from './i18n.js';
export function compact(n) {
  if (lang !== 'zh-CN') return new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  if (n < 10000) return n.toLocaleString(lang);
  const large = n >= 1e8;
  return Number((n / (large ? 1e8 : 1e4)).toFixed(1)) + (large ? t(' 亿') : t(' 万'));
}
export function modelName(name) {
  if (!name) return t('没记模型');
  if (name === 'codex-auto-review') return t('自动审批');
  return name.replace(/^gpt-/i, 'GPT-').replace(/^(claude|gemini|codex)\b/i, s => s[0].toUpperCase() + s.slice(1))
    .replace(/-(\d)-(\d)(?!\d)/, '-$1.$2').replace(/-([a-z0-9])/gi, (part, c, i, text) => i === 3 && text.startsWith('GPT-') ? part : ' ' + c.toUpperCase());
}
export function ticks(max) {
  const base = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 10].map(n => Math.ceil(base * n)).find(n => n * 4 >= max);
  return Array.from({ length: 5 }, (_, i) => i * step);
}
export function linePath(segments, start, end) {
  const at = p => (300 * (p.at - start) / (end - start)).toFixed(2) + ' ' + (100 - p.usedPct);
  // 只有一个读数的段也补一笔，靠圆头显示成一个点。
  return segments.map(points => 'M' + at(points[0]) + points.slice(points.length > 1 ? 1 : 0).map(p => 'L' + at(p)).join('')).join('');
}
// 这段时间里每天零点在横轴上的位置（0–100）和日期；头一个和每月 1 号带月份
export function midnights(start, end) {
  const d = new Date(start), out = [];
  for (let i = 1; ; i++) {
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    if (at >= end) return out;
    out.push({ x: 100 * (at - start) / (end - start), label: lang !== 'zh-CN' ? at.toLocaleDateString(lang, { month: !out.length || at.getDate() === 1 ? 'numeric' : undefined, day: 'numeric' }) : (!out.length || at.getDate() === 1 ? at.getMonth() + 1 + '/' : '') + at.getDate() });
  }
}
// 图上一栏的全名：几点到几点、哪天、哪一周、哪个月
export function spanName(unit, at, end) {
  const d = new Date(at), show = (x, o) => new Date(x).toLocaleDateString(lang, o);
  if (unit === 'hour') return [at, end].map(x => new Date(x).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })).join(' – ');
  if (unit === 'month') return show(at, { year: 'numeric', month: 'long' });
  if (unit === 'week') return [at, end - 1].map(x => show(x, { month: 'numeric', day: 'numeric' })).join(' – ');
  return dayName([d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-'));
}
// 横轴上的短名；整段太密时隔几栏写一个，最后一栏一定对得上
export function axisLabels(unit, starts) {
  const step = unit === 'hour' ? 3 : unit === 'month' || starts.length <= 7 ? 1 : unit === 'week' ? 2 : 5;
  const form = unit === 'month' ? { month: 'short' } : starts.length <= 7 ? { month: 'numeric', day: 'numeric', weekday: 'short' } : { month: 'numeric', day: 'numeric' };
  return starts.map((at, i) => {
    if (unit === 'hour' ? i % step : (starts.length - 1 - i) % step) return '';
    const d = new Date(at);
    return unit === 'hour' ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(lang, form).replace(/(\d)(周)/, '$1 $2');
  });
}
export function dayName(day, now = new Date()) {
  const [y, m, d] = day.split('-').map(Number), date = new Date(y, m - 1, d);
  const gap = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - date) / 86400000);
  if (lang !== 'zh-CN') return date.toLocaleDateString(lang, { year: y === now.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
  return t('{0}月{1}日 {2}', (y === now.getFullYear() ? '' : t('{0}年', y)) + m, d, [t('今天'), t('昨天')][gap] || t('周{0}', t('日一二三四五六')[date.getDay()]));
}
