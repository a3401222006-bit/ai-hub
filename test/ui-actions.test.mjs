import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeTime, speechText, quoteText, mergeDraft, undoMatch } from '../web/ui.js';

test('时间跨日和分钟', () => {
  const now = +new Date(2026, 4, 2, 12);
  assert.equal(relativeTime(now, now), '刚刚');
  assert.equal(relativeTime(now - 180000, now), '3分钟前');
  assert.equal(relativeTime(now - 3600000, now), '11:00');
  assert.match(relativeTime(now - 86400000, now), /2026.*12:00/);
});
test('跳过代码和地址', () => {
  assert.equal(speechText('**读**[这里](https://a)\n~~~js\nx\n~~~\n结尾'), '读这里\n\n结尾');
});
test('引用保留原稿', () => {
  assert.equal(mergeDraft(quoteText('全文', '甲\n乙'), '原稿'), '> 甲\n> 乙\n\n原稿');
  assert.equal(quoteText('字'.repeat(201)), '> ' + '字'.repeat(200) + '\n\n');
});
test('轮次和用户消息双向唯一', () => {
  const u = { createdAt: 5000 }, r = { startedAt: 5100, canUndo: true };
  assert.equal(undoMatch(u, [u], [r]), r);
  for (const runs of [[r,r], [{ ...r, startedAt: 9000 }], [{ ...r, canUndo: false }], [{ ...r, undone: true }]]) {
    assert.equal(undoMatch(u, [u], runs), undefined);
  }
  assert.equal(undoMatch(u, [u,u], [r]), undefined);
});
