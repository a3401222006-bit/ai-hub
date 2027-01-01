import { t as tr, lang, ts, sep, tn } from './i18n.js';
import { BUILTINS, canRead } from './roster.js';
// 定时任务页面与新建/修改弹窗
import { firstSentence } from './decisions.js';

const WEEKDAYS = [tr('一#day'), tr('二#day'), tr('三#day'), tr('四#day'), tr('五#day'), tr('六#day'), tr('日#day')];
const RUN_LABEL = {
  done: tr('成功'),
  error: tr('失败'),
  stopped: tr('已停止'),
  skipped: tr('已跳过'),
  missed: tr('已错过'),
  running: tr('运行中')
};
const RUN_GLYPH = {
  done: '✓',
  error: '×',
  stopped: '■',
  skipped: '–',
  missed: '!',
  running: '●'
};

const EXAMPLES = [
  {
    title: tr('每天早上查看项目昨日改动'),
    sub: tr('每天 08:30 · 只读'),
    name: tr('每天早上查看昨日改动'),
    text: '看看这个项目昨天改了哪些文件、做了哪些提交，总结重点和需要注意的地方。', // 不翻
    rule: { type: 'daily', time: '08:30' }
  },
  {
    title: tr('每周整理未完成事项'),
    sub: tr('每周一 09:00 · 只读'),
    name: tr('每周整理待办'),
    text: '翻一下项目里的待办事项、TODO 注释和还没做完的改动，整理成简短清单。', // 不翻
    rule: { type: 'weekly', days: [1], time: '09:00' }
  },
  {
    title: tr('每隔几小时检查是否有新报错'),
    sub: tr('每 6 小时 · 只读'),
    name: tr('定时检查报错'),
    text: '翻一下项目里最近更新的日志文件，有新的报错就说是什么、在哪个文件、可能的原因；没有就说没有。', // 不翻
    rule: { type: 'every', hours: 6 }
  }
];

const pad = n => String(n).padStart(2, '0');
const clip = (s, n) => {
  const arr = Array.from(s || '');
  return arr.length > n ? arr.slice(0, Math.max(0, n - 1)).join('') + '…' : (s || '');
};

export function formatRule(rule) {
  if (!rule) return '';
  if (rule.type === 'daily') return tr('每天 {0}', rule.time);
  if (rule.type === 'weekly') {
    const days = [...(rule.days || [])].sort((a, b) => a - b).map(d => WEEKDAYS[d - 1]).filter(Boolean);
    return tr('每周{0} {1}', days.join(sep.list), rule.time);
  }
  if (rule.type === 'every') return tr('每 {0} 小时', rule.hours);
  if (rule.type === 'once') return tr('{0} 一次', shortDateTime(rule.at));
  return '';
}

function shortDateTime(ms) {
  if (!ms) return '';
  const d = new Date(ms), now = new Date();
  if (lang !== 'zh-CN') return d.toLocaleString(lang, { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const y = d.getFullYear() === now.getFullYear() ? '' : tr('{0}年', d.getFullYear());
  return tr('{0}{1}月{2}日 {3}:{4}', y, d.getMonth() + 1, d.getDate(), pad(d.getHours()), pad(d.getMinutes()));
}

export function relativeNext(ms, now = Date.now()) {
  if (!ms) return '';
  const diff = ms - now;
  if (diff <= 60000) return tr('即将运行');
  const mins = Math.round(diff / 60000);
  if (mins < 60) return tr('{0} 分钟后运行', mins);
  const hours = Math.round(diff / 3600000);
  if (hours < 24) return tr('{0} 小时后运行', hours);
  const days = Math.round(diff / 86400000);
  return tr('{0} 天后运行', days);
}

export function missedLabel(dueAt, now = Date.now()) {
  const d = new Date(dueAt), today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const hm = lang !== 'zh-CN' ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (+day === +today) return tr('今天 {0}', hm);
  if (+day === +yesterday) return tr('昨天 {0}', hm);
  return shortDateTime(dueAt);
}

// 浏览器端按本机墙上时钟算接下来几次，和后台规则一致
function localWallToEpoch(y, m, d, hh, mm) {
  const target = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  const wallUtc = ms => {
    const dt = new Date(ms);
    return Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate(), dt.getHours(), dt.getMinutes(), dt.getSeconds(), 0);
  };
  const off = ms => wallUtc(ms) - ms;
  const t0 = target - off(target);
  const c1 = target - off(t0 - 3 * 3600000), c2 = target - off(t0 + 3 * 3600000);
  const m1 = wallUtc(c1) === target, m2 = wallUtc(c2) === target;
  if (m1 && m2) return Math.min(c1, c2);
  if (m1) return c1;
  if (m2) return c2;
  let lo = Math.min(c1, c2), hi = Math.max(c1, c2);
  while (wallUtc(lo) >= target) lo -= 3600000;
  while (wallUtc(hi) < target) hi += 3600000;
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
    if (wallUtc(mid) < target) lo = mid; else hi = mid;
  }
  return hi;
}

function nextLocal(rule, after) {
  if (!rule) return null;
  if (rule.type === 'once') return rule.at > after ? rule.at : null;
  if (rule.type === 'every') return rule.hours >= 1 && rule.hours <= 168 ? after + rule.hours * 3600000 : null;
  if (rule.type === 'daily' || rule.type === 'weekly') {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rule.time || '')) return null;
    if (rule.type === 'weekly' && !rule.days?.length) return null;
    const [hh, mm] = rule.time.split(':').map(Number);
    const base = new Date(after);
    const max = rule.type === 'daily' ? 3 : 9;
    for (let i = 0; i < max; i++) {
      const dt = new Date(Date.UTC(base.getFullYear(), base.getMonth(), base.getDate() + i));
      const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
      if (rule.type === 'weekly') {
        const dow = dt.getUTCDay() || 7;
        if (!rule.days.includes(dow)) continue;
      }
      const t = localWallToEpoch(y, m, d, hh, mm);
      if (t > after) return t;
    }
  }
  return null;
}

export function nextRuns(rule, count = 3, now = Date.now()) {
  const out = [];
  let cursor = now;
  for (let i = 0; i < count; i++) {
    const n = nextLocal(rule, cursor);
    if (n == null) break;
    out.push(n);
    cursor = n;
  }
  return out;
}

function toDatetimeLocal(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function schedulesFeature({
  $, el, api, NAME, PROVIDERS, shown = () => PROVIDERS, enter, open, notify, storeLocal, readLocal,
  currentProject, getOptions, loadOptions
}) {
  const root = $('schedules'), btn = $('schedules-btn');
  let pageOpen = false, reqSeq = 0, items = [], highlightId = null, tickTimer = null;

  let dismissed = new Set();
  try {
    const raw = JSON.parse(readLocal('sched-dismissed') || '[]');
    if (Array.isArray(raw)) dismissed = new Set(raw.filter(x => typeof x === 'string'));
  } catch { }
  function dismissMissed(runId) {
    dismissed.add(runId);
    const arr = [...dismissed].slice(-100);
    dismissed = new Set(arr);
    storeLocal('sched-dismissed', JSON.stringify(arr));
    draw();
  }

  /* ---- 页面骨架 ---- */
  const top = el('div', 'page-top');
  const back = el('button', 'mob-back', tr('会话'));
  back.type = 'button';
  back.onclick = () => document.body.classList.remove('reading');
  const heading = el('h1', '', tr('定时任务'));
  heading.tabIndex = -1;
  const addBtn = el('button', 's-add', tr('新建定时任务'));
  addBtn.type = 'button';
  addBtn.dataset.icon = 'plus';
  addBtn.onclick = () => openModal();
  top.append(back, heading, addBtn);

  const note = el('p', 's-note', tr('仅在 AI 总管运行时执行'));
  const statusBox = el('div', 's-empty');
  statusBox.hidden = true;
  const grid = el('div', 's-grid');
  root.append(top, note, statusBox, grid);

  function iconBtn(label, iconName, click, extraCls = '') {
    const b = el('button', 'ico' + (extraCls ? ' ' + extraCls : ''), label);
    b.type = 'button';
    b.dataset.icon = iconName;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.onclick = click;
    return b;
  }

  function runDot(run) {
    const label = RUN_LABEL[run.status] || run.status;
    const tip = [shortDateTime(run.at), label, ts(run.note)].filter(Boolean).join(' · ');
    const tag = run.threadId ? 'button' : 'span';
    const node = el(tag, 's-dot st-' + run.status, RUN_GLYPH[run.status] || '·');
    if (run.threadId) {
      node.type = 'button';
      node.onclick = () => open(run.threadId);
    } else {
      node.tabIndex = 0;
      node.setAttribute('role', 'img');
    }
    node.title = tip;
    node.setAttribute('aria-label', tip + (run.threadId ? tr('，点击查看会话') : ''));
    return node;
  }

  function cardNode(item) {
    const paused = item.state === 'paused';
    const card = el('article', 's-card' + (paused ? ' s-paused' : '') + (highlightId === item.id ? ' s-focus' : ''));

    const head = el('div', 's-head');
    const sw = el('input');
    sw.type = 'checkbox';
    sw.setAttribute('role', 'switch');
    sw.checked = !paused;
    sw.setAttribute('aria-label', paused ? tr('开启定时任务：{0}', item.name) : tr('暂停定时任务：{0}', item.name));
    sw.onchange = async () => {
      sw.disabled = true;
      try {
        await api(`/api/schedules/${item.id}/${sw.checked ? 'resume' : 'pause'}`, {}, 'POST');
        notify(sw.checked ? tr('已开启') : tr('已暂停'));
        load();
      } catch (e) {
        sw.checked = !sw.checked;
        notify(e.message);
      } finally { sw.disabled = false }
    };

    const name = el('h2', 's-name', item.name);
    name.title = item.name;
    head.append(sw, name);
    if (item.running) head.append(el('span', 's-badge s-running', tr('运行中')));
    else if (paused) head.append(el('span', 's-badge', tr('已暂停')));

    const acts = el('div', 's-acts');
    const playBtn = iconBtn(tr('即将运行'), 'play', () => runNow(item, playBtn));
    playBtn.disabled = item.running;
    acts.append(
      playBtn,
      iconBtn(tr('修改'), 'edit', () => openModal({ edit: item })),
      iconBtn(tr('删除'), 'trash', () => removeSchedule(item), 's-del')
    );
    head.append(acts);
    card.append(head);

    const when = el('div', 's-when');
    when.append(el('span', '', formatRule(item.rule)));
    if (!paused) {
      const nextText = item.nextAt ? relativeNext(item.nextAt) : tr('已完成');
      const nxt = el('span', 's-next', nextText);
      if (item.nextAt) nxt.title = tr('下次运行：{0}', shortDateTime(item.nextAt));
      when.append(nxt);
    }
    card.append(when);

    const meta = el('div', 's-meta');
    const who = el('span', 's-who p-' + item.provider);
    who.append(el('span', 'dot p-' + item.provider), NAME[item.provider] || item.provider);
    const folder = el('span', 's-folder', item.folder);
    folder.title = item.cwd;
    meta.append(who, '·', folder, el('span', 's-tag', item.canWrite ? tr('可修改文件') : tr('只读')));
    if (item.model === 'auto') meta.append(el('span', 's-tag', tr('自动选择模型')));
    else if (item.model) meta.append(el('span', 's-tag', [item.model, item.effort].filter(Boolean).join('/')));
    card.append(meta);

    if (paused && item.pausedWhy) {
      const alert = el('div', 's-banner s-alert');
      alert.setAttribute('role', 'status');
      const go = el('button', 's-go', tr('继续'));
      go.type = 'button';
      go.onclick = async () => {
        go.disabled = true;
        try {
          await api(`/api/schedules/${item.id}/resume`, {}, 'POST');
          notify(tr('已继续运行'));
          load();
        } catch (e) { notify(e.message); go.disabled = false }
      };
      alert.append(el('span', '', item.pausedWhy), go);
      card.append(alert);
    }

    const latest = item.runs?.[0];
    if (latest?.status === 'missed' && !dismissed.has(latest.id)) {
      const banner = el('div', 's-banner');
      const rerun = el('button', 's-go', tr('立即运行'));
      rerun.type = 'button';
      rerun.disabled = item.running;
      rerun.onclick = () => runNow(item, rerun);
      const skip = el('button', '', tr('取消'));
      skip.type = 'button';
      skip.onclick = () => dismissMissed(latest.id);
      banner.append(el('span', '', tr('{0} 时软件未打开，已错过', missedLabel(latest.dueAt))), rerun, skip);
      card.append(banner);
    }

    if (item.runs?.length) {
      const runs = el('div', 's-runs');
      runs.append(el('span', 's-runs-lbl', tr('最近运行记录')));
      for (const r of [...item.runs].reverse()) runs.append(runDot(r));
      card.append(runs);
    }

    return card;
  }

  async function runNow(item, triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await api(`/api/schedules/${item.id}/run`, {}, 'POST');
      notify(res.queued ? tr('已加入队列，即将运行') : tr('已开始运行'));
      load();
    } catch (e) {
      notify(e.message || tr('启动失败'));
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function removeSchedule(item) {
    if (!confirm(tr('确定删除定时任务「{0}」？已生成的历史会话将会保留。', item.name))) return;
    try {
      await api(`/api/schedules/${item.id}/delete`, {}, 'POST');
      notify(tr('已删除'));
      load();
    } catch (e) { notify(e.message) }
  }

  function draw() {
    grid.replaceChildren();
    if (!items.length) {
      statusBox.hidden = false;
      statusBox.replaceChildren(el('p', '', tr('暂无定时任务。点击右上角「新建定时任务」，或从下方模板开始：')));
      const exGrid = el('div', 's-examples');
      for (const ex of EXAMPLES) {
        const b = el('button', 's-example');
        b.type = 'button';
        b.append(el('strong', '', ex.title), el('small', '', ex.sub));
        b.onclick = () => openModal({ preset: ex });
        exGrid.append(b);
      }
      statusBox.append(exGrid);
      return;
    }
    statusBox.hidden = true;
    for (const item of items) grid.append(cardNode(item));
  }

  async function load() {
    if (!pageOpen) return;
    const token = ++reqSeq;
    try {
      const data = await api('/api/schedules');
      if (token !== reqSeq || !pageOpen) return;
      items = data.schedules || [];
      draw();
    } catch (e) {
      if (token !== reqSeq || !pageOpen) return;
      items = [];
      grid.replaceChildren();
      statusBox.hidden = false;
      statusBox.replaceChildren(el('p', '', e.message || tr('加载定时任务失败，请稍后重试。')));
    }
  }

  function show(focusId = null) {
    if (enter() === false) return;
    storeLocal('thread', '__schedules__');
    pageOpen = true;
    highlightId = focusId || null;
    root.hidden = false;
    btn.setAttribute('aria-current', 'true');
    document.title = tr('定时任务 · AI 总管');
    heading.focus({ preventScroll: true });
    loadOptions();
    load();
    clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      items.forEach((item, i) => {
        if (item.nextAt && item.state !== 'paused') grid.children[i].querySelector('.s-next').textContent = relativeNext(item.nextAt);
      });
    }, 30000);
  }

  function leave() {
    pageOpen = false;
    highlightId = null;
    ++reqSeq;
    clearInterval(tickTimer);
    tickTimer = null;
    root.hidden = true;
    btn.removeAttribute('aria-current');
  }

  /* ---- 新建 / 修改弹窗 ---- */
  const modal = el('dialog', 's-dialog');
  modal.setAttribute('aria-labelledby', 's-modal-title');
  const form = el('form');
  const mTitle = el('h2', '', tr('新建定时任务'));
  mTitle.id = 's-modal-title';

  const fText = el('label', 's-field', tr('任务内容'));
  const mText = el('textarea');
  mText.rows = 4;
  mText.maxLength = 10000;
  mText.placeholder = tr('请输入每次定时运行要 AI 执行的内容（最多 10000 字）');
  fText.append(mText);

  const fName = el('label', 's-field', tr('名称（选填）'));
  const mName = el('input');
  mName.type = 'text';
  mName.maxLength = 60;
  mName.placeholder = tr('留空则自动使用内容第一句');
  fName.append(mName);

  const fProv = el('div', 's-field');
  fProv.append(el('span', '', tr('使用 AI')));
  const mProvRow = el('div', 'providers');
  mProvRow.setAttribute('role', 'group');
  mProvRow.setAttribute('aria-label', tr('选择 AI'));
  fProv.append(mProvRow);

  const fCwd = el('div', 's-field');
  const cwdLbl = el('label', '', tr('文件夹'));
  cwdLbl.htmlFor = 's-cwd-input';
  const mCwd = el('input');
  mCwd.id = 's-cwd-input';
  mCwd.type = 'text';
  mCwd.setAttribute('list', 'all-folders');
  mCwd.placeholder = tr('选择或输入完整路径');
  mCwd.autocomplete = 'off';
  const mRecent = el('div', 'quick');
  fCwd.append(cwdLbl, mCwd, mRecent);

  const fWhen = el('div', 's-field');
  fWhen.append(el('span', '', tr('运行时间')));
  const ruleTabs = el('div', 's-rule-tabs');
  ruleTabs.setAttribute('role', 'group');
  ruleTabs.setAttribute('aria-label', tr('定时方式'));
  const ruleSub = el('div', 's-row');
  const mPreview = el('p', 's-preview');
  fWhen.append(ruleTabs, ruleSub, mPreview);

  const mTime = el('input');
  mTime.type = 'time';
  mTime.setAttribute('aria-label', tr('时间'));
  const mDaysBox = el('div', 's-days');
  mDaysBox.setAttribute('role', 'group');
  mDaysBox.setAttribute('aria-label', tr('星期几'));
  const mHours = el('input', 's-num');
  mHours.type = 'number';
  mHours.min = '1';
  mHours.max = '168';
  mHours.setAttribute('aria-label', tr('间隔小时数'));
  const mOnce = el('input');
  mOnce.type = 'datetime-local';
  mOnce.setAttribute('aria-label', tr('运行日期和时间'));

  const fWrite = el('div', 's-field');
  const writeLbl = el('label', 's-check-row');
  const mWrite = el('input');
  mWrite.type = 'checkbox';
  writeLbl.append(mWrite, tr('允许修改文件'));
  const writeNote = el('p', 's-sub', tr('修改前会自动备份，支持撤回'));
  writeNote.hidden = true;
  mWrite.onchange = () => { writeNote.hidden = !mWrite.checked };
  fWrite.append(writeLbl, writeNote);

  const fLimit = el('div', 's-field');
  fLimit.append(el('span', '', tr('运行限时 / 模型与思考强度')));
  const mExtraRow = el('div', 's-row');
  const mLimit = el('input', 's-num');
  mLimit.type = 'number';
  mLimit.min = '1';
  mLimit.max = '120';
  mLimit.setAttribute('aria-label', tr('运行限时（分钟）'));
  const mModel = el('select');
  mModel.setAttribute('aria-label', tr('选择模型'));
  const mEffort = el('select');
  mEffort.setAttribute('aria-label', tr('选择思考强度'));
  mEffort.hidden = true;
  mExtraRow.append(mLimit, el('span', '', tr('分钟')), mModel, mEffort);
  fLimit.append(mExtraRow);

  const mErr = el('div', 's-err');
  mErr.setAttribute('role', 'alert');
  const mFoot = el('div', 's-foot');
  const mCancel = el('button', '', tr('取消'));
  mCancel.type = 'button';
  mCancel.onclick = () => modal.close();
  const mSave = el('button', 's-primary', tr('保存'));
  mSave.type = 'submit';
  mFoot.append(mCancel, mSave);

  form.append(mTitle, fText, fName, fProv, fCwd, fWhen, fWrite, fLimit, mErr, mFoot);
  modal.append(form);
  document.body.append(modal);

  let modalCtx = null;

  function buildRuleFromForm() {
    const type = modalCtx?.ruleType || 'daily';
    if (type === 'daily') return { type: 'daily', time: mTime.value };
    if (type === 'weekly') return { type: 'weekly', days: [...(modalCtx.days || [1])].sort((a, b) => a - b), time: mTime.value };
    if (type === 'every') return { type: 'every', hours: Number(mHours.value) };
    if (type === 'once') {
      const original = modalCtx.edit?.rule;
      if (original?.type === 'once' && mOnce.value === toDatetimeLocal(original.at)) return original;
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(mOnce.value || '');
      const ms = m ? localWallToEpoch(+m[1], +m[2], +m[3], +m[4], +m[5]) : NaN;
      return { type: 'once', at: ms };
    }
    return null;
  }

  function updatePreview() {
    if (!modalCtx) return;
    const rule = buildRuleFromForm();
    const now = Date.now();
    if (rule.time === '') { mPreview.textContent = tr('请选择时间。'); return }
    if (rule.type === 'weekly' && !rule.days.length) {
      mPreview.textContent = tr('请至少选一天。');
      return;
    }
    if (rule.type === 'every' && (!Number.isInteger(rule.hours) || rule.hours < 1 || rule.hours > 168)) {
      mPreview.textContent = tr('请填写 1 到 168 之间的整数小时。');
      return;
    }
    if (rule.type === 'once') {
      if (!Number.isFinite(rule.at)) { mPreview.textContent = tr('请选择日期和时间。'); return }
      if (rule.at <= now) { mPreview.textContent = tr('该时间已过，请选择未来的时间。'); return }
      mPreview.textContent = tr('运行时间：{0}', shortDateTime(rule.at));
      return;
    }
    const edit = modalCtx.edit;
    const keepNext = rule.type === 'every' && edit?.rule.type === 'every' && edit.rule.hours === rule.hours && edit.nextAt > now;
    const list = keepNext ? [edit.nextAt, ...nextRuns(rule, 2, edit.nextAt)] : nextRuns(rule, 3, now);
    mPreview.textContent = list.length ? tr('接下来三次：{0}', list.map(shortDateTime).join(sep.list)) : '';
  }

  function renderRuleControls() {
    ruleTabs.replaceChildren();
    for (const [k, label] of [['daily', tr('每天')], ['weekly', tr('每周')], ['every', tr('按小时间隔')], ['once', tr('仅一次')]]) {
      const b = el('button', '', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(modalCtx.ruleType === k));
      b.onclick = () => { modalCtx.ruleType = k; renderRuleControls() };
      ruleTabs.append(b);
    }
    ruleSub.replaceChildren();
    if (modalCtx.ruleType === 'daily') {
      ruleSub.append(el('span', '', tr('每天')), mTime);
    } else if (modalCtx.ruleType === 'weekly') {
      mDaysBox.replaceChildren();
      for (let d = 1; d <= 7; d++) {
        const b = el('button', '', WEEKDAYS[d - 1]);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(modalCtx.days.has(d)));
        b.onclick = () => {
          if (modalCtx.days.has(d)) modalCtx.days.delete(d);
          else modalCtx.days.add(d);
          b.setAttribute('aria-pressed', String(modalCtx.days.has(d)));
          updatePreview();
        };
        mDaysBox.append(b);
      }
      ruleSub.append(mDaysBox, mTime);
    } else if (modalCtx.ruleType === 'every') {
      ruleSub.append(...tn('每 {0} 小时', mHours).map(x => x === mHours ? x : el('span', '', x.trim())));
    } else if (modalCtx.ruleType === 'once') {
      ruleSub.append(mOnce);
    }
    updatePreview();
  }

  mTime.oninput = mHours.oninput = mOnce.oninput = updatePreview;

  mWrite.addEventListener('change', () => { if (modalCtx) renderModalProviders() });
  function renderModalProviders() {
    const opts = getOptions();
    const map = new Map((opts?.providers || []).map(p => [p.id, p]));
    mProvRow.replaceChildren();
    for (const id of PROVIDERS) {
      if (!shown().includes(id) && modalCtx.provider !== id) continue;
      const info = map.get(id);
      const b = el('button', 'p-' + id);
      b.type = 'button';
      b.append(el('span', 'dot p-' + id), (NAME[id] || id) + (shown().includes(id) ? '' : tr('（未安装）')));
      const blocked = !canRead(id) && !mWrite.checked;
      b.disabled = blocked || (!!opts && !info?.ok && modalCtx.provider !== id);
      if (blocked) b.title = tr('该 AI 不支持只读，请先勾选允许修改文件。');
      b.setAttribute('aria-pressed', String(modalCtx.provider === id));
      b.onclick = () => {
        if (modalCtx.provider === id) return;
        modalCtx.provider = id;
        if (modalCtx.model !== 'auto') { modalCtx.model = ''; modalCtx.effort = '' }
        renderModalProviders();
        renderModalModels();
      };
      mProvRow.append(b);
    }
  }

  function renderModalRecent() {
    const opts = getOptions();
    const paths = (opts?.folders || []).map(f => f.cwd).filter(p => !/[\\/]g-p-[0-9a-f]+$/.test(p)).slice(0, 4);
    const parts = paths.map(p => p.split(/[\\/]/).filter(Boolean));
    mRecent.replaceChildren();
    parts.forEach((p, i) => {
      const same = parts.some((q, j) => j !== i && q.at(-1) === p.at(-1));
      const b = el('button', '', p.slice(same ? -2 : -1).join('/') || paths[i]);
      b.type = 'button';
      b.title = paths[i];
      b.onclick = () => { mCwd.value = paths[i] };
      mRecent.append(b);
    });
  }

  function renderModalEfforts() {
    const opts = getOptions();
    const prov = (opts?.providers || []).find(p => p.id === modalCtx.provider);
    const model = prov?.models?.find(m => m.id === mModel.value);
    const list = mModel.value && mModel.value !== 'auto' && model?.efforts?.length ? model.efforts : [];
    mEffort.hidden = !list.length;
    mEffort.replaceChildren(new Option(tr('默认思考强度'), ''));
    for (const ef of list) mEffort.add(new Option(ef, ef));
    mEffort.value = list.includes(modalCtx.effort) ? modalCtx.effort : '';
  }

  function renderModalModels() {
    const opts = getOptions();
    const prov = (opts?.providers || []).find(p => p.id === modalCtx.provider);
    const models = prov?.models || [];
    mModel.replaceChildren(new Option(tr('默认模型'), ''));
    if (BUILTINS.includes(modalCtx.provider)) mModel.prepend(new Option(tr('自动'), 'auto'));
    else if (modalCtx.model === 'auto') modalCtx.model = '';
    for (const m of models) mModel.add(new Option(m.name || m.id, m.id));
    if (modalCtx.model === 'auto' || !modalCtx.model) mModel.value = modalCtx.model || '';
    else if (models.some(m => m.id === modalCtx.model)) mModel.value = modalCtx.model;
    else {
      mModel.add(new Option(modalCtx.model, modalCtx.model));
      mModel.value = modalCtx.model;
    }
    renderModalEfforts();
  }

  mModel.onchange = () => { modalCtx.model = mModel.value; modalCtx.effort = ''; renderModalEfforts() };
  mEffort.onchange = () => { modalCtx.effort = mEffort.value };

  function defaultProvider() {
    const opts = getOptions();
    return (opts?.providers || []).find(p => p.ok)?.id || shown()[0];
  }

  function openModal({ edit, preset } = {}) {
    loadOptions();
    const opts = getOptions();
    const fallbackCwd = currentProject() || readLocal('cwd') || opts?.folders?.[0]?.cwd || '';
    const src = edit || preset || {};
    const rule = src.rule || { type: 'daily', time: '08:30' };
    const nextHour = new Date(Date.now() + 3600000);
    nextHour.setMinutes(0, 0, 0);

    modalCtx = {
      edit: edit || null,
      saving: false,
      provider: edit ? edit.provider : defaultProvider(),
      model: edit ? (edit.model ?? '') : 'auto',
      effort: edit ? (edit.effort ?? '') : '',
      ruleType: rule.type || 'daily',
      days: new Set(rule.type === 'weekly' && rule.days?.length ? rule.days : [1])
    };
    mTitle.textContent = edit ? tr('修改定时任务') : tr('新建定时任务');
    mText.value = src.text || '';
    mName.value = src.name || '';
    mCwd.value = edit ? edit.cwd : fallbackCwd;
    mTime.value = rule.time || (modalCtx.ruleType === 'weekly' ? '09:00' : '08:30');
    mHours.value = String(rule.type === 'every' ? rule.hours : 6);
    mOnce.value = toDatetimeLocal(rule.type === 'once' ? rule.at : +nextHour);
    mWrite.checked = !!edit?.canWrite;
    writeNote.hidden = !mWrite.checked;
    mLimit.value = String(edit?.limitMin ?? 20);
    mErr.textContent = '';
    mSave.disabled = false;

    renderModalProviders();
    renderModalRecent();
    renderRuleControls();
    renderModalModels();
    if (!modal.open) modal.showModal();
    mText.focus();
  }

  form.onsubmit = async e => {
    e.preventDefault();
    if (!modalCtx || modalCtx.saving) return;
    if (!mWrite.checked && !canRead(modalCtx.provider)) {
      mErr.textContent = tr('这家不支持只读，请换一家。');
      return;
    }
    const text = mText.value.trim();
    if (!text) { mErr.textContent = tr('请输入任务内容。'); mText.focus(); return }
    const name = mName.value.trim() || clip(firstSentence(text) || text.split(/\r?\n/)[0].trim(), 60);
    const cwd = mCwd.value.trim();
    if (!cwd) { mErr.textContent = tr('请选择或填写文件夹路径。'); mCwd.focus(); return }
    const rule = buildRuleFromForm();
    if (rule.time === '') { mErr.textContent = tr('请选择时间。'); mTime.focus(); return }
    if (rule.type === 'weekly' && !rule.days.length) { mErr.textContent = tr('请至少选一天。'); return }
    if (rule.type === 'every' && (!Number.isInteger(rule.hours) || rule.hours < 1 || rule.hours > 168)) {
      mErr.textContent = tr('间隔要填 1 到 168 小时之间的整数。'); mHours.focus(); return
    }
    if (rule.type === 'once' && (!Number.isFinite(rule.at) || rule.at <= Date.now())) {
      mErr.textContent = tr('一次性任务的时间必须是将来的时间。'); mOnce.focus(); return
    }
    const limitMin = Number(mLimit.value);
    if (!Number.isInteger(limitMin) || limitMin < 1 || limitMin > 120) {
      mErr.textContent = tr('限时要填 1 到 120 分钟之间的整数。'); mLimit.focus(); return
    }
    const model = mModel.value || null;
    const effort = (mEffort.hidden ? modalCtx.effort : mEffort.value) || null;
    const body = {
      name, text, provider: modalCtx.provider, model, effort, cwd, rule,
      canWrite: mWrite.checked, limitMin
    };
    const ctx = modalCtx;
    ctx.saving = true;
    mSave.disabled = true;
    mErr.textContent = '';
    try {
      if (modalCtx.edit) {
        await api('/api/schedules/' + modalCtx.edit.id, body, 'PATCH');
        notify(tr('已保存修改'));
      } else {
        await api('/api/schedules', body, 'POST');
        notify(tr('定时任务已创建'));
      }
      if (modalCtx === ctx) modal.close();
      load();
    } catch (err) {
      if (modalCtx === ctx) mErr.textContent = err.message || tr('保存失败，请重试。');
    } finally {
      ctx.saving = false;
      if (modalCtx === ctx) mSave.disabled = false;
    }
  };

  function onUpdate() {
    if (pageOpen) load();
  }

  function onOptions() {
    if (modal.open && modalCtx) {
      renderModalProviders();
      renderModalRecent();
      renderModalModels();
    }
  }

  function closeDialogs() {
    if (modal.open) modal.close();
  }

  return { show, leave, onUpdate, onOptions, closeDialogs };
}
