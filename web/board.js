import { t as tr, lang, ts, sep } from './i18n.js';
import { BUILTINS, canRead } from './roster.js';
// 工作状态台页面：顶上三家状态与 5 小时余量、等你、正在干（含接力链与二次确认停止）、没做成、刚交卷
import { cleanTitle } from './titles.js';
import { projectName } from './ui.js';
import { face, setMood } from './faces.js';
import { actions } from './trees.js';
import * as desktop from './desktop.js';
import { lanesView } from './lanes.js';
import { plainError } from './steps.js';

export function formatElapsed(since, now = Date.now()) {
  if (!since) return '';
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  if (sec < 60) return tr('{0} 秒', sec);
  const min = Math.floor(sec / 60), s = sec % 60;
  if (min < 60) return tr('{0} 分 {1} 秒', min, String(s).padStart(2, '0'));
  const hr = Math.floor(min / 60), m = min % 60;
  return tr('{0} 小时 {1} 分', hr, String(m).padStart(2, '0'));
}

export function boardPage({
  $, el, api, reconcile, NAME, PROVIDERS, shown = () => PROVIDERS, settings, reading,
  enter, open, openCompare, startWith, recent, enabled, openSchedule, openUsage,
  notify, storeLocal, relativeTime, reloadInbox
}) {
  const root = $('board'), btn = $('board-btn');
  let isOpen = false, reqToken = 0, data = { waiting: [], running: [], done: [], failed: [] };
  let quotas = [], lastFetch = 0, fetchTimer = null, fetching = false, needAgain = false;
  let clockTimer = null;
  const armTimers = new Map(); // key -> { timer, reset }

  /* ---- 左侧入口按钮：文字 + 轻活动点 + 待处理数字 ---- */
  const btnText = el('span', 'b-btn-tx', tr('任务状态'));
  const btnDot = el('span', 'b-dot');
  btnDot.hidden = true;
  btnDot.setAttribute('aria-hidden', 'true');
  const btnBadge = el('span', 'b-badge');
  btnBadge.hidden = true;
  btn.replaceChildren(btnText, btnDot, btnBadge);

  function updateButton({ waiting = 0, running = 0 } = {}) {
    btnDot.hidden = running <= 0;
    btnBadge.hidden = waiting <= 0;
    btnBadge.textContent = waiting > 0 ? String(waiting) : '';
    const parts = [tr('任务状态')];
    if (waiting > 0) parts.push(tr('{0} 项待你确认', waiting));
    if (running > 0) parts.push(tr('{0} 项运行中', running));
    btn.setAttribute('aria-label', parts.join(sep.comma));
  }

  /* ---- 页面骨架 ---- */
  const top = el('div', 'page-top');
  const back = el('button', 'mob-back', tr('会话'));
  back.type = 'button';
  back.onclick = () => document.body.classList.remove('reading');
  const heading = el('h1', '', tr('任务状态'));
  heading.tabIndex = -1;
  top.append(back, heading);

  const statusLine = el('div', 'b-status');
  statusLine.setAttribute('role', 'status');
  statusLine.hidden = true;

  // 1. 各家概览
  const provStrip = el('div', 'b-providers');
  provStrip.setAttribute('aria-label', tr('AI 当前状态与额度'));
  const provCards = new Map();
  function addCard(id) {
    const card = el('button', 'b-prov p-' + id);
    card.type = 'button';
    card.onclick = () => openUsage();
    const head = el('div', 'b-prov-head');
    const name = el('span', 'b-prov-name');
    name.append(el('span', 'dot p-' + id), NAME[id]);
    const busyTx = el('span', 'b-prov-busy', tr('空闲'));
    head.append(name, busyTx);
    const meter = el('div', 'b-prov-meter');
    const bar = el('span', 'b-bar'), fill = el('i');
    bar.append(fill);
    const leftTx = el('span', 'b-prov-left', tr('5 小时额度暂未获取'));
    meter.append(bar, leftTx);
    card.append(head, meter);
    provStrip.append(card);
    provCards.set(id, { card, busyTx, bar, fill, leftTx });
  }

  // 2. 等你（无内容整块隐藏）
  const waitSec = el('section', 'b-sec b-wait-sec');
  waitSec.id = 'b-waiting';
  waitSec.hidden = true;
  const waitHead = el('div', 'b-sec-head');
  const waitCount = el('span', 'b-cnt');
  const waitTitle = el('h2', '', tr('待你确认'));
  waitTitle.append(waitCount);
  waitHead.append(waitTitle);
  const waitList = el('div', 'b-wait-grid');
  waitSec.append(waitHead, waitList);

  // 3/4/5 下半区：宽屏左宽右窄
  const cols = el('div', 'b-cols');

  // 3. 正在干
  const runSec = el('section', 'b-sec b-run-sec');
  runSec.id = 'b-running';
  const runHead = el('div', 'b-sec-head');
  const runCount = el('span', 'b-cnt');
  const runTitle = el('h2', '', tr('运行中'));
  runTitle.append(runCount);
  runHead.append(runTitle);
  const runIdle = el('div', 'b-idle');
  // 都闲着：三张脸在长椅上打盹，碰一下就醒，点谁就把活派给谁
  const bench = el('div', 'b-bench'), say = el('p', 'b-say', tr('全部空闲，可委派任务')), ask = el('form', 'b-ask'), line = el('input'), go = el('button', 'ico', tr('委派任务')), chips = el('div', 'b-chips');
  const beds = new Map(); let picked = '', dozing;
  function wake(id) {
    for (const [p, { b, f }] of beds) { const up = p === id; b.classList.toggle('up', up); b.setAttribute('aria-pressed', String(p === picked)); f.classList.toggle('live', up); setMood(f, p, up ? 'listen' : napping(p), p) }
  }
  const currentQuota = id => reading(quotas, id, '300m') ?? reading(quotas, id, '10080m');
  const napping = id => { const q = currentQuota(id); return !q ? 'sleep' : q.used >= 100 ? 'out' : q.used >= 90 ? 'low' : 'sleep' };
  const doze = () => { clearTimeout(dozing); dozing = setTimeout(() => wake(line.value || document.activeElement === line ? picked : ''), 400) };
  function addBed(id) {
    const b = el('button'), f = face(id, 'sleep', { size: 60, key: id });
    b.type = 'button'; b.setAttribute('aria-label', tr('委派给 {0}', NAME[id])); b.title = tr('委派给 {0}', NAME[id]); b.append(f, el('span', '', NAME[id]));
    b.onpointerenter = () => { clearTimeout(dozing); wake(id) }; b.onpointerleave = doze;
    b.onclick = () => { picked = id; clearTimeout(dozing); line.placeholder = tr('{0} 已就绪，需要做什么？', NAME[id]); line.focus(); wake(id) };
    beds.set(id, { b, f }); bench.append(b);
  }
  line.type = 'text'; line.placeholder = tr('选择一个 AI，或直接输入需求'); line.setAttribute('aria-label', tr('任务内容')); line.autocomplete = 'off';
  line.onfocus = () => { clearTimeout(dozing); picked ||= enabled()[0] || shown()[0]; wake(picked) }; line.onblur = doze;
  go.type = 'submit'; go.dataset.icon = 'send'; go.title = tr('新建会话');
  ask.append(line, go);
  ask.onsubmit = e => { e.preventDefault(); const text = line.value.trim(); line.value = ''; startWith(picked || enabled()[0] || shown()[0], text) };
  runIdle.append(bench, say, ask, chips);
  function drawChips() {
    const t = recent(), list = [];
    if (t) list.push([tr('继续「{0}」', cleanTitle(t.title)), () => open(t.id)]);
    if (enabled().filter(canRead).length > 1) list.push([tr('同题对比'), () => startWith('compare', '')]);
    if (enabled().length > 1) list.push([tr('发起群聊'), () => startWith('group', '')]);
    chips.replaceChildren(...list.map(([text, click]) => { const b = el('button', '', text); b.type = 'button'; b.title = text; b.onclick = click; return b }));
  }
  const runList = el('div', 'b-run-list');
  runSec.append(runHead, runIdle, runList);

  const sideCol = el('div', 'b-side');

  // 4. 没做成
  const failSec = el('section', 'b-sec b-fail-sec');
  failSec.id = 'b-failed';
  failSec.hidden = true;
  const failHead = el('div', 'b-sec-head');
  const failCount = el('span', 'b-cnt');
  const failTitle = el('h2', '', tr('失败'));
  failTitle.append(failCount);
  failHead.append(failTitle);
  const failList = el('div', 'b-stack');
  failSec.append(failHead, failList);

  // 5. 刚交卷
  const doneSec = el('section', 'b-sec b-done-sec');
  doneSec.id = 'b-done';
  const doneHead = el('div', 'b-sec-head');
  const doneCount = el('span', 'b-cnt');
  const doneTitle = el('h2', '', tr('刚刚完成'));
  doneTitle.append(doneCount);
  const seenAllBtn = el('button', 'b-seen-all', tr('全部标为已读'));
  seenAllBtn.type = 'button';
  seenAllBtn.hidden = true;
  seenAllBtn.onclick = markAllSeen;
  doneHead.append(doneTitle, seenAllBtn);
  const doneEmpty = el('p', 'b-muted', tr('最近完成的均已查看'));
  const doneList = el('div', 'b-stack');
  doneSec.append(doneHead, doneEmpty, doneList);

  sideCol.append(failSec, doneSec);
  cols.append(runSec, sideCol);
  // 4. 线路图：各仓库的分支和工作文件夹；没有岔开的就整块不显示
  const lanesSec = el('section', 'b-sec'), lanesHead = el('div', 'b-sec-head');
  lanesSec.id = 'b-lanes';
  lanesSec.hidden = true;
  lanesHead.append(el('h2', '', tr('分支图')));
  lanesSec.append(lanesHead);
  let lanesText = '', lanesOpen = null, lanesAt = 0, lanesBusy = false, lanesAgain = false;
  const trees = actions({ api, notify, desktop, refresh: () => { lanesText = ''; loadLanes(true) } });
  async function loadLanes(now) {
    if (lanesBusy) {
      if (now) lanesAgain = true;
      return;
    }
    if (!now && Date.now() - lanesAt < 10000) return;
    lanesBusy = true;
    try {
      const next = await api('/api/lanes'), busy = new Set(data.running.map(r => r.threadId));
      // 桌面版里正在干的也算，状态台认得出来
      for (const r of next.repos) for (const b of [r.main, ...r.lanes]) for (const x of b.sessions) x.running ||= busy.has(x.threadId);
      const text = JSON.stringify(next);
      if (!isOpen || text === lanesText) return;
      const focused = lanesSec.contains(document.activeElement);
      if (focused && lanesText) return; // 正在里面点，先不重画
      lanesText = text;
      lanesSec.hidden = !next.repos.length;
      lanesSec.querySelector('.lanes')?.remove();
      lanesSec.append(lanesView({ data: next, trees, open: lanesOpen, onToggle: o => { lanesOpen = o }, onOpen: open,
        faces: id => face(id, 'think', { size: 24, live: true, label: NAME[id] || id }),
        onFiles: (repo, branch) => api('/api/lanes/' + repo + '/files?branch=' + encodeURIComponent(branch)) }));
    } catch {} finally {
      lanesBusy = false;
      lanesAt = Date.now();
      if (lanesAgain) {
        lanesAgain = false;
        if (isOpen) loadLanes(true);
      }
    }
  }

  root.append(top, statusLine, provStrip, waitSec, cols, lanesSec);

  const waitCache = new Map(), runCache = new Map(), failCache = new Map(), doneCache = new Map();

  /* ---- 辅助渲染 ---- */
  function whoBadge(provider, providers) {
    const span = el('span', 'b-who');
    if (providers?.length) {
      for (const p of providers) span.append(el('span', 'dot p-' + p));
      span.append(tr('同题对比'));
    } else if (provider) {
      span.classList.add('p-' + provider);
      span.append(el('span', 'dot p-' + provider), NAME[provider] || provider);
    }
    return span;
  }

  function membersChanged() {
    const ids = shown();
    if (picked && !ids.includes(picked)) { picked = ''; line.placeholder = tr('选择一个 AI，或直接输入需求') }
    for (const id of beds.keys()) {
      if (!ids.includes(id)) { beds.delete(id); provCards.delete(id) }
    }
    for (const id of ids) {
      if (!provCards.has(id)) { addCard(id); addBed(id) }
      provCards.get(id).card.querySelector('.b-prov-name').lastChild.textContent = NAME[id];
      const button = beds.get(id).b;
      button.lastChild.textContent = NAME[id];
      button.title = tr('委派给 {0}', NAME[id]);
      button.setAttribute('aria-label', button.title);
    }
    provStrip.replaceChildren(...ids.map(id => provCards.get(id).card));
    bench.replaceChildren(...ids.map(id => beds.get(id).b));
    provStrip.style.setProperty('--members', ids.length);
    if (!data.running.length) drawChips();
    renderProviders();
  }
  function renderProviders() {
    const busy = Object.fromEntries(PROVIDERS.map(p => [p, 0]));
    for (const r of data.running || []) {
      const list = r.activeProviders || r.providers || (r.provider ? [r.provider] : []);
      for (const p of list) if (p in busy) busy[p]++;
    }
    const low = settings.lowQuota ?? 70;
    for (const id of shown()) {
      const c = provCards.get(id), n = busy[id];
      c.busyTx.textContent = n > 0 ? tr('{0} 项运行中', n) : tr('空闲');
      c.busyTx.classList.toggle('is-busy', n > 0);
      const q = currentQuota(id);
      c.bar.parentElement.hidden = !q && !BUILTINS.includes(id);
      if (c.bar.parentElement.hidden) {
        c.card.setAttribute('aria-label', tr('{0}，{1}，点击查看用量统计', NAME[id], c.busyTx.textContent));
        continue;
      }
      c.bar.classList.remove('warn', 'full');
      c.leftTx.classList.remove('warn', 'full');
      if (q) {
        const left = Math.max(0, 100 - q.used);
        c.fill.style.width = Math.max(left, left > 0 ? 3 : 0) + '%';
        c.bar.hidden = false;
        const cls = q.used >= 90 ? 'full' : q.used >= low ? 'warn' : '';
        if (cls) { c.bar.classList.add(cls); c.leftTx.classList.add(cls) }
        c.leftTx.textContent = q.pool.endsWith('/10080m') ? tr('每周剩余 {0}', left + '%') : tr('5 小时剩余 {0}%', left);
        c.card.setAttribute('aria-label', tr('{0}，{1}，点击查看用量统计', NAME[id], c.busyTx.textContent + '，' + c.leftTx.textContent));
      } else {
        c.fill.style.width = '0%';
        c.bar.hidden = true;
        c.leftTx.textContent = tr('5 小时额度暂未获取');
        c.card.setAttribute('aria-label', tr('{0}，{1}，5 小时额度暂未获取，点击查看用量统计', NAME[id], n > 0 ? tr('{0} 项运行中', n) : tr('空闲')));
      }
    }
  }

  function renderWaiting() {
    const items = data.waiting || [];
    waitSec.hidden = !items.length;
    waitCount.textContent = items.length ? String(items.length) : '';
    const entries = items.map(item => {
      const key = item.kind === 'needs_you' ? 'ny:' + (item.reviewId || item.threadId) : 'ask:' + item.threadId;
      const sig = JSON.stringify([item.kind, item.provider, item.title, item.text, item.at, item.reviewId, item.canFix, item.outside, item.quiet]);
      return {
        key, sig,
        make: () => {
          const card = el('article', 'b-card b-wait' + (item.provider ? ' p-' + item.provider : ''));
          const head = el('div', 'b-card-head');
          head.append(whoBadge(item.provider));
          const tag = el('span', 'b-tag', item.kind === 'ask' ? (item.outside ? tr('其他应用待你回复') : tr('待你回复')) : item.quiet ? tr('可能卡住了') : tr('待你确认'));
          const titleBtn = el('button', 'b-title', cleanTitle(item.title));
          titleBtn.type = 'button';
          titleBtn.onclick = () => item.scheduleId ? openSchedule(item.scheduleId) : open(item.threadId);
          const tm = el('time', 'b-time', item.at ? relativeTime(item.at) : '');
          if (item.at) { tm.dataset.at = String(item.at); tm.title = new Date(item.at).toLocaleString(lang) }
          head.append(tag, titleBtn, tm);
          card.append(head);

          const text = item.quiet ? tr('长时间无响应。可能正在运行耗时较长的命令，也可能已卡住。') : item.text;
          if (text) card.append(el('p', 'b-clamp', text));

          const acts = el('div', 'b-acts');
          if (item.kind === 'needs_you') {
            if (item.reviewId) {
              const postResolve = (label, action, primary) => {
                const b = el('button', primary ? 'b-primary' : '', label);
                b.type = 'button';
                b.onclick = async () => {
                  const allBtns = acts.querySelectorAll('button');
                  allBtns.forEach(x => { x.disabled = true });
                  try {
                    await api('/api/reviews/' + item.reviewId + '/resolve', { action }, 'POST');
                    reloadInbox();
                    load();
                  } catch (e) {
                    notify(e.message || tr('操作失败，请重试。'));
                    allBtns.forEach(x => { x.disabled = false });
                  }
                };
                acts.append(b);
              };
              postResolve(tr('保持不变'), 'accept', true);
              if (item.canFix) postResolve(tr('按意见修改'), 'fix', false);
            }
            const look = el('button', '', tr('查看'));
            look.type = 'button';
            look.onclick = () => item.scheduleId ? openSchedule(item.scheduleId) : open(item.threadId);
            acts.append(look);
          } else if (item.outside) {
            const look = el('button', '', tr('查看'));
            look.type = 'button';
            look.onclick = () => open(item.threadId);
            acts.append(el('span', 'b-out-note', tr('需前往原应用回复')), look);
          } else {
            const reply = el('button', 'b-primary', tr('去回复'));
            reply.type = 'button';
            reply.onclick = async () => {
              await open(item.threadId);
              const inp = $('input');
              if (inp && !inp.closest('[hidden]')) inp.focus();
            };
            acts.append(reply);
          }
          card.append(acts);
          return { node: card };
        }
      };
    });
    reconcile(waitList, entries, waitCache);
  }

  function renderChain(box, chain) {
    box.replaceChildren();
    if (!chain || chain.length < 2) { box.hidden = true; return }
    box.hidden = false;
    chain.forEach((hop, idx) => {
      if (idx > 0) {
        const arrow = el('span', 'b-arrow');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.append(el('i', 'b-travel'));
        box.append(arrow);
      }
      const isLast = idx === chain.length - 1;
      const chip = el('span', 'b-hop p-' + hop.provider + (isLast ? ' b-live' : ''));
      chip.append(el('span', 'dot p-' + hop.provider), NAME[hop.provider] || hop.provider);
      if (hop.title) chip.title = hop.title;
      box.append(chip);
    });
  }

  function clearArm(key) {
    const entry = armTimers.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    armTimers.delete(key);
    entry.reset();
  }

  function clearAllArms() {
    for (const k of [...armTimers.keys()]) clearArm(k);
  }

  function runSummaryText(item, now) {
    const who = item.compareId ? tr('同题对比') : (NAME[item.provider] || item.provider || '');
    const act = [ts(item.activity), ts(item.note)].filter(Boolean).join(' ');
    const dur = formatElapsed(item.since, now);
    return [who, cleanTitle(item.title), act ? tr('正在{0}', act) : '', dur ? tr('已用 {0}', dur) : ''].filter(Boolean).join(sep.comma);
  }

  function renderRunning() {
    const items = data.running || [], now = Date.now();
    runCount.textContent = items.length ? String(items.length) : '';
    runIdle.hidden = items.length > 0;
    runHead.hidden = !items.length;
    if (!items.length) { drawChips(); if (!bench.matches(':hover') && document.activeElement !== line) wake('') }
    runList.hidden = items.length === 0;

    const liveKeys = new Set(items.map(r => r.compareId ? 'cmp:' + r.compareId : 'run:' + r.threadId));
    for (const k of [...armTimers.keys()]) if (!liveKeys.has(k)) clearArm(k);

    const entries = items.map(item => {
      const key = item.compareId ? 'cmp:' + item.compareId : 'run:' + item.threadId;
      const struct = `${item.compareId ? 'c' : 't'}:${item.mine ? 1 : 0}`;
      const sig = JSON.stringify([item.title, item.project, item.provider, item.providers, item.finished, item.activity, item.note, item.since, item.queued, item.chain]);

      const apply = rec => {
        if (rec.item.since !== item.since) {
          clearArm(key);
          if (rec.stopBtn) rec.stopBtn.disabled = false;
        }
        rec.item = item;
        rec.node.className = 'b-run' + (item.compareId ? ' b-cmp' : item.provider ? ' p-' + item.provider : '');
        rec.titleBtn.textContent = cleanTitle(item.title);
        rec.titleBtn.title = cleanTitle(item.title);
        const metaParts = [];
        if (item.compareId && item.providers?.length) {
          metaParts.push(item.providers.map(p => NAME[p] || p).join(' / '));
        } else if (item.provider) {
          metaParts.push(NAME[item.provider] || item.provider);
        }
        if (item.project) metaParts.push(projectName(item.project));
        if (item.finished) metaParts.push(tr('已完成 {0}', item.finished));
        if (item.queued > 0) metaParts.push(tr('排队 {0}', item.queued));
        if (!item.mine) metaParts.push(tr('其他应用'));
        rec.meta.textContent = metaParts.join(' · ');

        const actText = [ts(item.activity), ts(item.note)].filter(Boolean).join(' · ');
        rec.act.textContent = actText || tr('正在处理');
        rec.act.title = actText;
        rec.clock.textContent = formatElapsed(item.since, now);
        rec.sr.textContent = runSummaryText(item, now);
        renderChain(rec.chainBox, item.chain);
      };

      return {
        key, sig, struct,
        update: apply,
        make: () => {
          const row = el('article', 'b-run');
          const sr = el('span', 'vh');
          const main = el('div', 'b-run-main');
          const info = el('div', 'b-run-info');
          const titleBtn = el('button', 'b-title');
          titleBtn.type = 'button';
          titleBtn.onclick = () => {
            const cur = rec.item;
            if (cur.compareId) openCompare(cur.compareId);
            else open(cur.threadId);
          };
          const meta = el('div', 'b-run-meta');
          info.append(titleBtn, meta);

          const act = el('div', 'b-run-act');
          const right = el('div', 'b-run-right');
          const clock = el('span', 'b-clock');
          clock.setAttribute('aria-hidden', 'true');
          right.append(clock);

          let stopBtn = null;
          if (item.mine) {
            stopBtn = el('button', 'ico b-stop', tr('停止'));
            stopBtn.type = 'button';
            stopBtn.dataset.icon = 'stop';
            stopBtn.title = tr('停止');
            stopBtn.setAttribute('aria-label', tr('停止 {0}', item.title || tr('任务')));
            const resetStop = () => {
              stopBtn.className = 'ico b-stop';
              stopBtn.dataset.icon = 'stop';
              stopBtn.textContent = tr('停止');
              stopBtn.title = tr('停止');
              stopBtn.setAttribute('aria-label', tr('停止 {0}', rec.item.title || tr('任务')));
            };
            stopBtn.onclick = async () => {
              if (!armTimers.has(key)) {
                stopBtn.className = 'b-stop b-arm';
                delete stopBtn.dataset.icon;
                stopBtn.textContent = tr('确认停止？');
                stopBtn.title = tr('再次点击确认停止');
                stopBtn.setAttribute('aria-label', tr('再次点击确认停止 {0}', rec.item.title || tr('任务')));
                const timer = setTimeout(() => {
                  armTimers.delete(key);
                  resetStop();
                }, 2000);
                armTimers.set(key, { timer, reset: resetStop });
                return;
              }
              clearArm(key);
              stopBtn.disabled = true;
              const cur = rec.item;
              try {
                const url = cur.compareId ? '/api/compares/' + cur.compareId + '/stop' : '/api/threads/' + cur.threadId + '/stop';
                await api(url, {}, 'POST');
                reloadInbox();
                schedule();
              } catch (e) {
                notify(e.message || tr('停止失败，请重试。'));
                if (rec.item.since === cur.since) stopBtn.disabled = false;
              }
            };
            right.append(stopBtn);
          }

          main.append(info, act, right);
          const chainBox = el('div', 'b-chain');
          chainBox.hidden = true;
          row.append(sr, main, chainBox);
          const rec = { node: row, sr, titleBtn, meta, act, clock, stopBtn, chainBox, item };
          apply(rec);
          return rec;
        }
      };
    });
    reconcile(runList, entries, runCache);
  }

  function renderFailed() {
    const items = data.failed || [];
    failSec.hidden = !items.length;
    failCount.textContent = items.length ? String(items.length) : '';
    const entries = items.map(item => {
      const key = 'f:' + (item.compareId || item.threadId);
      const sig = JSON.stringify([item.title, item.provider, item.providers, item.summary, item.text, item.at]);
      return {
        key, sig,
        make: () => {
          const card = el('article', 'b-card b-fail' + (item.provider ? ' p-' + item.provider : ''));
          const head = el('div', 'b-card-head');
          head.append(whoBadge(item.provider, item.providers));
          const title = el('span', 'b-card-title', cleanTitle(item.compareId ? item.title.replace(/^同题对比：/, '') : item.title)); // 前面已经写了是对比
          const tm = el('time', 'b-time', item.at ? relativeTime(item.at) : '');
          if (item.at) { tm.dataset.at = String(item.at); tm.title = new Date(item.at).toLocaleString(lang) }
          head.append(title, tm);
          const raw = (item.providers ? ts(item.summary || item.text) : item.summary || item.text) || tr('本轮执行出错'), err = el('p', 'b-err', plainError(raw));
          err.title = raw;
          const acts = el('div', 'b-acts');
          const look = el('button', '', tr('查看'));
          look.type = 'button';
          look.onclick = () => item.compareId ? openCompare(item.compareId) : open(item.threadId);
          acts.append(look);
          card.append(head, err, acts);
          return { node: card };
        }
      };
    });
    reconcile(failList, entries, failCache);
  }

  function renderDone() {
    const items = data.done || [];
    doneCount.textContent = items.length ? String(items.length) : '';
    seenAllBtn.hidden = !items.length;
    doneEmpty.hidden = items.length > 0;
    const entries = items.map(item => {
      const key = 'd:' + (item.compareId || item.threadId);
      const sig = JSON.stringify([item.title, item.provider, item.providers, item.summary, item.files, item.at]);
      return {
        key, sig,
        make: () => {
          const card = el('button', 'b-card b-done' + (item.provider ? ' p-' + item.provider : ''));
          card.type = 'button';
          card.onclick = () => item.compareId ? openCompare(item.compareId) : open(item.threadId);
          const head = el('div', 'b-card-head');
          head.append(whoBadge(item.provider, item.providers));
          const title = el('span', 'b-card-title', cleanTitle(item.compareId ? item.title.replace(/^同题对比：/, '') : item.title)); // 前面已经写了是对比
          const tm = el('time', 'b-time', item.at ? relativeTime(item.at) : '');
          if (item.at) { tm.dataset.at = String(item.at); tm.title = new Date(item.at).toLocaleString(lang) }
          head.append(title, tm);
          card.append(head);
          if (item.summary) card.append(el('p', 'b-sum', item.providers ? ts(item.summary) : item.summary));
          if (item.files > 0) card.append(el('span', 'b-files', tr('修改了 {0} 个文件', item.files)));
          return { node: card };
        }
      };
    });
    reconcile(doneList, entries, doneCache);
  }

  function render() {
    renderProviders();
    renderWaiting();
    renderRunning();
    renderFailed();
    renderDone();
  }

  function tickClocks() {
    if (!isOpen || document.hidden) return;
    const now = Date.now();
    for (const rec of runCache.values()) {
      if (!rec.item) continue;
      rec.clock.textContent = formatElapsed(rec.item.since, now);
      rec.sr.textContent = runSummaryText(rec.item, now);
    }
    for (const tm of root.querySelectorAll('time[data-at]')) {
      const at = Number(tm.dataset.at);
      if (at) tm.textContent = relativeTime(at, now);
    }
  }

  async function markAllSeen() {
    const list = [...(data.done || [])];
    if (!list.length) return;
    seenAllBtn.disabled = true;
    try {
      const results = await Promise.allSettled(list.map(item => item.compareId
        ? api('/api/compares/' + item.compareId + '/seen', { at: item.at }, 'POST')
        : api('/api/threads/' + item.threadId + '/seen', { at: item.at }, 'POST')));
      const failed = results.find(r => r.status === 'rejected');
      if (failed) notify(failed.reason?.message || tr('标记已读失败，请重试。'));
      reloadInbox();
      await load();
    } catch (e) {
      notify(e.message || tr('标记已读失败，请重试。'));
    } finally {
      seenAllBtn.disabled = false;
    }
  }

  async function load() {
    if (!isOpen || document.hidden) return;
    const token = ++reqToken;
    fetching = true;
    lastFetch = Date.now();
    try {
      const next = await api('/api/board');
      if (token !== reqToken || !isOpen) return;
      data = next;
      statusLine.hidden = true;
      render();
      loadLanes();
    } catch (e) {
      if (token !== reqToken || !isOpen) return;
      statusLine.hidden = false;
      statusLine.textContent = e.message || tr('加载任务状态失败，请稍后重试。');
    } finally {
      fetching = false;
      if (needAgain && isOpen && !document.hidden) {
        needAgain = false;
        schedule();
      }
    }
  }

  // 事件合并到最多每秒一次；页面没显示时不取
  function schedule() {
    if (!isOpen || document.hidden) return;
    if (fetching) { needAgain = true; return }
    if (fetchTimer) return;
    const wait = Math.max(0, 1000 - (Date.now() - lastFetch));
    fetchTimer = setTimeout(() => { fetchTimer = null; load() }, wait);
  }

  document.addEventListener('visibilitychange', () => {
    if (isOpen && !document.hidden) {
      tickClocks();
      schedule();
    }
  });

  function show() {
    if (enter() === false) return;
    storeLocal('thread', '__board__');
    isOpen = true;
    root.hidden = false;
    btn.setAttribute('aria-current', 'true');
    document.title = tr('任务状态 · GluB');
    renderProviders();
    heading.focus({ preventScroll: true });
    clearInterval(clockTimer);
    clockTimer = setInterval(tickClocks, 1000);
    load();
  }

  function leave() {
    isOpen = false;
    ++reqToken;
    clearTimeout(fetchTimer); fetchTimer = null;
    clearInterval(clockTimer); clockTimer = null;
    needAgain = false;
    clearAllArms();
    root.hidden = true;
    btn.removeAttribute('aria-current');
  }

  function setQuotas(list) {
    quotas = list || [];
    if (isOpen) renderProviders();
  }

  function onSettings() {
    if (isOpen) renderProviders();
  }

  membersChanged();
  return { membersChanged, show, leave, schedule, updateButton, setQuotas, onSettings, lanesChanged: () => { if (isOpen) loadLanes(true) } };
}
