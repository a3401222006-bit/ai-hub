import test from 'node:test';
import assert from 'node:assert/strict';
import { backGesture } from '../web/back.js';

function phone({ state = null, narrow = true } = {}) {
  const p = { pages: [state], at: 0, reading: false, layers: 0, narrow };
  let pop;
  const history = {
    get state() { return p.pages[p.at] },
    pushState(s) { p.pages.length = ++p.at; p.pages.push(s) },
    replaceState(s) { p.pages[p.at] = s },
    back() { p.queued = true } // 真浏览器里晚一点才到
  };
  p.land = () => { if (p.queued) { p.queued = false; p.at--; pop() } };
  p.swipe = () => { if (!p.at) return false; p.at--; pop(); return true };
  p.forward = () => { p.at++; pop() };
  p.sync = backGesture({ history, listen: f => { pop = f }, narrow: () => p.narrow, reading: () => p.reading,
    setReading: on => { p.reading = on; p.sync() }, closeTop: () => p.layers > 0 && !!p.layers-- });
  p.open = () => { p.reading = true; p.sync() };
  p.button = () => { p.reading = false; p.sync() };
  return p;
}

test('滑一下回列表，往前滑又回到会话，列表上再滑没有上一页', () => {
  const p = phone();
  p.open(); p.sync();
  assert.equal(p.pages.length, 2, '同一次进会话只记一页');
  assert.ok(p.swipe()); assert.equal(p.reading, false);
  assert.equal(p.swipe(), false);
  p.forward(); assert.equal(p.reading, true);
  p.swipe(); assert.equal(p.reading, false);
});

test('先关叠在上面的层，再回列表', () => {
  const p = phone();
  p.open(); p.layers = 2;
  p.swipe(); assert.deepEqual([p.reading, p.layers], [true, 1]);
  p.swipe(); assert.deepEqual([p.reading, p.layers], [true, 0]);
  p.swipe(); assert.equal(p.reading, false);
});

test('点按钮返回不留空页；马上又点开别的也不会被弹出来', () => {
  const p = phone();
  p.open(); p.button(); p.land();
  assert.equal(p.at, 0);
  p.open(); p.button(); p.open(); p.land();
  assert.equal(p.reading, true);
  assert.equal(p.at, 1);
  p.swipe(); assert.equal(p.reading, false);
});

test('刷新后和宽屏都不受影响', () => {
  const p = phone({ state: { hubRead: true, other: 1 } });
  assert.deepEqual(p.pages[0], { hubRead: false, other: 1 });
  p.open(); assert.equal(p.pages.length, 2);
  const wide = phone({ narrow: false });
  wide.open(); assert.equal(wide.pages.length, 1);
  p.narrow = false; p.sync(); p.land(); // 横过来变宽：记录收掉，会话留着
  assert.deepEqual([p.at, p.reading], [0, true]);
});
