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
// 在列表上从右边缘往左滑，回到刚才的会话。系统自己认出这个动作时会取消触摸，这里就不会再动一次
export function edgeSwipe({ ready, go, width = () => innerWidth, target = document }) {
  let from = null;
  target.addEventListener('touchstart', e => {
    const t = e.touches[0];
    from = e.touches.length === 1 && t.clientX > width() - 30 && ready() ? [t.clientX, t.clientY] : null;
  }, { passive: true });
  target.addEventListener('touchcancel', () => { from = null }, { passive: true });
  target.addEventListener('touchend', e => {
    if (!from) return;
    const t = e.changedTouches[0], x = from[0] - t.clientX, y = Math.abs(t.clientY - from[1]);
    from = null;
    if (x > 50 && x > y * 1.5 && ready()) go();
  }, { passive: true });
}
