// 在自己的窗口里（launcher.cs）打开时，网页能请外壳帮的几件事；在普通浏览器里这些都不出现。
export const framed = !!globalThis.window && window.self !== window.top;
// 只显示一个会话：右侧栏里的侧边会话，或拆出来的小窗
export const only = /^[\w.-]{1,100}$/.exec(new URLSearchParams(globalThis.window?.location?.search).get('only') ?? '')?.[0] || '';
// 只显示「新会话」那一页时，先选好谁来答、哪个项目
const asked = only === '__new__' && new URLSearchParams(window.location.search);
export const begin = asked && { who: /^[\w.-]{1,100}$/.exec(asked.get('who') ?? '')?.[0] || '', project: (asked.get('project') || '').slice(0, 300) };
const host = only && framed ? null : globalThis.window?.chrome?.webview || null, hands = new Map();
export const inApp = !!host;
export const mac = inApp && /Macintosh/.test(navigator.userAgent); // launcher/mac/app.swift：没有托盘、水滴和管理员终端
// 正显示在别的机器上、经 SSH 嵌进来的那份界面里。只显示一个会话的也照它办：没有更新、设备这些
export const embedded = framed || !!only;
// 嵌在里面的那页，焦点在外面那半边时也算正看着
export const focused = () => {
  if (only && framed) try { return window.parent.document.hasFocus() } catch { } // 嵌在别的机器的总管里时，外面那层看不到
  return document.hasFocus();
};
export const ask = (cmd, more = {}) => host?.postMessage({ cmd, ...more });
export const on = (event, fn) => hands.set(event, fn);
export const drop = files => host?.postMessageWithAdditionalObjects({ cmd: 'drop' }, files);
export let screenshot = false;
export let pages = false;
export let detachable = false;
export let sides = false; // 外壳会开侧边会话的小窗
export const panelOnly = inApp && !embedded && new URLSearchParams(window.location?.search).get('panel') === '1';
host?.addEventListener('message', e => {
  if (e.data?.event === 'prefs') pages = inApp && !embedded && e.data.pages === true;
  if (e.data?.event === 'prefs') {
    sides = inApp && !framed && e.data.sides === true;
    screenshot = inApp && !embedded && e.data.screenshot === true;
    detachable = inApp && !embedded && e.data.detachable === true && typeof BroadcastChannel === 'function';
    globalThis.window?.dispatchEvent?.(new Event('panelcapability'));
  }
  hands.get(e.data?.event)?.(e.data);
});

// 去总管主窗口里打开一个会话
const talk = typeof BroadcastChannel === 'function' && globalThis.window ? new BroadcastChannel('hub-open') : null;
talk?.unref?.(); // 测试里别拖着不退
export function openInMain(id) {
  if (framed) try { if (window.parent.hubOpen) return window.parent.hubOpen(id) } catch { return window.parent.postMessage({ hubOpen: id }, '*') }
  talk?.postMessage(id);
  ask('main-focus');
}
export function onOpen(run) {
  window.hubOpen = run;
  if (talk) talk.onmessage = e => { if (/^[\w.-]{1,100}$/.test(e.data)) run(e.data) };
}
// 浏览器对同一个地址最多同时连六条，嵌在里面的就借外面那条推送用；自己没了要把挂上去的摘下来
export function stream() {
  let source;
  if (framed && only) try { source = window.parent.hubEvents ??= new window.parent.EventSource('/api/events') } catch { }
  if (!source) return only ? new EventSource('/api/events') : window.hubEvents = new EventSource('/api/events?ui=1');
  const stop = new AbortController();
  window.addEventListener('pagehide', () => stop.abort());
  return {
    addEventListener(type, run) { if (type !== 'panel' && type !== 'backup') source.addEventListener(type, e => { if (type !== 'open' || !e.data) run(e) }, { signal: stop.signal }) },
    dispatchEvent: () => {}
  };
}

// 标题栏跟着左栏的颜色走，换配色就告诉外壳
export function followTheme() {
  if (!host) return;
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  let last = '';
  const tell = () => {
    cv.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--side').trim() || '#1f1e1d';
    cv.fillRect(0, 0, 1, 1);
    const bg = '#' + [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
    if (bg !== last) ask('theme', { bg: last = bg });
  };
  new MutationObserver(tell).observe(document.documentElement, { attributes: true, attributeFilter: ['data-style'] });
  tell();
}
// 拖进来的不是图片的文件：把完整路径写进输入框
export const quotePaths = list => list.map(p => /\s/.test(p) ? '"' + p + '"' : p).join(' ') + ' ';
