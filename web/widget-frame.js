(() => {
  const root = document.documentElement;
  // 只有第一次握手用公开的 postMessage，之后都走这条线：演示要是自己跳去别的网页，线就断了，那个网页冒充不了
  const { port1, port2 } = new MessageChannel();
  const post = (type, data) => port1.postMessage({ type, ...data });
  window.sendPrompt = prompt => post('prompt', { prompt });
  window.openLink = url => post('link', { url });
  const openai = window.openai = {
    theme: root.dataset.mode, widgetState: null,
    async sendFollowUpMessage({ prompt, title }) { post('prompt', { prompt, title }) },
    async setWidgetState(state) { openai.widgetState = state; post('state', { state: JSON.stringify(state ?? null) }) }
  };
  port1.onmessage = e => {
    const d = e.data;
    if (d?.type !== 'init' || typeof d.dark !== 'boolean' || !d.vars) return;
    for (const [k, v] of Object.entries(d.vars)) if (k.startsWith('--') && typeof v === 'string') root.style.setProperty(k, v);
    openai.theme = root.dataset.mode = d.dark ? 'dark' : 'light';
    if ('state' in d) openai.widgetState = d.state;
    dispatchEvent(new CustomEvent('openai:set_globals', { detail: { globals: { widgetState: openai.widgetState, theme: openai.theme } } }));
  };
  parent.postMessage({ hub: 'widget', type: 'ready' }, '*', [port2]);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) root.dataset.reduceMotion = '';
  document.addEventListener('DOMContentLoaded', () => {
    let height = 0;
    const observer = new ResizeObserver(() => {
      const next = Math.ceil(Math.max(document.body.getBoundingClientRect().height, document.body.scrollHeight));
      if (next === height) return;
      height = next;
      root.classList.toggle('tall', height > 4000);
      post('height', { height });
    });
    observer.observe(document.body);
  });
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href]');
    const href = a?.getAttribute('href')?.trim();
    if (/^https?:\/\//i.test(href)) { e.preventDefault(); window.openLink(href) }
    const tab = e.target.closest?.('.nav-pills [role=tab]');
    if (!tab) return;
    const target = t => (t.dataset.bsTarget || t.dataset.target || t.getAttribute('href') || t.getAttribute('aria-controls') || '').replace(/^#/, '');
    if (!document.getElementById(target(tab))) return;
    e.preventDefault();
    for (const t of tab.closest('.nav-pills').querySelectorAll('[role=tab]')) {
      const selected = t === tab, panel = document.getElementById(target(t));
      t.setAttribute('aria-selected', String(selected));
      t.classList.toggle('active', selected);
      if (panel) { panel.hidden = !selected; panel.classList.toggle('active', selected); panel.classList.toggle('show', selected) }
    }
  }, true);
  let tip, anchor;
  document.addEventListener('pointerover', e => {
    const el = e.target.closest?.('[data-tooltip]');
    if (!el || el === anchor || !el.dataset.tooltip) return;
    tip?.remove();
    anchor = el;
    tip = document.createElement('div'); tip.className = 'tooltip'; tip.role = 'tooltip'; tip.textContent = el.dataset.tooltip;
    document.body.append(tip);
    const r = el.getBoundingClientRect();
    tip.style.left = Math.max(4, Math.min(r.left, innerWidth - tip.offsetWidth - 4)) + 'px';
    tip.style.top = (r.bottom + tip.offsetHeight + 6 <= innerHeight ? r.bottom + 4 : Math.max(0, r.top - tip.offsetHeight - 4)) + 'px';
  });
  document.addEventListener('pointerout', e => {
    if (anchor?.contains(e.target) && !anchor.contains(e.relatedTarget)) { tip.remove(); anchor = null }
  });
})();
