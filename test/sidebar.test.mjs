import test from 'node:test';
import assert from 'node:assert/strict';
import { preview } from '../web/settings.js';
import { validSidebar } from '../server/settings.mjs';
import { projectRows, visibleThread, changeProject } from '../web/sidebar.js';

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
