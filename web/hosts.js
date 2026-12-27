import { inApp, ask } from './desktop.js';

const said = {
  off: '没连', checking: '正在看这台机器的情况…', confirm: '要先装点东西', installing: '正在装，头一次要几分钟…',
  starting: '正在把那边的后台叫起来…', connected: '连上了', retrying: '断了，正在重连…', error: '没连上'
};
const busy = ['checking', 'installing', 'starting', 'retrying'];

// 别的机器：设置里管理，左上角切换。那台机器的界面整页嵌进来，它碰不到这边的窗口和文件。
export function hostsUi({ api, el, $ }) {
  let hosts = [], current = null;
  const panels = new Set(), frames = new Map();
  const view = el('dialog'), bar = el('div', 'host-bar'), stage = el('div', 'host-stage'), wait = el('div', 'host-wait');
  view.id = 'machine'; view.setAttribute('aria-label', '别的机器');
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '切换机器');
  stage.append(wait); view.append(bar, stage); document.body.append(view);
  view.oncancel = e => e.preventDefault(); // Esc 留给里面的界面用
  view.onclose = () => { if (current) { current = null; draw() } };
  const here = el('button', 'host-here'); here.type = 'button'; here.hidden = true;
  $('newchat').before(here);
  here.title = '切换到别的机器';
  here.onclick = () => show(here.dataset.to);

  function button(label, run, name, note) {
    const b = el('button', '', label);
    b.type = 'button'; b.setAttribute('aria-label', label + '，' + name);
    b.onclick = async () => {
      b.disabled = true; note.textContent = '';
      try { await run() } catch (e) { note.textContent = e.data?.message || '没办成，请再试一次。' } finally { b.disabled = false }
    };
    return b;
  }
  const post = async (id, action, body = {}) => update(await api('/api/hosts' + (id ? '/' + id + '/' + action : ''), body, 'POST'));
  function detail(h) {
    const box = document.createDocumentFragment(), note = el('p', 'host-note');
    note.setAttribute('role', 'status');
    const act = (label, action, body) => button(label, () => post(h.id, action, body), h.name, note);
    const row = el('div', 'host-acts');
    if (h.message) box.append(el('p', '', h.message));
    if (h.fix) {
      const code = el('code', '', h.fix), copy = button('复制命令', async () => { await navigator.clipboard.writeText(h.fix); copy.textContent = '已复制' }, h.name, note);
      box.append(el('p', 'host-tip', '在这台电脑的终端里运行下面这行，照提示做完，再点「再试一次」。'), code);
      row.append(copy);
      if (inApp) row.append(button('打开终端', async () => ask('terminal', {}), h.name, note));
    }
    if (h.state === 'confirm') {
      box.append(el('p', '', '要在「' + h.name + '」的 ~/.ai-hub-remote 文件夹里放一份总管的后台（约 2 MB）' +
        (h.need?.node ? '，再从 nodejs.org 下载官方的 Node 24（约 50 MB，会核对校验值）' : '') + '。别的地方不动，不用管理员权限；不想要了删掉这个文件夹就行。'));
      row.append(act('装上并连接', 'connect', { install: true }), act('先不装', 'disconnect'));
    } else if (h.state === 'connected') {
      if (h.outdated) box.append(el('p', 'host-tip', '那边还有活在干，先用着旧版；等它闲下来，断开再连一次就会更新。'));
      if (current !== h.id) row.append(button('打开', async () => show(h.id), h.name, note));
      row.append(act('断开', 'disconnect'));
    } else if (busy.includes(h.state)) row.append(act('算了', 'disconnect'));
    else row.append(act(h.state === 'error' ? '再试一次' : '连接', 'connect'));
    box.append(row, note);
    return { box, row, note };
  }
  function card(h) {
    const node = el('div', 'agent-card host-card'), head = el('h3', '', h.name), state = el('span', 'host-state', said[h.state]);
    node.dataset.state = h.state; head.append(state);
    const d = detail(h);
    if (!busy.includes(h.state) && h.state !== 'confirm') {
      if (h.state === 'connected') d.row.append(button('停掉那边的后台', async () => {
        if (confirm('停掉「' + h.name + '」上的总管后台？那边正在干的活会一起停下。')) await post(h.id, 'stop');
      }, h.name, d.note));
      d.row.append(button('移除', async () => {
        if (confirm('从名单里移除「' + h.name + '」？那边的后台和文件都不动。')) await post(h.id, 'remove');
      }, h.name, d.note));
    }
    node.append(head, el('small', '', h.target + (h.port ? '，端口 ' + h.port : '')), d.box);
    return node;
  }
  function panel(section) {
    const box = el('div', 'preference agent-list'), cards = el('div'), form = el('form', 'host-form'), note = el('p', 'host-note');
    note.setAttribute('role', 'status'); cards.setAttribute('aria-live', 'polite');
    const input = (label, hint, required) => {
      const wrap = el('label', '', label), i = el('input'); i.placeholder = hint; i.required = !!required; i.autocomplete = 'off'; i.spellcheck = false; wrap.append(i); form.append(wrap); return i;
    };
    const target = input('地址', '用户名@地址', true), name = input('名字', '比如 Mac'), port = input('端口', '22'), add = el('button', '', '加上并连接');
    port.inputMode = 'numeric'; name.maxLength = 20; form.append(add);
    form.onsubmit = async e => {
      e.preventDefault(); add.disabled = true; note.textContent = '';
      try {
        const old = new Set(hosts.map(h => h.id));
        await post('', '', { target: target.value.trim(), ...name.value.trim() && { name: name.value.trim() }, ...port.value.trim() && { port: Number(port.value) } });
        form.reset();
        const h = hosts.find(h => !old.has(h.id));
        if (h) await post(h.id, 'connect');
      } catch (e) { note.textContent = e.data?.message || '没加上，请再试一次。' } finally { add.disabled = false }
    };
    box.append(el('p', '', '让 AI 在另一台 Mac 或 Linux 上干活，在这里看、在这里聊。用的是那台机器上装好的 AI 和登录，关掉这边它也会接着干。'),
      el('p', 'host-tip', '那台机器要先能用 SSH 密钥登录。Mac 在「系统设置 → 通用 → 共享」里打开「远程登录」。'), cards, form, note);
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
    here.hidden = !hosts.length;
    if (hosts.length) {
      const h = hosts.find(h => h.id === here.dataset.to) || hosts.find(h => h.state === 'connected') || hosts[0];
      here.dataset.to = h.id; here.textContent = h.name; here.dataset.state = h.state; here.title = '切到「' + h.name + '」，' + said[h.state];
    }
    // 断开了就连页面一起丢掉，免得旧页面还留着这个地址的权限
    for (const [id, frame] of frames) if (!hosts.some(h => h.id === id && (h.state === 'connected' || busy.includes(h.state)))) { frame.remove(); frames.delete(id) }
    if (!current) return;
    const h = hosts.find(h => h.id === current);
    if (!h) { current = null; view.close(); return }
    here.dataset.to = h.id;
    const at = [...bar.children].indexOf(document.activeElement);
    bar.replaceChildren(tab('本机', null), ...hosts.map(h => tab(h.name, h.id, h.state)));
    if (busy.includes(h.state) && frames.has(h.id)) bar.append(el('span', 'host-tip', said.retrying));
    if (at >= 0) bar.children[at]?.focus();
    let frame = frames.get(h.id);
    if (h.url && frame?.dataset.url !== h.url) {
      frame ??= el('iframe');
      // 那台机器要是被人动过手脚，也不能带走整个窗口、读剪贴板
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox');
      frame.allow = 'clipboard-write'; frame.referrerPolicy = 'no-referrer';
      frame.title = h.name + ' 上的 AI 总管'; frame.dataset.url = frame.src = h.url;
      frame.onload = () => { if (current === h.id && !frame.hidden) frame.focus() };
      if (!frame.isConnected) stage.append(frame);
      frames.set(h.id, frame);
    }
    const live = h.state === 'connected' || busy.includes(h.state) && frame; // 短暂断线时留着画面
    for (const [id, f] of frames) f.hidden = id !== h.id || !live;
    wait.hidden = !!live;
    if (!live) wait.replaceChildren(el('h2', '', h.name), el('p', 'host-state', said[h.state]), detail(h).box);
  }
  function update(v) { hosts = v?.hosts || []; draw() }
  const refresh = () => api('/api/hosts').then(update).catch(() => {});
  refresh();
  return { panel, update, refresh, home: () => show(null), away: () => !!current };
}
