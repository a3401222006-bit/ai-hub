import { t, lang } from './i18n.js';
// 决定墙页面、记录/编辑弹窗、划词记决定、轻提示和发送时带上决定
import { cleanTitle } from './titles.js';
const clip = (s, n) => {
  const arr = Array.from(s || '');
  return arr.length > n ? arr.slice(0, Math.max(0, n - 1)).join('') + '…' : (s || '');
};

// 从整条消息里挑第一句当默认决定文字，用户可接着改
export function firstSentence(text) {
  const clean = (text || '')
    .replace(/^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\1[ \t]*$|(?![\s\S]))/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`#_~>]/g, '');
  const line = clean.split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  const m = /^(.{1,200}?[。！？!?])/.exec(line);
  return clip(m ? m[1] : line, 200).trim();
}

// 从 AskUserQuestion / ask_question 的工具输出里取出用户的回答
export function parseAskAnswer(output) {
  const raw = String(output || '').trim();
  if (!raw) return '';
  const marker = raw.indexOf('User has answered your questions:');
  if (marker >= 0) {
    const body = raw.slice(marker + 33).replace(/\.\s*You can now continue[\s\S]*$/i, '').trim();
    const pairs = [...body.matchAll(/"([^"]+)"="([^"]+)"/g)].map(m => m[2].trim()).filter(Boolean);
    if (pairs.length) return clip(pairs.join('；'), 200);
  }
  try {
    const data = JSON.parse(raw);
    const ans = data?.answers || data;
    if (ans && typeof ans === 'object') {
      const vals = Object.values(ans).flat().map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean);
      if (vals.length) return clip(vals.join('；'), 200);
    }
  } catch { }
  return clip(raw.split(/\r?\n/).map(s => s.trim()).find(Boolean) || '', 200);
}

// 解析发送前缀里的【已定下的事 · N 条】块，供界面折叠展示
export function parseCarriedBlock(block) {
  const m = /^【已定下的事 · (\d+) 条】\r?\n([\s\S]*?)\r?\n【已定下的事到此】/.exec(block || '');
  if (!m) return null;
  const body = m[2].replace(/^这个项目已经定下的事[^\n]*\r?\n?/, '').trim();
  return { count: Number(m[1]), body };
}

function shortDate(ms) {
  const d = new Date(ms), now = new Date();
  if (lang !== 'zh-CN') return d.toLocaleDateString(lang, { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric' });
  const md = t('{0}月{1}日', d.getMonth() + 1, d.getDate());
  return d.getFullYear() === now.getFullYear() ? md : t('{0}年{1}', d.getFullYear(), md);
}

function folderLabel(p, allPaths) {
  if (!p) return t('通用');
  const parts = p.split(/[\\/]/).filter(Boolean);
  const tail = parts.at(-1) || p;
  const same = allPaths.some(q => q && q !== p && q.split(/[\\/]/).filter(Boolean).at(-1) === tail);
  return same ? parts.slice(-2).join('/') : tail;
}

export function decisionsFeature({
  $, el, api, NAME, PROVIDERS, settings, enter, open, notify, noticeDelay, storeLocal,
  currentThread, currentItems, currentProject, getFolders, isNewChat, isComparing, draftKey
}) {
  const root = $('decisions'), btn = $('decisions-btn');
  const hintBox = $('decision-hint'), carryBox = $('decision-carry');
  let wallOpen = false, wallReq = 0, wallItems = [], wallProjects = [];
  let filterProject = '', filterAll = false, searchTimer = null;

  /* ---- 1. 决定墙页面 ---- */
  const top = el('div', 'page-top');
  const back = el('button', 'mob-back', t('会话'));
  back.type = 'button';
  back.onclick = () => document.body.classList.remove('reading');
  const heading = el('h1', '', t('决定记录'));
  heading.tabIndex = -1;
  const addBtn = el('button', 'd-add', t('新建决定'));
  addBtn.type = 'button';
  addBtn.dataset.icon = 'plus';
  addBtn.onclick = () => openModal({
    project: filterProject === '__none__' ? null : (filterProject || currentProject() || null)
  });
  top.append(back, heading, addBtn);

  const bar = el('div', 'd-bar');
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('搜索决定或理由');
  search.setAttribute('aria-label', t('搜索决定或理由'));
  search.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadWall, 200) };

  const projSel = el('select');
  projSel.setAttribute('aria-label', t('按项目筛选'));
  projSel.onchange = () => { filterProject = projSel.value; loadWall() };

  const oldLabel = el('label', 'd-old-check');
  const oldCheck = el('input');
  oldCheck.type = 'checkbox';
  oldCheck.onchange = () => { filterAll = oldCheck.checked; loadWall() };
  oldLabel.append(oldCheck, t('包含已变更的决定'));
  bar.append(search, projSel, oldLabel);

  const wallStatus = el('div', 'd-empty');
  wallStatus.setAttribute('role', 'status');
  wallStatus.hidden = true;
  const grid = el('div', 'd-grid');
  root.append(top, el('p', 'd-sub', t('将已确定的事项保存在这里。新建会话时可附带给 AI，避免每次重复说明。')), bar, wallStatus, grid);

  function iconBtn(label, iconName, click, extraCls = '') {
    const b = el('button', 'ico' + (extraCls ? ' ' + extraCls : ''), label);
    b.type = 'button';
    b.dataset.icon = iconName;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.onclick = click;
    return b;
  }

  function fillProjectSelect(projects) {
    const paths = projects.map(p => p.project).filter(Boolean);
    const keep = filterProject;
    projSel.replaceChildren(new Option(t('全部项目'), ''));
    const general = projects.find(p => p.project === null);
    projSel.add(new Option(general ? t('通用 ({0})', general.count) : t('通用'), '__none__'));
    for (const p of projects) {
      if (p.project === null) continue;
      projSel.add(new Option(`${folderLabel(p.project, paths)} (${p.count})`, p.project));
    }
    if (keep && keep !== '__none__' && !paths.includes(keep)) {
      projSel.add(new Option(`${folderLabel(keep, [...paths, keep])} (0)`, keep));
    }
    projSel.value = keep;
  }

  function cardNode(item, byId) {
    const old = item.state !== 'on';
    const card = el('article', 'd-card' + (old ? ' d-old' : ''));
    card.append(el('p', 'd-text', item.text));
    if (item.why) card.append(el('p', 'd-why', item.why));
    if (item.replacesText) {
      const prev = el('details', 'd-prev');
      prev.append(el('summary', '', t('原内容：{0}', clip(item.replacesText, 40))), el('p', '', item.replacesText));
      card.append(prev);
    }
    const meta = el('div', 'd-meta');
    const dt = el('time', '', shortDate(item.createdAt));
    dt.title = new Date(item.createdAt).toLocaleString(lang);
    meta.append(dt);
    if (item.provider && NAME[item.provider]) {
      const who = el('span', 'd-who p-' + item.provider);
      who.append(el('span', 'dot p-' + item.provider), NAME[item.provider]);
      meta.append('·', who);
    }
    if (!filterProject) meta.append('·', el('span', '', item.projectName));
    if (item.threadId) {
      const src = el('button', 'd-src', t('来自《{0}》', cleanTitle(item.threadTitle)));
      src.type = 'button';
      src.title = item.threadTitle || t('打开原会话');
      src.onclick = () => open(item.threadId, item.itemOrd ?? null);
      meta.append('·', src);
    }
    if (item.state === 'dropped') meta.append(el('span', 'd-tag', t('已作废')));
    else if (item.state === 'replaced') meta.append(el('span', 'd-tag', t('已被替代')));
    card.append(meta);

    const acts = el('div', 'd-acts');
    acts.append(iconBtn(t('修改'), 'edit', () => openModal({ edit: item })));
    if (item.state === 'on') {
      acts.append(
        iconBtn(t('替换'), 'refresh', () => openModal({ replaces: item, project: item.project })),
        iconBtn(t('作废'), 'minus', () => setState(item.id, 'dropped'))
      );
    } else if (item.state === 'dropped') {
      acts.append(iconBtn(t('恢复有效'), 'check', () => setState(item.id, 'on')));
    } else if (item.state === 'replaced') {
      const rep = item.replacedBy && byId.get(item.replacedBy);
      if (rep?.state === 'dropped') {
        acts.append(iconBtn(t('恢复有效'), 'check', () => setState(item.id, 'on')));
      }
    }
    acts.append(iconBtn(t('删除'), 'trash', () => deleteDecision(item), 'd-del'));
    card.append(acts);
    return card;
  }

  async function setState(id, state) {
    try {
      await api('/api/decisions/' + id, { state }, 'PATCH');
      notify(state === 'dropped' ? t('已作废') : t('已恢复有效'));
      loadWall();
    } catch (e) { notify(e.message) }
  }

  async function deleteDecision(item) {
    const msg = item.replaces
      ? t('确定删除这条决定？删除后，被其替代的旧决定将恢复有效。')
      : t('确定删除这条决定？删除后无法恢复。');
    if (!confirm(msg)) return;
    try {
      await api('/api/decisions/' + item.id + '/delete', {}, 'POST');
      notify(t('已删除'));
      loadWall();
    } catch (e) { notify(e.message) }
  }

  function drawWall() {
    grid.replaceChildren();
    if (!wallItems.length) {
      wallStatus.hidden = false;
      wallStatus.replaceChildren();
      const q = search.value.trim();
      if (q) {
        wallStatus.append(el('p', '', t('未找到包含“{0}”的决定。', q)));
      } else if (filterProject) {
        wallStatus.append(el('p', '', t('该项目暂无决定记录。在会话中点击消息下方的「保存为决定」、选中一段文本，或点击右上角「新建决定」即可保存。')));
        const allBtn = el('button', '', t('查看全部项目'));
        allBtn.type = 'button';
        allBtn.onclick = () => { filterProject = ''; projSel.value = ''; loadWall() };
        wallStatus.append(allBtn);
      } else {
        wallStatus.append(el('p', '', t('暂无决定记录。聊天时点击消息下方的「保存为决定」、选中一段文本，或点击右上角「新建决定」，保存于此便无需再翻找聊天记录。')));
      }
      return;
    }
    wallStatus.hidden = true;
    const byId = new Map(wallItems.map(i => [i.id, i]));
    for (const item of wallItems) grid.append(cardNode(item, byId));
  }

  async function loadWall() {
    if (!wallOpen) return;
    const token = ++wallReq;
    const params = new URLSearchParams();
    if (filterProject) params.set('project', filterProject);
    if (search.value.trim()) params.set('q', search.value.trim());
    if (filterAll) params.set('all', '1');
    try {
      const data = await api('/api/decisions?' + params);
      if (token !== wallReq || !wallOpen) return;
      wallItems = data.items || [];
      wallProjects = data.projects || [];
      fillProjectSelect(wallProjects);
      drawWall();
    } catch (e) {
      if (token !== wallReq || !wallOpen) return;
      grid.replaceChildren();
      wallStatus.hidden = false;
      wallStatus.replaceChildren(el('p', '', e.message || t('加载决定列表失败，请稍后重试。')));
    }
  }

  function show(defaultProject) {
    const startProject = defaultProject !== undefined ? (defaultProject || '') : (currentProject() || '');
    if (enter() === false) return;
    storeLocal('thread', '__decisions__');
    wallOpen = true;
    filterProject = startProject;
    root.hidden = false;
    btn.setAttribute('aria-current', 'true');
    document.title = t('决定记录 · AI 总管');
    heading.focus({ preventScroll: true });
    loadWall();
  }

  function leave() {
    wallOpen = false;
    ++wallReq;
    root.hidden = true;
    btn.removeAttribute('aria-current');
  }

  /* ---- 2. 记成决定 / 编辑 / 换成新的弹窗 ---- */
  const modal = el('dialog', 'd-dialog');
  modal.setAttribute('aria-labelledby', 'd-modal-title');
  const mForm = el('form');
  const mTitle = el('h2', '', t('保存为决定'));
  mTitle.id = 'd-modal-title';
  const mReplacing = el('div', 'd-replacing');
  mReplacing.hidden = true;

  const mTextWrap = el('label', '', t('决定'));
  const mText = el('textarea');
  mText.rows = 3;
  mText.maxLength = 500;
  mText.placeholder = t('输入已确定的内容（1–500 字）');
  mTextWrap.append(mText);

  const mWhyWrap = el('label', '', t('理由（选填）'));
  const mWhy = el('textarea');
  mWhy.rows = 2;
  mWhy.maxLength = 1000;
  mWhy.placeholder = t('说明做出此决定的原因，方便日后查阅');
  mWhyWrap.append(mWhy);

  const mProjWrap = el('label', '', t('所属项目'));
  const mProj = el('select');
  mProjWrap.append(mProj);

  const mRepWrap = el('label', '', t('替代的决定（选填）'));
  const mRep = el('select');
  mRepWrap.append(mRep);

  const mErr = el('div', 'd-err');
  mErr.setAttribute('role', 'alert');

  const mFoot = el('div', 'd-foot');
  const mCancel = el('button', '', t('取消'));
  mCancel.type = 'button';
  mCancel.onclick = () => modal.close();
  const mSave = el('button', 'd-primary', t('保存'));
  mSave.type = 'submit';
  mFoot.append(mCancel, mSave);
  mForm.append(mTitle, mReplacing, mTextWrap, mWhyWrap, mProjWrap, mRepWrap, mErr, mFoot);
  modal.append(mForm);
  document.body.append(modal);

  let modalCtx = null, repReq = 0;

  async function fillReplaceOptions(project) {
    const token = ++repReq;
    mRep.replaceChildren(new Option(t('不替代（新建决定）'), ''));
    const q = new URLSearchParams({ project: project || '__none__' });
    try {
      const { items } = await api('/api/decisions?' + q);
      if (token !== repReq) return;
      for (const item of items) {
        mRep.add(new Option(clip(item.text, 55), item.id));
      }
    } catch { }
  }

  function fillModalProjects(selectedProject) {
    const set = new Set();
    for (const f of getFolders() || []) if (f.cwd) set.add(f.cwd);
    for (const p of wallProjects) if (p.project) set.add(p.project);
    if (selectedProject) set.add(selectedProject);
    const paths = [...set];
    mProj.replaceChildren(new Option(t('通用（不限项目）'), ''));
    for (const p of paths) mProj.add(new Option(folderLabel(p, paths), p));
    mProj.value = selectedProject || '';
  }

  mProj.onchange = () => {
    if (!modalCtx?.edit) fillReplaceOptions(mProj.value || null);
  };

  for (const ta of [mText, mWhy]) {
    ta.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey && (e.ctrlKey || e.metaKey || !matchMedia('(pointer:coarse)').matches)) {
        e.preventDefault();
        if (!e.repeat) mForm.requestSubmit();
      }
    };
  }

  function openModal({ edit, replaces, text = '', why = '', threadId = null, itemId = null, project = null, provider = null } = {}) {
    dismissFloat();
    modalCtx = { edit, replaces, threadId, itemId, project, provider, saving: false };
    mErr.textContent = '';
    mSave.disabled = false;
    mText.value = edit ? edit.text : text;
    mWhy.value = edit ? edit.why : why;
    if (edit) {
      mTitle.textContent = t('修改决定');
      mReplacing.hidden = true;
      mRepWrap.hidden = true;
      mProjWrap.hidden = false;
      fillModalProjects(edit.project);
    } else if (replaces) {
      mTitle.textContent = t('替换决定');
      mReplacing.hidden = false;
      mReplacing.textContent = t('替代：{0}', clip(replaces.text, 120));
      mRepWrap.hidden = true;
      mProjWrap.hidden = true;
    } else {
      mTitle.textContent = threadId ? t('保存为决定') : t('新建决定');
      mReplacing.hidden = true;
      mRepWrap.hidden = false;
      mProjWrap.hidden = !!threadId;
      if (!threadId) fillModalProjects(project);
      fillReplaceOptions(project);
    }
    if (!modal.open) modal.showModal();
    mText.focus();
    mText.setSelectionRange(mText.value.length, mText.value.length);
  }

  mForm.onsubmit = async e => {
    e.preventDefault();
    if (!modalCtx || modalCtx.saving) return;
    const text = mText.value.trim(), why = mWhy.value.trim();
    if (!text) { mErr.textContent = t('决定内容不能为空。'); mText.focus(); return }
    const ctx = modalCtx;
    modalCtx.saving = true;
    mSave.disabled = true;
    mErr.textContent = '';
    try {
      if (modalCtx.edit) {
        await api('/api/decisions/' + modalCtx.edit.id, {
          text, why, project: mProj.value || null
        }, 'PATCH');
        notify(t('已保存修改'));
      } else {
        const body = { text, why };
        if (modalCtx.threadId) {
          body.threadId = modalCtx.threadId;
          if (modalCtx.itemId) body.itemId = modalCtx.itemId;
          if (modalCtx.provider) body.provider = modalCtx.provider;
        } else if (modalCtx.replaces) {
          body.project = modalCtx.replaces.project;
        } else {
          body.project = mProj.value || null;
        }
        const repId = modalCtx.replaces?.id || (!mRepWrap.hidden && mRep.value) || '';
        if (repId) body.replaces = repId;
        await api('/api/decisions', body, 'POST');
        notify(repId ? t('已替换为新决定') : t('已保存为决定'));
      }
      if (modalCtx === ctx) modal.close();
      onUpdate();
    } catch (err) {
      if (modalCtx !== ctx) return;
      mErr.textContent = err.message || t('保存失败，请重试。');
    } finally {
      if (modalCtx === ctx) {
        ctx.saving = false;
        mSave.disabled = false;
      }
    }
  };

  /* ---- 3. 划词浮出「记成决定」按钮 ---- */
  const floatBtn = el('button', 'd-float', t('保存为决定'));
  floatBtn.type = 'button';
  floatBtn.dataset.icon = 'decision';
  floatBtn.hidden = true;
  document.body.append(floatBtn);
  let floatData = null;

  function dismissFloat() {
    if (floatBtn.hidden) return false;
    floatBtn.hidden = true;
    floatData = null;
    return true;
  }

  floatBtn.onmousedown = e => e.preventDefault();
  floatBtn.onclick = () => {
    const data = floatData;
    dismissFloat();
    getSelection()?.removeAllRanges();
    if (data) openModal(data);
  };

  function checkSelection() {
    const msgs = $('msgs');
    if (!msgs || msgs.closest('[hidden]')) return dismissFloat();
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return dismissFloat();
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    const body = node?.closest?.('.msg .body');
    if (!body || !msgs.contains(body)) return dismissFloat();
    const picked = sel.toString().trim();
    if (!picked) return dismissFloat();
    const article = body.closest('.msg[data-ord]');
    const ord = article ? Number(article.dataset.ord) : null;
    const item = ord != null ? (currentItems() || []).find(i => i.ord === ord) : null;
    const thread = currentThread();
    const prov = item && PROVIDERS.includes(item.author) ? item.author : thread?.provider;
    floatData = {
      text: clip(picked, 500),
      threadId: thread?.id || null,
      itemId: item?.id || null,
      project: currentProject() || null,
      provider: PROVIDERS.includes(prov) ? prov : null
    };
    const rect = range.getBoundingClientRect();
    floatBtn.hidden = false;
    const w = floatBtn.offsetWidth || 100;
    floatBtn.style.left = Math.max(8, Math.min(innerWidth - w - 8, rect.right - w / 2)) + 'px';
    floatBtn.style.top = Math.max(8, rect.top - 36) + 'px';
  }

  $('msgs').addEventListener('mouseup', () => queueMicrotask(checkSelection));
  $('msgs').addEventListener('keyup', e => { if (e.shiftKey) checkSelection() });
  $('msgs').addEventListener('scroll', dismissFloat, { passive: true });
  document.addEventListener('mousedown', e => { if (e.target !== floatBtn) dismissFloat() });

  function recordFromMessage(item, text) {
    const thread = currentThread();
    const prov = item && PROVIDERS.includes(item.author) ? item.author : thread?.provider;
    openModal({
      text: firstSentence(text),
      threadId: thread?.id || null,
      itemId: item?.id || null,
      project: currentProject() || null,
      provider: PROVIDERS.includes(prov) ? prov : null
    });
  }

  /* ---- 4. 轻提示（对比选定 / 回答 AI 提问） ---- */
  const hinted = new Set();
  const seenAnswers = new Set();
  let hintTimer = null;

  function scheduleHint() {
    clearTimeout(hintTimer);
    if (hintBox.hidden) return;
    const ms = noticeDelay(8000, hintBox.matches(':hover'), hintBox.matches(':focus-within'));
    if (ms != null) hintTimer = setTimeout(clearHint, ms);
  }
  for (const ev of ['mouseenter', 'mouseleave', 'focusin', 'focusout']) {
    hintBox.addEventListener(ev, () => queueMicrotask(scheduleHint));
  }

  function clearHint() {
    clearTimeout(hintTimer);
    hintTimer = null;
    hintBox.hidden = true;
    hintBox.replaceChildren();
  }

  function hint({ key, summary, text, threadId, itemId = null, provider = null }) {
    if (settings.decisionHint === false) return;
    if (!key || hinted.has(key) || !text?.trim()) return;
    hinted.add(key);
    if (hinted.size > 500) hinted.delete(hinted.values().next().value);
    const label = el('span', 'd-hint-tx', t('已决定：{0}', clip(summary || text, 60)));
    label.title = summary || text;
    const ok = el('button', 'd-hint-ok', t('保存为决定'));
    ok.type = 'button';
    ok.onclick = () => {
      clearHint();
      openModal({
        text: clip(text, 500),
        threadId: threadId || currentThread()?.id || null,
        itemId,
        project: currentProject() || null,
        provider: PROVIDERS.includes(provider) ? provider : null
      });
    };
    const skip = el('button', '', t('跳过'));
    skip.type = 'button';
    skip.onclick = clearHint;
    hintBox.replaceChildren(label, ok, skip);
    hintBox.hidden = false;
    scheduleHint();
  }

  const isAskTool = i => i.kind === 'tool' && (i.toolName === 'AskUserQuestion' || i.toolName === 'ask_question');

  function rememberAnswers(items) {
    for (const i of items || []) {
      if (isAskTool(i) && i.toolStatus === 'done' && i.toolOutput) seenAnswers.add(i.id);
    }
  }

  function onThreadOpen(thread, items) {
    rememberAnswers(items);
    renderCarry(draftKey());
  }

  function onItemsRefresh(thread, items) {
    if (!thread) return;
    for (const i of items || []) {
      if (!isAskTool(i) || i.toolStatus !== 'done' || !i.toolOutput || seenAnswers.has(i.id)) continue;
      seenAnswers.add(i.id);
      const ans = parseAskAnswer(i.toolOutput);
      if (ans) hint({ key: 'ask:' + i.id, summary: ans, text: ans, threadId: thread.id, itemId: i.id, provider: thread.provider });
    }
  }

  function checkPendingAsk(items) {
    const last = [...(items || [])].reverse().find(i => i.kind === 'tool' || i.kind === 'message');
    if (last && isAskTool(last) && !seenAnswers.has(last.id)) return last;
    return null;
  }

  /* ---- 5. 发送时带上决定（新会话勾选 + 会话「⋯」菜单） ---- */
  const picker = el('dialog', 'd-dialog');
  picker.setAttribute('aria-labelledby', 'd-pick-title');
  const pForm = el('form');
  const pHead = el('div', 'd-pick-head');
  const pTitle = el('h2', '', t('选择要附带的决定'));
  pTitle.id = 'd-pick-title';
  const pScopeLabel = el('label', 'd-old-check');
  const pScope = el('input');
  pScope.type = 'checkbox';
  pScopeLabel.append(pScope, t('显示全部项目'));
  pHead.append(pTitle, pScopeLabel);
  const pList = el('div', 'd-pick-list');
  const pErr = el('div', 'd-err');
  pErr.setAttribute('role', 'alert');
  const pFoot = el('div', 'd-foot');
  const pStat = el('span', 'd-pick-stat');
  const pCancel = el('button', '', t('取消'));
  pCancel.type = 'button';
  pCancel.onclick = () => picker.close();
  const pOk = el('button', 'd-primary', t('确定'));
  pOk.type = 'submit';
  pFoot.append(pStat, pCancel, pOk);
  pForm.append(pHead, pList, pErr, pFoot);
  picker.append(pForm);
  document.body.append(picker);

  // 新会话页和各条会话各自记选中的决定
  let newChatCwd = '', newChatPool = [], newChatChecked = false, newChatPicked = null, newChatReq = 0, cwdTimer = null;
  const threadCarried = new Map(); // threadId -> { ids: string[], pool: item[] }
  let pickerCtx = null, pickerReq = 0;

  function drawPickerList(items, selectedSet) {
    pList.replaceChildren();
    pErr.textContent = '';
    if (!items.length) {
      pList.append(el('p', 'd-why', t('这里还没有有效的决定。')));
    }
    const updateStat = () => {
      let n = 0, chars = 0;
      for (const item of items) {
        if (!selectedSet.has(item.id)) continue;
        n++;
        chars += Array.from(item.text).length + Array.from(item.why || '').length;
      }
      pStat.textContent = t('已选 {0} / 20 条 · {1} / 6000 字', n, chars);
      const over = n > 20 || chars > 6000;
      pErr.textContent = n > 20 ? t('一次最多附带 20 条决定。') : chars > 6000 ? t('合计不能超过 6000 字。') : '';
      pOk.disabled = over;
    };
    for (const item of items) {
      const row = el('label', 'd-pick-item');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = selectedSet.has(item.id);
      cb.onchange = () => {
        if (cb.checked) selectedSet.add(item.id); else selectedSet.delete(item.id);
        updateStat();
      };
      const body = el('span', 'd-pick-body');
      body.append(el('span', 'd-pick-tx', item.text));
      const sub = [item.why, pScope.checked ? item.projectName : ''].filter(Boolean).join(' · ');
      if (sub) body.append(el('span', 'd-pick-why', sub));
      row.append(cb, body);
      pList.append(row);
    }
    updateStat();
  }

  async function loadPickerItems() {
    if (!pickerCtx) return;
    const token = ++pickerReq;
    pOk.disabled = true;
    pStat.textContent = '';
    pErr.textContent = '';
    pList.replaceChildren(el('p', 'd-why', t('正在加载…')));
    const q = new URLSearchParams();
    if (!pScope.checked && pickerCtx.project) q.set('project', pickerCtx.project);
    try {
      const { items } = await api('/api/decisions?' + q);
      if (token !== pickerReq) return;
      const visible = items || [];
      const ids = new Set(visible.map(i => i.id));
      // 缩小范围时仍显示已选的决定，方便取消。
      const kept = pickerCtx.items.filter(i => pickerCtx.selected.has(i.id) && !ids.has(i.id));
      pickerCtx.items = visible.concat(kept);
      drawPickerList(pickerCtx.items, pickerCtx.selected);
    } catch (e) {
      if (token !== pickerReq) return;
      pList.replaceChildren(el('p', 'd-err', e.message || t('加载决定列表失败。')));
    }
  }
  pScope.onchange = loadPickerItems;

  pForm.onsubmit = e => {
    e.preventDefault();
    if (!pickerCtx || pOk.disabled) return;
    const ids = (pickerCtx.items || []).filter(i => pickerCtx.selected.has(i.id)).map(i => i.id);
    if (pickerCtx.mode === 'new') {
      newChatPicked = ids;
      newChatChecked = ids.length > 0;
    } else {
      if (ids.length) threadCarried.set(pickerCtx.threadId, { ids });
      else threadCarried.delete(pickerCtx.threadId);
    }
    picker.close();
    renderCarry(draftKey());
  };

  function openPicker({ mode, threadId = null, project = null, initial = [] }) {
    pickerCtx = { mode, threadId, project, selected: new Set(initial), items: [] };
    pScope.checked = !project || (mode === 'thread' && initial.length > 0);
    pScopeLabel.hidden = mode === 'new' && !!project;
    picker.showModal();
    loadPickerItems();
  }

  function renderCarry(key) {
    carryBox.replaceChildren();
    if (!key || isComparing()) { carryBox.hidden = true; return }
    if (key === '__new__' && isNewChat()) {
      if (!newChatPool.length) { carryBox.hidden = true; return }
      const selected = newChatPicked ?? newChatPool.slice(0, 20).map(i => i.id);
      const count = selected.length;
      const lab = el('label');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = newChatChecked && count > 0;
      cb.onchange = () => {
        if (cb.checked && !count) {
          cb.checked = false;
          openPicker({ mode: 'new', project: newChatCwd, initial: newChatPool.slice(0, 20).map(i => i.id) });
          return;
        }
        newChatChecked = cb.checked;
        if (cb.checked) newChatPicked = selected;
      };
      const pickLink = el('button', 'd-carry-link', t('{0} 条', count));
      pickLink.type = 'button';
      pickLink.onclick = e => {
        e.preventDefault();
        openPicker({ mode: 'new', project: newChatCwd, initial: selected });
      };
      lab.append(cb, t('附带此项目的决定'));
      carryBox.append(lab, pickLink);
      carryBox.hidden = false;
      return;
    }
    const entry = threadCarried.get(key);
    if (!entry?.ids?.length) { carryBox.hidden = true; return }
    const change = el('button', '', t('调整'));
    change.type = 'button';
    change.onclick = () => pickForThread(key, currentProject());
    const clear = el('button', '', t('取消'));
    clear.type = 'button';
    clear.onclick = () => { threadCarried.delete(key); renderCarry(key) };
    carryBox.append(el('span', '', t('下一条消息附带 {0} 条决定', entry.ids.length)), change, clear);
    carryBox.hidden = false;
  }

  function fetchNewChatDecisions(dir) {
    if (!dir) { renderCarry(draftKey()); return }
    const token = ++newChatReq;
    api('/api/decisions?project=' + encodeURIComponent(dir)).then(data => {
      if (token !== newChatReq || newChatCwd !== dir) return;
      newChatPool = data.items || [];
      if (picker.open && pickerCtx.mode === 'new' && pickerCtx.project === dir) {
        ++pickerReq;
        pickerCtx.items = newChatPool;
        drawPickerList(newChatPool, pickerCtx.selected);
      }
      if (newChatPicked) {
        const valid = new Set(newChatPool.map(i => i.id));
        newChatPicked = newChatPicked.filter(id => valid.has(id));
        if (!newChatPicked.length) newChatChecked = false;
      }
      renderCarry(draftKey());
    }).catch(() => { /* 刷新失败时保留当前目录的选择 */ });
  }

  function onNewChatCwd(cwd, immediate = false) {
    clearTimeout(cwdTimer);
    const dir = (cwd || '').trim();
    if (dir !== newChatCwd) {
      newChatCwd = dir;
      newChatChecked = false;
      newChatPicked = null;
      newChatPool = [];
      renderCarry(draftKey());
    }
    if (immediate) fetchNewChatDecisions(dir);
    else cwdTimer = setTimeout(() => fetchNewChatDecisions(dir), 250);
  }

  function pickForThread(threadId, project) {
    const existing = threadCarried.get(threadId)?.ids || [];
    openPicker({ mode: 'thread', threadId, project, initial: existing });
  }

  function getCarried(key) {
    if (key === '__new__') {
      if (!newChatChecked || !newChatPool.length) return [];
      return (newChatPicked ?? newChatPool.slice(0, 20).map(i => i.id)).slice(0, 20);
    }
    return threadCarried.get(key)?.ids?.slice(0, 20) || [];
  }

  function clearCarried(key) {
    if (key === '__new__') {
      newChatChecked = false;
      newChatPicked = null;
    } else {
      threadCarried.delete(key);
    }
    renderCarry(draftKey());
  }

  function onUpdate() {
    if (wallOpen) loadWall();
    if (isNewChat() && newChatCwd) fetchNewChatDecisions(newChatCwd);
  }

  function closeDialogs() {
    if (modal.open) modal.close();
    if (picker.open) picker.close();
  }

  return {
    show, leave, onUpdate, recordFromMessage, hint, clearHint,
    onThreadOpen, rememberAnswers, onItemsRefresh, checkPendingAsk,
    onNewChatCwd, pickForThread, getCarried, clearCarried, renderCarry,
    dismissFloat, closeDialogs
  };
}
