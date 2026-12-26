import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeDrafts, decodeDrafts, states, canStop, tool } from '../web/ui.js';

test('草稿只留文字和选择，图片、报错和空条目不落盘', () => {
  const draft = { text: '原话', picked: true, model: 'm', effort: 'high', who: 'r:do' };
  const pics = [];
  pics.push(pics);
  const saved = encodeDrafts(new Map([
    ['a', { ...draft, pics, err: '错误' }], ['b', { text: '', picked: false, model: '旧模型' }],
    ['c', { text: '', who: 'p:codex' }], ['d', { text: '', picked: true }]
  ]));
  assert.deepEqual(JSON.parse(saved).a, draft);
  assert.deepEqual([...decodeDrafts(saved).keys()], ['a', 'c', 'd']);
});

test('最近 50 条，坏数据不影响其他草稿', () => {
  for (const raw of ['{', 'null', '[]', '123', undefined]) assert.equal(decodeDrafts(raw).size, 0);
  const map = new Map(Array.from({ length: 55 }, (_, i) => ['t' + i, { text: '字' }]));
  const result = decodeDrafts(encodeDrafts(map));
  assert.equal(result.size, 50);
  assert.equal(result.keys().next().value, 't5');
  const broken = decodeDrafts('{"a":null,"b":{"text":33},"c":{"text":"留着","who":"r:bad","pics":[1]}}');
  assert.deepEqual([...broken], [['c', { text: '留着' }]]);
});

test('新会话的群成员和主持人能恢复', () => {
  const d = { text: '', who: 'group', group: { members: ['claude', 'codex'], host: 'codex' } };
  assert.deepEqual(decodeDrafts(encodeDrafts(new Map([['__new__', d]]))).get('__new__'), d);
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
  assert.equal(tool('mcp__Claude_Browser__navigate'), '用浏览器');
});
