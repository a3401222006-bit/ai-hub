import { t as tr, lang, ts, sep } from './i18n.js';
import { widgetNode, initWidgets, appendWidgetPrompt } from './widget.js';
import { nextStep } from './nextstep.js';
import { todoCard } from './todo.js';
import { showWidget, splitWidgets, widgetText } from './widget-markers.js';
import { folderProbe } from './trees.js';
import { popup, closeMenu } from '/menu.js';
import { families, mergedPrefs, projectOrder, reorder, rangeIds, groupSections, moveThread, deleteSection, restoreSection, shiftSection, projectRows, slipIn, visibleThread, changeProject, foldersFor, autoFolder, usedFolder } from '/sidebar.js';
import { projectName as originalName, legacyProjectName, setProjectNames, flowProjects, flowSections, flowHighlights, foldedGroups, flowGroups, hiddenSteps, noticeDelay } from '/ui.js';
import { backupDrafts, restoreDrafts, otherTool, states, canStop, clean, decodeDrafts, mergeDraft, mergeRunning, afterSend, recent, canResume, rowIndex } from '/ui.js';
import { nextCanSend, pageDirection, steerPending, toolPics, toolText, relativeTime, speechText, quoteText, undoMatch } from '/ui.js';
import { NAME, PROVIDERS, BUILTINS, updateRoster, canRead } from '/roster.js';
import { settings, initSettings, roleConfig, roleTitles, styles, visibleRole } from '/settings.js';
import { whereAmI, comeBack, uncover } from '/relang.js';
import { comparePage, quietMinutes } from '/compare.js';
import { markdown, copyButton, setMd } from '/md.js';
import { drawQuota, reading as quotaReading, meterOf, spent } from '/quota.js';
import { usagePage } from '/usage.js';
import { compact } from '/usage-fmt.js';
import { sidePanel } from '/panel.js';
import { filename } from '/filename.js';
import { bindContext } from '/context.js';
import * as steps from '/steps.js';
import { face, setMood, setArt } from '/faces.js';
import { GOOD_AT, initComposer } from '/composer.js';
import { dateBucket, dateLabels, groupMode, cleanTitle, shortTime } from '/titles.js';
import { decisionsFeature, firstSentence, parseCarriedBlock } from '/decisions.js';
import { boardPage } from '/board.js';
import { schedulesFeature } from '/schedules.js';
import { memoryPage, diffLines } from '/memory.js';
import { commandPalette } from '/palette.js';
import { arrivals } from '/arrivals.js';
import * as desktop from '/desktop.js';
import { devicesUi } from '/devices.js';
import { hostsUi } from '/hosts.js';
import { awayUi } from '/away.js';
import { updateUi } from '/update.js';
import { backGesture, swipes } from '/back.js';
import { splitUi } from '/split.js';
import { standState, bestStandIn, standRow } from '/standin.js';
import { slashQuery, pickCommands, say } from '/slash.js';
const $ = id => document.getElementById(id);
const JEV = { pass: tr('Jev 已通过'), check: tr('Jev 需人工查看'), fail: tr('Jev 判定无结果'), none: tr('Jev 未运行') };
const FROM = { review: tr('复核'), app: '', ask_gpt: tr('已委派'), ask_gemini: tr('已委派'), exec: tr('已委派'), scheduled: tr('定时'), subagent: tr('子 Agent'), hub: tr('GluB') };
const FORCEABLE = new Set(['no_snapshot', 'recently_active', 'desktop_session', 'changed_since']);
const FILE_ST = { A: tr('新增'), M: tr('修改'), D: tr('删除') };
const stripReq = s => (s || '').replace(/^<USER_REQUEST>\n?(?:\/plan )?|\n?<\/USER_REQUEST>[\s\S]*$/g, '');
const readable = s => s?.includes('\ue200visualize') ? widgetText(s, tr('互动演示')) : s;
const cachedMembers = readLocal('members').split(',');
const S = {
  members: PROVIDERS.filter(p => cachedMembers.includes(p)),
  threads: [], cur: null, thread: null, items: [], older: false, newer: false,
  filter: '', host: '', busy: false, token: 0,
  newChat: false, newProvider: '', newCwd: readLocal('cwd'), cwdPicked: false,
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
  if (lost.has(draftKey())) {
    if ($('input').value) saveDraft(); // 空框建的草稿会挡住找回的模型和角色
    restoreDraft();
  }
}
S.newGroup = S.drafts.get('__new__')?.group;
const reviewEl = el('div'), todoEl = el('div'), nextEl = el('div'); todoEl.id = 'todo'; nextEl.id = 'next-step';
const liveEl = el('div'), pendEl = el('div'), runFootEl = el('div'); liveEl.id = 'live'; pendEl.id = 'pending'; runFootEl.id = 'run-foot';
// 按 key 复用节点：sig 没变就原样留着（选中、展开、滚动都不受影响），变了才更新或重建。parent 里只放这里管的节点。
function reconcile(parent, entries, cache) {
  const want = new Set(entries.map(e => e.key));
  for (const [k, c] of cache) if (!want.has(k)) { c.node.remove(); cache.delete(k) } // 先去掉不要的，后面的就不用挪（挪动会让演示重新加载）
  let ref = parent.firstChild;
  for (const e of entries) {
    let c = cache.get(e.key);
    if (c && c.sig === e.sig) { /* 不动 */ }
    else if (c && e.update && c.struct === e.struct) { e.update(c); c.sig = e.sig }
    else {
      const rec = e.make(c); rec.sig = e.sig; rec.struct = e.struct;
      if (c?.node.parentNode === parent) { if (c.node === ref) ref = rec.node; c.node.replaceWith(rec.node) }
      cache.set(e.key, c = rec);
    }
    if (c.node === ref) ref = ref.nextSibling; else parent.insertBefore(c.node, ref);
  }
  while (ref) { const n = ref.nextSibling; ref.remove(); ref = n }
}
// 每个会话一块已经画好的对话（最多留 10 个），切回来先用它，再拿新数据原地更新
const views = new Map();
const newView = () => ({ box: el('div', 'items'), cache: new Map() });
let view = newView();
const mount = () => { const m = $('msgs'); if (m.firstChild !== view.box || m.lastChild !== nextEl || todoEl.parentNode !== m) m.replaceChildren(view.box, liveEl, pendEl, runFootEl, reviewEl, todoEl, nextEl) };
function saveView() {
  endWatch?.abort();
  if (!S.cur || S.newChat) return;
  views.delete(S.cur);
  if (!S.thread || !S.items.length) return;
  view.box.querySelector('.hit')?.classList.remove('hit');
  const m = $('msgs'), top = m.getBoundingClientRect().top, end = !S.newer && atEnd();
  const anchor = !end && [...m.querySelectorAll('[data-ord]')].find(n => n.getBoundingClientRect().bottom > top);
  views.set(S.cur, { view, thread: S.thread, items: S.items, older: S.older, newer: S.newer, y: m.scrollTop, end,
    ord: anchor ? +anchor.dataset.ord : null, offset: anchor && anchor.getBoundingClientRect().top - top });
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
  if (!r.ok) throw Object.assign(new Error(ts(data.message) || 'HTTP ' + r.status), { status: r.status, error: data.error, files: data.files, unsent: data.unsent, given: data.given, data });
  return data;
}
async function withForce(fn, lost) {
  try { return await fn(false) }
  catch (e) {
    if (e.status === 409 && FORCEABLE.has(e.error)) {
      if (e.unsent?.length) lost?.(e.unsent); // 重试只带这一句，别的窗口排的话先还回来
      const files = Array.isArray(e.files) && e.files.length ? '\n\n' + e.files.map(f => typeof f === 'string' ? f : f.path || '').filter(Boolean).join('\n') : '';
      if (confirm((e.message || tr('确定继续？')) + files)) return await fn(true);
      return null;
    }
    throw e;
  }
}
const time = ms => {
  if (!ms) return ''; const d = new Date(ms), now = new Date(), hm = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  if (lang !== 'zh-CN') return d.toLocaleString(lang, { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return tr('{0}{1}月{2}日 {3}', d.getFullYear() === now.getFullYear() ? '' : tr('{0}年', d.getFullYear()), d.getMonth() + 1, d.getDate(), hm);
};
const setErr = msg => { const n = $('err'); n.hidden = !msg; n.textContent = msg || '' };

/* ---- 左栏 ---- */
function treeLabel(tree) {
  const badge = el('span', 'tree-badge', tr('独立副本'));
  badge.title = tree.branch;
  return badge;
}
function row(t, sub, onclick, hide = []) {
  const b = el('button', 'row p-' + t.provider), title = cleanTitle(t.title);
  b.type = 'button';
  if (t.host) { b.dataset.away = t.id; b.classList.toggle('off', t.off) } // 别的机器上的：没有 data-id，拖动、批量、菜单这些本机的事都碰不到它
  else b.dataset.id = t.id;
  b.title = [title, [NAME[t.provider], projectName(t.project), time(t.updatedAt)].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  const name = el('b'), dot = el('span', 'live-dot'), more = el('span', 'row-more');
  dot.setAttribute('role', 'img'); more.setAttribute('aria-hidden', 'true'); more.dataset.icon = 'dots';
  const mark = el('span', 'row-faces');
  for (const p of providersOf(t).slice(0, 2)) mark.append(face(p, 'idle', { size: 20 }));
  name.append(mark, el('span', 'vh', t.grp ? tr('群聊，') : ''), el('span', 'vh', NAME[t.provider] ? NAME[t.provider] + sep.comma : ''),
    el('span', 't-name', title), ...(t.tree ? [treeLabel(t.tree)] : []), ...(t.host ? [away.badge(t)] : []), dot, el('span', 'r-time', shortTime(t.updatedAt)), ...t.host ? [] : [more]);
  b.append(name);
  if (hide.includes('time')) b.querySelector('.r-time').remove();
  if (!hide.includes('tags') && t.tags?.length) b.append(el('span', 'tags', t.tags.map(tag => '#' + tag).join(' ')));
  const text = sub.filter(Boolean);
  if (text.length) { const s = el('small'); s.append(...text); b.append(s) }
  if (t.child) b.classList.add('kid');
  function foldKids(close) {
    if (close === t.closed) return;
    if (close) foldedKids.add(t.id); else foldedKids.delete(t.id);
    storeLocal('foldedKids', JSON.stringify([...foldedKids]));
    const focused = document.activeElement === b;
    renderList();
    if (focused) listCache.get('r:' + t.id)?.node.focus({ preventScroll: true });
  }
  if (t.closed !== undefined) {
    const arrow = el('span', 'kids-toggle');
    arrow.dataset.icon = 'chevron';
    name.querySelector('.t-name').after(arrow);
    b.setAttribute('aria-expanded', String(!t.closed));
    b.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation(); foldKids(e.key === 'ArrowLeft');
    };
  }
  if (!t.host) b.setAttribute('aria-haspopup', 'menu');
  b.onclick = e => {
    if (e.target.closest('.kids-toggle')) { e.stopPropagation(); return foldKids(!t.closed) }
    if (t.host) return onclick();
    if (e.target.closest('.row-more')) return rowMenuAt(b, e.clientX, e.clientY);
    if (!picked.size && !special && !t.members && split?.click(e, t.id)) { e.stopPropagation(); if (document.body.classList.contains('side-over')) showSide(false); return }
    if (b.closest('#list') && (picked.size || e.ctrlKey || e.metaKey || e.shiftKey)) {
      e.stopPropagation(); return toggleRow(t.id, e.shiftKey);
    }
    onclick();
  };
  updateRow(b); return b;
}
const stateLabels = { running: tr('正在运行'), needs_you: tr('待你确认'), error: tr('出错'), done: tr('未读') };
let split; // 左右各放一个会话，只有主窗口有
let away = null; // 别的机器上的会话
// 手动标的未读只存在本机，打开那条会话就清
let unread = new Set();
try { unread = new Set(JSON.parse(readLocal('unread')) || []) } catch { }
function setUnread(id, on) {
  if (unread.has(id) === on) return;
  if (on) unread.add(id); else unread.delete(id);
  storeLocal('unread', JSON.stringify([...unread]));
  updateMarks();
}
const currentMarks = () => new Map([...states([...itemsToRead, ...[...unread].map(threadId => ({ threadId, kind: 'done' }))], [...S.running, ...comparisons.filter(c => c.running).map(c => c.id)]), ...away?.marks() || []]);
let comparisons = [], marks = new Map();
function updateRow(row) {
  const id = row.dataset.id || row.dataset.away, kind = marks.get(id) || '';
  if ((row.dataset.state || '') === kind) return;
  row.dataset.state = kind;
  row.classList.toggle('running', kind === 'running');
  const dot = row.querySelector('.live-dot');
  dot.title = stateLabels[kind] || '';
  dot.setAttribute('aria-label', dot.title);
  dot.textContent = { needs_you: '!', error: '×' }[kind] || '';
}
function updateMarks(draw = true) {
  const next = currentMarks();
  const previous = marks;
  marks = next; if (draw) renderList(); renderRail(); lensMarks();
  for (const { node } of listCache.values()) {
    const id = node.dataset.id || node.dataset.away;
    if (id && previous.get(id) !== next.get(id)) updateRow(node);
  }
}
function setRunning(id, on) {
  runningChanges?.set(id, on);
  if (S.running.has(id) === on) return;
  if (on) S.running.add(id); else S.running.delete(id);
  if (on && id === S.cur) todo.markRunning(id);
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
  go.replaceChildren(dot, el('span', '', [running && tr('{0} 个运行中', running), waiting && tr('{0} 个待你确认', waiting)].filter(Boolean).join(' · ')));
  board.updateButton({ waiting: itemsToRead.length, running });
}
// 左栏收起来时，只露最要紧的三个
function renderRail() {
  const order = ['needs_you', 'error', 'running'], known = new Map([...S.threads || [], ...comparisons].map(t => [t.id, t]));
  const list = [...marks].filter(([id, kind]) => order.includes(kind) && known.has(id)).sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1])).slice(0, 3);
  $('rail-live').replaceChildren(...list.map(([id, kind]) => {
    const t = known.get(id), b = el('button', 'rail-item p-' + (t.provider || 'jev'));
    b.type = 'button'; b.dataset.state = kind; b.title = cleanTitle(t.title) + sep.open + stateLabels[kind] + sep.close; b.setAttribute('aria-label', b.title);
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
const important = id => id === (S.cur || compare.id || away?.id) || ['running', 'needs_you', 'error'].includes(marks.get(id));
const foldedKids = foldedGroups(readLocal('foldedKids'));
const listCache = new Map(), folded = foldedGroups(readLocal('folded'));
// 旧版按中文标题存折叠状态。
const oldDates = { 今天: 'today', '近 7 天': 'week', '近 30 天': 'month', 更早: 'older' }; // 不翻
const dates = new Set([...foldedGroups(readLocal('foldedDates') || '["month","older"]')].map(k => oldDates[k] || k));
if (folded.delete('置顶')) folded.add('pinned'); // 不翻
const mode = () => groupMode(readLocal('groupBy:' + S.filter));
$('group-by').onclick = () => {
  storeLocal('groupBy:' + S.filter, mode() === 'time' ? 'project' : 'time'); renderList();
};
let sidebarSnapshot = '';
function syncSidebar() {
  const value = JSON.stringify(settings.sidebar);
  if (value === sidebarSnapshot) return;
  const first = !sidebarSnapshot;
  sidebarSnapshot = value;
  filterNow(); renderList();
  if (S.thread && !S.newChat) {
    $('meta').textContent = projectName(S.thread.project);
    $('meta').title = [NAME[S.thread.provider], FROM[S.thread.origin], projectName(S.thread.project)].filter(Boolean).join(' · ');
  }
  if (first ? S.loaded && viewPrefs().scheduled : S.loaded || listVersion) loadThreads().catch(lazyThreads);
}
function editProject(key, change) {
  const focused = document.activeElement;
  saveSetting({ sidebarChange: sidebar => changeProject(sidebar, key, change), failed: () => notify(tr('保存失败，已恢复原值。')) });
  if (!focused.isConnected) listCache.get('p:' + key)?.node.querySelector('[data-icon=filter]')?.focus({ preventScroll: true });
}
async function newInProject(key, who = S.filter) {
  if (!S.options) await loadOptions();
  if (away?.ready().some(h => h.id === S.host)) return away.create(S.host, who, key);
  const folders = S.options?.folders?.filter(f => f.name === key) || [];
  const there = !folders.length && !S.threads.some(t => t.project === key) && away?.having(t => t.project === key); // 只有那台才有的项目
  if (there) return away.create(there, who, key);
  const token = S.token;
  await newFromSide(who || (/^g-p-[0-9a-f]+$/i.test(key) ? 'codex' : '')); // ChatGPT 的项目说明只有 GPT 会读
  if (!S.newChat || S.token !== token + 1) return;
  if (document.body.classList.contains('side-over')) showSide(false);
  $('cwd').value = folders.length === 1 ? folders[0].cwd : '';
  $('cwd').oninput();
  if (folders.length !== 1) {
    setErr(tr('无法确定文件夹，请先选择。'));
    $('folder-pop').showPopover({ source: $('folder-btn') }); $('cwd').focus();
  }
}
const sections = () => settings.sidebar?.sections || [];
const sectionFolds = foldedGroups(readLocal('foldedSections'));
function editSections(sidebarChange) {
  saveSetting({ sidebarChange, failed: () => notify(tr('保存失败，已恢复原值。')) });
}
let sectionInput;
function nameSection(section, thread) {
  if (!section && sections().length >= 30) return notify(tr('最多创建 30 个分区。'));
  document.body.classList.remove('reading'); showSide(true);
  const head = section ? listCache.get(section.id)?.node : el('h2', 'project-head');
  if (!head) return;
  if (!section) { sectionInput = head; renderList() }
  const field = el('input');
  field.className = 'name-edit'; field.maxLength = 40; field.placeholder = tr('分区名称'); field.value = section?.name || '';
  field.setAttribute('aria-label', tr('分区名称'));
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
  const trigger = add('dots', tr('{0} 的菜单', title), () => groupMenu(trigger, key, section, headers.get(node.dataset.group)));
  trigger.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.stopPropagation(); e.preventDefault(); trigger.click() }
  };
  trigger.setAttribute('aria-haspopup', 'menu');
  if (!section && key !== null && key) add('plus', tr('在此项目中新建会话'), () => newInProject(key));
  node.oncontextmenu = e => { e.preventDefault(); groupMenu(trigger, key, section, headers.get(node.dataset.group), e) };
}
function renameProject(trigger, key) {
  const head = trigger.parentNode, field = el('input'), hint = el('span', '', tr('仅修改显示名称，不会重命名文件夹'));
  field.className = 'name-edit'; field.value = projectName(key); field.setAttribute('aria-label', hint.textContent);
  head.classList.add('editing'); head.append(field, hint);
  const finish = () => { field.onblur = null; field.remove(); hint.remove(); head.classList.remove('editing'); trigger.focus() };
  field.onkeydown = e => {
    if (e.isComposing) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); finish() }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const name = field.value.trim();
    if ([...name].length > 40) return notify(tr('名称最多 40 个字。'));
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
    S.filter = ''; onlyProject = null; machines?.all();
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
  const parts = [['time', tr('时间')], ['tags', tr('标签')]].map(([k, label]) => [
    local ? tr('显示{0}', label) : label, () => save({ hide: hide.includes(k) ? hide.filter(x => x !== k) : [...hide, k] }), hide.includes(k) ? '' : '✓'
  ]);
  if (!local) parts.push([tr('定时会话'), () => save({ scheduled: !p.scheduled }), p.scheduled ? '✓' : '']);
  return [
    choices(tr('排序方式'), 'sort', [['updated',tr('最近更新')],['created',tr('创建时间')],['name',tr('名称')]]),
    choices(tr('最近活动'), 'within', [[0,tr('全部时间')],[1,tr('今天')],[7,tr('近 7 天')],[30,tr('近 30 天')]]),
    ...local ? [...parts, [tr('与列表一致'), () => editProject(key, x => {
      delete x.sort; delete x.within; delete x.hide; delete x.archived;
    })]] : [[tr('显示'), parts]]
  ];
}
$('filter-btn').onclick = () => {
  const modes = [['project',tr('项目')],['time',tr('时间')]];
  popup($('filter-btn'), [
    [tr('分组依据'), modes.map(([k, text]) => [text, () => { storeLocal('groupBy:' + S.filter, k); renderList() }, mode() === k ? '✓' : '']), modes.find(([k]) => k === mode())[1]],
    ...displayOptions(),
    ...tagsAvailable.length ? [[tr('标签'), ['', ...tagsAvailable].map(tag => [tag || tr('全部'), () => { S.tag = tag; filterNow(); renderList() }, S.tag === tag ? '✓' : '']), S.tag || tr('全部')]] : [],
    null, [tr('新建分区'), () => nameSection()], null,
    [tr('恢复默认'), () => resetList(true), '', !S.tag && !Object.keys(viewPrefs()).length && mode() === groupMode()],
    [tr('查看全部'), () => resetList(false)], [tr('查看已归档'), () => switchList('archive')], [tr('最近删除'), () => switchList('trash')],
    ...special === 'trash' ? [[tr('全部恢复'), () => batch(S.threads.map(t => t.id), 'restore'), '', !S.threads.length]] : []
  ]);
};
function placeProject(key, target, after) {
  editSections(sidebar => reorder(sidebar, arrange(sidebar, [...new Set([...S.threads.map(t => t.project || ''), ...projectKeys])]), key, target, after));
}
function groupMenu(trigger, key, section, record, e) {
  const { rows } = record, ids = record.ids();
  const entries = [], project = !section && key !== null;
  // 挂在这里但属于别的项目的子会话，不跟着这个项目一起归档、删除
  const targets = rows.flatMap(t => [t, ...t.kids]).filter(t => (!project || (t.project || '') === key) && !t.members && !t.archived && !t.host && inLens(t)).map(t => t.id);
  if (section) {
    const i = sections().findIndex(s => s.id === section.id), saved = sections()[i];
    const move = step => editSections(sidebar => shiftSection(sidebar, section.id, step));
    entries.push([tr('重命名'), () => nameSection(saved)], [tr('上移'), () => move(-1), '', i <= 0], [tr('下移'), () => move(1), '', i === sections().length - 1]);
  } else if (project) {
    const i = projectKeys.indexOf(key);
    if (key) entries.push([tr('新会话'), () => newInProject(key), originalName(key)]);
    entries.push([tr('重命名'), () => renameProject(trigger, key)], null, [tr('上移'), () => placeProject(key, projectKeys[i - 1]), '', !!special || i <= 0],
      [tr('下移'), () => placeProject(key, projectKeys[i + 1], true), '', !!special || i === projectKeys.length - 1], [tr('移至最前'), () => placeProject(key, projectKeys[0]), '', !!special || i <= 0]);
    if (settings.sidebar?.order?.length) entries.push([tr('恢复自动排序'), () => editSections(sidebar => reorder(sidebar, [], null))]);
    entries.push(null);
  }
  entries.push([tr('全选'), () => { record.expand(); selectRows(ids) }, '', !ids.length]);
  if (project) entries.push([onlyProject === key ? tr('查看全部项目') : tr('仅看此项目'), () => {
    onlyProject = onlyProject === key ? null : key; filterNow(); renderList();
  }], [tr('项目显示方式'), displayOptions(key)]);
  const fold = on => {
    for (const r of headers.values()) {
      if (on) r.bucket.add(r.foldKey); else r.bucket.delete(r.foldKey);
      storeLocal(r.storage, JSON.stringify([...r.bucket]));
    }
    renderList();
  };
  entries.push([tr('全部折叠'), () => fold(true)], [tr('全部展开'), () => fold(false)]);
  if ((project || section) && !special) {
    entries.push(null, [tr('全部归档（{0}）', targets.length), () => batch(targets, 'archive'), '', !targets.length]);
    if (project) entries.push([tr('全部删除（{0}）', targets.length), () => batch(targets, 'delete'), '', !targets.length, '', '', true]);
  }
  if (section) entries.push([tr('删除分区'), () => {
    const index = sections().findIndex(s => s.id === section.id), saved = sections()[index];
    editSections(sidebar => deleteSection(sidebar, section.id));
    notify(tr('已删除分区'), { label: tr('撤销'), action: () => editSections(sidebar => restoreSection(sidebar, saved, index)) });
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
  split?.title();
  const list = $('list'), entries = [];
  const byTime = mode() === 'time', now = Date.now();
  $('group-by').textContent = byTime ? tr('按时间') : tr('按项目');
  const groups = new Map(), allRows = S.threads.concat(comparisons, special ? [] : away?.rows().filter(t => visibleThread(t, false, { scheduled: !!viewPrefs().scheduled })) || []);
  const shown = allRows.filter(matches).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  if (!byTime && !readLocal('foldedRaw')) {
    for (const t of allRows) {
      const legacy = legacyProjectName(t.project);
      if (folded.has(legacy)) rawFolds.add(t.project || '');
    }
    if (S.loaded && !S.scanning && allRows.length) storeLocal('foldedRaw', JSON.stringify([...rawFolds]));
  }
  const { groups: custom, rest } = groupSections(families(shown, allRows, sections()), special ? [] : sections());
  const owners = new Map((special ? [] : sections()).map(s => [custom.get(s.id), s]));
  for (const rows of custom.values()) {
    if (rows.length || !(S.tag || S.filter || onlyProject !== null)) groups.set(rows, rows);
  }
  for (const t of rest) {
    const k = t.pinned ? null : byTime ? dateBucket(t.latest ?? t.updatedAt, now) : t.project || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  headers.clear();
  projectKeys = arrange(settings.sidebar || { projects: {} }, [...groups.keys()].filter(k => !byTime && typeof k === 'string'));
  const places = new Map(projectKeys.map((k, i) => [k, i]));
  const rank = k => k === null ? 302 : Array.isArray(k) ? 301 : byTime ? 0 : projectKeys.length - (places.get(k) ?? -1);
  for (const k of [...groups.keys()].sort((a, b) => rank(b) - rank(a))) {
    const section = owners.get(k);
    const dated = !section && byTime && k !== null, project = !section && !byTime && k !== null;
    const title = section ? section.name : project ? projectName(k) : dated ? dateLabels[k] : tr('置顶'), prefs = special ? {} : project ? mergedPrefs(settings.sidebar || { projects: {} }, k) : viewPrefs();
    const rows = groups.get(k), ids = rows.flatMap(t => [t.id, ...t.kids.map(k => k.id)]), expanded = expandedProjects.has(k) || showEvery || !!special;
    const { visible, count, more } = projectRows(rows, prefs, now, !project || expanded, important, foldedKids);
    if (!section && !count) continue;
    const label = count === ids.length ? count : count + '/' + ids.length;
    const key = section ? section.id : project ? 'p:' + k : 'h:' + (k ?? 'pinned');
    const foldKey = section ? section.id : k ?? 'pinned';
    const bucket = section ? sectionFolds : project ? rawFolds : dated ? dates : folded, closed = bucket.has(foldKey);
    headers.set(key, { rows, bucket, foldKey, ids: () => projectRows(rows, prefs, now, true, important, foldedKids).visible.filter(t => !t.host).map(t => t.id),
      storage: section ? 'foldedSections' : project ? 'foldedRaw' : dated ? 'foldedDates' : 'folded',
      expand: () => { bucket.delete(foldKey); if (project) expandedProjects.add(k); renderList() } });
    const update = c => {
      c.ids = ids;
      c.button.setAttribute('aria-expanded', String(!closed));
      c.button.querySelector('small').textContent = label;
      c.button.title = count === ids.length ? title : tr('{0}，最近有活动的 {1} 条，共 {2} 条', title, count, ids.length);
    };
    entries.push({ key, struct: section?.name ?? (project ? title : key), sig: JSON.stringify([title, closed, ids, count]), update, make: () => {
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
    if (section && !count) entries.push({ key: 'empty:' + key, sig: key, make: () => ({ node: el('p', 'note section-empty', tr('将会话拖到此处，或在会话菜单中选择「移到分区」')) }) });
    const hide = prefs.hide || [];
    for (const t of visible) {
      if (t.members) {
        entries.push({ key: 'c:' + t.id, sig: JSON.stringify([t, hide, title]), make: () => compare.entry(t, hide) });
        continue;
      }
      entries.push({ key: 'r:' + t.id, sig: [t.child, String(t.closed), projectName(t.project), hide, t.title, t.provider, NAME[t.provider], t.grp?.members?.map(id => [id, NAME[id]]), t.tags, t.origin, t.archived, t.updatedAt, shortTime(t.updatedAt), t.hostName, t.off].join('\0'), make: () => ({ node: row(t, [[t.grp && t.grp.members.map(id => NAME[id] || id).join(' / '), t.origin === 'scheduled' && tr('定时'), t.archived && tr('已归档')].filter(Boolean).join(' · ')], () => t.host ? away.open(t.id) : open(t.id), hide) }) });
    }
    if (project && more && !special) entries.push({ key: 'more:' + k, sig: [expanded, count].join(), make: () => {
      const node = el('button', 'project-more', expanded ? tr('收起') : tr('查看全部（{0}）', count));
      node.onclick = () => { if (expanded) expandedProjects.delete(k); else expandedProjects.add(k); renderList() };
      return { node };
    } });
  }
  if (!entries.length) { const msg = S.scanning ? tr('正在加载会话…') : tr('暂无会话。'); entries.push({ key: 'note', sig: S.scanning, make: () => ({ node: el('p', 'note', msg) }) }) }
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
  highlightCurrent();
}
function highlightCurrent() {
  // 当前项和运行中的标记不进 sig（它们变得勤），这里单独对一遍：只碰有变化的行
  for (const { node } of listCache.values()) {
    if (!node.dataset.id && !node.dataset.away) continue;
    const current = node.dataset.away ? node.dataset.away === away.id : node.dataset.id === (S.cur || compare.id) || !!split?.shown && node.dataset.id === split.shown;
    if (current !== node.hasAttribute('aria-current')) {
      if (current) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    }
  }
}
const shown = () => S.members.length ? S.members : BUILTINS;
const withCurrent = current => PROVIDERS.filter(p => shown().includes(p) || p === current);
const memberName = p => (NAME[p] || p) + (shown().includes(p) ? '' : tr('（未安装）'));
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
const awayRows = () => away?.rows() || [];
// 别的机器上项目的排法接在本机的后面：本机没拖过，就和那台一样
const withAwayOrder = sidebar => ({ ...sidebar, order: [...sidebar.order || [], ...away?.order() || []] });
function arrange(sidebar, keys) {
  const all = projectOrder(withAwayOrder(sidebar), keys);
  if (!sidebar.order?.length) return all;
  const mine = new Set([...S.threads.map(t => t.project || ''), ...sidebar.order]), latest = new Map();
  for (const t of S.threads.concat(awayRows())) latest.set(t.project || '', Math.max(latest.get(t.project || '') || 0, t.updatedAt));
  return slipIn(all, new Set(all.filter(k => !mine.has(k))), k => latest.get(k) || 0, k => !!sidebar.projects?.[k]?.top);
}
function renderFilters() {
  const f = $('lens');
  const ids = PROVIDERS.filter(p => !BUILTINS.includes(p) || shown().includes(p) || S.filter === p || S.threads.concat(awayRows()).some(t => providersOf(t).includes(p)));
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
  $('newchat').textContent = name ? tr('新会话 · {0}', name) : tr('新会话');
  $('pal-btn').textContent = name ? tr('在 {0} 中搜索', name) : tr('搜索');
  for (const id of ['newchat', 'pal-btn']) $(id).setAttribute('aria-label', $(id).textContent);
  filterNow();
}
// 筛着的时候要一直看得见，免得以为会话丢了
function filterNow() {
  $('filter-now').querySelector('button').textContent = special ? tr('返回') : tr('清除');
  const said = [special === 'trash' ? tr('最近删除') : special ? tr('已归档') : '', onlyProject !== null && tr('只看 {0}', projectName(onlyProject)), S.tag && '#' + S.tag, viewPrefs().within && tr('近 {0} 天', viewPrefs().within)].filter(Boolean);
  $('filter-now').hidden = !said.length;
  $('filter-now').firstElementChild.textContent = said.join(' · ');
  $('filter-btn').classList.toggle('on', !!said.length);
}
$('filter-now').querySelector('button').onclick = () => {
  if (special) return switchList('');
  onlyProject = null; S.tag = ''; setView({ within: 0 }); filterNow(); renderList();
};
function matches(t) {
  return (onlyProject === null || (t.project || '') === onlyProject) && inLens(t) && onHost(t) && (!S.tag || t.tags?.includes(S.tag));
}
// 左栏上方选了哪台：空＝全部，local＝本机。「已归档」「最近删除」只有本机的，不受它管
function onHost(t) {
  return !S.host || !!special || (S.host === 'local' ? !t.host : t.host === S.host);
}
function inLens(t) {
  return !S.filter || providersOf(t).includes(S.filter);
}
function providersOf(t) {
  return t.grp?.members || t.members?.map(m => m.provider) || [t.provider];
}
function lensMarks() {
  const active = new Map();
  for (const t of S.threads.concat(comparisons, awayRows())) {
    const kind = marks.get(t.id);
    if (!['needs_you', 'error', 'running'].includes(kind)) continue;
    for (const id of providersOf(t)) {
      if (active.get(id) !== 'wait') active.set(id, kind === 'running' ? 'run' : 'wait');
    }
  }
  for (const b of $('lens').children) {
    const id = b.dataset.id, on = S.filter === id, state = active.get(id) || '';
    const label = on ? tr('查看全部') : state ? (state === 'run' ? tr('{0}，正在运行', NAME[id]) : tr('{0}，待你确认', NAME[id])) : tr('只看 {0}', NAME[id]);
    if (b.dataset.state !== state) b.dataset.state = state;
    if (b.title !== label) { b.title = label; b.setAttribute('aria-label', label) }
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
  }
}
function refreshQuota() {
  if (S.quotas) drawQuota($('quota'), S.quotas, settings.lowQuota, shown(), S.meters, S.resetCards);
}
function newFromSide(who = S.filter) {
  if (away?.ready().some(h => h.id === S.host)) return away.create(S.host, who);
  if (who && (!S.options || availableMembers().includes(who))) return startWith(who, '', false, true);
  const there = who && away?.having(t => providersOf(t).includes(who)); // 本机没有这家，就开在有的那台上
  if (there) return away.create(there, who);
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
  comparisons = special ? [] : compares; S.threads = threads; updateMarks(false);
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
    S.options = o; terminalButtons(); setMembers(o.members, o.agents); optionsChanged(); schedules.onOptions();
    if ($('branch').open) { fillWho($('branch-who'), $('branch-who').value || currentWho()); previewBranch() }
    $('all-folders').replaceChildren(...(o.folders || []).map(folderOption));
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
    S.optErr = e.message || tr('获取可用 AI 列表失败。');
    if (S.newChat) renderNewChat();
  }).finally(() => { optReq = null });
  return optReq;
}
function folderOption(f) {
  const op = el('option'); op.value = f.cwd;
  if (f.name && f.name !== f.cwd) op.label = f.name;
  return op;
}
function renderNewChat() {
  const box = $('providers'), notes = $('p-notes');
  box.replaceChildren(); notes.replaceChildren(); box.style.setProperty('--members', shown().length);
  const connect = el('button', '', tr('添加 AI'));
  connect.type = 'button'; connect.onclick = openAgents; notes.append(connect);
  if (!S.options) {
    if (S.optErr) {
      const p = el('p', 'bad', S.optErr + ' '), b = el('button', '', tr('重试'));
      b.type = 'button'; b.onclick = () => { loadOptions(true); renderNewChat() };
      p.append(b); notes.append(p);
    } else notes.append(el('p', '', tr('正在检查可用的 AI…')));
    return;
  }
  const ok = availableMembers(), kind = comparing() ? 'compare' : selected() === 'group' ? 'group' : 'solo', g = groupInfo();
  const picked = kind === 'compare' ? compare.choices() : kind === 'group' ? g.members : [curProvider()];
  const keep = document.activeElement?.dataset?.seat;
  $('modes').replaceChildren(...[['solo', tr('单聊')], ['group', tr('群聊')], ['compare', tr('同题对比')]].map(([key, label]) => {
    const b = el('button', '', label);
    b.type = 'button'; b.setAttribute('aria-pressed', String(kind === key));
    b.disabled = key === 'compare' ? ok.filter(canRead).length < 2 : key === 'group' && ok.length < 2;
    if (b.disabled) b.title = key === 'compare' ? tr('需要两家支持只读的 AI') : shown().length < 2 ? tr('再安装一家即可使用') : tr('再登录一家即可使用');
    b.onclick = () => { if (kind !== key) choose(key === 'solo' ? 'p:' + S.newProvider : key) };
    return b;
  }));
  $('modes').style.setProperty('--at', ['solo', 'group', 'compare'].indexOf(kind));
  for (const id of shown()) {
    const p = providerInfo(id) || { id, ok: false, message: tr('不可用') }, on = picked.includes(id) && (p.ok || kind === 'group');
    const seat = el('div', 'seat p-' + id), b = el('button', 'seat-pick'), text = el('span', 'seat-tx');
    b.type = 'button'; b.dataset.seat = id;
    const reason = kind === 'compare' && !canRead(id) ? tr('不支持只读模式，无法参与对比')
      : kind === 'compare' && !on && picked.length >= 3 ? tr('最多选三家') : '';
    b.disabled = !p.ok && !on || !!reason;
    if (reason) b.title = reason;
    b.setAttribute('aria-pressed', String(on));
    const top = el('span', 'seat-name'); top.append(el('b', '', NAME[id]), el('small', '', p.ok ? leftOf(id) : ''));
    text.append(top, el('span', 'body', reason || (p.ok ? GOOD_AT[id] || '' : tr('暂不可用'))));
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
      const host = el('button', 'seat-host', g.host === id ? tr('主持') : tr('设为主持'));
      host.type = 'button'; host.setAttribute('aria-pressed', String(g.host === id));
      host.title = tr('未指定时由主持先回复');
      host.onclick = () => { S.newGroup = { ...g, host: id }; remember('__new__'); renderNewChat(); renderComposer() };
      seat.append(host);
    }
    if (!p.ok && p.message) {
      const nid = 'pn-' + id; b.setAttribute('aria-describedby', nid); b.title = ts(p.message);
      const note = el('p'); note.id = nid; note.append(el('strong', '', NAME[id] + sep.colon), ts(p.message));
      notes.append(note);
    }
    box.append(seat);
  }
  if (keep) box.querySelector(`[data-seat="${keep}"]`)?.focus();
  const missing = BUILTINS.filter(p => !shown().includes(p));
  if (missing.length) {
    const add = el('button', '', tr('添加 {0}', missing.map(p => NAME[p]).join(sep.list)));
    add.type = 'button'; add.onclick = () => arrive.show(); notes.append(add);
  }
  if (ok.length < shown().length) {
    const again = el('button', '', tr('重新检查'));
    again.type = 'button'; again.dataset.icon = 'refresh';
    again.onclick = () => { again.disabled = true; loadOptions(true) };
    notes.append(again);
  }
  $('mode-note').textContent = kind === 'compare' ? picked.length < 2 ? tr('至少选择两家对比。') : tr('同一问题由各家独立回答，仅读取不修改文件，各自消耗额度。')
    : kind === 'group' ? picked.length < 2 ? tr('至少选两家。') : '' : '';
  // 角色
  const role = kind === 'solo' && roleId(selected());
  $('role-btn').hidden = kind !== 'solo';
  $('role-btn').textContent = role ? roleTitles()[role] : tr('角色');
  $('role-btn').classList.toggle('on', !!role);
  $('role-pop').replaceChildren(...Object.entries(roleTitles()).map(([key, label]) => {
    const who = 'r:' + key, id = roleConfig(key).provider ? target(who).provider : curProvider(), b = el('button', 'pick-item');
    b.type = 'button'; b.disabled = !providerInfo(id)?.ok || needsRead(key) && !canRead(id);
    b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(role === key));
    b.append(el('span', 'dot drop p-' + id), el('b', '', label), el('span', 'pick-side', roleConfig(key).provider ? NAME[id] : tr('任意 AI')));
    b.onclick = () => { $('role-pop').hidePopover(); choose(role === key ? 'p:' + id : who); $('input').focus() };
    return b;
  }));
  const manage = el('button', 'pick-item', tr('管理角色…'));
  manage.type = 'button'; manage.setAttribute('role', 'menuitem');
  manage.onclick = () => { $('role-pop').hidePopover(); openRoles() };
  $('role-pop').append(manage);
  const own = kind === 'solo' ? curProvider() : null, mine = foldersFor(S.options.folders, own);
  if (!S.cwdPicked) {
    const next = autoFolder(S.options.folders, own, readLocal('cwd') || '');
    if (next !== $('cwd').value) { S.newCwd = $('cwd').value = next; decisions.onNewChatCwd(next, true) }
  }
  if (document.activeElement !== $('cwd')) $('folders').replaceChildren(...mine.map(folderOption));
  const paths = mine.map(f => f.cwd).slice(0, 6);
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
  if (meter?.month.count) return tr('今天 {0}', spent(meter, meter.days.at(-1)));
  const all = ['300m', '10080m'].map(w => S.quotas && quotaReading(S.quotas, id, w)).filter(Boolean);
  return all.length ? tr('剩余 {0}%', Math.max(0, 100 - Math.max(...all.map(q => q.used >= 90 || q === all[0] ? q.used : 0)))) : '';
};
let treeProbe;
const probeFolder = folderProbe(api, answer => {
  treeProbe = answer;
  $('tree-switch').hidden = !answer;
  if (!answer) $('tree-on').checked = false;
  $('tree-on').onchange();
});
$('tree-switch').querySelector('span').textContent = tr('使用独立副本');
$('tree-on').onchange = () => {
  const n = treeProbe?.dirty || 0;
  $('tree-dirty').hidden = !$('tree-on').checked || !n;
  $('tree-dirty').textContent = tr('原文件夹有 {0} 个文件未存档，不会复制到副本。', n);
};
function renderFolder() {
  const path = $('cwd').value.trim(), name = path.split(/[\\/]/).filter(Boolean).at(-1);
  probeFolder(path, comparing());
  $('folder-btn').textContent = name ? projectName(name) : tr('选择文件夹');
  $('folder-btn').title = path || tr('选择工作文件夹');
}
const STARTERS = {
  solo: [tr('这个项目是做什么的'), tr('最近改了什么'), tr('帮我查个报错：')],
  group: [tr('商量好方案再分工：'), tr('互相挑挑毛病：')],
  compare: [tr('给我一个方案：'), tr('这段话怎么改更好：')]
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
  const h = new Date().getHours(), list = h < 5 ? [tr('还没睡？说说看'), tr('夜里安静，慢慢来')] : h < 11 ? [tr('早，今天先做哪件？'), tr('早上好，从哪儿开始？')] : h < 18 ? [tr('想做点什么？'), tr('说来听听')] : [tr('晚上好，想聊点什么？'), tr('今天还剩哪件没做？')];
  return list[new Date().getDate() % list.length];
};
// 连着别的机器时，新会话可以开在那台上
function renderPlaces() {
  const box = $('places'), list = away?.ready() || [];
  box.hidden = !list.length;
  const pill = (name, on, run) => { const b = el('button', '', name); b.type = 'button'; b.setAttribute('aria-pressed', String(on)); b.onclick = run; return b };
  box.replaceChildren(...list.length ? [pill(tr('这台电脑'), true, () => $('input').focus()), ...list.map(h => pill(h.name, false, () => away.create(h.id)))] : []);
}
function openNewChat() {
  probeFolder('', false, true);
  if (!memory.confirmLeave()) return;
  storeLocal('thread', '__new__');
  draftPermission = undefined; // 上回选了没发的权限不带过来
  saveDraft(); saveView();
  leaveFlows(); dropHold();
  decisions.clearHint(); decisions.dismissFloat(); schedules.closeDialogs();
  silence();
  ++S.token;
  Object.assign(S, { cur: null, thread: null, items: [], older: false, newer: false, run: null, newChat: true, fromFlow: null });
  clearNext();
  document.body.classList.add('reading');
  $('stage').hidden = true; $('newbox').hidden = false; $('latest').hidden = true;
  $('hello').textContent = hello();
  renderPlaces();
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
  const draft = $('input').value.trim(), pics = S.drafts.get(draftKey())?.pics;
  if (text) { insertText(text + (draft ? '\n\n' : '')); if (now && !draft && !pics?.length) $('compose').requestSubmit() }
  $('input').focus();
}

/* ---- 对话 ---- */
function toolNode(i) {
  const d = el('details', 'step k-' + (i.kind === 'thinking' ? 'think' : steps.kindOf(i.toolName))), bad = steps.failed(i), s = el('summary', bad ? 'bad' : '');
  s.append(el('b', '', steps.stepLabel(i)), el('span', '', i.kind === 'thinking' ? '' : steps.noteOf(i)));
  if (bad) s.append(el('i', '', tr('失败')));
  d.append(s);
  if (i.kind === 'tool' && steps.kindOf(i.toolName) === 'ask' && !/jev/i.test(i.toolName)) {
    d.classList.add('to-talk'); s.title = tr('打开对话');
    s.onclick = e => { if (d.open) return; e.preventDefault(); openTalk(i, s, () => { d.open = true }) };
  }
  if (i.kind === 'tool' && otherTool(i.toolName)) d.append(el('div', 'note', i.toolName));
  d.ontoggle = () => {
    if (!d.open || d.dataset.done) return; d.dataset.done = 1;
    const fill = x => {
      d.querySelectorAll('pre').forEach(p => p.remove());
      for (const v of i.kind === 'thinking' ? [x.text] : [x.toolInput, toolText(x.toolOutput)]) if (v) {
        const pre = el('pre', '', v);
        if (i.kind === 'tool') panel.link(pre);
        d.append(pre);
      }
    };
    fill(i);
    if (i.truncated) {
      const b = el('button', '', tr('查看全文')); b.type = 'button'; d.append(b);
      b.onclick = async () => { b.disabled = true; try { fill(await api(`/api/items/${i.id}/full`)); b.remove() } catch (e) { b.textContent = e.status === 410 ? tr('原文件已不存在，无法查看全文') : tr('加载失败，点击重试'); b.disabled = e.status === 410 } };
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
    notify(tr('暂未关联到本次对话，先展示委派内容。若刚刚委派，请几秒后重试。'));
  } catch { if (token === S.token) notify(tr('未找到本次对话，先展示委派内容。')) }
  finally { delete s.dataset.busy }
  fallback();
}
function carriedNode(block) {
  const parsed = parseCarriedBlock(block);
  if (!parsed) return null;
  const info = el('details', 'intro carried');
  info.append(el('summary', '', tr('已附带 {0} 条决定', parsed.count)), el('pre', '', parsed.body));
  return info;
}
function userMessage(raw, article, after) {
  let text = stripReq(raw);
  while (true) {
    const sched = /^【(?:(定时任务)|(目标模式)|(接力报告)|计划模式)】[\s\S]*?【(?:定时任务|目标模式|接力报告|计划模式)到此】(?:\r?\n){0,2}/.exec(text);
    if (sched) {
      if (article) {
        const info = el('details', 'intro');
        info.append(el('summary', '', sched[1] ? tr('定时任务说明') : sched[2] ? tr('目标模式说明') : sched[3] ? tr('接力报告说明') : tr('计划模式说明')), el('pre', '', sched[0].trim()));
        article.append(info);
      }
      text = text.slice(sched[0].length);
      continue;
    }
    const part = /^【(角色|交接卡|已定下的事|已撤回) · ([^\n]+?)】[\s\S]*?【(角色说明|交接卡|已定下的事|已撤回)到此】(?:\r?\n){0,2}/.exec(text);
    if (!part || !part[3].startsWith(part[1])) return text;
    if (part[1] === '已定下的事') {
      const node = after && carriedNode(part[0]);
      if (node) after.append(node);
    } else if (article) {
      const info = el('details', 'intro'), name = part[2];
      const label = part[1] === '角色' ? (name === '无' ? tr('已清除角色') : name === '群规' ? tr('群规') : tr('角色：{0}', ts(name))) : part[1] === '已撤回' ? tr('已通知 AI：改动已撤回') : name.startsWith('从《') ?
        tr('{0}来 · 查看摘要', ts(name)) : tr('已切换为 {0} · 查看摘要', name.split('→').pop().trim());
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
      if (!r.items.length || r.items[0].ord >= before) throw Error(tr('加载更早消息失败，请重试。'));
      before = r.items[0].ord;
      older = r.hasOlder;
      prev = r.items.findLast(x => x.kind === 'message');
    }
    if (prev) return startBranch(prev.id, false, text);
    if (!S.options) await loadOptions();
    if (token !== S.token) return;
    if (!S.options) return setErr(S.optErr);
    const cwd = S.newCwd = currentProject();
    S.cwdPicked = true;
    openNewChat();
    insertText(text + ($('input').value ? '\n\n' : ''));
    if (!cwd) setErr(tr('无法确定原文件夹，请先选择。'));
  } catch (e) { if (token === S.token) setErr(e.message) }
}
window.speechSynthesis?.getVoices();
let reading; // { id, button }：消息重画会换按钮，认消息编号
function labelRead(button, on) {
  button.title = on ? tr('停止朗读') : tr('朗读');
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
  if (!voice) return setErr(tr('此电脑未安装朗读语音'));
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
  if (index < 0) list.push({ id: i.id, ord: i.ord, text: Array.from(readable(i.author === 'user' ? userMessage(i.text) : stripReq(i.text))).slice(0, 60).join('') });
  else list.splice(index, 1);
  storeLocal('pins:' + S.cur, JSON.stringify(list));
  renderPins();
  updateTools(true);
}
function renderPins() {
  const list = S.thread ? pins() : [], box = $('pin-list');
  $('pins').hidden = !list.length;
  $('pins').textContent = list.length;
  $('pins').setAttribute('aria-label', tr('固定的消息，{0} 条', list.length));
  box.replaceChildren();
  if (!list.length) box.hidePopover();
  for (const p of list) {
    const row = el('div'), jump = el('button', '', p.text || tr('查看消息')), remove = el('button', '', tr('取消固定'));
    jump.onclick = () => { box.hidePopover(); open(S.cur, S.items.find(i => i.id === p.id)?.ord ?? p.ord) }; // 顺序号会重排，手上有就用新的
    remove.onclick = () => togglePin(p);
    row.append(jump, remove);
    box.append(row);
  }
}
function messageTools(m, i, text, user, feedback) {
  const row = el('div', user ? 'tools right' : 'tools');
  m.append(row);
  const copy = icon('copy', tr('复制'), null, copyButton(text));
  if (!i) return row.append(copy);
  const stamp = el('time');
  stamp.title = new Date(i.createdAt).toLocaleString(lang);
  row.item = i;
  const fork = icon('fork', tr('从这里新建分支'), () => startBranch(i.id));
  const decide = icon('decide', tr('保存为决定'), () => decisions.recordFromMessage(i, text));
  if (user) {
    row.undo = icon('undo', tr('撤回本轮修改的文件'), () => confirm(tr('确定撤回本轮修改的文件？对话内容不变。')) && undoRun(row.run.id, row.undo)); // 图标小，容易误点
    row.append(stamp, fork, row.undo);
    if (!feedback) row.append(icon('edit', tr('编辑并重发'), () => resend(i, text)));
    row.append(decide, copy);
  } else {
    row.pin = icon('pin', tr('固定'), () => togglePin(i));
    const read = row.read = icon('read', tr('朗读'), () => speak(i.id, read, text));
    const quote = icon('quote', tr('引用提问'), () => {
      const sel = getSelection(), body = m.querySelector('.body');
      const selected = body.contains(sel.anchorNode) && body.contains(sel.focusNode) ? sel.toString() : '';
      insertText(quoteText(text, selected));
    });
    quote.onmousedown = e => e.preventDefault();
    const more = el('button', 'more-tools'); more.type = 'button'; more.dataset.icon = 'dots'; more.title = tr('更多'); more.setAttribute('aria-label', tr('更多')); more.setAttribute('aria-expanded', 'false');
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
let toolsState;
function updateTools(force = false) {
  if (!view.box.childElementCount) return;
  const state = [view.box, S.items, S.items.length, S.run?.runs, S.run?.runs?.length, S.older, reading?.id];
  if (!force && toolsState && state.every((value, i) => toolsState[i] === value)) return;
  toolsState = state;
  const saved = new Set(pins().map(p => p.id));
  const users = S.items.filter(i => i.kind === 'message' && i.author === 'user');
  let last;
  for (const row of view.box.querySelectorAll('.tools')) {
    if (row.pin) {
      row.pin.setAttribute('aria-pressed', String(saved.has(row.item.id)));
      row.pin.title = saved.has(row.item.id) ? tr('取消固定') : tr('固定');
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
function picButton(id, n, message) {
  const b = el('button'), img = el('img');
  b.type = 'button'; b.title = tr('点击放大或缩小'); b.setAttribute('aria-label', tr('图片，点击放大或缩小'));
  img.loading = 'lazy'; img.alt = tr('图片');
  img.onerror = () => message ? b.replaceWith('[图片]') : b.remove();
  img.src = '/api/items/' + encodeURIComponent(id) + '/image?n=' + n;
  b.onclick = () => b.classList.toggle('big');
  b.append(img);
  return b;
}
function toolGroup(items, old, now = '') {
  const g = el('details', 'act'), { text, bad } = steps.summary(items), top = el('summary');
  if (items[0].ord) g.dataset.ord = items[0].ord;
  top.append(el('span', 'act-text', now || text));
  if (now) g.classList.add('now');
  if (now && items.length > 1) top.append(el('span', 'act-n', tr('第 {0} 步', items.length)));
  if (bad) top.append(el('span', 'act-bad', tr('{0} 步失败', bad)));
  const line = el('div', 'steps');
  g.append(top, line);
  const fill = () => { if (!line.firstChild) line.append(...items.map(toolNode)) }; // 点开才画，长会话不用先造几千个节点
  g.ontoggle = () => g.open && fill();
  g.stepAt = ord => {
    const index = items.findIndex(i => i.ord === ord);
    if (index < 0) return;
    fill(); g.open = true;
    return line.children[index];
  };
  const why = !now && steps.lastError(items);
  if (old?.open) {
    fill(); g.open = true;
    const was = old.querySelectorAll('.steps > details');
    [...line.children].forEach((d, k) => { if (was[k]?.open) d.open = true });
  }
  const pics = [], drawn = [];
  for (const i of items) if (i.id) {
    const count = toolPics(i.toolOutput);
    if (i.toolName === 'generate_image') { for (let n = 0; n < count; n++) drawn.push([i.id, n]); continue } // 画出来的是成果，不是过程
    for (let n = Math.max(0, count - 6); n < count; n++) pics.push([i.id, n]);
  }
  if (!why && !pics.length && !drawn.length) return g;
  const box = el('div', 'act-box');
  box.append(g);
  const kept = (id, n) => {
    const key = id + ':' + n, button = [...(old?.closest('.act-box')?.querySelectorAll('.msg-pics button') || [])].find(b => b.dataset.pic === key) || picButton(id, n);
    button.dataset.pic = key;
    return button;
  };
  if (pics.length) { const row = el('div', 'msg-pics'); row.append(...pics.slice(-6).map(p => kept(...p))); box.append(row) }
  if (drawn.length) {
    const row = el('div', 'msg-pics drawn');
    for (const [id, n] of drawn) {
      const one = el('div'), save = el('a', '', tr('下载'));
      save.href = '/api/items/' + encodeURIComponent(id) + '/image?n=' + n; save.download = '';
      one.append(kept(id, n), save); row.append(one);
    }
    box.append(row);
  }
  if (why) box.append(el('p', 'act-why', why));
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
  for (const n of ns) box.append(picButton(i.id, n, true));
  return { text: mid.trim(), box };
}
const idOf = name => PROVIDERS.find(p => NAME[p] === name);
function messageNode(i) {
  const user = i.author === 'user', intro = user && document.createDocumentFragment(), after = user && document.createDocumentFragment();
  const text = user ? userMessage(i.text, intro, after) : i.text || '', feedback = user && reviewAuthor(text);
  const m = el('article', feedback ? 'msg feedback' : `msg ${i.author} p-${i.author}`); m.dataset.ord = i.ord;
  if (i.toolName === 'plan') { m.classList.add('plan'); m.append(el('div', 'plan-name', tr('计划'))) }
  if (feedback) { const w = el('div', 'who'); w.append(el('b', '', feedback)); m.append(w) }
  else if (user) m.append(el('span', 'vh', tr('你说：')));
  const b = el('div', 'body');
  if (user) m.append(intro);
  if (user && /^(?:<artifact-content-authored-by-others\/>[\s\S]{0,600}?)?This session is being continued from a previous conversation/.test(text)) { // 原厂压缩上下文时自动塞的，不是你说的
    const d = el('details', 'intro packed'); d.dataset.ord = i.ord;
    d.append(el('summary', '', tr('更早的内容已压缩，从这里继续对话 · 查看摘要')), markdown(text));
    return d;
  }
  const pics = user && !feedback ? pictures(i, text) : { text: user ? text : stripReq(text) };
  if (pics.box) m.append(pics.box);
  if (i.author === 'codex' && i.id && pics.text.includes('\ue200visualize')) {
    for (const part of splitWidgets(pics.text)) {
      if (typeof part === 'string') { if (part.trim()) b.append(markdown(part)); continue }
      b.append(itemWidget(i, part));
    }
    panel.link(b); m.append(b);
  } else if (pics.text || !pics.box) { b.append(markdown(pics.text)); panel.link(b); m.append(b) }
  if (user && !feedback && (text.length > 900 || text.split('\n').length > 18)) { // 贴进来的长文先收着
    b.classList.add('fold');
    const more = el('button', 'fold-btn', tr('展开全文')); more.type = 'button';
    more.onclick = () => { more.textContent = b.classList.toggle('fold') ? tr('展开全文') : tr('收起') };
    m.append(more);
  }
  if (user && after.childNodes.length) m.append(after);
  if (user || PROVIDERS.includes(i.author)) {
    messageTools(m, i, readable(user ? text : pics.text), user, feedback);
  }
  return m;
}
function itemWidget(i, { n = 0, title, wide } = {}) {
  const node = widgetNode('/api/items/' + encodeURIComponent(i.id) + '/widget?n=' + n, { wide, title, key: i.id + ':' + n });
  node.dataset.ord = i.ord;
  const expand = el('button', 'ico widget-panel');
  expand.type = 'button';
  expand.dataset.icon = 'panel';
  expand.title = tr('在右侧打开');
  expand.setAttribute('aria-label', expand.title);
  expand.onclick = () => panel.openWidget({ item: i.id, n, title: title || tr('互动演示'), ord: +node.dataset.ord });
  node.append(expand);
  return node;
}
const moreButton = (text, dir) => () => { const b = el('button', '', text); b.type = 'button'; b.onclick = () => more(dir); return { node: b } };
const openAct = old => old && (old.node.matches('.act') ? old.node : old.node.querySelector('.act'));
function emptyNode() {
  const p = el('div', 'empty');
  if (PROVIDERS.includes(S.thread?.provider)) p.append(face(S.thread.provider, 'sleep', { size: 56, live: true }));
  p.append(el('p', '', tr('这个会话还没有内容。')));
  return p;
}
// 按 key 增量更新：没变的消息不重画（不重新解析 markdown，选中和展开都留着）
function renderItems() {
  mount();
  const entries = []; let group = null, prev = null;
  const flush = () => {
    if (!group) return; const items = group; group = null;
    entries.push({ key: 'g' + items[0].id, sig: items.map(i => [i.ord, i.kind, i.toolName, i.toolStatus, i.truncated, i.text?.length, i.toolInput?.length, i.toolOutput?.length, toolPics(i.toolOutput)].join(':')).join('|'), make: old => ({ node: toolGroup(items, openAct(old)) }) });
  };
  // 一家开始说话（或开始动手）时挂一次头
  const head = i => { if (steps.needHead(prev, i)) entries.push({ key: 'h' + i.id, sig: i.author + i.model, make: () => ({ node: headNode(i.author, i.model, 'idle', i.id) }) }); prev = i };
  if (S.older) entries.push({ key: 'older', sig: '', make: moreButton(tr('更早的内容'), 'older') });
  for (const i of S.items) {
    if (i.kind === 'tool' && i.id && i.author === 'claude' && showWidget(i.toolName) && !steps.failed(i)) {
      flush(); head(i);
      entries.push({ key: 'w' + i.id, sig: '', ord: i.ord, make: () => {
        let title;
        try { title = JSON.parse(i.toolInput)?.title } catch { }
        return { node: itemWidget(i, { title }) };
      } });
      continue;
    }
    // Claude 边做边说的那几句，原厂记在「思考」里；直接露出来，不然中间一大段只剩「跑了几条命令」
    if (i.kind === 'thinking' && i.author === 'claude' && !i.truncated && i.text?.trim() && i.text.trim().length <= 600) {
      flush(); head(i);
      entries.push({ key: 'n' + i.id, sig: i.ord + '\0' + i.text, ord: i.ord, make: () => {
        const m = el('article', 'msg claude p-claude'), b = el('div', 'body'); m.dataset.ord = i.ord;
        b.append(markdown(i.text.trim())); panel.link(b); m.append(b);
        return { node: m };
      } });
      continue;
    }
    if (i.kind === 'tool' || i.kind === 'thinking') { if (!group && i.author !== 'user') head(i); else if (group) prev = i; (group ??= []).push(i); continue }
    flush();
    if (i.kind === 'message' && i.author === 'user' && /^\[Request interrupted by user[^\]]*\]$/.test(i.text?.trim() || '')) { // 命令行自己记的，不是用户说的
      entries.push({ key: 'm' + i.id, sig: 'cut', ord: i.ord, make: () => { const p = el('p', 'live-state', tr('已停止')); p.dataset.ord = i.ord; return { node: p } } });
      prev = null; continue;
    }
    if (i.kind === 'message') {
      if (S.thread?.grp && i.author === 'user' && i.text) {
        const call = /^【群里 · ([^\r\n】]{1,40}) 叫你】\n[\s\S]*\n【交代到此】/.exec(userMessage(i.text));
        if (call) {
          const to = i.provider || S.items.find(x => x.ord > i.ord && PROVIDERS.includes(x.author))?.author;
          const label = tr('{0} 呼叫了 {1}', call[1], NAME[to] || tr('群成员'));
          entries.push({ key: 'relay' + i.id, sig: call[1] + ':' + to, make: () => ({ node: relayNode(idOf(call[1]), to, label) }) });
          prev = null; continue;
        }
        if (/^\s*(?:<USER_REQUEST>\s*)?(?:【角色 · [^】]*】[\s\S]*?【角色说明到此】\s*)?【交接卡 · 多人续答 · /.test(i.text)) continue;
      }
      if (i.author === 'user') prev = null; else head(i);
      const sig = [i.author === 'codex' && i.text?.includes('\ue200visualize') ? '' : i.ord, i.author, i.createdAt, i.text].join('\0');
      entries.push({ key: 'm' + i.id, sig, ord: i.ord, make: () => ({ node: messageNode(i) }) });
    } else {
      entries.push({ key: 'o' + i.id, sig: [i.ord, i.kind, i.text].join('\0'), make: () => {
        const d = el('details', 'act'); d.dataset.ord = i.ord; d.append(el('summary', '', i.kind === 'unknown' ? tr('未知记录：{0}', i.text) : tr('系统提示')));
        if (i.kind !== 'unknown') d.append(el('pre', '', i.text || ''));
        return { node: d };
      } });
      prev = null;
    }
  }
  flush();
  if (S.newer) entries.push({ key: 'newer', sig: '', make: moreButton(tr('更新的内容'), 'newer') });
  if (!S.items.length && !S.run?.active && !(S.run?.runs?.length)) entries.push({ key: 'empty', sig: '', make: () => ({ node: emptyNode() }) });
  reconcile(view.box, entries, view.cache);
  for (const e of entries) if (e.ord != null) { // 演示不重画，序号变了要补上
    const n = view.cache.get(e.key).node;
    if (n.dataset.ord !== String(e.ord)) for (const x of [n, ...n.querySelectorAll('.widget')]) x.dataset.ord = e.ord;
  }
  headMoods(S.run?.active);
  updateTools(true);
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
    const effort = steps.EFFORT[from.effort] || from.effort, text = [from.model && modelName(from.model), effort].filter(Boolean).join(' · ');
    let tag = last.querySelector('small');
    if (!tag && text) last.append(tag = el('small'));
    if (tag && text) { if (tag.textContent !== text) tag.textContent = text; tag.title = ts(from.pick?.reason) || '' }
  }
  setMood(f, who, mood, act?.runId || '');
}
function modelNote(run) {
  const name = [run.model ? modelName(run.model) : tr('默认模型'), steps.EFFORT[run.effort] || run.effort].filter(Boolean).join(' · ');
  const show = S.thread?.providers?.length > 1 || run.role || S.thread?.role || S.run?.runs?.some(r => r.role);
  const prefix = show ? [NAME[run.provider], roleTitles(true)[run.role]].filter(Boolean).join(' · ') : '';
  return el('p', 'run-note', (prefix ? prefix + ' · ' : '') + name + (run.pick?.reason ? ' · ' + ts(run.pick.reason) : ''));
}
function userBlock(text, carried, hint) {
  const clean = userMessage(text), a = el('article', reviewAuthor(clean) ? 'msg feedback' : 'msg user p-user'), w = el('div', 'who'), bd = el('div', 'body');
  if (reviewAuthor(clean)) { w.append(el('b', '', reviewAuthor(clean))); a.append(w) } else a.append(el('span', 'vh', tr('你说：')));
  bd.append(markdown(clean)); a.append(bd);
  const extra = carried && carriedNode(carried);
  if (extra) a.append(extra);
  if (hint) a.append(steerNote(hint));
  messageTools(a, null, clean, true);
  return a;
}
let lv = { run: null, cache: new Map() }, shownUsers = new Map(), seenFor = null, seenN = 0, seenAt = 0, seenCount = null, liveFrame = 0;
// 这一轮已落库的消息，每句出现几次，用来给直播去重。只看这一轮：以前也说过「继续」，不能把刚发的这句当成已经显示了。
// 各家记的时间有的只到秒，往前放宽 2 秒
function seenOf(act) {
  const from = (act?.startedAt || 0) - 2000;
  if (seenFor !== S.items || seenN !== S.items.length || seenAt !== from) {
    seenCount = new Map();
    for (const i of S.items.slice(-60)) {
      if (i.kind !== 'message' || i.createdAt != null && i.createdAt < from) continue;
      const t = (i.author === 'user' ? userMessage(i.text) : (i.text || '')).trim(), key = i.author + '\0' + t;
      if (t) seenCount.set(key, (seenCount.get(key) || 0) + 1);
    }
    seenFor = S.items; seenN = S.items.length; seenAt = from;
  }
  return seenCount;
}
let liveDirty = false, liveDelta = null;
function scheduleLive(delta) {
  if (!delta || (liveDelta && liveDelta.block !== delta.block)) liveDirty = true;
  liveDelta = delta;
  if (liveFrame) return;
  liveFrame = requestAnimationFrame(() => {
    liveFrame = 0;
    const change = liveDelta, full = liveDirty;
    liveDelta = null; liveDirty = false;
    const rec = change && lv.cache.get('t' + change.index);
    if (full || !rec || S.run?.active?.live[change.index] !== change.block || S.newer ||
        seenOf(S.run.active).has(change.provider + '\0' + change.block.text.trim())) {
      renderLive(); latest(!!change);
    } else {
      const end = followEnd();
      setMd(rec, readable(change.block.text), f => panel.link(f));
      rec.sig = change.block.text;
      if (end) $('msgs').scrollTop = $('msgs').scrollHeight;
      else if (!S.fresh) latest(true);
    }
  });
}
// 这一轮刚结束：先把直播内容留着，等落库的内容到了（去重后直播块自然消失）再撤，中间不空、不重复
function holdLive(id, act) {
  clearTimeout(S.hold?.timer);
  S.hold = { id, act, timer: setTimeout(() => { if (S.hold?.act === act) { S.hold = null; renderLive() } }, 5000) };
}
const dropHold = () => { clearTimeout(S.hold?.timer); S.hold = null };
function steerHint(live, index) {
  const previous = live.slice(0, index).findLast(b => b.kind !== 'user');
  if (previous?.kind === 'tool' && steps.kindOf(previous.text.split('：')[0]) === 'ask')
    return tr('{0}，等它回来后查看', steps.doing(previous.text));
  return tr('当前步骤完成后查看');
}
function steerNote(hint) {
  const note = el('small', 'steer-note', hint);
  if (S.run?.active?.provider !== 'claude') return note;
  const now = el('button', '', tr('立即发送')), id = S.cur;
  now.type = 'button';
  now.title = tr('中断当前步骤，立即处理此消息');
  now.onclick = async () => {
    now.disabled = true;
    try { await api(`/api/threads/${id}/hurry`, {}, 'POST') } catch (e) { now.disabled = false; setErr(e.message) }
  };
  note.append(now);
  return note;
}
function renderLive() {
  const m = $('msgs'), end = followEnd();
  view.box.querySelectorAll('.steer-note').forEach(n => n.remove());
  let act = !S.newChat && !S.newer && S.run?.active || null, held = false;
  if (!act && S.hold && S.hold.id === S.cur && !S.newChat && !S.newer) { act = S.hold.act; held = true }
  if (!act) { headMoods(null); liveEl.replaceChildren(); lv = { run: null, cache: new Map() }; shownUsers = new Map(); renderPending(); return }
  if (lv.run !== act.runId) lv = { run: act.runId, cache: new Map() };
  const prov = act.provider || S.thread?.provider || '', seen = seenOf(act), told = new Map(), entries = [];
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
    entries.push({ key: 'relay', sig: act.runId, make: () => ({ node: relayNode(act.relay.from, prov, tr('{0} 呼叫了 {1}', NAME[act.relay.from], NAME[prov]), true) }) });
  }
  (act.live || []).forEach((b, i) => {
    if (b.kind !== 'tool') flush();
    if (b.kind === 'user') {
      const norm = stripReq(b.text).trim();
      const hint = !held && steerPending(act.live, i) ? steerHint(act.live, i) : '';
      if (!norm) return;
      const times = (told.get(norm) || 0) + 1; told.set(norm, times); // 一轮里插了两句一样的话，存了一句就只收一句
      if ((seen.get('user\0' + norm) || 0) >= times) {
        if (hint) {
          const saved = S.items.findLast(item => item.kind === 'message' && item.author === 'user' &&
            item.createdAt >= act.startedAt && userMessage(item.text).trim() === norm);
          if (saved) view.cache.get('m' + saved.id)?.node.append(steerNote(hint));
        }
        return;
      }
      shownUsers.set(norm, (shownUsers.get(norm) || 0) + 1);
      const carried = i === 0 ? act.decisions : b.decisions || '';
      entries.push({ key: 'u' + i, sig: b.text + '\0' + carried + hint, make: () => ({ node: userBlock(b.text, carried, hint) }) }); headed = false;
    } else if (b.kind === 'text') {
      const norm = (b.text || '').trim();
      if (!norm) return;
      hasText = true;
      if (seen.has(prov + '\0' + norm)) { for (let k = entries.length; k--;) if (entries[k].key[0] === 'l') entries.splice(k, 1); return } // 这句已经进了记录，它前面的步骤也在记录里
      head();
      const liveText = readable(b.text);
      entries.push({ key: 't' + i, sig: b.text, update: r => setMd(r, liveText, f => panel.link(f)), make: () => {
        const a = el('article', `msg ${prov} p-${prov}`), bd = el('div', 'body');
        a.append(bd);
        const r = { node: a, body: bd, segs: [] }; setMd(r, liveText, f => panel.link(f)); return r;
      } });
    } else if (b.kind === 'tool') (group ??= { at: i, list: [] }).list.push(b);
  });
  flush(true);
  // 话都已经在记录里了，剩下的工具行也一起撤
  if (held && !entries.some(e => e.key[0] === 'u' || e.key[0] === 't')) { dropHold(); liveEl.replaceChildren(); lv.cache.clear(); renderPending(); return }
  if (!held) {
    const state = act.waitingApproval ? tr('等待你批准…') : act.status === 'finishing' ? tr('正在保存改动…') : act.status === 'stopping' ? tr('正在停止…') : !hasText ? (act.status === 'starting' ? (act.auto && !act.pick ? tr('正在判断难度…') : tr('正在启动…')) : tr('正在处理…')) : '';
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
  if (starting) entries.push({ key: 'state', sig: '', make: () => ({ node: el('p', 'live-state', tr('正在启动…')) }) });
  reconcile(pendEl, entries, pendCache);
  runFootEl.hidden = reviewEl.hidden = todoEl.hidden = nextEl.hidden = !!starting; // 旧的一轮小结先藏起来，免得夹在新话和回答之间
  renderNext();
}
function reviewAuthor(text) {
  const help = /^【帮忙结果 · ([^\r\n】]{1,40}?) · ([^】]+)】/.exec(text);
  if (help) return tr('{0}（{1}）的回答', help[1], help[2]);
  const m = /^【复核意见 · ([^\r\n]{1,20}) · 第 [12] 次】/.exec(text);
  return m && tr('{0} 的复核意见', m[1]);
}
const reviewBusy = r => ['reviewing', 'fixing'].includes(r?.status);
function renderReview() {
  const id = S.cur, token = S.token, v = S.run?.review, r = S.run?.runs?.[0];
  const old = reviewEl.dataset.id === v?.id + v?.status && reviewEl.querySelector('details'), expanded = old ? old.open : v?.status === 'needs_you';
  reviewEl.replaceChildren();
  if (!id || S.newChat || S.newer || S.level === 'view' || !S.run?.canSend) return;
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
    const decision = /(你选了就这样|你已选择保持原样|已按你的选择修改)。$/.exec(v.note || '')?.[0];
    const labels = v.kind === 'help' ? {
      reviewing: tr('正在请求 {0}（{1}）协助…', ai, roleTitles(true)[v.role] || tr('普通')), fixing: tr('正在传回回答并继续…'),
      passed: tr('已请 {0} 协助并完成', ai), stopped: tr('已停止请求协助'), error: (v.opinion ? tr('对方已回复，但未继续完成：') : tr('请求协助失败：')) + (ts(v.note) || tr('查看详情'))
    } : { reviewing: tr('{0} 正在复核…', ai), fixing: tr('{0} 发现问题，{1} 正在修改', ai, NAME[curProvider()] || tr('执行者')),
      passed: ts(decision) || (v.minor ? tr('复核通过，有 {0} 个小问题', v.minor) : tr('复核通过')), /* 你拍板的不能写成复核通过 */ needs_you: tr('待你确认：{0}', ts((v.note || '').split('\n').at(-1)) || tr('复核有疑问。')),
      stopped: tr('复核已停止'), error: tr('复核失败') };
    reviewEl.dataset.id = v.id + v.status;
    d.open = !!expanded;
    const top = el('summary'), pair = el('span', 'pair'), busy = reviewBusy(v), from = v.kind === 'help' || v.status === 'fixing' ? curProvider() : v.reviewer, to = from === v.reviewer ? curProvider() : v.reviewer;
    const mood = p => busy && p === (v.status === 'fixing' ? curProvider() : v.reviewer) ? 'think' : v.status === 'needs_you' && p === v.reviewer ? 'wait' : v.status === 'passed' ? 'done' : v.status === 'error' ? 'error' : 'listen';
    for (const p of [from, to]) if (PROVIDERS.includes(p)) pair.append(face(p, mood(p), { size: 28, key: v.id, live: busy && mood(p) === 'think' }));
    top.append(pair, el('span', '', labels[v.status]));
    d.append(top);
    const included = v.kind === 'help' ? v.status === 'error' :
      (v.status === 'needs_you' && !v.note?.includes('\n')) || (v.status === 'passed' && v.note === decision);
    if (v.note && !included) d.append(el('p', 'note', ts(v.note)));
    if (v.opinion) d.append(el('pre', '', v.opinion));
    if (v.threadId) {
      const jump = el('button', '', v.kind === 'help' ? tr('查看协助会话') : tr('查看复核会话'));
      jump.onclick = () => open(v.threadId, null, id);
      d.append(jump);
    }
    const card = el('div', 'team-card');
    card.append(d);
    reviewEl.append(card);
    if (v.kind !== 'help' && v.status === 'needs_you') {
      const actions = el('div', 'review-actions ask');
      post(actions, tr('保持不变'), 'reviews/' + v.id + '/resolve', { action: 'accept' });
      if (v.opinion) post(actions, tr('按意见修改'), 'reviews/' + v.id + '/resolve', { action: 'fix' });
      card.append(actions);
    } else if (v.minor && !S.run.active) {
      const actions = el('div', 'review-actions');
      post(actions, tr('修复小问题'), 'reviews/' + v.id + '/resolve', { action: 'fix' });
      card.append(actions);
    }
  }
  if (!S.run.active && r?.status === 'done' && !reviewBusy(v) && v?.status !== 'needs_you')
    post(reviewEl, tr('请其他 AI 复核'), 'runs/' + r.id + '/review');
}
const claims = new Map(); // 回信丢了能再领同一批
function recovery(box, run) {
  if (run.unsent?.length) {
    const row = el('div', 'run-row'), btn = el('button', '', tr('放回输入框'));
    row.append(tr('有 {0} 条消息未发出', run.unsent.length), btn);
    box.append(row);
    btn.onclick = async () => {
      const key = draftKey(), claim = claims.get(run.id) || Math.random().toString(36).slice(2);
      claims.set(run.id, claim);
      btn.disabled = true;
      try {
        const { unsent } = await api('/api/runs/' + run.id + '/unsent/clear', { key: claim }, 'POST');
        if (claims.get(run.id) !== claim) return; // 重画后又点了一次，已经放回了
        if (unsent.length) putBack(key, unsent.join('\n\n'));
        claims.delete(run.id);
        delete run.unsent;
        if (S.cur) await loadRun(S.cur, S.token);
      } catch { btn.disabled = false; setErr(tr('放回失败，请重试。')) }
    };
  }
  if (run.quota) {
    const row = el('div', 'run-row'), btn = el('button', '', tr('换一家继续'));
    const at = time(run.quota.resetsAt);
    row.append(tr('额度已用完，大约 {0} 恢复', at), btn);
    btn.onclick = () => {
      const now = S.thread?.provider;
      if (now && now !== run.provider) setErr(tr('当前已由 {0} 继续对话，直接发送即可。', NAME[now]));
      else if (!takeOver()) setErr(tr('未找到其他可用的 AI。'));
      $('input').focus();
    };
    box.append(row);
  }
}
const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
let nextSig = '', nextPrimary = null, hasNextCard = false;
const nextDrafts = new Map(), dismissedNext = new Set(), skippedSuggestions = new Set();
let itemsReady = -1, runReady = -1;
function lastUserAt() {
  for (let k = S.items.length - 1; k >= 0; k--) {
    const i = S.items[k];
    if (i?.kind === 'message' && i.author === 'user' && Number.isFinite(i.createdAt)) return i.createdAt;
  }
  return null;
}
const todo = todoCard({
  el, api, root: todoEl, msgs: () => $('msgs'), atEnd: () => atEnd(),
  canShow: () => !S.newChat && !!S.cur && !S.flowView && !S.newer && (itemsReady === S.token || S.items.length > 0),
  isRunning: () => !S.newChat && !!S.cur && (!!S.run?.active || S.running.has(S.cur)),
  lastUserAt
});
function clearNext() {
  todo.clear();
  nextEl.replaceChildren(); nextSig = ''; nextPrimary = null; hasNextCard = false;
}
function readNextOff() {
  try {
    const list = JSON.parse(localStorage.getItem('hub-next-off') || '[]');
    return Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
  } catch { return [] }
}
function dismissNext(id) {
  if (!id) return;
  dismissedNext.add(id);
  const list = readNextOff().filter(x => x !== id);
  list.push(id);
  try { localStorage.setItem('hub-next-off', JSON.stringify(list.slice(-100))) } catch { }
}
function canShowNext() {
  return S.level !== 'view' && itemsReady === S.token && runReady === S.token && !S.newChat && !!S.cur && !!S.thread && !S.flowView && !S.newer
    && !S.run?.active && !S.running.has(S.cur)
    && S.run?.canSend === true
    && !S.inflight.has(S.cur)
    && !S.pending.some(p => p.key === S.cur)
    && !(S.hold && S.hold.id === S.cur)
    && !S.thread.grp && !S.thread.tree?.gone;
}
function runNextAction(text) {
  if (!canShowNext()) return;
  const input = $('input'), pics = S.drafts.get(draftKey())?.pics || [];
  if (!input.value.trim() && !pics.length) {
    input.value = text;
    saveDraft(); autoGrow(); renderSuggestion();
    $('compose').requestSubmit();
  } else {
    input.value = appendWidgetPrompt(input.value, text);
    input.setSelectionRange(input.value.length, input.value.length);
    saveDraft(); autoGrow(); renderSuggestion();
    input.focus();
  }
}
function canTriggerNextPrimary(focus = document.activeElement) {
  if (!nextPrimary || !nextPrimary.isConnected || nextEl.hidden || !canShowNext()) return false;
  const input = $('input'), pics = S.drafts.get(draftKey())?.pics || [];
  if (input.value.trim() || pics.length) return false;
  if (!$('mentions').hidden || document.querySelector('[popover]:popover-open')) return false;
  return focus === input || focus === document.body || focus === document.documentElement;
}
function currentSuggestion() {
  if (settings.suggest === false || hasNextCard || !canShowNext()) return '';
  if ($('input').value || skippedSuggestions.has(S.run.runs?.[0]?.id)) return '';
  return typeof S.run?.suggestion === 'string' ? S.run.suggestion.trim() : '';
}
function baseHint() {
  const g = groupInfo();
  if (wantGoal()) return tr('描述要达成的目标，以及完成标准');
  return g ? tr('输入消息，{0} 先回复，输入 @ 提及他人', NAME[g.host]) : normalHint();
}
function renderSuggestion() {
  const sug = currentSuggestion(), input = $('input'), btn = $('suggest-fill');
  const hint = sug || baseHint();
  if (input.placeholder !== hint) input.placeholder = hint;
  if (sug) {
    $('suggest-help').textContent = tr('按 Tab 填入建议，按 Esc 忽略');
    input.setAttribute('aria-describedby', 'suggest-help');
  } else {
    $('suggest-help').textContent = '';
    input.removeAttribute('aria-describedby');
  }
  if (!btn) return;
  if (btn.hidden !== !sug) btn.hidden = !sug;
  if (sug) {
    const label = tr('填入建议：') + sug;
    if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
  }
}
let guessed = '';
function askGuess() { // GPT 的要另外请它猜：只在正看着这个会话、刚答完时叫一次
  const r = S.run?.runs?.[0];
  if (settings.suggest === false || hasNextCard || document.hidden || !canShowNext() || r?.provider !== 'codex' || r.status !== 'done' || guessed === r.id || Date.now() - r.endedAt > 60000) return;
  guessed = r.id;
  api(`/api/threads/${S.cur}/guess`, { runId: r.id }, 'POST').catch(() => {
    if (guessed === r.id) guessed = '';
  });
}
function acceptSuggestion() {
  const sug = currentSuggestion();
  if (!sug) return;
  const input = $('input');
  input.value = sug;
  input.setSelectionRange(sug.length, sug.length);
  saveDraft(); autoGrow(); renderSuggestion();
  input.focus();
}
// 计划出来了：点一下换掉权限并开工；打字框里写了东西就当补充一起发
function planReady() {
  if (!canShowNext() || S.level === 'chat' || S.thread.side) return false;
  const at = S.items.findLastIndex(i => i.kind === 'message' && i.author === 'user'), turn = S.items.slice(at + 1);
  const plan = turn.findLastIndex(i => i.toolName === 'plan');
  if (plan >= 0) return !turn.slice(plan + 1).some(i => i.kind === 'tool');
  // 没有单独计划格式的几家：在计划模式里正常答完就算
  return S.thread.permission === 'plan' && !['claude', 'codex'].includes(S.thread.provider) && S.run?.runs?.[0]?.status === 'done' && turn.some(i => i.kind === 'message');
}
function renderPlan() { $('plan-bar').hidden = !planReady() }
async function startPlan(permission) {
  const id = S.cur;
  if (!planReady() || !sureFull(permission) || !await patch({ permission }) || S.cur !== id || !canShowNext()) return;
  renderPermission();
  const input = $('input'), more = input.value.trim();
  input.value = tr('按以上计划执行。') + (more ? '\n' + more : '');
  saveDraft(); autoGrow();
  $('compose').requestSubmit();
}
$('plan-go').onclick = () => startPlan('ask');
$('plan-full').onclick = () => startPlan('full');
function renderNext(wasAtEnd) {
  renderPlan();
  const m = $('msgs'), end = wasAtEnd ?? atEnd();
  todo.render(end);
  let sig = '', data = null;
  if (canShowNext()) {
    const step = nextStep(S.items);
    if (step?.ask && step.actions.length && !dismissedNext.has(String(step.id)) && !readNextOff().includes(String(step.id))) {
      data = step;
      sig = JSON.stringify([S.cur, step]);
    }
  }
  hasNextCard = !!data;
  if (sig !== nextSig) {
    nextSig = sig;
    nextPrimary = null;
    nextEl.replaceChildren();
    if (data) {
      const card = el('section', 'next-card');
      card.setAttribute('aria-label', tr('下一步'));
      const close = el('button', 'next-close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', tr('收起'));
      close.title = tr('收起');
      close.onclick = () => { if (canShowNext()) { dismissNext(String(data.id)); renderNext() } };
      card.append(close);
      if (data.recap) card.append(el('p', 'next-recap', data.recap));
      card.append(el('p', 'next-ask', data.ask));
      const row = el('div', 'next-actions');
      const key = JSON.stringify([S.cur, data.id]);
      data.actions.forEach((a, idx) => {
        const b = el('button', idx === 0 ? 'next-btn next-primary' : 'next-btn', a.label);
        b.type = 'button';
        b.onclick = () => {
          if (!canShowNext()) return;
          if (!line.value && !draft.pics.length) return runNextAction(a.text);
          line.value += ' ' + a.text;
          line.oninput(); line.focus(); line.setSelectionRange(line.value.length, line.value.length);
        };
        if (idx === 0) {
          nextPrimary = b;
          const lead = el('span', 'next-lead');
          const kbd = el('kbd', 'next-kbd', isMac ? '⌘ ⏎' : 'Ctrl ⏎');
          kbd.setAttribute('aria-hidden', 'true');
          lead.append(b, kbd);
          row.append(lead);
        } else row.append(b);
      });
      const own = el('form', 'next-own'), line = el('input'), go = el('button', 'next-btn', tr('发送'));
      line.type = 'text'; line.maxLength = 2000;
      line.placeholder = tr('都不是？自行输入…'); line.setAttribute('aria-label', tr('自行输入回答'));
      line.enterKeyHint = 'send';
      go.type = 'submit';
      const draft = nextDrafts.get(key) || { text: '', pics: [] };
      const box = el('div', 'pics'), pick = el('button', 'ico', tr('添加图片')), file = el('input');
      draft.box = box;
      line.value = draft.text;
      line.oninput = box.changed = () => {
        draft.text = line.value;
        go.disabled = !nextCanSend(draft);
        if (go.disabled && !draft.text) nextDrafts.delete(key);
        else nextDrafts.set(key, draft);
      };
      showPics(draft.pics, box);
      pick.type = 'button'; pick.dataset.icon = 'image'; pick.title = $('add-pic').title; pick.setAttribute('aria-label', $('add-pic').textContent);
      file.type = 'file'; file.hidden = true; file.multiple = true; file.accept = $('pic-file').accept;
      pick.onclick = () => file.click();
      file.onchange = () => {
        attach({ type: 'pick', currentTarget: own, dataTransfer: file, preventDefault() {} }, draft);
        file.value = '';
      };
      own.onpaste = card.ondrop = e => attach(e, draft);
      card.ondragover = e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() };
      line.onkeydown = e => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.stopPropagation() };
      own.onsubmit = e => {
        e.preventDefault();
        const text = line.value.trim();
        if (go.disabled || !canShowNext()) return;
        if ($('input').value || S.drafts.get(draftKey())?.pics?.length) {
          if (!draft.pics.length) {
            line.value = ''; line.oninput(); runNextAction(text);
            return;
          }
          return setErr(tr('主输入框有草稿，请先发送或清空后再发送图片。'));
        }
        send(e, { draft, key, line });
      };
      own.append(pick, file, line, go);
      card.append(row, box, own);
      nextEl.append(card);
    }
    if (end && sig) m.scrollTop = m.scrollHeight;
  }
  renderSuggestion(); askGuess();
}
function renderRunFoot() {
  updateTools();
  const m = $('msgs'), end = followEnd();
  runFootEl.replaceChildren();
  renderReview();
  if (end) m.scrollTop = m.scrollHeight;
  if (S.newChat || S.newer || S.run?.active || !S.run?.runs?.length) { renderNext(end); return }
  // 之后又在原厂软件里聊过，那一轮就不是「刚才」了，收进「前几轮」
  const past = S.items.some(i => i.kind === 'message' && i.author === 'user' && i.createdAt > (S.run.runs[0].endedAt || Infinity));
  const r = S.run.runs[0], files = r.changedFiles || [];
  if (S.run.runs.length === 1 && !('model' in r) && !r.pick && !files.length && !r.canUndo && !r.undone && r.status !== 'error' && r.status !== 'interrupted') { renderNext(end); return }
  const card = el('div', 'run-card');
  const earlier = S.run.runs.slice(past ? 0 : 1);
  if (earlier.length) {
    const history = el('details', 'run-history');
    history.append(el('summary', '', tr('前几轮')));
    for (const run of earlier) {
      const line = modelNote(run);
      line.prepend(time(run.startedAt) + ' · ');
      if (run.error) line.append(el('span', 'bad', ' · ' + steps.plainError(run.error)));
      if (run.changedFiles?.length) {
        const changed = el('details', 'run-files');
        changed.append(el('summary', '', tr('修改了 {0} 个文件', run.changedFiles.length)));
        for (const f of run.changedFiles) changed.append(panel.fileButton(f.path, run.id));
        line.append(changed);
      }
      if (run.undone) line.append(tr('已撤回'));
      else if (run.canUndo) {
        const btn = el('button', 'undo-btn', tr('撤回'));
        btn.setAttribute('aria-label', tr('撤回 {0} 的改动', time(run.startedAt)));
        btn.onclick = () => undoRun(run.id, btn);
        line.append(btn);
      }
      history.append(line); recovery(history, run);
    }
    history.open = earlier.some(run => run.unsent?.length);
    card.append(history);
  }
  if (past) { runFootEl.append(card); renderNext(end); return }
  if (r.status === 'error') card.classList.add('wrong');
  if (r.status === 'error' && !r.quota) card.append(el('p', 'bad', steps.plainError(r.error) || tr('本轮执行失败。')));
  else { // 停止或正常结束的，也可能有没发出去的话要告诉用户
    if (r.status === 'interrupted') card.append(el('p', 'run-note', tr('已停止')));
    if (r.error) card.append(el('p', 'bad', ts(r.error)));
  }
  recovery(card, r);
  if (files.length || r.canUndo || r.undone) {
    const rrow = el('div', 'run-row');
    if (files.length) {
      const det = el('details', 'run-files');
      det.append(el('summary', '', tr('本轮修改了 {0} 个文件', files.length)));
      const ul = el('ul');
      for (const f of files) {
        const li = el('li');
        li.append(el('span', 'st st-' + f.status, FILE_ST[f.status] || f.status), panel.fileButton(f.path, r.id));
        ul.append(li);
      }
      det.append(ul); rrow.append(det);
    }
    if (r.undone) rrow.append(el('span', 'run-undone', tr('已撤回')));
    else if (r.canUndo) {
      const btn = el('button', 'undo-btn', tr('撤回这一轮')); btn.type = 'button';
      btn.onclick = () => undoRun(r.id, btn);
      rrow.append(btn);
    }
    card.append(rrow);
  }
  m.querySelector('.empty')?.remove();
  runFootEl.append(card);
  renderNext(end);
  if (end) m.scrollTop = m.scrollHeight;
}
let editing = null;
function renderHead() {
  if (!desktop.only) panel.session(S.newChat ? null : S.cur);
  else document.title = cleanTitle(S.thread?.title || '') || tr('侧边会话');
  renderPins();
  if (editing && editing !== S.thread?.id) finishName(false);
  $('more').hidden = !S.thread;
  terminalButtons();
  const t = S.thread;
  $('tags').hidden = $('export').hidden = !t;
  $('another').hidden = !t;
  $('tree-note').hidden = !t?.tree?.gone;
  if (t?.tree?.gone) {
    const b = el('button', '', tr('在原项目新建会话'));
    b.type = 'button';
    b.onclick = () => startBranch(undefined, true);
    $('tree-note').replaceChildren(tr('该会话的独立副本已清理。'), b);
  }
  $('parent').hidden = !t?.parent;
  if (t?.parent) {
    $('parent').textContent = tr('来自：《{0}》', cleanTitle(t.parent.title));
    $('parent').onclick = () => open(t.parent.id);
  }
  syncContext(t, lang);
  $('head').hidden = !t && !S.newChat;
  headFace();
  if (S.newChat) {
    $('title').textContent = tr('新会话'); $('title').title = tr('新会话'); document.title = tr('新会话 · GluB');
    $('meta').textContent = ''; $('back-flow').hidden = $('open-flow').hidden = $('pin').hidden = $('rename').hidden = $('archive').hidden = true;
    return;
  }
  if (!t) return;
  $('back-flow').hidden = !S.fromFlow && !S.fromTalk; $('back-flow').textContent = S.fromTalk ? tr('返回原对话') : tr('返回流程图'); $('open-flow').hidden = !!S.fromFlow;
  $('pin').hidden = $('rename').hidden = $('archive').hidden = false;
  $('title').textContent = cleanTitle(t.title); $('title').title = readable(t.title) || ''; document.title = tr('{0} · GluB', cleanTitle(t.title));
  $('meta').textContent = projectName(t.project); if (t.tree) $('meta').append(treeLabel(t.tree)); $('meta').title = [NAME[t.provider], FROM[t.origin], projectName(t.project)].filter(Boolean).join(' · ');
  $('pin').textContent = t.pinned ? tr('取消置顶') : tr('置顶#act'); $('pin').dataset.icon = t.pinned ? 'pinned' : 'pin'; $('archive').textContent = t.archived ? tr('取消归档') : tr('归档');
}
// 标题左边的脸跟着这个会话的状态走
function headFace() {
  const t = S.newChat ? null : S.thread, box = $('head-face');
  const act = S.run?.active, last = S.run?.runs?.[0];
  const mood = !t ? '' : act ? act.status === 'starting' ? 'listen' : 'think' : marks.get(t.id) === 'needs_you' ? 'wait' : last?.status === 'error' ? 'error' :
    last?.status === 'done' && Date.now() - (last.endedAt || 0) < 600000 ? 'done' : Date.now() - t.updatedAt > 3600000 ? 'sleep' : 'idle';
  const who = !t ? [] : t.grp ? t.grp.members : [act?.provider || t.provider], sig = who + mood;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig; box.hidden = !who.length;
  box.replaceChildren(...who.filter(p => NAME[p] && p !== 'jev').map(p => face(p, act && t.grp && act.provider !== p ? 'listen' : mood, { size: 26, key: t.id, live: who.length === 1, label: NAME[p] + (stateLabels[marks.get(t.id)] ? sep.comma + stateLabels[marks.get(t.id)] : '') })));
}
// 图片、表情晚一步才有高度，一次滚不到底：跟着补几帧，用户一动就松手
let endWatch, openingWatch;
const followEnd = () => !S.newer && (itemsReady === S.token || !!openingWatch) && atEnd();
function watchEnd() {
  const stop = openingWatch = endWatch = new AbortController();
  stop.signal.addEventListener('abort', () => {
    if (openingWatch === stop) openingWatch = null;
    if (endWatch === stop) endWatch = null;
  });
  for (const t of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(t, () => stop.abort(), { signal: stop.signal, passive: true, capture: true });
  return stop;
}
function stickEnd(stop) {
  const m = $('msgs'), cur = S.cur, until = performance.now() + 1500;
  const step = () => {
    if (stop.signal.aborted) return;
    if (S.cur !== cur || performance.now() > until) return stop.abort();
    if (m.scrollHeight - m.scrollTop - m.clientHeight > 1) m.scrollTop = m.scrollHeight;
    requestAnimationFrame(step);
  };
  m.scrollTop = m.scrollHeight;
  requestAnimationFrame(step);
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
    runReady = token;
    const latestRun = r.runs?.[0];
    if (!r.active && latestRun) panel.finished(latestRun.id, latestRun.changedFiles?.length);
    if (r.active) todo.markRunning(id);
    else if (latestRun) todo.finished(id, latestRun.id);
    else if (was) todo.onDone(id);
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
  if (desktop.only && id !== desktop.only) return desktop.openInMain(id);
  if (!memory.confirmLeave()) return;

  if (split?.id === id && !split.close()) return; // 从别处打开了右边那个，就挪到左边
  setUnread(id, false);
  if (!desktop.only) storeLocal('thread', id);
  $('branch').close(); $('card').close();
  $('editor').close();
  $('download').close();
  decisions.closeDialogs(); decisions.clearHint(); decisions.dismissFloat(); schedules.closeDialogs();
  saveDraft(); saveView();
  leaveFlows(true); dropHold();
  silence();
  const token = ++S.token, cached = ord == null && views.get(id);
  const watch = watchEnd();
  pendingRefresh = null;
  views.delete(id);
  view = cached?.view || newView(); shownUsers = new Map();
  Object.assign(S, { cur: id, fresh: false, newChat: false, run: null, items: cached?.items || [], older: cached?.older || false, newer: cached?.newer || false, fromFlow: fromFlow || null, fromTalk, thread: cached?.thread || S.threads.find(t => t.id === id) || null });
  document.body.classList.add('reading');
  $('newbox').hidden = true; $('stage').hidden = false; $('latest').hidden = true;
  liveEl.replaceChildren(); lv = { run: null, cache: new Map() }; runFootEl.replaceChildren(); reviewEl.replaceChildren(); clearNext();
  setErr(''); renderList(); renderHead(); restoreDraft(); renderComposer(); renderPending();
  mount(); // 最后才换上：前面那些要量尺寸，先换上就得把整段对话来回排几遍
  if (cached) { const m = $('msgs'); m.scrollTop = cached.end ? m.scrollHeight : cached.y } // 先用上次画好的，下面再更新
  todo.open(id);
  void loadRun(id, token);
  try {
    let r = initial || await api(`/api/threads/${id}/items?limit=${ord != null ? '100&around=' + ord : 20}`); if (token !== S.token) return watch.abort(); // 期间又点了别的会话
    const anchor = cached && !cached.end ? cached.ord : null;
    if (anchor != null && !r.items.some(i => i.ord === anchor) && !watch.signal.aborted) {
      const around = await api(`/api/threads/${id}/items?limit=100&around=${anchor}`).catch(() => null);
      if (token !== S.token) return watch.abort();
      if (!watch.signal.aborted && around?.items.some(i => i.ord === anchor)) r = around;
    }
    Object.assign(S, { thread: r.thread, items: r.items, older: r.hasOlder, newer: r.hasNewer });
    itemsReady = token;
    decisions.onThreadOpen(r.thread, r.items);
    renderHead(); renderItems(); renderModels(); renderComposer(); renderLive(); renderRunFoot();
    markSeen();
    const m = $('msgs'), hit = ord != null && m.querySelector(`[data-ord="${ord}"]`);
    const saved = anchor != null && m.querySelector(`[data-ord="${anchor}"]`);
    if (hit) { watch.abort(); hit.classList.add('hit'); hit.scrollIntoView({ block: 'center' }) }
    else if (saved && !watch.signal.aborted) {
      m.scrollTop += saved.getBoundingClientRect().top - m.getBoundingClientRect().top - cached.offset;
      watch.abort();
    } else if (!watch.signal.aborted) stickEnd(watch);
    if (openingWatch === watch) openingWatch = null;
    latest();
    // 先只取了 20 条，折叠起来可能不到两屏：画完再补，别让人一滚就到头
    if (ord == null && S.older && m.scrollHeight < m.clientHeight * 2) setTimeout(() => { if (token === S.token && !pageFailures.has(token + 'older')) more('older') }, 200);
    if (pendingRefresh === token) { pendingRefresh = null; refresh().catch(() => { }) }
  } catch { watch.abort(); if (token === S.token) { S.thread = null; S.run = null; clearNext(); renderHead(); renderComposer(); view = newView(); mount(); view.box.append(el('p', 'empty', tr('加载会话失败，请点击重试。'))) } }
}
const pageFailures = new Set();
// 上面插进更早的内容后，图片还会陆续撑高：盯住正在看的那条，几秒内它在屏幕上的位置不变
let placeWatch;
function keepPlace(m) {
  placeWatch?.disconnect();
  const line = m.getBoundingClientRect().top;
  const seen = [...view.box.children].map(e => [e, e.getBoundingClientRect()]).filter(([, b]) => b.bottom > line).slice(0, 8)
    .sort((a, b) => (a[1].top < line) - (b[1].top < line)).map(([e, b]) => [e, b.top]); // 先挑开头就在屏幕里的：跨在顶上的那条自己也会变高
  let y = m.scrollTop;
  return () => {
    const found = seen.find(([e]) => e.isConnected);
    if (!found) return false;
    let [node, top] = found;
    m.scrollTop += node.getBoundingClientRect().top - top;
    top = node.getBoundingClientRect().top; y = m.scrollTop;
    const watch = placeWatch = new ResizeObserver(() => {
      if (!node.isConnected) return watch.disconnect();
      const moved = node.getBoundingClientRect().top - (top - (m.scrollTop - y)); // 用户自己滚的不算
      if (Math.abs(moved) >= 1) m.scrollTop += moved;
      top = node.getBoundingClientRect().top; y = m.scrollTop;
    });
    for (let e = node.previousElementSibling; e; e = e.previousElementSibling) watch.observe(e); // 外框是 display:contents，量不到
    setTimeout(() => watch.disconnect(), 8000);
    return true;
  };
}
async function more(dir) {
  if (S.busy || !S.items.length) return;
  S.busy = true;
  const token = S.token, version = itemsVersion, m = $('msgs');
  const button = view.cache.get(dir)?.node, label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = tr('正在加载…') }
  const request = token + dir;
  pageFailures.delete(request);
  try {
    const r = await api(`/api/threads/${S.cur}/items?limit=100&${dir === 'older' ? 'before=' + S.items[0].ord : 'after=' + S.items.at(-1).ord}`); if (token !== S.token || version !== itemsVersion) return;
    const h = m.scrollHeight, y = m.scrollTop, stay = dir === 'older' && keepPlace(m);
    if (dir === 'older') { decisions.rememberAnswers(r.items); S.items = [...r.items, ...S.items]; S.older = r.hasOlder } else { S.items.push(...r.items); S.newer = r.hasNewer }
    S.thread = r.thread; renderHead(); renderModels(); renderComposer();
    renderItems(); renderLive(); renderRunFoot(); latest();
    if (!stay || !stay()) m.scrollTop = stay ? y + m.scrollHeight - h : y;
    if (!r.items.length) pageFailures.add(request);
  } catch (err) {
    pageFailures.add(request);
    if (token === S.token) setErr(err.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = label }
    S.busy = false;
  }
}
// 消息顺序整体变过，手上的旧顺序号作废
let itemsVersion = 0; // 重排前发出的分页和增量请求，回来就丢掉
function setThread(thread) {
  const changed = JSON.stringify(thread.grp) !== JSON.stringify(S.thread?.grp) || thread.provider !== S.thread?.provider || thread.role !== S.thread?.role || !!thread.tree?.gone !== !!S.thread?.tree?.gone;
  S.thread = thread; renderHead(); renderPermission();
  if (changed) { renderModels(); renderComposer(); renderNext() } // 下拉必须和实际要发给谁一致；没换人就别重建，免得正点着就收起来
}
let reloading = 0;
async function reloadItems() {
  itemsVersion++;
  if (!S.cur || S.newChat) return;
  if (!S.items.length) return lazyRefresh();
  reloading++;
  try { await reloadPage() } catch { } // 断线时拿不到，连上会再来一次
  if (!--reloading) lazyRefresh(); // 重排期间到的新内容
}
async function reloadPage() {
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
let refreshSeq = 0, appliedRefresh = 0, pendingRefresh = null;
async function refresh() {
  if (!S.cur || S.newChat) { latest(); return }
  if (itemsReady !== S.token) { pendingRefresh = S.token; return }
  if (S.newer) { latest(); return }
  if (reloading) return; // 手上还是旧顺序，等重排完再取
  const seq = ++refreshSeq;
  const token = S.token, version = itemsVersion;
  const from = S.items.length ? S.items[Math.max(0, S.items.length - 60)].ord - 1 : -1; // 最近几条的工具结果可能刚补上，一起重取
  const r = await api(`/api/threads/${S.cur}/items?limit=300&after=${from}`); if (token !== S.token || version !== itemsVersion) return;
  if (seq < appliedRefresh) return;
  appliedRefresh = seq;
  const end = followEnd(), y = $('msgs').scrollTop, opened = $('msgs').querySelector('details[open]');
  const before = S.items.at(-1)?.ord ?? -1, grew = r.items.some(i => i.ord > before);
  const hasNewTool = r.items.some(i => i.ord > before && i.kind === 'tool');
  S.items = [...S.items.filter(i => i.ord <= from), ...r.items]; S.newer = r.hasNewer; setThread(r.thread);
  decisions.onItemsRefresh(r.thread, S.items);
  if (hasNewTool) todo.onTool(S.cur);
  renderItems(); renderLive(); // 按 key 原地更新，选中的字和展开的块不受影响
  if (grew || !opened) renderRunFoot(); // 用户正展开着东西、又没有新内容，就别重画小结
  else renderNext(end);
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
  const fields = el('div', 'group-fields'), host = el('select'), label = el('label', '', tr('主持人'));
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

const normalHint = () => (S.newChat ? comparing() ? tr('想让它们同时答什么？') : tr('想做什么？') : tr('继续输入…')) + (settings.sendKey === 'ctrl-enter' ? tr('（Ctrl / ⌘ + Enter 发送）') : '');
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
  renderSuggestion();
  $('group-state').hidden = !g || !act;
  if (!g) { if (!$('mentions').classList.contains('slash')) $('mentions').hidden = true; return }
  head.disabled = !!act || reviewBusy(S.run?.review) || S.inflight.has(draftKey());
  if (S.newChat) return;
  head.replaceChildren();
  for (const id of [g.host, ...g.members.filter(x => x !== g.host)]) {
    if (!id) continue;
    if (head.childNodes.length) head.append(' · ');
    const label = NAME[id] + (id === g.host ? tr('（主持）') : '');
    head.append(act?.provider === id ? el('b', 'p-' + id, '● ' + label) : label);
  }
  head.dataset.n = tr('{0} 位', g.members.length);
  if (act) $('group-state').textContent = tr('{0} 正在回复{1}', NAME[act.provider], act.relay?.n ? tr('（接力 {0}/3）', act.relay.n) : '');
}

let mentionIndex = 0, mentionStart = 0;
// 打「/」：列出正在用的那家的命令和技能
const commandsOf = new Map();
function slashMenu() {
  const ta = $('input'), menu = $('mentions'), q = groupInfo() || comparing() || ta.selectionStart !== ta.selectionEnd ? undefined : slashQuery(ta.value.slice(0, ta.selectionStart));
  const was = menu.classList.contains('slash');
  menu.classList.toggle('slash', q !== undefined);
  if (q === undefined) { if (was) menu.hidden = true; return false }
  const provider = curProvider(), where = S.newChat ? 'cwd=' + encodeURIComponent($('cwd').value.trim()) : 'thread=' + encodeURIComponent(S.cur), key = provider + '?' + where;
  let e = commandsOf.get(key);
  if (!e || Date.now() - e.at > (e.error ? 5000 : 60000)) {
    e = { at: Date.now(), list: e?.list };
    commandsOf.set(key, e); if (commandsOf.size > 30) commandsOf.delete(commandsOf.keys().next().value);
    api('/api/commands?provider=' + encodeURIComponent(provider) + '&' + where).then(r => { e.list = r.commands }, err => { e.at = Date.now(); e.error = err.message })
      .finally(() => { if (commandsOf.get(key) === e && document.activeElement === ta) slashMenu() });
  }
  mentionIndex = 0;
  menu.setAttribute('aria-label', tr('命令和技能'));
  const found = e.list ? pickCommands(e.list, q) : [];
  menu.replaceChildren(...found.map((c, i) => {
    const b = el('button'); b.type = 'button'; b.title = c.text;
    b.setAttribute('aria-pressed', String(!i));
    b.append(el('b', '', '/' + c.name), el('span', '', say(c)));
    if (c.hint) b.append(el('small', '', c.hint));
    b.onclick = () => {
      ta.setRangeText((c.insert || '/' + c.name) + ' ', 0, slashQuery(ta.value.slice(0, ta.selectionStart)) === undefined ? 0 : ta.selectionStart, 'end');
      menu.hidden = true; ta.focus(); ta.oninput();
    };
    return b;
  }));
  menu.scrollTop = 0;
  if (!found.length && !q) menu.append(el('p', '', e.error ? e.error : e.list ? tr('{0} 没有可用的命令。', NAME[provider] || provider) : tr('正在获取 {0} 的可用命令…', NAME[provider] || provider)));
  menu.hidden = !menu.childElementCount;
  return true;
}
function mentionMenu() {
  if (slashMenu()) return;
  const ta = $('input'), menu = $('mentions'), g = groupInfo();
  menu.setAttribute('aria-label', tr('提及'));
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
      menu.hidden = true; ta.focus(); saveDraft(); autoGrow(); renderSuggestion();
    };
    menu.append(button);
  }
  menu.hidden = !menu.childElementCount;
}
function mentionKey(e) {
  const menu = $('mentions'), list = menu.children;
  if (menu.hidden || !list.length) return false;
  const slash = menu.classList.contains('slash');
  if (slash && e.key !== 'Escape' && !menu.querySelector('button')) return false;
  if (slash && e.key === 'Tab' && !e.shiftKey) { list[mentionIndex].click(); e.preventDefault(); return true }
  if (e.key === 'Escape') menu.hidden = true;
  else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) list[mentionIndex].click();
  else if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
    list[mentionIndex].setAttribute('aria-pressed', 'false');
    mentionIndex = (mentionIndex + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[mentionIndex].setAttribute('aria-pressed', 'true');
    if (slash) list[mentionIndex].scrollIntoView({ block: 'nearest' });
    else for (const b of list) { // 点到谁谁竖起耳朵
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
  group.label = tr('角色'); ai.label = 'AI';
  function add(box, label, key, id) {
    const o = new Option(label, key);
    o.disabled = !providerInfo(id)?.ok || needsRead(roleId(key)) && !canRead(id);
    box.append(o);
  }
  for (const [key, title] of Object.entries(roleTitles())) {
    const who = 'r:' + key, fixed = roleConfig(key).provider;
    const id = fixed ? target(who).provider : target(value).provider;
    add(group, title + ' · ' + (fixed ? memberName(id) : tr('任意 AI')), fixed ? who : who + ':' + id, id);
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
  S.drafts.set(draftKey(), { ...S.drafts.get(draftKey()), text: $('input').value, who, picked: false, standIn: false, back: false });
  remember(draftKey());
  if (S.newChat) renderNewChat();
  renderModels(); renderComposer(); warm();
}
const leftNow = id => {
  const all = ['300m', '10080m'].map(w => S.quotas && quotaReading(S.quotas, id, w)).filter(Boolean);
  return all.length ? Math.max(0, 100 - Math.max(...all.map(q => q.used))) : undefined;
};
const standInFor = () => bestStandIn(PROVIDERS.filter(id => id !== S.thread?.provider && providerInfo(id)?.ok), leftNow);
function takeOver() {
  const id = standInFor(); if (!id) return false;
  const last = S.run?.runs?.[0], asked = S.items.findLast(i => i?.kind === 'message' && i.author === 'user');
  choose('p:' + id);
  S.drafts.set(draftKey(), { ...S.drafts.get(draftKey()), standIn: true });
  if (!$('input').value && last?.quota && asked?.text) { $('input').value = userMessage(asked.text); autoGrow() } // 没答成的那句放回来，直接发就行
  renderSwitch(); $('input').focus();
  return true;
}
let standTimer;
function renderStandIn() {
  clearTimeout(standTimer);
  const { full, standIn } = S.run || {}, provider = S.thread?.provider, d = S.drafts.get(draftKey());
  const busy = !!S.run?.active || S.newChat || !S.thread || !!groupInfo() || S.run?.canSend === false || S.inflight.has(draftKey());
  const state = busy ? '' : standState({ full, standIn, provider, next: curProvider(), stay: d?.stay });
  const at = standIn?.until > Date.now() ? standIn.until : full?.resetsAt;
  if (at > Date.now()) standTimer = setTimeout(() => S.cur && loadRun(S.cur, S.token), Math.min(at - Date.now() + 1000, 2 ** 31 - 1));
  if (state === 'back' && providerInfo(standIn.from)?.ok) { choose('p:' + standIn.from); S.drafts.get(draftKey()).back = true; return renderSwitch() }
  standRow({ el, box: $('standin'), name: id => NAME[id], time, state, full, standIn, provider, best: standInFor(), take: takeOver,
    keep: () => { S.drafts.set(draftKey(), { ...S.drafts.get(draftKey()), text: $('input').value, stay: true }); renderSwitch() } });
}
const warmAt = new Map();
// 换了答的人或模型：提前把命令行备好（失败不用管，同一会话同一选择 60 秒内只叫一次）
function warm() {
  const id = S.cur, grp = groupInfo();
  if (S.newChat || !id || !S.thread || !S.options || S.run?.canSend === false || S.run?.active || S.level === 'chat' || S.level === 'view') return;
  if (grp && $('input').value.includes('@')) return; // 点名由后台解析，确定轮到谁时再预热
  const { provider, role } = target(grp ? 'group' : selected()); if (!providerInfo(provider)?.ok) return;
  const model = $('model').value, effort = $('effort').hidden ? '' : $('effort').value;
  const body = grp ? { provider } : { provider, role: role || undefined, model: model && model !== 'auto' ? model : undefined, effort: effort || undefined };
  const key = JSON.stringify([id, body, selectedMode()]), now = Date.now();
  if (now - (warmAt.get(key) || 0) < 60000) return;
  warmAt.set(key, now);
  if (warmAt.size > 50) for (const [k, t] of warmAt) if (now - t > 60000) warmAt.delete(k);
  api(`/api/threads/${id}/warm`, body, 'POST').catch(() => { });
}
function renderSwitch() {
  const busy = !!S.run?.active || reviewBusy(S.run?.review);
  const sending = S.inflight.has(draftKey());
  $('send').disabled = sending || !!S.thread?.tree?.gone;
  $('who').disabled = busy || sending || !S.options;
  $('who').title = busy ? tr('请等本轮完成后再切换') : '';
  renderGroup();
  $('switch').hidden = busy || sending || !!groupInfo() || !S.thread || curProvider() === S.thread.provider;
  const d = S.drafts.get(draftKey()), next = NAME[curProvider()];
  $('switch-note').textContent = d?.back ? tr('{0} 的额度已恢复，下一条消息起将切回。{1} 会先为其生成接力报告，需要等一会儿。', next, NAME[S.thread?.provider])
    : d?.standIn && S.run?.full ? tr('下一条消息起暂由 {0} 接替回复，{1} 预计 {2} 恢复后自动切回。', next, NAME[S.thread?.provider], time(S.run.full.resetsAt))
    : tr('下一条起将由 {0} 回复，并附带前文摘要。', next);
  renderStandIn();
}
const growsItself = window.CSS?.supports?.('field-sizing', 'content'); // 浏览器自己会跟着字数长高，不用逼它把整页重排一遍来量
function autoGrow() {
  if (growsItself) return;
  const ta = $('input'), max = Math.round(window.innerHeight * 0.4);
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
  ta.style.overflowY = ta.scrollHeight > max ? 'auto' : 'hidden';
}
function showPics(list = [], box = $('pics')) {
  box.changed?.();
  box.replaceChildren();
  for (const pic of list) {
    const row = el('div');
    if (pic.id) {
      const img = el('img');
      img.src = '/api/attachments/' + pic.id;
      img.alt = tr('已添加的图片');
      row.append(img);
    } else row.append(el('span', pic.error ? 'bad' : '', pic.error || tr('正在上传…')));
    const remove = el('button', 'ico', tr('删除'));
    remove.type = 'button'; remove.dataset.icon = 'close'; remove.title = tr('移除图片');
    remove.onclick = () => { list.splice(list.indexOf(pic), 1); showPics(list, box) };
    row.append(remove);
    box.append(row);
  }
}
function attach(e, card) {
  const data = e.clipboardData || e.dataTransfer, files = [...data.files];
  // 从表格、网页复制时，剪贴板里字和图都有，要的是字
  if (!files.length || e.type === 'paste' && (data.getData('text/plain').trim() || !files.some(f => f.type.startsWith('image/')))) return;
  e.preventDefault();
  const plain = files.filter(f => !f.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif)$/i.test(f.name));
  if (!card && desktop.inApp && plain.length && e.currentTarget !== $('first')) desktop.drop(plain);
  const other = e.currentTarget === $('first'), key = draftKey();
  if (other && branch.saving || !other && !key) return;
  if (!other && !card) saveDraft();
  const owner = card || (other ? branch : S.drafts.get(key)), list = owner.pics ??= [];
  const box = card?.box || (other ? $('branch-pics') : $('pics'));
  const error = msg => { if (other) $('branch-error').textContent = msg; else setErr(msg) };
  for (const file of files) {
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) continue;
    if (list.length >= 6) { error(tr('一次最多添加 6 张图片。')); break }
    if (file.size > 10 * 1024 * 1024) { error(tr('单张图片不超过 10 MB。')); continue }
    const pic = {};
    list.push(pic);
    pic.ready = fetch('/api/attachments', { method: 'POST', headers: { 'x-ai-hub': '1' }, body: file })
      .then(async r => {
        const data = await r.json();
        if (r.ok) pic.id = data.id;
        else pic.error = ts(data.message) || tr('上传失败，请移除后重试。');
      }).catch(() => { pic.error = tr('上传失败，请移除后重试。') }).finally(() => {
        // 上传时可能已经切到别的会话，别把图画到另一份草稿里。
        if (card && list.includes(pic)) showPics(list, card.box);
        if (branch?.pics.includes(pic)) showPics(branch.pics, $('branch-pics'));
        const pics = S.drafts.get(draftKey())?.pics;
        if (pics?.includes(pic)) showPics(pics);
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
// 停下来再做；一直不停也最多等四倍，不然 AI 忙着写的时候永远轮不到
const later = (fn, ms) => { let t, by = 0; return (...a) => { clearTimeout(t); by ||= Date.now() + ms * 4; t = setTimeout(() => { by = 0; fn(...a)?.catch?.(() => { }) }, Math.max(0, Math.min(ms, by - Date.now()))) } };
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
let restoringDrafts = false;
window.addEventListener('pagehide', () => { if (!restoringDrafts) { saveDraft(); flushDrafts() } });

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
  if (desktop.framed && desktop.only === k) {
    try {
      const pics = window.parent.hubTakePics?.(k);
      if (pics?.length) S.drafts.set(k, { ...S.drafts.get(k), pics });
    } catch { }
  }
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
  if (gone) setErr(tr('上一条消息未确认发送成功，请先查看会话再重发'));
  if (d.err) { setErr(d.err); delete d.err } // 离开时发送失败的原因，回来补上
  showPics(d.pics);
  $('input').value = d.text || '';
  autoGrow();
  renderModels();
  renderSuggestion();
}
function renderModels() {
  const sel = $('model'), pId = curProvider(), d = S.drafts.get(draftKey());
  fillWho($('who'), selected());
  const role = effectiveRole(target(selected()).role);
  const prev = d?.picked ? d.model : role?.provider ? role.model : settings.autoPick ? 'auto' : '';
  const models = providerInfo(pId)?.models || [];
  sel.replaceChildren(el('option', '', tr('默认模型'))); sel.firstChild.value = '';
  if (BUILTINS.includes(pId)) {
    const auto = new Option(tr('自动'), 'auto');
    if (pId === 'claude' && settings.claudePick === 'fixed') auto.dataset.note = tr('固定使用 Opus 中档，可在设置中修改');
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
  ef.replaceChildren(el('option', '', tr('默认思考强度'))); ef.firstChild.value = '';
  for (const x of list) { const o = el('option', '', x); o.value = x; ef.append(o) }
  ef.value = list.includes(prev) ? prev : '';
  composer.sync();
}
function renderQuiet() {
  const run = !S.newChat && S.run, at = run && (run.active ? run.active.status === 'running' && run.active.quietAt : run.quietAt);
  $('quiet').hidden = !at;
  if (at) $('quiet').textContent = tr('{0} 已 {1} 分钟无响应。可能正在运行耗时较长的命令，也可能已卡住；如不想等待，可点击停止。', NAME[run.active ? run.active.provider || S.thread?.provider : run.review?.reviewer] || 'AI', quietMinutes(at));
}
setInterval(renderQuiet, 30000);
let dismissedRun;
const permissionModes = () => [
  ['read', tr('只读'), tr('仅查看文件，不做修改')],
  ...groupInfo() ? [] : [['plan', tr('计划'), tr('先生成计划，经你确认后再执行')]],
  ['ask', tr('需确认'), tr('修改文件或运行命令前先确认')],
  ...groupInfo() || canAuto() ? [['auto', tr('自动确认'), tr('由 AI 自动审核，有风险的操作会拦下或先问你')]] : [],
  ['full', tr('完全权限'), tr('允许直接修改文件和运行命令')]
];
const canAuto = (provider = curProvider()) => ['claude', 'codex'].includes(provider); // 别家没有自带的审核，选了也按「需确认」走
let draftPermission, approvals = [], approvalVersion = 0;
const defaultMode = () => settings.defaultPermission || 'ask';
const selectedMode = () => {
  const mode = S.newChat ? draftPermission || defaultMode() : S.thread?.permission || 'ask';
  if (groupInfo()) return mode === 'plan' ? 'read' : mode;
  return mode === 'auto' && !canAuto() ? 'ask' : mode;
};
// 从手机等别的设备放开完全权限，多问一句
const sureFull = mode => mode !== 'full' || !S.level || confirm(tr('切换为「完全权限」后，AI 可以不经确认，直接在那台电脑上修改文件和运行命令。确定切换？'));
// 目标模式：开着「目标」发出去的那句就是目标，后台一轮一轮接着叫它做（server/goals.mjs）
const goalKeys = new Set();
function canGoal() {
  if (S.level === 'chat' || S.level === 'view' || selectedMode() === 'plan') return false;
  if (S.newChat) return !comparing() && selected() !== 'group';
  return !!S.thread && !S.thread.grp && !S.thread.side && !['on', 'ask'].includes(S.run?.goal?.status);
}
const wantGoal = () => goalKeys.has(draftKey()) && canGoal();
function renderGoal() {
  $('goal-on').hidden = !canGoal();
  $('goal-on').setAttribute('aria-pressed', String(wantGoal()));
  const g = S.newChat ? null : S.run?.goal, bar = $('goal-bar');
  bar.hidden = !g;
  if (!g) return;
  bar.dataset.state = g.status;
  const why = { limit: tr('已执行 {0} 轮，已暂停', g.max), error: tr('运行出错，已暂停'), restart: tr('GluB 已重启，已暂停'), empty: tr('本轮无回复，已暂停'), plan: tr('已切换为计划模式，已暂停') };
  $('goal-state').textContent = g.status === 'on' ? tr('目标执行中') : g.status === 'done' ? tr('目标达成') : g.status === 'ask' ? tr('待你确认，回复后继续执行') : why[g.why] || tr('已停止');
  $('goal-text').textContent = $('goal-text').title = g.text;
  const minutes = Math.round(g.ms / 60000);
  $('goal-used').textContent = [tr('第 {0}/{1} 轮', g.rounds, g.max), tr('读写量 {0}', compact(g.used)), minutes < 1 ? tr('不到 1 分钟') : tr('{0} 分钟', minutes)].join(' · ');
  $('goal-go').hidden = g.status !== 'paused'; $('goal-stop').hidden = g.status !== 'on'; $('goal-end').hidden = g.status === 'on';
  for (const id of ['goal-go', 'goal-stop', 'goal-end']) $(id).disabled = S.level === 'chat' || S.level === 'view';
}
async function goalAct(action) {
  const id = S.cur, token = S.token;
  setErr('');
  try { await api(`/api/threads/${id}/goal`, { action }, 'POST') } catch (e) { if (token === S.token) setErr(e.message) }
  if (token === S.token && S.cur === id) loadRun(id, token);
}
$('goal-go').onclick = () => goalAct('resume');
$('goal-end').onclick = () => goalAct('clear');
$('goal-stop').onclick = () => stopRun();
$('goal-on').onclick = () => {
  const key = draftKey();
  if (!goalKeys.delete(key)) goalKeys.add(key);
  renderGoal(); renderSuggestion(); $('input').focus();
};
function renderPermission() {
  renderGoal();
  const button = $('permission'), mode = S.level === 'chat' ? 'read' : selectedMode(), active = S.run?.active;
  button.hidden = S.newChat ? comparing() : !S.thread;
  button.textContent = permissionModes().find(([id]) => id === mode)[1];
  const effective = mode === 'auto' && active && !canAuto(active.provider) ? 'ask' : mode;
  if (active?.permission && active.permission !== effective && !(mode === 'full' && ['ask', 'auto'].includes(active.permission))) button.textContent += ' · ' + tr('下一轮生效');
  button.dataset.mode = mode;
  button.disabled = S.level === 'chat' || S.thread?.side && !S.newChat; // 侧边会话一直只读
}
$('permission').onclick = () => popup($('permission'), permissionModes().map(([id, label, hint]) => [
  label, async () => {
    if ((S.newChat ? selectedMode() : S.thread?.permission || 'ask') === id || !sureFull(id)) return; // 比真正存着的：换到没有「自动确认」的那家，显示的「需确认」只是临时顶上的
    if (S.newChat) draftPermission = id;
    else if (!await patch({ permission: id })) return;
    renderPermission();
    warm();
  }, hint, false, '', '', false
]));
function renderApprovals() {
  const box = $('approvals'), items = approvals.filter(x => x.threadId === S.cur && !S.newChat);
  box.hidden = !items.length;
  const old = new Map([...box.children].map(node => [node.dataset.id, node]));
  for (const node of box.children) if (!items.some(x => x.id === node.dataset.id)) old.delete(node.dataset.id);
  for (const node of [...box.children]) if (!old.has(node.dataset.id)) node.remove();
  for (const item of items) {
    if (old.has(item.id)) continue;
    const card = el('section', 'approval'), name = NAME[item.provider] || item.provider;
    card.dataset.id = item.id;
    const heading = item.tool === 'panel_open' ? tr('{0} 请求在右侧打开网页', name) : item.tool === 'panel_look' ? tr('{0} 请求查看右侧网页', name) : item.tool === 'panel_click' ? tr('{0} 请求点击右侧网页中的内容', name) : item.tool === 'panel_type' ? tr('{0} 请求在右侧网页中输入内容', name) : item.command != null ? tr('{0} 请求运行命令', name)
      : item.diff || /Write|Edit|fileChange/.test(item.tool) ? tr('{0} 请求修改 {1}', name, item.title) : tr('{0} 请求使用 {1}', name, item.title);
    card.append(el('strong', '', heading), el('small', '', item.cwd));
    if (item.command != null) card.append(el('pre', '', item.command));
    if (item.diff) {
      const lines = el('pre');
      for (const [sign, line] of diffLines(item.diff.before, item.diff.after)) lines.append(el('span', sign === '+' ? 'added' : sign === '-' ? 'removed' : '', sign + ' ' + line));
      card.append(lines);
    }
    const extra = el('details');
    extra.open = !item.diff && item.command == null;
    extra.append(el('summary', '', tr('完整参数')), el('pre', '', item.detail));
    const actions = el('div', 'approval-actions');
    card.append(extra, actions);
    for (const [choice, label] of [['allow', tr('仅允许本次')], ['allow-session', tr('本次会话允许')], ['deny', tr('拒绝')]]) {
      if (S.level && choice === 'allow-session') continue;
      const b = el('button', 'pill', label);
      b.type = 'button';
      b.onclick = async () => {
        for (const x of card.querySelectorAll('button')) x.disabled = true;
        try { await api('/api/approvals/' + item.id + '/resolve', { choice }, 'POST') }
        catch (e) { notify(e.message); for (const x of card.querySelectorAll('button')) x.disabled = false }
        syncApprovals();
      };
      actions.append(b);
    }
    box.append(card);
  }
}
async function syncApprovals() {
  const version = ++approvalVersion;
  try {
    const data = await api('/api/approvals');
    if (version === approvalVersion) { approvals = data.items; renderApprovals() }
  } catch { if (version === approvalVersion) { approvals = []; renderApprovals() } }
}
function renderRunControls() {
  renderPermission();
  const oldWarning = $('elsewhere');
  const active = !S.newChat && S.run?.active;
  const warn = active?.elsewhere && active.status !== 'finishing' && dismissedRun !== active.runId;
  if (!warn || oldWarning?.dataset.run !== active.runId) oldWarning?.remove();
  if (warn && !oldWarning?.isConnected) {
    const warning = el('div', 'desktop-warning', tr('此会话同时在 Claude 桌面版运行中，两边记录不同步，建议只保留一处。'));
    warning.id = 'elsewhere'; warning.dataset.run = active.runId; warning.setAttribute('role', 'alert');
    const stopHere = el('button', '', tr('停止这边')), close = el('button', '', '×');
    stopHere.type = close.type = 'button';
    stopHere.onclick = stopRun;
    close.setAttribute('aria-label', tr('关闭'));
    close.onclick = () => { dismissedRun = active.runId; warning.remove() };
    warning.append(stopHere, close);
    $('compose').before(warning);
  }
  const run = !S.newChat && S.run?.active || null, act = run?.status === 'finishing' && !run.queued?.length ? null : run, stop = $('stop'), mode = $('mode'), qbox = $('queued');
  stop.hidden = !act && !reviewBusy(S.run?.review); mode.hidden = !act;
  if (!act) { stop.disabled = false; stop.textContent = tr('停止') }
  if (act) {
    const stopping = act.status === 'stopping';
    stop.disabled = stopping; stop.textContent = stopping ? tr('正在停止…') : tr('停止');
    const running = act.provider || S.thread?.provider, isGem = running === 'antigravity', kind = running + '-' + settings.busyMode;
    if (mode.dataset.kind !== kind) {
      mode.dataset.kind = kind; mode.replaceChildren();
      for (const [v, t] of isGem ? [['queue', tr('排队')], ['interrupt', tr('打断')]] : [['steer', tr('中途补充')], ['queue', tr('排队')], ['interrupt', tr('打断')]]) {
        const o = el('option', '', t); o.value = v; mode.append(o);
      }
      mode.value = isGem && settings.busyMode === 'steer' ? 'queue' : settings.busyMode;
    }
  } else delete mode.dataset.kind;
  renderSwitch(); renderQuiet();
  const q = act?.queued || [];
  const line = JSON.stringify([act?.runId, q.map(i => [i.id, i.text, i.editable, taking.has(i.id)])]);
  if (qbox.dataset.sig === line) return; // 没变就别重建，干活时刷新很密，正要点的按钮会被换掉
  qbox.dataset.sig = line;
  qbox.hidden = !q.length; qbox.replaceChildren();
  if (q.length) {
    qbox.append(el('b', '', tr('排队中（{0} 条）：', q.length)));
    for (const item of q) {
      const line = el('div', 'queue-line');
      line.append(el('span', '', item.text));
      if (item.editable) for (const [icon, label] of [['edit', tr('编辑')], ['trash', tr('删除')]]) {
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
  renderPermission(); renderApprovals();
  const show = S.newChat || !!S.thread;
  $('members').hidden = !S.thread?.grp;
  $('mentions').hidden = true;
  $('foot').hidden = !show;
  if (!show) { $('members').hidden = true; return }
  const look = S.level === 'view', blocked = look || !S.newChat && S.run && S.run.canSend === false;
  $('carry-decisions').hidden = !S.thread || blocked;
  decisions.renderCarry(draftKey());
  $('compose').hidden = blocked; $('nosend').hidden = !blocked;
  if (blocked) $('nosend').textContent = look ? tr('此设备仅支持查看。') : ts(S.run.reason) || tr('此会话无法继续发送消息。');
  renderRunControls(); autoGrow(); // 藏着的时候量不出高度，露出来再量一次
}
function otherDraft(key) {
  // 等回信时别的窗口可能给同一会话写了新稿：接在后面，别盖掉
  const raw = readLocal('draft:' + key);
  let theirs = '';
  if (raw && raw !== (written.get(key) || '')) {
    try { theirs = clean(key, JSON.parse(raw))?.text || '' } catch { }
    written.set(key, raw);
  }
  const own = draftKey() === key ? $('input').value : S.drafts.get(key)?.text;
  return theirs !== own ? theirs : '';
}
// 发送失败：把话还给输入框（期间新打的字也留着），原因显示出来
function giveBack(key, text, msg) {
  text = [text, otherDraft(key)].filter(Boolean).join('\n');
  if (draftKey() === key) {
    const cur = $('input').value;
    $('input').value = mergeDraft({ text: cur }, text).text; autoGrow(); saveDraft(); renderSuggestion();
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
      putBack(key, text);
      if (!S.drafts.has(key)) S.drafts.set(key, {});
      const draft = S.drafts.get(key), pics = draft.pics ||= [];
      pics.push(...attachments.map(id => ({ id }))); // 超了也先留着，用户自己挑着删，别悄悄丢
      if (key === draftKey()) showPics(pics);
      if (pics.length > 6) notify(tr('一次最多发送 6 张图片，请先移除多余图片。'));
      else if (key !== draftKey()) notify(tr('已放回原会话的草稿。'));
    };
    if (edit) restore();
    else notify(tr('已删除'), { label: tr('撤销'), action: restore, ms: 8000 });
  } catch (e) { notify(e.status === 409 ? tr('该消息正在发送中') : e.message) }
  finally {
    taking.delete(id);
    if (key === S.cur) { renderRunControls(); loadRun(key, S.token) }
  }
}
function putBack(key, text) {
  text = [otherDraft(key), text].filter(Boolean).join('\n\n');
  if (draftKey() === key) { $('input').value = [$('input').value, text].filter(Boolean).join('\n\n'); saveDraft(); autoGrow(); renderSuggestion(); $('input').focus() }
  else { const d = S.drafts.get(key) || {}; d.text = [d.text, text].filter(Boolean).join('\n\n'); S.drafts.set(key, d); remember(key) }
}
const dropPending = p => { S.pending = S.pending.filter(x => x !== p); renderPending() };
// 新会话要等命令行启动才有编号：先切到对话区，画上这句话
function showCreating() {
  $('newbox').hidden = true; $('stage').hidden = false;
  clearNext();
  view = newView(); mount(); liveEl.replaceChildren(); lv = { run: null, cache: new Map() }; shownUsers = new Map();
}
async function send(e, card) {
  if (S.thread?.tree?.gone) { e.preventDefault(); return }
  e.preventDefault();
  const key = draftKey();
  if (!key || S.inflight.has(key)) return;
  const text = card ? card.line.value.trim() : $('input').value;
  const pics = card?.draft.pics || S.drafts.get(key)?.pics || [];
  if (pics.some(p => p.error)) return setErr(tr('请先移除上传失败的图片。'));
  if (pics.some(p => !p.id)) {
    setErr(tr('图片上传完成后自动发送。'));
    await Promise.all(pics.map(p => p.ready));
    if (key === draftKey()) setErr('');
    if (card) {
      if (card.line.isConnected && canShowNext() && card.line.value.trim() === text) card.line.form.requestSubmit();
    } else if (key === draftKey() && text === $('input').value && pics === S.drafts.get(key)?.pics) return send(e);
    return;
  }
  if (!text.trim() && !pics.length) return;
  const images = pics.map(p => p.id);
  setErr('');
  if (lostRole()) { choose(currentWho()); return setErr(tr('所选角色已被删除，请确认当前回复的 AI 后重新发送。')) }
  const { provider, role } = target(selected());
  if (!S.options) return setErr(S.optErr || tr('正在检查可用的 AI，请稍等。'));
  const grp = structuredClone(groupInfo());
  if (grp && (grp.members.length < 2 || !grp.members.includes(grp.host))) return setErr(tr('群聊至少选两家，并从中选主持人。'));
  const providers = comparing() && compare.choices();
  if (needsRead(role) && !canRead(provider)) return setErr(tr('这家不支持只读，请换一家。'));
  if (providers && providers.length < 2) return setErr(tr('请至少选择两家进行对比。'));
  if (!providers && !grp && !providerInfo(provider)?.ok) return setErr(tr('请先选择一个可用的 AI。'));
  if ((S.run?.active || reviewBusy(S.run?.review)) && pendingSwitch()) return setErr(tr('请等本轮完成后再切换。'));
  const model = $('model').value || undefined;
  const effort = !$('effort').hidden && $('effort').value ? $('effort').value : undefined;
  const original = S.drafts.get(key);
  const sent = { ...original, text, group: grp };
  const picked = sent.picked;
  const choice = grp ? {} : model === 'auto' ? { auto: true } : { model, effort };
  const isNew = S.newChat, targetId = S.cur, token = S.token;
  const permission = S.level === 'chat' ? 'read' : selectedMode();
  const tree = isNew && !providers && treeProbe?.ok && $('tree-on').checked;
  const cwd = isNew ? $('cwd').value.trim() : '';
  if (isNew && !cwd) { setErr(tr('请先选择一个文件夹。')); $('folder-pop').showPopover({ source: $('folder-btn') }); $('cwd').focus(); return }
  if (!isNew && (!targetId || !S.thread)) return;
  const plain = /^\/(compact|context|usage|cost|recap)\s*$/.test(text); // 这几个命令不是在跟它说话：决定留着下一句带，也不算回答了它的问题
  const decisionIds = providers || plain ? [] : decisions.getCarried(key);
  const pendingAsk = !isNew && !plain ? decisions.checkPendingAsk(S.items) : null;
  const mode = !isNew && !$('mode').hidden && $('mode').value ? $('mode').value : undefined;
  const goal = !card && !providers && !grp && wantGoal();
  goalKeys.delete(key);
  // 先上屏：画上这句、清空输入框、显示「正在启动…」，不等后台（它要等命令行起来才回）
  const p = { id: 'p' + ++pendId, key, text: text || '[图片]', ord: S.items.at(-1)?.ord ?? 0, base: shownUsers.get((text || '[图片]').trim()) || 0 };
  const sendKey = 'sending:' + key + ':' + WIN + '#' + ++sendCount;
  if (!card) {
    flushDrafts();
    const sending = JSON.stringify({ ...clean(key, sent), text, savedAt: Date.now() });
    storeLocal(sendKey, sending);
    if (disk.get(key) && readLocal('draft:' + key) === disk.get(key) && readLocal(sendKey) === sending) {
      removeLocal('draft:' + key);
      disk.delete(key); written.delete(key);
    }
  }
  S.inflight.add(key); S.pending.push(p);
  $('mentions').hidden = true;
  if (!card) {
    $('input').value = ''; autoGrow();
    const d0 = S.drafts.get(key); if (d0) { d0.text = ''; d0.pics = [] }
    showPics();
  }
  if (isNew) showCreating();
  renderSwitch(); renderPending();
  $('msgs').scrollTop = $('msgs').scrollHeight;
  let failed = null, confirmed = false;
  try {
    const changes = grp ? {} : { provider, role }; // 每次都写明：别的窗口可能已经换过人
    const carried = { ...decisionIds.length && { decisions: decisionIds }, ...goal && { goal: true } };
    const res = providers ? await api('/api/compares', { providers, cwd, text, images }, 'POST')
      : await withForce(force => isNew ? api('/api/chats', { ...(grp ? { grp } : changes), permission, ...(tree && { tree: true }), cwd, text, images, ...carried, ...choice, ...(force && { force: true }) }, 'POST')
      : api(`/api/threads/${targetId}/send`, { text, images, ...changes, ...carried, ...choice, ...(mode && { mode }), ...(sent.standIn && { standIn: true }), ...(sent.stay && { standIn: false }), ...(force && { force: true }) }, 'POST'), words => putBack(key, words.join('\n\n')));
    if (res != null) {
      confirmed = true;
      if (decisionIds.length) decisions.clearCarried(key);
      if (pendingAsk && text.trim()) {
        decisions.hint({ key: 'ask:' + pendingAsk.id, summary: text.trim(), text: text.trim(), threadId: targetId, itemId: pendingAsk.id, provider: S.thread?.provider });
      }
      if (isNew) {
        draftPermission = undefined;
        storeLocal('cwd', cwd);
        if (S.newCwd.trim() === cwd) { S.newCwd = cwd; S.cwdPicked = false }
        if (!grp && !providers && S.options) S.options.folders = usedFolder(S.options.folders || [], cwd, provider, Date.now());
      }
      const draft = S.drafts.get(key);
      // 打字只改原对象，重新选择 AI 或模型时会换成新对象。
      const sameGroup = !isNew || !grp || grp.host === S.newGroup?.host && grp.members.join() === S.newGroup?.members.join();
      if (card) nextDrafts.delete(card.key);
      else if (draft) S.drafts.set(key, afterSend(draft, sent, isNew, draft === original && sameGroup));
      if (!card) { finishDraft(key); removeLocal(sendKey) }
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
    else failed = { code: err?.error, given: err?.given, unsent: err?.unsent, message: err?.message || tr('发送失败。') };
  }
  S.inflight.delete(key);
  if (failed) {
    if (goal && !failed.given) goalKeys.add(key);
    dropPending(p);
    if (card && !failed.given) {
      renderSwitch();
      if (draftKey() === key) { setErr(failed.message || ''); renderNext() }
      return;
    }
    if (card) nextDrafts.delete(card.key);
    if (!failed.given && pics.length) {
      const d = S.drafts.get(key) || {};
      d.pics = pics.concat(d.pics || []);
      S.drafts.set(key, d); remember(key);
      if (draftKey() === key) showPics(d.pics);
    }
    const returned = [...(failed.given ? [] : [text]), ...(failed.unsent || [])].join('\n\n');
    giveBack(key, returned, failed.message);
    if (failed.code === 'folder_busy' && isNew && !providers && token === S.token && treeProbe?.ok) {
      const retry = el('button', '', tr('在独立副本中运行'));
      retry.type = 'button';
      retry.onclick = () => {
        if (S.token !== token || comparing() || !treeProbe?.ok || $('cwd').value.trim() !== cwd || $('input').value !== text) return;
        $('tree-on').checked = true;
        $('tree-on').onchange();
        $('compose').requestSubmit();
      };
      $('err').append(retry);
    }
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
  node.textContent = tr('正在加载摘要…');
  try {
    const { text, version: stamp, native, reason } = await api('/api/threads/' + (source?.id || S.cur) + '/card?' + query);
    if (version !== cardVersion) return;
    if (source && source === branch) {
      source.version = stamp;
      $('branch-info').textContent = native ? tr('将完整保留截至此处的对话内容。')
        : reason === 'boundary' ? tr('此处仅能携带摘要。如需完整保留内容，请在一轮回复的末尾新建分支会话。')
        : reason === 'busy' ? tr('原会话尚未回复完成，本次仅能携带摘要。')
        : reason === 'source' ? tr('原会话过长、已压缩或尚未加载完成，本次仅能携带摘要。') : tr('将携带一份对话摘要。');
      $('create').disabled = false;
    }
    if (native) return node.textContent = tr('完整保留对话内容，无需摘要。本地文件保持现状，不会回退到当时状态。');
    node.textContent = text || tr('没有需要附带的内容。');
  } catch (e) {
    if (version === cardVersion && source && source === branch) $('branch-info').textContent = e.message;
    if (version === cardVersion) node.textContent = e.message || tr('加载摘要失败。');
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
  if ($('create').disabled) { $('preview-text').textContent = tr('请先选择一个可用的 AI。'); return }
  ++cardVersion;
  if (branch && target(sel.value).provider === 'claude') {
    branch.version = null;
    $('create').disabled = true;
    $('branch-info').textContent = tr('正在加载摘要…');
  } else if (branch) {
    branch.version = undefined;
    $('branch-info').textContent = '';
  }
  if (branch && ($('preview').open || target(sel.value).provider === 'claude')) showCard($('preview-text'), target(sel.value).provider, branch);
}
const unsent = new Map(); // 写了没发就关掉的，下次打开还在
function startBranch(upto, carry = false, edited) {
  $('branch-title').textContent = edited == null ? tr('新建分支会话') : tr('编辑并重发');
  $('edit-note').hidden = edited == null;
  if (!S.thread) return;
  branch = { id: S.cur, upto: upto ?? (S.newer ? undefined : S.items.at(-1)?.id), carry, text: edited ?? (carry ? $('input').value : '') };
  branch.pics = carry ? [...(S.drafts.get(S.cur)?.pics || [])] : [];
  showPics(branch.pics, $('branch-pics'));
  const sel = $('branch-who');
  fillWho(sel, carry ? selected() : currentWho());
  if (!carry && sel.selectedOptions[0]?.disabled && shown().includes(target(sel.value).provider)) sel.value = 'p:' + S.options?.providers?.find(p => p.ok)?.id;
  $('first').value = !carry && unsent.get(S.cur + '|' + branch.upto) || branch.text;
  $('branch-error').textContent = '';
  $('preview').open = false;
  previewBranch();
  $('branch').showModal();
  $('first').focus();
}
$('another').onclick = () => startBranch();
$('switch-branch').onclick = () => startBranch(undefined, true);
$('cancel-branch').onclick = () => $('branch').close();
$('branch').onclose = () => {
  if (!branch || branch.carry) return;
  const key = branch.id + '|' + branch.upto, text = $('first').value;
  if (branch.sent || text === branch.text) unsent.delete(key); else unsent.set(key, text);
};
$('branch-who').onchange = $('preview').ontoggle = previewBranch;
$('branch').oncancel = e => { if (branch?.saving) e.preventDefault() };
$('branch-form').onsubmit = async e => {
  e.preventDefault();
  const source = branch, sel = $('branch-who'), text = $('first').value, token = S.token;
  if (source.saving || source.version === null || !sel.value || sel.selectedOptions[0].disabled) return;
  if (source.pics.some(p => p.error)) return $('branch-error').textContent = tr('请先移除上传失败的图片。');
  if (source.pics.some(p => !p.id)) {
    $('branch-error').textContent = tr('图片上传完成后自动发送。');
    await Promise.all(source.pics.map(p => p.ready));
    if (branch === source && $('branch').open) $('branch-form').requestSubmit();
    return;
  }
  if (!text.trim() && !source.pics.length) {
    $('branch-error').textContent = tr('请先输入首条消息。');
    $('first').focus();
    return;
  }
  const { provider, role } = target(sel.value);
  if (needsRead(role) && !canRead(provider)) {
    $('branch-error').textContent = tr('这家不支持只读，请换一家。');
    return;
  }
  const body = { provider, text, images: source.pics.map(p => p.id), upto: source.upto, version: source.version };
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
  $('create').textContent = tr('正在创建…'); // 自动选模型时要等十来秒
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
      if (S.cur === source.id) showPics(draft?.pics);
      if (S.cur === source.id && same && $('input').value === source.text) {
        $('input').value = '';
        renderModels(); renderSuggestion();
      }
    }
    source.sent = true;
    setRunning(res.threadId, true); lazyThreads();
    if (token === S.token && branch === source) { $('branch').close(); open(res.threadId) }
  } catch (err) {
    if (err.unsent?.length) $('first').value += '\n\n' + err.unsent.join('\n\n');
    $('branch-error').textContent = err.message || tr('新建分支会话失败，请重试。');
  } finally {
    source.saving = sel.disabled = $('first').disabled = $('create').disabled = $('cancel-branch').disabled = false;
    $('create').textContent = tr('创建并打开');
  }
};
async function stopRun() {
  const id = S.cur, token = S.token; if (!id) return;
  setErr(''); $('stop').disabled = true; $('stop').textContent = tr('正在停止…');
  try {
    await api(`/api/threads/${id}/stop`, {}, 'POST');
    if (token === S.token && S.cur === id) loadRun(id, token);
  } catch (e) {
    if (token === S.token && S.cur === id) { setErr(e.message || tr('停止失败。')); renderRunControls() }
  }
}
async function undoRun(runId, btn) {
  const id = S.cur, token = S.token, label = btn.textContent;
  setErr(''); btn.disabled = true; if (!btn.querySelector('svg')) btn.textContent = tr('正在撤回…');
  try {
    const res = await withForce(force => api(`/api/runs/${runId}/undo`, force ? { force: true } : {}, 'POST'));
    if (res == null) { btn.disabled = false; if (!btn.querySelector('svg')) btn.textContent = label; return }
    if (token === S.token && S.cur === id) await loadRun(id, token);
    if (res.kept?.length && token === S.token) setErr(tr('已撤回。以下 {0} 个文件未删除（属于忽略文件或原本已存在）：{1}{2}', res.kept.length, res.kept.slice(0, 5).join(sep.list), res.kept.length > 5 ? tr(' 等') : ''));
  } catch (e) {
    btn.disabled = false; if (!btn.querySelector('svg')) btn.textContent = label;
    if (token === S.token) setErr(e.message || tr('撤回失败。'));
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
    decisions.hint({ key: 'compare:' + compareId + ':' + provider, summary: tr('已选择 {0}：{1}', NAME[provider], pickText), text: pickText, threadId, provider });
  } });
$('back-compare').onclick = () => compare.show(S.run.compareId);
const usage = usagePage({ shown, $, el, api, NAME, PROVIDERS, readLocal, storeLocal, enter: () => enterFlows('usage', null) });
const decisions = decisionsFeature({ $, el, api, NAME, PROVIDERS, settings, enter: () => enterFlows('decisions', null),
  open, notify, noticeDelay, storeLocal, currentThread: () => S.thread, currentItems: () => S.items,
  currentProject, getFolders: () => S.options?.folders || [], isNewChat: () => S.newChat, isComparing: comparing, draftKey });
const board = boardPage({ shown, $, el, api, reconcile, NAME, PROVIDERS, settings, reading: quotaReading,
  enter: () => enterFlows('board', null), open, openCompare: id => compare.show(id), openSchedule: id => schedules.show(id),
  openUsage: () => usage.show(), notify, storeLocal, relativeTime, reloadInbox: () => lazyInbox(),
  startWith, enabled: availableMembers, recent: () => S.threads[0] });
const schedules = schedulesFeature({ shown, $, el, api, NAME, PROVIDERS, enter: () => enterFlows('schedules', null),
  open, notify, storeLocal, readLocal, currentProject, getOptions: () => S.options, loadOptions });
const memory = memoryPage({ $, el, api, NAME, markdown, enter: () => enterFlows('memory', null),
  notify, storeLocal, openSettings: () => openSettingsPage() });
function attachShot(blob) {
  const file = new File([blob], 'shot.png', { type: 'image/png' });
  attach({ clipboardData: { files: [file] }, preventDefault() {} });
  $('input').focus();
}
const panel = sidePanel({ attachShot, $, el, api, NAME, markdown, undoRun, readLocal, storeLocal,
  jump: async (id, ord) => {
    ord = Number(ord);
    if (!S.items.some(i => i.ord === ord)) await open(id, ord);
    if (S.cur !== id) return;
    const msgs = $('msgs');
    let hit = msgs.querySelector(`[data-ord="${ord}"]`);
    for (const group of msgs.querySelectorAll('details.act')) {
      const step = group.stepAt?.(ord);
      if (step) { hit = step; break }
    }
    if (!hit) return;
    msgs.querySelector('.hit')?.classList.remove('hit');
    hit.classList.add('hit');
    hit.scrollIntoView({ block: 'center' });
  },
  running: () => S.running.has(S.cur),
  title: () => cleanTitle(S.thread?.title || ''), folder: currentProject,
  sides: id => (S.threads || []).filter(t => t.side && t.parent?.id === id),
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
function leaveFlows(openingThread = false) {
  if (S.flowView === 'list') { flowScroll = $('flows').scrollTop; scopeMenu.hidePopover(); composingFlow = false }
  pageHead();
  if (!openingThread) panel.session(null);
  usage.leave();
  board.leave();
  decisions.leave();
  decisions.dismissFloat();
  schedules.leave();
  memory.leave();
  compare.leave();
  away?.close();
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
  clearNext(); renderSuggestion();
  document.body.classList.add('reading');
  finishName(false); actions.hidePopover();
  $('head').hidden = $('newbox').hidden = $('stage').hidden = $('foot').hidden = $('latest').hidden = true;
  if (view === 'compare' || view === 'away') { ++S.token; return true }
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
  if (from && list.length === 1 && list[0] === from) { box.append(whoTag(from), el('span', 'to', tr('拆分为多个并行子 Agent'))); return box }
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
flowQuery.placeholder = tr('搜索项目、标题或聊天内容');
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
  filter.type = 'search'; filter.placeholder = tr('查找项目'); filter.setAttribute('aria-label', tr('查找项目'));
  filter.hidden = projects.length < 8;
  function fill() {
    options.replaceChildren();
    for (const p of [{ project: null, name: tr('全部项目'), count: S.flows?.length || 0 }, ...projects]) {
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
  chatMatches = []; chatMore = false; chatStatus = term ? tr('正在搜索…') : '';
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
      chatStatus = tr('搜索聊天记录失败，请重试。');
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
    nodes.push(el('h2', '', label + sep.open + rows.length + (kind === 'chat' && chatMore ? '+' : '') + sep.close));
    for (const r of rows) {
      const b = el('button', 'flow-row'); b.type = 'button';
      if (kind === 'project') {
        b.append(r.name, el('span', 'flow-meta', tr('{0} 条', r.count)));
        b.onclick = () => chooseScope(r.project, true);
      } else if (kind === 'title') {
        b.append(el('div', 'flow-title', cleanTitle(r.title)), el('div', 'flow-meta', projectName(r.project) + ' · ' + time(r.updatedAt)));
        b.onclick = () => openFlow(r.threadId);
      } else {
        const meta = el('div', 'flow-meta'), snippet = el('div');
        meta.append(flowRoute(r.from, [r.to]), el('span', 'flow-stat', [r.hits > 1 && tr('共 {0} 处', r.hits), time(r.createdAt)].filter(Boolean).join(' · ')));
        for (const part of flowHighlights(r.snippet, term)) snippet.append(part.hit ? el('mark', '', part.text) : part.text);
        b.append(meta, snippet, el('div', 'flow-meta', (r.flowId === 'unlinked' ? ts(r.flowTitle) : cleanTitle(r.flowTitle)) + ' · ' + projectName(r.project)));
        b.onclick = () => r.childThreadId ? open(r.childThreadId, r.ord, r.flowId) : openFlow(r.flowId, r.stepId);
      }
      nodes.push(b);
    }
  }
  if (chatStatus) nodes.push(el('p', 'empty', chatStatus));
  else if (!sections.length) {
    nodes.push(el('p', 'empty', scope === null ? tr('无搜索结果') : tr('这个项目里未找到结果')));
    if (scope !== null) {
      const all = el('button', '', tr('搜索全部项目')); all.onclick = () => chooseScope(null); nodes.push(all);
    }
  }
  return nodes;
}
function renderFlows(msg) {
  const box = $('flows'), term = flowTerm(), nodes = [];
  if (!box.contains(flowBar)) box.replaceChildren(flowBar, flowRows);
  scopeButton.textContent = (scope === null ? tr('全部项目') : projectName(scope)) + ' ▾';
  scopeButton.title = scopeButton.textContent;
  const scoped = (S.flows || []).filter(f => scope === null || (f.project || '') === scope);
  if (msg) nodes.push(el('p', 'empty', msg));
  else if (term) nodes.push(...flowResults(term));
  else if (!scoped.length) nodes.push(el('p', 'empty', tr('暂无 AI 协作记录。')));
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
        const meta = el('div', 'flow-meta'), stat = el('span', 'flow-stat', [f.count != null && tr('{0} 次', f.count), time(f.updatedAt)].filter(Boolean).join(' · '));
        meta.append(flowRoute(f.provider, f.to), el('span', '', projectName(f.project)), stat);
        b.append(el('div', 'flow-title', f.threadId === 'unlinked' ? ts(f.title) : cleanTitle(f.title)), meta);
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
  document.title = tr('AI 协作 · GluB');
  // 离开这页时顶栏会清空，列表却留着，所以每次进来都要重挂标题
  const head = el('div', 'page-top'), back = el('button', 'mob-back', tr('会话'));
  back.type = 'button'; back.onclick = () => document.body.classList.remove('reading');
  head.append(back, el('h1', '', tr('AI 协作'))); pageHead(head);
  renderFlows(S.flows ? '' : tr('正在加载…'));
  $('flows').scrollTop = flowScroll; $('flows').focus({ preventScroll: true });
  try {
    const r = await api('/api/flows');
    if (token !== S.token || S.flowView !== 'list') return;
    S.flows = r.flows || [];
    renderFlows();
  } catch { if (token === S.token && S.flowView === 'list') renderFlows(tr('加载记录失败，请重试。')) }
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
  body.append(markdown(readable(stripReq(text))));
  const btn = el('button', 'f-more', open ? tr('收起') : tr('展开'));
  btn.type = 'button'; btn.hidden = !open; btn.setAttribute('aria-expanded', String(open));
  btn.onclick = () => {
    const was = S.flowExpanded.has(key);
    if (was) S.flowExpanded.delete(key); else S.flowExpanded.add(key);
    body.classList.toggle('f-clamp', was);
    btn.textContent = was ? tr('展开') : tr('收起');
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
  if (s.label) hd.append(el('span', 'f-label', ts(s.label)));
  if (s.status === 'running') hd.append(el('span', 'f-st f-run', tr('进行中')));
  else if (s.status === 'error') hd.append(el('span', 'f-st bad', tr('出错')));
  if (s.createdAt) hd.append(el('span', 'f-time', time(s.createdAt)));
  card.append(hd);
  if ((s.ask || '').trim()) card.append(qaBlock(keyBase + ':a', tr('问'), s.from, s.ask));
  if ((s.answer || '').trim()) card.append(qaBlock(keyBase + ':r', tr('答'), s.to, s.answer));
  if (s.jev) {
    const v = s.jev.verdict || 'none', j = el('div', 'flow-jev v-' + v);
    j.append(el('span', 'f-jev-dot'), el('b', 'f-jev-v', JEV[v] || 'Jev'));
    if (s.jev.text) j.append(' ', el('span', 'f-jev-tx', s.jev.text));
    card.append(j);
  }
  if (s.childThreadId) {
    const b = el('button', 'f-open', tr('查看完整对话')); b.type = 'button';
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
  const box = $('flows'), id = S.flowId, f = S.flow, top = el('div', 'page-top'), back = el('button', 'ico', tr('返回'));
  back.type = 'button'; back.dataset.icon = 'back'; back.title = tr('返回'); back.onclick = openFlows;
  top.append(back, el('h1', '', id === 'unlinked' ? tr('未知委派方') : f ? cleanTitle(f.title) : tr('AI 协作'))); pageHead(top);
  if (id && id !== 'unlinked') {
    const ob = el('button', '', tr('打开原对话')); ob.type = 'button';
    ob.onclick = () => open(id, null, S.flow?.steps?.length ? id : null);
    top.append(ob);
  }
  const nodes = [];
  if (msg) nodes.push(el('p', 'empty', msg));
  else if (!f?.steps?.length) nodes.push(el('p', 'empty', tr('这个会话没有委派过任务。')));
  else {
    document.title = tr('{0} · GluB', ts(f.title) || tr('AI 协作'));
    const tree = el('div', 'flow-tree'), root = el('div', 'flow-root'), tx = el('div', 'f-root-tx');
    root.append(el('span', 'f-dot f-origin' + (f.provider ? ' p-' + f.provider : '')));
    if (f.provider && id !== 'unlinked') tx.append(tr('你'), ' → ', el('b', 'p-' + f.provider, NAME[f.provider] || f.provider), sep.colon, cleanTitle(f.title));
    else tx.append(ts(f.title));
    root.append(tx);
    // 最近的在最上面，一路往下是更早的，最底下是发起的那句
    const skip = hiddenSteps(f.steps.length, S.flowExpanded.has('all'));
    f.steps.slice(skip).map((s, i) => stepNode(s, String(i + skip))).reverse().forEach(n => tree.append(n));
    if (skip) {
      const more = el('button', 'flow-older', tr('更早还有 {0} 步', skip)); more.type = 'button';
      more.onclick = () => { S.flowExpanded.add('all'); renderFlow() };
      tree.append(more);
    }
    tree.append(root);
    nodes.push(tree);
  }
  box.replaceChildren(...nodes);
  checkClamps();
}
let flowSeq = 0, appliedFlow = 0; // 旧响应不能覆盖已显示的新进度
async function openFlow(id, stepId = null) {
  const previous = S.flowId;
  if (!enterFlows('detail', id)) return;
  const token = ++S.token, seq = ++flowSeq;
  if (previous !== id) S.flowExpanded.clear();
  if (stepId) {
    S.flowExpanded.add('all'); S.flowExpanded.add(stepId + ':a'); S.flowExpanded.add(stepId + ':r');
  }
  document.title = tr('AI 协作 · GluB');
  renderFlow(tr('正在加载…'));
  $('flows').scrollTop = 0; $('flows').focus({ preventScroll: true });
  try {
    const r = await api('/api/flows/' + encodeURIComponent(id));
    if (token !== S.token || S.flowId !== id || seq < appliedFlow) return;
    appliedFlow = seq;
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
    if (token === S.token && S.flowId === id && seq >= appliedFlow) renderFlow(e.status === 404 ? tr('这个会话没有委派过任务。') : tr('加载此流程失败，请点击重试。'));
  }
}
async function refreshFlow() {
  const id = S.flowId, token = S.token;
  if (!id || S.flowView !== 'detail') return;
  const seq = ++flowSeq;
  try {
    const r = await api('/api/flows/' + encodeURIComponent(id));
    if (token !== S.token || S.flowId !== id || seq < appliedFlow) return;
    appliedFlow = seq;
    const y = $('flows').scrollTop;
    S.flow = r; renderFlow();
    $('flows').scrollTop = y;
  } catch (e) {
    if (e.status === 404 && token === S.token && S.flowId === id && seq >= appliedFlow) { appliedFlow = seq; S.flow = null; renderFlow(tr('这个会话没有委派过任务。')) }
  }
}

/* ---- 状态和额度 ---- */
async function renderStatus() {
  try {
    const [s, q] = await Promise.all([api('/api/state'), api('/api/quotas')]); S.scanning = s.scanning; if (S.level !== s.level) { S.level = s.level; renderComposer() } if (setProjectNames(s.projectNames) && S.threads) { renderList(); if (S.thread?.project) $('meta').textContent = projectName(S.thread.project) } const f = $('status'); f.replaceChildren();
    const line = (a, b, bad) => { const d = el('div', bad ? 'bad' : ''); d.append(el('span', '', a), el('span', '', b)); f.append(d) };
    if (s.scanning) line(tr('正在读取会话'), `${s.filesDone} / ${s.filesTotal}`);
    if (s.stuck) line(s.stuck === 'retry' ? tr('读取会话失败，正在重试') : tr('会话读取已停止，重启 GluB 可恢复'), '', true);
    const errors = s.sources.reduce((n, x) => n + (x.errors || 0), 0), unknown = s.sources.reduce((n, x) => n + (x.unknown || 0), 0);
    if (errors) line(tr('读取出错'), tr('{0} 处', errors), true); if (unknown) line(tr('无法识别的记录'), tr('{0} 条', unknown), true);
    setMembers(q.members, q.agents); S.quotas = q.quotas; S.meters = q.meters; S.resetCards = q.resetCards; refreshQuota(); board.setQuotas(S.quotas);
    f.hidden = !f.children.length; // 平时不占地方
  } catch { $('status').hidden = false; $('status').textContent = tr('后台服务无响应，请确认后台正在运行。') }
}

/* ---- 事件 ---- */
const loadArt = later(() => api('/api/art').then(r => setArt(r.art), () => { }), 300);
loadArt();
const lazyThreads = later(loadThreads, 800), lazyRefresh = later(refresh, 250), lazyStatus = later(renderStatus, 500), lazyGoal = later(() => S.run?.goal && loadRun(S.cur, S.token), 1000);
let resuming = null;
function connect() {
  const es = desktop.stream();
  let connected = false;
  es.addEventListener('backup', e => {
    try {
      flushDrafts();
      backupDrafts(localStorage, JSON.parse(e.data));
    } catch { }
  });
  es.addEventListener('restored', e => {
    try {
      if (!restoreDrafts(localStorage, JSON.parse(e.data))) return;
      restoringDrafts = true;
      location.reload();
    } catch { }
  });
  es.addEventListener('panel', e => panel.assist(JSON.parse(e.data)));
  es.addEventListener('approvals', syncApprovals);
  es.addEventListener('open', syncApprovals);
  es.addEventListener('agents', () => {
    refreshAgents(); loadArt();
    Promise.resolve(optReq).then(() => loadOptions(true));
  });
  es.addEventListener('compare', e => { const { id, ended } = JSON.parse(e.data); compare.schedule(); board.schedule(); lazyThreads(); lazyInbox(); if (ended) notifyEnd(id) });
  if (devices) es.addEventListener('devices', e => devices.update(JSON.parse(e.data)));
  if (updates) es.addEventListener('update', e => updates.update(JSON.parse(e.data)));
  if (machines) es.addEventListener('hosts', e => machines.update(JSON.parse(e.data)));
  if (away) es.addEventListener('away', e => away.changed(JSON.parse(e.data).id));
  es.addEventListener('decisions', () => decisions.onUpdate());
  es.addEventListener('memory', () => memory.onUpdate());
  es.addEventListener('schedules', () => { schedules.onUpdate(); board.schedule(); lazyInbox(); lazyThreads() });
  es.addEventListener('thread.updated', e => { lazyThreads(); board.schedule(); const id = JSON.parse(e.data).threadId; if (resuming?.id === id) resuming.changed = true; if (id === S.cur) { lazyRefresh(); if (S.run?.goal) lazyGoal() } if (S.flowId) scheduleFlowRefresh() });
  es.addEventListener('progress', () => { lazyStatus(); lazyThreads(); board.schedule() });
  es.addEventListener('resync', () => { updates?.refresh(); machines?.refresh(); away?.refresh(); devices?.refresh(); compare.schedule(); board.schedule(); schedules.onUpdate(); reloadItems(); reloadSettings(); lazyThreads(); lazyStatus(); if (S.cur) loadRun(S.cur, S.token); if (S.flowId) scheduleFlowRefresh() });
  es.addEventListener('settings', reloadSettings);
  es.addEventListener('lanes', () => {
    board.lanesChanged(); lazyThreads();
    if (S.thread?.tree) refresh().catch(() => {});
  });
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
    if (active) todo.markRunning(threadId);
    latest(active && active.live.some((b, i) => b.text !== was?.live[i]?.text));
    renderRunControls(); scheduleLive();
    if (!active) { renderRunFoot(); refresh().catch(() => { }) } // 记录一到就换上，不等 250ms
    else renderNext();
  });
  // 增量：给 live[i].text 从 at 处接上 text；对不上就重取整份
  let resyncing = null;
  es.addEventListener('delta', e => {
    const d = JSON.parse(e.data);
    if (compare.id) compare.delta(d);
    if (d.threadId !== S.cur || S.newChat) return;
    const act = S.run?.active, b = act?.live?.[d.i];
    if (act && act.runId === d.runId && b && b.text.length === d.at) {
      b.text += d.text;
      scheduleLive({ index: d.i, block: b, provider: act.provider || S.thread?.provider || '' });
      return;
    }
    const token = S.token;
    if (resyncing === token) return;
    resyncing = token;
    loadRun(S.cur, token).finally(() => { if (resyncing === token) resyncing = null });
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
    if (connected) lazyThreads();
    connected = true;
    machines?.refresh(); away?.refresh(); devices?.refresh(); compare.schedule(); board.schedule(); schedules.onUpdate(); syncInbox(); reloadSettings(); if (S.cur) loadRun(S.cur, S.token);
  });
  es.addEventListener('run', e => {
    lazyInbox();
    board.schedule();
    if (S.flowId) scheduleFlowRefresh();
    const { threadId, ended, quiet } = JSON.parse(e.data);
    if (compare.id) compare.schedule(threadId);
    if (ended || quiet) notifyEnd(ended || quiet);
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
  } catch (e) { notify(['local_only', 'device_level'].includes(e.error) ? e.message : tr('保存失败，请重试。')) }
}

const syncContext = bindContext({ api, el, tr, tool: steps.toolUse, squeeze: {
  ready() {
    const t = S.thread, who = target(selected()).provider;
    if (!t || S.newChat || S.level === 'view' || !S.run?.canSend || groupInfo() || t.tree?.gone || t.provider !== who || !['claude', 'codex'].includes(who)) return;
    return !S.run.active && !reviewBusy(S.run.review) && !S.inflight.has(draftKey());
  },
  run: () => send(new Event('submit'), { key: draftKey(), line: { value: '/compact' }, draft: { pics: [] } })
} });


$('tags').onclick = () => {
  const draft = [...S.thread.tags], input = $('tag-input'), dialog = $('editor');
  const save = $('save-tags');
  save.disabled = false;
  function draw() {
    $('chips').replaceChildren();
    for (const tag of draft) {
      const b = el('button', '', tag + ' ×');
      b.setAttribute('aria-label', tr('删除标签 {0}', tag));
      b.onclick = () => { draft.splice(draft.indexOf(tag), 1); draw(); input.focus() };
      $('chips').append(b);
    }
  }
  function add() {
    const tag = input.value.trim();
    input.focus();
    if (tag && !draft.includes(tag)) {
      if (draft.length >= 8 || [...tag].length > 20) {
        input.setCustomValidity(tr('最多 8 个标签，每个最多 20 字。'));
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
      $('download-status').textContent = tr('正在导出…');
      try {
        const response = await fetch(`/api/threads/${id}/export?format=${format}`, {
          headers: { 'x-ai-hub': '1' }, signal: controller.signal
        });
        if (!response.ok) throw Error();
        const blob = await response.blob();
        if (controller.signal.aborted || token !== S.token || !dialog.open || $(format).onclick !== download) return;
        const link = el('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename(title || tr('会话'), format);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        dialog.close();
      } catch {
        if (controller.signal.aborted || token !== S.token || $(format).onclick !== download) return;
        $('download-status').textContent = tr('导出失败，再试一次。');
        $('md').disabled = $('json').disabled = false;
      }
    };
  }
  dialog.showModal();
};

document.addEventListener('keydown', e => {
  if (e.target.closest?.('.panel-terminal')) return panel.keydown(e);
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
  if (desktop.only && (e.ctrlKey || e.metaKey) && !e.altKey && (e.shiftKey ? /^o$/i : /^[kb]$/i).test(e.key)) { // 搜索、左栏、新会话是主窗口的事
    e.preventDefault();
    if (window.parent !== window) { window.parent.focus(); window.parent.document.dispatchEvent(new window.parent.KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true })) }
    return;
  }
  if (e.repeat && (e.altKey || !/^Arrow(Up|Down)$/.test(e.key))) return; // 只有在列表里走可以按住
  const input = $('input'), stop = $('stop'), focus = document.activeElement;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (key === '`' || e.code === 'Backquote') && (desktop.panelOnly || S.thread && !desktop.embedded && !$('head').hidden)) {
    e.preventDefault(); if (!e.repeat) panel.terminal(); return;
  }
  if (mod && !e.altKey && !e.shiftKey && key === 'enter' && canTriggerNextPrimary(focus)) {
    e.preventDefault();
    if (!e.repeat) nextPrimary.click();
    return;
  }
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
      dialog: false, popup: !$('mentions').hidden || !!document.querySelector(':popover-open,.q-pop:not([hidden])'),
      otherInput: focus !== input && (focus.matches('input,textarea,select') || focus.isContentEditable),
      text: input.value, pictures: S.drafts.get(draftKey())?.pics?.length,
      visible: stop.getClientRects().length > 0, disabled: stop.disabled
    })) { e.preventDefault(); stop.click() }
    else if (focus === input && currentSuggestion() && !document.querySelector(':popover-open,.q-pop:not([hidden])') && $('mentions').hidden) {
      e.preventDefault(); skippedSuggestions.add(S.run.runs?.[0]?.id); renderSuggestion();
    }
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
  const b = $('side-toggle'), text = railed() ? tr('展开侧栏') : tr('收起侧栏');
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
  if (document.body.classList.contains('side-over') && e.target.closest('.row,#nav button,#newchat,#pal-btn,#settings-btn,#health-link,#busy-go') && !picked.size && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.target.closest('.row-more,.kids-toggle')) showSide(false);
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
    hint.replaceChildren(id === 'pal-btn' ? tr('查找会话、搜索内容、执行命令') : b.getAttribute('aria-label'), el('kbd', '', key));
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
$('input').oninput = () => { mentionMenu(); autoGrow(); saveDraft(); renderSuggestion(); setErr(''); if ($('input').value) warm() };
initWidgets(() => S.newChat ? null : S.cur, prompt => {
  const input = $('input');
  if (input.value.length > 8000 || input.value.includes(prompt.slice(0, 2000))) return; // 反复点不重复塞
  input.value = appendWidgetPrompt(input.value, prompt);
  saveDraft(); autoGrow(); renderSuggestion(); // 不抢光标：免得在演示里按的回车把话发出去
  notify(tr('已填入输入框，确认后再发送。'));
});
$('suggest-fill').onclick = acceptSuggestion;
$('input').onkeydown = e => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || mentionKey(e)) return;
  if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && $('mentions').hidden && currentSuggestion()) {
    e.preventDefault();
    acceptSuggestion();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !document.querySelector('dialog[open]') && canTriggerNextPrimary($('input'))) {
      e.preventDefault(); if (!e.repeat) nextPrimary.click();
      return;
    }
    if ((settings.sendKey === 'ctrl-enter' || matchMedia('(pointer:coarse)').matches) && !e.ctrlKey && !e.metaKey) return; // 手机键盘上的回车就是换行，发送点按钮
    e.preventDefault(); if (!e.repeat) $('compose').requestSubmit(); // 按住回车不连发，也不留空行
  }
};
$('who').onchange = () => choose($('who').value);
$('cancel-switch').onclick = () => {
  const back = S.drafts.get(draftKey())?.back;
  choose(currentWho());
  if (back) { S.drafts.get(draftKey()).stay = true; renderSwitch() } // 不想换回，就一直用现在这家
};
function pick() {
  const key = draftKey();
  if (!key) return;
  S.drafts.set(key, { ...S.drafts.get(key), picked: true, inherited: false, model: $('model').value, effort: $('effort').hidden ? '' : $('effort').value });
  saveDraft(); remember(key);
}
$('model').onchange = () => { renderEfforts(''); pick(); warm() };
$('effort').onchange = () => { pick(); composer.sync(); warm() };
$('cwd').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('folder-pop').hidePopover(); $('input').focus() } };
$('cwd').oninput = () => { S.newCwd = $('cwd').value; S.cwdPicked = true; renderFolder(); setErr(''); decisions.onNewChatCwd($('cwd').value) };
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
    notify(tr('已归档'), { label: tr('撤销'), action: () => patch({ archived: false }, id), ms: 8000 });
  }
}
let dragging, hoverHead, hoverLine, hoverTimer, sorting;
function clearDrop() {
  clearTimeout(hoverTimer);
  hoverHead?.classList.remove('drop-on'); hoverLine?.classList.remove('drop-before', 'drop-after'); hoverHead = hoverLine = null;
}
const dragList = $('list');
dragList.onpointerdown = e => {
  const row = e.target.closest('.row[data-id]');
  if (row) row.draggable = e.pointerType === 'mouse' && e.button === 0 && !e.target.closest('.row-more,.kids-toggle');
  const head = e.target.closest('h2');
  if (head) head.draggable = e.pointerType === 'mouse' && e.button === 0 && !special && !e.target.closest('.ico,input') && sortHeads(head).length > 1;
};
const sortKind = head => head.classList.contains('section-head') ? 's' : head.dataset.group?.startsWith('p:') ? 'p' : '';
const sortHeads = head => sortKind(head) ? [...dragList.querySelectorAll('h2')].filter(h => sortKind(h) === sortKind(head)) : [];
// 拖标题时列表原样不动。指着标题或它下面的会话，都算指着这一组
function sortOver(node, all) {
  let n = node.closest('#list>*');
  while (n && n.tagName !== 'H2') n = n.previousElementSibling;
  return n !== sorting && all.includes(n) ? n : null;
}
function groupEnd(head) {
  let end = head;
  for (let n = head.nextElementSibling; n && n.tagName !== 'H2'; n = n.nextElementSibling) if (n.offsetHeight) end = n;
  return end;
}
function endSort() {
  const key = sorting?.dataset.group;
  sorting?.classList.remove('sort-from'); sorting = null;
  if (key) listCache.get(key)?.node.scrollIntoView({ block: 'nearest' });
}
dragList.ondragstart = e => {
  const head = e.target.closest('h2');
  if (head?.draggable) {
    sorting = head; closeMenu();
    e.dataTransfer.setData('text/plain', head.querySelector('.fold span')?.textContent || ''); e.dataTransfer.effectAllowed = 'move';
    return void setTimeout(() => sorting === head && head.classList.add('sort-from')); // 晚一步再变淡，跟着鼠标的那份才清楚
  }
  const row = e.target.closest('.row[data-id]');
  if (!row || !row.draggable) return;
  dragging = row.dataset.id;
  if (!row.dataset.compare && !special) split?.drag(dragging);
  e.dataTransfer.setData('text/plain', dragging); e.dataTransfer.effectAllowed = 'move';
};
dragList.ondragover = e => {
  if (sorting) {
    const all = sortHeads(sorting), over = e.target === dragList ? hoverHead : sortOver(e.target, all);
    if (over !== hoverHead) {
      clearDrop();
      if (over) {
        const before = all.indexOf(over) < all.indexOf(sorting);
        hoverHead = over; hoverLine = before ? over : groupEnd(over);
        hoverLine.classList.add(before ? 'drop-before' : 'drop-after');
      }
    }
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
dragList.ondragend = () => { clearDrop(); dragging = null; split?.dragEnd(); if (sorting) endSort() };
dragList.ondrop = e => {
  if (sorting && hoverHead) {
    e.preventDefault();
    const from = sorting.dataset.group, to = hoverHead.dataset.group, after = hoverLine.classList.contains('drop-after');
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
  bar.hidden = !picked.size; bar.firstElementChild.textContent = tr('已选 {0}', picked.size);
  const [archive, move, del] = bar.querySelectorAll('button');
  archive.hidden = del.hidden = special === 'trash';
  archive.onclick = () => batch([...picked], special ? 'unarchive' : 'archive');
  archive.setAttribute('aria-label', special ? tr('取消归档') : tr('归档'));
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
  if (dest && new Set([...dest.threads, ...ids]).size > 1000) {
    return notify(dest.threads.length >= 1000 ? tr('这个分区已满，最多放 1000 条。') : tr('这个分区最多放 1000 条。'));
  }
  editSections(sidebar => ids.reduce((s, id) => moveThread(s, id, target), sidebar));
  selectRows([]);
}
function destinations(ids) {
  const rows = sections().map(s => [s.name, () => moveMany(ids, s.id), ids.every(id => s.threads.includes(id)) ? '✓' : '']);
  rows.push([tr('新建分区'), () => nameSection(null, ids), '', ids.length > 1000]);
  if (sections().some(s => s.threads.some(id => ids.includes(id)))) rows.push([tr('移出分区'), () => moveMany(ids, null)]);
  return rows;
}
function confirmDelete(n) {
  return new Promise(resolve => {
    const d = el('dialog', 'ask'), foot = el('div'), title = el('h2', '', tr('删除 {0} 个会话？', n)), cancel = el('button', '', tr('取消')), del = el('button', '', tr('删除'));
    d.setAttribute('aria-label', title.textContent); del.className = 'danger'; foot.append(cancel, del);
    d.append(title, el('p', '', tr('只从 GluB 里删，Claude、ChatGPT、Gemini 应用里的原会话还在。之后能在「最近删除」里恢复。')), foot);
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
  if (action === 'delete' && done.includes(split?.id)) split.close();
  if (action === 'delete' && done.includes(S.cur)) welcomeAfterDelete();
  const labels = { archive:tr('已归档'), unarchive:tr('已取消归档'), delete:tr('已删除'), restore:tr('已恢复'), pin:tr('已置顶'), unpin:tr('已取消置顶') };
  const undo = { archive:'unarchive', delete:'restore' }[action];
  const why = [...new Set(skipped.map(s => ({ running:tr('运行或排队中'), compare:tr('同题对比'), not_found:tr('找不到会话') }[s.reason] || tr('已处理'))))];
  notify(tr('{0} {1} 个{2}', labels[action], done.length, why.length ? tr('，跳过 {0} 个（{1}）', skipped.length, why.join(sep.list)) : ''),
    done.length && undo ? { label: tr('撤销'), action: () => batch(done, undo), ms: 8000 } : {});
  loadThreads(); lazyInbox();
}
function welcomeAfterDelete() {
  if (!enterFlows('compare')) return;
  leaveFlows(); document.body.classList.remove('reading'); renderHead(); renderList(); renderWelcome();
}
function renameRow(node, t) {
  const title = node.querySelector('.t-name'), input = el('input');
  input.value = t.title || ''; input.setAttribute('aria-label', tr('会话名称'));
  input.className = 'name-edit'; input.style.fontWeight = getComputedStyle(title).fontWeight;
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
    if (!text) return notify(tr('没有可复制的内容。'));
    await navigator.clipboard.writeText(readable(text)); notify(tr('已复制'));
  } catch { notify(tr('复制失败，请再试一次。')) }
}
$('list').oncontextmenu = e => {
  const node = e.target.closest('.row[data-id]'); if (!node) return;
  e.preventDefault(); rowMenuAt(node, e.clientX, e.clientY);
};
$('list').addEventListener('keydown', e => {
  const node = e.target.closest('.row[data-id]');
  if (!node || e.target.matches('input')) return;
  if (e.key === 'Delete' && special !== 'trash') {
    e.preventDefault(); if (!e.repeat) batch(picked.has(node.dataset.id) ? [...picked] : [node.dataset.id], 'delete');
  } else if (e.key === 'ContextMenu' || e.shiftKey && e.key === 'F10') { e.preventDefault(); rowMenuAt(node) }
});
$('side-scroll').addEventListener('scroll', closeMenu);
function rowMenuAt(node, x, y) {
  const id = node.dataset.id, t = S.threads.find(a => a.id === id), multi = picked.has(id), ids = multi ? [...picked] : [id];
  const move = [tr('移到分区'), destinations(ids), '', false, 'M', 'folder'];
  const openRow = [tr('打开'), () => node.click(), '', false, 'O', 'compare'];
  if (special === 'trash') return popup(node, [[tr('恢复'), () => batch(ids, 'restore')], [tr('全部恢复'), () => batch(S.threads.map(a => a.id), 'restore')]], x, y);
  if (!multi && node.dataset.compare) return popup(node, [openRow, move], x, y);
  if (!multi && !t) return;
  const rows = [], pinned = multi ? ids.every(k => S.threads.find(a => a.id === k)?.pinned) : t.pinned;
  rows.push([pinned ? tr('取消置顶') : tr('置顶#act'), () => batch(ids, pinned ? 'unpin' : 'pin'), '', false, 'P', pinned ? 'pinned' : 'pin']);
  if (!multi) rows.push([tr('重命名'), () => renameRow(node, t), '', false, 'R', 'edit'], [tr('标签'), () => viaHead('tags')(id), '', false, 'T', 'tag'],
    [tr('复制'), [[tr('会话名称'),'title'],[tr('最后一条回答'),'answer'],[tr('全文'),'md'],[tr('会话编号'),'id']].map(([label, part]) => [label, () => copyPart(t, part)]), '', false, '', 'copy'], null);
  const read = ids.every(k => unread.has(k)), mixed = !read && ids.some(k => unread.has(k));
  const mark = on => ids.forEach(k => { if (marks.get(k) !== 'running') setUnread(k, on) });
  if (multi || marks.get(id) !== 'running') rows.push([read ? tr('标记为已读') : tr('标记为未读'), () => mark(!read), '', false, 'U', read ? 'check' : 'unread']);
  if (mixed) rows.push([tr('标记为已读'), () => mark(false), '', false, '', 'check']);
  rows.push(move, null);
  if (!multi && split?.can()) rows.push([tr('在右侧打开'), () => split.put(id), 'Alt', false, 'L', 'compare']);
  if (!multi && split?.any) rows.push([tr('在新窗口打开'), () => split.popOut(id), desktop.mac ? '⌘' : 'Ctrl', false, 'N', 'enlarge']);
  if (!multi) rows.push([tr('新建分支会话'), () => viaHead('another')(id), '', false, 'F', 'fork'],
    [desktop.inApp ? tr('在浏览器里打开') : tr('在新标签打开'), () => window.open('/?thread=' + encodeURIComponent(id), '_blank', 'noopener'), '', false, 'W', 'outside'],
    [tr('导出'), () => viaHead('export')(id), '', false, 'E', 'export'], null);
  const archived = multi ? special === 'archive' : t.archived;
  rows.push([archived ? tr('取消归档') : tr('归档'), () => batch(ids, archived ? 'unarchive' : 'archive'), '', false, 'A', 'archive'],
    [tr('删除'), () => batch(ids, 'delete'), '', false, 'Delete', 'trash', true]);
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
// 手机边缘滑动、返回键：和左上角的返回一样
if (!desktop.embedded) {
  const phone = matchMedia('(max-width:759px)'), cls = document.body.classList;
  const boxes = () => [...document.querySelectorAll('dialog[open]')];
  const memory = () => document.querySelector('#memory.m-reading')?.offsetParent && document.querySelector('.m-back-list');
  // 藏起来的那一半会丢掉滚动位置，记着，露出来再放回去
  const spots = new Map(), halves = { side: ['side-scroll'], page: ['msgs', 'flows'] };
  const where = id => id === 'msgs' ? S.cur : id === 'flows' ? S.flowView + S.flowId : '';
  for (const id of Object.values(halves).flat()) $(id).addEventListener('scroll', e => {
    const n = e.target;
    if (n === $(id) && n.clientHeight) spots.set(id, { y: n.scrollTop, end: id === 'msgs' && atEnd(), where: where(id) });
  }, { passive: true });
  function settle(half) {
    for (const id of halves[half]) {
      const spot = spots.get(id);
      if (!spot || spot.where !== where(id) || !$(id).clientHeight) continue;
      if (spot.end) stickEnd(watchEnd()); else $(id).scrollTop = spot.y;
    }
  }
  let touched = false; // 网页自己认出的滑动没有系统的动画，补一小段
  function turn(on) {
    cls.toggle('reading', on); settle(on ? 'page' : 'side');
    if (touched && !matchMedia('(prefers-reduced-motion:reduce)').matches)
      $(on ? 'main' : 'side').animate([{ transform: `translateX(${on ? 30 : -30}%)`, opacity: .4 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
    touched = false;
  }
  const back = () => (S.cur || S.flowView || S.newChat) && !cls.contains('reading') && phone.matches && !boxes().length;
  const sync = backGesture({
    layers: () => !phone.matches ? [] : [
      ...cls.contains('reading') ? ['page', ...memory() ? ['memory'] : [], ...cls.contains('panel-open') ? ['panel'] : []] : [],
      ...boxes().map(() => 'dialog')],
    shut(layer) {
      for (const pop of document.querySelectorAll(':popover-open')) pop.hidePopover();
      const box = boxes().at(-1);
      if (layer === 'dialog') { if (box.dispatchEvent(new Event('cancel', { cancelable: true })) && box.open) box.close() }
      else if (layer === 'panel') $('panel-toggle').click();
      else if (layer === 'memory') memory().click();
      else turn(false);
    },
    reopen(layer) {
      if (layer === 'page' && back()) turn(true);
      else if (layer === 'panel' && cls.contains('reading')) $('panel-toggle').click();
    }
  });
  let reading = cls.contains('reading');
  const watch = new MutationObserver(() => {
    if (!phone.matches) return;
    if (reading !== cls.contains('reading')) { reading = !reading; if (!reading) settle('side') }
    sync();
  });
  watch.observe(document.documentElement, { subtree: true, attributeFilter: ['open'] });
  for (const node of [document.body, $('memory')]) if (node) watch.observe(node, { attributeFilter: ['class'] });
  phone.addEventListener('change', sync);
  swipes({
    back() { if (phone.matches && history.state?.hubDepth) { touched = true; setTimeout(() => { touched = false }, 400); history.back() } },
    forward() { if (back()) { touched = true; turn(true) } }
  });
}
function latest(changed = false) {
  const m = $('msgs'), button = $('latest');
  const distance = m.scrollHeight - m.scrollTop - m.clientHeight;
  if (changed === true && !atEnd()) S.fresh = true;
  if (atEnd() && !S.newer) S.fresh = false;
  button.hidden = !S.cur || S.newChat || (!S.newer && !S.fresh && distance <= m.clientHeight);
  button.textContent = S.newer || S.fresh ? tr('有新内容') : tr('回到底部');
}
$('msgs').addEventListener('scroll', latest);
const historyPane = $('msgs');
function pageIntent(up) {
  if (S.newChat || S.flowView || itemsReady !== S.token || S.busy) return;
  const token = S.token, before = historyPane.scrollTop;
  const check = () => {
    const dir = pageDirection(up, historyPane.scrollTop, historyPane.scrollHeight - historyPane.clientHeight, S.older, S.newer);
    if (dir && !pageFailures.has(token + dir)) more(dir);
    return dir;
  };
  // PageUp 等单次输入可能直接跨过阈值。仅在这次输入后的首帧补看一次。
  if (!check()) requestAnimationFrame(() => {
    if (token === S.token && !S.busy && (up ? historyPane.scrollTop < before : historyPane.scrollTop > before)) check();
  });
}
historyPane.addEventListener('wheel', e => {
  if (!e.ctrlKey && e.deltaY && !e.defaultPrevented) pageIntent(e.deltaY < 0);
}, { passive: true });
let touchY;
historyPane.addEventListener('touchstart', e => { touchY = e.touches[0].clientY }, { passive: true });
historyPane.addEventListener('touchmove', e => {
  const y = e.touches[0].clientY;
  if (y !== touchY && e.touches.length === 1) pageIntent(y > touchY);
  touchY = y;
}, { passive: true });
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.target.closest('input,textarea,select,button,[contenteditable]')) return;
  if (e.target !== document.body && !historyPane.contains(e.target)) return;
  if (['ArrowUp','PageUp','Home','ArrowDown','PageDown','End',' '].includes(e.key))
    pageIntent(['ArrowUp','PageUp','Home'].includes(e.key) || e.key === ' ' && e.shiftKey);
});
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
  if (document.title !== next) document.title = next; // 标题上挂着监听，没变也写会没完没了
}
new MutationObserver(updateTitle).observe(document.querySelector('title'), { childList: true });

function notificationBody(kind, enabled, watching, seen) {
  if (!enabled || watching || seen) return;
  return { done: tr('已完成'), error: tr('出错'), needs_you: tr('待你确认'), quiet: tr('可能卡住了') }[kind];
}
// 只有实时结束事件会叫这里，重连时只刷新待处理数。
const notified = new Set();
async function notifyEnd(id) {
  if (desktop.only || !settings.notify || window.Notification?.permission !== 'granted') return;
  try {
    const { items } = await api('/api/inbox');
    const item = items.find(i => (i.compareId || i.runId) === id);
    if (!item) return;
    const watching = !document.hidden && !machines?.away() && document.hasFocus() && (item.compareId ? compare.id === id :
      split?.shown === item.threadId || S.cur === item.threadId && !$('stage').hidden && $('stage').getClientRects().length);
    const kind = item.quiet ? 'quiet' : item.kind, key = id + kind + (item.quiet ? item.at : '');
    const body = notificationBody(kind, settings.notify, !!watching, notified.has(key));
    notified.add(key); // 做完之后又要你定，还得再说一声
    if (notified.size > 500) notified.delete(notified.values().next().value);
    if (!body) return;
    const n = new Notification(item.title || tr('新会话'), { body, tag: id });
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
    itemsToRead = items; S.inboxed = true;
    S.running = mergeRunning(running, runningChanges);
    runningChanges = null;
    updateMarks(); updateTitle(); renderWelcome();
    updateBusy();
  } catch { }
}
const seenTimes = new Map();
function markSeen() {
  const id = S.cur;
  if (!id || !S.thread || !S.run || S.run.active || reviewBusy(S.run.review) ||
    document.hidden || machines?.away() || !desktop.focused() || $('stage').hidden || !$('stage').getClientRects().length) return;
  const at = S.run.seenAt;
  if (seenTimes.has(id) && seenTimes.get(id) === at) return;
  seenTimes.set(id, at);
  api('/api/threads/' + id + '/seen', { at }, 'POST').then(lazyInbox).catch(() => {
    if (seenTimes.get(id) === at) seenTimes.delete(id);
  });
}
let armed = 0;
$('stop-all').onclick = async () => {
  const btn = $('stop-all'), calm = () => { clearTimeout(armed); armed = 0; btn.textContent = tr('全部停止') };
  if (!armed) { btn.textContent = tr('确认全部停止？'); armed = setTimeout(calm, 3000); return } // 挨着状态条，容易误点
  calm();
  btn.disabled = true;
  try {
    const { stopped } = await api('/api/stop-all', {}, 'POST');
    notify(tr('已停止 {0} 个', stopped));
    lazyInbox();
  } catch (e) { notify(e.message) }
  finally { btn.disabled = false }
};
window.addEventListener('focus', markSeen);
document.addEventListener('visibilitychange', markSeen);
document.addEventListener('visibilitychange', () => { if (!document.hidden) askGuess() });
const standalone = !desktop.embedded && !desktop.panelOnly;
const devices = !standalone ? null : devicesUi({ api, el });
const updates = !standalone ? null : updateUi({ api, el, $, notify });
if (standalone) away = awayUi({ api, el, $, readLocal, storeLocal, cleanTitle, highlight: highlightCurrent, changed: () => { if (S.loaded) { updateMarks(); renderFilters() } if (S.newChat) renderPlaces() }, leave: () => openNewChat(),
  enter(id, top) { if (!enterFlows('away', id)) return false; pageHead(top); renderHead(); return true } });
const machines = !standalone ? null : hostsUi({ api, el, $, changed: list => away?.update(list), picked: id => { S.host = id; $('list').classList.toggle('one-host', !!id); renderList() } });
const { openRoles, openAgents, refreshAgents, reload: reloadSettings, optionsChanged, save: saveSetting, open: openSettingsPage, place: settingsPlace, restore: restoreSettings } = initSettings(api, $, el, () => {
  renderPermission();
  renderSuggestion(); askGuess();
  if (S.newChat) { S.newProvider = curProvider(); renderNewChat() }
  if (draftKey()) { renderModels(); renderRunControls(); autoGrow() }
  if ($('branch').open && !branch.saving) {
    const sel = $('branch-who'), was = sel.value, gone = roleId(was) && !roleConfig(roleId(was));
    if (gone) $('branch-error').textContent = tr('所选角色已被删除，请重新选择。');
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
  if (!providerInfo(id)?.ok) throw new Error(tr('现在还不能聊天，请重新检查。'));
  await startWith(id, '');
}, machines, devices, updates);
const arrive = arrivals({ el, api, NAME, PROVIDERS: BUILTINS, onReady: () => loadOptions(true), start: p => { storeLocal('arrived', '1'); if (p) startWith(p, ''); else openNewChat() } });
const palette = commandPalette({ $, el, api, NAME, enabled: availableMembers, startWith, scope: () => S.filter, inLens,
  projectName, threads: () => [...S.threads, ...comparisons].sort((a, b) => b.updatedAt - a.updatedAt),
  waiting: () => itemsToRead.filter(i => i.kind !== 'done' && i.threadId).map(i => S.threads.find(t => t.id === i.threadId)).filter(Boolean),
  open: (t, ord) => t.members ? compare.show(t.id) : open(t.id, ord),
  commands: () => [
    { title: tr('查看已归档'), icon: 'archive', run: () => switchList('archive') },
    { title: tr('最近删除'), icon: 'trash', run: () => switchList('trash') },
    { title: tr('新会话'), icon: 'plus', key: 'Ctrl+Shift+O', run: openNewChat },
    { title: tr('新建分区'), icon: 'tag', run: () => nameSection() },
    { title: tr('任务状态'), icon: 'board', also: tr('运行中 进度'), run: () => board.show() },
    ...shown().length > 1 ? [{ title: tr('发起群聊'), icon: 'flow', also: tr('大家一起'), run: () => startWith('group', '') }] : [],
    ...availableMembers().filter(canRead).length > 1 ? [{ title: tr('同题对比'), icon: 'compare', also: tr('比一比'), run: () => startWith('compare', '') }] : [],
    { title: tr('AI 协作'), icon: 'flow', also: tr('委派 复核 流程'), run: () => $('flows-btn').click() },
    { title: tr('决定'), icon: 'decision', also: tr('决定记录'), run: () => decisions.show() },
    { title: tr('定时任务'), icon: 'clock', run: () => schedules.show() },
    { title: tr('用量统计'), icon: 'chart', also: tr('额度'), run: () => usage.show() },
    { title: tr('记忆和规则'), icon: 'memory', run: () => memory.show() },
    { title: tr('设置'), icon: 'gear', run: () => openSettingsPage() },
    { title: tr('检测 AI 配置'), icon: 'eye', also: tr('配置 登录 安装 检测'), run: () => arrive.show() },
    { title: tr('展开或收起侧栏'), icon: 'sidebar', key: 'Ctrl+B', run: () => $('side-toggle').click() },
    ...S.thread && !S.newChat ? [{ title: tr('导出这个会话'), icon: 'export', run: () => $('export').click() }, { title: tr('重命名当前会话'), icon: 'edit', run: () => $('rename').click() }] : [],
    ...Object.entries(styles).map(([key, name]) => ({ title: tr('切换为「{0}」', name), icon: 'eye', also: tr('风格 主题 颜色 皮肤'), run: () => saveSetting('style', key) }))
  ] });
const welcomeCache = new Map(), welcomeBox = $('welcome'); // 开过会话它就被换下来了，要用再放回去
function renderWelcome() {
  const box = welcomeBox;
  if (!S.loaded || S.cur || S.newChat || S.flowView || S.resuming) return;
  if (!box.isConnected) $('msgs').replaceChildren(box);
  $('stage').hidden = false;
  const entries = [{ key: 'title', make: () => ({ node: el('h1', '', tr('今天想聊点什么？')) }) },
    { key: 'new', make: () => {
      const node = el('button', '', tr('新会话')); node.dataset.icon = 'plus'; node.onclick = openNewChat;
      return { node };
    } }];
  if (itemsToRead.length) entries.push({ key: 'inbox', sig: itemsToRead.length, make: () => {
    const node = el('button', '', tr('待你确认 · {0}', itemsToRead.length));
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
function terminalButtons() {
  const show = !!S.thread && !desktop.embedded && (desktop.inApp || S.options?.terminal);
  $('terminal').hidden = $('in-terminal').hidden = !show;
  $('terminal-admin').hidden = !show || !desktop.inApp || !!desktop.mac;
}
async function openTerminal(admin = false) {
  actions.hidePopover();
  if (desktop.inApp) return desktop.ask(admin ? 'terminal-admin' : 'terminal', { cwd: S.thread?.cwd || '' });
  try { await api('/api/terminal', { threadId: S.cur }, 'POST') }
  catch (e) { setErr(e.message) }
}
$('terminal').onclick = $('in-terminal').onclick = () => openTerminal();
$('terminal-admin').onclick = () => openTerminal(true);

if (desktop.embedded) {
  let asked = 0;
  const list = later(async () => {
    const n = ++asked, path = $('cwd').value.trim();
    const { dirs } = await api('/api/dirs?path=' + encodeURIComponent(path)).catch(() => ({ dirs: [] }));
    if (n === asked && path === $('cwd').value.trim() && dirs.length) $('folders').replaceChildren(...dirs.map(d => { const o = el('option'); o.value = d; return o }));
  }, 150);
  $('cwd').placeholder = tr('输入路径，会列出子文件夹');
  $('cwd').addEventListener('input', list); $('cwd').addEventListener('focus', list);
}
// 在自己的窗口里才有的
if (desktop.inApp) {
  desktop.followTheme();
  $('dictate').hidden = $('browse').hidden = false;
  $('dictate').onclick = () => { $('input').focus(); desktop.ask('dictate') };
  $('browse').onclick = () => { $('folder-pop').hidePopover(); desktop.ask('folder', { path: $('cwd').value.trim() }) };

  desktop.on('folder', ({ path }) => { if (!S.newChat) return; $('cwd').value = path; $('cwd').oninput(); $('input').focus() });
  desktop.on('paths', ({ paths }) => {
    const ta = $('input'); if (!ta.getClientRects().length || ta.disabled) return;
    ta.setRangeText(desktop.quotePaths(paths), ta.selectionStart, ta.selectionEnd, 'end'); ta.oninput(); ta.focus();
  });
  desktop.on('new', () => { machines?.home(); openNewChat() });
}
if (desktop.only) window.hubFlush = () => {
  saveDraft(); flushDrafts();
  return S.drafts.get(desktop.only)?.pics || [];
};
else if (!desktop.panelOnly) window.hubTakePics = key => {
  if (split?.id !== key) return;
  const draft = S.drafts.get(key);
  if (!draft?.pics?.length) return;
  const pics = draft.pics;
  draft.pics = [];
  return pics.filter(p => p.id || p.error).map(({ id, error }) => ({ id, error }));
};
// 右边那页刚存下的草稿，拿过来
function rereadDraft(key, pics) {
  const raw = readLocal('draft:' + key);
  if (!dirty.has(key) && raw !== (written.get(key) || '')) {
    let d; try { d = raw && clean(key, JSON.parse(raw)) } catch { }
    written.set(key, raw || '');
    if (d) { disk.set(key, raw); S.drafts.set(key, d) } else { disk.delete(key); S.drafts.delete(key) }
  }
  if (pics) S.drafts.set(key, { ...S.drafts.get(key), pics });
}
split = desktop.only || desktop.panelOnly ? null : splitUi({ $, el, cleanTitle, thread: id => S.threads.find(t => t.id === id), current: () => S.newChat ? null : S.cur, open, flush: key => { saveDraft(); flushDrafts(); return S.drafts.get(key)?.pics }, reread: rereadDraft,
  readLocal, storeLocal, changed: () => renderList(), hidePanel: () => panel.hide(), notify });
whereAmI(() => ({ view: S.flowView, id: S.flowId, side: $('side-scroll').scrollTop, main: $('flows').scrollTop, ...S.flowView === 'settings' && { settings: settingsPlace() } }));
async function resume(back) {
  if (back?.view === 'settings') return restoreSettings(back.settings);
  if (back?.view === 'list' || back?.view === 'detail') {
    await (back.view === 'list' ? openFlows() : openFlow(back.id));
    $('flows').scrollTop = back.main; return;
  }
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
    const url = '/api/threads/' + id + '/items?limit=20';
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
if (desktop.panelOnly) {
  uncover();
  document.body.classList.add('panel-only');
  S.resuming = false;
} else if (desktop.only) {
  uncover();
  document.body.classList.add('only', 'reading');
  renderStatus(); connect(); syncApprovals(); loadOptions(); loadThreads().catch(() => { });
  (desktop.begin ? loadOptions().catch(() => { }).then(() => desktop.begin.project ? newInProject(desktop.begin.project, desktop.begin.who) : newFromSide(desktop.begin.who)) : open(desktop.only)).finally(() => { S.resuming = false });
} else {
  desktop.onOpen(id => { window.focus(); machines?.home(); open(id) });
  const back = comeBack(), resumed = resume(back).finally(() => { S.resuming = false; renderWelcome(); split.resume() }); findLost().catch(() => { });
  renderFilters(); const statusReady = renderStatus(); connect(); loadOptions();
  const listReady = loadThreads().catch(() => { $('list').replaceChildren(el('p', 'note', tr('后台服务无响应，请确认后台正在运行。'))) });
  if (back) { // 左栏和这一页都摆好了再揭开；3 秒还没好也揭
    const late = Date.now() + 3000;
    Promise.race([Promise.allSettled([resumed, statusReady, listReady]), new Promise(ok => setTimeout(ok, 3000))]).then(async () => {
      while (!(S.loaded && S.inboxed) && Date.now() < late) await new Promise(ok => setTimeout(ok, 20));
      $('side-scroll').scrollTop = back.side;
      uncover();
    });
  }
}

// 手机键盘弹出来时，整页缩到键盘上方：系统默认是把页面往上顶，顶栏会跑出屏幕
if (window.visualViewport) {
  const vv = window.visualViewport, root = document.documentElement, phone = matchMedia('(pointer:coarse) and (max-width:759px)'); // 横竖屏会来回转，每次现看
  const fit = () => {
    if (vv.scale > 1.01) return;
    const up = phone.matches && innerHeight - vv.height > 120, m = $('msgs'), top = m.scrollTop, tall = m.clientHeight;
    root.style.setProperty('--app-h', up ? vv.height + 'px' : '100dvh');
    root.classList.toggle('keyboard', up);
    if (tall && m.clientHeight && m.clientHeight !== tall) m.scrollTop = top + tall - m.clientHeight; // 对话跟着键盘上下移，最下面那几句一直看得见
    if (phone.matches && (scrollY || vv.offsetTop)) scrollTo(0, 0);
  };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit);
}

// 手指没有「悬停」，浏览器却会把最后碰到的那个一直当成悬停，滑一下列表也会留着底色。
// 所以触屏上去掉悬停变色，只在真点到的那一下闪一闪。靠悬停才露出来的按钮不动。
if (matchMedia('(hover:none)').matches) {
  const calm = rules => {
    for (const r of rules) {
      if (r.media && !matchMedia(r.media.mediaText).matches) continue; // 只给鼠标用的那些，接上鼠标还要靠它们
      if (r.selectorText?.includes(':hover')) {
        const s = r.style;
        if (s.opacity !== '1' && !s.pointerEvents && !s.visibility && !s.display) r.selectorText = r.selectorText.replaceAll(':hover', ':not(*)');
      }
      if (r.cssRules?.length) calm(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) try { calm(sheet.cssRules) } catch { }
  document.addEventListener('click', e => {
    const hit = e.target.closest?.('button,.row,summary,[role=button],[role=menuitem]');
    if (!hit || hit.disabled) return;
    const on = 'inset 0 0 0 99px color-mix(in srgb,currentColor 22%,transparent)';
    hit.animate([{ boxShadow: on }, { boxShadow: on, offset: .25 }, { boxShadow: 'inset 0 0 0 99px transparent' }], { duration: 320, easing: 'ease-out' });
    if (!matchMedia('(prefers-reduced-motion:reduce)').matches) hit.animate([{ scale: .97 }, { scale: 1 }], { duration: 180, easing: 'ease-out' });
  }, true);
}
