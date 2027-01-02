// 左右各放一个会话：左边是原来的主界面，右边嵌一页 /?only=，和侧边会话同一套
import { t as tr } from './i18n.js';
import { face } from './faces.js';
import { framed, inApp, sides, ask, mac } from './desktop.js';

// 点会话时按着什么键：new = 新窗口，right = 放到右边
export const clickPlace = (e, onMac = mac) => e.shiftKey ? '' : (onMac ? e.metaKey : e.ctrlKey || e.metaKey) ? 'new' : e.altKey ? 'right' : '';

export function splitUi({ $, el, cleanTitle, thread, current, open, flush, reread, readLocal, storeLocal, changed, hidePanel, notify }) {
  const box = el('section'), head = el('div', 'top'), who = el('span'), name = el('h2'), grip = el('div', 'split-grip'), wide = matchMedia('(min-width:1000px)');
  const zones = el('div', 'split-zones');
  let id = '', right = false, frame;
  const body = document.body, can = !framed;
  box.id = 'right'; box.hidden = true;
  box.setAttribute('aria-label', tr('右侧会话'));
  grip.tabIndex = 0; grip.setAttribute('role', 'separator'); grip.setAttribute('aria-orientation', 'vertical'); grip.setAttribute('aria-label', tr('调整分栏宽度'));
  const button = (label, icon, run) => { const b = el('button', 'ico', label); b.type = 'button'; b.title = label; b.dataset.icon = icon; b.onclick = run; return b };
  const shut = button(tr('关闭左侧'), 'close', () => { const keep = id; if (close()) open(keep) });
  shut.id = 'split-close';
  head.append(who, name, el('span', 'gap'), button(tr('左右对调'), 'compare', swap), button(tr('在新窗口打开'), 'outside', () => { const was = id; if (close()) popOut(was) }), button(tr('关闭右侧'), 'close', () => close()));
  box.append(grip, head);
  $('main').after(box); $('head').append(shut); body.append(zones);
  zones.hidden = true;
  const halves = ['left', 'right'].map(side => { const z = el('div', '', side === 'left' ? tr('在左侧打开') : tr('在右侧打开')); z.dataset.side = side; zones.append(z); return z });

  const on = () => !!id && wide.matches;
  function paint() {
    const was = body.classList.contains('split');
    body.classList.toggle('split', on());
    body.classList.toggle('split-right', on() && right);
    box.hidden = !on(); shut.hidden = !on();
    if (was !== on()) { if (on()) hidePanel(); window.dispatchEvent(new Event('resize')) } // 右侧栏改成盖在上面
  }
  function title() {
    const t = frame && thread(id);
    if (!t) return;
    const text = cleanTitle(t.title), members = t.grp?.members || [t.provider], sig = members.join() + text;
    if (head.dataset.sig === sig) return;
    head.dataset.sig = sig; name.textContent = name.title = frame.title = text;
    who.replaceChildren(...members.filter(p => p !== 'jev').map(p => face(p, 'idle', { size: 26, key: t.id })));
  }
  function use(r) { if (right !== r) { right = r; paint() } }
  function confirmUploadLoss(pics) {
    return !pics?.some(p => !p.id && !p.error) ||
      confirm(tr('正在上传…') + '\n' + tr('还有没保存的改动，确定离开吗？'));
  }
  function drop() {
    if (!frame) return true;
    let pics;
    try { pics = frame.contentWindow.hubFlush?.() } catch { } // 那边已经打不开，没有草稿可留，照样关
    if (!confirmUploadLoss(pics)) return false;
    frame.remove(); frame = null;
    reread(id, pics?.filter(p => p.id || p.error).map(({ id, error }) => ({ id, error })));
    return true;
  }
  function put(next) {
    if (!next || next === id) return focus();
    if (next === current()) return id ? swap() : notify(tr('此会话已在左侧打开，请先在左侧切换其他会话。'));
    if (!confirmUploadLoss(flush(next)) || !drop()) return;
    id = next; storeLocal('right', id); delete head.dataset.sig; name.textContent = '';
    frame = el('iframe'); frame.title = tr('右侧会话'); frame.src = '/?only=' + encodeURIComponent(id);
    frame.onload = () => { try { frame.contentWindow.addEventListener('pointerdown', () => use(true), true); frame.contentWindow.addEventListener('focus', () => use(true)) } catch { } };
    box.append(frame);
    right = true; title(); paint(); changed();
  }
  function close() {
    if (!id) return true;
    if (!drop()) return false;
    id = ''; right = false; storeLocal('right', ''); paint(); changed();
    return true;
  }
  function swap() {
    const a = current(), b = id;
    if (!a) { if (close()) return open(b); return }
    if (!confirmUploadLoss(flush(a)) || !drop()) return;
    id = '';
    const then = () => {
      if (current() === b) return put(a);
      right = false; storeLocal('right', ''); paint(); changed(); // 没换成，别留一块空的
    };
    Promise.resolve(open(b)).then(then, then);
  }
  function focus() { use(true); frame?.contentWindow.focus() }
  function popOut(next) {
    flush();
    if (inApp && sides) ask('side-open', { id: next, wide: true });
    else if (inApp) notify(tr('全部退出 AI 总管并重新打开后，即可在新窗口中打开。'));
    else window.open('/?only=' + encodeURIComponent(next), 'side-' + next, 'popup,width=820,height=800');
  }
  // 点了列表里的会话。返回 true 就是这里接管了
  function click(e, next) {
    const place = can ? clickPlace(e) : '';
    if (place === 'new') return popOut(next), true;
    if (place === 'right' && wide.matches) return put(next), true;
    if (!on()) return false;
    if (next === id) return focus(), true;
    if (next === current()) return use(false), false;
    if (right) return put(next), true;
    return false;
  }

  const ratio = (r, save) => {
    r = Math.max(.25, Math.min(.75, r || .5));
    body.style.setProperty('--left', r * 2 + 'fr'); body.style.setProperty('--right', (1 - r) * 2 + 'fr');
    grip.setAttribute('aria-valuenow', Math.round(r * 100));
    if (save) { storeLocal('split-at', String(r)); window.dispatchEvent(new Event('resize')) }
    return r;
  };
  let at = ratio(Number(readLocal('split-at')));
  grip.onpointerdown = e => { if (e.button === 0) { e.preventDefault(); grip.setPointerCapture(e.pointerId); body.classList.add('split-drag') } };
  grip.onpointermove = e => { if (!grip.hasPointerCapture(e.pointerId)) return; const l = $('main').getBoundingClientRect().left; at = ratio((e.clientX - l) / (innerWidth - l), true) };
  grip.onlostpointercapture = () => body.classList.remove('split-drag');
  grip.ondblclick = () => { at = ratio(.5, true) };
  grip.onkeydown = e => { if (/^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); at = ratio(at + (e.key === 'ArrowLeft' ? -.03 : .03), true) } };
  wide.onchange = paint;
  $('main').addEventListener('pointerdown', () => use(false), true);
  $('main').addEventListener('focusin', () => use(false));
  head.onpointerdown = () => use(true);

  // 拖会话时盖一层，不然右边那页会把拖动吃掉
  let dragged = '';
  function drag(next) {
    dragged = next;
    setTimeout(() => {
      if (!dragged || !can || !wide.matches) return;
      const l = $('main').getBoundingClientRect().left;
      zones.style.left = l + 'px'; zones.style.setProperty('--at', on() ? at : .5); zones.hidden = false;
    });
  }
  function dragEnd() { dragged = ''; zones.hidden = true; for (const z of halves) z.classList.remove('on') }
  for (const z of halves) {
    z.ondragover = e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; z.classList.add('on') };
    z.ondragleave = () => z.classList.remove('on');
    z.ondrop = e => {
      e.preventDefault(); const next = dragged; dragEnd();
      if (z.dataset.side === 'right') return put(next);
      if (next === id) return swap();
      use(false); open(next);
    };
  }
  paint();
  return {
    click, put, close, popOut, title, drag, dragEnd, can: () => can && wide.matches, any: can, get id() { return id }, get shown() { return on() ? id : '' },
    resume() { const was = readLocal('right'); if (can && /^[\w.-]{1,100}$/.test(was || '') && was !== current()) { put(was); right = false; paint() } }
  };
}
