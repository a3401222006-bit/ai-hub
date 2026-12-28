(() => {
  const root = document.documentElement.dataset;
  root.style = 'claude-dark';
  let code = new URLSearchParams(location.search).get('lang');
  if (!code) try { code = localStorage.language } catch {}
  if (!code || code === 'auto') {
    const first = navigator.languages.find(x => /^(zh|en|ja|ko|es|fr|de|pt|ru)(-|$)/i.test(x));
    code = /^zh(?!-(tw|hk|mo|hant))/i.test(first) ? 'zh-CN' : 'en';
  }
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
