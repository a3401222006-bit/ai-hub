export function bindContext({api, el, tr, tool}) {
  const button = document.getElementById('context');
  const card = el('div', 'ctx-card');
  card.setAttribute('popover', 'auto');
  card.setAttribute('role', 'dialog');
  card.id = 'context-details';
  button.setAttribute('aria-controls', card.id);
  button.setAttribute('aria-haspopup', 'dialog');
  button.after(card);
  let thread, language, version = 0;
  const labels = { system:tr('系统'), mcp:'MCP', agents:tr('智能体'), memory:tr('记忆文件'), skills:tr('技能'), chat:tr('对话文字'), tools:tr('工具调用和结果'), attach:tr('附件和系统附带'), other:tr('其他') };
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
  window.addEventListener('resize', position);
  function render(data, state) {
    const {used, limit} = data;
    const fmt = n => language === 'zh-CN' && n >= 10000 ? tr('{0} 万', +(n / 10000).toFixed(1)) :
      new Intl.NumberFormat(language, {notation:'compact'}).format(n);
    const percent = limit ? used / limit * 100 : 0;
    const head = el('div', 'ctx-line');
    head.append(el('strong', '', limit ? Math.round(percent) + '%' : used == null ? '—' : fmt(used)));
    if (limit) head.append(el('small', '', fmt(used) + ' / ' + fmt(limit)));
    card.replaceChildren(head);
    const bar = el('div', 'ctx-bar');
    if (state === 'error') {
      card.append(el('small', '', tr('明细暂时读不到')));
      return;
    }
    card.append(bar);
    if (state === 'loading') return;
    function row(name, tokens, title = name) {
      const line = el('div', 'ctx-line'), label = el('span', '', name);
      label.title = title;
      line.append(label, el('div', '', fmt(tokens)));
      card.append(line);
      return line;
    }
    const parts = [];
    let other = 0;
    for (const p of data.parts) {
      if (p.id === 'other' || p.tokens < used / 100) other += p.tokens;
      else parts.push(p);
    }
    if (other) parts.push({id:'other', tokens:other});
    parts.sort((a,b) => b.tokens - a.tokens).forEach(({id,tokens}, i) => {
      const color = 'color-mix(in srgb,var(--who,var(--focus)) ' + (95 - i * 70 / Math.max(1, parts.length - 1)) + '%,var(--tx))';
      const segment = el('i'), dot = el('i');
      segment.style.background = dot.style.background = color;
      segment.style.width = tokens / (limit || used) * 100 + '%';
      bar.append(segment);
      row(labels[id], tokens).prepend(dot);
    });
    const named = new Map(); // Bash 和 PowerShell 都叫「跑」，并成一行
    for (const p of data.top) {
      const name = tool(p.name), old = named.get(name);
      named.set(name, { name:old ? old.name + ', ' + p.name : p.name, label:name, tokens:(old?.tokens || 0) + p.tokens });
    }
    const largest = [...named.values(), ...data.files].sort((a,b) => b.tokens - a.tokens).slice(0,5);
    if (largest.length) card.append(el('b', '', tr('最占地方的')));
    for (const p of largest) row(p.path ? p.path.split(/[\\/]/).pop() : p.label, p.tokens, p.path || p.name);
    const tip = el('div', 'ctx-line', percent > 75 ? tr('快满了，建议换会话') :
      percent >= 50 || used >= 500000 ? tr('可以考虑换个会话') : tr('还宽裕，不用换会话'));
    card.append(tip);
    const another = document.getElementById('another');
    if (percent > 75 && another && !another.hidden) {
      const next = el('button', '', tr('另开会话'));
      next.onclick = () => { card.hidePopover(); another.click() };
      tip.append(next);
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
    let done = false;
    api(url + '?quick').then(r => { if (version === token && !done) render(r) }, () => {}); // 精确的要等几秒，先给估算
    try {
      const result = await api(url);
      done = true;
      if (version === token) render(result);
    } catch {
      if (version === token) render(current.context ?? {}, 'error');
    }
  };
  function drawContext(thread, lang) {
    const ctx = thread?.context;
    const box = button;
    box.hidden = !thread;
    if (!thread) return;
    box.replaceChildren();
    if (!ctx) {
      box.title = tr('上下文 {0}', '—');
      box.setAttribute('aria-label', box.title);
      box.append(el('b', '', box.title), el('span', 'ctx-short', '—'));
      return;
    }
    const { used, limit } = ctx;
    const exact = tr('{0} 个词元', used.toLocaleString(lang === 'zh-CN' ? undefined : lang) + (limit ? ' / ' + limit.toLocaleString(lang === 'zh-CN' ? undefined : lang) : ''));
    box.title = exact;
    box.setAttribute('aria-label', tr('上下文 {0}', exact));
    box.style.color = '';
    const short = lang !== 'zh-CN' ? new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(used) :
      used >= 10000 ? tr('{0} 万', (used / 10000).toFixed(1)) : used.toLocaleString();
    if (!limit) { box.append(el('b', '', tr('上下文 {0}', short)), el('span', 'ctx-short', short)); return }
    const pct = Math.min(100, used / limit * 100), ring = el('i');
    box.style.color = pct >= 90 ? 'var(--err)' : pct >= 75 ? 'var(--jev)' : '';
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
