import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeTime, speechText, quoteText, undoMatch } from '../web/ui.js';

test('时间跨日和分钟', () => {
  const now = +new Date(2026, 4, 2, 12);
  assert.equal(relativeTime(now, now), '刚刚');
  assert.equal(relativeTime(now - 180000, now), '3分钟前');
  assert.equal(relativeTime(now - 3600000, now), '11:00');
  assert.match(relativeTime(now - 86400000, now), /5月1日 12:00/);
});
test('跳过代码和地址', () => {
  assert.equal(speechText('开头\n\t~~~js\n代码\n\t~~~\n结尾'), '开头\n\n结尾');
  assert.equal(speechText('开头\n~~~js\nx\n~~~~\n结尾'), '开头\n\n结尾');
  assert.equal(speechText('**读**[这里](https://a)\n~~~js\nx\n~~~\n结尾'), '读这里\n\n结尾');
});
test('朗读保留网址后分号隔开的正文', () => {
  assert.equal(speechText('见 https://example.org；记得保存。'), '见 ；记得保存。');
});
test('末行刚开始的代码块不朗读语言名', () => {
  assert.equal(speechText('示例\n```python'), '示例');
});
test('引用保留原稿', () => {
  assert.equal(quoteText('甲\r\n乙'), '> 甲\n> 乙\n\n');
  assert.equal(quoteText('全文', '甲\n乙'), '> 甲\n> 乙\n\n');
  assert.equal(quoteText('字'.repeat(201)), '> ' + '字'.repeat(200) + '\n\n');
});
test('按起止时间找这一轮，插话和对不准的不给撤回', () => {
  const run = { id: 1, startedAt: 10000, endedAt: 60000, canUndo: true };
  const at = createdAt => ({ createdAt }), users = [at(5000), at(22000), at(40000), at(70000)];
  assert.equal(undoMatch(users[1], users, [run]), run);
  for (const u of [users[0], users[2], users[3]]) assert.equal(undoMatch(u, users, [run]), undefined);
  assert.equal(undoMatch(users[2], [users[2]], [run], 39000), undefined, '开头那句还没加载');
  assert.equal(undoMatch(users[1], users, [run], 5000), run);
  assert.equal(undoMatch(users[1], [...users, at(22000)], [run]), undefined, '同一时刻有两句');
  assert.equal(undoMatch(users[1], users, [run, { ...run, id: 2 }]), undefined);
  assert.equal(undoMatch(users[1], users, [{ ...run, undone: true }]), undefined);
});
