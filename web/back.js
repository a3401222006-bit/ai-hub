// 手机从屏幕边缘滑动、Android 的返回键，走的都是浏览器的「后退」。
// 会话、右侧栏、弹窗每打开一层就多记一页：iPhone 滑动时会先放出上一页的画面，少记一层就会闪到别处再跳回来。
// layers()：现在开着的层，从下到上；shut(层) 关掉它；reopen(层) 往前滑时再打开，做不到就返回 false。
export function backGesture({ layers, shut, reopen, history = window.history, listen = f => addEventListener('popstate', f), id = String(Math.random()) }) {
  let leaving = false; // 点按钮关掉的：多记的那几页也要退掉，这次后退不算用户滑的
  const mine = () => history.state?.hubPage === id ? history.state : null; // 刷新以前留下的不认
  const depth = () => mine()?.hubDepth ?? 0;
  function sync() {
    if (leaving) return;
    const want = layers(), have = depth();
    for (let n = have; n < want.length; n++) history.pushState({ ...history.state, hubPage: id, hubDepth: n + 1, hubLayer: want[n] }, '');
    if (want.length < have) { leaving = true; history.go(want.length - have) }
  }
  listen(() => {
    if (leaving) { leaving = false; return sync() }
    const have = depth(), layer = mine()?.hubLayer;
    if (have > layers().length) reopen(layer);
    else for (let open = layers(); open.length > have; ) {
      shut(open.at(-1));
      const left = layers();
      if (left.length >= open.length) break; // 有没存的东西，没关成
      open = left;
    }
    sync();
  });
  sync();
  return sync;
}
// 屏幕中间横着滑也算：往右滑是返回，往左滑是往前。从最左边滑归系统管，系统认出动作时会取消触摸，两边不会各退一次
export function swipes({ back, forward, width = () => innerWidth, target = document, now = () => performance.now(), selecting = () => !!String(getSelection()) }) {
  let from = null;
  const drop = () => { from = null };
  const on = (type, run) => target.addEventListener(type, run, { passive: true });
  on('touchstart', e => {
    const t = e.touches[0];
    from = e.touches.length === 1 && t.clientX > 24 && !selecting() ? { x: t.clientX, y: t.clientY, at: now(), el: e.target } : null;
  });
  on('touchmove', e => {
    if (!from || from.sure) return;
    const t = e.touches[0], x = t.clientX - from.x, y = Math.abs(t.clientY - from.y);
    if (Math.max(Math.abs(x), y) < 10) return;
    // 先竖着动的是在翻页；表格、代码块自己还能往那边滚，就让它滚
    if (Math.abs(x) < y * 1.5 || busy(from.el, x)) drop(); else from.sure = true;
  });
  on('touchcancel', drop);
  on('touchend', e => {
    const f = from; drop();
    if (!f?.sure) return;
    const t = e.changedTouches[0], x = t.clientX - f.x, y = Math.abs(t.clientY - f.y);
    if (Math.abs(x) < Math.min(70, width() * .2) || Math.abs(x) < y * 1.5 || now() - f.at > 800 || selecting()) return;
    (x > 0 ? back : forward)();
  });
}
function busy(node, x) {
  if (node.closest?.('input[type=range],canvas,.xterm')) return true;
  for (; node && node !== document.body; node = node.parentElement) {
    if (node.scrollWidth <= node.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(node).overflowX)) continue;
    if (x > 0 ? node.scrollLeft > 1 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
  }
  return false;
}
