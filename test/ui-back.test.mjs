import test from 'node:test';
import assert from 'node:assert/strict';
import { backGesture, swipes } from '../web/back.js';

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

test('中间横着滑：往右返回、往左往前；竖着、太短、太慢、选着字、系统接手、表格自己能滚时都不算', t => {
  const on = {}, hits = [], box = (left, more = {}) => ({ scrollWidth: 900, clientWidth: 300, scrollLeft: left, ...more });
  const old = [globalThis.getComputedStyle, globalThis.document];
  globalThis.getComputedStyle = () => ({ overflowX: 'auto' }); globalThis.document = { body: {} };
  t.after(() => { [globalThis.getComputedStyle, globalThis.document] = old });
  let time = 0, picked = false;
  swipes({ back: () => hits.push('返回'), forward: () => hits.push('往前'), width: () => 400, now: () => time, selecting: () => picked,
    target: { addEventListener: (k, f) => { on[k] = f } } });
  const drag = (x, x2, { y = 0, ms = 200, cancel, el = { scrollWidth: 300, clientWidth: 300 }, fingers = 1 } = {}) => {
    hits.length = 0;
    on.touchstart({ target: el, touches: Array(fingers).fill({ clientX: x, clientY: 100 }) });
    on.touchmove({ touches: [{ clientX: x + (x2 - x) / 2, clientY: 100 + y / 2 }] });
    if (cancel) on.touchcancel();
    time += ms;
    on.touchend({ changedTouches: [{ clientX: x2, clientY: 100 + y }] });
    return hits.join();
  };
  assert.equal(drag(150, 300), '返回');
  assert.equal(drag(300, 150), '往前');
  for (const o of [{ y: 200 }, { ms: 2000 }, { cancel: true }, { fingers: 2 }]) assert.equal(drag(150, 300, o), '', JSON.stringify(o));
  assert.equal(drag(150, 190), ''); assert.equal(drag(10, 200), '');
  picked = true; assert.equal(drag(150, 300), ''); picked = false;
  assert.equal(drag(150, 300, { el: box(200) }), '', '表格还能往回滚');
  assert.equal(drag(150, 300, { el: box(0) }), '返回', '表格已经在最左边');
  assert.equal(drag(300, 150, { el: box(0) }), '');
});
