// 手机从屏幕边缘滑动、Android 的返回键，走的都是浏览器的「后退」。
// 进了会话就多记一页，后退时先关叠在最上面的那层，都没有再回到列表。
export function backGesture({ reading, setReading, closeTop, narrow, history = window.history, listen = f => addEventListener('popstate', f) }) {
  let leaving = false; // 点了返回按钮：多记的那页也要退掉，这次后退不算用户滑的
  const here = () => history.state?.hubRead === true;
  const push = () => history.pushState({ ...history.state, hubRead: true }, '');
  function sync() {
    if (leaving) return;
    const want = reading() && narrow();
    if (want && !here()) push();
    else if (!want && here()) { leaving = true; history.back() }
  }
  listen(() => {
    if (leaving) { leaving = false; return sync() }
    if (!narrow()) return sync();
    if (here()) { if (!reading()) setReading(true); return } // 往前滑，回到刚才那个会话
    if (!reading()) return;
    if (closeTop()) push(); else setReading(false);
  });
  // 刷新后记录还在，页面却是新的：先抹平再算
  if (here() && !reading()) history.replaceState({ ...history.state, hubRead: false }, '');
  sync();
  return sync;
}
