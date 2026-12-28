// 会话标题和时间怎么显示：去掉各家自己塞进去的前缀，时间写短
export function cleanTitle(raw) {
  let s = (raw || '').replace(/\s+/g, ' ').trim();
  if (/^# Files mentioned by the user:/i.test(s)) {
    const asked = /## My request for Codex:\s*(.+)$/i.exec(s);
    s = asked ? asked[1] : (/:\s*##\s*([^:]+)/.exec(s)?.[1].trim() || '') + '（带文件的提问）';
  }
  // @"C:\\…\\图.png" 开头的：有话就留话，没话就留文件名
  const file = /^@"([^"]+)"\s*/.exec(s);
  if (file) s = s.slice(file[0].length) || file[1].split(/[\\/]/).pop();
  else if (/^@"/.test(s)) s = '带文件的提问';
  if ((s.match(/\ufffd/g) || []).length > 3) return '未命名（开头是乱码）';
  return s.replace(/^#{1,6}\s+/, '').trim() || '未命名';
}
const pad = n => String(n).padStart(2, '0');
export function shortTime(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms), n = new Date(now);
  const ago = day(n) - day(d);
  if (ago <= 0) return pad(d.getHours()) + ':' + pad(d.getMinutes());
  if (ago === 1) return '昨天';
  if (ago < 7) return ago + ' 天前';
  return (d.getFullYear() === n.getFullYear() ? '' : d.getFullYear() + '/') + (d.getMonth() + 1) + '/' + d.getDate();
}

const day = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
export function daysAgo(ms, now) {
  return day(new Date(now)) - day(new Date(ms));
}
export function timeGroup(ms, now) {
  const ago = daysAgo(ms, now);
  return ago <= 0 ? '今天' : ago < 7 ? '近 7 天' : ago < 30 ? '近 30 天' : '更早';
}
export function groupMode(provider, saved) {
  if (saved === 'time' || saved === 'project') return saved;
  return 'project';
}
