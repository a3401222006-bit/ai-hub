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
    root.style = localStorage.getItem('style') || (localStorage.theme === 'light' ? 'claude-light' : 'claude-dark');
    root.fontSize = localStorage.fontSize || 'normal';
    root.density = localStorage.density || 'comfy';
    localStorage.style = root.style;
    localStorage.removeItem('theme');
  } catch { }
})();
