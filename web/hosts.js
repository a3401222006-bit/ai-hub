import { t, ts, sep } from './i18n.js';
import { inApp, ask } from './desktop.js';

const said = {
  pairing: t('等待对方同意'), off: t('未连接'), checking: t('正在检测该机器状态…'), confirm: t('需要安装组件'), installing: t('正在安装，首次需要几分钟…'),
  starting: t('正在启动远程后台服务…'), connected: t('已连接'), retrying: t('已断开，正在重连…'), error: t('连接失败')
};
const busy = ['pairing', 'checking', 'installing', 'starting', 'retrying'];

// 别的机器：设置里管理，左栏上方挑看哪台的会话。那台机器的界面整页嵌进来，它碰不到这边的窗口和文件。
export function hostsUi({ api, el, $, changed, picked }) {
  let hosts = [], current = null, only = '';
  const panels = new Set(), frames = new Map();
  const view = el('dialog'), bar = el('div', 'host-bar'), stage = el('div', 'host-stage'), wait = el('div', 'host-wait');
  view.id = 'machine'; view.setAttribute('aria-label', t('其他机器'));
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', t('切换机器'));
  stage.append(wait); view.append(bar, stage); document.body.append(view);
  view.oncancel = e => e.preventDefault(); // Esc 留给里面的界面用
  view.onclose = () => { if (current) { current = null; draw() } };
  const pick = el('div', 'host-pick'); pick.hidden = true;
  pick.setAttribute('role', 'group'); pick.setAttribute('aria-label', t('按电脑筛选会话'));
  $('newchat').before(pick);
  const usable = h => h.state === 'connected' || h.state === 'retrying';
  function choose(id) {
    if (only === id) return;
    only = id; drawPick(); picked?.(id);
  }
  function drawPick() {
    pick.hidden = !hosts.length;
    if (only && only !== 'local' && !hosts.some(h => h.id === only && usable(h))) { only = ''; picked?.('') }
    const at = [...pick.children].indexOf(document.activeElement);
    const part = (id, label, h) => {
      const b = el('button'); b.type = 'button'; b.append(el('span', '', label));
      b.setAttribute('aria-pressed', String(only === id));
      b.title = !id ? t('所有电脑的会话') : id === 'local' ? t('仅显示这台电脑的会话') : usable(h) ? t('仅显示「{0}」的会话', label) : label + sep.comma + said[h.state];
      if (h) b.dataset.state = h.state;
      b.onclick = () => h && !usable(h) ? show(id) : choose(id); // 没连着的，点了去看怎么回事
      return b;
    };
    const parts = [part('', t('全部')), part('local', t('本机')), ...hosts.map(h => part(h.id, h.name, h))], h = hosts.find(h => h.id === only);
    if (h) {
      const whole = el('button', 'ico'); whole.type = 'button'; whole.dataset.icon = 'outside';
      whole.title = t('整页打开「{0}」的 AI 总管', h.name); whole.setAttribute('aria-label', whole.title);
      whole.onclick = () => show(h.id);
      parts.push(whole);
    }
    pick.replaceChildren(...parts);
    if (at >= 0) pick.children[at]?.focus();
  }

  function button(label, run, name, note) {
    const b = el('button', '', label);
    b.type = 'button'; b.setAttribute('aria-label', label + sep.comma + name);
    b.onclick = async () => {
      b.disabled = true; note.textContent = '';
      try { await run() } catch (e) { note.textContent = e.data?.message || t('操作失败，请重试。') } finally { b.disabled = false }
    };
    return b;
  }
  async function post(id, action, body = {}) {
    const before = hosts;
    const v = await api('/api/hosts' + (id ? '/' + id + '/' + action : ''), body, 'POST');
    if (hosts === before) update(v);
    else await refresh(); // 推送和响应可能乱序，重新核对名单
    return v.hosts;
  }
  function detail(h) {
    const box = document.createDocumentFragment(), note = el('p', 'host-note');
    note.setAttribute('role', 'status');
    const act = (label, action, body) => button(label, () => post(h.id, action, body), h.name, note);
    const row = el('div', 'host-acts');
    if (h.message) box.append(el('p', '', ts(h.message)));
    if (h.fix) {
      const code = el('code', '', h.fix), copy = button(t('复制命令'), async () => { await navigator.clipboard.writeText(h.fix); copy.textContent = t('已复制') }, h.name, note);
      box.append(el('p', 'host-tip', t('在这台电脑的终端中运行下方命令，按提示完成后，点击「再试一次」。')), code);
      row.append(copy);
      if (inApp) row.append(button(t('打开终端'), async () => ask('terminal', {}), h.name, note));
    }
    if (h.state === 'pairing') {
      box.append(el('strong', 'pair-code', h.code), el('p', '', t('在那台电脑上核对并点击同意')));
      row.append(act(t('取消'), 'disconnect'));
    } else if (h.state === 'confirm') {
      box.append(el('p', '', t('将在「{0}」的 ~/.ai-hub-remote 文件夹中安装 AI 总管后台服务（约 2 MB）{1}。不会改动其他位置，无需管理员权限；如需卸载，删除该文件夹即可。', h.name, h.need?.node ? t('，再从 nodejs.org 下载官方的 Node 24（约 50 MB，会核对校验值）') : '')));
      row.append(act(t('安装并连接'), 'connect', { install: true }), act(t('暂不安装'), 'disconnect'));
    } else if (h.state === 'connected') {
      if (h.outdated) box.append(el('p', 'host-tip', t('该设备仍有任务运行中，暂用旧版；待空闲后断开重连即可更新。')));
      if (current !== h.id) row.append(button(t('打开'), async () => show(h.id), h.name, note));
      row.append(act(t('断开'), 'disconnect'));
    } else if (busy.includes(h.state)) row.append(act(t('取消'), 'disconnect'));
    else row.append(act(h.state === 'error' ? t('再试一次') : t('连接'), 'connect'));
    box.append(row, note);
    return { box, row, note };
  }
  function card(h) {
    const node = el('div', 'agent-card host-card'), head = el('h3', '', h.name), state = el('span', 'host-state', said[h.state]);
    node.dataset.state = h.state; head.append(state);
    const d = detail(h);
    if (!busy.includes(h.state) && h.state !== 'confirm') {
      if (h.kind !== 'hub' && h.state === 'connected') d.row.append(button(t('停止远程后台'), async () => {
        if (confirm(t('停止「{0}」上的 AI 总管后台？运行中的任务也将一并停止。', h.name))) await post(h.id, 'stop');
      }, h.name, d.note));
      d.row.append(button(t('移除'), async () => {
        if (confirm(h.kind === 'hub' ? t('从列表中移除「{0}」？下次需要重新添加。', h.name) : t('从列表中移除「{0}」？不会影响该设备的后台和文件。', h.name))) await post(h.id, 'remove');
      }, h.name, d.note));
    }
    node.append(head, el('small', '', h.target + (h.port ? t('，端口 {0}', h.port) : '')), d.box);
    return node;
  }
  let available = false, visibility;
  function panel(section, visible) {
    visibility = visible;
    visible(available);
    const box = el('div', 'preference agent-list'), cards = el('div'), form = el('form', 'host-form'), note = el('p', 'host-note');
    note.setAttribute('role', 'status'); cards.setAttribute('aria-live', 'polite');
    const kind = el('select'), tip = el('p', 'host-tip');
    kind.setAttribute('aria-label', t('连接方式'));
    for (const [value, title] of [['hub', t('另一台装了 AI 总管的电脑（Tailscale）')], ['ssh', t('Mac 或 Linux（SSH）')]]) {
      const option = el('option', '', title);
      option.value = value; kind.append(option);
    }
    const input = (label, hint, required) => {
      const wrap = el('label', '', label), i = el('input'); i.placeholder = hint; i.required = !!required; i.autocomplete = 'off'; i.spellcheck = false; wrap.append(i); form.append(wrap); return i;
    };
    const target = input(t('地址'), t('用户名@地址'), true), name = input(t('名称'), t('比如 Mac')), port = input(t('端口'), '22'), add = el('button', '', t('添加并连接'));
    port.inputMode = 'numeric'; name.maxLength = 20; form.append(add);
    kind.onchange = () => {
      const hub = kind.value === 'hub';
      port.parentNode.hidden = hub;
      target.placeholder = hub ? t('100.开头的地址') : t('用户名@地址');
      tip.textContent = hub ? t('在那台电脑的设置里点「添加设备」，填入那里显示的 100 开头的地址。') : t('那台机器要先能用 SSH 密钥登录。Mac 在「系统设置 → 通用 → 共享」里打开「远程登录」。');
    };
    kind.onchange();
    form.onsubmit = async e => {
      e.preventDefault(); add.disabled = true; note.textContent = '';
      try {
        const data = { target: target.value.trim() };
        if (kind.value === 'hub') {
          data.kind = 'hub';
          data.target = data.target.replace(/:4790$/, '');
        } else if (port.value.trim()) data.port = Number(port.value);
        if (name.value.trim()) data.name = name.value.trim();
        const added = await post('', '', data);
        form.reset();
        kind.value = 'hub';
        kind.onchange();
        const h = added.at(-1); // 后台按顺序添加，本次新增的排在响应末尾
        if (h) await post(h.id, 'connect');
      } catch (e) { note.textContent = e.data?.message || t('添加失败，请重试。') } finally { add.disabled = false }
    };
    box.append(cards, kind, tip, form, note);
    section.append(box); panels.add(cards); draw();
  }
  function show(id) {
    current = hosts.some(h => h.id === id) ? id : null;
    if (!current) { view.close(); return draw() }
    if (!view.open) view.showModal();
    const h = hosts.find(h => h.id === current);
    if (h.state === 'off') post(h.id, 'connect').catch(() => {});
    draw();
    frames.get(current)?.focus();
  }
  function tab(label, id, state) {
    const b = el('button', '', label); b.type = 'button';
    b.setAttribute('aria-pressed', String(current === id));
    if (state) { b.dataset.state = state; b.title = said[state] }
    b.onclick = () => show(id);
    return b;
  }
  function draw() {
    for (const cards of panels) cards.replaceChildren(...hosts.map(card));
    drawPick();
    // 断开了就连页面一起丢掉，免得旧页面还留着这个地址的权限
    for (const [id, frame] of frames) if (!hosts.some(h => h.id === id && (h.state === 'connected' || busy.includes(h.state)))) { frame.remove(); frames.delete(id) }
    if (!current) return;
    const h = hosts.find(h => h.id === current);
    if (!h) { current = null; view.close(); return }
    const at = [...bar.children].indexOf(document.activeElement);
    bar.replaceChildren(tab(t('本机'), null), ...hosts.map(h => tab(h.name, h.id, h.state)));
    if (busy.includes(h.state) && frames.has(h.id)) bar.append(el('span', 'host-tip', said.retrying));
    if (at >= 0) bar.children[at]?.focus();
    let frame = frames.get(h.id);
    if (h.url && frame?.dataset.url !== h.url) {
      frame ??= el('iframe');
      // 那台机器要是被人动过手脚，也不能带走整个窗口、读剪贴板
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox');
      frame.allow = 'clipboard-write'; frame.referrerPolicy = 'no-referrer';
      frame.title = t('{0} 上的 AI 总管', h.name); frame.dataset.url = frame.src = h.url;
      frame.onload = () => { if (current === h.id && !frame.hidden) frame.focus() };
      if (!frame.isConnected) stage.append(frame);
      frames.set(h.id, frame);
    }
    const live = h.state === 'connected' || busy.includes(h.state) && frame; // 短暂断线时留着画面
    for (const [id, f] of frames) f.hidden = id !== h.id || !live;
    wait.hidden = !!live;
    if (!live) wait.replaceChildren(el('h2', '', h.name), el('p', 'host-state', said[h.state]), detail(h).box);
  }
  function update(v) { if (!available) visibility?.(available = true); hosts = v?.hosts || []; draw(); changed?.(hosts) }
  async function refresh() {
    const before = hosts;
    try {
      const v = await api('/api/hosts');
      if (hosts === before) update(v); // 请求期间可能已收到新名单
    } catch (e) {
      if (e.status === 403) { available = false; visibility?.(false); hosts = []; draw(); changed?.(hosts) }
    }
  }
  function poke() {
    for (const h of hosts) if (h.kind === 'hub') api('/api/hosts/' + h.id + '/poke', {}, 'POST').catch(() => {});
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poke() });
  window.addEventListener('online', poke);
  refresh();
  return { panel, update, refresh, home: () => show(null), away: () => !!current, all: () => choose('') };
}
