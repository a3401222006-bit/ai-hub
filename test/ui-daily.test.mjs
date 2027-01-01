import test from 'node:test';
import assert from 'node:assert/strict';
import { toolPics, toolText, backupDrafts, restoreDrafts } from '../web/ui.js';

test('草稿跟随备份轮换，重连不会再次覆盖，旧备份没有快照就保留原稿', () => {
  const storage = {
    getItem(key) { return this[key] ?? null },
    setItem(key, value) { this[key] = value },
    removeItem(key) { delete this[key] },
    'hub:draft:a': 'old', 'hub:backup:gone': '{}', 'hub:cwd': 'project'
  };
  backupDrafts(storage, { file: 'one', files: ['one'] });
  assert.equal(storage['hub:backup:gone'], undefined);
  storage['hub:draft:a'] = 'new';
  storage['hub:draft:b'] = 'added';
  assert.equal(restoreDrafts(storage, { file: 'missing', id: 'x' }), false);
  assert.equal(storage['hub:draft:a'], 'new');
  assert.equal(restoreDrafts(storage, { file: 'one', id: 'y' }), true);
  assert.equal(storage['hub:draft:a'], 'old');
  assert.equal(storage['hub:draft:b'], undefined);
  assert.equal(storage['hub:cwd'], 'project');
  storage['hub:draft:a'] = 'edited';
  assert.equal(restoreDrafts(storage, { file: 'one', id: 'y' }), false);
  assert.equal(storage['hub:draft:a'], 'edited');
});
test('截图排在长文字前，截断也能数', () => {
  const s = JSON.stringify([{type:'image'}, {type:'image'}, {text:'x'.repeat(5000)}]);
  assert.equal(toolPics(s.slice(0, 4000)), 2);
  assert.equal(toolText(s), 'x'.repeat(5000));
  const odd = JSON.stringify([{type:'image'}, {text:'留着'}, {meta:{type:'image'}}]);
  assert.equal(toolPics(odd), 1);
  assert.ok(toolText(odd).startsWith('留着'));
});

import { setMd, splitMd } from '../web/md.js';

test('streaming markdown preserves settled nodes and handles rewrites', () => {
  const rec = { body: { append() {} }, segs: [] };
  const render = () => ({ childNodes: [{ classList: { contains: () => false }, remove() {} }] });
  const parts = ['a\n\nb', 'a\n\nb\n\n~~~js\nx', 'a\n\nb\n\n~~~js\nx\n~~~\nend', 'changed'];
  let first;
  for (const part of parts) {
    setMd(rec, part, null, render);
    assert.deepEqual(rec.segs.map(s => s.text), splitMd(part));
    if (first && part.startsWith('a')) assert.equal(rec.segs[0].nodes[0], first);
    first = rec.segs[0].nodes[0];
  }
});

import { decodeDrafts, states, canStop, tool } from '../web/ui.js';
import { afterSend, mergeDraft, mergeRunning, rowIndex, canResume, recent } from '../web/ui.js';
import { codeBlock, closesFence } from '../web/md.js';

test('按保存时间取最近五十份，和键的遍历顺序无关', () => {
  const drafts = new Map(Array.from({ length: 51 }, (_, i) => [String(i), { text: '字', savedAt: 51 - i }]));
  assert.deepEqual(recent(drafts).map(([id]) => id), [...drafts.keys()].slice(0, 50).reverse());
});

test('发送成功只清用过的选择，保留下一稿和新选的模型', () => {
  const sent = { who: 'p:codex', picked: true, model: 'm', effort: 'high', text: '原话' };
  const next = { ...sent, text: '下一句', model: 'other' };
  assert.deepEqual(afterSend(next, sent, true, false), next);
  assert.deepEqual(afterSend({ ...sent, text: '下一句' }, sent, true, true), { text: '下一句', model: 'm', effort: 'high', picked: false });
  assert.equal(afterSend(sent, sent, false, true).picked, true);
});

test('恢复和退回只加一次原文，已交付时不添空行，暂时缺的模型和强度保留', () => {
  const next = { text: '下一句', picked: true, model: 'offline', effort: 'high' };
  assert.deepEqual(mergeDraft(next, '原文'), { ...next, text: '原文\n下一句' });
  assert.deepEqual(mergeDraft(next, ''), next);
  assert.equal(mergeDraft(undefined, '原文').text, '原文');
  assert.equal(next.text, '下一句');
});

test('运行和停止都以请求发出后的事件为准', () => {
  assert.deepEqual(mergeRunning(['a', 'c'], new Map([['a', false], ['b', true]])), new Set(['c', 'b']));
  assert.equal(mergeRunning(['a'], new Map([['a', false]])).size, 0);
});

test('命令面板开着或已经切走时放弃恢复', () => {
  assert.equal(canResume(0, null), true);
  assert.equal(canResume(0, {}), false);
  assert.equal(canResume(1, null), false);
});

test('方向键从当前会话走，折起或筛掉时找不到行', () => {
  const rows = ['a', 'b', 'c'].map(id => ({ dataset: { id } }));
  assert.equal(rowIndex(rows, 'c'), 2);
  assert.equal(rowIndex(rows, 'a'), 0);
  assert.equal(rowIndex(rows, 'd'), -1);
});

test('围栏必须同符号、足够长，末尾只能有空白', () => {
  for (const line of ['~~~js', '~~', '```', '~~~ ~']) assert.equal(closesFence(line, '~~~'), false);
  assert.equal(closesFence('  ~~~~~  ', '~~~'), true);
  assert.deepEqual(codeBlock(['~~~~js', '~~~', '~~~~x', '~~~~~', '之后']), { text: '~~~\n~~~~x', end: 4 });
});

test('最近 50 条，坏数据不影响其他草稿', () => {
  for (const raw of ['{', 'null', '[]', '123', undefined]) assert.equal(decodeDrafts(raw).size, 0);
  const map = new Map(Array.from({ length: 55 }, (_, i) => ['t' + i, { text: '字' }]));
  const result = decodeDrafts(JSON.stringify(Object.fromEntries(recent(map))));
  assert.equal(result.size, 50);
  assert.equal(result.keys().next().value, 't5');
  const broken = decodeDrafts('{"a":null,"b":{"text":33},"c":{"text":"留着","who":"r:bad","pics":[1]}}');
  assert.deepEqual([...broken], [['c', { text: '留着' }]]);
});

test('新会话的群成员和主持人能恢复', () => {
  const d = { text: '', who: 'group', group: { members: ['claude', 'codex'], host: 'codex' } };
  assert.deepEqual(decodeDrafts(JSON.stringify({ __new__: d })).get('__new__'), d);
});

test('左栏按优先级只给一个状态', () => {
  const items = ['error', 'needs_you', 'done'].map(kind => ({ threadId: 'a', kind }));
  assert.equal(states(items, ['a']).get('a'), 'running');
  assert.equal(states(items, []).get('a'), 'needs_you');
  assert.equal(states(items.filter(i => i.kind !== 'needs_you'), []).get('a'), 'error');
  assert.equal(states(items.slice(-1), []).get('a'), 'done');
  assert.equal(states([], []).size, 0);
});

test('Esc 只在能停止、没有弹层、没有别的输入和草稿时生效', () => {
  assert.equal(canStop({ visible: true }), true);
  for (const block of [{ visible: false }, { disabled: true }, { text: ' ' }, { pictures: 1 },
    { dialog: true }, { popup: true }, { otherInput: true }]) {
    assert.equal(canStop({ visible: true, ...block }), false);
  }
});

test('工具名合并同义词，隐藏内部名', () => {
  assert.equal(tool('exec_command'), tool('Bash'));
  assert.equal(tool('apply_patch'), tool('Edit'));
  assert.equal(tool('mcp__server__read_file'), '其他工具');
  assert.equal(tool('unknown_tool'), '其他工具');
  assert.equal(tool('Example'), '其他工具');
  assert.equal(tool('看天气'), '看天气');
  assert.equal(tool('mcp__Claude_Browser__navigate'), '使用浏览器');
});


import { foldedGroups, flowGroups, hiddenSteps, noticeDelay } from '../web/ui.js';

test('折叠记住项目名，坏记录不会挡住会话', () => {
  assert.deepEqual([...foldedGroups('["项目一",2,"项目一","置顶"]')], ['项目一', '置顶']);
  for (const raw of ['', 'null', '{}', '"abc"']) assert.equal(foldedGroups(raw).size, 0);
});

test('按本地日历分组，跨年仍算最近七天', () => {
  const days = [3, 2, -3, -4, -5, -40].map(day => ({ updatedAt: +new Date(2026, 0, day) }));
  const groups = flowGroups(days, +new Date(2026, 0, 3, 12));
  assert.deepEqual(groups.map(g => [g.label, g.month, g.rows.length]), [
    ['今天', false, 1], ['昨天', false, 1], ['最近 7 天', false, 1], ['2025年12月', true, 2], ['2025年11月', true, 1]
  ]);
});

test('超过八步才收起，展开后追加步骤也全部显示', () => {
  assert.equal(hiddenSteps(8, false), 0);
  assert.equal(hiddenSteps(9, false), 4);
  assert.equal(hiddenSteps(16, true), 0);
});

test('提示悬停或有焦点时暂停，离开后按原时长消失', () => {
  assert.equal(noticeDelay(6000, false, false), 6000);
  assert.equal(noticeDelay(8000, true, false), null);
  assert.equal(noticeDelay(8000, false, true), null);
  assert.equal(noticeDelay(8000, false, false), 8000);
});
