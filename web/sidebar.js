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
export function visibleThread(t, all, prefs) {
  if (prefs.scheduled !== undefined) return !t.archived && (t.origin === 'app' || prefs.scheduled);
  return all || t.origin === 'app' && (!t.archived || !!prefs.archived);
}
export function projectRows(rows, prefs, now, expanded, important) {
  const sorted = rows.filter(t => !prefs.within || daysAgo(t.updatedAt, now) < prefs.within);
  if (prefs.sort === 'created') sorted.sort((a, b) => (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt));
  else if (prefs.sort === 'name') sorted.sort((a, b) => cleanTitle(a.title).localeCompare(cleanTitle(b.title), lang, { numeric: true }));
  else sorted.sort((a, b) => b.updatedAt - a.updatedAt);
  const visible = expanded ? sorted : sorted.filter((t, i) => i < 10 || important(t.id));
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
  const order = new Set(sidebar.order || []);
  return [...new Set([...keys.filter(k => Object.hasOwn(sidebar.projects, k) && sidebar.projects[k].top), ...order, ...keys])].filter(k => keys.includes(k));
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
