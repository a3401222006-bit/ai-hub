import { t, lang } from './i18n.js';
import { widgetText } from './widget-markers.js';
// 会话标题和时间怎么显示：去掉各家自己塞进去的前缀，时间写短
export function cleanTitle(raw) {
  let s = raw || '';
  if (s.includes('\ue200visualize')) s = widgetText(s, t('互动演示'));
  s = s.replace(/\s+/g, ' ').trim();
  if (/^# Files mentioned by the user:/i.test(s)) {
    const asked = /## My request for Codex:\s*(.+)$/i.exec(s);
    s = asked ? asked[1] : t('{0}（带文件的提问）', /:\s*##\s*([^:]+)/.exec(s)?.[1].trim() || '');
  }
  // @"C:\\…\\图.png" 开头的：有话就留话，没话就留文件名
  const file = /^@"([^"]+)"\s*/.exec(s);
  if (file) s = s.slice(file[0].length) || file[1].split(/[\\/]/).pop();
  else if (/^@"/.test(s)) s = t('带文件的提问');
  if ((s.match(/\ufffd/g) || []).length > 3) return t('未命名（开头是乱码）');
  s = s.replace(/^#{1,6}\s+/, '').trim();
  if (s.startsWith('同题对比：')) s = t('同题对比：{0}', s.slice(5));
  return s === '未命名' || !s ? t('未命名') : s;
}
const pad = n => String(n).padStart(2, '0');
export function shortTime(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms), n = new Date(now);
  const ago = day(n) - day(d);
  if (ago <= 0) return lang !== 'zh-CN' ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : pad(d.getHours()) + ':' + pad(d.getMinutes());
  if (ago === 1) return t('昨天');
  if (ago < 7) return t('{0} 天前', ago);
  if (lang !== 'zh-CN') return d.toLocaleDateString(lang, { year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric' });
  return (d.getFullYear() === n.getFullYear() ? '' : d.getFullYear() + '/') + (d.getMonth() + 1) + '/' + d.getDate();
}

const day = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
export function daysAgo(ms, now) {
  return day(new Date(now)) - day(new Date(ms));
}
export const dateLabels = { today: t('今天'), week: t('近 7 天'), month: t('近 30 天'), older: t('更早') };
export function dateBucket(ms, now) {
  const ago = daysAgo(ms, now);
  return ago <= 0 ? 'today' : ago < 7 ? 'week' : ago < 30 ? 'month' : 'older';
}
export function timeGroup(ms, now) {
  return dateLabels[dateBucket(ms, now)];
}
export function groupMode(provider, saved) {
  if (saved === 'time' || saved === 'project') return saved;
  return 'project';
}
