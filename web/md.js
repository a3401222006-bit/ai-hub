// 极简 Markdown → DOM。只用 textContent 建节点，会话内容里的 HTML 永远当文字显示。
const el = (tag, text) => { const n = document.createElement(tag); if (text != null) n.textContent = text; return n };

function inline(parent, s) {
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|file:\/\/[^)\n]+)\)|(https?:\/\/[^\s<>)\]，。；、）]+)/g;
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) parent.append(s.slice(last, m.index));
    if (m[1] != null) parent.append(el('code', m[1]));
    else if (m[2] != null) { const b = el('strong'); inline(b, m[2]); parent.append(b) }
    else if (m[4]?.startsWith('file:')) { const c = el('code', m[3]); c.title = m[4].replace(/^file:\/+/, ''); parent.append(c) } // 网页打不开本地文件，只显示名字
    else { const a = el('a', m[3] ?? m[5]); a.href = m[4] ?? m[5]; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.append(a) }
    last = re.lastIndex;
  }
  if (last < s.length) parent.append(s.slice(last));
}

const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

export function markdown(src) {
  const out = document.createDocumentFragment(), lines = (src || '').split('\n');
  let i = 0, para = [];
  const flush = () => { if (para.length) { const p = el('p'); inline(p, para.join('\n')); out.append(p); para = [] } };
  while (i < lines.length) {
    const l = lines[i], fence = l.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      flush(); const buf = []; i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) buf.push(lines[i++]);
      i++; const pre = el('pre'); pre.append(el('code', buf.join('\n'))); out.append(pre); continue;
    }
    const h = l.match(/^#{1,6}\s+(.*)/);
    if (h) { flush(); const n = el('h3'); inline(n, h[1]); out.append(n); i++; continue }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || '') && lines[i + 1].includes('-')) {
      flush(); const t = el('table'), row = (line, tag) => { const r = el('tr'); for (const c of cells(line)) { const d = el(tag); inline(d, c); r.append(d) } t.append(r) };
      row(l, 'th'); i += 2; while (i < lines.length && /^\s*\|/.test(lines[i])) row(lines[i++], 'td');
      out.append(t); continue;
    }
    const li = l.match(/^\s*([-*+]|\d+[.)])\s+(.*)/);
    if (li) {
      flush(); const ordered = /\d/.test(li[1]), list = el(ordered ? 'ol' : 'ul'); if (ordered) list.start = parseInt(li[1]);
      let m; while (i < lines.length && (m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)/)) && /\d/.test(m[1]) === ordered) { const n = el('li'); inline(n, m[2]); list.append(n); i++ }
      out.append(list); continue;
    }
    if (!l.trim()) flush(); else para.push(l);
    i++;
  }
  flush(); return out;
}
