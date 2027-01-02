import { lang } from './i18n.js';
import { cleanTitle, daysAgo } from './titles.js';

export function changeProject(sidebar, key, change) {
  const projects = { ...sidebar.projects };
  const prefs = { ...(Object.hasOwn(projects, key) ? projects[key] : {}) };
  if (change) {
    change(prefs);
    if (prefs.sort === 'updated' && !sidebar.view?.sort) delete prefs.sort;
    if (!prefs.within && !sidebar.view?.within) delete prefs.within;
    if (!prefs.top) delete prefs.top;
    if (!prefs.archived) delete prefs.archived;
    if (!prefs.hide?.length && !sidebar.view?.hide) delete prefs.hide;
  }
  if (change && Object.keys(prefs).length) projects[key] = prefs;
  else delete projects[key];
  return { ...sidebar, projects };
}
// 新会话选文件夹：选定了一家就只列它用过的（最近的在前）；who 为空（群聊、对比）或它没用过，就列全部。
// ChatGPT 项目的文件夹名是一串编号，不列
export function foldersFor(folders = [], who) {
  const all = folders.filter(f => !/[\\/]g-p-[0-9a-f]+$/.test(f.cwd));
  const mine = who ? all.filter(f => f.used && Object.hasOwn(f.used, who)).sort((a, b) => b.used[who] - a.used[who]) : [];
  return mine.length ? mine : all;
}
// 没手动选过时自动填哪个：这家最近用过的；没有就用上次发出去的那个
export function autoFolder(folders, who, last) {
  const first = who ? foldersFor(folders, who)[0] : null;
  return first?.used && Object.hasOwn(first.used, who) ? first.cwd : last;
}
// 刚在这个文件夹开了新会话：不等重新读列表就记上
export function usedFolder(folders, cwd, who, at) {
  const key = p => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  const old = folders.find(f => key(f.cwd) === key(cwd));
  const next = { ...old || { name: cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd, cwd }, used: { ...old?.used, [who]: at } };
  return [next, ...folders.filter(f => f !== old)];
}
export function visibleThread(t, all, prefs) {
  if (prefs.scheduled !== undefined) return !t.archived && (t.origin === 'app' || prefs.scheduled);
  return all || t.origin === 'app' && (!t.archived || !!prefs.archived);
}
export function families(rows, all, sections) {
  const lookup = new Map(all.map(t => [t.id, t])), here = new Set(rows.map(t => t.id));
  const separate = new Set(sections.flatMap(s => s.threads)), groups = new Map();
  for (const t of rows) {
    let root = t, p = t;
    const seen = new Set([t.id]);
    while (!p.members && !p.pinned && !separate.has(p.id) && (p = lookup.get(p.nestId)) && !p.members) {
      if (seen.has(p.id)) { root = t; break }
      seen.add(p.id);
      if (here.has(p.id)) root = p;
    }
    if (!groups.has(root.id)) groups.set(root.id, { ...root, kids: [], latest: root.updatedAt });
    const family = groups.get(root.id);
    if (root !== t) family.kids.push(t);
    family.latest = Math.max(family.latest, t.updatedAt);
  }
  for (const t of groups.values()) t.kids.sort((a, b) => b.updatedAt - a.updatedAt);
  return [...groups.values()];
}
const latest = t => t.latest ?? t.updatedAt;
export function projectRows(rows, prefs, now, expanded, important, folds = new Set()) {
  const sorted = rows.filter(t => !prefs.within || daysAgo(latest(t), now) < prefs.within);
  if (prefs.sort === 'created') sorted.sort((a, b) => (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt));
  else if (prefs.sort === 'name') sorted.sort((a, b) => cleanTitle(a.title).localeCompare(cleanTitle(b.title), lang, { numeric: true }));
  else sorted.sort((a, b) => latest(b) - latest(a));
  const visible = expanded ? sorted : sorted.filter((t, i) => i < 10 || important(t.id) || t.kids?.some(k => important(k.id)));
  if (rows.some(t => t.kids)) {
    const recent = k => !prefs.within || daysAgo(k.updatedAt, now) < prefs.within;
    const count = sorted.reduce((n, t) => n + 1 + t.kids.filter(recent).length, 0);
    const flat = visible.flatMap(t => {
      const kids = t.kids.filter(recent), closed = folds.has(t.id);
      return [kids.length ? { ...t, closed } : t, ...kids.filter(k => !closed || important(k.id)).map(k => ({ ...k, child: true }))];
    });
    return { visible: flat, count, more: expanded ? sorted.length > 10 : visible.length < sorted.length };
  }
  return { visible, count: sorted.length, more: expanded ? sorted.length > 10 : visible.length < sorted.length };
}

export function groupSections(rows, sections) {
  const groups = new Map(sections.map(s => [s.id, []])), owners = new Map();
  for (const s of sections) for (const id of s.threads) owners.set(id, s.id);
  const rest = rows.filter(t => {
    const group = groups.get(owners.get(t.id));
    if (t.pinned || !group) return true;
    group.push(t); return false;
  });
  return { groups, rest };
}
export function moveThread(sidebar, id, target) {
  const dest = sidebar.sections.find(s => s.id === target);
  if (target && (!dest || dest.threads.length >= 1000 || dest.threads.includes(id))) return sidebar;
  return { ...sidebar, sections: sidebar.sections.map(s => {
    if (s === dest) return { ...s, threads: [...s.threads, id] };
    return s.threads.includes(id) ? { ...s, threads: s.threads.filter(x => x !== id) } : s;
  }) };
}
export function deleteSection(sidebar, id) {
  return { ...sidebar, sections: sidebar.sections.filter(s => s.id !== id) };
}
export function restoreSection(sidebar, section, index) {
  const sections = [...sidebar.sections];
  if (sections.length >= 30 || sections.some(s => s.id === section.id)) return sidebar;
  const taken = new Set(sections.flatMap(s => s.threads));
  sections.splice(index, 0, { ...section, threads: section.threads.filter(id => !taken.has(id)) });
  return { ...sidebar, sections };
}
export function shiftSection(sidebar, id, step) {
  const sections = [...sidebar.sections], i = sections.findIndex(s => s.id === id);
  if (i < 0 || !sections[i + step]) return sidebar;
  sections.splice(i + step, 0, ...sections.splice(i, 1));
  return { ...sidebar, sections };
}

export function mergedPrefs(sidebar, key) {
  return { ...sidebar.view, ...Object.hasOwn(sidebar.projects, key) && sidebar.projects[key] };
}
export function projectOrder(sidebar, keys) {
  const order = new Set(sidebar.order || []), have = new Set(keys);
  return [...new Set([...keys.filter(k => Object.hasOwn(sidebar.projects, k) && sidebar.projects[k].top), ...order, ...keys])].filter(k => have.has(k));
}
// 只有别的机器才有、又没拖过的项目：按最近活动插进拖好的顺序里，不然全沉到最底下看不见
export function slipIn(keys, loose, latest, top = () => false) {
  const out = keys.filter(k => !loose.has(k));
  for (const k of keys) if (loose.has(k)) {
    const at = out.findIndex(x => !top(x) && latest(x) < latest(k));
    out.splice(at < 0 ? out.length : at, 0, k);
  }
  return out;
}
// keys 要给全部项目，不能只给筛选后看得见的，不然没显示的会被挤到最后
export function reorder(sidebar, keys, key, target, after) {
  let next = sidebar;
  for (const [k, p] of Object.entries(sidebar.projects)) if (p.top) next = changeProject(next, k, x => delete x.top);
  if (key === null) { next = { ...next }; delete next.order; return next }
  if (key === target) return sidebar;
  const order = [...new Set([...keys, ...sidebar.order || [], ...Object.keys(sidebar.projects).filter(k => sidebar.projects[k].top)])].filter(k => k !== key);
  const i = order.indexOf(target);
  if (i < 0) return sidebar;
  order.splice(i + !!after, 0, key);
  return { ...next, order: order.slice(0, 300) };
}
export function rangeIds(ids, start, end) {
  const a = ids.indexOf(start), b = ids.indexOf(end);
  return a < 0 || b < 0 ? [end] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}
