import { t as tr, sep } from './i18n.js';
import { widgetText } from './widget-markers.js';
import { canRead } from './roster.js';
import { face, setMood } from './faces.js';
import { EFFORT, modelName, plainError } from './steps.js';
import { setMd } from './md.js';
export const quietMinutes = at => Math.max(10, Math.floor((Date.now() - at) / 60000));
export const busy = m => ['starting', 'running'].includes(m.status);
export const answerOf = m => widgetText(m.answer || (m.live?.live || []).filter(b => b.kind === 'text').map(b => b.text).join('\n\n'), tr('互动演示'));
export function otherAnswers(members, provider, names) {
  const others = members.filter(m => m.provider !== provider && m.status === 'done' && m.answer.trim());
  if (!others.length) return '';
  const who = others.length === 2 ? '另外两家' : '另一家'; // 不翻：这段发给 AI
  return who + '是这样答的：\n\n' + others.map(m => names[m.provider] + '：\n' + m.answer.trim()).join('\n\n') + '\n\n请取长补短，给我一版更好的。'; // 不翻
}
// 写完的里面用时最短的那家
export function fastest(members) {
  const done = members.filter(m => m.status === 'done' && m.endedAt && m.answer?.trim());
  return members.length > 1 && done.length ? done.reduce((a, b) => b.endedAt - b.startedAt < a.endedAt - a.startedAt ? b : a) : null;
}
export function elapsed(m, now) {
  const seconds = Math.max(0, Math.floor(((m.endedAt ?? now) - m.startedAt) / 1000));
  return seconds < 60 ? tr('{0} 秒', seconds) : tr('{0} 分 {1} 秒', Math.floor(seconds / 60), seconds % 60);
}
export function comparePage({ $, el, api, NAME, markdown, copyButton, enter, open, putBack, readLocal, storeLocal, reload, renderList, row, time, onPicked, pageHead, PROVIDERS, enabled }) {
  const box = $('compare'), columns = new Map();
  let page, timer, refreshTimer, painting, loading, again, data;
  const button = (label, click, icon) => {
    const b = el('button', '', label);
    b.type = 'button'; b.onclick = click;
    if (icon) b.dataset.icon = icon;
    return b;
  };
  let chosen;
  // 选哪几家来比：记在本机，用不了的那家不算
  function choices() {
    if (chosen === undefined) {
      const saved = readLocal('compare-providers');
      chosen = saved ? saved.split(',') : null;
    }
    const eligible = enabled().filter(canRead);
    if (chosen?.length && !chosen.some(p => PROVIDERS.includes(p))) chosen = null;
    return eligible.filter(p => !chosen || chosen.includes(p)).slice(0, 3);
  }
  function toggle(p) {
    const now = choices();
    if (!canRead(p) || (now.length >= 3 && !now.includes(p))) return;
    chosen = now.includes(p) ? now.filter(x => x !== p) : [...now, p];
    storeLocal('compare-providers', chosen.join(','));
  }
  function entry(t, hide) {
    const node = row(t, [tr('同题对比')], () => show(t.id), hide);
    node.classList.remove('p-undefined');
    node.dataset.compare = '1';
    return { node };
  }
  function leave() {
    clearInterval(timer); timer = null; clearTimeout(refreshTimer); clearTimeout(painting);
    page = data = loading = refreshTimer = painting = null;
    again = false;
    columns.clear(); box.hidden = true; box.replaceChildren();
  }
  function show(id) {
    if (enter(id) === false) return;
    page = { id };
    renderList();
    storeLocal('thread', 'compare.' + id);
    box.hidden = false;
    box.textContent = tr('正在加载对比…');
    refresh();
  }
  // 边答边长的字直接接上，不为几个字把三家的全文重取一遍；对不上才重取。
  function live(threadId, active) {
    const m = data?.members.find(m => m.threadId === threadId);
    if (m?.picked) return; // 选中后接着聊的是普通会话，不改这里的回看
    if (!m || !active || loading) return schedule(threadId);
    Object.assign(m, { live: active, model: active.model, effort: active.effort, status: active.status === 'starting' ? 'starting' : 'running' });
    paint();
  }
  function delta(d) {
    const m = data?.members.find(m => m.threadId === d.threadId), b = m?.live?.live[d.i];
    if (m?.picked) return;
    if (!b || loading || m.live.runId !== d.runId || b.text.length !== d.at) return schedule(d.threadId);
    b.text += d.text;
    paint();
  }
  const paint = () => { painting ??= setTimeout(() => { painting = null; draw() }, 80) };
  // 人真的在看才算看过
  function seen() {
    if (!data?.unseen || document.hidden || !document.hasFocus()) return;
    const current = data;
    current.unseen = false;
    api('/api/compares/' + page.id + '/seen', { at: current.updatedAt }, 'POST').then(reload).catch(() => { current.unseen = true });
  }
  window.addEventListener('focus', seen);
  // 读的途中又有更新，就在读完后再取一份。
  function schedule(threadId) {
    if (!page || threadId && data && !data.members.some(m => m.threadId === threadId)) return;
    if (loading) { again = true; return }
    refreshTimer ??= setTimeout(refresh, 160);
  }
  async function refresh() {
    clearTimeout(refreshTimer); refreshTimer = null;
    if (!page || loading) return;
    const current = loading = page;
    try {
      const result = await api('/api/compares/' + current.id);
      if (current !== page) return;
      data = result;
      if (data.members.some(busy)) timer ??= setInterval(tick, 1000);
      else { clearInterval(timer); timer = null }
      if (!columns.size) build();
      $('compare-error').textContent = '';
      draw();
      seen();
    } catch (e) {
      if (current !== page) return;
      if (!data) box.replaceChildren(button(tr('加载失败，点击重试'), refresh));
      else {
        $('compare-error').textContent = e.message;
        setTimeout(schedule, 3000); // 最后一次更新也可能没读到，别停在旧样子
      }
    } finally {
      if (current === page) {
        loading = null;
        if (again) { again = false; schedule() }
      }
    }
  }
  async function act(action, m, b) {
    const current = page;
    b.disabled = true;
    try {
      const res = await api('/api/compares/' + current.id + '/' + action, m ? { provider: m.provider, threadId: m.threadId } : {}, 'POST');
      reload();
      if (page !== current) return;
      if (action === 'pick') {
        const pickedNow = !m.picked;
        const pickedInfo = pickedNow && { compareId: current.id, threadId: res.threadId, provider: m.provider, title: data.title, answer: answerOf(m) };
        const words = pickedNow && readLocal('compare-carry') === '1' && otherAnswers(data.members, m.provider, NAME);
        await open(res.threadId);
        if (words) putBack(res.threadId, words);
        if (pickedInfo) onPicked?.(pickedInfo);
        if (readLocal('thread') === res.threadId) $('input').focus();
        return;
      }
      schedule();
    } catch (e) {
      if (page === current) $('compare-error').textContent = e.message;
    } finally { b.disabled = false }
  }
  function build() {
    const top = el('div', 'page-top'), stop = button(tr('全部停止'), () => act('stop', null, stop), 'stop');
    stop.id = 'compare-stop'; stop.title = tr('停止对比中仍在回复的 AI');
    const back = button(tr('会话'), () => document.body.classList.remove('reading'), 'back');
    back.className = 'ico';
    top.append(back, el('h1', '', data.title), stop); pageHead(top);
    const question = el('div', 'compare-question'), text = el('div', 'body');
    text.append(markdown(data.question));
    question.append(text);
    for (const id of data.images) {
      const img = el('img'); img.src = '/api/attachments/' + id; img.alt = tr('问题里的图片'); question.append(img);
    }
    const toggle = button(tr('展开问题'), () => {
      toggle.textContent = question.classList.toggle('expanded') ? tr('收起问题') : tr('展开问题');
    });
    question.append(toggle);
    question.hidden = data.question === data.title && !data.images.length; // 标题已经写全了
    document.title = tr('对比：{0} · AI 总管', data.title);
    const tabs = el('nav'), grid = el('div', 'compare-grid'), err = el('div', 'bad');
    err.id = 'compare-error'; err.setAttribute('role', 'alert');
    box.replaceChildren(question, err, tabs, grid);
    toggle.hidden = text.scrollHeight <= text.clientHeight + 1;
    data.members.forEach(({ provider: p }, i) => {
      const tab = button(NAME[p], () => select(i)), col = el('section', 'p-' + p);
      tab.className = 'p-' + p; tabs.append(tab);
      col.setAttribute('aria-label', tr('{0} 的回答', NAME[p]));
      const meta = el('div'), clock = el('span'), body = el('div', 'body'), tools = el('div', 'live-tool'), foot = el('footer');
      body.tabIndex = 0; body.setAttribute('aria-label', tr('{0} 的回答', NAME[p]));
      const line = el('div', 'compare-who'); const f = face(p, 'think', { size: 32, key: p });
      line.append(f, meta, clock);
      col.append(line, tools, body, foot); grid.append(col);
      columns.set(p, { segs: [], tab, col, meta, clock, tools, body, foot, f });
    });
    select(0);
  }
  function select(i) {
    if (!data?.members[i]) return;
    let k = 0;
    for (const { tab, col } of columns.values()) {
      col.classList.toggle('selected', k === i);
      tab.setAttribute('aria-pressed', String(k++ === i));
    }
  }
  function tick() {
    const first = fastest(data?.members || []);
    for (const m of data?.members || []) {
      const c = columns.get(m.provider), win = m === first;
      if (m.live?.quietAt && c.minutes !== quietMinutes(m.live.quietAt)) {
        draw();
        return;
      }
      c.clock.textContent = win ? tr('最快 · {0}', elapsed(m, Date.now())) : elapsed(m, Date.now());
      c.clock.classList.toggle('first', win);
    }
  }
  function footer(m, foot) {
    const action = (title, route, icon) => {
      const b = button(title, () => act(route, data.members.find(x => x.provider === m.provider), b), icon);
      if (route === 'pick') b.className = 'cmp-pick';
      foot.append(b);
    };
    foot.replaceChildren();
    if (busy(m)) action(tr('停止'), 'stop', 'stop');
    else if (m.picked) foot.append(button(tr('打开会话'), () => open(m.threadId)));
    else if (['done', 'interrupted'].includes(m.status) && m.answer.trim()) {
      action(tr('用此回答继续'), 'pick');
      const label = el('label', 'check'), check = el('input');
      check.type = 'checkbox'; check.checked = readLocal('compare-carry') === '1';
      check.onchange = () => {
        storeLocal('compare-carry', check.checked ? '1' : '0');
        box.querySelectorAll('footer input').forEach(n => { n.checked = check.checked });
      };
      label.append(check, data.members.length === 3 ? tr('继续对话时附带另外两家的回答') : tr('继续对话时附带另一家的回答'));
      foot.append(label);
    }
    if (!m.picked && ['error', 'interrupted'].includes(m.status)) action(tr('重试'), 'retry');
    if (answerOf(m)) foot.append(copyButton(() => answerOf(data.members.find(x => x.provider === m.provider))));
    if (!m.picked && m.status !== 'starting' && (m.live?.status !== 'starting') && (m.status !== 'error' || m.endedAt > m.startedAt)) foot.append(button(tr('查看完整过程'), () => open(m.threadId)));
  }
  function draw() {
    $('compare-stop').hidden = !data.running;
    for (const m of data.members) {
      const c = columns.get(m.provider), name = NAME[m.provider];
      const state = { starting: tr('正在启动'), running: tr('正在回答'), done: tr('已完成'), error: tr('出错'), interrupted: tr('已停止') }[m.status];
      c.tab.dataset.state = m.status;
      const writing = m.live?.live?.at(-1)?.kind === 'text';
      c.f.classList.toggle('live', busy(m));
      setMood(c.f, m.provider, busy(m) ? writing ? 'write' : 'think' : m.status === 'done' ? 'done' : m.status === 'error' ? 'error' : 'idle', page.id);
      c.tab.setAttribute('aria-label', name + sep.comma + state);
      c.minutes = m.live?.quietAt && quietMinutes(m.live.quietAt);
      c.meta.replaceChildren(el('b', '', name), [m.model ? modelName(m.model) : tr('默认模型'), EFFORT[m.effort] || m.effort, m.picked ? tr('已选') : m.live?.quietAt ? tr('{0} 分钟无响应', c.minutes) : state, m.status === 'done' && m.answer ? tr('{0} 字', Array.from(m.answer).length) : ''].filter(Boolean).join(' · '));
      const blocks = m.live?.live || [], answer = answerOf(m);
      c.tools.textContent = blocks.at(-1)?.kind === 'tool' ? tr('正在读取文件…') : '';
      const text = [answer, plainError(m.error) || (!busy(m) && !answer ? tr('没有收到回答。') : '')];
      // 不跟着往下滚：对比要从头看起，停在哪就留在哪
      if (c.answer !== answer || c.message !== text[1]) {
        c.error?.remove();
        setMd(c, answer, null, markdown);
        if (text[1]) {
          c.error = el('p', 'bad', text[1]);
          c.body.append(c.error);
        }
        c.answer = answer; c.message = text[1];
      }
      const key = [m.threadId, m.status, m.picked, !!answer].join();
      if (key !== c.key) { footer(m, c.foot); c.key = key }
    }
    tick();
  }
  document.addEventListener('keydown', e => {
    if (!page || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || !/^[123]$/.test(e.key) ||
        e.target.closest('input,textarea,select,[contenteditable],dialog') || !box.querySelector('nav')?.getClientRects().length) return;
    select(Number(e.key) - 1);
  });
  return { show, leave, schedule, live, delta, toggle, choices, entry, get id() { return page?.id } };
}
