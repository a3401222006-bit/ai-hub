(() => {
  const root = document.documentElement.dataset;
  root.style = 'claude-dark';
  try {
    root.style = localStorage.getItem('style') || (localStorage.theme === 'light' ? 'claude-light' : 'claude-dark');
    root.fontSize = localStorage.fontSize || 'normal';
    root.density = localStorage.density || 'comfy';
    localStorage.style = root.style;
    localStorage.removeItem('theme');
  } catch { }
})();
