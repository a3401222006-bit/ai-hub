import { cleanTitle, daysAgo } from './titles.js';

export function changeProject(sidebar, key, change) {
  const projects = { ...sidebar.projects };
  const prefs = { ...(Object.hasOwn(projects, key) ? projects[key] : {}) };
  if (change) {
    change(prefs);
    if (prefs.sort === 'updated') delete prefs.sort;
    if (!prefs.within) delete prefs.within;
    if (!prefs.top) delete prefs.top;
    if (!prefs.archived) delete prefs.archived;
    if (!prefs.hide?.length) delete prefs.hide;
  }
  if (change && Object.keys(prefs).length) projects[key] = prefs;
  else delete projects[key];
  return { ...sidebar, projects };
}
export function visibleThread(t, all, prefs) {
  return all || t.origin === 'app' && (!t.archived || !!prefs.archived);
}
export function projectRows(rows, prefs, now, expanded, important) {
  const sorted = rows.filter(t => !prefs.within || daysAgo(t.updatedAt, now) < prefs.within);
  if (prefs.sort === 'created') sorted.sort((a, b) => (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt));
  else if (prefs.sort === 'name') sorted.sort((a, b) => cleanTitle(a.title).localeCompare(cleanTitle(b.title), 'zh-CN', { numeric: true }));
  else sorted.sort((a, b) => b.updatedAt - a.updatedAt);
  const visible = expanded ? sorted : sorted.filter((t, i) => i < 10 || important(t.id));
  return { visible, count: sorted.length, more: expanded ? sorted.length > 10 : visible.length < sorted.length };
}
