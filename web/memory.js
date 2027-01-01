import { t as tr, lang, ts, sep } from './i18n.js';
// 记忆和规则页：集中查看和修改三家的全局规则、项目规则和记忆
import { relativeTime } from './ui.js';
import { changedWords } from './code.js';

const PROJECT_RULE_NAMES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'GEMINI.md', '.claude/CLAUDE.md'];

// 中文 1 字 ≈ 1 token，英文等按 4 字符 ≈ 1 token
export function estimateContext(text) {
  let chars = 0, cjk = 0, other = 0;
  for (const ch of String(text || '')) {
    chars++;
    if (/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/.test(ch)) cjk++;
    else other++;
  }
  return { chars, tokens: cjk + Math.ceil(other / 4) };
}

export function formatTokens(n) {
  if (lang !== 'zh-CN') return new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  if (n >= 10000) return tr('{0} 万', (n / 10000).toFixed(1));
  return n.toLocaleString(lang);
}

// 轻量行级差异对比，用于历史版本查看
export function diffLines(oldText, newText) {
  const a = String(oldText || '').split(/\r\n?|\n/);
  const b = String(newText || '').split(/\r\n?|\n/);
  if (a.length * b.length > 250000) {
    if (oldText === newText) return a.map(line => [' ', line]);
    return [
      ...a.map(line => ['-', line]),
      ...b.map(line => ['+', line])
    ];
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push([' ', a[i++]]); j++;
    } else if (j === b.length || (i < a.length && dp[i + 1][j] >= dp[i][j + 1])) {
      out.push(['-', a[i++]]);
    } else {
      out.push(['+', b[j++]]);
    }
  }
  return out;
}

function buildImportTree(files) {
  const byId = new Map(files.map(f => [f.id, f]));
  const children = new Map();
  const roots = [];
  for (const f of files) {
    if (f.importedBy && byId.has(f.importedBy) && f.importedBy !== f.id) {
      if (!children.has(f.importedBy)) children.set(f.importedBy, []);
      children.get(f.importedBy).push(f);
    } else {
      roots.push(f);
    }
  }
  const flat = [];
  const seen = new Set();
  function walk(node, depth) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    flat.push({ file: node, depth: Math.min(5, depth) });
    for (const child of children.get(node.id) || []) walk(child, depth + 1);
  }
  for (const r of roots) walk(r, 0);
  for (const f of files) if (!seen.has(f.id)) walk(f, 0);
  return flat;
}

function whoSentence(file, byId, NAME) {
  const who = (file.providers || []).map(p => NAME[p] || p).join(sep.list) || 'AI';
  const parent = file.importedBy ? byId.get(file.importedBy) : null;
  if (parent) return tr('被「{0}」引用，{1} 每次开始任务前会一并读取。', parent.name, who);
  if (file.group === 'global') return tr('全局规则：每次使用 {0} 开始任务前都会先读取。', who);
  if (file.group === 'project') return tr('项目规则：在「{0}」中使用 {1} 处理任务前会先读取。', file.project || tr('这个项目'), who);
  return tr('记忆：{0} 在「{1}」中保存的笔记，开始任务前会按需读取。', who, file.project || tr('这个项目'));
}

export function memoryPage({ $, el, api, NAME, markdown, enter, notify, storeLocal, openSettings }) {
  const root = $('memory');
  let opened = false, listReq = 0, fileReq = 0, histReq = 0, searchReq = 0;
  let files = [], projects = [], searchResults = null, searchTimer = null;
  let activeId = null, doc = null, dirty = false, saving = false, deletingReq = null;
  let viewMode = 'edit'; // 'edit' | 'preview'
  let conflict = null, showDisk = false;
  let histOpen = false, histItems = [], histSelected = null;
  let restoreBtn = null;
  let justSavedGit = false;
  const openMemGroups = new Set();

  /* ---- 顶部 ---- */
  const top = el('div', 'page-top');
  const mobBack = el('button', 'mob-back', tr('会话'));
  mobBack.type = 'button';
  mobBack.onclick = () => document.body.classList.remove('reading');
  const backSettings = el('button', '', tr('返回设置'));
  backSettings.type = 'button';
  backSettings.dataset.icon = 'back';
  backSettings.onclick = () => openSettings();
  const heading = el('h1', '', tr('记忆和规则'));
  heading.tabIndex = -1;
  const newRuleBtn = el('button', '', tr('新建项目规则'));
  newRuleBtn.type = 'button';
  newRuleBtn.dataset.icon = 'plus';
  newRuleBtn.onclick = () => openNewRuleDialog();
  const refreshBtn = el('button', 'ico', tr('刷新列表'));
  refreshBtn.type = 'button';
  refreshBtn.dataset.icon = 'refresh';
  refreshBtn.title = tr('刷新列表');
  refreshBtn.setAttribute('aria-label', tr('刷新列表'));
  refreshBtn.onclick = () => loadList();
  top.append(mobBack, backSettings, heading, newRuleBtn, refreshBtn);

  /* ---- 主体双栏 ---- */
  const body = el('div', 'm-body');
  const side = el('aside', 'm-side');
  side.setAttribute('aria-label', tr('记忆和规则列表'));
  const searchWrap = el('div', 'm-search-wrap');
  const searchInput = el('input', 'm-search');
  searchInput.type = 'search';
  searchInput.placeholder = tr('搜索规则或记忆内容');
  searchInput.setAttribute('aria-label', tr('搜索规则或记忆内容'));
  searchInput.oninput = () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (!q) { searchResults = null; drawList(); return }
    searchTimer = setTimeout(() => runSearch(q), 220);
  };
  searchWrap.append(searchInput);
  const listBox = el('div', 'm-list');
  listBox.setAttribute('role', 'navigation');
  listBox.setAttribute('aria-label', tr('文件列表'));
  side.append(searchWrap, listBox);

  const main = el('div', 'm-main');
  body.append(side, main);
  root.append(top, body);

  /* ---- 新建弹窗（项目规则 / 记忆） ---- */
  const dialog = el('dialog', 'm-dialog');
  dialog.setAttribute('aria-labelledby', 'm-dlg-title');
  const dlgForm = el('form');
  const dlgTitle = el('h2');
  dlgTitle.id = 'm-dlg-title';
  const dlgFields = el('div');
  const dlgErr = el('div', 'm-dialog-err');
  dlgErr.setAttribute('role', 'alert');
  const dlgFoot = el('div', 'm-dialog-foot');
  const dlgCancel = el('button', '', tr('取消'));
  dlgCancel.type = 'button';
  dlgCancel.onclick = () => dialog.close();
  const dlgOk = el('button', 'm-primary', tr('创建'));
  dlgOk.type = 'submit';
  dlgFoot.append(dlgCancel, dlgOk);
  dlgForm.append(dlgTitle, dlgFields, dlgErr, dlgFoot);
  dialog.append(dlgForm);
  document.body.append(dialog);
  let dlgSubmit = null;
  dlgForm.onsubmit = async e => {
    e.preventDefault();
    if (!dlgSubmit || dlgOk.disabled) return;
    dlgErr.textContent = '';
    dlgOk.disabled = true;
    try { await dlgSubmit() }
    catch (err) { dlgErr.textContent = err.message || tr('创建失败，请重试。') }
    finally { dlgOk.disabled = false }
  };

  /* ---- 未保存保护与快捷键 ---- */
  window.addEventListener('beforeunload', e => {
    if (opened && dirty) e.preventDefault();
  });
  root.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!e.repeat) saveCurrent();
    }
  });

  function confirmLeave() {
    if (!opened || !dirty) return true;
    return confirm(tr('还有没保存的改动，确定离开吗？'));
  }

  /* ---- 工具 ---- */
  function dotsNode(providers) {
    const wrap = el('span', 'm-dots');
    const names = (providers || []).map(p => NAME[p] || p).join(sep.list);
    wrap.title = names ? tr('读取此文件的 AI：{0}', names) : '';
    for (const p of providers || []) {
      const d = el('span', 'dot p-' + p);
      d.setAttribute('aria-hidden', 'true');
      wrap.append(d);
    }
    if (names) wrap.append(el('span', 'vh', tr('读取此文件的 AI：{0}', names)));
    return wrap;
  }

  function itemButton(file, depth) {
    const btn = el('button', 'm-item' + (depth ? ' m-indent-' + depth : ''));
    btn.type = 'button';
    btn.dataset.id = file.id;
    if (file.id === activeId) btn.setAttribute('aria-current', 'true');
    const row1 = el('div', 'm-item-row');
    const primary = file.group === 'memory' && file.title ? file.title : file.name;
    row1.append(el('span', 'm-item-name', primary), dotsNode(file.providers));
    const row2 = el('div', 'm-item-meta');
    const sub = file.group === 'memory' && file.title ? file.name : (file.title || '');
    row2.append(el('span', 'm-item-sub', sub), el('span', 'm-item-time', relativeTime(file.mtime)));
    btn.title = file.path;
    btn.onclick = () => selectFile(file.id);
    btn.append(row1, row2);
    return btn;
  }

  function drawList() {
    listBox.replaceChildren();
    newRuleBtn.hidden = !projects.length;
    if (searchResults !== null) {
      if (!searchResults.length) {
        listBox.append(el('p', 'note', tr('未找到包含“{0}”的内容。', searchInput.value.trim())));
        return;
      }
      for (const hit of searchResults) {
        const b = el('button', 'm-hit');
        b.type = 'button';
        const t = el('div', 'm-hit-top');
        const label = hit.group === 'memory' && hit.title ? hit.title : hit.name;
        t.append(dotsNode(hit.providers), el('span', '', (hit.project ? hit.project + ' / ' : '') + label), el('span', 'm-hit-line', tr('第 {0} 行', hit.line)));
        b.append(t, el('div', 'm-hit-snip', hit.snippet));
        b.onclick = () => selectFile(hit.id, hit.line);
        listBox.append(b);
      }
      return;
    }

    if (!files.length) {
      listBox.append(el('p', 'note', tr('还没有找到规则或记忆文件。')));
      return;
    }

    // 1. 全局规则
    const globals = files.filter(f => f.group === 'global');
    const gBox = el('div', 'm-group');
    const gChars = globals.reduce((s, f) => s + (f.chars || 0), 0);
    const gTokens = globals.reduce((s, f) => s + (f.tokens || 0), 0);
    const gHead = el('div', 'm-ghead');
    gHead.append(el('strong', '', tr('全局规则')));
    const gStat = el('span', 'm-gstat' + (gChars > 10000 ? ' m-warn' : ''),
      globals.length ? tr('共 {0} 字 · 约 {1} 上下文{2}', gChars.toLocaleString(lang), formatTokens(gTokens), gChars > 10000 ? tr('（偏长）') : '') : tr('暂无'));
    gHead.append(gStat);
    gBox.append(gHead);
    for (const { file, depth } of buildImportTree(globals)) gBox.append(itemButton(file, depth));
    listBox.append(gBox);

    // 2. 项目规则
    const projFiles = files.filter(f => f.group === 'project');
    if (projFiles.length || projects.length) {
      const pBox = el('div', 'm-group');
      const pHead = el('div', 'm-ghead');
      pHead.append(el('strong', '', tr('项目规则')), el('span', 'm-gstat', tr('{0} 份', projFiles.length)));
      pBox.append(pHead);
      const byProj = new Map();
      for (const f of projFiles) {
        const key = f.cwd || f.project || tr('未知项目');
        if (!byProj.has(key)) byProj.set(key, { name: f.project || key, cwd: f.cwd, list: [] });
        byProj.get(key).list.push(f);
      }
      if (!byProj.size) {
        pBox.append(el('p', 'note', tr('最近聊过的项目还没有规则文件。')));
      } else {
        for (const grp of byProj.values()) {
          const sh = el('div', 'm-subhead');
          const nm = el('span', '', grp.name);
          nm.title = grp.cwd || grp.name;
          sh.append(nm);
          if (grp.cwd) {
            const add = el('button', 'm-mini-btn', tr('新建'));
            add.type = 'button';
            add.onclick = () => openNewRuleDialog(grp.cwd);
            sh.append(add);
          }
          pBox.append(sh);
          for (const { file, depth } of buildImportTree(grp.list)) pBox.append(itemButton(file, depth));
        }
      }
      listBox.append(pBox);
    }

    // 3. 记忆（按项目折叠）
    const memFiles = files.filter(f => f.group === 'memory');
    if (memFiles.length) {
      const mBox = el('div', 'm-group');
      const mHead = el('div', 'm-ghead');
      mHead.append(el('strong', '', tr('记忆')), el('span', 'm-gstat', tr('{0} 份', memFiles.length)));
      mBox.append(mHead);
      const byProj = new Map();
      for (const f of memFiles) {
        const key = f.project || tr('其他');
        if (!byProj.has(key)) byProj.set(key, []);
        byProj.get(key).push(f);
      }
      for (const [proj, list] of byProj) {
        const det = el('details', 'm-fold');
        det.open = openMemGroups.has(proj) || list.some(f => f.id === activeId);
        det.ontoggle = () => { if (det.open) openMemGroups.add(proj); else openMemGroups.delete(proj) };
        const sum = el('summary');
        sum.append(el('span', 'm-fold-name', proj), el('span', 'm-fold-cnt', tr('{0} 份', list.length)));
        const add = el('button', 'm-mini-btn', tr('新建'));
        add.type = 'button';
        add.title = tr('为此项目新建记忆文件');
        add.onclick = e => { e.preventDefault(); e.stopPropagation(); openNewMemoryDialog(list[0], proj) };
        sum.append(add);
        det.append(sum);
        const fb = el('div', 'm-fold-body');
        for (const f of list) fb.append(itemButton(f, 0));
        det.append(fb);
        mBox.append(det);
      }
      listBox.append(mBox);
    }
  }

  // 名单键盘上下走
  listBox.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const btns = [...listBox.querySelectorAll('.m-item,.m-hit')].filter(b => b.getClientRects().length);
    const idx = btns.indexOf(document.activeElement);
    if (idx < 0) return;
    e.preventDefault();
    const next = btns[(idx + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length];
    next?.focus();
  });

  async function runSearch(q) {
    const token = ++searchReq;
    try {
      const { results } = await api('/api/memory/search?q=' + encodeURIComponent(q));
      if (token !== searchReq || searchInput.value.trim() !== q) return;
      searchResults = results || [];
      drawList();
    } catch (e) {
      if (token !== searchReq) return;
      notify(e.message || tr('搜索失败。'));
    }
  }

  /* ---- 右边主区 ---- */
  function drawEmpty() {
    main.replaceChildren();
    const box = el('div', 'm-empty');
    if (!files.length) {
      box.append(
        el('h2', '', tr('还没有找到规则或记忆文件')),
        el('p', '', tr('这里存放各家 AI 每次开始任务前自动读取的说明（全局规则、项目中的 CLAUDE.md / AGENTS.md / GEMINI.md），以及它们保存的项目记忆。目前暂无此类文件。'))
      );
      if (projects.length) {
        const row = el('div', 'm-empty-create');
        const sel = el('select');
        sel.setAttribute('aria-label', tr('选择项目'));
        for (const p of projects) sel.add(new Option(p.name, p.cwd));
        const btn = el('button', 'm-primary', tr('为此项目创建 CLAUDE.md'));
        btn.type = 'button';
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const created = await api('/api/memory', { group: 'project', cwd: sel.value, name: 'CLAUDE.md', text: '# 项目规则\n\n' }, 'POST'); // 不翻
            notify(tr('已创建 CLAUDE.md'));
            await loadList(created.id);
          } catch (e) {
            notify(e.message || tr('创建失败。'));
            btn.disabled = false;
          }
        };
        if (projects.length > 1) row.append(sel);
        row.append(btn);
        box.append(row);
      } else {
        box.append(el('p', '', tr('先在任意项目文件夹中开启一次会话，即可返回此处为其创建 CLAUDE.md。')));
      }
    } else {
      box.append(el('p', '', tr('从左侧选择一份规则或记忆文件，即可查看内容、编辑或浏览历史版本。')));
    }
    main.append(box);
  }

  let editorEl = null, statsEl = null, saveBtn = null, undoBtn = null, dirtyTag = null, previewBox = null;

  function currentText() {
    return editorEl ? editorEl.value : (doc?.text ?? '');
  }

  function updateStats() {
    if (!statsEl || !doc) return;
    const text = currentText();
    const { chars, tokens } = estimateContext(text);
    statsEl.replaceChildren(
      el('span', '', tr('共 {0} 字', chars.toLocaleString(lang))),
      '·',
      el('span', '', tr('每次启动约占 {0} 个 Token 上下文', formatTokens(tokens)))
    );
    if (chars > 10000) {
      statsEl.append(el('span', 'm-too-long', tr('文件过长会让每次启动变慢')));
    }
  }

  function updateDirtyUI() {
    if (restoreBtn) restoreBtn.disabled = histSelected?.text == null || saving || !!doc?.readOnly;
    if (dirtyTag) dirtyTag.hidden = !dirty;
    if (saveBtn) saveBtn.disabled = saving || !dirty || !!doc?.readOnly;
    if (undoBtn) undoBtn.disabled = saving || !dirty;
  }

  function drawDiff(target, oldText, newText) {
    target.replaceChildren();
    const lines = diffLines(oldText, newText);
    if (lines.every(([s]) => s === ' ')) {
      target.append(el('div', 'm-diff-sep', tr('这一版和现在的内容完全一样。')));
      return;
    }
    // 只展示有改动及前后各 2 行上下文，中间长段相同折叠
    const keep = new Uint8Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i][0] !== ' ') {
        for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 2); k++) keep[k] = 1;
      }
    }
    let skipping = false;
    for (let i = 0; i < lines.length; i++) {
      if (!keep[i]) {
        if (!skipping) { skipping = true; target.append(el('div', 'm-diff-sep', tr('……（未改动行已收起）……'))) }
        continue;
      }
      skipping = false;
      const [sign, text] = lines[i];
      // 相邻单行替换时标出改动的词
      if (sign === '-' && i + 1 < lines.length && lines[i + 1][0] === '+' && (i + 2 >= lines.length || lines[i + 2][0] !== '+')) {
        const [left, right] = changedWords(text, lines[i + 1][1]);
        for (const [cls, sym, parts] of [['del', '-', left], ['add', '+', right]]) {
          const row = el('div', 'm-diff-line ' + cls);
          row.append(el('span', 'm-diff-sign', sym));
          const span = el('span');
          for (const [chg, seg] of parts) span.append(chg ? el('span', 'm-diff-mark', seg) : seg);
          row.append(span);
          target.append(row);
        }
        i++;
        continue;
      }
      const cls = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
      const row = el('div', 'm-diff-line ' + cls);
      row.append(el('span', 'm-diff-sign', sign), el('span', '', text));
      target.append(row);
    }
  }

  function drawEditor(jumpLine = 0) {
    if (!doc) { drawEmpty(); return }
    const previous = editorEl;
    const focused = previous && document.activeElement === previous;
    const byId = new Map(files.map(f => [f.id, f]));
    main.replaceChildren();

    // 头部
    const head = el('div', 'm-head');
    const row1 = el('div', 'm-head-row');
    const backList = el('button', 'm-back-list', tr('列表'));
    backList.type = 'button';
    backList.dataset.icon = 'back';
    backList.onclick = () => root.classList.remove('m-reading');
    const titleText = doc.group === 'memory' && doc.title ? doc.title : doc.name;
    dirtyTag = el('span', 'm-dirty', tr('● 未保存'));
    dirtyTag.hidden = !dirty;
    row1.append(backList, dotsNode(doc.providers), el('h2', '', titleText), dirtyTag);
    head.append(row1);

    const pathBtn = el('button', 'm-path', doc.path);
    pathBtn.type = 'button';
    pathBtn.dataset.icon = 'copy';
    pathBtn.title = tr('点击复制文件路径：{0}', doc.path);
    pathBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(doc.path); notify(tr('已复制路径')) }
      catch { notify(tr('复制失败，请手动复制')) }
    };
    head.append(pathBtn);
    head.append(el('p', 'm-who', whoSentence(doc, byId, NAME)));
    statsEl = el('div', 'm-stats');
    head.append(statsEl);
    main.append(head);

    // 工具栏
    const bar = el('div', 'm-bar');
    const seg = el('div', 'm-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', tr('查看方式'));
    const editModeBtn = el('button', '', doc.readOnly ? tr('原文') : tr('编辑'));
    editModeBtn.type = 'button';
    editModeBtn.dataset.icon = 'edit';
    editModeBtn.setAttribute('aria-pressed', String(viewMode === 'edit'));
    editModeBtn.onclick = () => { viewMode = 'edit'; syncMode() };
    const prevModeBtn = el('button', '', tr('预览'));
    prevModeBtn.type = 'button';
    prevModeBtn.dataset.icon = 'eye';
    prevModeBtn.setAttribute('aria-pressed', String(viewMode === 'preview'));
    prevModeBtn.onclick = () => { viewMode = 'preview'; syncMode() };
    seg.append(editModeBtn, prevModeBtn);
    bar.append(seg);

    const rightActs = el('div', 'm-bar-right');
    undoBtn = el('button', '', tr('撤销改动'));
    undoBtn.type = 'button';
    undoBtn.onclick = () => {
      if (!dirty || !editorEl) return;
      delete doc._draft;
      editorEl.value = doc.text ?? '';
      dirty = false;
      conflict = null;
      showDisk = false;
      drawEditor();
    };
    saveBtn = el('button', 'm-primary', tr('保存'));
    saveBtn.type = 'button';
    saveBtn.title = tr('保存（Ctrl+S）');
    saveBtn.onclick = () => saveCurrent();
    const histBtn = el('button', '', tr('历史'));
    histBtn.type = 'button';
    histBtn.dataset.icon = 'history';
    histBtn.setAttribute('aria-pressed', String(histOpen));
    histBtn.onclick = () => {
      histOpen = !histOpen;
      if (histOpen) loadHistory();
      else { histSelected = null; drawEditor() }
    };
    rightActs.append(undoBtn, saveBtn, histBtn);
    if (doc.group === 'memory') {
      const delBtn = el('button', 'm-del', tr('删除'));
      delBtn.type = 'button';
      delBtn.dataset.icon = 'trash';
      delBtn.onclick = () => deleteCurrent();
      rightActs.append(delBtn);
    }
    bar.append(rightActs);
    main.append(bar);

    // 只读提示
    if (doc.readOnly) {
      const ro = el('div', 'm-banner m-ro');
      ro.setAttribute('role', 'status');
      ro.textContent = ts(doc.why) || tr('此文件仅可查看，无法修改。');
      main.append(ro);
    }

    // 冲突提示（只对看过的那一版算数）
    if (conflict) {
      const latest = conflict;
      const cf = el('div', 'm-banner m-conflict');
      cf.setAttribute('role', 'alert');
      const seeBtn = el('button', '', showDisk ? tr('收起磁盘版本') : tr('查看磁盘版本'));
      seeBtn.type = 'button';
      seeBtn.onclick = () => { showDisk = !showDisk; drawEditor() };
      const useDiskBtn = el('button', '', tr('使用磁盘版本'));
      useDiskBtn.type = 'button';
      useDiskBtn.onclick = () => {
        Object.assign(doc, {
          text: latest.text, hash: latest.hash, size: latest.size,
          mtime: latest.mtime, readOnly: latest.readOnly, why: latest.why
        });
        delete doc._draft;
        dirty = false;
        conflict = null;
        showDisk = false;
        drawEditor();
        notify(tr('已加载磁盘版本'));
      };
      const overwriteBtn = el('button', '', tr('覆盖磁盘版本'));
      overwriteBtn.type = 'button';
      overwriteBtn.disabled = !!latest.readOnly;
      overwriteBtn.onclick = () => saveCurrent(latest.hash);
      cf.append(el('span', '', tr('该文件已在外部被修改。')), seeBtn, useDiskBtn, overwriteBtn);
      main.append(cf);
    }

    // 工作区：左边编辑/预览，右边可选历史对比
    const work = el('div', 'm-work');
    const pane = el('div', 'm-pane');

    editorEl = el('textarea', 'm-editor');
    editorEl.value = doc._draft ?? (doc.text ?? '');
    editorEl.readOnly = deletingReq === fileReq || !!doc.readOnly || doc.text == null;
    editorEl.spellcheck = false;
    editorEl.setAttribute('aria-label', tr('{0} 正文', doc.name));
    editorEl.oninput = () => {
      doc._draft = editorEl.value;
      // 文本框会把换行统一成 LF
      dirty = editorEl.value !== (doc.text ?? '').replace(/\r\n?/g, '\n');
      updateStats();
      updateDirtyUI();
    };
    editorEl.onkeydown = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!e.repeat) saveCurrent();
      }
    };

    previewBox = el('div', 'm-preview');
    const syncMode = () => {
      editModeBtn.setAttribute('aria-pressed', String(viewMode === 'edit'));
      prevModeBtn.setAttribute('aria-pressed', String(viewMode === 'preview'));
      editorEl.hidden = viewMode !== 'edit';
      previewBox.hidden = viewMode !== 'preview';
      if (viewMode === 'preview') {
        const b = el('div', 'body');
        const txt = currentText();
        if (txt) b.append(markdown(txt));
        else b.append(el('p', 'note', tr('（空文件）')));
        previewBox.replaceChildren(b);
      }
    };
    pane.append(editorEl, previewBox);

    if (conflict && showDisk) {
      const diskBox = el('div', 'm-disk');
      const dh = el('div', 'm-disk-head');
      dh.append(el('strong', '', tr('磁盘最新版本')), el('span', '', conflict.mtime ? new Date(conflict.mtime).toLocaleString(lang) : ''));
      const closeDisk = el('button', 'ico', tr('关闭'));
      closeDisk.type = 'button';
      closeDisk.dataset.icon = 'close';
      closeDisk.onclick = () => { showDisk = false; drawEditor() };
      dh.append(closeDisk);
      diskBox.append(dh, el('pre', '', conflict.text ?? tr('（非纯文本，无法显示）')));
      pane.append(diskBox);
    }

    work.append(pane);

    // 历史侧栏
    if (histOpen) {
      const hist = el('aside', 'm-history');
      hist.setAttribute('aria-label', tr('历史备份'));
      const hh = el('div', 'm-hist-head');
      hh.append(el('span', '', tr('修改历史（最多保留 20 份）')));
      const hClose = el('button', 'ico', tr('关闭历史'));
      hClose.type = 'button';
      hClose.dataset.icon = 'close';
      hClose.onclick = () => { histOpen = false; histSelected = null; drawEditor() };
      hh.append(hClose);
      hist.append(hh);

      const hList = el('div', 'm-hist-list');
      if (!histItems.length) {
        hList.append(el('p', 'note', tr('暂无历史备份。保存后会自动记录在此。')));
      } else {
        for (const item of histItems) {
          const b = el('button', 'm-hist-item');
          b.type = 'button';
          if (histSelected?.at === item.at) b.setAttribute('aria-current', 'true');
          b.append(
            el('span', '', new Date(item.at).toLocaleString(lang)),
            el('span', 'm-item-time', relativeTime(item.at))
          );
          b.onclick = () => pickHistory(item);
          hList.append(b);
        }
      }
      hist.append(hList);

      const hDiff = el('div', 'm-hist-diff');
      if (histSelected) {
        const hb = el('div', 'm-hist-bar');
        hb.append(el('span', '', tr('对比：该版本 → 当前')));
        restoreBtn = el('button', 'm-primary', tr('恢复此版本'));
        restoreBtn.type = 'button';
        restoreBtn.onclick = () => restoreHistory(histSelected.at);
        hb.append(restoreBtn);
        hDiff.append(hb);
        const diffBody = el('div', 'm-diff-body');
        if (histSelected.text == null) diffBody.append(el('div', 'm-diff-sep', tr('正在加载此版本…')));
        else drawDiff(diffBody, histSelected.text, currentText());
        hDiff.append(diffBody);
      } else if (histItems.length) {
        hDiff.append(el('div', 'm-diff-sep', tr('点击上方任一时间点，查看与当前版本的差异。')));
      }
      hist.append(hDiff);
      work.append(hist);
    }

    main.append(work);

    // 底部信息与 git 提示
    const foot = el('div', 'm-foot');
    foot.append(el('span', '', tr('大小：{0} 字节 · 上次修改：{1}', doc.size.toLocaleString(lang), new Date(doc.mtime).toLocaleString(lang))));
    if (doc.git && (justSavedGit || doc.git.dirty)) {
      foot.append(el('span', 'm-git-tip', tr('此文件位于 Git 仓库中，需提交后才会同步到其他电脑')));
    }
    main.append(foot);

    syncMode();
    updateStats();
    updateDirtyUI();

    if (focused && !jumpLine && !editorEl.hidden) {
      editorEl.focus({ preventScroll: true });
      editorEl.setSelectionRange(previous.selectionStart, previous.selectionEnd, previous.selectionDirection);
      editorEl.scrollTop = previous.scrollTop;
      editorEl.scrollLeft = previous.scrollLeft;
    }
    if (jumpLine > 0 && viewMode === 'edit' && editorEl) {
      const lines = editorEl.value.split(/\r\n?|\n/);
      let offset = 0;
      for (let i = 0; i < Math.min(jumpLine - 1, lines.length); i++) offset += lines[i].length + 1;
      editorEl.focus();
      editorEl.setSelectionRange(offset, offset);
      editorEl.scrollTop = Math.max(0, (jumpLine - 5) * 23);
    }
  }

  /* ---- 数据交互 ---- */
  async function loadList(selectId = null, opening = false) {
    const selection = fileReq;
    const token = ++listReq;
    try {
      const data = await api('/api/memory');
      if (token !== listReq || !opened) return;
      files = data.files || [];
      projects = data.projects || [];
      drawList();
      if (selection !== fileReq || dirty && (opening || selectId === activeId)) return;
      if (selectId && files.some(f => f.id === selectId) && (opening || selectId !== activeId)) {
        await selectFile(selectId, 0, true);
      } else if (activeId && !files.some(f => f.id === activeId) && !dirty && doc?.hash != null) {
        activeId = null; doc = null; drawEmpty();
      } else if (!activeId && !doc) {
        drawEmpty();
      }
    } catch (e) {
      if (token !== listReq || !opened) return;
      listBox.replaceChildren(el('p', 'bad', e.message || tr('加载记忆和规则列表失败。')));
    }
  }

  async function selectFile(id, jumpLine = 0, force = false) {
    if (!force && id === activeId && doc?.id === id) {
      root.classList.add('m-reading');
      if (jumpLine) drawEditor(jumpLine);
      return;
    }
    if (id !== activeId && dirty && !confirm(tr('当前有未保存的改动，确定切换到另一份文件吗？'))) return;
    const token = ++fileReq;
    ++histReq;
    activeId = id;
    conflict = null;
    showDisk = false;
    justSavedGit = false;
    histOpen = false;
    histItems = [];
    histSelected = null;
    root.classList.add('m-reading');
    drawList();
    main.replaceChildren(el('div', 'm-empty', tr('正在加载…')));
    try {
      const data = await api('/api/memory/' + id);
      if (token !== fileReq || !opened || activeId !== id) return;
      doc = data;
      dirty = false;
      viewMode = data.readOnly ? 'preview' : 'edit';
      drawEditor(jumpLine);
    } catch (e) {
      if (token !== fileReq || !opened) return;
      doc = null;
      dirty = false;
      const box = el('div', 'm-empty');
      box.append(el('p', 'bad', e.message || tr('打开此文件失败。')));
      main.replaceChildren(box);
    }
  }

  async function saveCurrent(overrideHash = null) {
    if (!doc || saving || doc.readOnly) return;
    const text = currentText();
    if (!overrideHash && !dirty) return;
    const token = fileReq;
    saving = true;
    updateDirtyUI();
    try {
      const updated = await api('/api/memory/' + doc.id, { text, hash: overrideHash || doc.hash }, 'PATCH');
      if (token !== fileReq) return;
      const draft = currentText();
      doc = updated;
      dirty = draft !== text && draft !== updated.text;
      if (dirty) doc._draft = draft;
      conflict = null;
      showDisk = false;
      justSavedGit = !!updated.git;
      notify(tr('已保存'));
      drawEditor();
      if (histOpen) loadHistory();
      loadList();
    } catch (e) {
      if (token !== fileReq) { notify(e.message || tr('保存失败，请重试。')); return }
      if (e.status === 409 && e.data?.hash) {
        conflict = e.data;
        showDisk = false;
        drawEditor();
      } else {
        notify(e.message || tr('保存失败，请重试。'));
      }
    } finally {
      saving = false;
      updateDirtyUI();
    }
  }

  async function loadHistory() {
    if (!doc) return;
    const id = doc.id, token = ++histReq;
    drawEditor();
    try {
      const { items } = await api('/api/memory/' + id + '/history');
      if (token !== histReq || !opened || doc?.id !== id) return;
      histItems = items || [];
      if (histItems.length && !histSelected) return pickHistory(histItems[0]);
      drawEditor();
    } catch (e) {
      if (token !== histReq) return;
      notify(e.message || tr('加载修改历史失败。'));
    }
  }

  async function pickHistory(item) {
    const token = ++histReq;
    histSelected = item;
    drawEditor();
    if (item.text == null && doc) {
      try {
        const full = await api('/api/memory/' + doc.id + '/history?at=' + item.at);
        if (token !== histReq || !opened || histSelected !== item) return;
        item.text = full.text;
        drawEditor();
      } catch (e) { if (token === histReq && opened && histSelected === item) notify(e.message || tr('加载此版本失败。')) }
    }
  }

  async function restoreHistory(at) {
    if (!doc || saving || histSelected?.text == null) return;
    if (dirty && !confirm(tr('当前有未保存的改动，恢复后会被替换掉，确定恢复吗？'))) return;
    const token = fileReq, text = currentText();
    saving = true;
    updateDirtyUI();
    try {
      const updated = await api('/api/memory/' + doc.id + '/restore', { at, hash: doc.hash }, 'POST');
      if (token !== fileReq) { if (opened) loadList(); return }
      const draft = currentText();
      doc = updated;
      dirty = draft !== text && draft !== updated.text;
      if (dirty) doc._draft = draft;
      conflict = null;
      showDisk = false;
      justSavedGit = !!updated.git;
      notify(tr('已恢复到选中的版本'));
      drawEditor();
      loadHistory();
      loadList();
    } catch (e) {
      if (token === fileReq && e.status === 409 && e.data?.hash) {
        conflict = e.data;
        drawEditor();
      } else {
        notify(e.message || tr('恢复失败。'));
      }
    } finally {
      saving = false;
      updateDirtyUI();
    }
  }

  async function deleteCurrent() {
    if (!doc || doc.group !== 'memory' || saving) return;
    if (!confirm(tr('确定删除记忆「{0}」？删除前会自动备份，8 秒内可撤销。', doc.title || doc.name))) return;
    const deletedId = doc.id, deletedHash = doc.hash, token = fileReq;
    deletingReq = token;
    editorEl.readOnly = true;
    saving = true;
    updateDirtyUI();
    try {
      const { backupAt } = await api('/api/memory/' + deletedId + '/delete', { hash: deletedHash }, 'POST');
      if (token === fileReq) {
        activeId = null;
        doc = null;
        dirty = false;
        conflict = null;
        histOpen = false;
        root.classList.remove('m-reading');
      }
      if (opened) loadList();
      notify(tr('已删除这份记忆'), {
        label: tr('撤销'),
        ms: 8000,
        action: async () => {
          try {
            await api('/api/memory/' + deletedId + '/restore', { at: backupAt, hash: null }, 'POST');
            notify(tr('已撤销删除'));
            if (opened) await loadList(deletedId);
          } catch (err) {
            notify(err.message || tr('撤销删除失败。'));
          }
        }
      });
    } catch (e) {
      if (token === fileReq && e.status === 409 && e.data?.hash) {
        conflict = e.data;
        drawEditor();
      } else {
        notify(e.message || tr('删除失败。'));
      }
    } finally {
      deletingReq = null;
      if (token === fileReq && doc) editorEl.readOnly = !!doc.readOnly || doc.text == null;
      saving = false;
      updateDirtyUI();
    }
  }

  /* ---- 新建弹窗 ---- */
  function openNewRuleDialog(presetCwd = '') {
    if (!projects.length) return notify(tr('暂无项目文件夹，请先新建会话。'));
    dlgTitle.textContent = tr('新建项目规则');
    dlgErr.textContent = '';
    const pLab = el('label', '', tr('项目文件夹'));
    const pSel = el('select');
    for (const p of projects) pSel.add(new Option(p.name + ' (' + p.cwd + ')', p.cwd));
    if (presetCwd && projects.some(p => p.cwd === presetCwd)) pSel.value = presetCwd;
    pLab.append(pSel);

    const nLab = el('label', '', tr('规则文件'));
    const nSel = el('select');
    const refreshNames = () => {
      const existing = new Set(files.filter(f => f.group === 'project' && f.cwd === pSel.value).map(f => f.name));
      nSel.replaceChildren();
      for (const name of PROJECT_RULE_NAMES) {
        const opt = new Option(existing.has(name) ? tr('{0}（已有）', name) : name, name);
        opt.disabled = existing.has(name);
        nSel.add(opt);
      }
      const firstAvail = [...nSel.options].find(o => !o.disabled);
      if (firstAvail) nSel.value = firstAvail.value;
      dlgOk.disabled = !firstAvail;
    };
    pSel.onchange = refreshNames;
    nLab.append(nSel);
    dlgFields.replaceChildren(pLab, nLab);
    refreshNames();

    dlgSubmit = async () => {
      const created = await api('/api/memory', { group: 'project', cwd: pSel.value, name: nSel.value, text: '' }, 'POST');
      dialog.close();
      notify(tr('已新建 {0}', nSel.value));
      await loadList(created.id);
    };
    dialog.showModal();
  }

  function openNewMemoryDialog(likeFile, projName) {
    dlgTitle.textContent = tr('新建记忆 · {0}', projName);
    dlgErr.textContent = '';
    dlgOk.disabled = false;
    const nLab = el('label', '', tr('文件名（仅支持小写字母、数字和 -，自动添加 .md）'));
    const nInput = el('input');
    nInput.placeholder = tr('例如 deploy-notes');
    nInput.maxLength = 80;
    nLab.append(nInput);

    const tLab = el('label', '', tr('初始内容（选填）'));
    const tArea = el('textarea');
    tArea.rows = 4;
    tArea.placeholder = tr('写下要记住的事情…');
    tLab.append(tArea);

    dlgFields.replaceChildren(nLab, tLab);
    dlgSubmit = async () => {
      const name = nInput.value.trim();
      if (!name) { dlgErr.textContent = tr('请填写文件名。'); nInput.focus(); return }
      const created = await api('/api/memory', { group: 'memory', like: likeFile.id, name, text: tArea.value }, 'POST');
      dialog.close();
      notify(tr('已新建记忆 {0}', created.name));
      openMemGroups.add(projName);
      await loadList(created.id);
    };
    dialog.showModal();
    nInput.focus();
  }

  /* ---- 页面生命周期 ---- */
  function show() {
    enter();
    storeLocal('thread', '__memory__');
    opened = true;
    root.hidden = false;
    root.classList.remove('m-reading');
    document.title = tr('记忆和规则 · AI 总管');
    heading.focus({ preventScroll: true });
    loadList(activeId, true);
  }

  function leave() {
    opened = false;
    clearTimeout(searchTimer);
    ++listReq; ++fileReq; ++histReq; ++searchReq;
    root.hidden = true;
    if (dialog.open) dialog.close();
  }

  function onUpdate() {
    if (!opened) return;
    loadList();
  }

  return { show, leave, onUpdate, confirmLeave };
}
