import { t as tr } from './i18n.js';

const storageKey = 'hub-widget-state', stateLimit = 16 * 1024;
// 存的一直是 JSON 文字：演示给什么就先量长度，不在这边展开它的对象
function stateJSON(json) {
  return typeof json === 'string' && json.length <= stateLimit && new TextEncoder().encode(json).length <= stateLimit ? json : null;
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
    JSON.parse(json);
    states.set(key, json);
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
  const init = (frame, extra) => widgets.get(frame)?.port?.postMessage({ type: 'init', ...theme(), ...extra });
  window.addEventListener('message', e => {
    if (e.origin !== 'null' || e.data?.hub !== 'widget' || e.data.type !== 'ready' || !e.ports[0]) return;
    const frame = [...document.querySelectorAll('.widget iframe')].find(f => e.source === f.contentWindow);
    const widget = widgets.get(frame);
    if (!widget || widget.win === e.source) return; // 同一个窗口只认第一次；切走再回来是新窗口
    widget.port?.close();
    widget.win = e.source;
    widget.port = e.ports[0];
    widget.port.onmessage = e => receive(frame, widget, e.data);
    let state = null;
    try { state = JSON.parse(readWidgetStates(localStorage.getItem(storageKey)).get(widget.key) ?? 'null') } catch { }
    init(frame, { state });
  });
  function receive(frame, widget, d) {
    if (typeof d?.type !== 'string') return;
    if (d.type === 'height' && Number.isFinite(d.height)) frame.style.height = Math.max(40, Math.min(4000, d.height)) + 'px';
    else if (d.type === 'state') {
      try {
        const states = readWidgetStates(localStorage.getItem(storageKey));
        if (saveWidgetState(states, widget.key, d.state)) localStorage.setItem(storageKey, JSON.stringify([...states]));
      } catch { }
    } else if (frame === document.activeElement && widget.thread && widget.thread === thread()) {
      if (d.type !== 'prompt' && d.type !== 'link' || Date.now() - (widget.asked ?? 0) < 1000) return; // 一秒最多一次
      widget.asked = Date.now();
      if (d.type === 'prompt' && typeof d.prompt === 'string' && d.prompt.trim()) onPrompt(d.prompt);
      if (d.type === 'link' && typeof d.url === 'string' && /^https?:\/\//i.test(d.url)) {
        let url;
        try { url = new URL(d.url) } catch { return }
        if (!['http:', 'https:'].includes(url.protocol)) return;
        if (confirm(tr('演示请求打开此网址，是否打开？') + '\n' + url.href)) window.open(url.href, '_blank', 'noopener,noreferrer');
      }
    }
  }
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
  const widget = { key, thread: currentThread() }, failed = () => {
    widget.port?.close();
    const p = document.createElement('p');
    p.className = 'act-why';
    p.textContent = tr('无法显示演示，原文件可能已被删除。');
    figure.replaceChildren(p);
  };
  widgets.set(frame, widget);
  frame.onload = () => { // 同一个窗口载入第二次，是它自己跳去了别的网页，不留着
    if (widget.loaded === frame.contentWindow) failed();
    else widget.loaded = frame.contentWindow;
  };
  const src = new URL(url, location.href);
  src.searchParams.set('dark', theme().dark ? '1' : '0');
  // 快滚到了才取：长会话里演示多，一打开就全取太慢
  const near = new IntersectionObserver(seen => {
    if (!seen.some(e => e.isIntersecting)) return;
    near.disconnect(); load();
  }, { rootMargin: '1200px' });
  near.observe(figure);
  const load = () => fetch(src).then(res => {
    res.body?.cancel().catch(() => {});
    if (!res.ok || !res.headers.get('Content-Type')?.startsWith('text/html')) throw Error();
    frame.src = src.href;
    figure.append(frame);
  }).catch(failed);
  return figure;
}
