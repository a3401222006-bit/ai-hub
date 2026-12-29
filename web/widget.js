import { t as tr } from './i18n.js';

const storageKey = 'hub-widget-state', stateLimit = 16 * 1024;
function stateJSON(value) {
  const json = JSON.stringify(value);
  return json && new TextEncoder().encode(json).length <= stateLimit ? json : null;
}
export function readWidgetStates(raw) {
  try {
    const entries = JSON.parse(raw);
    if (Array.isArray(entries)) return new Map(entries.filter(e => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string' && stateJSON(e[1])).slice(-50));
  } catch { }
  return new Map();
}
export function saveWidgetState(states, key, value) {
  try {
    const json = stateJSON(value);
    if (!json) return false;
    states.delete(key);
    states.set(key, JSON.parse(json));
    if (states.size > 50) states.delete(states.keys().next().value);
    return true;
  } catch { return false }
}
export const appendWidgetPrompt = (draft, prompt) => [draft, prompt.slice(0, 2000)].filter(Boolean).join('\n');

const vars = ['--bg', '--card', '--tx', '--mu', '--bd', '--accent', '--radius'];
function theme() {
  const style = getComputedStyle(document.documentElement);
  const values = Object.fromEntries(vars.map(k => [k, style.getPropertyValue(k).trim()]));
  const rgb = values['--bg'].match(/^#([\da-f]{6})$/i)?.[1]?.match(/../g).map(x => parseInt(x, 16));
  const dark = rgb ? rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 < 128 : style.colorScheme === 'dark';
  return { vars: values, dark };
}

const widgets = new WeakMap();
let currentThread;
export function initWidgets(thread, onPrompt) {
  currentThread = thread;
  const init = (frame, extra) => frame.contentWindow?.postMessage({ hub: 'widget', type: 'init', ...theme(), ...extra }, '*');
  window.addEventListener('message', e => {
    const d = e.data;
    if (e.origin !== 'null' || d?.hub !== 'widget' || typeof d.type !== 'string') return;
    const frame = [...document.querySelectorAll('.widget iframe')].find(f => e.source === f.contentWindow);
    const widget = widgets.get(frame);
    if (!widget) return;
    if (d.type === 'height' && Number.isFinite(d.height)) frame.style.height = Math.max(40, Math.min(4000, d.height)) + 'px';
    else if (d.type === 'ready' || d.type === 'state') {
      try {
        const states = readWidgetStates(localStorage.getItem(storageKey));
        if (d.type === 'ready') init(frame, { state: states.get(widget.key) ?? null });
        else if (saveWidgetState(states, widget.key, d.state)) localStorage.setItem(storageKey, JSON.stringify([...states]));
      } catch { if (d.type === 'ready') init(frame, { state: null }) }
    } else if (frame === document.activeElement && widget.thread && widget.thread === thread()) {
      if (d.title != null && typeof d.title !== 'string') return;
      if (d.type === 'prompt' && typeof d.prompt === 'string' && d.prompt.trim()) onPrompt(d.prompt);
      if (d.type === 'link' && typeof d.url === 'string' && /^https?:\/\//i.test(d.url)) {
        let url;
        try { url = new URL(d.url) } catch { return }
        if (!['http:', 'https:'].includes(url.protocol)) return;
        if (confirm(tr('演示想打开这个网址，要打开吗？') + '\n' + url.href)) window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    }
  });
  new MutationObserver(() => {
    for (const frame of document.querySelectorAll('.widget iframe')) init(frame);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-style'] });
}

export function widgetNode(url, { wide, title, key }) {
  const figure = document.createElement('figure');
  figure.className = wide ? 'widget wide' : 'widget';
  if (typeof title === 'string' && title) figure.title = title;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.loading = 'lazy';
  frame.title = tr('互动演示');
  widgets.set(frame, { key, thread: currentThread() });
  const src = new URL(url, location.href);
  src.searchParams.set('dark', theme().dark ? '1' : '0');
  fetch(src).then(res => {
    res.body?.cancel().catch(() => {});
    if (!res.ok || !res.headers.get('Content-Type')?.startsWith('text/html')) throw Error();
    frame.src = src.href;
    figure.append(frame);
  }).catch(() => {
    const p = document.createElement('p');
    p.className = 'act-why';
    p.textContent = tr('演示显示不了，原文件可能已经删了。');
    figure.append(p);
  });
  return figure;
}
