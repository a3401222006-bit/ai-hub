import { t as tr } from './i18n.js';
// 极简 Markdown → DOM。只用 textContent 建节点，会话内容里的 HTML 永远当文字显示。
const el = (tag, text) => { const n = document.createElement(tag); if (text != null) n.textContent = text; return n };

/* ---- 公式 ---- 用 KaTeX 换成 MathML，浏览器自己排版；头一次遇到公式才加载。排不出来就留原文 */
// \(…\)、\[…\]、$$…$$，还有 $…$：钱数和环境变量也用 $，所以里面得像公式才算
const MATH = /\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\$\$[\s\S]+?\$\$|(?<![\\$\w])\$(?=[^\s$])(?=[A-Za-z]'?\$|[^$\n]*[\\^_=<>+|])[^$\n]*[^\s$\\]\$(?![\w$])/.source;
export const texOf = m => /^\$[^$]/.test(m) ? { tex: m.slice(1, -1), block: false } : { tex: m.slice(2, -2), block: m[1] !== '(' };
let katex, loading;
function mathNode(raw, end = '') {
  const { tex, block } = texOf(raw), n = el(block ? 'div' : 'span', raw + end); n.className = 'math';
  // KaTeX 写成 ∣，那个字两边自带空；左右矢换回普通竖线才紧凑
  const draw = () => { try { katex.render(tex.trim() + (end && `\\text{${end}}`), n, { output: 'mathml', displayMode: block, strict: false, maxSize: 20 }); for (const x of n.querySelectorAll('mi')) if (x.textContent === '∣') x.textContent = '|' } catch { n.textContent = raw + end } };
  if (katex) draw();
  else (loading ??= import('/katex/katex.mjs').then(m => { katex = m.default }).catch(e => { loading = null; throw e })).then(draw, () => { });
  return n;
}
// 单独成段的公式：从 \[、$$ 或 \begin{…} 起，到配对的收尾为止；没写完（还在往外冒字）就先当普通字
const OPEN = /^\s*(?:\\\[|\$\$|\\begin\{((?:align|equation|gather|cases|[bpvBV]?matrix)\*?)\})/;
export function mathBlock(lines, start) {
  const m = OPEN.exec(lines[start]); if (!m) return null;
  const stop = m[1] ? `\\end{${m[1]}}` : m[0].trim() === '$$' ? '$$' : '\\]';
  for (let i = start; i < lines.length && lines[i].trim(); i++) {
    const at = lines[i].indexOf(stop, i === start ? m[0].length : 0);
    if (at < 0) continue;
    const text = [...lines.slice(start, i), lines[i].slice(0, at + stop.length)].join('\n').trim();
    return { raw: m[1] ? `$$${text}$$` : text, rest: lines[i].slice(at + stop.length).trim(), end: i + 1 };
  }
  return null;
}

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|<[^<>\n]+>|(?:file:\/\/|\/?[A-Za-z]:[\\/])(?:[^()\n]|\([^()\n]*\))+|(?![a-z][\w+.-]*:|[#/])[^\s()]+)\)|(https?:\/\/[^\s<>)\]，。；、）]+)/.source + '|(' + MATH + ')';
// 各家写本地文件的样子：file:///C:/…、</C:/…>、C:\…、src/a.js:12；是网址就返回空
export const localPath = to => {
  const s = to.replace(/^<|>$/g, '').trim();
  return /^(?!file:|[a-z]:[\\/])[a-z][\w+.-]*:/i.test(s) ? '' : s.replace(/^file:\/+/i, '').replace(/^\/+(?=[a-z]:)/i, '');
};
const EACH = new RegExp(INLINE, 'g'); // matchAll 每次自带一份位置，套着用也不乱
export const links = s => [...s.matchAll(EACH)].filter(m => m[4]).map(m => [m[3], localPath(m[4])]);
function inline(parent, s) {
  let last = 0;
  for (const m of s.matchAll(EACH)) {
    if (m.index > last) parent.append(s.slice(last, m.index));
    if (m[6] != null) parent.append(mathNode(m[6]));
    else if (m[1] != null) parent.append(el('code', m[1]));
    else if (m[2] != null) { const b = el('strong'); inline(b, m[2]); parent.append(b) }
    else if (m[4] && localPath(m[4])) { const c = el('code', m[3]); c.title = localPath(m[4]); parent.append(c) } // 网页打不开本地文件，由右侧面板认出路径来开
    else if (m[4] && !/^<?https?:/i.test(m[4])) parent.append(m[0]); // 别的协议一律当文字
    else { const a = el('a', m[3] ?? m[5]); a.href = m[4]?.replace(/^<|>$/g, '') ?? m[5]; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.append(a) }
    last = m.index + m[0].length;
  }
  if (last < s.length) parent.append(s.slice(last));
}

// 公式和代码里的竖线不是分列
const PIECE = new RegExp(MATH + /|`[^`]*`|\\\||[\s\S]/.source, 'g');
export function cells(l) {
  const out = [''];
  for (const [c] of l.trim().replace(/^\||(?<!\\)\|$/g, '').matchAll(PIECE)) if (c === '|') out.push(''); else out[out.length - 1] += c === '\\|' ? '|' : c;
  return out.map(c => c.trim());
}

export function copyButton(text) {
  const b = el('button');
  b.type = 'button'; b.className = 'copy-btn';
  const label = value => { b.dataset.label = b.title = value; b.setAttribute('aria-label', value) };
  label(tr('复制'));
  let timer;
  b.onclick = async e => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(typeof text === 'function' ? text() : text); b.dataset.copied = ''; label(tr('已复制')) }
    catch { delete b.dataset.copied; label(tr('复制失败')) }
    clearTimeout(timer);
    timer = setTimeout(() => { delete b.dataset.copied; label(tr('复制')) }, 1500);
  };
  return b;
}

// 按空行（围栏外）把 markdown 切成段：写完的段内容不再变，渲染一次就留着；切法不影响渲染结果（空行本来就会断开段落和列表）
export function splitMd(text) {
  const segs = []; let start = 0, pos = 0, fence = null, blank = false;
  while (pos < text.length) {
    let end = text.indexOf('\n', pos); if (end < 0) end = text.length;
    const line = text.slice(pos, end), t = line.trim();
    if (!fence && blank && t) { segs.push(text.slice(start, pos)); start = pos }
    if (fence) {
      if (closesFence(t, fence)) {
        fence = null;
        // 围栏合上后就固定这一段，后续文字不再替换代码块。
        if (end < text.length) { segs.push(text.slice(start, end + 1)); start = end + 1 }
      }
    }
    else {
      const f = /^\s*(`{3,}|~{3,})/.exec(line);
      if (f) {
        if (pos > start) { segs.push(text.slice(start, pos)); start = pos }
        fence = f[1];
      }
    }
    blank = !fence && !t;
    pos = end + 1;
  }
  segs.push(text.slice(start));
  return segs;
}
export function setMd(rec, text, link, render = markdown) {
  const old = rec.segs || [];
  if (text === rec.source) return;
  let i = rec.source != null && text.startsWith(rec.source) ? Math.max(0, old.length - 1) : 0;
  const segs = splitMd(text.slice(old[i]?.offset || 0));
  rec.source = text;
  let j = 0;
  while (j < segs.length - 1 && i < old.length && old[i].text === segs[j]) { i++; j++ }
  // 代码还在往下写时保留原来的文本节点和选区。
  const box = old[i]?.nodes[0];
  if (box?.classList.contains('code-box') && segs[j]?.startsWith(old[i].text)) {
    const code = box.querySelector('code'), lines = segs[j].split('\n');
    const next = codeBlock(lines).text;
    if (next.startsWith(code.textContent)) {
      if (code.firstChild) code.firstChild.appendData(next.slice(code.textContent.length));
      else code.textContent = next;
      old[i].text = segs[j]; i++; j++;
    }
  }
  for (let k = i; k < old.length; k++) for (const n of old[k].nodes) n.remove();
  old.length = i;
  rec.segs = old;
  let offset = i ? old[i - 1].offset + old[i - 1].text.length : 0;
  for (; j < segs.length; j++) {
    const f = render(segs[j]);
    link?.(f);
    const nodes = [...f.childNodes];
    rec.body.append(f);
    rec.segs.push({ text: segs[j], nodes, offset });
    offset += segs[j].length;
  }
}

const fencePattern = /^\s*(`{3,}|~{3,})/;
export function closesFence(line, fence) {
  const t = line.trim();
  return t.startsWith(fence) && [...t].every(c => c === fence[0]);
}
export function codeBlock(lines, start = 0) {
  const fence = lines[start].match(fencePattern)[1];
  let i = start + 1;
  while (i < lines.length && !closesFence(lines[i], fence)) i++;
  return { text: lines.slice(start + 1, i).join('\n'), end: i + 1 };
}

export function markdown(src) {
  const out = document.createDocumentFragment(), lines = (src || '').split('\n');
  let i = 0, para = [];
  const flush = () => { if (para.length) { const p = el('p'); inline(p, para.join('\n')); out.append(p); para = [] } };
  while (i < lines.length) {
    const l = lines[i], fence = l.match(fencePattern);
    if (fence) {
      flush();
      const block = codeBlock(lines, i);
      i = block.end;
      const pre = el('pre'), box = el('div');
      pre.append(el('code', block.text));
      box.className = 'code-box';
      box.append(pre, copyButton(() => pre.textContent)); out.append(box); continue;
    }
    const math = mathBlock(lines, i);
    if (math) {
      flush(); const stop = /^[。，；、,.;:：]$/.test(math.rest);
      out.append(mathNode(math.raw, stop ? math.rest : '')); i = math.end;
      if (math.rest && !stop) para.push(math.rest);
      continue;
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
