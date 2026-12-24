import { markdown } from '/md.js';
const $ = id => document.getElementById(id);
const NAME = { claude: 'Claude', codex: 'GPT', antigravity: 'Gemini', user: '你', peer: '别的会话', system: '系统' };
const FROM = { app: '', ask_gpt: '派活', ask_gemini: '派活', scheduled: '定时', subagent: '子 agent', hub: '总管' };
// 工具名换成人话；没列到的保留原名
const TOOL = { Bash: '运行命令', PowerShell: '运行命令', CommandExecution: '运行命令', run_command: '运行命令', Read: '读文件', view_file: '读文件', Edit: '改文件', Write: '写文件', FileChange: '改文件', write_to_file: '写文件', replace_file_content: '改文件', Grep: '搜索', Glob: '找文件', grep_search: '搜索', list_dir: '看目录', WebSearch: '搜网页', WebFetch: '读网页', ImageView: '看图片', Agent: '派子 agent', ToolSearch: '找工具', SendUserFile: '发文件' };
const tool = n => TOOL[n] || (n || '工具').replace(/^mcp__(.+?)__/, (_, s) => (/^[0-9a-f-]{36}$/.test(s) ? '' : s.replace(/^plugin_/, '') + '：'));
const S = { threads: [], cur: null, thread: null, items: [], older: false, newer: false, filter: '', q: '', busy: false, token: 0 };
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n };

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-ai-hub': '1' }, body: JSON.stringify(body) } : undefined);
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.json();
}
const time = ms => {
  if (!ms) return ''; const d = new Date(ms), now = new Date(), hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  return (d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年') + `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};

/* ---- 左栏 ---- */
function row(t, sub, onclick) {
  const b = el('button', 'row'); b.type = 'button'; b.dataset.id = t.id; if (t.id === S.cur) b.setAttribute('aria-current', 'true');
  const name = el('b'); name.append(el('span', 'dot p-' + t.provider), t.title || '未命名'); b.append(name);
  const s = el('small'); s.append(...sub); b.append(s); b.onclick = onclick; return b;
}
function renderList() {
  const list = $('list'), top = list.scrollTop; list.replaceChildren();
  if (S.results) {
    const rs = S.results.filter(r => !S.filter || r.provider === S.filter);
    list.append(el('h2', '', rs.length ? `找到 ${rs.length}${S.results.length >= 50 ? '+' : ''} 条` : '没有找到'));
    for (const r of rs) list.append(row({ id: r.threadId, title: r.title, provider: r.provider }, [`${NAME[r.author] || r.author}：`, r.snippet], () => open(r.threadId, r.ord)));
    return;
  }
  const groups = new Map(), shown = S.threads.filter(t => !S.filter || t.provider === S.filter);
  for (const t of shown) { const k = t.pinned ? '置顶' : t.project || '没有项目'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t) }
  const keys = [...groups.keys()].sort((a, b) => (b === '置顶') - (a === '置顶'));
  for (const k of keys) {
    list.append(el('h2', '', k));
    for (const t of groups.get(k)) list.append(row(t, [[NAME[t.provider] || t.provider, FROM[t.origin], t.archived && '已归档', time(t.updatedAt)].filter(Boolean).join(' · ')], () => open(t.id)));
  }
  if (!shown.length) list.append(el('p', 'note', S.scanning ? '正在读取会话…' : '没有会话。'));
  list.scrollTop = top;
}
function renderFilters() {
  const f = $('filters'); f.replaceChildren();
  for (const [k, n] of [['', '全部'], ['claude', 'Claude'], ['codex', 'GPT'], ['antigravity', 'Gemini']]) {
    const b = el('button', '', n); b.type = 'button'; b.setAttribute('aria-pressed', String(S.filter === k)); b.onclick = () => { S.filter = k; renderFilters(); renderList() }; f.append(b);
  }
}
async function loadThreads() { S.threads = (await api('/api/threads?all=' + ($('all').checked ? 1 : 0))).threads; renderList() }

/* ---- 对话 ---- */
function toolNode(i) {
  const d = el('details'), bad = /error|fail/i.test(i.toolStatus || ''), s = el('summary', bad ? 'bad' : '', (i.kind === 'thinking' ? '思考' : tool(i.toolName)) + (bad ? '（出错）' : ''));
  d.append(s);
  d.ontoggle = () => {
    if (!d.open || d.dataset.done) return; d.dataset.done = 1;
    const fill = x => { d.querySelectorAll('pre').forEach(p => p.remove()); for (const v of i.kind === 'thinking' ? [x.text] : [x.toolInput, x.toolOutput]) if (v) d.append(el('pre', '', v)) };
    fill(i);
    if (i.truncated) {
      const b = el('button', '', '看全文'); b.type = 'button'; d.append(b);
      b.onclick = async () => { b.disabled = true; try { fill(await api(`/api/items/${i.id}/full`)); b.remove() } catch (e) { b.textContent = e.status === 410 ? '原文件已经不在，看不到全文' : '没取到，点这里重试'; b.disabled = e.status === 410 } };
    }
  };
  return d;
}
function renderItems() {
  const box = document.createDocumentFragment(); let group = null, prev = null;
  if (S.older) { const b = el('button', '', '更早的内容'); b.type = 'button'; b.onclick = () => more('older'); box.append(b) }
  for (const i of S.items) {
    if (i.kind === 'tool' || i.kind === 'thinking') {
      if (!group) { group = el('details', 'act'); group.append(el('summary')); group.names = []; group.dataset.ord = i.ord; box.append(group) }
      group.names.push(i.kind === 'thinking' ? '思考' : tool(i.toolName)); group.append(toolNode(i));
      const c = new Map(); for (const n of group.names) c.set(n, (c.get(n) || 0) + 1);
      group.firstChild.textContent = [...c].map(([n, k]) => k > 1 ? `${n} ×${k}` : n).join('、'); continue;
    }
    group = null;
    if (i.kind === 'message') {
      const m = el('article', `msg ${i.author} p-${i.author}`); m.dataset.ord = i.ord;
      if (prev !== i.author || i.author === 'user') { const w = el('div', 'who'); w.append(el('b', '', NAME[i.author] || i.author), ' ' + time(i.createdAt)); m.append(w) }
      const b = el('div', 'body'); b.append(markdown((i.text || '').replace(/^<USER_REQUEST>\n?|\n?<\/USER_REQUEST>[\s\S]*$/g, ''))); m.append(b); box.append(m); prev = i.author;
    } else {
      const d = el('details', 'act'); d.dataset.ord = i.ord; d.append(el('summary', '', i.kind === 'unknown' ? '不认识的记录：' + i.text : '系统提示'));
      if (i.kind !== 'unknown') d.append(el('pre', '', i.text || '')); box.append(d); prev = null;
    }
  }
  if (S.newer) { const b = el('button', '', '更新的内容'); b.type = 'button'; b.onclick = () => more('newer'); box.append(b) }
  if (!S.items.length) box.append(el('p', 'empty', '这个会话没有内容。'));
  $('msgs').replaceChildren(box);
}
function renderHead() {
  const t = S.thread; $('head').hidden = !t; if (!t) return;
  $('title').textContent = t.title || '未命名'; $('title').title = t.title || ''; document.title = (t.title || '未命名') + ' · AI 总管';
  $('meta').textContent = [NAME[t.provider], FROM[t.origin], t.project].filter(Boolean).join(' · ');
  $('pin').textContent = t.pinned ? '取消置顶' : '置顶'; $('archive').textContent = t.archived ? '取消归档' : '归档';
}
const atEnd = () => { const m = $('msgs'); return m.scrollHeight - m.scrollTop - m.clientHeight < 120 };
async function open(id, ord) {
  const token = ++S.token; S.cur = id; document.body.classList.add('reading'); renderList(); $('latest').hidden = true;
  try {
    const r = await api(`/api/threads/${id}/items?limit=100${ord != null ? '&around=' + ord : ''}`); if (token !== S.token) return; // 期间又点了别的会话
    Object.assign(S, { thread: r.thread, items: r.items, older: r.hasOlder, newer: r.hasNewer }); renderHead(); renderItems();
    const m = $('msgs'), hit = ord != null && m.querySelector(`[data-ord="${ord}"]`);
    if (hit) { hit.classList.add('hit'); hit.scrollIntoView({ block: 'center' }) } else m.scrollTop = m.scrollHeight;
  } catch { if (token === S.token) { S.thread = null; renderHead(); $('msgs').replaceChildren(el('p', 'empty', '没读到这个会话，再点一次试试。')) } }
}
async function more(dir) {
  if (S.busy || !S.items.length) return; S.busy = true; const token = S.token, m = $('msgs');
  try {
    const r = await api(`/api/threads/${S.cur}/items?limit=100&${dir === 'older' ? 'before=' + S.items[0].ord : 'after=' + S.items.at(-1).ord}`); if (token !== S.token) return;
    const h = m.scrollHeight, y = m.scrollTop;
    if (dir === 'older') { S.items = [...r.items, ...S.items]; S.older = r.hasOlder } else { S.items.push(...r.items); S.newer = r.hasNewer }
    renderItems(); m.scrollTop = dir === 'older' ? y + m.scrollHeight - h : y;
  } finally { S.busy = false }
}
// 正在看的会话有新内容：在底部就跟着走，往上翻着就只提示
async function refresh() {
  if (!S.cur || S.newer) { if (S.newer) $('latest').hidden = false; return }
  const token = S.token, end = atEnd(), y = $('msgs').scrollTop, opened = $('msgs').querySelector('details[open]');
  const from = S.items.length ? S.items[Math.max(0, S.items.length - 60)].ord - 1 : -1; // 最近几条的工具结果可能刚补上，一起重取
  const r = await api(`/api/threads/${S.cur}/items?limit=300&after=${from}`); if (token !== S.token) return;
  const before = S.items.at(-1)?.ord ?? -1, grew = r.items.some(i => i.ord > before);
  S.items = [...S.items.filter(i => i.ord <= from), ...r.items]; S.newer = r.hasNewer; S.thread = r.thread; renderHead();
  if (!grew && opened) return; // 用户正展开着工具记录，没有新内容就不重画
  renderItems(); if (end && !opened) $('msgs').scrollTop = $('msgs').scrollHeight; else { $('msgs').scrollTop = y; if (grew) $('latest').hidden = false }
}

/* ---- 状态和额度 ---- */
async function renderStatus() {
  try {
    const [s, q] = await Promise.all([api('/api/state'), api('/api/quotas')]); S.scanning = s.scanning; const f = $('status'); f.replaceChildren();
    const line = (a, b, bad) => { const d = el('div', bad ? 'bad' : ''); d.append(el('span', '', a), el('span', '', b)); f.append(d) };
    if (s.scanning) line('正在读取会话', `${s.filesDone} / ${s.filesTotal}`);
    const errors = s.sources.reduce((n, x) => n + (x.errors || 0), 0), unknown = s.sources.reduce((n, x) => n + (x.unknown || 0), 0);
    if (errors) line('读取出错', errors + ' 处', true); if (unknown) line('不认识的记录', unknown + ' 条', true);
    for (const x of q.quotas) if (!x.resetsAt || x.resetsAt > Date.now()) line(`${NAME[x.provider] || x.provider} ${x.pool.endsWith('300m') ? '5 小时' : x.pool.endsWith('10080m') ? '每周' : x.pool} 已用`, `${Math.round(x.usedPct)}%`, x.usedPct >= 80);
    if (!f.children.length) line('已是最新', '');
  } catch { $('status').textContent = '后台没有响应，确认它还开着。' }
}

/* ---- 事件 ---- */
const later = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a).catch?.(() => { }), ms) } };
const lazyThreads = later(loadThreads, 800), lazyRefresh = later(refresh, 250), lazyStatus = later(renderStatus, 500);
function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('thread.updated', e => { lazyThreads(); lazyStatus(); if (JSON.parse(e.data).threadId === S.cur) lazyRefresh() });
  es.addEventListener('progress', () => { lazyStatus(); lazyThreads() });
  es.addEventListener('resync', () => { lazyThreads(); lazyStatus(); lazyRefresh() });
  es.onerror = () => lazyStatus();
}
async function patch(body) { try { S.thread = await api('/api/threads/' + S.cur, body).then(r => r.thread ?? r); renderHead(); await loadThreads() } catch { alert('没保存成功，再试一次。') } }

$('pin').onclick = () => patch({ pinned: !S.thread.pinned });
$('archive').onclick = () => patch({ archived: !S.thread.archived });
$('rename').onclick = () => { const t = prompt('新名字（只改总管里的显示，不改原会话）', S.thread.title || ''); if (t?.trim()) patch({ title: t.trim() }) };
$('back').onclick = () => document.body.classList.remove('reading');
$('latest').onclick = () => open(S.cur);
$('all').onchange = () => loadThreads();
$('q').oninput = later(async () => {
  const q = $('q').value.trim(); S.q = q; if (q.length < 2) { S.results = null; return renderList() }
  const r = await api('/api/search?q=' + encodeURIComponent(q)); if (q === S.q) { S.results = r.results; renderList() }
}, 200);
const theme = t => { document.documentElement.dataset.theme = t; $('theme').textContent = t === 'dark' ? '浅色' : '深色'; try { localStorage.theme = t } catch { } };
$('theme').onclick = () => theme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
theme((() => { try { return localStorage.theme } catch { } })() || 'dark');
renderFilters(); renderStatus(); connect();
loadThreads().catch(() => { $('list').replaceChildren(el('p', 'note', '后台没有响应，确认它还开着。')) });
