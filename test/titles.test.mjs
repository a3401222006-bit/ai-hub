import test from 'node:test';
import assert from 'node:assert/strict';
import { timeGroup, groupMode, cleanTitle, shortTime } from '../web/titles.js';

test('会话标题去掉系统塞的前缀，不丢用户的话', () => {
  assert.equal(cleanTitle('# Files mentioned by the user: ## a.pdf: C:/a.pdf ## My request for Codex: 帮我看看'), '帮我看看');
  assert.equal(cleanTitle('# Files mentioned by the user: ## 00_项目交'), '00_项目交（带文件的提问）');
  assert.equal(cleanTitle('## 背景'), '背景');
  assert.equal(cleanTitle('@"C:\\a b\\图.png" 这是什么'), '这是什么');
  assert.equal(cleanTitle('@"C:\\a b\\图.png"'), '图.png');
  assert.equal(cleanTitle('@"C:\\Users\\x'), '带文件的提问');
  assert.equal(cleanTitle('C# 和 #标签 怎么用'), 'C# 和 #标签 怎么用');
  for (const empty of ['', null, undefined, '  ']) assert.equal(cleanTitle(empty), '未命名');
});
test('列表时间：今天写几点，昨天、几天前，再早写日期', () => {
  const now = +new Date(2027, 0, 3, 0, 30), at = (...a) => shortTime(+new Date(...a), now);
  assert.equal(at(2027, 0, 3, 0, 5), '00:05');
  assert.equal(at(2027, 0, 2, 23, 59), '昨天');
  assert.equal(at(2026, 11, 28, 1), '6 天前');
  assert.equal(at(2026, 11, 27, 1), '2026/12/27');
  assert.equal(at(2027, 0, 5), '00:00');
  assert.equal(shortTime(0), '');
});

test('时间组按本地零点切，跨月跨年也一样', () => {
  const now = new Date(2026, 0, 3, 12).getTime();
  for (const [days, title] of [[0, '今天'], [1, '近 7 天'], [6, '近 7 天'], [7, '近 30 天'], [29, '近 30 天'], [30, '更早']]) {
    assert.equal(timeGroup(new Date(2026, 0, 3 - days).getTime(), now), title);
  }
  assert.equal(timeGroup(new Date(2026, 0, 3).getTime() - 1, now), '近 7 天');
});

test('只有 GPT 默认按项目，优先用记住的分法', () => {
  assert.equal(groupMode('codex'), 'project');
  for (const id of ['', 'claude', 'other']) assert.equal(groupMode(id), 'time');
  assert.equal(groupMode('codex', 'time'), 'time');
  assert.equal(groupMode('', 'project'), 'project');
});
