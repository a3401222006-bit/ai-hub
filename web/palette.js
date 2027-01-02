import { t as tr } from './i18n.js';
import { TARGETS, canRead } from './roster.js';
import { cleanTitle, shortTime } from './titles.js';
import { face } from './faces.js';

// 命令面板（Ctrl+K）：找会话、调命令、直接派活，一个框。
export { TARGETS };
export function usableTargets(ids) {
  return TARGETS.filter(t => t === 'compare' ? ids.filter(canRead).length > 1 : t === 'group' ? ids.length > 1 : ids.includes(t));
}
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
// 标题里连着出现算命中，越靠前越好；拆开的几个词都在也算
export function score(text, q) {
  const t = norm(text), k = norm(q);
  if (!k) return 0;
  const at = t.indexOf(k);
  if (at >= 0) return 100 - Math.min(at, 50) - Math.min(t.length, 40) / 10;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 1 && words.every(w => t.includes(w)) ? 30 : 0;
}
const batch = 4;
// 说得长又找不到东西，多半是在交代活；短词先当成在找
export function arrange(q, { threads = [], hits = [], commands = [], limit = batch, next = null }) {
  const text = q.trim(), only = text[0] === '>' ? 'cmd' : text[0] === '@' ? 'send' : '', k = only ? text.slice(1).trim() : text;
  const rank = (list, get, n) => list.map(x => [score(get(x), k), x]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, n).map(x => x[1]);
  if (only === 'cmd') return [{ name: tr('命令'), items: (k ? rank(commands, c => c.title + ' ' + (c.also || ''), 12) : commands).map(command => ({ command })) }];
  if (only === 'send') return [{ name: tr('直接委派'), items: [{ send: k }] }];
  if (!k) return [];
  const found = rank(threads, t => t.title, 5), ids = new Set(found.map(t => t.id));
  const more = hits.filter(h => !ids.has(h.threadId)), cmds = rank(commands, c => c.title + ' ' + (c.also || ''), 4);
  const items = more.slice(0, limit).flatMap(hit => {
    if (hit.details) return hit.details.map(item => ({ hit: item }));
    return hit.hits > 1 ? [{ hit }, { expand: hit }] : [{ hit }];
  });
  if (more.length > limit || next != null) items.push({ more: true, load: next != null && more.length < limit + batch });
  const groups = [
    { name: tr('会话'), items: found.map(thread => ({ thread })) },
    { name: tr('命令'), items: cmds.map(command => ({ command })) },
    { name: tr('会话提及'), items }
  ];
  const send = { name: tr('直接委派'), items: [{ send: k }] };
  if (Array.from(k).length > 8 && !found.length && !cmds.length) groups.unshift(send); else groups.push(send);
  return groups.filter(g => g.items.length);
}

export function commandPalette({ $, el, api, NAME, enabled, scope, inLens, projectName, threads, waiting, commands, open, startWith }) {
  const box = el('dialog'); box.id = 'palette'; box.setAttribute('aria-label', tr('搜索会话、执行命令、委派任务'));
  const input = el('input'), list = el('div'), tip = el('footer');
  input.type = 'text'; input.placeholder = tr('搜索会话、执行命令，或直接输入任务'); input.autocomplete = 'off'; input.spellcheck = false;
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-controls', 'pal-list'); input.setAttribute('aria-label', tr('搜索会话、执行命令，或直接输入任务'));
  list.id = 'pal-list'; list.setAttribute('role', 'listbox');
  box.append(input, list, tip); document.body.append(box);
  let rows = [], at = 0, target = enabled()[0] || 'claude', hits = [], wide = false, timer, asked = 0;
  let limit = batch, next = null, rest = 0, loading = false;
  const placeholder = input.placeholder;
  const usable = () => usableTargets(enabled());
  const targetName = t => NAME[t] || (t === 'group' ? tr('群聊') : tr('同题对比'));

  function lead(o) {
    if (o.command) { const i = el('span', 'pal-icon'); i.dataset.icon = o.command.icon || 'play'; return i }
    const box = el('span', 'pal-lead'), t = o.thread;
    const who = 'send' in o ? target in NAME ? [target] : target === 'compare' ? enabled().filter(canRead).slice(0, 3) : enabled() : t?.grp ? t.grp.members : t?.members?.map(m => m.provider) || [t?.provider || o.hit?.provider || o.expand?.provider];
    if ('send' in o) box.append(...who.slice(0, 3).map(p => face(p, 'listen', { size: who.length > 1 ? 20 : 26, key: p })));
    else box.append(...who.filter(Boolean).slice(0, 3).map(p => el('i', 'dot drop p-' + p)));
    return box;
  }
  // 换派给谁：Tab 轮着换，鼠标直接点
  function swap() {
    const box = el('span', 'pal-swap');
    for (const t of usable()) {
      const b = el('button', '', t in NAME ? '' : t === 'group' ? tr('群聊') : tr('对比')); b.type = 'button'; b.tabIndex = -1; b.title = t in NAME ? tr('委派给 {0}', NAME[t]) : targetName(t);
      b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', String(t === target));
      if (t in NAME) b.append(face(t, t === target ? 'listen' : 'idle', { size: 24, key: t }));
      b.onclick = e => { e.stopPropagation(); target = t; draw(); const i = rows.findIndex(r => 'send' in r.o); if (i >= 0) mark(i); input.focus() };
      box.append(b);
    }
    return box;
  }
  function draw() {
    const q = input.value, groups = q.trim() ? arrange(q, { threads: wide ? threads() : threads().filter(inLens), hits, commands: commands(), limit, next }) : [
      { name: tr('待你确认'), items: waiting().filter(inLens).slice(0, 3).map(thread => ({ thread })) },
      { name: tr('最近'), items: threads().filter(inLens).slice(0, 5).map(thread => ({ thread })) },
      { name: tr('常用'), items: commands().slice(0, 4).map(command => ({ command })) }
    ].filter(g => g.items.length);
    rows = []; list.replaceChildren();
    for (const g of groups) {
      const sec = el('div', 'pal-group'); sec.setAttribute('role', 'group'); sec.setAttribute('aria-label', g.name);
      sec.append(el('h3', '', g.name));
      for (const o of g.items) {
        const n = rows.length, row = el('div', 'pal-row'), main = el('span', 'pal-main');
        row.id = 'pal-' + n; row.setAttribute('role', 'option');
        let side = '';
        if (o.thread) { main.append(cleanTitle(o.thread.title), el('small', '', projectName(o.thread.project))); side = shortTime(o.thread.updatedAt) }
        else if (o.more) main.append(tr('显示更多'));
        else if (o.expand) main.append(tr('查看本会话其余 {0} 处匹配', o.expand.hits - 1));
        else if (o.hit) {
          main.append(cleanTitle(o.hit.title));
          const source = threads().find(t => t.id === o.hit.threadId) || o.hit;
          if (source.project != null) main.append(el('small', '', projectName(source.project)));
          main.append(el('small', '', String(o.hit.snippet || o.hit.text || '').replace(/\s+/g, ' ').slice(0, 90))); side = shortTime(o.hit.createdAt) }
        else if (o.command) { main.append(o.command.title); side = o.command.key || '' }
        else { row.classList.add('pal-send', 'p-' + target); main.append(target in NAME ? tr('委派给 {0}', targetName(target)) : tr('开始{0}', targetName(target)), el('small', '', o.send ? tr('在新会话中打开，确认后再发送') : tr('描述你的需求'))) }
        row.append(lead(o), main, 'send' in o ? swap() : el('span', 'pal-side', side));
        row.onpointermove = () => { if (at !== n) mark(n, false) };
        row.onclick = e => run(n, e.ctrlKey || e.metaKey);
        rows.push({ o, row }); sec.append(row);
      }
      list.append(sec);
    }
    if (rest) {
      const b = el('button', 'pal-rest', tr('其他 AI 也有 {0} 个相关会话，查看全部', rest)); b.type = 'button';
      b.onclick = () => { search(true); input.focus() };
      list.append(b);
    }
    if (!rows.length) list.append(el('p', 'pal-none', tr('未找到匹配的命令。')));
    mark(Math.min(at, Math.max(0, rows.length - 1)));
  }
  function mark(n, scroll = true) {
    at = n;
    rows.forEach((r, i) => r.row.setAttribute('aria-selected', String(i === n)));
    const r = rows[n];
    if (r) { input.setAttribute('aria-activedescendant', r.row.id); if (scroll) r.row.scrollIntoView({ block: 'nearest' }) } else input.removeAttribute('aria-activedescendant');
    tip.replaceChildren(...(r && 'send' in r.o ? [['Enter', tr('新建会话')], ['Ctrl+Enter', tr('立即发送')], ['Tab', tr('切换 AI')]] : [['↑↓', tr('选择#key')], ['Enter', tr('打开')], ['>', tr('只看命令')], ['@', tr('已委派')]]).map(([k, t]) => { const s = el('span'); s.append(el('kbd', '', k), ' ' + t); return s }));
  }
  function run(n, now) {
    const o = rows[n]?.o;
    if (!o) return;
    if ('send' in o && !o.send) return;
    if (o.more) {
      if (loading) return;
      at = n;
      if (o.load) page(next);
      else { limit += batch; draw() }
      return;
    }
    if (o.expand) {
      const query = input.value.trim(), version = asked, id = o.expand.threadId;
      api('/api/search?mine=1&thread=' + encodeURIComponent(id) + '&q=' + encodeURIComponent(query)).then(r => {
        if (version !== asked || !box.open) return;
        if (!r.results.length) throw new Error(tr('未找到结果'));
        // 展开前占两行，等结果时可能已选到后面的行。
        const i = rows.findIndex(r => r.o.expand === o.expand);
        if (i >= 0 && at > i) at += r.results.length - 2;
        hits = hits.map(h => h === o.expand ? { ...h, details: r.results } : h);
        draw();
      }).catch(() => {
        if (version === asked && rows[n]?.o === o) rows[n].row.querySelector('.pal-main').textContent = tr('未找到结果，请重试');
      });
      return;
    }
    box.close();
    if (o.thread) open(o.thread); else if (o.hit) open({ id: o.hit.threadId }, o.hit.ord);
    else if (o.command) o.command.run(); else startWith(target, o.send, now);
  }
  async function page(offset) {
    const n = asked, provider = !wide && scope();
    loading = true;
    try {
      const r = await api('/api/search?mine=1&q=' + encodeURIComponent(input.value.trim()) +
        (provider ? '&provider=' + encodeURIComponent(provider) : '') + (offset ? '&offset=' + offset : ''));
      if (n !== asked || !box.open) return;
      const keep = rows[at]?.o;
      if (offset) limit += batch; else rest = r.rest || 0;
      hits.push(...r.results); next = r.next; draw();
      const i = rows.findIndex(x => keep && (keep.send != null ? x.o.send != null : keep.thread ? x.o.thread === keep.thread : keep.command && x.o.command === keep.command));
      if (i >= 0) mark(i);
    } catch {
      if (n === asked && offset) {
        const more = rows.find(r => r.o.more);
        if (more) more.row.querySelector('.pal-main').textContent = tr('未找到结果，请重试');
      }
    } finally { if (n === asked) loading = false }
  }
  function search(all = false) {
    clearTimeout(timer); asked++; wide = all; loading = false;
    at = rest = 0; hits = []; limit = batch; next = null; draw();
    const q = input.value.trim();
    if (q.length < 2 || '>@'.includes(q[0])) return;
    if (all) page(); else timer = setTimeout(() => page(), 180);
  }
  input.oninput = () => search();
  box.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) mark((at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length) }
    else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) run(at, e.ctrlKey || e.metaKey) }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const all = usable(); if (!all.length) return;
      target = all[(all.indexOf(target) + (e.shiftKey ? all.length - 1 : 1)) % all.length];
      const i = rows.findIndex(r => 'send' in r.o); draw(); if (i >= 0) mark(i);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!e.repeat) box.close() }
  });
  box.onclick = e => { if (e.target === box) box.close() };
  return {
    show(text = '') {
      if (box.open || document.querySelector('dialog[open]')) return;
      input.placeholder = scope() ? tr('在 {0} 中搜索', NAME[scope()]) : placeholder;
      input.setAttribute('aria-label', input.placeholder);
      if (usable().includes(scope())) target = scope(); else if (!usable().includes(target)) target = usable()[0] || 'claude';
      input.value = text; box.showModal(); search(); input.focus();
    }
  };
}
