import { t as tr, sep } from './i18n.js';

const STATUS_LABEL = {
  done: tr('已完成'),
  doing: tr('正在做'),
  todo: tr('未开始')
};

// 状态归一：只认 done / doing，其余都当 todo
export function normalizeStatus(status) {
  const s = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (s === 'done' || s === 'completed') return 'done';
  if (s === 'doing' || s === 'in_progress' || s === 'running') return 'doing';
  return 'todo';
}

// 当前第几步（1 开始）：先找正在做的，没有就找第一个没做完的，全做完就是总数
export function currentStep(items) {
  if (!Array.isArray(items) || !items.length) return 0;
  const doing = items.findIndex(i => normalizeStatus(i?.status) === 'doing');
  if (doing >= 0) return doing + 1;
  const todo = items.findIndex(i => normalizeStatus(i?.status) !== 'done');
  if (todo >= 0) return todo + 1;
  return items.length;
}

// 要不要显示步骤卡：清单非空，且正在答，或还有没做完的且清单不早于最近一条用户消息
export function shouldShowTodo({ items, at, running = false, lastUserAt = null } = {}) {
  if (!Array.isArray(items) || !items.length) return false;
  const old = Number.isFinite(lastUserAt) && (!Number.isFinite(at) || at < lastUserAt);
  if (!items.some(i => normalizeStatus(i?.status) !== 'done')) return running && !old;
  return running || !old;
}

function cleanItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (text) out.push({ text, status: normalizeStatus(item.status) });
  }
  return out;
}

export function todoCard({ el, api, root, msgs, atEnd, canShow, isRunning, isHolding, lastUserAt }) {
  const collapsedMap = new Map(); // 按会话记收起状态
  const inflight = new Set(); // 同一会话同时最多一个请求在飞
  const pendingAfter = new Map();
  let activeId = null, token = 0, data = null, lastSig = '';
  let timer = null, sawRunning = false, lastRun = null;

  function cancelTimer() {
    clearTimeout(timer);
    timer = null;
  }

  function clear() {
    cancelTimer();
    token++;
    activeId = null;
    data = null;
    sawRunning = false;
    lastRun = null;
    if (lastSig || root.childNodes.length) {
      lastSig = '';
      root.replaceChildren();
    }
  }

  function fetchNow(id) {
    if (!id || id !== activeId) return;
    cancelTimer();
    if (inflight.has(id)) {
      pendingAfter.set(id, token);
      return;
    }
    const reqToken = token;
    inflight.add(id);
    api(`/api/threads/${encodeURIComponent(id)}/tasks`).then(res => {
      if (reqToken !== token || id !== activeId) return;
      data = { at: Number.isFinite(res?.at) ? res.at : null, items: cleanItems(res?.items) };
      render();
    }).catch(() => {
      // 请求失败保持原样，不弹提示
    }).finally(() => {
      inflight.delete(id);
      const want = pendingAfter.get(id);
      pendingAfter.delete(id);
      if (want === token && id === activeId) fetchNow(id);
    });
  }

  function open(id) {
    clear();
    if (!id) return;
    activeId = id;
    sawRunning = isRunning();
    fetchNow(id);
  }

  function markRunning(id) {
    if (id && id === activeId) sawRunning = true;
  }

  function onTool(id) {
    if (!id || id !== activeId) return;
    if (!isRunning() && !isHolding?.()) return;
    if (timer) return; // 合并 800ms 内的多次
    const scheduledToken = token;
    timer = setTimeout(() => {
      timer = null;
      if (scheduledToken === token && id === activeId) fetchNow(id);
    }, 800);
  }

  function finished(id, runId) {
    if (!id || id !== activeId || !runId || lastRun === runId) return;
    const initial = lastRun === null && !sawRunning;
    lastRun = runId;
    sawRunning = false;
    if (!initial) fetchNow(id);
  }

  function onDone(id) {
    if (!id || id !== activeId) return;
    sawRunning = false;
    fetchNow(id);
  }

  function buildCard(visible, step, total, collapsed) {
    const card = el('section', collapsed ? 'todo-card is-collapsed' : 'todo-card');
    card.setAttribute('aria-label', tr('步骤清单'));
    const toggle = el('button', 'todo-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-controls', 'todo-list');
    const arrow = el('span', 'todo-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    toggle.append(el('span', 'todo-count', tr('第 {0} 步，共 {1} 步', step, total)), arrow);
    toggle.onclick = () => {
      collapsedMap.set(activeId, !collapsedMap.get(activeId));
      if (collapsedMap.size > 200) collapsedMap.delete(collapsedMap.keys().next().value);
      render();
    };
    const ul = el('ul', 'todo-list');
    ul.id = 'todo-list';
    for (const item of visible) {
      const li = el('li', 'todo-item is-' + item.status);
      const ico = el('span', 'todo-icon');
      ico.setAttribute('aria-hidden', 'true');
      li.append(ico, el('span', 'vh', STATUS_LABEL[item.status] + sep.comma), el('span', 'todo-text', item.text));
      ul.append(li);
    }
    card.append(toggle, ul);
    return { card, toggle };
  }

  function render(wasAtEnd) {
    const m = msgs(), end = wasAtEnd ?? atEnd();
    const show = !!activeId && canShow() && !!data && shouldShowTodo({
      items: data.items,
      at: data.at,
      running: isRunning(),
      lastUserAt: lastUserAt()
    });
    if (!show) {
      if (lastSig) {
        lastSig = '';
        root.replaceChildren();
      }
      return;
    }
    const items = data.items, total = items.length, step = currentStep(items);
    const collapsed = !!collapsedMap.get(activeId);
    const visible = collapsed ? [items[step - 1]] : items;
    const sig = JSON.stringify([collapsed, step, total, visible]);
    if (sig === lastSig) return;
    const hadFocus = !!document.activeElement && root.contains(document.activeElement);
    lastSig = sig;
    const { card, toggle } = buildCard(visible, step, total, collapsed);
    root.replaceChildren(card);
    if (hadFocus) toggle.focus({ preventScroll: true });
    if (end) m.scrollTop = m.scrollHeight;
  }

  return { open, clear, markRunning, onTool, finished, onDone, render };
}
