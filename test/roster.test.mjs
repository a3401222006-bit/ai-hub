import test from 'node:test';
import assert from 'node:assert/strict';
import { NAME, PROVIDERS, BUILTINS, updateRoster, colorOf, tone, canRead } from '../web/roster.js';
import { clean } from '../web/ui.js';
import { artwork } from '../web/faces.js';
import { TARGETS, usableTargets } from '../web/palette.js';

const extra = { id: 'my-ai', name: '小助手', color: '#aabbcc', canReadOnly: true, ready: true };
test('名单原地更新，拦下保留字和不安全的样式', () => {
  const names = NAME, providers = PROVIDERS, targets = TARGETS;
  updateRoster([extra, { id: 'bad{}' }, { id: 'review' }, { id: 'claude', name: '假名字' }]);
  assert.deepEqual(providers, [...BUILTINS, extra.id]);
  assert.equal(names[extra.id], extra.name);
  assert.equal(names.claude, 'Claude');
  assert.equal(colorOf(extra.id, extra.color), extra.color);
  assert.match(colorOf(extra.id, '#abc;}'), /^#[0-9a-f]{6}$/);
  assert.equal(colorOf(extra.id, '#abc;}'), colorOf(extra.id));
  updateRoster([]);
  assert.deepEqual(targets, [...BUILTINS, 'group', 'compare']);
  assert.equal(names[extra.id], undefined);
});
test('颜色够亮就用原色，太暗掺白，浅色主题掺黑', () => {
  assert.equal(tone('#4a86ff'), '#4a86ff');
  assert.equal(tone('#000000').length, 7);
  assert.notEqual(tone('#102030'), '#102030');
  assert.notEqual(tone('#4a86ff', false), '#4a86ff');
  assert.equal(tone('#102030', false), '#102030');
});
test('移除后草稿退回默认，文字保留', () => {
  updateRoster([extra]);
  const draft = { who: 'p:my-ai', text: '接着说' };
  const group = { who: 'group', text: '大家好', group: { members: ['claude', extra.id], host: extra.id } };
  assert.deepEqual(clean('__new__', draft), draft);
  assert.deepEqual(clean('__new__', group), group);
  updateRoster([]);
  assert.deepEqual(clean('__new__', { ...draft, picked: true, model: 'old' }), { text: draft.text });
  assert.deepEqual(clean('__new__', group), { text: group.text });
});
test('外来的脸固定借用一份内置画稿', () => {
  for (const id of BUILTINS) assert.equal(artwork(id), id);
  assert.ok(BUILTINS.includes(artwork(extra.id)));
  assert.equal(artwork(extra.id), artwork(extra.id));
});
test('命令面板群聊允许非只读，至少两家只读才可对比', () => {
  updateRoster([extra, { id: 'writer', name: '写手', ready: true }]);
  assert.equal(canRead('writer'), false);
  assert.deepEqual(usableTargets(['writer', extra.id]), [extra.id, 'writer', 'group']);
  assert.deepEqual(usableTargets(['claude', extra.id]), ['claude', extra.id, 'group', 'compare']);
  updateRoster([]);
});
