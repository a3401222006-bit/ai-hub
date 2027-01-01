// 手机经 http 地址打开时，浏览器不给这两样
crypto.randomUUID ??= () => ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => {
  const box = document.createElement('textarea'), back = document.activeElement;
  box.value = text; box.style.cssText = 'position:fixed;opacity:0;font-size:16px';
  let ok;
  try {
    (document.querySelector('dialog[open]') || document.body).append(box);
    box.select();
    ok = document.execCommand('copy');
  } finally { box.remove(); back?.focus?.({ preventScroll: true }) }
  if (!ok) throw Error('copy');
} } });
(() => {
  const root = document.documentElement.dataset;
  root.style = 'claude-dark';
  let code = new URLSearchParams(location.search).get('lang');
  if (!code) try { code = localStorage.language } catch {}
  if (!code || code === 'auto') {
    const first = navigator.languages.find(x => /^(zh|en|ja|ko|es|fr|de|pt|ru)(-|$)/i.test(x));
    code = /^zh(?!-(tw|hk|mo|hant))/i.test(first) ? 'zh-CN' : 'en';
  }
  // 换语言重新载入：旧画面先盖着，等新画面摆好再揭（relang.js），最多盖 4 秒
  addEventListener('pagereveal', e => {
    let back; try { back = sessionStorage.relang } catch {}
    if (!e.viewTransition) return;
    if (!back) return e.viewTransition.skipTransition();
    window.cover = e.viewTransition;
    document.documentElement.classList.add('covered');
    document.documentElement.style.visibility = ''; // 藏着的话旧画面也跟着看不见
    const done = () => document.documentElement.classList.remove('covered');
    e.viewTransition.finished.then(done, done);
  });
  if (code !== 'zh-CN') {
    document.documentElement.style.visibility = 'hidden';
    setTimeout(() => { document.documentElement.style.visibility = '' }, 5000);
  }
  try {
    root.look = localStorage.getItem('style') || (localStorage.theme === 'light' ? 'claude-light' : 'claude-dark');
    root.style = root.look !== 'auto' ? root.look : matchMedia('(prefers-color-scheme: light)').matches ? 'claude-light' : 'claude-dark';
    root.fontSize = localStorage.fontSize || 'normal';
    root.density = localStorage.density || 'comfy';
    addEventListener('storage', e => { if (e.key === 'fontSize') root.fontSize = e.newValue || 'normal' }); // 别的窗口改了
    localStorage.style = root.look;
    localStorage.removeItem('theme');
  } catch { }
})();
