// 在自己的窗口里（launcher.cs）打开时，网页能请外壳帮的几件事；在普通浏览器里这些都不出现。
const host = globalThis.window?.chrome?.webview || null, hands = new Map();
export const inApp = !!host;
export const mac = inApp && /Macintosh/.test(navigator.userAgent); // launcher/mac/app.swift：没有托盘、水滴和管理员终端
// 正显示在别的机器上、经 SSH 嵌进来的那份界面里
export const embedded = !!globalThis.window && window.self !== window.top;
export const ask = (cmd, more = {}) => host?.postMessage({ cmd, ...more });
export const on = (event, fn) => hands.set(event, fn);
export const drop = files => host?.postMessageWithAdditionalObjects({ cmd: 'drop' }, files);
export let screenshot = false;
export let pages = false;
export let detachable = false;
export const panelOnly = inApp && !embedded && new URLSearchParams(window.location?.search).get('panel') === '1';
host?.addEventListener('message', e => {
  if (e.data?.event === 'prefs') pages = inApp && !embedded && e.data.pages === true;
  if (e.data?.event === 'prefs') {
    screenshot = inApp && !embedded && e.data.screenshot === true;
    detachable = inApp && !embedded && e.data.detachable === true && typeof BroadcastChannel === 'function';
    globalThis.window?.dispatchEvent?.(new Event('panelcapability'));
  }
  hands.get(e.data?.event)?.(e.data);
});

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
