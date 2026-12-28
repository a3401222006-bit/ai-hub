import { lang } from './i18n.js';
import { popup, closeMenu } from '/menu.js';
import { mergedPrefs, projectOrder, reorder, rangeIds, groupSections, moveThread, deleteSection, restoreSection, shiftSection, projectRows, visibleThread, changeProject } from '/sidebar.js';
import { projectName as originalName, legacyProjectName, setProjectNames, flowProjects, flowSections, flowHighlights, foldedGroups, flowGroups, hiddenSteps, noticeDelay } from '/ui.js';
import { otherTool, states, canStop, clean, decodeDrafts, mergeDraft, mergeRunning, afterSend, recent, canResume, rowIndex } from '/ui.js';
import { relativeTime, speechText, quoteText, undoMatch } from '/ui.js';
import { NAME, PROVIDERS, BUILTINS, updateRoster, canRead } from '/roster.js';
import { settings, initSettings, roleConfig, roleTitles, styles, visibleRole } from '/settings.js';
import { comparePage } from '/compare.js';
import { markdown, copyButton, codeBlock, closesFence } from '/md.js';
import { drawQuota, reading as quotaReading, meterOf, spent } from '/quota.js';
import { usagePage } from '/usage.js';
import { sidePanel } from '/panel.js';
import { filename } from '/filename.js';
import * as steps from '/steps.js';
import { face, setMood, setArt } from '/faces.js';
import { GOOD_AT, initComposer } from '/composer.js';
import { dateBucket, dateLabels, groupMode, cleanTitle, shortTime } from '/titles.js';
import { decisionsFeature, firstSentence, parseCarriedBlock } from '/decisions.js';
import { boardPage } from '/board.js';
import { schedulesFeature } from '/schedules.js';
import { memoryPage } from '/memory.js';
import { commandPalette } from '/palette.js';
import { arrivals } from '/arrivals.js';
import * as desktop from '/desktop.js';
import { devicesUi } from '/devices.js';
import { hostsUi } from '/hosts.js';
const $ = id => document.getElementById(id);
const JEV = { pass: 'Jev 放行', check: 'Jev 要人看', fail: 'Jev 判没交出结果', none: 'Jev 没跑' };
const FROM = { review: '复核', app: '', ask_gpt: '派活', ask_gemini: '派活', scheduled: '定时', subagent: '子 agent', hub: '总管' };
const FORCEABLE = new Set(['no_snapshot', 'recently_active', 'desktop_session', 'changed_since']);
const FILE_ST = { A: '新增', M: '修改', D: '删除' };
const stripReq = s => (s || '').replace(/^<USER_REQUEST>\n?(?:\/plan )?|\n?<\/USER_REQUEST>[\s\S]*$/g, '');
const cachedMembers = readLocal('members').split(',');
const S = {
  members: PROVIDERS.filter(p => cachedMembers.includes(p)),
  threads: [], cur: null, thread: null, items: [], older: false, newer: false,
  filter: '', busy: false, token: 0,
  newChat: false, newProvider: '', newCwd: readLocal('cwd'),
  options: null, optErr: '', run: null, running: new Set(), drafts: new Map(), inflight: new Set(), pending: [], hold: null,
  flowView: '', flowId: null, flow: null, flows: null, flowExpanded: new Set(), fromFlow: null
};
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n };
function readLocal(key) {
  try { return localStorage.getItem('hub:' + key) || '' } catch { return '' }
}
function storeLocal(key, value) {
  try { localStorage.setItem('hub:' + key, value) } catch { }
}
const disk = new Map(), dirty = new Set(), lost = new Map();
const written = new Map(); // 本窗口最后读到或写下的那份；盘上和它不一样，就是别的窗口写的
// 每次发送单独留一份原文，成功才清。窗口开着就一直占着自己的锁，别的窗口靠它分清「还在发」和「窗口已经没了」。
const WIN = crypto.randomUUID();
let sendCount = 0;
navigator.locks?.request('hub-win:' + WIN, () => new Promise(() => { }));
function removeLocal(key) {
  try { localStorage.removeItem('hub:' + key) } catch { }
}
function loadDrafts() {
  try {
    for (const [key, d] of decodeDrafts(readLocal('drafts'))) {
      if (!readLocal('draft:' + key)) localStorage.setItem('hub:draft:' + key, JSON.stringify({ ...d, savedAt: 0 }));
    }
    removeLocal('drafts');
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith('hub:draft:')) continue;
      const key = name.slice(10), raw = readLocal('draft:' + key);
      try {
        const d = clean(key, JSON.parse(raw));
        if (d) { disk.set(key, raw); written.set(key, raw); S.drafts.set(key, d) }
      } catch { }
    }
    S.drafts = new Map(recent(S.drafts));
    for (const [key, raw] of disk) {
      if (!S.drafts.has(key) && readLocal('draft:' + key) === raw) removeLocal('draft:' + key);
    }
  } catch { }
}
loadDrafts();
async function findLost() {
  const held = new Set((await navigator.locks?.query())?.held.map(l => l.name));
  for (const name of Object.keys(localStorage)) {
    if (!name.startsWith('hub:sending:')) continue;
    const [key, sender = ''] = name.slice(12).split(':');
    if (held.has('hub-win:' + sender.split('#')[0])) continue;
    try {
      const d = clean(key, JSON.parse(localStorage[name]));
      if (d) lost.set(key, [...lost.get(key) || [], { ...d, name: name.slice(4) }]);
    } catch { }
  }
  if (lost.has(draftKey())) { saveDraft(); restoreDraft() }
}
S.newGroup = S.drafts.get('__new__')?.group;
const reviewEl = el('div');
const liveEl = el('div'), pendEl = el('div'), runFootEl = el('div'); liveEl.id = 'live'; pendEl.id = 'pending'; runFootEl.id = 'run-foot';
// 按 key 复用节点：sig 没变就原样留着（选中、展开、滚动都不受影响），变了才更新或重建。parent 里只放这里管的节点。
function reconcile(parent, entries, cache) {
  const keep = new Set(); let ref = parent.firstChild;
  for (const e of entries) {
    let c = cache.get(e.key);
    if (c && c.sig === e.sig) { /* 不动 */ }
    else if (c && e.update && c.struct === e.struct) { e.update(c); c.sig = e.sig }
    else {
      const rec = e.make(c); rec.sig = e.sig; rec.struct = e.struct;
      if (c?.node.parentNode === parent) { if (c.node === ref) ref = rec.node; c.node.replaceWith(rec.node) }
      cache.set(e.key, c = rec);
    }
    keep.add(e.key);
    if (c.node === ref) ref = ref.nextSibling; else parent.insertBefore(c.node, ref);
  }
  while (ref) { const n = ref.nextSibling; ref.remove(); ref = n }
  for (const k of cache.keys()) if (!keep.has(k)) cache.delete(k);
}
// 每个会话一块已经画好的对话（最多留 10 个），切回来先用它，再拿新数据原地更新
const views = new Map();
const newView = () => ({ box: el('div', 'items'), cache: new Map() });
let view = newView();
const mount = () => { const m = $('msgs'); if (m.firstChild !== view.box || m.lastChild !== reviewEl) m.replaceChildren(view.box, liveEl, pendEl, runFootEl, reviewEl) };
function saveView() {
  if (!S.cur || S.newChat) return;
  views.delete(S.cur);
  if (S.newer || !S.thread || !S.items.length) return;
  view.box.querySelector('.hit')?.classList.remove('hit');
  views.set(S.cur, { view, thread: S.thread, items: S.items, older: S.older, y: $('msgs').scrollTop, end: atEnd() });
  if (views.size > 10) views.delete(views.keys().next().value);
}

let lastPresence = -Infinity;
function presence() {
  const now = performance.now();
  if (now - lastPresence < 30000) return;
  lastPresence = now;
  api('/api/presence', {}, 'POST').catch(() => {});
}
for (const name of ['keydown', 'click', 'scroll']) document.addEventListener(name, presence, { capture: true, passive: true });
window.addEventListener('focus', presence);
if (document.hasFocus()) presence();

async function api(path, body, method = body !== undefined ? 'PATCH' : 'GET') {
  const opts = method === 'GET' ? { headers: { 'x-ai-hub': '1' } } : { method, headers: { 'x-ai-hub': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) };
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.message || 'HTTP ' + r.status), { status: r.status, error: data.error, files: data.files, unsent: data.unsent, given: data.given, data });
  return data;
}
async function withForce(fn, lost) {
  try { return await fn(false) }
  catch (e) {
    if (e.status === 409 && FORCEABLE.has(e.error)) {
      if (e.unsent?.length) lost?.(e.unsent); // 重试只带这一句，别的窗口排的话先还回来
      const files = Array.isArray(e.files) && e.files.length ? '\n\n' + e.files.map(f => typeof f === 'string' ? f : f.path || '').filter(Boolean).join('\n') : '';
      if (confirm((e.message || '确定继续？') + files)) return await fn(true);
      return null;
    }
    throw e;
  }
}
const time = ms => {
  if (!ms) return ''; const d = new Date(ms), now = new Date(), hm = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  if (lang !== 'zh-CN') return d.toLocaleString(lang, { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年') + `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};
const setErr = msg => { const n = $('err'); n.hidden = !msg; n.textContent = msg || '' };

/* ---- 左栏 ---- */
function row(t, sub, onclick, hide = []) {
  const b = el('button', 'row p-' + t.provider), title = cleanTitle(t.title);
  b.type = 'button'; b.dataset.id = t.id;
  b.title = [title, [NAME[t.provider], projectName(t.project), time(t.updatedAt)].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  const name = el('b'), dot = el('span', 'live-dot'), more = el('span', 'row-more');
  dot.setAttribute('role', 'img'); more.setAttribute('aria-hidden', 'true'); more.dataset.icon = 'dots';
  const mark = el('span', 'row-faces');
  for (const p of providersOf(t).slice(0, 2)) mark.append(face(p, 'idle', { size: 20 }));
  name.append(mark, el('span', 'vh', t.grp ? '群聊，' : ''), el('span', 'vh', NAME[t.provider] ? NAME[t.provider] + '，' : ''),
    el('span', 't-name', title), dot, el('span', 'r-time', shortTime(t.updatedAt)), more);
  b.append(name);
  if (hide.includes('time')) b.querySelector('.r-time').remove();
  if (!hide.includes('tags') && t.tags?.length) b.append(el('span', 'tags', t.tags.map(tag => '#' + tag).join(' ')));
  const text = sub.filter(Boolean);
  if (text.length) { const s = el('small'); s.append(...text); b.append(s) }
  b.setAttribute('aria-haspopup', 'menu');
  b.onclick = e => {
    if (e.target.closest('.row-more')) return rowMenuAt(b, e.clientX, e.clientY);
    if (b.closest('#list') && (picked.size || e.ctrlKey || e.metaKey || e.shiftKey)) {
      e.stopPropagation(); return toggleRow(t.id, e.shiftKey);
    }
    onclick();
  };
  updateRow(b); return b;
}
const stateLabels = { running: '正在运行', needs_you: '要你定', error: '出了错', done: '还没看' };
// 手动标的未读只存在本机，打开那条会话就清
let unread = new Set();
try { unread = new Set(JSON.parse(readLocal('unread')) || []) } catch { }
function setUnread(id, on) {
  if (unread.has(id) === on) return;
  if (on) unread.add(id); else unread.delete(id);
  storeLocal('unread', JSON.stringify([...unread]));
  updateMarks();
}
const currentMarks = () => states([...itemsToRead, ...[...unread].map(threadId => ({ threadId, kind: 'done' }))], [...S.running, ...comparisons.filter(c => c.running).map(c => c.id)]);
let comparisons = [], marks = new Map();
function updateRow(row) {
  const id = row.dataset.id, kind = marks.get(id) || '';
  if ((row.dataset.state || '') === kind) return;
  row.dataset.state = kind;
  row.classList.toggle('running', kind === 'running');
  const dot = row.querySelector('.live-dot');
  dot.title = stateLabels[kind] || '';
  dot.setAttribute('aria-label', dot.title);
  dot.textContent = { needs_you: '!', error: '×' }[kind] || '';
}
function updateMarks() {
  const next = currentMarks();
  const previous = marks;
  marks = next; renderList(); renderRail(); lensMarks();
  for (const { node } of listCache.values()) {
    const id = node.dataset.id;
    if (id && previous.get(id) !== next.get(id)) updateRow(node);
  }
}
function setRunning(id, on) {
  runningChanges?.set(id, on);
  if (S.running.has(id) === on) return;
  if (on) S.running.add(id); else S.running.delete(id);
  marks = currentMarks();
  updateBusy(); renderList(); renderRail(); lensMarks();
  const row = listCache.get('r:' + id)?.node;
  if (row) updateRow(row);
}
// 列表顶上一句话：几个在跑、几个等你，点了去状态台
function updateBusy() {
  const running = S.running.size, waiting = itemsToRead.filter(i => i.kind !== 'done').length, go = $('busy-go');
  $('stop-all').hidden = !running;
  $('busy-line').hidden = !running && !waiting;
  const dot = el('i'); dot.hidden = !running;
  go.replaceChildren(dot, el('span', '', [running && `${running} 个在跑`, waiting && `${waiting} 个等你`].filter(Boolean).join(' · ')));
  board.updateButton({ waiting: itemsToRead.length, running });
}
// 左栏收起来时，只露最要紧的三个
function renderRail() {
  const order = ['needs_you', 'error', 'running'], known = new Map([...S.threads || [], ...comparisons].map(t => [t.id, t]));
  const list = [...marks].filter(([id, kind]) => order.includes(kind) && known.has(id)).sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1])).slice(0, 3);
  $('rail-live').replaceChildren(...list.map(([id, kind]) => {
    const t = known.get(id), b = el('button', 'rail-item p-' + (t.provider || 'jev'));
    b.type = 'button'; b.dataset.state = kind; b.title = cleanTitle(t.title) + '（' + stateLabels[kind] + '）'; b.setAttribute('aria-label', b.title);
    b.append(el('span', 'dot drop p-' + (t.provider || 'jev')), el('i', '', { needs_you: '!', error: '×' }[kind] || ''));
    b.onclick = () => t.members ? compare.show(id) : open(id);
    return b;
  }));
}

const expandedProjects = new Set(), rawFolds = foldedGroups(readLocal('foldedRaw'));
let onlyProject = null;
const prefsFor = key => {
  const projects = settings.sidebar?.projects || {};
  return Object.hasOwn(projects, key) ? projects[key] : {};
};
const projectName = key => prefsFor(key || '').name || originalName(key);
const important = id => id === (S.cur || compare.id) || ['running', 'needs_you', 'error'].includes(marks.get(id));
const listCache = new Map(), folded = foldedGroups(readLocal('folded'));
// 旧版按中文标题存折叠状态。
const oldDates = { 今天: 'today', '近 7 天': 'week', '近 30 天': 'month', 更早: 'older' }; // 不翻
const dates = new Set([...foldedGroups(readLocal('foldedDates') || '["month","older"]')].map(k => oldDates[k] || k));
if (folded.delete('置顶')) folded.add('pinned'); // 不翻
const mode = () => groupMode(S.filter, readLocal('groupBy:' + S.filter));
$('group-by').onclick = () => {
  storeLocal('groupBy:' + S.filter, mode() === 'time' ? 'project' : 'time'); renderList();
};
let sidebarSnapshot = '';
function syncSidebar() {
  const value = JSON.stringify(settings.sidebar);
  if (value === sidebarSnapshot) return;
  sidebarSnapshot = value;
  filterNow(); renderList();
  if (S.thread && !S.newChat) {
    $('meta').textContent = projectName(S.thread.project);
    $('meta').title = [NAME[S.thread.provider], FROM[S.thread.origin], projectName(S.thread.project)].filter(Boolean).join(' · ');
  }
  if (S.loaded || listVersion) loadThreads().catch(lazyThreads);
}
function editProject(key, change) {
  const focused = document.activeElement;
  saveSetting({ sidebarChange: sidebar => changeProject(sidebar, key, change), failed: () => notify('没保存成功，已恢复原值。') });
  if (!focused.isConnected) listCache.get('p:' + key)?.node.querySelector('[data-icon=filter]')?.focus({ preventScroll: true });
}
async function newInProject(key) {
  if (!S.options) await loadOptions();
  const folders = S.options?.folders?.filter(f => f.name === key) || [];
  const token = S.token;
  await newFromSide(S.filter || (/^g-p-[0-9a-f]+$/i.test(key) ? 'codex' : '')); // ChatGPT 的项目说明只有 GPT 会读
  if (!S.newChat || S.token !== token + 1) return;
  if (document.body.classList.contains('side-over')) showSide(false);
  $('cwd').value = folders.length === 1 ? folders[0].cwd : '';
  $('cwd').oninput();
  if (folders.length !== 1) {
    setErr('没法确定文件夹，请先选一下。');
    $('folder-pop').showPopover({ source: $('folder-btn') }); $('cwd').focus();
  }
}
const sections = () => settings.sidebar?.sections || [];
const sectionFolds = foldedGroups(readLocal('foldedSections'));
function editSections(sidebarChange) {
  saveSetting({ sidebarChange, failed: () => notify('没保存成功，已恢复原值。') });
}
function moveTo(id, target) {
  if (sections().find(s => s.id === target)?.threads.length >= 1000) return notify('这个分区已满，最多放 1000 条。');
  editSections(sidebar => moveThread(sidebar, id, target));
}
let sectionInput;
function nameSection(section, thread) {
  if (!section && sections().length >= 30) return notify('最多建 30 个分区。');
  document.body.classList.remove('reading'); showSide(true);
  const head = section ? listCache.get(section.id)?.node : el('h2', 'project-head');
  if (!head) return;
  if (!section) { sectionInput = head; renderList() }
  const field = el('input');
  field.maxLength = 40; field.placeholder = '分区名'; field.value = section?.name || '';
  field.setAttribute('aria-label', '分区名');
  head.classList.add('editing'); head.append(field);
  const done = field.onblur = () => {
    field.onblur = null; field.remove(); head.classList.remove('editing');
    if (!section) { sectionInput = null; head.remove(); listCache.delete('new-section') }
  };
  field.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing || !['Escape', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    const name = field.value.trim();
    done();
    if (e.key === 'Escape' || !name) return;
    const id = section?.id || 's_' + [...crypto.getRandomValues(new Uint8Array(4))].map(n => n.toString(16).padStart(2, '0')).join('');
    editSections(sidebar => {
      if (section) return { ...sidebar, sections: sidebar.sections.map(s => s.id === id ? { ...s, name } : s) };
      const next = restoreSection(sidebar, { id, name, threads: [] }, sidebar.sections.length);
      return thread && next !== sidebar ? [thread].flat().reduce((s, tid) => moveThread(s, tid, id), next) : next;
    });
    listCache.get(id)?.node.scrollIntoView({ block: 'nearest' });
  };
  field.focus(); field.select(); field.scrollIntoView({ block: 'nearest' });
}
function projectButtons(node, key, title, section) {
  node.className = 'project-head';
  const add = (icon, label, run) => {
    const b = el('button', 'ico');
    b.type = 'button'; b.dataset.icon = icon; b.title = label; b.setAttribute('aria-label', label);
    b.onclick = run; node.append(b); return b;
  };
  const trigger = add('dots', title + ' 的菜单', () => groupMenu(trigger, key, section, headers.get(node.dataset.group)));
  trigger.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.stopPropagation(); e.preventDefault(); trigger.click() }
  };
  trigger.setAttribute('aria-haspopup', 'menu');
  if (!section && key !== null && key) add('plus', '在这个项目里开新会话', () => newInProject(key));
  node.oncontextmenu = e => { e.preventDefault(); groupMenu(trigger, key, section, headers.get(node.dataset.group), e) };
}
function renameProject(trigger, key) {
  const head = trigger.parentNode, field = el('input'), hint = el('span', '', '只改这里的显示，不动文件夹');
  field.value = projectName(key); field.setAttribute('aria-label', hint.textContent);
  head.classList.add('editing'); head.append(field, hint);
  const finish = () => { field.remove(); hint.remove(); head.classList.remove('editing'); trigger.focus() };
  field.onkeydown = e => {
    if (e.isComposing) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); finish() }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const name = field.value.trim();
    if ([...name].length > 40) return notify('名字最多 40 个字。');
    finish(); editProject(key, p => { if (name) p.name = name; else delete p.name });
  };
  field.onblur = () => { field.remove(); hint.remove(); head.classList.remove('editing') };
  field.focus(); field.select();
}
const viewPrefs = () => settings.sidebar?.view || {};
let special = '', tagsAvailable = [], projectKeys = [], showEvery = false;
const picked = new Set(), headers = new Map();
let anchor;
function setView(values) {
  editSections(sidebar => {
    const next = { ...sidebar }, view = { ...sidebar.view, ...values };
    for (const k of Object.keys(view)) if (!view[k] || view[k] === 'updated' || Array.isArray(view[k]) && !view[k].length) delete view[k];
    if (Object.keys(view).length) next.view = view; else delete next.view;
    return next;
  });
}
function resetList(reset) {
  if (reset) {
    removeLocal('groupBy:' + S.filter);
    editSections(({ view, ...rest }) => rest);
  } else {
    S.filter = ''; onlyProject = null;
    for (const bucket of [rawFolds, dates, folded, sectionFolds]) bucket.clear();
    setView({ within: 0 });
  }
  S.tag = ''; special = ''; showEvery = !reset; renderFilters(); loadThreads();
}
function switchList(value) {
  special = value; S.filter = S.tag = ''; onlyProject = null;
  selectRows([]); renderFilters(); loadThreads();
}
function displayOptions(key) {
  const local = key !== undefined, p = local ? prefsFor(key) : viewPrefs();
  const save = values => local ? editProject(key, x => Object.assign(x, values)) : setView(values);
  const choices = (label, field, pairs) => {
    const current = p[field] || pairs[0][0];
    return [label, pairs.map(([v, text]) => [text, () => save({ [field]: v }), v === current ? '✓' : '']), pairs.find(([v]) => v === current)[1]];
  };
  const hide = p.hide || [];
  const parts = [['time', '时间'], ['tags', '标签']].map(([k, label]) => [
    (local ? '显示' : '') + label, () => save({ hide: hide.includes(k) ? hide.filter(x => x !== k) : [...hide, k] }), hide.includes(k) ? '' : '✓'
  ]);
  if (!local) parts.push(['定时会话', () => save({ scheduled: !p.scheduled }), p.scheduled ? '✓' : '']);
  return [
    choices('排序方式', 'sort', [['updated','最近更新'],['created','创建时间'],['name','名称']]),
    choices('最近活动', 'within', [[0,'全部时间'],[1,'今天'],[7,'近 7 天'],[30,'近 30 天']]),
    ...local ? [...parts, ['和列表一样', () => editProject(key, x => {
      delete x.sort; delete x.within; delete x.hide; delete x.archived;
    })]] : [['显示', parts]]
  ];
}
$('filter-btn').onclick = () => {
  const modes = [['project','项目'],['time','时间']];
  popup($('filter-btn'), [
    ['分组依据', modes.map(([k, text]) => [text, () => { storeLocal('groupBy:' + S.filter, k); renderList() }, mode() === k ? '✓' : '']), modes.find(([k]) => k === mode())[1]],
    ...displayOptions(),
    ...tagsAvailable.length ? [['标签', ['', ...tagsAvailable].map(tag => [tag || '全部', () => { S.tag = tag; filterNow(); renderList() }, S.tag === tag ? '✓' : '']), S.tag || '全部']] : [],
    null, ['新建分区', () => nameSection()], null,
    ['恢复默认', () => resetList(true), '', !S.tag && !Object.keys(viewPrefs()).length && mode() === groupMode(S.filter, '')],
    ['查看全部', () => resetList(false)], ['查看已归档', () => switchList('archive')], ['最近删除', () => switchList('trash')],
    ...special === 'trash' ? [['全部恢复', () => batch(S.threads.map(t => t.id), 'restore'), '', !S.threads.length]] : []
  ]);
};
function placeProject(key, target, after) {
  editSections(sidebar => reorder(sidebar, projectOrder(sidebar, [...new Set([...S.threads.map(t => t.project || ''), ...projectKeys])]), key, target, after));
}
function groupMenu(trigger, key, section, record, e) {
  const { ids, rows } = record;
  const entries = [], project = !section && key !== null;
  const targets = rows.filter(t => !t.members && !t.archived && inLens(t)).map(t => t.id);
  if (section) {
    const i = sections().findIndex(s => s.id === section.id), saved = sections()[i];
    const move = step => editSections(sidebar => shiftSection(sidebar, section.id, step));
    entries.push(['改名', () => nameSection(saved)], ['上移', () => move(-1), '', i <= 0], ['下移', () => move(1), '', i === sections().length - 1]);
  } else if (project) {
    const i = projectKeys.indexOf(key);
    if (key) entries.push(['新会话', () => newInProject(key), originalName(key)]);
    entries.push(['改名', () => renameProject(trigger, key)], null, ['上移', () => placeProject(key, projectKeys[i - 1]), '', !!special || i <= 0],
      ['下移', () => placeProject(key, projectKeys[i + 1], true), '', !!special || i === projectKeys.length - 1], ['排到最前', () => placeProject(key, projectKeys[0]), '', !!special || i <= 0]);
    if (settings.sidebar?.order?.length) entries.push(['恢复自动排序', () => editSections(sidebar => reorder(sidebar, [], null))]);
    entries.push(null);
  }
  entries.push(['全选', () => { record.expand(); selectRows(ids) }, '', !ids.length]);
  if (project) entries.push([onlyProject === key ? '看全部项目' : '只看这个项目', () => {
    onlyProject = onlyProject === key ? null : key; filterNow(); renderList();
  }], ['这个项目的显示', displayOptions(key)]);
  const fold = on => {
    for (const r of headers.values()) {
      if (on) r.bucket.add(r.foldKey); else r.bucket.delete(r.foldKey);
      storeLocal(r.storage, JSON.stringify([...r.bucket]));
    }
    renderList();
  };
  entries.push(['全部折叠', () => fold(true)], ['全部展开', () => fold(false)]);
  if ((project || section) && !special) {
    entries.push(null, ['全部归档（' + targets.length + '）', () => batch(targets, 'archive'), '', !targets.length]);
    if (project) entries.push(['全部删除（' + targets.length + '）', () => batch(targets, 'delete'), '', !targets.length, '', '', true]);
  }
  if (section) entries.push(['删除分区', () => {
    const index = sections().findIndex(s => s.id === section.id), saved = sections()[index];
    editSections(sidebar => deleteSection(sidebar, section.id));
    notify('已删除分区', { label: '撤销', action: () => editSections(sidebar => restoreSection(sidebar, saved, index)) });
  }, '', false, '', '', true]);
  popup(trigger, entries, e?.clientX, e?.clientY);
}
function foldButton(title, count, closed, toggle) {
  const b = el('button', 'fold');
  b.type = 'button'; b.dataset.icon = 'chevron';
  b.append(el('span', '', title), el('small', '', count), el('i'));
  b.setAttribute('aria-expanded', String(!closed)); b.onclick = toggle;
  return b;
}
function groupDots() {
  const waiting = new Set([...unread, ...itemsToRead.map(i => i.threadId), ...S.running]);
  const current = S.cur || compare.id;
  if (current && !listCache.has('r:' + current) && !listCache.has('c:' + current)) waiting.add(current);
  for (const { ids, node } of listCache.values()) {
    if (ids) node.querySelector('i').hidden = !ids.some(id => waiting.has(id) || marks.get(id) === 'running');
  }
}
function renderList() {
  const list = $('list'), entries = [];
  const byTime = mode() === 'time', now = Date.now();
  $('group-by').textContent = byTime ? '按时间' : '按项目';
  const groups = new Map(), allRows = S.threads.concat(comparisons);
  const shown = allRows.filter(matches).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  if (!byTime && !readLocal('foldedRaw')) {
    for (const t of allRows) {
      const legacy = legacyProjectName(t.project);
      if (folded.has(legacy)) rawFolds.add(t.project || '');
    }
    if (S.loaded && !S.scanning && allRows.length) storeLocal('foldedRaw', JSON.stringify([...rawFolds]));
  }
  const { groups: custom, rest } = groupSections(shown, special ? [] : sections());
  const owners = new Map((special ? [] : sections()).map(s => [custom.get(s.id), s]));
  for (const rows of custom.values()) {
    if (rows.length || !(S.tag || S.filter || onlyProject !== null)) groups.set(rows, rows);
  }
  for (const t of rest) {
    const k = t.pinned ? null : byTime ? dateBucket(t.updatedAt, now) : t.project || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  headers.clear();
  projectKeys = projectOrder(settings.sidebar || { projects: {} }, [...groups.keys()].filter(k => !byTime && typeof k === 'string'));
  const rank = k => k === null ? 302 : Array.isArray(k) ? 301 : byTime ? 0 : projectKeys.length - projectKeys.indexOf(k);
  for (const k of [...groups.keys()].sort((a, b) => rank(b) - rank(a))) {
    const section = owners.get(k);
    const dated = !section && byTime && k !== null, project = !section && !byTime && k !== null;
    const title = section ? section.name : project ? projectName(k) : dated ? dateLabels[k] : '置顶', prefs = special ? {} : project ? mergedPrefs(settings.sidebar || { projects: {} }, k) : viewPrefs();
    const rows = groups.get(k), ids = rows.map(t => t.id), expanded = expandedProjects.has(k) || showEvery || !!special;
    const { visible, count, more } = projectRows(rows, prefs, now, !project || expanded, important);
    if (!section && !count) continue;
    const label = count === ids.length ? count : count + '/' + ids.length;
    const key = section ? section.id : project ? 'p:' + k : 'h:' + (k ?? 'pinned');
    const foldKey = section ? section.id : k ?? 'pinned';
    const bucket = section ? sectionFolds : project ? rawFolds : dated ? dates : folded, closed = bucket.has(foldKey);
    headers.set(key, { rows, bucket, foldKey, ids: projectRows(rows, prefs, now, true).visible.map(t => t.id),
      storage: section ? 'foldedSections' : project ? 'foldedRaw' : dated ? 'foldedDates' : 'folded',
      expand: () => { bucket.delete(foldKey); if (project) expandedProjects.add(k); renderList() } });
    const update = c => {
      c.ids = ids;
      c.button.setAttribute('aria-expanded', String(!closed));
      c.button.querySelector('small').textContent = label;
      c.button.title = count === ids.length ? title : title + '，最近有活动的 ' + count + ' 条，共 ' + ids.length + ' 条';
    };
    entries.push({ key, struct: section?.name ?? (project ? title : key), sig: JSON.stringify([closed, ids, count]), update, make: () => {
      const button = foldButton(title, label, closed, () => {
        if (bucket.has(foldKey)) bucket.delete(foldKey); else bucket.add(foldKey);
        storeLocal(section ? 'foldedSections' : project ? 'foldedRaw' : dated ? 'foldedDates' : 'folded', JSON.stringify([...bucket])); renderList();
      });
      const node = el('h2'); node.append(button);
      node.dataset.group = key; projectButtons(node, section ? section.id : project ? k : null, title, section);
      if (section) node.classList.add('section-head');
      const record = { node, button, ids }; update(record); return record;
    } });
    entries.at(-1).target = section?.id ?? (k === null ? undefined : "");
    if (closed) continue;
    if (section && !count) entries.push({ key: 'empty:' + key, sig: key, make: () => ({ node: el('p', 'note section-empty', '把会话拖进来，或在会话菜单里选「移到分区」') }) });
    const hide = prefs.hide || [];
    for (const t of visible) {
      if (t.members) {
        entries.push({ key: 'c:' + t.id, sig: JSON.stringify([t, hide, title]), make: () => compare.entry(t, hide) });
        continue;
      }
      entries.push({ key: 'r:' + t.id, sig: [projectName(t.project), hide, t.title, t.provider, NAME[t.provider], t.grp?.members?.map(id => [id, NAME[id]]), t.tags, t.origin, t.archived, t.updatedAt, shortTime(t.updatedAt)].join('\0'), make: () => ({ node: row(t, [[t.grp && t.grp.members.map(id => NAME[id] || id).join(' / '), t.origin === 'scheduled' && '定时', t.archived && '已归档'].filter(Boolean).join(' · ')], () => open(t.id), hide) }) });
    }
    if (project && more && !special) entries.push({ key: 'more:' + k, sig: [expanded, count].join(), make: () => {
      const node = el('button', 'project-more', expanded ? '收起' : '查看全部（' + count + '）');
      node.onclick = () => { if (expanded) expandedProjects.delete(k); else expandedProjects.add(k); renderList() };
      return { node };
    } });
  }
  if (!entries.length) { const msg = S.scanning ? '正在读取会话…' : '没有会话。'; entries.push({ key: 'note', sig: S.scanning, make: () => ({ node: el('p', 'note', msg) }) }) }
  if (sectionInput) entries.unshift({ key: 'new-section', sig: '', make: () => ({ node: sectionInput }) });
  const focus = list.contains(document.activeElement) && document.activeElement;
  reconcile(list, entries, listCache);
  refreshSelection();
  let target;
  for (const entry of entries) {
    const { node } = listCache.get(entry.key);
    if (node.tagName === 'H2') target = entry.target;
    if (target === undefined) delete node.dataset.drop;
    else node.dataset.drop = target;
  }
  if (focus?.isConnected && focus !== document.activeElement) focus.focus({ preventScroll: true });
  groupDots();
  // 当前项和运行中的标记不进 sig（它们变得勤），这里单独对一遍：只碰有变化的行
  for (const { node } of listCache.values()) {
    if (!node.dataset.id) continue;
    const current = node.dataset.id === (S.cur || compare.id);
    if (current !== node.hasAttribute('aria-current')) {
      if (current) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    }
  }
}
const shown = () => S.members.length ? S.members : BUILTINS;
const withCurrent = current => PROVIDERS.filter(p => shown().includes(p) || p === current);
const memberName = p => (NAME[p] || p) + (shown().includes(p) ? '' : '（没装）');
const needsRead = key => roleConfig(key)?.readOnly || ['advise', 'review'].includes(key);
const roleId = who => who?.startsWith('r:') ? who.split(':')[1] : null;
function effectiveRole(key) {
  const eligible = needsRead(key) ? shown().filter(canRead) : shown();
  return visibleRole(roleConfig(key), eligible);
}
function setMembers(ids, agents) {
  const changed = updateRoster(agents);
  ids = (ids?.length ? ids : BUILTINS).filter(id => PROVIDERS.includes(id));
  if (!changed && ids.join() === shown().join()) return;
  if (S.filter && !PROVIDERS.includes(S.filter)) S.filter = '';
  for (const [key, draft] of S.drafts) {
    const removed = draft.who?.startsWith('p:') && !PROVIDERS.includes(draft.who.slice(2));
    if (removed || draft.group?.members.some(id => !ids.includes(id))) {
      delete draft.who;
      delete draft.group;
      delete draft.picked;
      delete draft.model;
      delete draft.effort;
      if (key === '__new__') S.newGroup = null;
    }
  }
  if (S.newGroup?.members.some(id => !ids.includes(id))) S.newGroup = null;
  if (S.newChat && !ids.includes(S.newProvider)) S.newProvider = ids[0];
  S.members = ids; storeLocal('members', ids.join());
  renderFilters(); renderList(); optionsChanged(); schedules.onOptions(); board.membersChanged();
  refreshQuota();
  usage.membersChanged();
  if (S.options && !optReq && (changed || ids.join() !== S.options.members?.join())) loadOptions(true);
}
function renderFilters() {
  const f = $('lens');
  const ids = PROVIDERS.filter(p => !BUILTINS.includes(p) || shown().includes(p) || S.filter === p || S.threads.some(t => providersOf(t).includes(p)));
  f.hidden = ids.length < 2;
  if (f.hidden) S.filter = '';
  f.previousElementSibling.classList.toggle('vh', !f.hidden);
  if (f.dataset.ids !== ids.join()) {
    f.dataset.ids = ids.join(); f.replaceChildren();
    if (!f.hidden) for (const id of ids) {
      const b = el('button', 'p-' + id); b.type = 'button'; b.dataset.id = id;
      b.append(face(id, 'idle', { size: 28 }));
      b.onclick = () => { S.filter = S.filter === id ? '' : id; renderFilters(); renderList() };
      f.append(b);
    }
  }
  lensMarks();
  const name = NAME[S.filter];
  $('newchat').textContent = name ? '新会话 · ' + name : '新会话';
  $('pal-btn').textContent = name ? '在 ' + name + ' 里搜' : '搜索';
  for (const id of ['newchat', 'pal-btn']) $(id).setAttribute('aria-label', $(id).textContent);
  filterNow();
}
// 筛着的时候要一直看得见，免得以为会话丢了
function filterNow() {
  $('filter-now').querySelector('button').textContent = special ? '返回' : '清除';
  const said = [special === 'trash' ? '最近删除' : special ? '已归档' : '', onlyProject !== null && '只看 ' + projectName(onlyProject), S.tag && '#' + S.tag, viewPrefs().within && '近 ' + viewPrefs().within + ' 天'].filter(Boolean);
  $('filter-now').hidden = !said.length;
  $('filter-now').firstElementChild.textContent = said.join(' · ');
  $('filter-btn').classList.toggle('on', !!said.length);
}
$('filter-now').querySelector('button').onclick = () => {
  if (special) return switchList('');
  onlyProject = null; S.tag = ''; setView({ within: 0 }); filterNow(); renderList();
};
function matches(t) {
  return (onlyProject === null || (t.project || '') === onlyProject) && inLens(t) && (!S.tag || t.tags?.includes(S.tag));
}
function inLens(t) {
  return !S.filter || providersOf(t).includes(S.filter);
}
function providersOf(t) {
  return t.grp?.members || t.members?.map(m => m.provider) || [t.provider];
}
function lensMarks() {
  const active = new Map();
  for (const t of S.threads.concat(comparisons)) {
    const kind = marks.get(t.id);
    if (!['needs_you', 'error', 'running'].includes(kind)) continue;
    for (const id of providersOf(t)) {
      if (active.get(id) !== 'wait') active.set(id, kind === 'running' ? 'run' : 'wait');
    }
  }
  for (const b of $('lens').children) {
    const id = b.dataset.id, on = S.filter === id, state = active.get(id) || '';
    const label = on ? '看全部' : state ? NAME[id] + (state === 'run' ? '，正在运行' : '，等你处理') : '只看 ' + NAME[id];
    if (b.dataset.state !== state) b.dataset.state = state;
    b.title = label; b.setAttribute('aria-label', label);
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
  }
}
function refreshQuota() {
  if (S.quotas) drawQuota($('quota'), S.quotas, settings.lowQuota, shown(), S.meters, S.resetCards);
}
function newFromSide(who = S.filter) {
  if (who && (!S.options || availableMembers().includes(who))) return startWith(who, '', false, true);
  openNewChat();
}
let listVersion = 0;
async function loadThreads() {
  const version = ++listVersion;
  const [{ threads: fetched }, { compares }] = await Promise.all([
    api('/api/threads?mine=1&all=1' + (special === 'trash' ? '&trash=1' : '')), api('/api/compares')
  ]);
  if (version !== listVersion) return;
  if (!special && S.cur && S.threads.some(t => t.id === S.cur) && !fetched.some(t => t.id === S.cur)) welcomeAfterDelete();
  const threads = fetched.filter(t => special === 'trash' || (special === 'archive' ? t.archived : visibleThread(t, false, { scheduled: !!viewPrefs().scheduled })));
  comparisons = special ? [] : compares; S.threads = threads; updateMarks();
  renderFilters(); S.loaded = true; renderWelcome();
  if (!special && !threads.length && !readLocal('arrived') && !document.querySelector('dialog[open]')) arrive.show(); // 头一回打开
  const counts = new Map();
  for (const t of threads) for (const tag of t.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
  const top = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a));
  if (!top.includes(S.tag)) { S.tag = ''; filterNow() }
  tagsAvailable = top;
  renderList();
}

/* ---- 选项与新会话 ---- */
let optReq = null;
async function loadOptions(force) {
  if (S.options && !force) return S.options;
  if (optReq) return optReq;
  S.optErr = '';
  optReq = api('/api/options').then(o => {
    S.options = o; setMembers(o.members, o.agents); optionsChanged(); schedules.onOptions();
    if ($('branch').open) { fillWho($('branch-who'), $('branch-who').value || currentWho()); previewBranch() }
    const dl = $('folders'); dl.replaceChildren();
    for (const f of o.folders || []) {
      const op = el('option'); op.value = f.cwd;
      if (f.name && f.name !== f.cwd) op.label = f.name;
      dl.append(op);
    }
    const ok = (o.providers || []).find(p => p.ok);
    if (S.newChat && selected().startsWith('p:') && !shown().includes(curProvider())) {
      const draft = S.drafts.get(draftKey());
      if (draft) draft.who = 'p:' + (ok?.id || shown()[0]);
    }
    if (!S.newProvider || !(o.providers || []).some(p => p.id === S.newProvider && p.ok)) S.newProvider = ok?.id || '';
    if (S.newChat) {
      const draft = S.drafts.get(draftKey());
      if (ok && (comparing() && availableMembers().filter(canRead).length < 2 || selected() === 'group' && availableMembers().length < 2) && draft) draft.who = 'p:' + ok.id;
      S.newProvider = curProvider(); renderNewChat();
    }
    renderModels(); renderComposer();
    return o;
  }).catch(e => {
    S.optErr = e.message || '没取到可用 AI 列表。';
    if (S.newChat) renderNewChat();
  }).finally(() => { optReq = null });
  return optReq;
}
function renderNewChat() {
  const box = $('providers'), notes = $('p-notes');
  box.replaceChildren(); notes.replaceChildren(); box.style.setProperty('--members', shown().length);
  const connect = el('button', '', '加一家 AI');
  connect.type = 'button'; connect.onclick = openAgents; notes.append(connect);
  if (!S.options) {
    if (S.optErr) {
      const p = el('p', 'bad', S.optErr + ' '), b = el('button', '', '重试');
      b.type = 'button'; b.onclick = () => { loadOptions(true); renderNewChat() };
      p.append(b); notes.append(p);
    } else notes.append(el('p', '', '正在检查可用的 AI…'));
    return;
  }
  const ok = availableMembers(), kind = comparing() ? 'compare' : selected() === 'group' ? 'group' : 'solo', g = groupInfo();
  const picked = kind === 'compare' ? compare.choices() : kind === 'group' ? g.members : [curProvider()];
  const keep = document.activeElement?.dataset?.seat;
  $('modes').replaceChildren(...[['solo', '单聊'], ['group', '群聊'], ['compare', '同题对比']].map(([key, label]) => {
    const b = el('button', '', label);
    b.type = 'button'; b.setAttribute('aria-pressed', String(kind === key));
    b.disabled = key === 'compare' ? ok.filter(canRead).length < 2 : key === 'group' && ok.length < 2;
    if (b.disabled) b.title = key === 'compare' ? '需要两家支持只读的 AI' : shown().length < 2 ? '再装一家就能用' : '再登录一家就能用';
    b.onclick = () => { if (kind !== key) choose(key === 'solo' ? 'p:' + S.newProvider : key) };
    return b;
  }));
  $('modes').style.setProperty('--at', ['solo', 'group', 'compare'].indexOf(kind));
  for (const id of shown()) {
    const p = providerInfo(id) || { id, ok: false, message: '不可用' }, on = picked.includes(id) && (p.ok || kind === 'group');
    const seat = el('div', 'seat p-' + id), b = el('button', 'seat-pick'), text = el('span', 'seat-tx');
    b.type = 'button'; b.dataset.seat = id;
    const reason = kind === 'compare' && !canRead(id) ? '不支持只读，不能参加对比'
      : kind === 'compare' && !on && picked.length >= 3 ? '最多选三家' : '';
    b.disabled = !p.ok && !on || !!reason;
    if (reason) b.title = reason;
    b.setAttribute('aria-pressed', String(on));
    const top = el('span', 'seat-name'); top.append(el('b', '', NAME[id]), el('small', '', p.ok ? leftOf(id) : ''));
    text.append(top, el('span', 'body', reason || (p.ok ? GOOD_AT[id] || '' : '还不能用')));
    b.append(face(id, !p.ok ? 'off' : on ? 'done' : 'idle', { size: 44, key: id, live: on }), text);
    b.onclick = () => {
      if (kind === 'solo') { choose(whoFor(id)); return $('input').focus() }
      if (kind === 'compare') compare.toggle(id);
      else {
        const members = g.members.includes(id) ? g.members.filter(x => x !== id) : PROVIDERS.filter(x => x === id || g.members.includes(x));
        S.newGroup = { members, host: members.includes(g.host) ? g.host : members[0] || g.host };
        remember('__new__'); renderComposer();
      }
      renderNewChat();
    };
    seat.append(b);
    if (kind === 'group' && on) {
      const host = el('button', 'seat-host', g.host === id ? '主持' : '设为主持');
      host.type = 'button'; host.setAttribute('aria-pressed', String(g.host === id));
      host.title = '没点名时由主持先答';
      host.onclick = () => { S.newGroup = { ...g, host: id }; remember('__new__'); renderNewChat(); renderComposer() };
      seat.append(host);
    }
    if (!p.ok && p.message) {
      const nid = 'pn-' + id; b.setAttribute('aria-describedby', nid); b.title = p.message;
      const note = el('p'); note.id = nid; note.append(el('strong', '', NAME[id] + '：'), p.message);
      notes.append(note);
    }
    box.append(seat);
  }
  if (keep) box.querySelector(`[data-seat="${keep}"]`)?.focus();
  const missing = BUILTINS.filter(p => !shown().includes(p));
  if (missing.length) {
    const add = el('button', '', '加上 ' + missing.map(p => NAME[p]).join('、'));
    add.type = 'button'; add.onclick = () => arrive.show(); notes.append(add);
  }
  if (ok.length < shown().length) {
    const again = el('button', '', '重新检查');
    again.type = 'button'; again.dataset.icon = 'refresh';
    again.onclick = () => { again.disabled = true; loadOptions(true) };
    notes.append(again);
  }
  $('mode-note').textContent = kind === 'compare' ? picked.length < 2 ? '至少选两家来比。' : '同一个问题各答各的，只看不改文件。每家各用一份额度。'
    : kind === 'group' ? picked.length < 2 ? '至少选两家。' : '' : '';
  // 角色
  const role = kind === 'solo' && roleId(selected());
  $('role-btn').hidden = kind !== 'solo';
  $('role-btn').textContent = role ? roleTitles()[role] : '角色';
  $('role-btn').classList.toggle('on', !!role);
  $('role-pop').replaceChildren(...Object.entries(roleTitles()).map(([key, label]) => {
    const who = 'r:' + key, id = roleConfig(key).provider ? target(who).provider : curProvider(), b = el('button', 'pick-item');
    b.type = 'button'; b.disabled = !providerInfo(id)?.ok || needsRead(key) && !canRead(id);
    b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(role === key));
    b.append(el('span', 'dot drop p-' + id), el('b', '', label), el('span', 'pick-side', roleConfig(key).provider ? NAME[id] : '谁来答都行'));
    b.onclick = () => { $('role-pop').hidePopover(); choose(role === key ? 'p:' + id : who); $('input').focus() };
    return b;
  }));
  const manage = el('button', 'pick-item', '管理角色…');
  manage.type = 'button'; manage.setAttribute('role', 'menuitem');
  manage.onclick = () => { $('role-pop').hidePopover(); openRoles() };
  $('role-pop').append(manage);
  const paths = (S.options.folders || []).map(f => f.cwd).filter(p => !/[\\/]g-p-[0-9a-f]+$/.test(p)).slice(0, 6); // ChatGPT 项目的文件夹名是一串编号，不列
  $('recent').replaceChildren(...paths.map(path => {
    const b = el('button', 'pick-item'), text = el('span', 'pick-tx');
    b.type = 'button';
    const parts = path.split(/[\\/]/).filter(Boolean), same = paths.filter(p => p.split(/[\\/]/).filter(Boolean).at(-1) === parts.at(-1)).length > 1;
    text.append(el('b', '', parts.slice(same ? -2 : -1).join('/') || path), el('small', '', path)); b.title = path;
    b.append(text);
    b.setAttribute('aria-pressed', String(path.replaceAll('\\', '/').toLowerCase() === $('cwd').value.trim().replaceAll('\\', '/').toLowerCase()));
    b.onclick = () => { $('cwd').value = path; $('cwd').oninput(); $('folder-pop').hidePopover(); $('input').focus() };
    return b;
  }));
  renderFolder(); renderStarters(kind);
}
const leftOf = id => {
  const meter = meterOf(S.meters, S.quotas, id);
  if (meter?.month.count) return '今天 ' + spent(meter, meter.days.at(-1));
  const all = ['300m', '10080m'].map(w => S.quotas && quotaReading(S.quotas, id, w)).filter(Boolean);
  return all.length ? '剩 ' + Math.max(0, 100 - Math.max(...all.map(q => q.used >= 90 || q === all[0] ? q.used : 0))) + '%' : '';
};
function renderFolder() {
  const path = $('cwd').value.trim(), name = path.split(/[\\/]/).filter(Boolean).at(-1);
  $('folder-btn').textContent = name ? projectName(name) : '选文件夹';
  $('folder-btn').title = path || '在哪个文件夹里干活';
}
const STARTERS = {
  solo: ['这个项目是做什么的', '最近改了什么', '帮我查个报错：'],
  group: ['商量好方案再分工：', '互相挑挑毛病：'],
  compare: ['给我一个方案：', '这段话怎么改更好：']
};
// 框空着时给几个开头，点了只填进去，不替人发
function renderStarters(kind) {
  $('starters').replaceChildren(...STARTERS[kind].map(text => {
    const b = el('button', '', text.replace(/：$/, ''));
    b.type = 'button';
    b.onclick = () => { const ta = $('input'); ta.value = text; ta.focus(); ta.oninput() };
    return b;
  }));
}
const hello = () => {
  const h = new Date().getHours(), list = h < 5 ? ['还没睡？说说看', '夜里安静，慢慢来'] : h < 11 ? ['早，今天先做哪件？', '早上好，从哪儿开始？'] : h < 18 ? ['想做点什么？', '说来听听'] : ['晚上好，想聊点什么？', '今天还剩哪件没做？'];
  return list[new Date().getDate() % list.length];
};
function openNewChat() {
  if (!memory.confirmLeave()) return;
  storeLocal('thread', '__new__');
  saveDraft(); saveView();
  leaveFlows(); dropHold();
  decisions.clearHint(); decisions.dismissFloat(); schedules.closeDialogs();
  silence();
  ++S.token;
  Object.assign(S, { cur: null, thread: null, items: [], older: false, newer: false, run: null, newChat: true, fromFlow: null });
  document.body.classList.add('reading');
  $('stage').hidden = true; $('newbox').hidden = false; $('latest').hidden = true;
  $('hello').textContent = hello();
  S.newProvider = curProvider();
  $('cwd').value = S.newCwd;
  renderList(); renderHead(); renderNewChat();
  decisions.onNewChatCwd($('cwd').value, true);
  setErr(''); restoreDraft(); renderComposer();
  loadOptions();
  $('input').focus();
}

// 从别的页面带着话开新会话；now 才直接发，本来就有草稿时只放进去
async function startWith(kind, text, now = false, check = false) {
  openNewChat();
  if (!S.newChat) return; // 别的页有没存的东西，人选了留下
  if (!S.options) await loadOptions();
  if (!S.newChat || (check && !availableMembers().includes(kind))) return;
  choose(PROVIDERS.includes(kind) ? 'p:' + kind : kind);
  const draft = $('input').value.trim();
  if (text) { insertText(text + (draft ? '\n\n' : '')); if (now && !draft) $('compose').requestSubmit() }
  $('input').focus();
}

/* ---- 对话 ---- */
function toolNode(i) {
  const d = el('details', 'step k-' + (i.kind === 'thinking' ? 'think' : steps.kindOf(i.toolName))), bad = steps.failed(i), s = el('summary', bad ? 'bad' : '');
  s.append(el('b', '', steps.stepLabel(i)), el('span', '', i.kind === 'thinking' ? '' : steps.noteOf(i)));
  if (bad) s.append(el('i', '', '没成'));
  d.append(s);
  if (i.kind === 'tool' && steps.kindOf(i.toolName) === 'ask' && !/jev/i.test(i.toolName)) {
    d.classList.add('to-talk'); s.title = '进它们的对话';
    s.onclick = e => { if (d.open) return; e.preventDefault(); openTalk(i, s, () => { d.open = true }) };
  }
  if (i.kind === 'tool' && otherTool(i.toolName)) d.append(el('div', 'note', i.toolName));
  d.ontoggle = () => {
    if (!d.open || d.dataset.done) return; d.dataset.done = 1;
    const fill = x => {
      d.querySelectorAll('pre').forEach(p => p.remove());
      for (const v of i.kind === 'thinking' ? [x.text] : [x.toolInput, x.toolOutput]) if (v) {
        const pre = el('pre', '', v);
        if (i.kind === 'tool') panel.link(pre);
        d.append(pre);
      }
    };
    fill(i);
    if (i.truncated) {
      const b = el('button', '', '看全文'); b.type = 'button'; d.append(b);
      b.onclick = async () => { b.disabled = true; try { fill(await api(`/api/items/${i.id}/full`)); b.remove() } catch (e) { b.textContent = e.status === 410 ? '原文件已经不在，看不到全文' : '没取到，点这里重试'; b.disabled = e.status === 410 } };
    }
  };
  return d;
}
// 点「请 GPT 帮忙」：进那段 AI 之间的对话。对不上号的，就地展开看派了什么
async function openTalk(i, s, fallback) {
  if (s.dataset.busy) return;
  const from = S.cur, token = S.token; s.dataset.busy = 1;
  try {
    let id;
    if (i.id) id = (await api(`/api/items/${i.id}/child`)).threadId;
    else { // 正在直播的步骤还没编号：取刚派给这一家的那次
      const to = /gpt/i.test(i.toolName) ? 'codex' : /gemini/i.test(i.toolName) ? 'antigravity' : '';
      id = (await api('/api/flows/' + encodeURIComponent(from))).steps.findLast(x => to ? x.to === to : x.to !== 'jev')?.childThreadId;
    }
    if (token !== S.token) return;
    if (id) return await open(id, null, null, null, { id: from, back: S.fromTalk });
    notify('这次的对话还没对上，先看派了什么。刚派出去的过几秒再点。');
  } catch { if (token === S.token) notify('没找到这次的对话，先看派了什么。') }
  finally { delete s.dataset.busy }
  fallback();
}
function carriedNode(block) {
  const parsed = parseCarriedBlock(block);
  if (!parsed) return null;
  const info = el('details', 'intro carried');
  info.append(el('summary', '', `带上了 ${parsed.count} 条决定`), el('pre', '', parsed.body));
  return info;
}
function userMessage(raw, article, after) {
  let text = stripReq(raw);
  while (true) {
    const sched = /^【定时任务】[\s\S]*?【定时任务到此】(?:\r?\n){0,2}/.exec(text);
    if (sched) {
      if (article) {
        const info = el('details', 'intro');
        info.append(el('summary', '', '定时任务说明'), el('pre', '', sched[0].trim()));
        article.append(info);
      }
      text = text.slice(sched[0].length);
      continue;
    }
    const part = /^【(角色|交接卡|已定下的事) · ([^\n]+?)】[\s\S]*?【(角色说明|交接卡|已定下的事)到此】(?:\r?\n){0,2}/.exec(text);
    if (!part || !part[3].startsWith(part[1])) return text;
    if (part[1] === '已定下的事') {
      const node = after && carriedNode(part[0]);
      if (node) after.append(node);
    } else if (article) {
      const info = el('details', 'intro'), name = part[2];
      const label = part[1] === '角色' ? (name === '无' ? '取消了角色' : name === '群规' ? '群规' : '角色：' + name) : name.startsWith('从《') ?
        name + '来 · 看摘要' : '换成 ' + name.split('→').pop().trim() + ' 接着答 · 看摘要';
      info.append(el('summary', '', label), el('pre', '', part[0].trim()));
      article.append(info);
    }
    text = text.slice(part[0].length);
  }
}

const paths = {
  copy: 'M9 9h11v11H9z M15 9V4H4v11h5',
  fork: 'M3 12h6l9-8M13 4h5v5M12 14l6 6M13 20h5v-5',
  pin: 'M14 3l7 7-3 .5-3.500 3.500.5 4-2 2-9-9 2-2 4 .5L13.500 6zM8.500 15.500L3 21',
  read: 'M3 9h4l5-5v16l-5-5H3zM16 9q3 3 0 6M19 6q5 6 0 12',
  quote: 'M9 17H3l2-3a7.500 7.500 0 1 1 13-6M21 21h-4.500a4.500 4.500 0 1 1 3.700-2z',
  edit: 'M4 20l1-5L16 4a2.100 2.100 0 0 1 4 4L9 19z',
  undo: 'M4 4v5h5M4.500 9a8 8 0 1 1-.4 6',
  decide: 'M5 4h14v16l-7-4-7 4zM9 10l2 2 4-4'
};
function icon(key, label, click, b = el('button')) {
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[key] + '"/></svg>';
  if (key === 'copy') b.dataset.icon = 'check'; // 复制好了换成对勾
  if (click) b.onclick = click;
  return b;
}
function insertText(prefix) {
  const input = $('input');
  input.value = prefix + input.value;
  input.setSelectionRange(prefix.length, prefix.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}
async function resend(i, text) {
  const token = S.token;
  let page = S.items.filter(x => x.ord < i.ord), older = S.older, before = S.items[0].ord;
  try {
    let prev = page.findLast(x => x.kind === 'message');
    while (!prev && older) {
      const r = await api('/api/threads/' + S.cur + '/items?limit=100&before=' + before);
      if (token !== S.token) return;
      if (!r.items.length || r.items[0].ord >= before) throw Error('没读到前面的消息，请再试一次。');
      before = r.items[0].ord;
      older = r.hasOlder;
      prev = r.items.findLast(x => x.kind === 'message');
    }
    if (prev) return startBranch(prev.id, false, text);
    const folders = S.options.folders.filter(f => f.name === S.thread.project);
    S.newCwd = folders.length === 1 ? folders[0].cwd : '';
    openNewChat();
    insertText(text + ($('input').value ? '\n\n' : ''));
    if (folders.length !== 1) setErr('没法确定原来的文件夹，请先选一下。');
  } catch (e) { if (token === S.token) setErr(e.message) }
}
window.speechSynthesis?.getVoices();
let reading; // { id, button }：消息重画会换按钮，认消息编号
function labelRead(button, on) {
  button.title = on ? '停止朗读' : '朗读';
  button.setAttribute('aria-label', button.title);
}
function silence() {
  if (!reading) return;
  labelRead(reading.button, false);
  reading = null;
  speechSynthesis.cancel();
}
window.addEventListener('pagehide', silence);
function speak(id, button, text) {
  const stop = reading?.id === id;
  silence();
  if (stop) return;
  const voices = window.speechSynthesis?.getVoices().filter(v => v.localService) || [];
  const voice = voices.find(v => v.lang.toLowerCase().startsWith(lang.toLowerCase())) || voices.find(v => v.lang.split('-')[0] === lang.split('-')[0]) || voices[0];
  if (!voice) return setErr('这台电脑没装朗读的声音');
  const parts = speechText(text).match(/[^。！？\n]{1,150}[。！？]?/gu) || [];
  const job = reading = { id, button };
  labelRead(button, true);
  function next() {
    if (reading !== job) return;
    if (!parts.length) return silence();
    const u = job.utterance = new SpeechSynthesisUtterance(parts.shift()); // 留着引用，不然念一半会被回收
    u.voice = voice;
    u.lang = voice.lang;
    u.onend = next;
    u.onerror = () => { if (reading === job) silence() };
    speechSynthesis.speak(u);
  }
  next();
}
function pins() {
  try {
    const list = JSON.parse(readLocal('pins:' + S.cur));
    if (Array.isArray(list)) return list.filter(p => p?.id && Number.isInteger(p.ord));
  } catch {}
  return [];
}
function togglePin(i) {
  const list = pins(), index = list.findIndex(p => p.id === i.id);
  if (index < 0) list.push({ id: i.id, ord: i.ord, text: Array.from(i.author === 'user' ? userMessage(i.text) : stripReq(i.text)).slice(0, 60).join('') });
  else list.splice(index, 1);
  storeLocal('pins:' + S.cur, JSON.stringify(list));
  renderPins();
  updateTools();
}
function renderPins() {
  const list = S.thread ? pins() : [], box = $('pin-list');
  $('pins').hidden = !list.length;
  $('pins').textContent = list.length;
  $('pins').setAttribute('aria-label', '钉住的消息，' + list.length + ' 条');
  box.replaceChildren();
  if (!list.length) box.hidePopover();
  for (const p of list) {
    const row = el('div'), jump = el('button', '', p.text || '查看消息'), remove = el('button', '', '取消钉住');
    jump.onclick = () => { box.hidePopover(); open(S.cur, p.ord) };
    remove.onclick = () => togglePin(p);
    row.append(jump, remove);
    box.append(row);
  }
}
function messageTools(m, i, text, user, feedback) {
  const row = el('div', user ? 'tools right' : 'tools');
  m.append(row);
  const copy = icon('copy', '复制', null, copyButton(text));
  if (!i) return row.append(copy);
  const stamp = el('time');
  stamp.title = new Date(i.createdAt).toLocaleString(lang);
  row.item = i;
  const fork = icon('fork', '从这里另开', () => startBranch(i.id));
  const decide = icon('decide', '记成决定', () => decisions.recordFromMessage(i, text));
  if (user) {
    row.undo = icon('undo', '撤回这一轮改的文件', () => confirm('把这一轮改的文件退回去？对话不变。') && undoRun(row.run.id, row.undo)); // 图标小，容易误点
    row.append(stamp, fork, row.undo);
    if (!feedback) row.append(icon('edit', '改了重发', () => resend(i, text)));
    row.append(decide, copy);
  } else {
    row.pin = icon('pin', '钉住', () => togglePin(i));
    const read = row.read = icon('read', '朗读', () => speak(i.id, read, text));
    const quote = icon('quote', '引用着问', () => {
      const sel = getSelection(), body = m.querySelector('.body');
      const selected = body.contains(sel.anchorNode) && body.contains(sel.focusNode) ? sel.toString() : '';
      insertText(quoteText(text, selected));
    });
    quote.onmousedown = e => e.preventDefault();
    const more = el('button', 'more-tools'); more.type = 'button'; more.dataset.icon = 'dots'; more.title = '更多'; more.setAttribute('aria-label', '更多'); more.setAttribute('aria-expanded', 'false');
    more.onclick = () => more.setAttribute('aria-expanded', String(row.classList.toggle('all')));
    for (const b of [fork, row.pin, read]) b.classList.add('extra');
    row.append(copy, quote, decide, more, fork, row.pin, read, stamp);
  }
}
function updateTimes() {
  if (document.hidden) return;
  for (const row of view.box.querySelectorAll('.tools')) {
    row.querySelector('time').textContent = relativeTime(row.item.createdAt);
  }
}
setInterval(updateTimes, 60000);
document.addEventListener('visibilitychange', updateTimes);
function updateTools() {
  if (!view.box.childElementCount) return;
  const saved = new Set(pins().map(p => p.id));
  const users = S.items.filter(i => i.kind === 'message' && i.author === 'user');
  let last;
  for (const row of view.box.querySelectorAll('.tools')) {
    if (row.pin) {
      row.pin.setAttribute('aria-pressed', String(saved.has(row.item.id)));
      row.pin.title = saved.has(row.item.id) ? '取消钉住' : '钉住';
      row.pin.setAttribute('aria-label', row.pin.title);
      row.classList.remove('latest');
      last = row;
      if (reading?.id === row.item.id && reading.button !== row.read) labelRead(reading.button = row.read, true);
    } else {
      row.run = undoMatch(row.item, users, S.run?.runs || [], S.older ? S.items.find(i => i.createdAt)?.createdAt : 0);
      row.undo.hidden = !row.run;
    }
  }
  if (reading && !reading.button.isConnected) silence();
  last?.classList.add('latest');
  updateTimes();
}
// 一段过程一条胶囊：合着时说人话，点开是时间轴；old 是重画前的，用户展开着的别合上
function toolGroup(items, old, now = '') {
  const g = el('details', 'act'), { text, bad } = steps.summary(items), top = el('summary');
  if (items[0].ord) g.dataset.ord = items[0].ord;
  top.append(el('span', 'act-text', now || text));
  if (now) g.classList.add('now');
  if (now && items.length > 1) top.append(el('span', 'act-n', '第 ' + items.length + ' 步'));
  if (bad) top.append(el('span', 'act-bad', bad + ' 步没成'));
  const line = el('div', 'steps');
  g.append(top, line);
  const fill = () => { if (!line.firstChild) line.append(...items.map(toolNode)) }; // 点开才画，长会话不用先造几千个节点
  g.ontoggle = () => g.open && fill();
  const why = !now && steps.lastError(items);
  if (old?.open) {
    fill(); g.open = true;
    const was = old.querySelectorAll('.steps > details');
    [...line.children].forEach((d, k) => { if (was[k]?.open) d.open = true });
  }
  if (!why) return g;
  const box = el('div', 'act-box');
  box.append(g, el('p', 'act-why', why));
  return box;
}
// 谁在说：脸 + 名字 + 型号
function headNode(who, model, mood = 'idle', key = '') {
  const w = el('div', 'head p-' + who);
  if (PROVIDERS.includes(who)) w.append(face(who, mood, { size: 28, key }));
  w.append(el('b', '', NAME[who] || who));
  if (model) w.append(el('small', '', modelName(model)));
  return w;
}
const modelName = m => /^[a-z]+$/.test(m) && providerInfo('claude')?.models?.find(x => x.id === m)?.name || steps.modelName(m);
// 接话、换人：一条从左边那家的颜色过渡到右边那家的细线
function relayNode(from, to, text, fresh) {
  const n = el('div', 'relay-note' + (fresh ? ' fresh' : '')), mid = el('span');
  n.style.setProperty('--a', `var(--${from})`); n.style.setProperty('--b', to ? `var(--${to})` : 'var(--mu)');
  if (PROVIDERS.includes(from)) mid.append(face(from, 'write', { size: 24, key: text }));
  mid.append(el('span', '', text));
  if (PROVIDERS.includes(to)) mid.append(face(to, 'listen', { size: 24, key: text }));
  n.append(mid);
  return n;
}
// 句首和句尾的「[图片]」换成图；取不到（记录删了、或是手打的这几个字）就把字放回去
function pictures(i, text) {
  const [head] = /^(?:\s*\[图片\])*/.exec(text), rest = text.slice(head.length), [tail] = /(?:\s*\[图片\])*$/.exec(rest);
  const count = s => s.split('[图片]').length - 1, mid = rest.slice(0, rest.length - tail.length);
  const ns = [...Array(count(head)).keys(), ...[...Array(count(tail)).keys()].map(n => n + count(head) + count(mid))];
  if (!i.id || !ns.length) return { text };
  const box = el('div', 'msg-pics');
  for (const n of ns) {
    const b = el('button'), img = el('img');
    b.type = 'button'; b.title = '点一下放大或缩小'; b.setAttribute('aria-label', '图片，点一下放大或缩小');
    img.loading = 'lazy'; img.alt = '图片'; img.src = `/api/items/${encodeURIComponent(i.id)}/image?n=${n}`;
    img.onerror = () => b.replaceWith('[图片]');
    b.onclick = () => b.classList.toggle('big');
    b.append(img); box.append(b);
  }
  return { text: mid.trim(), box };
}
const idOf = name => PROVIDERS.find(p => NAME[p] === name);
function messageNode(i) {
  const user = i.author === 'user', intro = user && document.createDocumentFragment(), after = user && document.createDocumentFragment();
  const text = user ? userMessage(i.text, intro, after) : i.text || '', feedback = user && reviewAuthor(text);
  const m = el('article', feedback ? 'msg feedback' : `msg ${i.author} p-${i.author}`); m.dataset.ord = i.ord;
  if (feedback) { const w = el('div', 'who'); w.append(el('b', '', feedback)); m.append(w) }
  else if (user) m.append(el('span', 'vh', '你说：'));
  const b = el('div', 'body');
  if (user) m.append(intro);
  if (user && /^This session is being continued from a previous conversation/.test(text)) { // 原厂压缩上下文时自动塞的，不是你说的
    const d = el('details', 'intro packed'); d.dataset.ord = i.ord;
    d.append(el('summary', '', '前面的内容压缩过，从这里接着聊 · 看摘要'), markdown(text));
    return d;
  }
  const pics = user && !feedback ? pictures(i, text) : { text: user ? text : stripReq(text) };
  if (pics.box) m.append(pics.box);
  if (pics.text || !pics.box) { b.append(markdown(pics.text)); panel.link(b); m.append(b) }
  if (user && !feedback && (text.length > 900 || text.split('\n').length > 18)) { // 贴进来的长文先收着
    b.classList.add('fold');
    const more = el('button', 'fold-btn', '展开全文'); more.type = 'button';
    more.onclick = () => { more.textContent = b.classList.toggle('fold') ? '展开全文' : '收起' };
    m.append(more);
  }
  if (user && after.childNodes.length) m.append(after);
  if (user || PROVIDERS.includes(i.author)) {
    messageTools(m, i, user ? text : stripReq(text), user, feedback);
  }
  return m;
}
const moreButton = (text, dir) => () => { const b = el('button', '', text); b.type = 'button'; b.onclick = () => more(dir); return { node: b } };
const openAct = old => old && (old.node.matches('.act') ? old.node : old.node.querySelector('.act'));
function emptyNode() {
  const p = el('div', 'empty');
  if (PROVIDERS.includes(S.thread?.provider)) p.append(face(S.thread.provider, 'sleep', { size: 56, live: true }));
  p.append(el('p', '', '这个会话还没有内容。'));
  return p;
}
// 按 key 增量更新：没变的消息不重画（不重新解析 markdown，选中和展开都留着）
function renderItems() {
  mount();
  const entries = []; let group = null, prev = null;
  const flush = () => {
    if (!group) return; const items = group; group = null;
    entries.push({ key: 'g' + items[0].id, sig: items.map(i => [i.ord, i.kind, i.toolName, i.toolStatus, i.truncated, i.text?.length, i.toolInput?.length, i.toolOutput?.length].join(':')).join('|'), make: old => ({ node: toolGroup(items, openAct(old)) }) });
  };
  // 一家开始说话（或开始动手）时挂一次头
  const head = i => { if (steps.needHead(prev, i)) entries.push({ key: 'h' + i.id, sig: i.author + i.model, make: () => ({ node: headNode(i.author, i.model, 'idle', i.id) }) }); prev = i };
  if (S.older) entries.push({ key: 'older', sig: '', make: moreButton('更早的内容', 'older') });
  for (const i of S.items) {
    if (i.kind === 'tool' || i.kind === 'thinking') { if (!group && i.author !== 'user') head(i); else if (group) prev = i; (group ??= []).push(i); continue }
    flush();
    if (i.kind === 'message') {
      if (S.thread?.grp && i.author === 'user' && i.text) {
        const call = /^【群里 · (Claude|GPT|Gemini) 叫你】\n[\s\S]*\n【交代到此】/.exec(userMessage(i.text));
        if (call) {
          const to = i.provider || S.items.find(x => x.ord > i.ord && PROVIDERS.includes(x.author))?.author;
          const label = call[1] + ' 叫了 ' + (NAME[to] || '群成员');
          entries.push({ key: 'relay' + i.id, sig: call[1] + ':' + to, make: () => ({ node: relayNode(idOf(call[1]), to, label) }) });
          prev = null; continue;
        }
        if (/^\s*(?:<USER_REQUEST>\s*)?(?:【角色 · [^】]*】[\s\S]*?【角色说明到此】\s*)?【交接卡 · 多人续答 · /.test(i.text)) continue;
      }
      if (i.author === 'user') prev = null; else head(i);
      entries.push({ key: 'm' + i.id, sig: [i.ord, i.author, i.createdAt, i.text].join('\0'), make: () => ({ node: messageNode(i) }) });
    } else {
      entries.push({ key: 'o' + i.id, sig: [i.ord, i.kind, i.text].join('\0'), make: () => {
        const d = el('details', 'act'); d.dataset.ord = i.ord; d.append(el('summary', '', i.kind === 'unknown' ? '不认识的记录：' + i.text : '系统提示'));
        if (i.kind !== 'unknown') d.append(el('pre', '', i.text || ''));
        return { node: d };
      } });
      prev = null;
    }
  }
  flush();
  if (S.newer) entries.push({ key: 'newer', sig: '', make: moreButton('更新的内容', 'newer') });
  if (!S.items.length && !S.run?.active && !(S.run?.runs?.length)) entries.push({ key: 'empty', sig: '', make: () => ({ node: emptyNode() }) });
  reconcile(view.box, entries, view.cache);
  headMoods(S.run?.active);
  updateTools();
}
// 只有正在答的那张脸会动，别的都静着
function headMoods(act) {
  const heads = [...$('msgs').querySelectorAll('.head')], last = heads.pop();
  for (const h of heads) h.firstChild.classList?.remove('live');
  const f = last?.querySelector('.face'), who = PROVIDERS.find(p => last?.classList.contains('p-' + p));
  if (!f) return;
  const run = S.run?.runs?.[0], block = act?.live?.at(-1);
  const mood = act ? block?.kind === 'text' ? 'write' : 'think' : run?.provider === who && run.status === 'error' ? 'error' : run?.provider === who && Date.now() - (run.endedAt || 0) < 600000 ? 'done' : 'idle';
  f.classList.toggle('live', !!act);
  const from = act || (run?.provider === who ? run : null);
  if (from) { // 型号、想多深写在名字旁边；为什么选这一档，悬停看
    const effort = EFFORT[from.effort] || from.effort, text = [from.model && modelName(from.model), effort].filter(Boolean).join(' · ');
    let tag = last.querySelector('small');
    if (!tag && text) last.append(tag = el('small'));
    if (tag && text) { tag.textContent = text; tag.title = from.pick?.reason || '' }
  }
  setMood(f, who, mood, act?.runId || '');
}
const EFFORT = { off: '关', low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高' };
function modelNote(run) {
  const name = [run.model ? modelName(run.model) : '默认模型', EFFORT[run.effort] || run.effort].filter(Boolean).join(' · ');
  const show = S.thread?.providers?.length > 1 || run.role || S.thread?.role || S.run?.runs?.some(r => r.role);
  const prefix = show ? [NAME[run.provider], roleTitles(true)[run.role]].filter(Boolean).join(' · ') : '';
  return el('p', 'run-note', (prefix ? prefix + ' · ' : '') + name + (run.pick?.reason ? ' · ' + run.pick.reason : ''));
}
/* ---- 直播：只更新变的那一块 ---- */
// 按空行（围栏外）把 markdown 切成段：写完的段内容不再变，渲染一次就留着；切法不影响渲染结果（空行本来就会断开段落和列表）
function splitMd(text) {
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
function setMd(rec, text) {
  const segs = splitMd(text), old = rec.segs; let i = 0;
  while (i < segs.length - 1 && i < old.length && old[i].text === segs[i]) i++;
  // 代码还在往下写时保留原来的文本节点和选区。
  const box = old[i]?.nodes[0];
  if (box?.classList.contains('code-box') && segs[i]?.startsWith(old[i].text)) {
    const code = box.querySelector('code'), lines = segs[i].split('\n');
    const next = codeBlock(lines).text;
    if (next.startsWith(code.textContent)) {
      if (code.firstChild) code.firstChild.appendData(next.slice(code.textContent.length));
      else code.textContent = next;
      old[i].text = segs[i]; i++;
    }
  }
  for (let j = i; j < old.length; j++) for (const n of old[j].nodes) n.remove();
  rec.segs = old.slice(0, i);
  for (let j = i; j < segs.length; j++) { const f = markdown(segs[j]); panel.link(f); const nodes = [...f.childNodes]; rec.body.append(f); rec.segs.push({ text: segs[j], nodes }) }
}
function userBlock(text, carried) {
  const clean = userMessage(text), a = el('article', reviewAuthor(clean) ? 'msg feedback' : 'msg user p-user'), w = el('div', 'who'), bd = el('div', 'body');
  if (reviewAuthor(clean)) { w.append(el('b', '', reviewAuthor(clean))); a.append(w) } else a.append(el('span', 'vh', '你说：'));
  bd.append(markdown(clean)); a.append(bd);
  const extra = carried && carriedNode(carried);
  if (extra) a.append(extra);
  messageTools(a, null, clean, true);
  return a;
}
let lv = { run: null, cache: new Map() }, shownUsers = new Map(), seenFor = null, seenN = 0, seenSet = null, liveFrame = 0;
// 最近 60 条已落库消息，用来给直播去重
function seenOf() {
  if (seenFor !== S.items || seenN !== S.items.length) {
    seenSet = new Set();
    for (const i of S.items.slice(-60)) {
      if (i.kind !== 'message') continue;
      const t = (i.author === 'user' ? userMessage(i.text) : (i.text || '')).trim();
      if (t) seenSet.add(i.author + '\0' + t);
    }
    seenFor = S.items; seenN = S.items.length;
  }
  return seenSet;
}
const scheduleLive = () => { if (!liveFrame) liveFrame = requestAnimationFrame(() => { liveFrame = 0; renderLive(); latest() }) };
// 这一轮刚结束：先把直播内容留着，等落库的内容到了（去重后直播块自然消失）再撤，中间不空、不重复
function holdLive(id, act) {
  clearTimeout(S.hold?.timer);
  S.hold = { id, act, timer: setTimeout(() => { if (S.hold?.act === act) { S.hold = null; renderLive() } }, 5000) };
}
const dropHold = () => { clearTimeout(S.hold?.timer); S.hold = null };
function renderLive() {
  const m = $('msgs'), end = atEnd();
  let act = !S.newChat && !S.newer && S.run?.active || null, held = false;
  if (!act && S.hold && S.hold.id === S.cur && !S.newChat && !S.newer) { act = S.hold.act; held = true }
  if (!act) { headMoods(null); liveEl.replaceChildren(); lv = { run: null, cache: new Map() }; shownUsers = new Map(); renderPending(); return }
  if (lv.run !== act.runId) lv = { run: act.runId, cache: new Map() };
  const prov = act.provider || S.thread?.provider || '', seen = seenOf(), entries = [];
  const past = S.items.findLast(i => i.kind === 'message' || i.kind === 'tool'); // 前半截已经落库、头也挂过了，就接着写
  let headed = !!past && past.author === prov && past.createdAt >= act.startedAt, hasText = false, group = null; shownUsers = new Map();
  const head = () => { if (headed) return; headed = true; entries.push({ key: 'h', sig: prov + (act.model || ''), make: () => ({ node: headNode(prov, act.model, 'think', act.runId) }) }) };
  const flush = last => {
    if (!group) return;
    const g = group; group = null; head();
    const now = last && !held ? steps.doing(g.list.at(-1).text) : '';
    entries.push({ key: 'l' + g.at, sig: [g.list.length, last && !held, g.list.at(-1).text].join('\0'), make: old => ({ node: toolGroup(g.list.map(steps.fromLive), openAct(old), now) }) });
  };
  if (act.relay?.from && !seen.has(prov + '\0' + act.live.find(b => b.kind === 'text')?.text?.trim())) {
    entries.push({ key: 'relay', sig: act.runId, make: () => ({ node: relayNode(act.relay.from, prov, NAME[act.relay.from] + ' 叫了 ' + NAME[prov], true) }) });
  }
  (act.live || []).forEach((b, i) => {
    if (b.kind !== 'tool') flush();
    if (b.kind === 'user') {
      const norm = stripReq(b.text).trim();
      if (!norm || seen.has('user\0' + norm)) return;
      shownUsers.set(norm, (shownUsers.get(norm) || 0) + 1);
      const carried = i === 0 ? act.decisions : '';
      entries.push({ key: 'u' + i, sig: b.text + '\0' + carried, make: () => ({ node: userBlock(b.text, carried) }) }); headed = false;
    } else if (b.kind === 'text') {
      const norm = (b.text || '').trim();
      if (!norm) return;
      hasText = true;
      if (seen.has(prov + '\0' + norm)) { for (let k = entries.length; k--;) if (entries[k].key[0] === 'l') entries.splice(k, 1); return } // 这句已经进了记录，它前面的步骤也在记录里
      head();
      entries.push({ key: 't' + i, sig: b.text, update: r => setMd(r, b.text), make: () => {
        const a = el('article', `msg ${prov} p-${prov}`), bd = el('div', 'body');
        a.append(bd);
        const r = { node: a, body: bd, segs: [] }; setMd(r, b.text); return r;
      } });
    } else if (b.kind === 'tool') (group ??= { at: i, list: [] }).list.push(b);
  });
  flush(true);
  // 话都已经在记录里了，剩下的工具行也一起撤
  if (held && !entries.some(e => e.key[0] === 'u' || e.key[0] === 't')) { dropHold(); liveEl.replaceChildren(); lv.cache.clear(); renderPending(); return }
  if (!held) {
    const state = act.status === 'finishing' ? '正在存改动…' : act.status === 'stopping' ? '正在停止…' : !hasText ? (act.status === 'starting' ? (act.auto && !act.pick ? '正在判断难度…' : '正在启动…') : '正在处理…') : '';
    if (state) head();
    if (state) entries.push({ key: 'state', sig: state, make: () => ({ node: el('p', 'live-state', state) }) });
  }
  m.querySelector('.empty')?.remove();
  reconcile(liveEl, entries, lv.cache);
  headMoods(held ? null : act);
  renderPending();
  if (end) m.scrollTop = m.scrollHeight;
}
// 刚发出去、还没在直播或记录里出现的话：先画在这里
let pendCache = new Map(), pendId = 0;
function renderPending() {
  const k = draftKey(), act = S.run?.active, entries = [], shown = [];
  for (const p of S.pending) {
    if (p.key !== k) continue;
    const norm = p.text.trim();
    if ((shownUsers.get(norm) || 0) > p.base || S.items.some(i => i.ord > p.ord && i.kind === 'message' && i.author === 'user' && userMessage(i.text).trim() === norm)) p.done = true; // 别处已经显示了
    else shown.push(p);
  }
  S.pending = S.pending.filter(p => !p.done);
  for (const p of shown) entries.push({ key: p.id, sig: p.text, make: () => ({ node: userBlock(p.text) }) });
  const starting = shown.length && !act;
  if (starting) entries.push({ key: 'state', sig: '', make: () => ({ node: el('p', 'live-state', '正在启动…') }) });
  reconcile(pendEl, entries, pendCache);
  runFootEl.hidden = reviewEl.hidden = !!starting; // 旧的一轮小结先藏起来，免得夹在新话和回答之间
}
function reviewAuthor(text) {
  const help = /^【帮忙结果 · (GPT|Claude|Gemini) · ([^】]+)】/.exec(text);
  if (help) return help[1] + '（' + help[2] + '）的回答';
  const m = /^【复核意见 · ([^\r\n]{1,20}) · 第 [12] 次】/.exec(text);
  return m && m[1] + ' 的复核意见';
}
const reviewBusy = r => ['reviewing', 'fixing'].includes(r?.status);
function renderReview() {
  const id = S.cur, token = S.token, v = S.run?.review, r = S.run?.runs?.[0];
  const old = reviewEl.dataset.id === v?.id + v?.status && reviewEl.querySelector('details'), expanded = old ? old.open : v?.status === 'needs_you';
  reviewEl.replaceChildren();
  if (!id || S.newChat || S.newer || !S.run?.canSend) return;
  const post = (box, title, route, data = {}) => {
    const b = el('button', '', title);
    b.type = 'button';
    b.onclick = async () => {
      if (token !== S.token || S.cur !== id) return;
      b.disabled = true;
      try {
        await api('/api/' + route, data, 'POST');
        if (token === S.token && S.cur === id) loadRun(id, token);
      } catch (e) {
        if (token === S.token && S.cur === id) { setErr(e.message); b.disabled = false }
      }
    };
    box.append(b);
  };
  if (v) {
    const ai = NAME[v.reviewer] || 'AI', d = el('details', 'run-card team');
    const decision = /(你选了就这样|已按你的选择修改)。$/.exec(v.note || '')?.[0];
    const labels = v.kind === 'help' ? {
      reviewing: '正在请 ' + ai + '（' + (roleTitles(true)[v.role] || '普通') + '）帮忙…', fixing: '正在把回答发回去，接着做…',
      passed: '已请 ' + ai + ' 帮忙，接着做完了', stopped: '已停止请教', error: (v.opinion ? '对方答了，但没接着做完：' : '没请成：') + (v.note || '请看详情')
    } : { reviewing: ai + ' 正在复核…', fixing: ai + ' 挑出问题，' + (NAME[curProvider()] || '执行者') + ' 正在改',
      passed: decision || (v.minor ? '复核通过，有 ' + v.minor + ' 个小问题' : '复核通过'), /* 你拍板的不能写成复核通过 */ needs_you: '要你定：' + ((v.note || '').split('\n').at(-1) || '复核有疑问。'),
      stopped: '复核已停', error: '复核出错了' };
    reviewEl.dataset.id = v.id + v.status;
    d.open = !!expanded;
    const top = el('summary'), pair = el('span', 'pair'), busy = reviewBusy(v), from = v.kind === 'help' || v.status === 'fixing' ? curProvider() : v.reviewer, to = from === v.reviewer ? curProvider() : v.reviewer;
    const mood = p => busy && p === (v.status === 'fixing' ? curProvider() : v.reviewer) ? 'think' : v.status === 'needs_you' && p === v.reviewer ? 'wait' : v.status === 'passed' ? 'done' : v.status === 'error' ? 'error' : 'listen';
    for (const p of [from, to]) if (PROVIDERS.includes(p)) pair.append(face(p, mood(p), { size: 28, key: v.id, live: busy && mood(p) === 'think' }));
    top.append(pair, el('span', '', labels[v.status]));
    d.append(top);
    const included = v.kind === 'help' ? v.status === 'error' :
      (v.status === 'needs_you' && !v.note?.includes('\n')) || (v.status === 'passed' && v.note === decision);
    if (v.note && !included) d.append(el('p', 'note', v.note));
    if (v.opinion) d.append(el('pre', '', v.opinion));
    if (v.threadId) {
      const jump = el('button', '', v.kind === 'help' ? '看帮忙会话' : '看复核会话');
      jump.onclick = () => open(v.threadId, null, id);
      d.append(jump);
    }
    const card = el('div', 'team-card');
    card.append(d);
    reviewEl.append(card);
    if (v.kind !== 'help' && v.status === 'needs_you') {
      const actions = el('div', 'review-actions ask');
      post(actions, '就这样', 'reviews/' + v.id + '/resolve', { action: 'accept' });
      if (v.opinion) post(actions, '让它按意见改', 'reviews/' + v.id + '/resolve', { action: 'fix' });
      card.append(actions);
    } else if (v.minor && !S.run.active) {
      const actions = el('div', 'review-actions');
      post(actions, '让它改小问题', 'reviews/' + v.id + '/resolve', { action: 'fix' });
      card.append(actions);
    }
  }
  if (!S.run.active && r?.status === 'done' && !reviewBusy(v) && v?.status !== 'needs_you')
    post(reviewEl, '请别的 AI 复核', 'runs/' + r.id + '/review');
}
const claim = Math.random().toString(36).slice(2); // 这个窗口的记号，回信丢了能再领同一批
function recovery(box, run) {
  if (run.unsent?.length) {
    const row = el('div', 'run-row'), btn = el('button', '', '放回输入框');
    row.append('有 ' + run.unsent.length + ' 句话没发出去', btn);
    box.append(row);
    btn.onclick = async () => {
      const key = draftKey();
      btn.disabled = true;
      try {
        const { unsent } = await api('/api/runs/' + run.id + '/unsent/clear', { key: claim }, 'POST');
        if (unsent.length) putBack(key, unsent.join('\n\n'));
        delete run.unsent;
        if (S.cur) await loadRun(S.cur, S.token);
      } catch { btn.disabled = false; setErr('没能放回，请再点一次。') }
    };
  }
  if (run.quota) {
    const row = el('div', 'run-row'), btn = el('button', '', '换一家接着做');
    const at = time(run.quota.resetsAt);
    row.append('额度用完了，大约 ' + at + ' 恢复', btn);
    btn.onclick = () => {
      const now = S.thread?.provider, other = PROVIDERS.find(id => id !== run.provider && providerInfo(id)?.ok);
      if (now && now !== run.provider) setErr('现在就是 ' + NAME[now] + ' 在接着聊，直接发就行。');
      else if (other) choose('p:' + other);
      else setErr('没找到别家能用的 AI。');
      $('input').focus();
    };
    box.append(row);
  }
}
function renderRunFoot() {
  updateTools();
  const m = $('msgs'), end = atEnd();
  runFootEl.replaceChildren();
  renderReview();
  if (end) m.scrollTop = m.scrollHeight;
  if (S.newChat || S.newer || S.run?.active || !S.run?.runs?.length) return;
  const r = S.run.runs[0], files = r.changedFiles || [];
  if (S.run.runs.length === 1 && !('model' in r) && !r.pick && !files.length && !r.canUndo && !r.undone && r.status !== 'error' && r.status !== 'interrupted') return;
  const card = el('div', 'run-card');
  const earlier = S.run.runs.slice(1);
  if (earlier.length) {
    const history = el('details', 'run-history');
    history.append(el('summary', '', '前几轮'));
    for (const run of earlier) {
      const line = modelNote(run);
      line.prepend(time(run.startedAt) + ' · ');
      if (run.error) line.append(el('span', 'bad', ' · ' + steps.plainError(run.error)));
      const changed = el('details', 'run-files');
      changed.append(el('summary', '', '改了 ' + run.changedFiles.length + ' 个文件'));
      for (const f of run.changedFiles) changed.append(panel.fileButton(f.path, run.id));
      line.append(changed);
      if (run.undone) line.append('已撤回');
      else if (run.canUndo) {
        const btn = el('button', 'undo-btn', '撤回');
        btn.setAttribute('aria-label', '撤回 ' + time(run.startedAt) + ' 的改动');
        btn.onclick = () => undoRun(run.id, btn);
        line.append(btn);
      }
      history.append(line); recovery(history, run);
    }
    history.open = earlier.some(run => run.unsent?.length);
    card.append(history);
  }
  if (r.status === 'error') card.classList.add('wrong');
  if (r.status === 'error' && !r.quota) card.append(el('p', 'bad', steps.plainError(r.error) || '这一轮出错了。'));
  else { // 停止或正常结束的，也可能有没发出去的话要告诉用户
    if (r.status === 'interrupted') card.append(el('p', 'run-note', '已停止'));
    if (r.error) card.append(el('p', 'bad', r.error));
  }
  recovery(card, r);
  if (files.length || r.canUndo || r.undone) {
    const rrow = el('div', 'run-row');
    if (files.length) {
      const det = el('details', 'run-files');
      det.append(el('summary', '', `这一轮改了 ${files.length} 个文件`));
      const ul = el('ul');
      for (const f of files) {
        const li = el('li');
        li.append(el('span', 'st st-' + f.status, FILE_ST[f.status] || f.status), panel.fileButton(f.path, r.id));
        ul.append(li);
      }
      det.append(ul); rrow.append(det);
    }
    if (r.undone) rrow.append(el('span', 'run-undone', '已撤回'));
    else if (r.canUndo) {
      const btn = el('button', 'undo-btn', '撤回这一轮'); btn.type = 'button';
      btn.onclick = () => undoRun(r.id, btn);
      rrow.append(btn);
    }
    card.append(rrow);
  }
  m.querySelector('.empty')?.remove();
  runFootEl.append(card);
  if (end) m.scrollTop = m.scrollHeight;
}
let editing = null;
function renderHead() {
  panel.session(S.newChat ? null : S.cur);
  renderPins();
  if (editing && editing !== S.thread?.id) finishName(false);
  $('more').hidden = !S.thread;
  const t = S.thread;
  $('tags').hidden = $('export').hidden = !t;
  $('another').hidden = !t;
  $('parent').hidden = !t?.parent;
  if (t?.parent) {
    $('parent').textContent = '来自：《' + cleanTitle(t.parent.title) + '》';
    $('parent').onclick = () => open(t.parent.id);
  }
  drawContext(t?.context);
  $('head').hidden = !t && !S.newChat;
  headFace();
  if (S.newChat) {
    $('title').textContent = '新会话'; $('title').title = '新会话'; document.title = '新会话 · AI 总管';
    $('meta').textContent = ''; $('back-flow').hidden = $('open-flow').hidden = $('pin').hidden = $('rename').hidden = $('archive').hidden = true;
    return;
  }
  if (!t) return;
  $('back-flow').hidden = !S.fromFlow && !S.fromTalk; $('back-flow').textContent = S.fromTalk ? '回到原对话' : '回到流程图'; $('open-flow').hidden = !!S.fromFlow;
  $('pin').hidden = $('rename').hidden = $('archive').hidden = false;
  $('title').textContent = cleanTitle(t.title); $('title').title = t.title || ''; document.title = cleanTitle(t.title) + ' · AI 总管';
  $('meta').textContent = projectName(t.project); $('meta').title = [NAME[t.provider], FROM[t.origin], projectName(t.project)].filter(Boolean).join(' · ');
  $('pin').textContent = t.pinned ? '取消置顶' : '置顶'; $('pin').dataset.icon = t.pinned ? 'pinned' : 'pin'; $('archive').textContent = t.archived ? '取消归档' : '归档';
}
// 标题左边的脸跟着这个会话的状态走
function headFace() {
  const t = S.newChat ? null : S.thread, box = $('head-face');
  const act = S.run?.active, last = S.run?.runs?.[0], review = S.run?.review;
  const mood = !t ? '' : act ? act.status === 'starting' ? 'listen' : 'think' : marks.get(t.id) === 'needs_you' ? 'wait' : last?.status === 'error' ? 'error' :
    last?.status === 'done' && Date.now() - (last.endedAt || 0) < 600000 ? 'done' : Date.now() - t.updatedAt > 3600000 ? 'sleep' : 'idle';
  const who = !t ? [] : t.grp ? t.grp.members : [act?.provider || t.provider], sig = who + mood;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig; box.hidden = !who.length;
  box.replaceChildren(...who.filter(p => NAME[p] && p !== 'jev').map(p => face(p, act && t.grp && act.provider !== p ? 'listen' : mood, { size: 26, key: t.id, live: who.length === 1, label: NAME[p] + (stateLabels[marks.get(t.id)] ? '，' + stateLabels[marks.get(t.id)] : '') })));
}
const atEnd = () => { const m = $('msgs'); return m.scrollHeight - m.scrollTop - m.clientHeight < 120 };
let runVersion = 0;
let liveSeq = 0; // 直播事件的计数：请求期间来过事件，事件比这次返回的更新
async function loadRun(id, token) {
  const version = ++runVersion, seq = liveSeq;
  try {
    const r = await api(`/api/threads/${id}/run`);
    if (version !== runVersion) return;
    if (seq !== liveSeq && S.cur === id && S.run) r.active = S.run.active;
    setRunning(id, !!r.active);
    if (token !== S.token || S.cur !== id || S.newChat) return;
    const was = S.run?.active;
    S.run = r;
    const latestRun = r.runs?.[0];
    if (!r.active && latestRun) panel.finished(latestRun.id, latestRun.changedFiles?.length);
    $('back-compare').hidden = !r.compareId;
    if (was && !r.active) holdLive(id, was); else if (r.active) dropHold(); // 事件漏了也不让内容一下子消失
    markSeen();
    const last = r.active || r.runs[0]; // 上一轮是手动选的就接着用，不悄悄换
    const draft = S.drafts.get(id);
    if (S.thread && last && !last.pick && !last.auto && !draft?.picked && !draft?.who &&
        !pendingSwitch() && (!last.provider || last.provider === curProvider())) {
      S.drafts.set(id, { ...draft, text: $('input').value, picked: true, inherited: true, model: last.model || '', effort: last.effort || '' });
      renderModels();
    }
    headFace(); renderComposer(); renderLive(); renderRunFoot();
  } catch { }
}
async function open(id, ord, fromFlow = null, initial = null, fromTalk = null) {
  if (!memory.confirmLeave()) return;

  setUnread(id, false);
  storeLocal('thread', id);
  $('branch').close(); $('card').close();
  $('editor').close();
  $('download').close();
  decisions.closeDialogs(); decisions.clearHint(); decisions.dismissFloat(); schedules.closeDialogs();
  saveDraft(); saveView();
  leaveFlows(); dropHold();
  silence();
  const token = ++S.token, cached = ord == null && views.get(id);
  views.delete(id);
  view = cached?.view || newView(); shownUsers = new Map();
  Object.assign(S, { cur: id, fresh: false, newChat: false, run: null, items: cached?.items || [], older: cached?.older || false, newer: false, fromFlow: fromFlow || null, fromTalk, thread: cached?.thread || S.threads.find(t => t.id === id) || null });
  document.body.classList.add('reading');
  $('newbox').hidden = true; $('stage').hidden = false; $('latest').hidden = true;
  liveEl.replaceChildren(); lv = { run: null, cache: new Map() }; runFootEl.replaceChildren(); reviewEl.replaceChildren();
  mount();
  setErr(''); renderList(); renderHead(); restoreDraft(); renderComposer(); renderPending();
  if (cached) { const m = $('msgs'); m.scrollTop = cached.end ? m.scrollHeight : cached.y } // 先用上次画好的，下面再更新
  loadRun(id, token);
  try {
    const r = initial || await api(`/api/threads/${id}/items?limit=100${ord != null ? '&around=' + ord : ''}`); if (token !== S.token) return; // 期间又点了别的会话
    Object.assign(S, { thread: r.thread, items: r.items, older: r.hasOlder, newer: r.hasNewer });
    decisions.onThreadOpen(r.thread, r.items);
    renderHead(); renderItems(); renderModels(); renderComposer(); renderLive(); renderRunFoot();
    markSeen();
    const m = $('msgs'), hit = ord != null && m.querySelector(`[data-ord="${ord}"]`);
    if (hit) { hit.classList.add('hit'); hit.scrollIntoView({ block: 'center' }) } else if (!cached || cached.end) m.scrollTop = m.scrollHeight;
    latest();
  } catch { if (token === S.token) { S.thread = null; S.run = null; renderHead(); renderComposer(); view = newView(); mount(); view.box.append(el('p', 'empty', '没读到这个会话，再点一次试试。')) } }
}
async function more(dir) {
  if (S.busy || !S.items.length) return; S.busy = true; const token = S.token, version = itemsVersion, m = $('msgs');
  try {
    const r = await api(`/api/threads/${S.cur}/items?limit=100&${dir === 'older' ? 'before=' + S.items[0].ord : 'after=' + S.items.at(-1).ord}`); if (token !== S.token || version !== itemsVersion) return;
    const h = m.scrollHeight, y = m.scrollTop;
    if (dir === 'older') { S.items = [...r.items, ...S.items]; S.older = r.hasOlder } else { S.items.push(...r.items); S.newer = r.hasNewer }
    S.thread = r.thread; renderHead(); renderModels(); renderComposer();
    renderItems(); renderLive(); renderRunFoot(); latest(); m.scrollTop = dir === 'older' ? y + m.scrollHeight - h : y;
  } finally { S.busy = false }
}
// 消息顺序整体变过，手上的旧顺序号作废
let itemsVersion = 0; // 重排前发出的分页和增量请求，回来就丢掉
function setThread(thread) {
  const changed = JSON.stringify(thread.grp) !== JSON.stringify(S.thread?.grp) || thread.provider !== S.thread?.provider || thread.role !== S.thread?.role;
  S.thread = thread; renderHead();
  if (changed) { renderModels(); renderComposer() } // 下拉必须和实际要发给谁一致；没换人就别重建，免得正点着就收起来
}
async function reloadItems() {
  itemsVersion++;
  if (!S.cur || S.newChat || !S.items.length) return;
  const token = S.token, version = itemsVersion, m = $('msgs'), end = atEnd() && !S.newer, y = m.scrollTop;
  const top = m.getBoundingClientRect().top, seen = [...m.querySelectorAll('[data-ord]')].find(n => n.getBoundingClientRect().bottom > top);
  const anchor = S.items.find(i => i.ord === +seen?.dataset.ord), offset = seen?.getBoundingClientRect().top;
  const limit = Math.min(300, Math.max(100, S.items.length)), around = S.newer && anchor ? '&around=' + anchor.ord : ''; // 在看中间一段就还取这附近
  const r = await api(`/api/threads/${S.cur}/items?limit=${limit}${around}`); if (token !== S.token || version !== itemsVersion) return;
  Object.assign(S, { items: r.items, older: r.hasOlder, newer: r.hasNewer }); setThread(r.thread);
  renderItems(); renderLive(); renderRunFoot();
  const now = anchor && S.items.find(i => i.id === anchor.id), node = now && m.querySelector(`[data-ord="${now.ord}"]`);
  if (end) m.scrollTop = m.scrollHeight; else if (node) m.scrollTop += node.getBoundingClientRect().top - offset; else m.scrollTop = y;
  latest();
}
// 正在看的会话有新内容：在底部就跟着走，往上翻着就只提示
async function refresh() {
  if (!S.cur || S.newChat || S.newer) { latest(); return }
  const token = S.token, version = itemsVersion, end = atEnd(), y = $('msgs').scrollTop, opened = $('msgs').querySelector('details[open]');
  const from = S.items.length ? S.items[Math.max(0, S.items.length - 60)].ord - 1 : -1; // 最近几条的工具结果可能刚补上，一起重取
  const r = await api(`/api/threads/${S.cur}/items?limit=300&after=${from}`); if (token !== S.token || version !== itemsVersion) return;
  const before = S.items.at(-1)?.ord ?? -1, grew = r.items.some(i => i.ord > before);
  S.items = [...S.items.filter(i => i.ord <= from), ...r.items]; S.newer = r.hasNewer; setThread(r.thread);
  decisions.onItemsRefresh(r.thread, S.items);
  renderItems(); renderLive(); // 按 key 原地更新，选中的字和展开的块不受影响
  if (grew || !opened) renderRunFoot(); // 用户正展开着东西、又没有新内容，就别重画小结
  if (end) $('msgs').scrollTop = $('msgs').scrollHeight; else { $('msgs').scrollTop = y; latest(grew) }
}

/* ---- 输入区 ---- */
const draftKey = () => S.newChat ? '__new__' : S.cur;
const currentWho = () => roleConfig(S.thread?.role) ? 'r:' + S.thread.role : 'p:' + (S.newChat ? S.newProvider || shown()[0] : S.thread?.provider || '');
const comparing = () => S.newChat && selected() === 'compare';
function selected() {
  const who = S.drafts.get(draftKey())?.who || currentWho();
  return roleId(who) && !roleConfig(roleId(who)) ? currentWho() : who;
}
// 选好的角色被别的窗口删了：不能悄悄当普通会话发，只读的会变成能改文件
function lostRole() {
  const key = roleId(S.drafts.get(draftKey())?.who);
  return !!key && !roleConfig(key) && key !== S.thread?.role;
}
function whoFor(id) {
  const key = roleId(selected());
  return key && !roleConfig(key)?.provider ? 'r:' + key + ':' + id : 'p:' + id;
}
function target(who) {
  if (who === 'compare') return { provider: availableMembers().find(canRead), role: null };
  if (who === 'group') return { provider: groupInfo()?.host, role: null };
  const role = roleId(who), config = roleConfig(role);
  if (role && !config?.provider) {
    const provider = who.split(':')[2] || (S.newChat ? S.newProvider : S.thread?.provider) || shown()[0];
    return { role: config ? role : null, provider };
  }
  if (S.thread && who === currentWho() && (!role || shown().includes(S.thread.provider))) return { role, provider: S.thread.provider }; // 设置里后来改了角色配的 AI，不能连带改掉旧会话
  return { role, provider: role ? effectiveRole(role).provider : who.slice(2) };
}
const curProvider = () => target(selected()).provider;
const pendingSwitch = () => !groupInfo() && !S.newChat && (target(selected()).role !== target(currentWho()).role || curProvider() !== S.thread?.provider);
const providerInfo = id => S.options?.providers?.find(p => p.id === id);
function availableMembers() {
  return shown().filter(id => S.options ? providerInfo(id)?.ok : true);
}
function groupInfo() {
  return S.newChat ? selected() === 'group' && S.newGroup : S.thread?.grp;
}
function groupFields(box, initial, change) {
  box.replaceChildren();
  const fields = el('div', 'group-fields'), host = el('select'), label = el('label', '', '主持人');
  const checks = [];
  function update() {
    const members = checks.filter(c => c.checked).map(c => c.value);
    const wanted = host.value || initial.host;
    host.replaceChildren(...members.map(id => new Option(memberName(id), id)));
    if (members.includes(wanted)) host.value = wanted;
    change({ members, host: host.value });
  }
  for (const id of PROVIDERS.filter(p => shown().includes(p) || initial.members.includes(p))) {
    const check = el('input'), row = el('label', 'p-' + id);
    check.type = 'checkbox'; check.value = id; check.checked = initial.members.includes(id);
    check.disabled = !check.checked && !providerInfo(id)?.ok;
    check.onchange = update;
    checks.push(check); row.append(check, memberName(id)); fields.append(row);
  }
  host.onchange = update;
  label.append(host); fields.append(label); box.append(fields); update();
}

let editingGroup, editingId;
$('members').onclick = () => {
  editingId = S.cur;
  $('group-error').textContent = '';
  groupFields($('edit-members'), S.thread.grp, g => {
    editingGroup = g; $('group-save').disabled = g.members.length < 2;
  });
  $('group-edit').showModal();
};
$('group-cancel').onclick = () => $('group-edit').close();
$('group-save').onclick = async () => {
  try {
    const id = editingId, { grp } = await api('/api/threads/' + id + '/group', editingGroup, 'POST');
    $('group-edit').close();
    if (id === S.cur && S.thread) setThread({ ...S.thread, grp });
    lazyThreads();
  } catch (e) { $('group-error').textContent = e.message }
};

const normalHint = () => (S.newChat ? comparing() ? '想让它们同时答什么？' : '想做什么？' : '接着说…') + (settings.sendKey === 'ctrl-enter' ? '（Ctrl / ⌘ + Enter 发送）' : '');
const composer = initComposer({ $, el, NAME, leftOf: id => leftOf(id), openSettings: () => $('settings-btn').click() });
function renderGroup() {
  const g = groupInfo(), act = S.run?.active, head = $('members');
  head.hidden = !g || S.newChat;
  $('who').hidden = S.newChat || !!g;
  $('model').hidden = !!g || comparing();
  $('cooperate').hidden = !!g || comparing();
  if (g || comparing()) $('effort').hidden = true;
  $('tray').hidden = !S.newChat;
  $('mention').hidden = !g;
  composer.sync(g ? g.host : comparing() ? '' : curProvider());
  $('input').placeholder = g ? '说点什么，' + NAME[g.host] + ' 先答，打 @ 点别人' : normalHint();
  $('group-state').hidden = !g || !act;
  if (!g) { $('mentions').hidden = true; return }
  head.disabled = !!act || reviewBusy(S.run?.review) || S.inflight.has(draftKey());
  if (S.newChat) return;
  head.replaceChildren();
  for (const id of [g.host, ...g.members.filter(x => x !== g.host)]) {
    if (!id) continue;
    if (head.childNodes.length) head.append(' · ');
    const label = NAME[id] + (id === g.host ? '（主持）' : '');
    head.append(act?.provider === id ? el('b', 'p-' + id, '● ' + label) : label);
  }
  head.dataset.n = g.members.length + ' 位';
  if (act) $('group-state').textContent = NAME[act.provider] + ' 正在答' + (act.relay?.n ? '（接力 ' + act.relay.n + '/3）' : '');
}

let mentionIndex = 0, mentionStart = 0;
function mentionMenu() {
  const ta = $('input'), menu = $('mentions'), g = groupInfo();
  const match = g && /(?<![\w./-])@([a-z]*)$/i.exec(ta.value.slice(0, ta.selectionStart));
  menu.replaceChildren(); menu.hidden = true;
  if (!match) return;
  const caret = ta.selectionStart;
  mentionIndex = 0; mentionStart = match.index;
  for (const id of g.members) {
    if (!(NAME[id] || id).toLowerCase().startsWith(match[1].toLowerCase())) continue;
    const button = el('button', 'p-' + id), first = !menu.childElementCount;
    button.append(face(id, first ? 'listen' : 'idle', { size: 26, key: id, live: first }), NAME[id]);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(first));
    button.onclick = () => {
      if (ta.selectionStart !== caret) return mentionMenu(); // 光标挪走了，别盖掉中间的字
      ta.setRangeText('@' + NAME[id] + ' ', mentionStart, ta.selectionEnd, 'end');
      menu.hidden = true; ta.focus(); saveDraft(); autoGrow();
    };
    menu.append(button);
  }
  menu.hidden = !menu.childElementCount;
}
function mentionKey(e) {
  const menu = $('mentions'), list = menu.children;
  if (menu.hidden || !list.length) return false;
  if (e.key === 'Escape') menu.hidden = true;
  else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) list[mentionIndex].click();
  else if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
    list[mentionIndex].setAttribute('aria-pressed', 'false');
    mentionIndex = (mentionIndex + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[mentionIndex].setAttribute('aria-pressed', 'true');
    for (const b of list) { // 点到谁谁竖起耳朵
      const on = b === list[mentionIndex], id = PROVIDERS.find(p => b.classList.contains('p-' + p)), f = b.querySelector('.face');
      f.classList.toggle('live', on); setMood(f, id, on ? 'listen' : 'idle', id);
    }
  } else return false;
  e.preventDefault(); return true;
}
$('mention').onclick = () => {
  const ta = $('input');
  ta.setRangeText(/[\w./-]$/.test(ta.value.slice(0, ta.selectionStart)) ? ' @' : '@', ta.selectionStart, ta.selectionEnd, 'end');
  ta.focus(); saveDraft(); mentionMenu();
};
$('input').onclick = mentionMenu;
$('input').onkeyup = e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) mentionMenu() };
$('input').onblur = e => {
  if (!$('mentions').contains(e.relatedTarget)) $('mentions').hidden = true;
};
$('mentions').onmousedown = e => e.preventDefault();

function fillWho(sel, value) {
  const group = el('optgroup'), ai = el('optgroup');
  group.label = '角色'; ai.label = 'AI';
  function add(box, label, key, id) {
    const o = new Option(label, key);
    o.disabled = !providerInfo(id)?.ok || needsRead(roleId(key)) && !canRead(id);
    box.append(o);
  }
  for (const [key, title] of Object.entries(roleTitles())) {
    const who = 'r:' + key, fixed = roleConfig(key).provider;
    const id = fixed ? target(who).provider : target(value).provider;
    add(group, title + ' · ' + (fixed ? memberName(id) : '谁来答都行'), fixed ? who : who + ':' + id, id);
  }
  for (const id of withCurrent(value.startsWith('p:') && value.slice(2))) add(ai, memberName(id), 'p:' + id, id);
  sel.replaceChildren(group, ai);
  const key = roleId(value);
  sel.value = key && !roleConfig(key)?.provider ? 'r:' + key + ':' + target(value).provider : value;
  if (!sel.value && key) sel.value = 'p:' + target(value).provider;
}
function choose(who) {
  if (S.newChat && who === 'group' && !S.newGroup) {
    const members = availableMembers();
    S.newGroup = { members, host: members.includes('claude') ? 'claude' : members[0] };
  }
  if (roleId(who) && !roleConfig(roleId(who))?.provider && !who.split(':')[2]) who += ':' + curProvider();
  if (S.newChat) S.newProvider = who === 'group' ? S.newGroup.host : target(who).provider;
  S.drafts.set(draftKey(), { ...S.drafts.get(draftKey()), text: $('input').value, who, picked: false });
  remember(draftKey());
  if (S.newChat) renderNewChat();
  renderModels(); renderComposer(); warm();
}
const warmAt = new Map();
// 换了答的人或模型：提前把命令行备好（失败不用管，同一会话同一选择 60 秒内只叫一次）
function warm() {
  const id = S.cur;
  if (groupInfo() || S.newChat || !id || !S.thread || !S.options || S.run?.canSend === false || S.run?.active) return;
  const { provider, role } = target(selected()); if (!providerInfo(provider)?.ok) return;
  const model = $('model').value, effort = $('effort').hidden ? '' : $('effort').value;
  const body = { provider, role: role || undefined, model: model && model !== 'auto' ? model : undefined, effort: effort || undefined };
  const key = JSON.stringify([id, body]), now = Date.now();
  if (now - (warmAt.get(key) || 0) < 60000) return;
  warmAt.set(key, now);
  if (warmAt.size > 50) for (const [k, t] of warmAt) if (now - t > 60000) warmAt.delete(k);
  api(`/api/threads/${id}/warm`, body, 'POST').catch(() => { });
}
function renderSwitch() {
  const busy = !!S.run?.active || reviewBusy(S.run?.review);
  const sending = S.inflight.has(draftKey());
  $('send').disabled = sending;
  $('who').disabled = busy || sending || !S.options;
  $('who').title = busy ? '等这一轮做完再换' : '';
  renderGroup();
  $('switch').hidden = !!groupInfo() || !S.thread || curProvider() === S.thread.provider;
  $('switch-note').textContent = '下一句起由 ' + NAME[curProvider()] + ' 接着答，会带上前面的摘要。';
}
function autoGrow() {
  const ta = $('input'), max = Math.round(window.innerHeight * 0.4);
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
  ta.style.overflowY = ta.scrollHeight > max ? 'auto' : 'hidden';
}
function showPics(list = [], box = $('pics')) {
  box.replaceChildren();
  for (const pic of list) {
    const row = el('div');
    if (pic.id) {
      const img = el('img');
      img.src = '/api/attachments/' + pic.id;
      img.alt = '已贴的图片';
      row.append(img);
    } else row.append(el('span', pic.error ? 'bad' : '', pic.error || '正在上传…'));
    const remove = el('button', 'ico', '删除');
    remove.type = 'button'; remove.dataset.icon = 'close'; remove.title = '删掉这张图';
    remove.onclick = () => { list.splice(list.indexOf(pic), 1); showPics(list, box) };
    row.append(remove);
    box.append(row);
  }
}
function attach(e) {
  const data = e.clipboardData || e.dataTransfer, files = [...data.files];
  // 从表格、网页复制时，剪贴板里字和图都有，要的是字
  if (!files.length || e.type === 'paste' && (data.getData('text/plain').trim() || !files.some(f => f.type.startsWith('image/')))) return;
  e.preventDefault();
  const plain = files.filter(f => !f.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif)$/i.test(f.name));
  if (desktop.inApp && plain.length && e.currentTarget !== $('first')) desktop.drop(plain);
  const other = e.currentTarget === $('first'), key = draftKey();
  if (other && branch.saving || !other && !key) return;
  if (!other) saveDraft();
  const owner = other ? branch : S.drafts.get(key), list = owner.pics ??= [];
  const box = other ? $('branch-pics') : $('pics');
  const error = msg => { if (other) $('branch-error').textContent = msg; else setErr(msg) };
  for (const file of files) {
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) continue;
    if (list.length >= 6) { error('一次最多贴 6 张图。'); break }
    if (file.size > 10 * 1024 * 1024) { error('每张图最多 10 MB。'); continue }
    const pic = {};
    list.push(pic);
    pic.ready = fetch('/api/attachments', { method: 'POST', headers: { 'x-ai-hub': '1' }, body: file })
      .then(async r => {
        const data = await r.json();
        if (r.ok) pic.id = data.id;
        else pic.error = data.message || '上传失败，请删掉再贴。';
      }).catch(() => { pic.error = '没传上去，请删掉再贴。' }).finally(() => {
        // 上传时可能已经切到别的会话，别把图画到另一份草稿里。
        if (branch?.pics.includes(pic)) showPics(branch.pics, $('branch-pics'));
        if (list === S.drafts.get(draftKey())?.pics) showPics(list);
      });
  }
  showPics(list, box);
}
$('input').onpaste = $('compose').ondrop = $('first').onpaste = $('first').ondrop = attach;
$('add-pic').onclick = () => $('pic-file').click();
$('pic-file').onchange = e => {
  attach({ type: 'pick', dataTransfer: { files: [...e.target.files] }, currentTarget: $('input'), preventDefault() { } });
  e.target.value = ''; $('input').focus();
};
let dragTimer;
document.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  $('compose').classList.add('dropping'); clearTimeout(dragTimer);
  dragTimer = setTimeout(() => $('compose').classList.remove('dropping'), 180); // 拖着时一直有事件，停了就是离开了
});
document.addEventListener('drop', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() });
const later = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a)?.catch?.(() => { }), ms) } };
// 上一轮自动带出的选项不占草稿名额。
function flushDrafts() {
  for (const key of dirty) {
    const name = 'draft:' + key;
    const raw = disk.get(key);
    if (raw) storeLocal(name, raw);
    else removeLocal(name);
    if (readLocal(name) !== (raw || '')) continue;
    written.set(key, raw || '');
    dirty.delete(key);
  }
}
const delayDrafts = later(flushDrafts, 300);
function remember(key, immediate = false) {
  const d = S.drafts.get(key);
  const value = d && clean(key, { ...d, picked: d.picked && !d.inherited, group: S.newGroup, savedAt: Date.now() });
  disk.set(key, value && JSON.stringify(value));
  dirty.add(key);
  if (immediate || S.inflight.has(key)) flushDrafts(); else delayDrafts();
}
function finishDraft(key) {
  flushDrafts();
  if (readLocal('draft:' + key) === (disk.get(key) || '')) remember(key, true);
}
window.addEventListener('pagehide', () => { saveDraft(); flushDrafts() });

function saveDraft() {
  const k = draftKey(); if (!k) return;
  const draft = S.drafts.get(k) || {};
  const changed = (draft.text || '') !== $('input').value;
  draft.text = $('input').value;
  S.drafts.set(k, draft);
  if (changed && (draft.text || dirty.has(k) || disk.get(k))) remember(k);
}
function restoreDraft() {
  const k = draftKey(), gone = lost.get(k);
  if (gone) {
    lost.delete(k);
    gone.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
    if (!S.drafts.get(k)?.text && gone[0].group) S.newGroup = gone[0].group;
    S.drafts.set(k, mergeDraft(S.drafts.get(k) || { ...gone[0], text: '' }, gone.map(d => d.text).filter(Boolean).join('\n')));
    remember(k, true);
    if (!dirty.has(k)) for (const d of gone) removeLocal(d.name);
    if (S.newChat) renderNewChat();
  }
  const d = S.drafts.get(k) || {};
  if (gone) setErr('上次这句没确认发出，先看看会话里有没有再发');
  if (d.err) { setErr(d.err); delete d.err } // 离开时发送失败的原因，回来补上
  showPics(d.pics);
  $('input').value = d.text || '';
  autoGrow();
  renderModels();
}
function renderModels() {
  const sel = $('model'), pId = curProvider(), d = S.drafts.get(draftKey());
  fillWho($('who'), selected());
  const role = effectiveRole(target(selected()).role);
  const prev = d?.picked ? d.model : role?.provider ? role.model : settings.autoPick ? 'auto' : '';
  const models = providerInfo(pId)?.models || [];
  sel.replaceChildren(el('option', '', '默认模型')); sel.firstChild.value = '';
  if (BUILTINS.includes(pId)) {
    const auto = new Option('自动', 'auto');
    if (pId === 'claude' && settings.claudePick === 'fixed') auto.dataset.note = '固定用 Opus 中档，设置里能改';
    sel.prepend(auto);
  }
  for (const m of models) { const o = el('option', '', m.name || m.id); o.value = m.id; sel.append(o) }
  sel.value = prev === 'auto' && BUILTINS.includes(pId) || models.some(m => m.id === prev) ? prev : '';
  renderEfforts(d?.picked ? d.effort : role?.effort);
}
function renderEfforts(wantEffort) {
  const ef = $('effort'), mId = $('model').value, pId = curProvider();
  const prev = wantEffort || '';
  const m = providerInfo(pId)?.models?.find(x => x.id === mId);
  const list = mId && m?.efforts?.length ? m.efforts : [];
  ef.hidden = comparing() || !!groupInfo() || !list.length;
  ef.replaceChildren(el('option', '', '默认强度')); ef.firstChild.value = '';
  for (const x of list) { const o = el('option', '', x); o.value = x; ef.append(o) }
  ef.value = list.includes(prev) ? prev : '';
  composer.sync();
}
function renderRunControls() {
  const run = !S.newChat && S.run?.active || null, act = run?.status === 'finishing' && !run.queued?.length ? null : run, stop = $('stop'), mode = $('mode'), qbox = $('queued');
  stop.hidden = !act && !reviewBusy(S.run?.review); mode.hidden = !act;
  if (!act) { stop.disabled = false; stop.textContent = '停止' }
  if (act) {
    const stopping = act.status === 'stopping';
    stop.disabled = stopping; stop.textContent = stopping ? '正在停止…' : '停止';
    const running = act.provider || S.thread?.provider, isGem = running === 'antigravity', kind = running + '-' + settings.busyMode;
    if (mode.dataset.kind !== kind) {
      mode.dataset.kind = kind; mode.replaceChildren();
      for (const [v, t] of isGem ? [['queue', '排队'], ['interrupt', '打断']] : [['steer', '插话'], ['queue', '排队'], ['interrupt', '打断']]) {
        const o = el('option', '', t); o.value = v; mode.append(o);
      }
      mode.value = isGem && settings.busyMode === 'steer' ? 'queue' : settings.busyMode;
    }
  } else delete mode.dataset.kind;
  renderSwitch();
  const q = act?.queued || [];
  qbox.hidden = !q.length; qbox.replaceChildren();
  if (q.length) {
    qbox.append(el('b', '', `排队中（${q.length} 条）：`));
    for (const item of q) {
      const line = el('div', 'queue-line');
      line.append(el('span', '', item.text));
      if (item.editable) for (const [icon, label] of [['edit', '改'], ['trash', '删']]) {
        const b = el('button', 'ico', label);
        b.type = 'button'; b.title = label; b.dataset.icon = icon;
        b.setAttribute('aria-label', label); b.disabled = taking.has(item.id);
        b.onclick = () => takeQueued(act.runId, item.id, icon === 'edit');
        line.append(b);
      }
      qbox.append(line);
    }
  }
}
function renderComposer() {
  const show = S.newChat || !!S.thread;
  $('members').hidden = !S.thread?.grp;
  $('mentions').hidden = true;
  $('foot').hidden = !show;
  if (!show) { $('members').hidden = true; return }
  const blocked = !S.newChat && S.run && S.run.canSend === false;
  $('carry-decisions').hidden = !S.thread || blocked;
  decisions.renderCarry(draftKey());
  $('compose').hidden = blocked; $('nosend').hidden = !blocked;
  if (blocked) $('nosend').textContent = S.run.reason || '这个会话不能继续发消息。';
  renderRunControls(); autoGrow(); // 藏着的时候量不出高度，露出来再量一次
}
// 发送失败：把话还给输入框（期间新打的字也留着），原因显示出来
function giveBack(key, text, msg) {
  // 等回信时别的窗口可能给同一会话写了新稿：接在后面，别盖掉
  const raw = readLocal('draft:' + key);
  let theirs = '';
  if (raw && raw !== (written.get(key) || '')) {
    try { theirs = clean(key, JSON.parse(raw))?.text || '' } catch { }
    written.set(key, raw);
  }
  const own = draftKey() === key ? $('input').value : S.drafts.get(key)?.text;
  if (theirs && theirs !== own) text = [text, theirs].filter(Boolean).join('\n');
  if (draftKey() === key) {
    const cur = $('input').value;
    $('input').value = mergeDraft({ text: cur }, text).text; autoGrow(); saveDraft();
    if (msg) setErr(msg);
  } else {
    const d = mergeDraft(S.drafts.get(key), text); if (msg) d.err = msg; S.drafts.set(key, d); remember(key);
  }
}
// 没发出的话接在草稿后面，隔一行
const taking = new Set();
async function takeQueued(runId, id, edit) {
  if (taking.has(id)) return;
  const key = S.cur;
  taking.add(id); renderRunControls();
  try {
    const { text, attachments = [] } = await api('/api/runs/' + runId + '/queue', { id }, 'POST');
    const restore = () => {
      giveBack(key, text); // 会并上别的窗口刚写的稿子，两边各取一条也不会互相盖掉
      if (key === draftKey()) $('input').focus();
      if (!S.drafts.has(key)) S.drafts.set(key, {});
      const draft = S.drafts.get(key), pics = draft.pics ||= [];
      pics.push(...attachments.map(id => ({ id }))); // 超了也先留着，用户自己挑着删，别悄悄丢
      if (key === draftKey()) showPics(pics);
      if (pics.length > 6) notify('一次最多发 6 张图，发之前删掉几张。');
      else if (key !== draftKey()) notify('已放回原会话的草稿。');
    };
    if (edit) restore();
    else notify('已删除', { label: '撤销', action: restore, ms: 8000 });
  } catch (e) { notify(e.status === 409 ? '这句已经开始发了' : e.message) }
  finally {
    taking.delete(id);
    if (key === S.cur) { renderRunControls(); loadRun(key, S.token) }
  }
}
function putBack(key, text) {
  if (draftKey() === key) { $('input').value = [$('input').value, text].filter(Boolean).join('\n\n'); saveDraft(); autoGrow(); $('input').focus() }
  else { const d = S.drafts.get(key) || {}; d.text = [d.text, text].filter(Boolean).join('\n\n'); S.drafts.set(key, d); remember(key) }
}
const dropPending = p => { S.pending = S.pending.filter(x => x !== p); renderPending() };
// 新会话要等命令行启动才有编号：先切到对话区，画上这句话
function showCreating() {
  $('newbox').hidden = true; $('stage').hidden = false;
  view = newView(); mount(); liveEl.replaceChildren(); lv = { run: null, cache: new Map() }; shownUsers = new Map();
}
async function send(e) {
  e.preventDefault();
  const key = draftKey();
  if (!key || S.inflight.has(key)) return;
  const text = $('input').value;
  const pics = S.drafts.get(key)?.pics || [];
  if (pics.some(p => p.error)) return setErr('请先删掉没传上去的图。');
  if (pics.some(p => !p.id)) {
    setErr('图片传好后就发送。');
    await Promise.all(pics.map(p => p.ready));
    if (key === draftKey()) setErr('');
    if (key === draftKey() && text === $('input').value && pics === S.drafts.get(key)?.pics) return send(e);
    return;
  }
  if (!text.trim() && !pics.length) return;
  const images = pics.map(p => p.id);
  setErr('');
  if (lostRole()) { choose(currentWho()); return setErr('你选的角色已经删了。看一下现在是谁来答，再发一次。') }
  const { provider, role } = target(selected());
  if (!S.options) return setErr(S.optErr || '正在检查可用的 AI，请稍等。');
  const grp = structuredClone(groupInfo());
  if (grp && (grp.members.length < 2 || !grp.members.includes(grp.host))) return setErr('群聊至少选两家，并从中选主持人。');
  const providers = comparing() && compare.choices();
  if (needsRead(role) && !canRead(provider)) return setErr('这家不支持只读，请换一家。');
  if (providers && providers.length < 2) return setErr('请至少选两家来对比。');
  if (!providers && !grp && !providerInfo(provider)?.ok) return setErr('请先选一个能用的 AI。');
  if ((S.run?.active || reviewBusy(S.run?.review)) && pendingSwitch()) return setErr('等这一轮做完再换。');
  const model = $('model').value || undefined;
  const effort = !$('effort').hidden && $('effort').value ? $('effort').value : undefined;
  const original = S.drafts.get(key);
  const sent = { ...original, text, group: grp };
  const picked = sent.picked;
  const choice = grp ? {} : model === 'auto' ? { auto: true } : { model, effort };
  const isNew = S.newChat, targetId = S.cur, token = S.token;
  const cwd = isNew ? $('cwd').value.trim() : '';
  if (isNew && !cwd) { setErr('先选一个文件夹。'); $('folder-pop').showPopover({ source: $('folder-btn') }); $('cwd').focus(); return }
  if (!isNew && (!targetId || !S.thread)) return;
  const decisionIds = providers ? [] : decisions.getCarried(key);
  const pendingAsk = !isNew ? decisions.checkPendingAsk(S.items) : null;
  const mode = !isNew && !$('mode').hidden && $('mode').value ? $('mode').value : undefined;
  // 先上屏：画上这句、清空输入框、显示「正在启动…」，不等后台（它要等命令行起来才回）
  const p = { id: 'p' + ++pendId, key, text: text || '[图片]', ord: S.items.at(-1)?.ord ?? 0, base: shownUsers.get((text || '[图片]').trim()) || 0 };
  flushDrafts();
  const sending = JSON.stringify({ ...clean(key, sent), text, savedAt: Date.now() }), sendKey = 'sending:' + key + ':' + WIN + '#' + ++sendCount;
  storeLocal(sendKey, sending);
  if (disk.get(key) && readLocal('draft:' + key) === disk.get(key) && readLocal(sendKey) === sending) {
    removeLocal('draft:' + key);
    disk.delete(key); written.delete(key);
  }
  S.inflight.add(key); S.pending.push(p);
  $('mentions').hidden = true;
  $('input').value = ''; autoGrow();
  const d0 = S.drafts.get(key); if (d0) { d0.text = ''; d0.pics = [] }
  showPics();
  if (isNew) showCreating();
  renderSwitch(); renderPending();
  $('msgs').scrollTop = $('msgs').scrollHeight;
  let failed = null, confirmed = false;
  try {
    const changes = grp ? {} : { provider, role }; // 每次都写明：别的窗口可能已经换过人
    const carried = decisionIds.length ? { decisions: decisionIds } : {};
    const res = providers ? await api('/api/compares', { providers, cwd, text, images }, 'POST')
      : await withForce(force => isNew ? api('/api/chats', { ...(grp ? { grp } : changes), cwd, text, images, ...carried, ...choice, ...(force && { force: true }) }, 'POST')
      : api(`/api/threads/${targetId}/send`, { text, images, ...changes, ...carried, ...choice, ...(mode && { mode }), ...(force && { force: true }) }, 'POST'), words => putBack(key, words.join('\n\n')));
    if (res != null) {
      confirmed = true;
      if (decisionIds.length) decisions.clearCarried(key);
      if (pendingAsk && text.trim()) {
        decisions.hint({ key: 'ask:' + pendingAsk.id, summary: text.trim(), text: text.trim(), threadId: targetId, itemId: pendingAsk.id, provider: S.thread?.provider });
      }
      if (isNew) {
        storeLocal('cwd', cwd);
        if (S.newCwd.trim() === cwd) S.newCwd = cwd;
      }
      const draft = S.drafts.get(key);
      // 打字只改原对象，重新选择 AI 或模型时会换成新对象。
      const sameGroup = !isNew || !grp || grp.host === S.newGroup?.host && grp.members.join() === S.newGroup?.members.join();
      if (draft) S.drafts.set(key, afterSend(draft, sent, isNew, draft === original && sameGroup));
      finishDraft(key);
      removeLocal(sendKey);
    }
    if (res == null) failed = { silent: true }; // 确认框里点了取消
    else if (providers) {
      dropPending(p); lazyThreads();
      if (token === S.token && S.newChat) compare.show(res.id);
    } else if (isNew) {
      if (picked && !grp && model && !S.drafts.has(res.threadId)) S.drafts.set(res.threadId, { text: '', picked: true, model: model || '', effort: effort || '' });
      setRunning(res.threadId, true); lazyThreads();
      p.key = res.threadId; // 这句话跟着新会话走，直播或记录里出现前一直留着
      if (token === S.token && S.newChat) {
        await open(res.threadId);
        if (S.pending.includes(p)) { await refresh().catch(() => { }); dropPending(p) }
      } else dropPending(p);
    } else {
      for (const t of [S.thread, ...S.threads]) if (t?.id === targetId) Object.assign(t, changes);
      if (S.cur === targetId && S.thread) { renderHead(); renderModels(); renderList() }
      setRunning(targetId, true);
      if (res.queued || token !== S.token || S.cur !== targetId) dropPending(p); // 排队的话在「排队中」里看
      else {
        await loadRun(targetId, token);
        if (S.pending.includes(p)) { await refresh().catch(() => { }); dropPending(p) } // 这一轮已经结束的话，等记录里出现
      }
    }
  } catch (err) {
    if (confirmed) dropPending(p);
    else failed = { given: err?.given, unsent: err?.unsent, message: err?.message || '发送失败。' };
  }
  S.inflight.delete(key);
  if (failed) {
    dropPending(p);
    if (!failed.given && pics.length) {
      const d = S.drafts.get(key) || {};
      d.pics = pics.concat(d.pics || []);
      S.drafts.set(key, d); remember(key);
      if (draftKey() === key) showPics(d.pics);
    }
    const returned = [...(failed.given ? [] : [text]), ...(failed.unsent || [])].join('\n\n');
    giveBack(key, returned, failed.message);
    if (returned) remember(key, true);
    else finishDraft(key);
    if (!dirty.has(key)) removeLocal(sendKey);
    if (isNew && token === S.token && S.newChat) { $('stage').hidden = true; $('newbox').hidden = false }
  }
  renderSwitch();
}
/* ---- 摘要与另开会话 ---- */
let branch = null, cardVersion = 0;
async function showCard(node, provider, source) {
  const query = new URLSearchParams({ provider });
  if (source) query.set('branch', '1');
  if (source?.upto != null) query.set('upto', source.upto);
  const version = ++cardVersion;
  node.textContent = '正在读摘要…';
  try {
    const { text } = await api('/api/threads/' + (source?.id || S.cur) + '/card?' + query);
    if (version === cardVersion) node.textContent = text || '没有需要带上的内容。';
  } catch (e) {
    if (version === cardVersion) node.textContent = e.message || '没读到摘要。';
  }
}
$('see-card').onclick = () => {
  $('card').showModal();
  showCard($('card-text'), curProvider());
};
$('card-close').onclick = () => $('card').close();
function previewBranch() {
  const sel = $('branch-who');
  if (branch?.saving) return;
  $('create').disabled = !sel.value || sel.selectedOptions[0].disabled;
  if ($('create').disabled) { $('preview-text').textContent = '请先选一个能用的 AI。'; return }
  if ($('preview').open && branch) showCard($('preview-text'), target(sel.value).provider, branch);
}
function startBranch(upto, carry = false, edited) {
  $('branch-title').textContent = edited == null ? '另开会话' : '改了重发';
  $('edit-note').hidden = edited == null;
  if (!S.thread) return;
  branch = { id: S.cur, upto, carry, text: edited ?? (carry ? $('input').value : '') };
  branch.pics = carry ? [...(S.drafts.get(S.cur)?.pics || [])] : [];
  showPics(branch.pics, $('branch-pics'));
  const sel = $('branch-who');
  fillWho(sel, carry ? selected() : currentWho());
  if (!carry && sel.selectedOptions[0]?.disabled && shown().includes(target(sel.value).provider)) sel.value = 'p:' + S.options?.providers?.find(p => p.ok)?.id;
  $('first').value = branch.text;
  $('branch-error').textContent = '';
  $('preview').open = false;
  previewBranch();
  $('branch').showModal();
  $('first').focus();
}
$('another').onclick = () => startBranch();
$('switch-branch').onclick = () => startBranch(undefined, true);
$('cancel-branch').onclick = () => $('branch').close();
$('branch-who').onchange = $('preview').ontoggle = previewBranch;
$('branch').oncancel = e => { if (branch?.saving) e.preventDefault() };
$('branch-form').onsubmit = async e => {
  e.preventDefault();
  const source = branch, sel = $('branch-who'), text = $('first').value, token = S.token;
  if (source.saving || !sel.value || sel.selectedOptions[0].disabled) return;
  if (source.pics.some(p => p.error)) return $('branch-error').textContent = '请先删掉没传上去的图。';
  if (source.pics.some(p => !p.id)) {
    $('branch-error').textContent = '图片传好后就发送。';
    await Promise.all(source.pics.map(p => p.ready));
    if (branch === source && $('branch').open) $('branch-form').requestSubmit();
    return;
  }
  if (!text.trim() && !source.pics.length) {
    $('branch-error').textContent = '请先写第一句。';
    $('first').focus();
    return;
  }
  const { provider, role } = target(sel.value);
  if (needsRead(role) && !canRead(provider)) {
    $('branch-error').textContent = '这家不支持只读，请换一家。';
    return;
  }
  const body = { provider, text, images: source.pics.map(p => p.id), upto: source.upto };
  if (role) body.role = role;
  const config = effectiveRole(role);
  if (config?.model) {
    const model = providerInfo(provider)?.models?.find(m => m.id === config.model);
    if (model) {
      body.model = model.id;
      if (model.efforts?.includes(config.effort)) body.effort = config.effort;
    }
  } else if (!config && settings.autoPick) body.auto = true;
  source.saving = sel.disabled = $('first').disabled = $('create').disabled = $('cancel-branch').disabled = true;
  $('create').textContent = '正在创建…'; // 自动选模型时要等十来秒
  $('branch-error').textContent = '';
  try {
    const res = await withForce(force => api('/api/threads/' + source.id + '/branch', { ...body, ...(force && { force: true }) }, 'POST'));
    if (!res) return;
    if (source.carry) {
      const draft = S.drafts.get(source.id);
      // 只收走真的带过去的字和图，删掉没带的、改写过的都留在原会话
      const same = text === source.text;
      if (draft?.pics) draft.pics = draft.pics.filter(p => !source.pics.includes(p));
      if (draft && same && draft.text === source.text) draft.text = '';
      if (draft && !draft.text && !draft.pics?.length) S.drafts.delete(source.id);
      finishDraft(source.id);
      if (S.cur === source.id) showPics();
      if (S.cur === source.id && same && $('input').value === source.text) {
        $('input').value = '';
        renderModels();
      }
    }
    setRunning(res.threadId, true); lazyThreads();
    if (token === S.token && branch === source) { $('branch').close(); open(res.threadId) }
  } catch (err) {
    if (err.unsent?.length) $('first').value += '\n\n' + err.unsent.join('\n\n');
    $('branch-error').textContent = err.message || '没能另开会话，请再试一次。';
  } finally {
    source.saving = sel.disabled = $('first').disabled = $('create').disabled = $('cancel-branch').disabled = false;
    $('create').textContent = '创建并打开';
  }
};
async function stopRun() {
  const id = S.cur, token = S.token; if (!id) return;
  setErr(''); $('stop').disabled = true; $('stop').textContent = '正在停止…';
  try {
    await api(`/api/threads/${id}/stop`, {}, 'POST');
    if (token === S.token && S.cur === id) loadRun(id, token);
  } catch (e) {
    if (token === S.token && S.cur === id) { setErr(e.message || '停止失败。'); renderRunControls() }
  }
}
async function undoRun(runId, btn) {
  const id = S.cur, token = S.token, label = btn.textContent;
  setErr(''); btn.disabled = true; if (!btn.querySelector('svg')) btn.textContent = '正在撤回…';
  try {
    const res = await withForce(force => api(`/api/runs/${runId}/undo`, force ? { force: true } : {}, 'POST'));
    if (res == null) { btn.disabled = false; if (!btn.querySelector('svg')) btn.textContent = label; return }
    if (token === S.token && S.cur === id) await loadRun(id, token);
    if (res.kept?.length && token === S.token) setErr(`已撤回。这 ${res.kept.length} 个文件没有删，因为它们是被忽略的文件，或者之前就在：${res.kept.slice(0, 5).join('、')}${res.kept.length > 5 ? ' 等' : ''}`);
  } catch (e) {
    btn.disabled = false; if (!btn.querySelector('svg')) btn.textContent = label;
    if (token === S.token) setErr(e.message || '撤回失败。');
  }
}

/* ---- AI 之间 ---- */
let flowTimer = null;
const cancelFlowRefresh = () => { clearTimeout(flowTimer); flowTimer = null };
function scheduleFlowRefresh() {
  if (!S.flowId) return;
  clearTimeout(flowTimer);
  flowTimer = setTimeout(() => { flowTimer = null; if (S.flowId) refreshFlow() }, 1000);
}
const currentProject = () => {
  if (S.newChat) return S.newCwd.trim();
  const folders = S.options?.folders?.filter(f => f.name === S.thread?.project) || [];
  return S.thread?.cwd || (folders.length === 1 ? folders[0].cwd : '');
};
const compare = comparePage({ $, el, api, NAME, markdown, copyButton, open, putBack, readLocal, storeLocal, row, time, pageHead,
  PROVIDERS, enabled: availableMembers,
  enter: id => enterFlows('compare', id), renderList, reload: () => { lazyThreads(); lazyInbox() },
  onPicked: ({ compareId, threadId, provider, title, answer }) => {
    const pickText = firstSentence(answer || title);
    decisions.hint({ key: 'compare:' + compareId + ':' + provider, summary: '选了 ' + NAME[provider] + '：' + pickText, text: pickText, threadId, provider });
  } });
$('back-compare').onclick = () => compare.show(S.run.compareId);
const usage = usagePage({ shown, $, el, api, NAME, PROVIDERS, readLocal, storeLocal, enter: () => enterFlows('usage', null) });
const decisions = decisionsFeature({ $, el, api, NAME, PROVIDERS, settings, enter: () => enterFlows('decisions', null),
  open, notify, noticeDelay, storeLocal, currentThread: () => S.thread, currentItems: () => S.items,
  currentProject, getFolders: () => S.options?.folders || [], isNewChat: () => S.newChat, isComparing: comparing, draftKey });
const board = boardPage({ shown, $, el, api, reconcile, NAME, PROVIDERS, settings, reading: quotaReading,
  enter: () => enterFlows('board', null), open, openCompare: id => compare.show(id), openSchedule: id => schedules.show(id),
  openUsage: () => usage.show(), openNewChat, notify, storeLocal, relativeTime, reloadInbox: () => lazyInbox(),
  startWith, enabled: availableMembers, recent: () => S.threads[0] });
const schedules = schedulesFeature({ shown, $, el, api, NAME, PROVIDERS, enter: () => enterFlows('schedules', null),
  open, notify, storeLocal, readLocal, currentProject, getOptions: () => S.options, loadOptions });
const memory = memoryPage({ $, el, api, NAME, markdown, enter: () => enterFlows('memory', null),
  notify, storeLocal, openSettings: () => openSettingsPage() });
const panel = sidePanel({ $, el, api, NAME, markdown, undoRun, readLocal, storeLocal,
  running: () => S.running.has(S.cur),
  folder: currentProject,
  quote: text => putBack(draftKey(), text) });
$('quota').addEventListener('click', e => {
  if (e.target.closest('.q-usage')) usage.show();
});
// 各页自己的标题和按钮挂到顶栏上，全站同一条
const pageTops = {};
function pageHead(node) {
  $('page-head').hidden = !node;
  $('page-head').replaceChildren(...node ? [node] : []);
}
function leaveFlows() {
  if (S.flowView === 'list') { flowScroll = $('flows').scrollTop; scopeMenu.hidePopover(); composingFlow = false }
  pageHead();
  panel.session(null);
  usage.leave();
  board.leave();
  decisions.leave();
  decisions.dismissFloat();
  schedules.leave();
  memory.leave();
  compare.leave();
  $('back-compare').hidden = true;
  cancelFlowRefresh();
  Object.assign(S, { flowView: '', flowId: null, flow: null });
  $('settings').hidden = $('flows').hidden = true;
  $('settings-btn').removeAttribute('aria-current');
  $('flows-btn').removeAttribute('aria-current');
}
function enterFlows(view, id) {
  if (view !== 'memory' && !memory.confirmLeave()) return false;
  silence();
  storeLocal('thread', '');
  saveDraft(); saveView(); leaveFlows(); dropHold();
  Object.assign(S, { cur: null, thread: null, items: [], older: false, newer: false, run: null, newChat: false, fromFlow: null, flowView: view, flowId: view === 'compare' ? null : id || null, flow: null });
  document.body.classList.add('reading');
  finishName(false); actions.hidePopover();
  $('head').hidden = $('newbox').hidden = $('stage').hidden = $('foot').hidden = $('latest').hidden = true;
  if (view === 'compare') { ++S.token; return true }
  if (['usage', 'decisions', 'board', 'schedules', 'memory'].includes(view)) ++S.token;
  if (['settings', 'usage', 'decisions', 'board', 'schedules', 'memory'].includes(view)) {
    pageHead(pageTops[view] ??= $(view).querySelector('.page-top'));
    renderList(); return true;
  }
  $('flows').hidden = false;
  $('flows-btn').setAttribute('aria-current', 'true');
  renderList();
  return true;
}
function whoTag(id) {
  const s = el('span', 'who-tag');
  s.append(PROVIDERS.includes(id) ? face(id, 'idle', { size: 24, key: id }) : el('span', 'dot' + (id ? ' p-' + id : '')), NAME[id] || id || '');
  return s;
}
function flowRoute(from, to) {
  const box = el('span', 'flow-route'), list = [...new Set((to || []).filter(Boolean))];
  if (from && list.length === 1 && list[0] === from) { box.append(whoTag(from), el('span', 'to', '另开了几个自己分头干')); return box }
  if (from) box.append(whoTag(from));
  if (from && list.length) box.append(el('span', 'to', '→'));
  list.forEach(x => box.append(whoTag(x)));
  return box;
}
const openMonths = new Set();
const flowQuery = el('input'), scopeButton = el('button'), scopeMenu = el('div', 'pick flow-projects');
const flowBar = el('div', 'flow-search'), flowRows = el('div', 'flow-list');
let scope = null, flowScroll = 0, flowTimerId, flowRequest = 0, composingFlow = false;
let chatMatches = [], chatMore = false, chatStatus = '';
flowQuery.type = 'search';
flowQuery.placeholder = '搜项目、标题或聊天内容';
flowQuery.setAttribute('aria-label', flowQuery.placeholder);
scopeMenu.id = 'flow-projects'; scopeMenu.popover = 'auto';
scopeButton.type = 'button'; scopeButton.popoverTargetElement = scopeMenu;
flowBar.append(flowQuery, scopeButton, scopeMenu);
function chooseScope(project, clear = false) {
  scopeMenu.hidePopover();
  scope = project;
  if (clear) flowQuery.value = '';
  searchFlows(0);
  flowQuery.focus({ preventScroll: true });
}
scopeMenu.onbeforetoggle = e => {
  if (e.newState !== 'open') return;
  const projects = flowProjects(S.flows || []), filter = el('input'), options = el('div');
  filter.type = 'search'; filter.placeholder = '找项目'; filter.setAttribute('aria-label', '找项目');
  filter.hidden = projects.length < 8;
  function fill() {
    options.replaceChildren();
    for (const p of [{ project: null, name: '全部项目', count: S.flows?.length || 0 }, ...projects]) {
      if (p.project !== null && !p.name.toLowerCase().includes(filter.value.trim().toLowerCase())) continue;
      const b = el('button', 'pick-item', p.name);
      b.type = 'button'; b.setAttribute('aria-pressed', String(scope === p.project));
      b.append(el('span', 'pick-side', p.count));
      b.onclick = () => chooseScope(p.project);
      options.append(b);
    }
  }
  filter.oninput = fill; fill();
  scopeMenu.replaceChildren(filter, options);
  requestAnimationFrame(() => (filter.hidden ? options.querySelector('[aria-pressed=true]') || options.firstChild : filter).focus());
};
scopeMenu.onkeydown = e => {
  if (e.isComposing) return;
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
    e.preventDefault();
    const choices = scopeMenu.querySelectorAll('button');
    (e.target.value.trim() ? choices[1] : choices[0])?.click();
  }
  if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  const buttons = [...scopeMenu.querySelectorAll('button')], i = buttons.indexOf(e.target);
  const delta = e.key === 'ArrowDown' ? 1 : -1;
  const next = i < 0 && delta < 0 ? buttons.length - 1 : (i + delta + buttons.length) % buttons.length;
  buttons[next].focus();
};
function searchFlows(delay = 200) {
  clearTimeout(flowTimerId);
  const request = ++flowRequest, term = flowTerm();
  chatMatches = []; chatMore = false; chatStatus = term ? '正在搜索…' : '';
  renderFlows(); $('flows').scrollTop = 0;
  if (!term || composingFlow) return;
  const params = new URLSearchParams({ q: term });
  if (scope !== null) params.set('project', scope);
  flowTimerId = setTimeout(async () => {
    try {
      const r = await api('/api/flow-search?' + params);
      if (request !== flowRequest) return;
      chatMatches = r.results; chatMore = r.more; chatStatus = '';
    } catch {
      if (request !== flowRequest) return;
      chatStatus = '没搜到聊天记录，请再试一次。';
    }
    if (S.flowView === 'list') renderFlows();
  }, delay);
}
flowQuery.oncompositionstart = () => { composingFlow = true; clearTimeout(flowTimerId); flowRequest++ };
flowQuery.oncompositionend = () => { composingFlow = false; searchFlows() };
flowQuery.oninput = () => { if (!composingFlow) searchFlows() };

function flowTerm() {
  return Array.from(flowQuery.value.trim()).slice(0, 200).join('');
}
function flowResults(term) {
  const sections = flowSections(S.flows || [], term, scope, chatMatches), nodes = [];
  for (const [label, rows, kind] of sections) {
    nodes.push(el('h2', '', label + '（' + rows.length + (kind === 'chat' && chatMore ? '+' : '') + '）'));
    for (const r of rows) {
      const b = el('button', 'flow-row'); b.type = 'button';
      if (kind === 'project') {
        b.append(r.name, el('span', 'flow-meta', r.count + ' 条'));
        b.onclick = () => chooseScope(r.project, true);
      } else if (kind === 'title') {
        b.append(el('div', 'flow-title', cleanTitle(r.title)), el('div', 'flow-meta', projectName(r.project) + ' · ' + time(r.updatedAt)));
        b.onclick = () => openFlow(r.threadId);
      } else {
        const meta = el('div', 'flow-meta'), snippet = el('div');
        meta.append(flowRoute(r.from, [r.to]), el('span', 'flow-stat', [r.hits > 1 && '共 ' + r.hits + ' 处', time(r.createdAt)].filter(Boolean).join(' · ')));
        for (const part of flowHighlights(r.snippet, term)) snippet.append(part.hit ? el('mark', '', part.text) : part.text);
        b.append(meta, snippet, el('div', 'flow-meta', cleanTitle(r.flowTitle) + ' · ' + projectName(r.project)));
        b.onclick = () => r.childThreadId ? open(r.childThreadId, r.ord, r.flowId) : openFlow(r.flowId, r.stepId);
      }
      nodes.push(b);
    }
  }
  if (chatStatus) nodes.push(el('p', 'empty', chatStatus));
  else if (!sections.length) {
    nodes.push(el('p', 'empty', scope === null ? '没搜到' : '这个项目里没搜到'));
    if (scope !== null) {
      const all = el('button', '', '搜全部项目'); all.onclick = () => chooseScope(null); nodes.push(all);
    }
  }
  return nodes;
}
function renderFlows(msg) {
  const box = $('flows'), term = flowTerm(), nodes = [];
  if (!box.contains(flowBar)) {
    const head = el('div', 'page-top'), back = el('button', 'mob-back', '会话');
    back.type = 'button'; back.onclick = () => document.body.classList.remove('reading');
    head.append(back, el('h1', '', 'AI 之间')); pageHead(head);
    box.replaceChildren(flowBar, flowRows);
  }
  scopeButton.textContent = (scope === null ? '全部项目' : projectName(scope)) + ' ▾';
  scopeButton.title = scopeButton.textContent;
  const scoped = (S.flows || []).filter(f => scope === null || (f.project || '') === scope);
  if (msg) nodes.push(el('p', 'empty', msg));
  else if (term) nodes.push(...flowResults(term));
  else if (!scoped.length) nodes.push(el('p', 'empty', '还没有 AI 之间的往来。'));
  else {
    const list = el('div', 'flow-list');
    for (const { key, label, rows, month } of flowGroups(scoped)) {
      const section = el('div', 'flow-list');
      if (month) {
        section.hidden = !openMonths.has(key);
        const button = foldButton(label, rows.length, section.hidden, () => {
          section.hidden = !section.hidden;
          if (section.hidden) openMonths.delete(key); else openMonths.add(key);
          button.setAttribute('aria-expanded', String(!section.hidden));
        });
        list.append(button);
      } else list.append(el('h2', '', label));
      list.append(section);
      for (const f of rows) {
        const b = el('button', 'flow-row'); b.type = 'button';
        const meta = el('div', 'flow-meta'), stat = el('span', 'flow-stat', [f.count != null && `${f.count} 次`, time(f.updatedAt)].filter(Boolean).join(' · '));
        meta.append(flowRoute(f.provider, f.to), el('span', '', projectName(f.project)), stat);
        b.append(el('div', 'flow-title', cleanTitle(f.title)), meta);
        b.onclick = () => openFlow(f.threadId);
        section.append(b);
      }
    }
    nodes.push(list);
  }
  flowRows.replaceChildren(...nodes);
}
async function openFlows() {
  if (!enterFlows('list', null)) return;
  const token = ++S.token;
  document.title = 'AI 之间 · AI 总管';
  renderFlows(S.flows ? '' : '正在读取…');
  $('flows').scrollTop = flowScroll; $('flows').focus({ preventScroll: true });
  try {
    const r = await api('/api/flows');
    if (token !== S.token || S.flowView !== 'list') return;
    S.flows = r.flows || [];
    renderFlows();
  } catch { if (token === S.token && S.flowView === 'list') renderFlows('没读到记录，再试一次。') }
}
function checkClamps() {
  const box = $('flows'); if (!box.clientWidth) return;
  for (const q of box.querySelectorAll('.f-qa')) {
    const b = q.querySelector('.body'), btn = q.querySelector('.f-more');
    if (b.classList.contains('f-clamp')) btn.hidden = !(b.scrollHeight > b.clientHeight + 2);
  }
}
function qaBlock(key, tag, who, text) {
  const wrap = el('div', 'f-qa' + (who ? ' p-' + who : '')), body = el('div', 'body'), open = S.flowExpanded.has(key);
  if (!open) body.classList.add('f-clamp');
  body.append(markdown(stripReq(text)));
  const btn = el('button', 'f-more', open ? '收起' : '展开');
  btn.type = 'button'; btn.hidden = !open; btn.setAttribute('aria-expanded', String(open));
  btn.onclick = () => {
    const was = S.flowExpanded.has(key);
    if (was) S.flowExpanded.delete(key); else S.flowExpanded.add(key);
    body.classList.toggle('f-clamp', was);
    btn.textContent = was ? '展开' : '收起';
    btn.setAttribute('aria-expanded', String(!was));
  };
  wrap.append(el('span', 'f-tag', tag), body, btn);
  return wrap;
}
function stepNode(s, path) {
  const li = el('div', 'flow-step'), keyBase = s.id || path;
  li.dataset.step = keyBase;
  const dot = el('span', 'f-dot' + (s.to ? ' p-' + s.to : '') + (s.status === 'running' ? ' running' : ''));
  const card = el('div', 'flow-card'), hd = el('div', 'f-head'), dir = el('b', 'f-dir');
  dir.append(el('span', s.from ? 'p-' + s.from : '', NAME[s.from] || s.from || ''), ' → ', el('span', s.to ? 'p-' + s.to : '', NAME[s.to] || s.to || ''));
  hd.append(dir);
  if (s.label) hd.append(el('span', 'f-label', s.label));
  if (s.status === 'running') hd.append(el('span', 'f-st f-run', '进行中'));
  else if (s.status === 'error') hd.append(el('span', 'f-st bad', '出错'));
  if (s.createdAt) hd.append(el('span', 'f-time', time(s.createdAt)));
  card.append(hd);
  if ((s.ask || '').trim()) card.append(qaBlock(keyBase + ':a', '问', s.from, s.ask));
  if ((s.answer || '').trim()) card.append(qaBlock(keyBase + ':r', '答', s.to, s.answer));
  if (s.jev) {
    const v = s.jev.verdict || 'none', j = el('div', 'flow-jev v-' + v);
    j.append(el('span', 'f-jev-dot'), el('b', 'f-jev-v', JEV[v] || 'Jev'));
    if (s.jev.text) j.append(' ', el('span', 'f-jev-tx', s.jev.text));
    card.append(j);
  }
  if (s.childThreadId) {
    const b = el('button', 'f-open', '看完整对话'); b.type = 'button';
    b.onclick = () => open(s.childThreadId, null, S.flowId);
    card.append(b);
  }
  li.append(dot, card);
  if (s.steps?.length) {
    const sub = el('div', 'flow-sub');
    s.steps.map((c, i) => stepNode(c, path + '.' + i)).reverse().forEach(n => sub.append(n));
    li.append(sub);
  }
  return li;
}
function renderFlow(msg) {
  const box = $('flows'), id = S.flowId, f = S.flow, top = el('div', 'page-top'), back = el('button', 'ico', '返回');
  back.type = 'button'; back.dataset.icon = 'back'; back.title = '返回'; back.onclick = openFlows;
  top.append(back, el('h1', '', id === 'unlinked' ? '没认出是谁派的' : f ? cleanTitle(f.title) : 'AI 之间')); pageHead(top);
  if (id && id !== 'unlinked') {
    const ob = el('button', '', '打开原对话'); ob.type = 'button';
    ob.onclick = () => open(id, null, S.flow?.steps?.length ? id : null);
    top.append(ob);
  }
  const nodes = [];
  if (msg) nodes.push(el('p', 'empty', msg));
  else if (!f?.steps?.length) nodes.push(el('p', 'empty', '这个会话没有派过活。'));
  else {
    document.title = (f.title || 'AI 之间') + ' · AI 总管';
    const tree = el('div', 'flow-tree'), root = el('div', 'flow-root'), tx = el('div', 'f-root-tx');
    root.append(el('span', 'f-dot f-origin' + (f.provider ? ' p-' + f.provider : '')));
    if (f.provider && id !== 'unlinked') tx.append('你 → ', el('b', 'p-' + f.provider, NAME[f.provider] || f.provider), '：', cleanTitle(f.title));
    else tx.append(cleanTitle(f.title));
    root.append(tx);
    // 最近的在最上面，一路往下是更早的，最底下是发起的那句
    const skip = hiddenSteps(f.steps.length, S.flowExpanded.has('all'));
    f.steps.slice(skip).map((s, i) => stepNode(s, String(i + skip))).reverse().forEach(n => tree.append(n));
    if (skip) {
      const more = el('button', 'flow-older', '更早还有 ' + skip + ' 步'); more.type = 'button';
      more.onclick = () => { S.flowExpanded.add('all'); renderFlow() };
      tree.append(more);
    }
    tree.append(root);
    nodes.push(tree);
  }
  box.replaceChildren(...nodes);
  checkClamps();
}
async function openFlow(id, stepId = null) {
  if (!enterFlows('detail', id)) return;
  const token = ++S.token;
  if (S.flowId !== id) S.flowExpanded.clear();
  if (stepId) {
    S.flowExpanded.add('all'); S.flowExpanded.add(stepId + ':a'); S.flowExpanded.add(stepId + ':r');
  }
  document.title = 'AI 之间 · AI 总管';
  renderFlow('正在读取…');
  $('flows').scrollTop = 0; $('flows').focus({ preventScroll: true });
  try {
    const r = await api('/api/flows/' + encodeURIComponent(id));
    if (token !== S.token || S.flowId !== id) return;
    S.flow = r; renderFlow();
    if (stepId) {
      const card = [...$('flows').querySelectorAll('.flow-step')].find(n => n.dataset.step === stepId)?.querySelector('.flow-card');
      if (card) {
        card.scrollIntoView({ block: 'center' });
        card.classList.add('flow-hit');
        setTimeout(() => card.classList.remove('flow-hit'), 1800);
      }
    }
  } catch (e) {
    if (token === S.token && S.flowId === id) renderFlow(e.status === 404 ? '这个会话没有派过活。' : '没读到这个流程，再点一次试试。');
  }
}
async function refreshFlow() {
  const id = S.flowId, token = S.token;
  if (!id || S.flowView !== 'detail') return;
  try {
    const r = await api('/api/flows/' + encodeURIComponent(id));
    if (token !== S.token || S.flowId !== id) return;
    const y = $('flows').scrollTop;
    S.flow = r; renderFlow();
    $('flows').scrollTop = y;
  } catch (e) {
    if (e.status === 404 && token === S.token && S.flowId === id) { S.flow = null; renderFlow('这个会话没有派过活。') }
  }
}

/* ---- 状态和额度 ---- */
async function renderStatus() {
  try {
    const [s, q] = await Promise.all([api('/api/state'), api('/api/quotas')]); S.scanning = s.scanning; if (setProjectNames(s.projectNames) && S.threads) { renderList(); if (S.thread?.project) $('meta').textContent = projectName(S.thread.project) } const f = $('status'); f.replaceChildren();
    const line = (a, b, bad) => { const d = el('div', bad ? 'bad' : ''); d.append(el('span', '', a), el('span', '', b)); f.append(d) };
    if (s.scanning) line('正在读取会话', `${s.filesDone} / ${s.filesTotal}`);
    const errors = s.sources.reduce((n, x) => n + (x.errors || 0), 0), unknown = s.sources.reduce((n, x) => n + (x.unknown || 0), 0);
    if (errors) line('读取出错', errors + ' 处', true); if (unknown) line('不认识的记录', unknown + ' 条', true);
    setMembers(q.members, q.agents); S.quotas = q.quotas; S.meters = q.meters; S.resetCards = q.resetCards; refreshQuota(); board.setQuotas(S.quotas);
    f.hidden = !f.children.length; // 平时不占地方
  } catch { $('status').hidden = false; $('status').textContent = '后台没有响应，确认它还开着。' }
}

/* ---- 事件 ---- */
const loadArt = later(() => api('/api/art').then(r => setArt(r.art), () => { }), 300);
loadArt();
const lazyThreads = later(loadThreads, 800), lazyRefresh = later(refresh, 250), lazyStatus = later(renderStatus, 500);
let resuming = null;
function connect() {
  const es = new EventSource('/api/events?ui=1');
  es.addEventListener('agents', () => {
    refreshAgents(); loadArt();
    Promise.resolve(optReq).then(() => loadOptions(true));
  });
  es.addEventListener('compare', e => { const { id, ended } = JSON.parse(e.data); compare.schedule(); board.schedule(); lazyThreads(); lazyInbox(); if (ended) notifyEnd(id) });
  if (devices) es.addEventListener('devices', e => devices.update(JSON.parse(e.data)));
  if (machines) es.addEventListener('hosts', e => machines.update(JSON.parse(e.data)));
  es.addEventListener('decisions', () => decisions.onUpdate());
  es.addEventListener('memory', () => memory.onUpdate());
  es.addEventListener('schedules', () => { schedules.onUpdate(); board.schedule(); lazyInbox(); lazyThreads() });
  es.addEventListener('thread.updated', e => { lazyThreads(); lazyStatus(); board.schedule(); const id = JSON.parse(e.data).threadId; if (resuming?.id === id) resuming.changed = true; if (id === S.cur) lazyRefresh(); if (S.flowId) scheduleFlowRefresh() });
  es.addEventListener('progress', () => { lazyStatus(); lazyThreads(); board.schedule() });
  es.addEventListener('resync', () => { machines?.refresh(); devices?.refresh(); compare.schedule(); board.schedule(); schedules.onUpdate(); reloadItems(); reloadSettings(); lazyThreads(); lazyStatus(); lazyRefresh(); if (S.cur) loadRun(S.cur, S.token); if (S.flowId) scheduleFlowRefresh() });
  es.addEventListener('settings', reloadSettings);
  desktop.on('resume', () => es.dispatchEvent(new Event('resync'))); // 电脑睡醒，中间可能漏了更新
  es.addEventListener('quota', () => { lazyStatus(); if (S.cur && S.run?.runs?.[0]?.status === 'error') loadRun(S.cur, S.token) }); // 出错后才查到额度满了，那张卡片也要跟着变
  es.addEventListener('live', e => {
    const { threadId, active } = JSON.parse(e.data);
    if (compare.id) compare.live(threadId, active);
    if (resuming?.id === threadId) resuming.changed = true;
    setRunning(threadId, !!active);
    board.schedule();
    if (threadId !== S.cur || S.newChat) return;
    liveSeq++;
    if (!S.run) S.run = { canSend: true, reason: '', active: null, runs: [] };
    const was = S.run.active;
    if (was && !active) holdLive(threadId, was); else if (active) dropHold();
    S.run.active = active || null;
    latest(active && active.live.some((b, i) => b.text !== was?.live[i]?.text));
    renderRunControls(); scheduleLive();
    if (!active) { renderRunFoot(); refresh().catch(() => { }) } // 记录一到就换上，不等 250ms
  });
  // 增量：给 live[i].text 从 at 处接上 text；对不上就重取整份
  let resyncing = false;
  es.addEventListener('delta', e => {
    const d = JSON.parse(e.data);
    if (compare.id) compare.delta(d);
    if (d.threadId !== S.cur || S.newChat) return;
    const act = S.run?.active, b = act?.live?.[d.i];
    if (act && act.runId === d.runId && b && b.text.length === d.at) { b.text += d.text; latest(true); scheduleLive(); return }
    if (resyncing) return;
    resyncing = true;
    loadRun(S.cur, S.token).finally(() => { resyncing = false });
  });
  // EventSource 原生连接成功没有 data；后台推来的 open 带着要打开的会话编号
  es.addEventListener('open', e => {
    if (e.data) {
      try {
        const { threadId } = JSON.parse(e.data);
        if (threadId) { window.focus(); machines?.home(); open(threadId) }
      } catch { }
      return;
    }
    machines?.refresh(); devices?.refresh(); compare.schedule(); board.schedule(); schedules.onUpdate(); lazyThreads(); syncInbox(); reloadSettings(); if (S.cur) loadRun(S.cur, S.token);
  });
  es.addEventListener('run', e => {
    lazyInbox();
    board.schedule();
    if (S.flowId) scheduleFlowRefresh();
    const { threadId, ended } = JSON.parse(e.data);
    if (compare.id) compare.schedule(threadId);
    if (ended) notifyEnd(ended);
    lazyThreads();
    if (threadId === S.cur && !S.newChat) { loadRun(threadId, S.token); lazyRefresh() }
    else api(`/api/threads/${threadId}/run`).then(r => setRunning(threadId, !!r.active)).catch(() => { });
  });
  es.onerror = () => lazyStatus();
}
async function patch(body, id = S.cur) {
  const token = S.token;
  try {
    const updated = await api('/api/threads/' + id, body);
    if (token === S.token && id === S.cur) {
      S.thread = { ...S.thread, ...updated };
      renderHead();
    }
    await loadThreads().catch(lazyThreads);
    return true;
  } catch { notify('没保存成功，再试一次。') }
}

function drawContext(ctx) {
  const box = $('context');
  box.hidden = !ctx;
  box.replaceChildren();
  if (!ctx) return;
  const { used, limit } = ctx;
  const exact = used.toLocaleString(lang === 'zh-CN' ? undefined : lang) + (limit ? ' / ' + limit.toLocaleString(lang === 'zh-CN' ? undefined : lang) : '') + ' 个词元';
  box.title = exact;
  box.setAttribute('aria-label', '上下文 ' + exact);
  box.style.color = '';
  const short = lang !== 'zh-CN' ? new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(used) :
    used >= 10000 ? (used / 10000).toFixed(1) + ' 万' : used.toLocaleString();
  if (!limit) { box.append(el('span', '', '上下文 ' + short)); return }
  const pct = Math.min(100, used / limit * 100), ring = el('i');
  box.style.color = pct >= 90 ? 'var(--err)' : pct >= 75 ? 'var(--jev)' : '';
  box.title = `上下文用了 ${Math.round(pct)}%（${exact}）`;
  ring.style.setProperty('--p', pct + '%');
  box.append(ring, el('span', '', Math.round(pct) + '%'));
}

$('tags').onclick = () => {
  const draft = [...S.thread.tags], input = $('tag-input'), dialog = $('editor');
  const save = $('save-tags');
  save.disabled = false;
  function draw() {
    $('chips').replaceChildren();
    for (const tag of draft) {
      const b = el('button', '', tag + ' ×');
      b.setAttribute('aria-label', '删除标签 ' + tag);
      b.onclick = () => { draft.splice(draft.indexOf(tag), 1); draw(); input.focus() };
      $('chips').append(b);
    }
  }
  function add() {
    const tag = input.value.trim();
    input.focus();
    if (tag && !draft.includes(tag)) {
      if (draft.length >= 8 || [...tag].length > 20) {
        input.setCustomValidity('最多 8 个标签，每个最多 20 字。');
        input.reportValidity();
        return false;
      }
      draft.push(tag);
      draw();
    }
    input.value = '';
    return true;
  }
  input.value = '';
  input.setCustomValidity('');
  input.oninput = () => input.setCustomValidity('');
  input.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    add();
  };
  $('add-tag').onclick = add;
  $('cancel-tags').onclick = () => dialog.close();
  save.onclick = async function submit() {
    if (!add()) return;
    save.disabled = dialog.inert = true;
    const saved = await patch({ tags: draft });
    dialog.inert = false;
    if (save.onclick !== submit) return;
    save.disabled = false;
    if (saved) dialog.close();
  };
  draw();
  dialog.showModal();
  input.focus();
};

$('export').onclick = () => {
  const { id, title } = S.thread, token = S.token, dialog = $('download');
  const controller = new AbortController();
  dialog.onclose = () => { if (!dialog.open) controller.abort() };
  $('close-download').onclick = () => dialog.close();
  $('download-status').textContent = '';
  for (const format of ['md', 'json']) {
    $(format).disabled = false;
    $(format).onclick = async function download() {
      $('md').disabled = $('json').disabled = true;
      $('download-status').textContent = '正在导出…';
      try {
        const response = await fetch(`/api/threads/${id}/export?format=${format}`, {
          headers: { 'x-ai-hub': '1' }, signal: controller.signal
        });
        if (!response.ok) throw Error();
        const blob = await response.blob();
        if (controller.signal.aborted || token !== S.token || !dialog.open || $(format).onclick !== download) return;
        const link = el('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename(title || '会话', format);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        dialog.close();
      } catch {
        if (controller.signal.aborted || token !== S.token || $(format).onclick !== download) return;
        $('download-status').textContent = '导出失败，再试一次。';
        $('md').disabled = $('json').disabled = false;
      }
    };
  }
  dialog.showModal();
};

document.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229 || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape' && picked.size) { e.preventDefault(); return selectRows([]) }
  const menu = actions.matches(':popover-open') && actions;
  if (menu) {
    if (e.key === 'Escape') { e.preventDefault(); menu.hidePopover(); moreBtn.focus() }
    if (!e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const items = [...menu.querySelectorAll('button:not([hidden])')];
      items.at((items.indexOf(document.activeElement) + (e.key === 'ArrowUp' ? -1 : 1)) % items.length)?.focus();
    }
    return;
  }
  if (panel.keydown(e)) return;
  if (e.repeat && (e.altKey || !/^Arrow(Up|Down)$/.test(e.key))) return; // 只有在列表里走可以按住
  const input = $('input'), stop = $('stop'), focus = document.activeElement;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  if (mod && !e.altKey && !e.shiftKey && key === 'k') {
    e.preventDefault();
    $('pal-btn').click(); return;
  }
  if (desktop.inApp && mod && !e.altKey && !e.shiftKey && key === 'f') { e.preventDefault(); desktop.ask('find'); return }
  if (e.altKey && !mod && !e.shiftKey && /^Digit[123]$/.test(e.code) && !document.querySelector('dialog[open]') && !$('foot').hidden && !$('compose').hidden) {
    const id = shown()[e.code.at(-1) - 1];
    e.preventDefault();
    if (!groupInfo() && !comparing() && !$('who').disabled && providerInfo(id)?.ok) { choose(whoFor(id)); $('input').focus() }
    return;
  }
  if (mod && !e.altKey && !e.shiftKey && key === 'b' && !focus.isContentEditable) { e.preventDefault(); $('side-toggle').click(); return }
  if (mod && !e.altKey && e.shiftKey && key === 'o') {
    e.preventDefault(); $('newchat').click(); return;
  }
  if (key === 'escape') {
    if (decisions.dismissFloat()) { e.preventDefault(); return }
    if (canStop({
      dialog: false, popup: $('pin-list').matches(':popover-open') || actions.matches(':popover-open') || !$('mentions').hidden || !!document.querySelector('.q-pop:not([hidden])'),
      otherInput: focus !== input && (focus.matches('input,textarea,select') || focus.isContentEditable),
      text: input.value, pictures: S.drafts.get(draftKey())?.pics?.length,
      visible: stop.getClientRects().length > 0, disabled: stop.disabled
    })) { e.preventDefault(); stop.click() }
    return;
  }
  if (mod || e.shiftKey || !['arrowup', 'arrowdown'].includes(key)) return;
  const dir = key === 'arrowdown' ? 1 : -1;
  if (!e.altKey && !focus.matches('#list .row')) return;
  const rows = [...$('list').querySelectorAll('.row')];
  const current = S.cur || compare.id;
  const index = e.altKey ? rowIndex(rows, current) : rows.indexOf(focus);
  e.preventDefault();
  if (e.altKey && index < 0) {
    const group = [...listCache.values()].find(c => c.ids?.includes(S.cur || compare.id));
    if (group) {
      const pos = rows.findIndex(r => group.node.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING);
      rows[(pos < 0 ? rows.length : pos) - (dir < 0 ? 1 : 0)]?.click();
    }
    return;
  }
  const next = index + dir;
  if (e.altKey) rows[next]?.click();
  else if (next < 0) $('pal-btn').click();
  else rows[next]?.focus();
});

/* 左栏收放：宽屏收放都记住；中等宽度平时收着，点开盖在上面，用完自己收回去 */
const midWin = matchMedia('(min-width:760px) and (max-width:1099px)');
const railed = () => document.body.classList.contains('rail') && !document.body.classList.contains('side-over') && innerWidth >= 760;
function sideMode() {
  document.body.classList.toggle('rail', midWin.matches || readLocal('side') === 'rail');
  document.body.classList.remove('side-over'); sideLabel();
}
function sideLabel() {
  const b = $('side-toggle'), text = railed() ? '展开左栏' : '收起左栏';
  b.setAttribute('aria-label', text); b.setAttribute('aria-expanded', String(!railed()));
}
function showSide(on) {
  if (midWin.matches) document.body.classList.toggle('side-over', on);
  else { storeLocal('side', on ? 'open' : 'rail'); document.body.classList.toggle('rail', !on) }
  sideLabel();
}
$('side-toggle').onclick = () => showSide(railed());
// 左栏宽窄：拖边、左右键调，双击还原；记在本机
const SIDE = { min: 220, max: 520, plain: 288 };
function sideWidth(px, save) {
  const w = Math.round(Math.max(SIDE.min, Math.min(SIDE.max, Math.max(SIDE.min, innerWidth - 480), px)));
  document.body.style.setProperty('--side-w', w + 'px');
  const g = $('side-grip'); g.setAttribute('aria-valuemin', SIDE.min); g.setAttribute('aria-valuemax', SIDE.max); g.setAttribute('aria-valuenow', w);
  if (save) { storeLocal('side-width', String(w)); window.dispatchEvent(new Event('resize')) } // 右侧面板跟着重排
}
const sideNow = () => Number(readLocal('side-width')) || SIDE.plain;
{
  const g = $('side-grip');
  g.onpointerdown = e => { if (e.button === 0) { e.preventDefault(); g.setPointerCapture(e.pointerId) } };
  g.onpointermove = e => { if (g.hasPointerCapture(e.pointerId)) sideWidth(e.clientX, true) };
  g.ondblclick = () => sideWidth(SIDE.plain, true);
  g.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); sideWidth($('side').offsetWidth + (e.key === 'ArrowLeft' ? -16 : 16), true) } };
  window.addEventListener('resize', e => e.isTrusted && sideWidth(sideNow()));
  sideWidth(sideNow());
}
midWin.onchange = sideMode; sideMode();
document.addEventListener('pointerdown', e => {
  if (document.body.classList.contains('side-over') && !e.target.closest('#side,dialog,[popover]')) showSide(false);
});
$('side').addEventListener('click', e => {
  if (document.body.classList.contains('side-over') && e.target.closest('.row,#nav button,#newchat,#pal-btn,#settings-btn,#health-link,#busy-go') && !picked.size && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.target.closest('.row-more')) showSide(false);
});
$('busy-go').onclick = () => board.show();
$('pal-btn').onclick = () => palette.show();

$('newchat').onclick = () => newFromSide();

const hint = el('div', 'side-hint');
hint.hidden = true; hint.setAttribute('aria-hidden', 'true'); document.body.append(hint);
let hintTimer;
function hideHint() { clearTimeout(hintTimer); hint.hidden = true }
for (const [id, key] of [['newchat', 'Ctrl+Shift+O'], ['pal-btn', 'Ctrl+K'], ['side-toggle', 'Ctrl+B']]) {
  const b = $(id);
  const show = () => {
    const rect = b.getBoundingClientRect();
    hint.replaceChildren(id === 'pal-btn' ? '找会话、搜内容、调命令' : b.getAttribute('aria-label'), el('kbd', '', key));
    hint.hidden = false;
    hint.style.left = Math.max(6, Math.min(rect.left, innerWidth - hint.offsetWidth - 6)) + 'px';
    hint.style.top = (rect.bottom + hint.offsetHeight + 12 <= innerHeight ? rect.bottom + 6 : Math.max(6, rect.top - hint.offsetHeight - 6)) + 'px';
  };
  b.onpointerenter = e => { if (e.pointerType === 'mouse') { hideHint(); hintTimer = setTimeout(show, 500) } };
  b.onfocus = () => { if (b.matches(':focus-visible')) { hideHint(); show() } };
  b.onpointerleave = b.onblur = hideHint;
}
for (const event of ['pointerdown', 'keydown', 'scroll', 'resize', 'blur']) window.addEventListener(event, hideHint, true);
$('board-btn').onclick = () => board.show();
$('flows-btn').onclick = openFlows;
$('decisions-btn').onclick = () => decisions.show();
$('schedules-btn').onclick = () => schedules.show();
$('carry-decisions').onclick = () => S.cur && decisions.pickForThread(S.cur, currentProject());
$('back-flow').onclick = () => S.fromTalk ? open(S.fromTalk.id, null, null, null, S.fromTalk.back) : S.fromFlow && openFlow(S.fromFlow);
$('open-flow').onclick = () => S.cur && openFlow(S.cur);
window.addEventListener('resize', later(checkClamps, 150));
$('compose').onsubmit = send;
$('stop').onclick = stopRun;
/* 选人卡的眼神：鼠标到哪张，哪张看过来；打字时选中的低头看输入框 */
$('providers').onpointermove = e => {
  const seat = e.target.closest('.seat'), at = seat?.querySelector('.face').getBoundingClientRect(); if (!at) return;
  const dx = e.clientX - at.x - at.width / 2, dy = e.clientY - at.y - at.height / 2, far = Math.hypot(dx, dy) || 1, n = Math.min(1, far / 40);
  seat.style.setProperty('--lx', (dx / far * n * 1.8).toFixed(2) + 'px'); seat.style.setProperty('--ly', (dy / far * n * 1.8).toFixed(2) + 'px');
};
$('providers').onpointerout = e => {
  const seat = e.target.closest('.seat');
  if (seat && !seat.contains(e.relatedTarget)) { seat.style.removeProperty('--lx'); seat.style.removeProperty('--ly') }
};
$('input').oninput = () => { mentionMenu(); autoGrow(); saveDraft(); setErr(''); if ($('input').value) warm() };
$('input').onkeydown = e => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || mentionKey(e)) return;
  if (e.key === 'Enter' && !e.shiftKey) {
    if (settings.sendKey === 'ctrl-enter' && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); if (!e.repeat) $('compose').requestSubmit(); // 按住回车不连发，也不留空行
  }
};
$('who').onchange = () => choose($('who').value);
$('cancel-switch').onclick = () => choose(currentWho());
function pick() {
  const key = draftKey();
  if (!key) return;
  S.drafts.set(key, { ...S.drafts.get(key), picked: true, inherited: false, model: $('model').value, effort: $('effort').hidden ? '' : $('effort').value });
  saveDraft(); remember(key);
}
$('model').onchange = () => { renderEfforts(''); pick(); warm() };
$('effort').onchange = () => { pick(); composer.sync(); warm() };
$('cwd').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('folder-pop').hidePopover(); $('input').focus() } };
$('cwd').oninput = () => { S.newCwd = $('cwd').value; renderFolder(); setErr(''); decisions.onNewChatCwd($('cwd').value) };
$('pin').onclick = () => patch({ pinned: !S.thread.pinned });
$('archive').onclick = () => archive(S.thread);
const actions = $('actions'), moreBtn = $('more'), nameInput = $('rename-input');
actions.onbeforetoggle = e => moreBtn.setAttribute('aria-expanded', String(e.newState === 'open'));
actions.ontoggle = e => {
  if (e.newState === 'open') actions.querySelector('button:not([hidden])')?.focus();
};
actions.onclick = () => { actions.hidePopover(); moreBtn.focus() };
/* 左栏右键菜单 */
const notice = $('notice');
let noticeTimer, delay;
function scheduleNotice() {
  clearTimeout(noticeTimer);
  const ms = noticeDelay(delay, notice.matches(':hover'), notice.matches(':focus-within'));
  if (ms != null && notice.hasChildNodes()) noticeTimer = setTimeout(() => notice.replaceChildren(), ms);
}
for (const event of ['mouseenter', 'mouseleave', 'focusin', 'focusout']) notice.addEventListener(event, () => queueMicrotask(scheduleNotice));
function notify(text, { label, action, ms = 6000 } = {}) {
  delay = ms; notice.replaceChildren(text);
  if (action) {
    const button = el('button', '', label);
    button.onclick = () => { clearTimeout(noticeTimer); notice.replaceChildren(); action() };
    notice.append(button);
  }
  scheduleNotice();
}
async function archive(t) {
  if (!t) return;
  const id = t.id, archived = !t.archived;
  if (await patch({ archived }, id) && archived) {
    notify('已归档', { label: '撤销', action: () => patch({ archived: false }, id), ms: 8000 });
  }
}
let dragging, hoverHead, hoverTimer, sorting;
function clearDrop() {
  clearTimeout(hoverTimer);
  hoverHead?.classList.remove('drop-on', 'drop-before', 'drop-after'); hoverHead = null;
}
const dragList = $('list');
dragList.onpointerdown = e => {
  const row = e.target.closest('.row');
  if (row) row.draggable = e.pointerType === 'mouse' && e.button === 0 && !e.target.closest('.row-more');
  const head = e.target.closest('h2');
  if (head) head.draggable = e.pointerType === 'mouse' && e.button === 0 && !special && !e.target.closest('.ico,input') && sortHeads(head).length > 1;
};
const sortKind = head => head.classList.contains('section-head') ? 's' : head.dataset.group?.startsWith('p:') ? 'p' : '';
const sortHeads = head => sortKind(head) ? [...dragList.querySelectorAll('h2')].filter(h => sortKind(h) === sortKind(head)) : [];
// 拖标题时先把会话收起来，只剩标题，好对准；被拖的那个留在鼠标底下
function startSort(head) {
  if (sorting !== head) return;
  const box = $('side-scroll'), y = head.getBoundingClientRect().top;
  dragList.classList.add('sorting'); head.classList.add('sort-from');
  box.scrollTop += head.getBoundingClientRect().top - y;
  dragList.style.marginTop = Math.max(0, y - head.getBoundingClientRect().top) + 'px';
}
function endSort() {
  const key = sorting?.dataset.group;
  sorting?.classList.remove('sort-from'); sorting = null;
  dragList.classList.remove('sorting'); dragList.style.marginTop = '';
  if (key) listCache.get(key)?.node.scrollIntoView({ block: 'nearest' });
}
dragList.ondragstart = e => {
  const head = e.target.closest('h2');
  if (head?.draggable) {
    sorting = head; closeMenu();
    e.dataTransfer.setData('text/plain', head.querySelector('.fold span')?.textContent || ''); e.dataTransfer.effectAllowed = 'move';
    return void setTimeout(startSort, 0, head); // 当场改布局，浏览器会取消拖动
  }
  const row = e.target.closest('.row');
  if (!row || !row.draggable) return;
  dragging = row.dataset.id;
  e.dataTransfer.setData('text/plain', dragging); e.dataTransfer.effectAllowed = 'move';
};
dragList.ondragover = e => {
  if (sorting) {
    const all = sortHeads(sorting), over = e.target.closest('h2');
    if (over && over !== sorting && all.includes(over)) {
      if (over !== hoverHead) {
        clearDrop(); hoverHead = over;
        over.classList.add(all.indexOf(over) < all.indexOf(sorting) ? 'drop-before' : 'drop-after');
      }
    } else if (over) clearDrop();
    if (hoverHead) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }
    return;
  }
  if (!dragging) return;
  const target = e.target.closest('[data-drop]')?.dataset.drop;
  const current = sections().find(s => s.threads.includes(dragging));
  const head = target ? listCache.get(target)?.node : target === '' && current && e.target.closest('h2,.row');
  if (head !== hoverHead) {
    clearDrop();
    if (head) {
      hoverHead = head; head.classList.add('drop-on');
      if (target && sectionFolds.has(target)) hoverTimer = setTimeout(() => head.querySelector('.fold').click(), 600);
    }
  }
  if (head) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }
};
dragList.ondragleave = e => { if (!dragList.contains(e.relatedTarget)) clearDrop() };
dragList.ondragend = () => { clearDrop(); dragging = null; if (sorting) endSort() };
dragList.ondrop = e => {
  if (sorting && hoverHead) {
    e.preventDefault();
    const from = sorting.dataset.group, to = hoverHead.dataset.group, after = hoverHead.classList.contains('drop-after');
    if (sortKind(sorting) === 'p') placeProject(from.slice(2), to.slice(2), after);
    else editSections(sidebar => {
      const at = id => sidebar.sections.findIndex(s => s.id === id);
      return at(from) < 0 || at(to) < 0 ? sidebar : shiftSection(sidebar, from, at(to) - at(from));
    });
    return dragList.ondragend();
  }
  if (!dragging || !hoverHead) return;
  e.preventDefault();
  const target = hoverHead.dataset.drop, id = dragging;
  dragList.ondragend();
  moveMany(picked.has(id) ? [...picked] : [id], target || null);
};
const viaHead = button => async id => { await open(id); if (S.cur === id && S.thread) $(button).click() };
const visibleIds = () => [...$('list').querySelectorAll('.row[data-id]')].map(b => b.dataset.id);
function refreshSelection() {
  if (sorting && !sorting.isConnected) endSort(); // 拖着的标题被刷新掉了，收不到松手事件
  const seen = new Set();
  for (const b of $('list').querySelectorAll('.row[data-id]')) {
    const id = b.dataset.id;
    seen.add(id); b.classList.toggle('chosen', picked.has(id)); b.setAttribute('aria-pressed', String(picked.has(id)));
  }
  for (const id of picked) if (!seen.has(id)) picked.delete(id);
  const bar = $('selection');
  bar.hidden = !picked.size; bar.firstElementChild.textContent = '已选 ' + picked.size;
  const [archive, move, del] = bar.querySelectorAll('button');
  archive.hidden = del.hidden = special === 'trash';
  archive.onclick = () => batch([...picked], special ? 'unarchive' : 'archive');
  archive.setAttribute('aria-label', special ? '取消归档' : '归档');
  move.onclick = () => popup(move, destinations([...picked]));
  del.onclick = () => batch([...picked], 'delete');
  bar.lastElementChild.onclick = () => selectRows([]);
}
function selectRows(ids) {
  picked.clear(); for (const id of ids) picked.add(id);
  anchor = ids.at(-1); refreshSelection();
}
function toggleRow(id, range) {
  if (range) for (const k of rangeIds(visibleIds(), anchor, id)) picked.add(k);
  else {
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    anchor = id;
  }
  refreshSelection();
}
function moveMany(ids, target) {
  const dest = sections().find(s => s.id === target);
  if (dest && new Set([...dest.threads, ...ids]).size > 1000) return notify('这个分区最多放 1000 条。');
  editSections(sidebar => ids.reduce((s, id) => moveThread(s, id, target), sidebar));
  selectRows([]);
}
function destinations(ids) {
  const rows = sections().map(s => [s.name, () => moveMany(ids, s.id), ids.every(id => s.threads.includes(id)) ? '✓' : '']);
  rows.push(['新建分区', () => nameSection(null, ids), '', ids.length > 1000]);
  if (sections().some(s => s.threads.some(id => ids.includes(id)))) rows.push(['移出分区', () => moveMany(ids, null)]);
  return rows;
}
function confirmDelete(n) {
  return new Promise(resolve => {
    const d = el('dialog', 'ask'), foot = el('div'), title = el('h2', '', '删除 ' + n + ' 个会话？'), cancel = el('button', '', '取消'), del = el('button', '', '删除');
    d.setAttribute('aria-label', title.textContent); del.className = 'danger'; foot.append(cancel, del);
    d.append(title, el('p', '', '只从 AI 总管里删，Claude、ChatGPT、Gemini 应用里的原会话还在。之后能在「最近删除」里恢复。'), foot);
    cancel.onclick = () => d.close(); del.onclick = () => d.close('delete');
    d.onclose = () => { d.remove(); resolve(d.returnValue === 'delete') };
    document.body.append(d); d.showModal();
  });
}
async function batch(ids, action) {
  if (!ids.length || action === 'delete' && !await confirmDelete(ids.length)) return;
  const done = [], skipped = [];
  try {
    for (let i = 0; i < ids.length; i += 1000) {
      const r = await api('/api/threads/batch', { ids: ids.slice(i, i + 1000), action }, 'POST');
      done.push(...r.done); skipped.push(...r.skipped);
    }
  } catch (e) { notify(e.message); if (!done.length) return }
  selectRows([]);
  if (action === 'delete' && done.includes(S.cur)) welcomeAfterDelete();
  const labels = { archive:'已归档', unarchive:'已取消归档', delete:'已删除', restore:'已恢复', pin:'已置顶', unpin:'已取消置顶' };
  const undo = { archive:'unarchive', delete:'restore' }[action];
  const why = [...new Set(skipped.map(s => ({ running:'运行或排队中', compare:'同题对比', not_found:'找不到会话' }[s.reason] || '已处理')))];
  notify(labels[action] + ' ' + done.length + ' 个' + (why.length ? '，跳过 ' + skipped.length + ' 个（' + why.join('、') + '）' : ''),
    done.length && undo ? { label: '撤销', action: () => batch(done, undo), ms: 8000 } : {});
  loadThreads(); lazyInbox();
}
function welcomeAfterDelete() {
  if (!enterFlows('compare')) return;
  leaveFlows(); document.body.classList.remove('reading'); renderHead(); renderList(); renderWelcome();
}
function renameRow(node, t) {
  const title = node.querySelector('.t-name'), input = el('input');
  input.value = t.title || ''; input.setAttribute('aria-label', '会话名');
  title.hidden = true; title.after(input);
  input.onclick = e => e.stopPropagation();
  input.onkeyup = e => { if (e.key === ' ') e.preventDefault() }; // 输入框在按钮里，不拦的话打空格等于点开会话
  const done = input.onblur = () => { input.onblur = null; input.remove(); title.hidden = false };
  input.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing || !['Escape','Enter'].includes(e.key)) return;
    e.preventDefault(); const value = input.value.trim();
    done(); node.focus();
    if (e.key === 'Enter' && value) patch({ title: value }, t.id);
  };
  input.select();
}
async function copyPart(t, part) {
  try {
    const path = '/api/threads/' + t.id;
    let text = t[part];
    if (part === 'md') {
      const res = await fetch(path + '/export?format=md', { headers: { 'x-ai-hub': '1' } });
      if (!res.ok) throw Error();
      text = await res.text();
    }
    if (part === 'answer') {
      let before = '';
      do {
        const r = await api(path + '/items?limit=300' + before);
        text = r.items.findLast(i => i.kind === 'message' && i.author !== 'user' && i.text)?.text;
        before = r.hasOlder && r.items.length ? '&before=' + r.items[0].ord : '';
      } while (!text && before);
    }
    if (!text) return notify('没有可复制的内容。');
    await navigator.clipboard.writeText(text); notify('已复制');
  } catch { notify('复制失败，请再试一次。') }
}
$('list').oncontextmenu = e => {
  const node = e.target.closest('.row'); if (!node) return;
  e.preventDefault(); rowMenuAt(node, e.clientX, e.clientY);
};
$('list').addEventListener('keydown', e => {
  const node = e.target.closest('.row');
  if (!node || e.target.matches('input')) return;
  if (e.key === 'Delete' && special !== 'trash') {
    e.preventDefault(); if (!e.repeat) batch(picked.has(node.dataset.id) ? [...picked] : [node.dataset.id], 'delete');
  } else if (e.key === 'ContextMenu' || e.shiftKey && e.key === 'F10') { e.preventDefault(); rowMenuAt(node) }
});
$('side-scroll').addEventListener('scroll', closeMenu);
function rowMenuAt(node, x, y) {
  const id = node.dataset.id, t = S.threads.find(a => a.id === id), multi = picked.has(id), ids = multi ? [...picked] : [id];
  const move = ['移到分区', destinations(ids), '', false, 'M', 'folder'];
  const openRow = ['打开', () => node.click(), '', false, 'O', 'compare'];
  if (special === 'trash') return popup(node, [['恢复', () => batch(ids, 'restore')], ['全部恢复', () => batch(S.threads.map(a => a.id), 'restore')]], x, y);
  if (!multi && node.dataset.compare) return popup(node, [openRow, move], x, y);
  if (!multi && !t) return;
  const rows = [], pinned = multi ? ids.every(k => S.threads.find(a => a.id === k)?.pinned) : t.pinned;
  rows.push([pinned ? '取消置顶' : '置顶', () => batch(ids, pinned ? 'unpin' : 'pin'), '', false, 'P', pinned ? 'pinned' : 'pin']);
  if (!multi) rows.push(['改名', () => renameRow(node, t), '', false, 'R', 'edit'], ['标签', () => viaHead('tags')(id), '', false, 'T', 'tag'],
    ['复制', [['会话名','title'],['最后一条回答','answer'],['全文','md'],['会话编号','id']].map(([label, part]) => [label, () => copyPart(t, part)]), '', false, '', 'copy'], null);
  const read = ids.every(k => unread.has(k)), mixed = !read && ids.some(k => unread.has(k));
  const mark = on => ids.forEach(k => { if (marks.get(k) !== 'running') setUnread(k, on) });
  if (multi || marks.get(id) !== 'running') rows.push([read ? '标记为已读' : '标记为未读', () => mark(!read), '', false, 'U', read ? 'check' : 'unread']);
  if (mixed) rows.push(['标记为已读', () => mark(false), '', false, '', 'check']);
  rows.push(move, null);
  if (!multi) rows.push(['另开会话', () => viaHead('another')(id), '', false, 'F', 'fork'],
    [desktop.inApp ? '在浏览器里打开' : '在新标签打开', () => window.open('/?thread=' + encodeURIComponent(id), '_blank', 'noopener'), '', false, 'W', 'outside'],
    ['导出', () => viaHead('export')(id), '', false, 'E', 'export'], null);
  const archived = multi ? special === 'archive' : t.archived;
  rows.push([archived ? '取消归档' : '归档', () => batch(ids, archived ? 'unarchive' : 'archive'), '', false, 'A', 'archive'],
    ['删除', () => batch(ids, 'delete'), '', false, 'Delete', 'trash', true]);
  popup(node, rows, x, y);
}
function finishName(save) {
  const title = nameInput.value.trim(), valid = editing === S.cur;
  editing = null;
  nameInput.hidden = true;
  $('title').hidden = false;
  if (save && valid && title) patch({ title });
}
$('rename').onclick = e => {
  e.stopPropagation();
  actions.hidePopover();
  editing = S.cur;
  $('title').hidden = true;
  nameInput.hidden = false;
  nameInput.value = S.thread.title || '';
  nameInput.select();
};
nameInput.onblur = () => finishName(true);
nameInput.onkeydown = e => {
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229 || e.repeat) return;
  if (e.key === 'Enter' || e.key === 'Escape') {
    e.preventDefault();
    finishName(e.key === 'Enter');
    moreBtn.focus();
  }
};
$('back').onclick = () => document.body.classList.remove('reading');
function latest(changed = false) {
  const m = $('msgs'), button = $('latest');
  const distance = m.scrollHeight - m.scrollTop - m.clientHeight;
  if (changed === true && !atEnd()) S.fresh = true;
  if (atEnd() && !S.newer) S.fresh = false;
  button.hidden = !S.cur || S.newChat || (!S.newer && !S.fresh && distance <= m.clientHeight);
  button.textContent = S.newer || S.fresh ? '有新内容' : '回到底部';
}
$('msgs').addEventListener('scroll', latest);
new ResizeObserver(latest).observe($('msgs'));
$('latest').onclick = () => {
  if (S.newer) return open(S.cur, null, S.fromFlow);
  const m = $('msgs');
  m.scrollTo({ top: m.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
};

let count = ''; // 只去掉自己加的那段，会话名本来就带「(12) 」的不动
function updateTitle() {
  const title = document.title.startsWith(count) ? document.title.slice(count.length) : document.title;
  count = itemsToRead.length ? '(' + itemsToRead.length + ') ' : '';
  const next = count + title;
  document.title = next;
}
new MutationObserver(updateTitle).observe(document.querySelector('title'), { childList: true });

function notificationBody(kind, enabled, watching, seen) {
  if (!enabled || watching || seen) return;
  return { done: '做完了', error: '出错了', needs_you: '等你来定' }[kind];
}
// 只有实时结束事件会叫这里，重连时只刷新待处理数。
const notified = new Set();
async function notifyEnd(id) {
  if (!settings.notify || window.Notification?.permission !== 'granted') return;
  try {
    const { items } = await api('/api/inbox');
    const item = items.find(i => (i.compareId || i.runId) === id);
    if (!item) return;
    const watching = !document.hidden && !machines?.away() && document.hasFocus() && (item.compareId ? compare.id === id :
      S.cur === item.threadId && !$('stage').hidden && $('stage').getClientRects().length);
    const body = notificationBody(item.kind, settings.notify, !!watching, notified.has(id + item.kind));
    notified.add(id + item.kind); // 做完之后又要你定，还得再说一声
    if (notified.size > 500) notified.delete(notified.values().next().value);
    if (!body) return;
    const n = new Notification(item.title || '新会话', { body, tag: id });
    n.onclick = () => { window.focus(); n.close(); machines?.home(); item.scheduleId ? schedules.show(item.scheduleId) : item.compareId ? compare.show(id) : item.threadId ? open(item.threadId) : board.show() };
  } catch { }
}
let runningChanges = null, inboxVersion = 0, itemsToRead = [];
const lazyInbox = later(syncInbox, 100);
async function syncInbox() {
  const version = ++inboxVersion;
  runningChanges = new Map();
  try {
    const { items, running } = await api('/api/inbox');
    if (version !== inboxVersion) return;
    itemsToRead = items;
    S.running = mergeRunning(running, runningChanges);
    runningChanges = null;
    updateMarks(); updateTitle(); renderWelcome();
    updateBusy();
  } catch { }
}
function markSeen() {
  const id = S.cur;
  if (!id || !S.thread || !S.run || S.run.active || reviewBusy(S.run.review) ||
    document.hidden || machines?.away() || !document.hasFocus() || $('stage').hidden || !$('stage').getClientRects().length) return;
  api('/api/threads/' + id + '/seen', { at: S.run.seenAt }, 'POST').then(lazyInbox).catch(() => {});
}
let armed = 0;
$('stop-all').onclick = async () => {
  const btn = $('stop-all'), calm = () => { clearTimeout(armed); armed = 0; btn.textContent = '全停' };
  if (!armed) { btn.textContent = '确认全停？'; armed = setTimeout(calm, 3000); return } // 挨着状态条，容易误点
  calm();
  btn.disabled = true;
  try {
    const { stopped } = await api('/api/stop-all', {}, 'POST');
    notify('已停止 ' + stopped + ' 个');
    lazyInbox();
  } catch (e) { notify(e.message) }
  finally { btn.disabled = false }
};
window.addEventListener('focus', markSeen);
document.addEventListener('visibilitychange', markSeen);
const devices = desktop.embedded ? null : devicesUi({ api, el });
const machines = desktop.embedded ? null : hostsUi({ api, el, $ });
const { openRoles, openAgents, refreshAgents, reload: reloadSettings, optionsChanged, save: saveSetting, open: openSettingsPage } = initSettings(api, $, el, () => {
  $('input').placeholder = normalHint();
  if (S.newChat) { S.newProvider = curProvider(); renderNewChat() }
  if (draftKey()) { renderModels(); renderRunControls(); autoGrow() }
  if ($('branch').open && !branch.saving) {
    const sel = $('branch-who'), was = sel.value, gone = roleId(was) && !roleConfig(roleId(was));
    if (gone) $('branch-error').textContent = '你选的角色已经删了，换一个。';
    fillWho(sel, was || currentWho());
    if (gone || !was) sel.value = ''; // 空着就创建不了，等重新选
    previewBranch();
  }
  syncSidebar();
  refreshQuota();
  board.onSettings();
}, () => {
  if (!enterFlows('settings', null)) return false;
  silence();
  ++S.token;
  return true;
}, () => S.options?.providers || [], () => memory.show(), shown, async id => {
  await optReq;
  await loadOptions(true);
  if (!id) return;
  if (!providerInfo(id)?.ok) throw new Error('现在还不能聊天，请重新检查。');
  await startWith(id, '');
}, machines, devices);
const arrive = arrivals({ el, api, NAME, PROVIDERS: BUILTINS, onReady: () => loadOptions(true), start: p => { storeLocal('arrived', '1'); if (p) startWith(p, ''); else openNewChat() } });
const palette = commandPalette({ $, el, api, NAME, enabled: availableMembers, startWith, scope: () => S.filter, inLens,
  projectName, threads: () => [...S.threads, ...comparisons].sort((a, b) => b.updatedAt - a.updatedAt),
  waiting: () => itemsToRead.filter(i => i.kind !== 'done' && i.threadId).map(i => S.threads.find(t => t.id === i.threadId)).filter(Boolean),
  open: (t, ord) => t.members ? compare.show(t.id) : open(t.id, ord),
  commands: () => [
    { title: '查看已归档', icon: 'archive', run: () => switchList('archive') },
    { title: '最近删除', icon: 'trash', run: () => switchList('trash') },
    { title: '新会话', icon: 'plus', key: 'Ctrl+Shift+O', run: openNewChat },
    { title: '新建分区', icon: 'tag', run: () => nameSection() },
    { title: '状态台', icon: 'board', also: '在忙 进度', run: () => board.show() },
    ...shown().length > 1 ? [{ title: '开群聊', icon: 'flow', also: '大家一起', run: () => startWith('group', '') }] : [],
    ...availableMembers().filter(canRead).length > 1 ? [{ title: '同题对比', icon: 'compare', also: '比一比', run: () => startWith('compare', '') }] : [],
    { title: 'AI 之间', icon: 'flow', also: '派活 复核 流程', run: () => $('flows-btn').click() },
    { title: '决定', icon: 'decision', also: '决定墙', run: () => decisions.show() },
    { title: '定时任务', icon: 'clock', run: () => schedules.show() },
    { title: '用量统计', icon: 'chart', also: '额度', run: () => usage.show() },
    { title: '记忆和规则', icon: 'memory', run: () => memory.show() },
    { title: '设置', icon: 'gear', run: () => openSettingsPage() },
    { title: '看三家到位没有', icon: 'eye', also: '报到 登录 安装 自检', run: () => arrive.show() },
    { title: '收放左栏', icon: 'sidebar', key: 'Ctrl+B', run: () => $('side-toggle').click() },
    ...S.thread && !S.newChat ? [{ title: '导出这个会话', icon: 'export', run: () => $('export').click() }, { title: '给这个会话改名', icon: 'edit', run: () => $('rename').click() }] : [],
    ...Object.entries(styles).map(([key, name]) => ({ title: '换成「' + name + '」', icon: 'eye', also: '风格 主题 颜色 皮肤', run: () => saveSetting('style', key) }))
  ] });
const welcomeCache = new Map();
function renderWelcome() {
  const box = $('welcome');
  if (!S.loaded || S.cur || S.newChat || S.flowView || S.resuming) return;
  const entries = [{ key: 'title', make: () => ({ node: el('h1', '', '今天想聊点什么？') }) },
    { key: 'new', make: () => {
      const node = el('button', '', '新会话'); node.dataset.icon = 'plus'; node.onclick = openNewChat;
      return { node };
    } }];
  if (itemsToRead.length) entries.push({ key: 'inbox', sig: itemsToRead.length, make: () => {
    const node = el('button', '', '等你处理 · ' + itemsToRead.length);
    node.dataset.icon = 'board'; node.onclick = () => board.show(); return { node };
  } });
  for (const t of S.threads.slice(0, 3)) {
    const who = t.grp ? t.grp.members.map(p => NAME[p]).join(' / ') : NAME[t.provider] || t.provider;
    entries.push({ key: t.id, sig: [t.title, who, t.updatedAt].join('\0'), make: () => ({
      node: row(t, [t.grp ? who : ''], () => open(t.id))
    }) });
  }
  reconcile(box, entries, welcomeCache);
  box.hidden = false;
}
// 远程的文件夹没法用本机的选择窗口，边输边列出那一层的子文件夹
if (desktop.embedded) {
  let asked = 0;
  const list = later(async () => {
    const n = ++asked, { dirs } = await api('/api/dirs?path=' + encodeURIComponent($('cwd').value.trim())).catch(() => ({ dirs: [] }));
    if (n === asked && dirs.length) $('folders').replaceChildren(...dirs.map(d => { const o = el('option'); o.value = d; return o }));
  }, 150);
  $('cwd').placeholder = '输入路径，会列出子文件夹';
  $('cwd').addEventListener('input', list); $('cwd').addEventListener('focus', list);
}
// 在自己的窗口里才有的
if (desktop.inApp) {
  desktop.followTheme();
  $('dictate').hidden = $('browse').hidden = false;
  $('dictate').onclick = () => { $('input').focus(); desktop.ask('dictate') };
  $('browse').onclick = () => { $('folder-pop').hidePopover(); desktop.ask('folder', { path: $('cwd').value.trim() }) };
  $('in-terminal').onclick = () => { actions.hidePopover(); desktop.ask('terminal', { cwd: currentProject() || '' }) };
  actions.addEventListener('beforetoggle', () => { $('in-terminal').hidden = !currentProject() });
  desktop.on('folder', ({ path }) => { if (!S.newChat) return; $('cwd').value = path; $('cwd').oninput(); $('input').focus() });
  desktop.on('paths', ({ paths }) => {
    const ta = $('input'); if (!ta.getClientRects().length || ta.disabled) return;
    ta.setRangeText(desktop.quotePaths(paths), ta.selectionStart, ta.selectionEnd, 'end'); ta.oninput(); ta.focus();
  });
  desktop.on('new', () => { machines?.home(); openNewChat() });
}
async function resume() {
  const url = new URL(location.href), requested = url.searchParams.get('thread');
  if (requested !== null) { url.searchParams.delete('thread'); history.replaceState(history.state, '', url) }
  const id = requested ?? readLocal('thread');
  if (!canResume(S.token, document.querySelector('dialog[open]'))) return;
  if (id?.startsWith('compare.')) return compare.show(id.slice(8));
  if (id === '__usage__') return usage.show();
  if (id === '__board__') return board.show();
  if (id === '__decisions__') return decisions.show();
  if (id === '__schedules__') return schedules.show();
  if (id === '__memory__') return memory.show();
  if (id === '__new__') return openNewChat();
  if (!id || !/^[\w.-]+$/.test(id)) return;
  try {
    resuming = { id };
    const url = '/api/threads/' + id + '/items?limit=100';
    let data, tries = 0; // 正忙的会话一直有更新，重取三次就打开，后面靠直播补
    do {
      resuming.changed = false;
      data = await api(url);
      if (!canResume(S.token, document.querySelector('dialog[open]')) || data.thread?.id !== id) return;
    } while (resuming.changed && ++tries < 3);
    await open(id, null, null, data);
    if (resuming.changed) await refresh(); // 打开前到的更新没人接
  } catch { } finally { resuming = null }
}
S.resuming = true;
desktop.ask('ready');
resume().finally(() => { S.resuming = false; renderWelcome() }); findLost().catch(() => { });
renderFilters(); renderStatus(); connect(); loadOptions();
loadThreads().catch(() => { $('list').replaceChildren(el('p', 'note', '后台没有响应，确认它还开着。')) });
