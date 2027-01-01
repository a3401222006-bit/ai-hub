import test from 'node:test';
import assert from 'node:assert/strict';
import { backGesture, edgeSwipe } from '../web/back.js';

function phone({ state = null } = {}) {
  const p = { pages: [state], at: 0, open: [], narrow: true, stuck: false, log: [] };
  let pop, queued = 0;
  const history = {
    get state() { return p.pages[p.at] },
    pushState(s) { p.pages.length = ++p.at; p.pages.push(s) },
    go(n) { queued = n } // 真浏览器里晚一点才到
  };
  p.land = () => { if (queued) { p.at += queued; queued = 0; pop() } };
  p.swipe = () => { if (!p.at) return false; p.at--; pop(); return true };
  p.forward = () => { p.at++; pop() };
  p.sync = backGesture({ history, listen: f => { pop = f }, layers: () => p.narrow ? [...p.open] : [],
    shut: () => { if (!p.stuck) p.open.pop() }, reopen: x => { if (x !== 'dialog') p.open.push(x) } });
  p.show = (...list) => { p.open = list; p.sync() };
  return p;
}

test('会话和右侧栏各占一页：滑一次只退一层，不用再补一页', () => {
  const p = phone();
  p.show('page'); p.sync(); p.show('page', 'panel');
  assert.equal(p.pages.length, 3);
  p.swipe();
  assert.deepEqual([p.open, p.at, p.pages.length], [['page'], 1, 3]);
  p.swipe();
  assert.deepEqual([p.open, p.at], [[], 0]);
  assert.equal(p.swipe(), false);
  p.forward(); assert.deepEqual(p.open, ['page']);
  p.forward(); assert.deepEqual(p.open, ['page', 'panel']);
});

test('点按钮关掉的也退掉那几页；马上又点开别的不会被弹出来', () => {
  const p = phone();
  p.show('page', 'panel'); p.show(); p.land();
  assert.equal(p.at, 0);
  p.show('page'); p.show(); p.show('page'); p.land();
  assert.deepEqual([p.open, p.at], [['page'], 1]);
  p.show('page', 'dialog'); p.show('page'); p.land();
  assert.deepEqual([p.open, p.at], [['page'], 1]);
});

test('没关成就留在原地；弹窗关了不会往前滑又冒出来', () => {
  const p = phone();
  p.show('page', 'dialog'); p.stuck = true; p.swipe();
  assert.deepEqual([p.open, p.at], [['page', 'dialog'], 2]);
  p.stuck = false; p.swipe(); p.forward(); p.land();
  assert.deepEqual([p.open, p.at], [['page'], 1]);
});

test('一次退两层、刷新前留下的记录、变宽都不乱', () => {
  const p = phone({ state: { hubPage: '旧的', hubDepth: 2, other: 1 } });
  p.show('page', 'panel');
  assert.equal(p.pages[2].other, 1);
  p.at = 1; p.swipe();
  assert.deepEqual(p.open, []);
  p.show('page'); p.narrow = false; p.sync(); p.land();
  assert.deepEqual([p.at, p.open], [0, ['page']]);
});

test('右边缘往左滑才算；竖着滑、中间滑、系统接手了都不算', () => {
  const on = {}, hits = [];
  edgeSwipe({ ready: () => true, go: () => hits.push(1), width: () => 400, target: { addEventListener: (k, f) => { on[k] = f } } });
  const drag = (x, y, x2, y2, cancel) => {
    on.touchstart({ touches: [{ clientX: x, clientY: y }] });
    if (cancel) on.touchcancel();
    on.touchend({ changedTouches: [{ clientX: x2, clientY: y2 }] });
  };
  drag(200, 100, 50, 100); drag(390, 100, 330, 300); drag(390, 100, 370, 100); drag(390, 100, 200, 100, true);
  assert.equal(hits.length, 0);
  drag(390, 100, 200, 120);
  assert.equal(hits.length, 1);
});
