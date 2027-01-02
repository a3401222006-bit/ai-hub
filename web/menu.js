import { t } from './i18n.js';
let active;
export function closeMenu() { active?.() }
export function popup(trigger, rows, x, y) {
  closeMenu();
  const head = trigger.closest('h2'), rect = trigger.getBoundingClientRect();
  const small = innerWidth < 760 || matchMedia('(pointer:coarse)').matches;
  const stack = [];
  let timer;
  function trim(depth) {
    clearTimeout(timer);
    while (stack.length > depth) stack.pop().remove();
  }
  function close() {
    if (active !== close) return;
    const now = document.activeElement, mine = now === document.body || stack.some(m => m.contains(now)); // 点了别处关的，焦点留在那儿
    active = null; trim(0); trigger.classList.remove('menu-on'); head?.classList.remove('menu-open');
    if (mine) trigger.focus({ preventScroll: true });
  }
  active = close;
  trigger.classList.add('menu-on'); head?.classList.add('menu-open');
  function draw(items, parent, depth, focus = true) {
    trim(depth);
    const menu = document.createElement('div');
    menu.className = 'project-menu'; menu.popover = depth ? 'manual' : 'auto';
    menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', parent?.textContent || trigger.getAttribute('aria-label') || t('列表操作'));
    document.body.append(menu); stack.push(menu);
    const buttons = () => [...menu.querySelectorAll('button:enabled')];
    const back = () => {
      if (!depth) return close();
      trim(depth); parent.closest('.project-menu').style.visibility = ''; parent.focus();
    };
    const entries = small && depth ? [[t('返回'), back], ...items] : items;
    for (const entry of entries) {
      if (!entry) { menu.append(document.createElement('hr')); continue }
      const [label, run, hint, disabled, key, icon, danger] = entry;
      const b = document.createElement('button'), branch = Array.isArray(run);
      b.type = 'button'; b.textContent = label; b.disabled = !!disabled; b.setAttribute('role', 'menuitem');
      if (danger) b.className = 'danger';
      if (icon) b.dataset.icon = icon;
      if (key) b.dataset.key = key.toLowerCase();
      if (branch) b.setAttribute('aria-haspopup', 'menu');
      if (hint || key || branch) {
        const tail = document.createElement(key ? 'kbd' : 'small');
        tail.textContent = (hint || key || '') + (branch ? ' ▸' : ''); b.append(tail);
      }
      menu.append(b);
      b.onclick = () => {
        if (run === back) return back();
        if (branch) return draw(run, b, depth + 1);
        close(); run();
      };
      b.onpointerenter = e => {
        if (small || e.pointerType !== 'mouse') return;
        clearTimeout(timer);
        timer = setTimeout(() => branch ? draw(run, b, depth + 1, false) : trim(depth + 1), 320);
      };
    }
    menu.onpointerenter = () => clearTimeout(timer);
    menu.onscroll = () => { if (!small) trim(depth + 1) };
    menu.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === ' ') return;
      const list = buttons(), i = list.indexOf(e.target);
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'ArrowRight') { if (e.target.hasAttribute('aria-haspopup')) e.target.click() }
      else if (['ArrowUp','ArrowDown','Tab'].includes(e.key)) list.at((i + (e.key === 'ArrowUp' || e.shiftKey ? -1 : 1)) % list.length)?.focus();
      else if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) list.find(b => b.dataset.key === e.key.toLowerCase())?.click();
      e.preventDefault();
    };
    if (!depth) menu.ontoggle = () => { if (!menu.matches(':popover-open')) close() };
    menu.showPopover({ source: parent || trigger });
    let left = x || rect.left, top = y || rect.bottom;
    if (parent && small) {
      const prev = stack[depth - 1], r = prev.getBoundingClientRect();
      prev.style.visibility = 'hidden'; left = r.left; top = r.top;
    } else if (parent) {
      const r = parent.getBoundingClientRect();
      left = r.right + menu.offsetWidth < innerWidth ? r.right : r.left - menu.offsetWidth; top = r.top;
    }
    menu.style.left = Math.max(4, Math.min(left, innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(top, innerHeight - menu.offsetHeight - 4)) + 'px';
    if (focus) buttons()[small && depth ? 1 : 0]?.focus();
  }
  draw(rows, null, 0);
}
