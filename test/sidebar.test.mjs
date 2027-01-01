import test from 'node:test';
import assert from 'node:assert/strict';
import { preview } from '../web/settings.js';
import { validSidebar } from '../server/settings.mjs';
import { mergedPrefs, projectOrder, reorder, rangeIds, groupSections, moveThread, deleteSection, restoreSection, shiftSection, projectRows, slipIn, visibleThread, changeProject } from '../web/sidebar.js';

const base = { projects: {}, sections: [] };
const section = { id: 's_1234abcd', name: '工作', threads: ['一'] };
test('项目设置和预留分区严格校验', () => {
  const prefs = { name: ' 甲 ', sort: 'created', within: 7, top: true, archived: false, hide: ['time', 'tags'] };
  assert.ok(validSidebar({ projects: { '': prefs }, sections: [section] }));
  for (const bad of [{ name: ' ' }, { name: 'a\nb' }, { name: '字'.repeat(41) }, { sort: 'time' }, { within: 2 }, { top: 1 }, { archived: 0 }, { hide: ['tags', 'tags'] }, { hide: ['x'] }, { extra: true }])
    assert.equal(validSidebar({ ...base, projects: { a: bad } }), false);
  for (const key of ['__proto__', 'constructor', 'prototype', '字'.repeat(201)])
    assert.equal(validSidebar({ ...base, projects: { [key]: {} } }), false);
  assert.equal(validSidebar({ ...base, projects: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [i, {}])) }), false);
  for (const sections of [[section, section], [section, { ...section, id: 's_87654321' }], [{ ...section, threads: ['一', '一'] }], [{ ...section, id: 'x' }], [{ ...section, threads: Array.from({ length: 1001 }, (_, i) => String(i)) }], Array(31).fill(section)])
    assert.equal(validSidebar({ ...base, sections }), false);
});
test('项目改动保留分区和其他项目，恢复默认只清一项', () => {
  const saved = { projects: { a: { top: true } }, sections: [section] };
  const next = changeProject(saved, '', p => { p.name = '甲' });
  assert.deepEqual(changeProject(next, '', null), saved);
  assert.deepEqual(saved.projects, { a: { top: true } });
  assert.equal(visibleThread({ origin: 'scheduled' }, false, { archived: true }), false);
  assert.equal(visibleThread({ origin: 'app', archived: true }, false, {}), false);
  assert.equal(visibleThread({ origin: 'app', archived: true }, false, { archived: true }), true);
});
test('按自然日、创建时间、中文数字排序，保留后面的重要会话', () => {
  const now = new Date(2026, 11, 28, 8).getTime();
  const rows = Array.from({ length: 15 }, (_, id) => ({ id, title: '会话' + id, createdAt: id, updatedAt: now - id * 3600000 }));
  const list = prefs => projectRows(rows, prefs, now, false, id => id === 13);
  assert.equal(list({ within: 1 }).count, 9);
  assert.equal(list({}).visible.length, 11);
  assert.equal(list({}).more, true);
  const week = rows.map(t => ({ ...t, updatedAt: new Date(2026, 11, 28 - t.id).getTime() }));
  assert.equal(projectRows(week, { within: 7 }, now, false, () => false).count, 7);
  assert.equal(projectRows(week, { within: 30 }, now, false, () => false).count, 15);
  assert.equal(list({ sort: 'created' }).visible[0].id, 14);
  assert.deepEqual(list({ sort: 'name' }).visible.map(t => t.id), [0,1,2,3,4,5,6,7,8,9,13]);
  assert.equal(projectRows(rows, {}, now, true).visible.length, 15);
});

test('连续操作用最新值，前一笔失败只撤回那一笔', () => {
  const saved = { sidebar: { projects: { a: { name: '甲' } }, sections: [section] } };
  const first = { sidebarChange: s => changeProject(s, 'a', p => { p.top = true }) };
  const second = { sidebarChange: s => changeProject(s, 'a', p => { p.within = 7 }) };
  assert.deepEqual(preview(saved, [first, second], {}).sidebar.projects.a, { name: '甲', top: true, within: 7 });
  assert.deepEqual(preview(saved, [second], {}).sidebar.projects.a, { name: '甲', within: 7 });
  assert.deepEqual(saved.sidebar.projects.a, { name: '甲' });
});

test('分区只收一次，置顶优先，没读到的会话仍保留', () => {
  const a = { ...section, threads: ['a', 'b', 'missing'] };
  const b = { ...section, id: 's_87654321', threads: [] };
  const saved = { ...base, sections: [a, b] };
  const moved = moveThread(saved, 'a', b.id);
  assert.deepEqual(moved.sections.map(s => s.threads), [['b', 'missing'], ['a']]);
  assert.deepEqual(moveThread(moved, 'a', null).sections[1].threads, []);
  const rows = [{ id: 'a', members: [] }, { id: 'b', pinned: true }, { id: 'c' }];
  const { groups, rest } = groupSections(rows, saved.sections);
  assert.deepEqual(groups.get(a.id), [rows[0]]);
  assert.deepEqual(rest, rows.slice(1));
  assert.deepEqual(a.threads, ['a', 'b', 'missing']);
  assert.deepEqual(shiftSection(saved, b.id, -1).sections, [b, a]);
  assert.deepEqual(shiftSection(saved, a.id, 1).sections, [b, a]);
  const changed = changeProject(moveThread(deleteSection(saved, a.id), 'a', b.id), 'x', p => { p.top = true });
  const restored = restoreSection(changed, a, 0);
  assert.deepEqual(restored.sections.map(s => s.threads), [['b', 'missing'], ['a']]);
  assert.equal(restored.projects.x.top, true);
  assert.ok(validSidebar(restored));
});
test('满了就保留原来的分区和会话', () => {
  const full = { ...section, id: 's_87654321', threads: Array.from({ length: 1000 }, (_, i) => String(i)) };
  const saved = { ...base, sections: [section, full] };
  assert.equal(moveThread(saved, section.threads[0], full.id), saved);
  const limit = { ...base, sections: Array.from({ length: 30 }, (_, i) => ({ ...section, id: 's_' + String(i).padStart(8, '0'), threads: [] })) };
  assert.equal(restoreSection(limit, section, 0), limit);
})

test('列表显示、项目顺序和范围选择', () => {
  const sidebar = { ...base, projects: { a: { top: true, name: '甲', within: 1 } }, view: { within: 7, hide: ['time'], scheduled: true, sort: 'created' }, order: ['b'] };
  assert.ok(validSidebar(sidebar));
  for (const order of [['b','b'], ['constructor'], ['x'.repeat(201)], Array.from({length:301}, (_,i) => String(i))])
    assert.equal(validSidebar({ ...base, order }), false);
  for (const view of [null, { within: 6 }, { hide: ['name'] }, { scheduled: 1 }, { top: true }])
    assert.equal(validSidebar({ ...base, view }), false);
  assert.equal(mergedPrefs(sidebar, 'a').within, 1);
  assert.equal(mergedPrefs(sidebar, 'a').sort, 'created');
  const keys = projectOrder(sidebar, ['c','b','a']);
  assert.deepEqual(keys, ['a','b','c']);
  const next = reorder(sidebar, keys, 'b', 'a');
  assert.deepEqual(next.order, ['b','a','c']);
  assert.deepEqual(next.projects.a, { name:'甲', within:1 });
  assert.ok(sidebar.projects.a.top);
  assert.deepEqual(reorder(sidebar, keys, 'a', 'c', true).order, ['b','c','a']);
  assert.deepEqual(reorder(sidebar, keys, 'c', 'b').order, ['a','c','b']);
  assert.equal(reorder(sidebar, keys, 'a', 'a'), sidebar);
  assert.equal(reorder(sidebar, keys, 'a', '没有'), sidebar);
  assert.equal('order' in reorder(next, [], null), false);
  assert.deepEqual(rangeIds(keys, 'c','a'), keys);
  assert.deepEqual(rangeIds(keys, 'missing','a'), ['a']);
});

import { families } from '../web/sidebar.js';
const familyRows = [{ id: 'a', updatedAt: 1 }, { id: 'b', nestId: 'a', updatedAt: 2 }, { id: 'c', nestId: 'b', updatedAt: 3 }];
test('孙子按更新时间排，跨过缺失的父级，循环不丢行', () => {
  const [a,b,c] = familyRows;
  assert.deepEqual(families(familyRows, familyRows, [])[0].kids, [c,b]);
  assert.deepEqual(families([a,c], familyRows, [])[0].kids, [c]);
  assert.equal(families([c], familyRows, [])[0].id, 'c');
  const cycle = [{ ...a, nestId: 'b' }, b];
  assert.equal(families(cycle, cycle, []).length, 2);
});
test('置顶、分区和对比独立显示', () => {
  for (const extra of [{ pinned: true }, { members: ['x'] }, {}]) {
    const rows = [familyRows[0], { ...familyRows[1], ...extra }];
    assert.equal(families(rows, rows, Object.keys(extra).length ? [] : [{ threads: ['b'] }]).length, 2);
  }
});
test('十家限制、重要子项、折叠和最近天数', () => {
  const rows = [...familyRows, ...Array.from({ length: 10 }, (_, i) => ({ id: String(i), updatedAt: 2 }))];
  const roots = families(rows, rows, []);
  const show = (important, folds, prefs = {}) => projectRows(roots, prefs, 86400000, false, important, folds);
  assert.equal(show(() => false).visible.length, 12);
  assert.deepEqual(show(id => id === 'b', new Set(['a'])).visible.slice(0,2).map(t => t.id), ['a','b']);
  assert.equal(show(id => id === 'c', new Set(), { sort: 'created' }).visible.length, 13);
  const recent = [familyRows[0], { ...familyRows[1], updatedAt: 86400000 }, familyRows[2]];
  assert.deepEqual(projectRows(families(recent, recent, []), { within: 1 }, 86400000, true).visible.map(t => t.id), ['a','b']);
});
test('只有别的机器才有的项目按最近活动插进拖好的顺序，不沉到最底下，也不越过钉住的',()=>{
  const at={top:1,a:9,b:3,mac:7,old:0},latest=k=>at[k]
  assert.deepEqual(slipIn(['top','a','b','mac','old'],new Set(['mac','old']),latest,k=>k==='top'),['top','a','mac','b','old'])
  assert.deepEqual(slipIn(['a','b'],new Set,latest),['a','b'])
})
