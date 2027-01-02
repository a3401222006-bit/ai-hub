import { t as tr } from './i18n.js';

// 别的机器上的会话，和本机的并在同一个列表里。编号前面加上那台的编号，免得和本机的混了
const KEEP = 300, NEW = '__new__';
export const awayId = (host, id) => host + '~' + id;
export const wire = (host, threads) => threads.map(t => ({ ...t, id: awayId(host, t.id), realId: t.id, host, tags: t.tags || [], ...t.nestId && { nestId: awayId(host, t.nestId) } }));

export function awayUi({ api, el, $, readLocal, storeLocal, cleanTitle, enter, leave, highlight, changed }) {
  const kept = new Map(); // 那台的编号 → {threads,running,items}
  let hosts = [], current = null, frame = null, start = {};
  const box = el('section'); box.id = 'away'; box.hidden = true; box.setAttribute('aria-label', tr('其他电脑上的会话'));
  $('main').append(box);
  const shown = h => h.state !== 'off' && h.state !== 'pairing' && h.state !== 'confirm';
  const host = id => hosts.find(h => h.id === id);
  function recall(id) { // 那台睡着时也列得出来，只是灰的
    const was = (key, no) => { try { return JSON.parse(readLocal(key + id)) || no } catch { return no } };
    return { threads: was('away:', []), order: was('away-order:', []), running: [], items: [] };
  }
  const loading = new Map();
  async function load(id) {
    if (loading.has(id)) { loading.set(id, true); return } // 正在取，取完再来一次
    loading.set(id, false);
    try {
      const r = await api('/api/hosts/' + id + '/threads');
      if (!host(id)) return;
      kept.set(id, r);
      storeLocal('away:' + id, JSON.stringify([...r.threads].filter(t => !t.archived).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, KEEP)));
      storeLocal('away-order:' + id, JSON.stringify(r.order || []));
      changed(); head();
    } catch { } finally {
      const again = loading.get(id); loading.delete(id);
      if (again && host(id)?.state === 'connected') setTimeout(load, 500, id);
    }
  }
  function update(list) {
    const before = new Map(hosts.map(h => [h.id, h.state]));
    hosts = list;
    for (const id of [...kept.keys()]) if (!host(id)) { kept.delete(id); storeLocal('away:' + id, ''); storeLocal('away-order:' + id, '') }
    for (const h of hosts) {
      if (!kept.has(h.id)) kept.set(h.id, recall(h.id));
      if (h.state !== 'connected') Object.assign(kept.get(h.id), { running: [], items: [] });
      else if (before.get(h.id) !== 'connected') load(h.id);
    }
    if (current) draw();
    changed();
  }
  const rows = () => hosts.filter(shown).flatMap(h => wire(h.id, kept.get(h.id)?.threads || []).map(t => ({ ...t, hostName: h.name, off: h.state !== 'connected' })));
  const find = id => rows().find(t => t.id === id);
  function marks() {
    const out = [];
    for (const h of hosts) {
      const k = kept.get(h.id); if (!k || h.state !== 'connected') continue;
      for (const i of k.items) out.push([awayId(h.id, i.threadId), i.kind === 'quiet' ? 'needs_you' : i.kind]);
      for (const id of k.running) out.push([awayId(h.id, id), 'running']);
    }
    return out;
  }
  const badge = t => { const b = el('span', 'host-badge', t.hostName); b.title = tr('在「{0}」上', t.hostName) + (t.off ? ' · ' + tr('暂时无法连接') : ''); return b };

  const top = el('div', 'page-top away-top'), title = el('h1');
  function head() {
    if (!current) return;
    const t = find(current), h = host(current.slice(0, current.indexOf('~')));
    title.textContent = title.title = t ? cleanTitle(t.title) : tr('新会话');
    top.replaceChildren(title, badge(t || { hostName: h?.name || '', off: h?.state !== 'connected' }));
  }
  const note = el('p', 'note');
  function draw() {
    const [id, real] = [current.slice(0, current.indexOf('~')), current.slice(current.indexOf('~') + 1)], h = host(id);
    if (!h || !shown(h)) return leave();
    head();
    if (h.state === 'error') { frame?.remove(); frame = null } // 不再重连了，旧页面不留着
    if (h.url && frame?.dataset.url !== h.url + real) {
      frame?.remove();
      frame = el('iframe');
      // 和整页切过去时一样：带不走整个窗口，读不了剪贴板
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox');
      frame.allow = 'clipboard-write'; frame.referrerPolicy = 'no-referrer';
      frame.title = tr('在「{0}」上', h.name); frame.dataset.url = h.url + real; frame.src = h.url + '?' + new URLSearchParams({ only: real, ...real === NEW && start });
      const mine = frame; frame.onload = () => { if (frame === mine && !box.hidden) mine.focus() };
      box.append(frame);
    }
    note.textContent = h.state === 'connected' ? '' : frame ? tr('与「{0}」的连接已断开，正在重连…', h.name) : tr('暂时无法连接「{0}」：对方可能已休眠、关机，或未打开 AI 总管。恢复连接后此处将自动打开。', h.name);
    note.hidden = !note.textContent;
    if (!note.isConnected) box.prepend(note);
  }
  // 在那台上开新会话：who 是谁来答，project 是哪个项目
  function create(id, who = '', project = '') {
    start = { ...who && { who }, ...project && { project } };
    if (current === awayId(id, NEW)) close();
    open(awayId(id, NEW));
  }
  const ready = () => hosts.filter(h => h.state === 'connected');
  // 哪台上有这家的会话，或有这个项目
  const having = ok => ready().find(h => kept.get(h.id)?.threads.some(ok))?.id;
  function open(id) {
    if (current === id && !box.hidden) return frame?.focus();
    if (!enter(id, top)) return;
    current = id; box.hidden = false; draw(); highlight();
  }
  function close() { current = null; box.hidden = true; frame?.remove(); frame = null }
  // 里面那页要去别的会话（比如点了派活的那条）：只认自己开的那一页
  window.addEventListener('message', e => {
    if (!frame || e.source !== frame.contentWindow || e.origin !== new URL(frame.src).origin || !/^[\w.-]{1,100}$/.test(e.data?.hubOpen || '')) return;
    const id = awayId(current.slice(0, current.indexOf('~')), e.data.hubOpen);
    open(id); load(id.slice(0, id.indexOf('~')));
  });
  return { create, ready, having, order: () => [...new Set(hosts.filter(shown).flatMap(h => kept.get(h.id)?.order || []))], update, refresh: () => hosts.forEach(h => h.state === 'connected' && load(h.id)), rows, marks, badge, open, close, changed: id => host(id)?.state === 'connected' && load(id), get id() { return current } };
}
