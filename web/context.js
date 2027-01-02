export function bindContext({api, el, tr, tool, squeeze}) {
  const button = document.getElementById('context');
  const card = el('div', 'ctx-card');
  card.setAttribute('popover', 'auto');
  card.setAttribute('role', 'dialog');
  card.id = 'context-details';
  button.setAttribute('aria-controls', card.id);
  button.setAttribute('aria-haspopup', 'dialog');
  button.after(card);
  let thread, language, version = 0;
  // 名字说人话，颜色固定：换个会话看，同一样东西还是同一个颜色
  const kinds = {
    tools:[tr('工具占用'),'#8d86ea'], chat:[tr('对话内容'),'#5a91e8'], attach:[tr('附件与附加内容'),'#c07fb8'],
    memory:[tr('记忆文件'),'#d9763f'], systools:[tr('内置工具说明'),'#4fa585'], mcp:[tr('外部工具说明'),'#c9a13c'],
    system:[tr('系统提示词'),'#8f98a3'], skills:[tr('技能'),'#57a9b8'], agents:[tr('子智能体'),'#a5805c'], other:[tr('其他'),'#85827b'] };
  function closed() {
    version++;
    button.setAttribute('aria-expanded', 'false');
    if (card.contains(document.activeElement) || document.activeElement === document.body) button.focus({preventScroll:true});
  }
  card.addEventListener('beforetoggle', e => {
    if (e.newState === 'closed') closed();
  });
  function position() {
    const rect = button.getBoundingClientRect();
    card.style.setProperty('--right', Math.max(8, innerWidth - rect.right) + 'px');
    card.style.setProperty('--top', rect.bottom + 6 + 'px');
  }
  window.addEventListener('resize', () => { if (card.matches(':popover-open')) position() });
  function render(data, state) {
    const {used, limit} = data;
    const fmt = n => language === 'zh-CN' && n >= 10000 ? tr('{0} 万', +(n / 10000).toFixed(1)) :
      new Intl.NumberFormat(language, {notation:'compact'}).format(n);
    const percent = limit ? used / limit * 100 : 0;
    const head = el('div', 'ctx-line ctx-head');
    const full = el('strong', '', limit ? tr('已使用 {0}%', Math.round(percent)) : used == null ? '—' : fmt(used));
    if (percent > 75) full.className = 'warn';
    head.append(full);
    if (limit) head.append(el('small', '', fmt(used) + ' / ' + fmt(limit)));
    card.replaceChildren(el('h3', '', tr('上下文')), head);
    const bar = el('div', 'ctx-bar');
    if (state === 'error') {
      card.append(el('small', '', tr('明细暂时加载失败')));
      return;
    }
    card.append(bar);
    if (state === 'loading') return;
    const share = n => (n / (limit || used || 1) * 100).toFixed(1) + '%';
    // 有明细的能点开，看是哪几样
    function row(name, tokens, color, inner = []) {
      const line = el(inner.length ? 'summary' : 'div', 'ctx-line'), dot = el('i');
      if (color) dot.style.background = color;
      line.append(dot, el('span', '', name), el('small', '', fmt(tokens)), el('em', '', share(tokens)));
      if (!inner.length) return card.append(line);
      const box = el('details');
      box.append(line);
      for (const x of inner) {
        const item = el('div', 'ctx-line'), label = el('span', '', x.label);
        label.title = x.title;
        item.append(label, el('small', '', fmt(x.tokens)), el('em', '', share(x.tokens)));
        box.append(item);
      }
      card.append(box);
    }
    const named = new Map(); // Bash 和 PowerShell 都是跑命令，并成一行
    for (const p of data.top) {
      const label = tool(p.name), old = named.get(label);
      named.set(label, { label, title:old ? old.title + ', ' + p.name : p.name, tokens:(old?.tokens || 0) + p.tokens });
    }
    const inner = {
      tools:[...named.values()].sort((a,b) => b.tokens - a.tokens),
      memory:data.files.map(f => ({ label:f.path.split(/[\\/]/).pop(), title:f.path, tokens:f.tokens })) };
    for (const {id,tokens} of [...data.parts].sort((a,b) => b.tokens - a.tokens)) {
      const [name,color] = kinds[id] || kinds.other, segment = el('i');
      segment.style.background = color;
      segment.style.width = share(tokens);
      bar.append(segment);
      row(name, tokens, color, inner[id]);
    }
    if (limit) {
      const kept = data.compactAt && data.compactAt < limit ? limit - data.compactAt : 0;
      if (kept) row(tr('自动压缩预留'), kept, 'var(--mu)');
      row(tr('剩余可用'), Math.max(0, limit - used - kept), 'var(--on)');
    }
    if (data.compactAt > used) card.append(el('small', 'ctx-note', tr('再使用 {0} 后将自动压缩', fmt(data.compactAt - used))));
    const tip = el('div', 'ctx-line ctx-tip', percent > 75 ? tr('接近上限，建议新建会话') :
      percent >= 50 || used >= 500000 ? tr('可考虑新建会话') : tr('余量充足，无需新建会话'));
    card.append(tip);
    const another = document.getElementById('another');
    if (percent > 75 && another && !another.hidden) {
      const next = el('button', '', tr('新建分支会话'));
      next.onclick = () => { card.hidePopover(); another.click() };
      tip.append(next);
    }
    const ready = squeeze?.ready(); // 这家不能压缩就不放按钮；正在答的时候放着但点不了
    if (ready !== undefined) {
      const b = el('button', '', tr('压缩对话'));
      b.type = 'button';
      b.title = tr('将前面的对话压缩为摘要，释放上下文空间');
      b.disabled = !ready;
      b.onclick = () => { card.hidePopover(); squeeze.run() };
      tip.append(b);
    }
    if (data.compactedAt) card.append(el('small', '', tr('上次压缩：{0}', new Date(data.compactedAt).toLocaleString(language))));
    if (!data.exact) card.append(el('small', '', tr('按会话记录估算')));
  }
  button.onclick = async () => {
    if (card.matches(':popover-open')) return card.hidePopover();
    const token = ++version, current = thread;
    position();
    render(current.context ?? {}, 'loading');
    card.setAttribute('aria-label', button.getAttribute('aria-label'));
    card.showPopover({source:button});
    button.setAttribute('aria-expanded','true');
    const url = '/api/threads/' + encodeURIComponent(current.id) + '/context';
    let done = false, rough = false;
    api(url + '?quick').then(r => { if (version === token && !done) { rough = true; render(r) } }, () => {}); // 精确的要等几秒，先给估算
    try {
      const result = await api(url);
      done = true;
      if (version === token) render(result);
    } catch {
      done = true;
      if (version === token && !rough) render(current.context ?? {}, 'error'); // 估算已经摆出来了就留着
    }
  };
  function drawContext(thread, lang) {
    const ctx = thread?.context;
    const box = button;
    box.hidden = !thread;
    if (!thread) return;
    box.replaceChildren();
    box.style.color = '';
    if (!ctx) {
      box.title = tr('上下文 {0}', '—');
      box.setAttribute('aria-label', box.title);
      box.append(el('b', '', box.title), el('span', 'ctx-short', '—'));
      return;
    }
    const { used, limit } = ctx;
    const exact = tr('{0} 个 Token', used.toLocaleString(lang === 'zh-CN' ? undefined : lang) + (limit ? ' / ' + limit.toLocaleString(lang === 'zh-CN' ? undefined : lang) : ''));
    box.title = exact;
    box.setAttribute('aria-label', tr('上下文 {0}', exact));
    const short = lang !== 'zh-CN' ? new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(used) :
      used >= 10000 ? tr('{0} 万', (used / 10000).toFixed(1)) : used.toLocaleString();
    if (!limit) { box.append(el('b', '', tr('上下文 {0}', short)), el('span', 'ctx-short', short)); return }
    const pct = Math.min(100, used / limit * 100), ring = el('i');
    box.style.color = pct >= 90 ? 'var(--err)' : pct >= 70 ? 'var(--jev)' : '';
    box.title = tr('上下文用了 {0}%（{1}）', Math.round(pct), exact);
    ring.style.setProperty('--p', pct + '%');
    box.append(ring, el('span', '', Math.round(pct) + '%'));
  }
  return (next, lang) => {
    drawContext(next, lang);
    if (thread?.id !== next?.id || language !== lang) card.hidePopover();
    thread = next;
    language = lang;
  };
}
