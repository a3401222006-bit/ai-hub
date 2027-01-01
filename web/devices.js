import { t, lang, ts } from './i18n.js';
const levels = () => [['view', t('只看'), t('能看会话和文件，不能发消息')], ['chat', t('只读聊'), t('能聊天，AI 只看不改')],
  ['full', t('完全控制'), t('能让 AI 改文件、跑命令，也能替你点允许')]];
export function devicesUi({ api, el }) {
  const box = el('div', 'preference agent-list'), dialog = el('dialog', 'device-dialog');
  dialog.setAttribute('aria-label', t('有设备申请连接'));
  document.body.append(dialog);
  let state, visibility, timer, dismissed;
  const refresh = () => api('/api/devices').then(update).catch(e => {
    if (e.status === 403) update(null);
  });
  function button(label, body, path = '', question) {
    const b = el('button', '', label);
    b.type = 'button';
    b.onclick = async () => {
      if (question && !confirm(question)) return;
      b.disabled = true;
      try { update(await api('/api/devices' + path, body, 'POST')) }
      catch (e) {
        if (e.status === 404) return refresh();
        b.after(el('p', 'host-note', ts(e.data?.message) || t('没办成，请再试一次。')));
      } finally { b.disabled = false }
    };
    return b;
  }
  const chosen = new Map();
  function picker(value, change) {
    const select = el('select'), note = el('small');
    select.setAttribute('aria-label', t('这台设备能做什么'));
    for (const [id, label] of levels()) { const o = el('option', '', label); o.value = id; select.append(o) }
    select.value = value;
    const explain = () => { note.textContent = levels().find(([id]) => id === select.value)[2] };
    select.onchange = () => { explain(); change(select.value, select) };
    explain();
    const row = el('label', 'device-level');
    row.append(select, note);
    return row;
  }
  function request(p) {
    const card = el('div', 'agent-card host-card'), row = el('div', 'host-acts');
    const deny = button(t('拒绝'), {}, '/' + p.id + '/deny');
    deny.autofocus = true;
    const body = { level: chosen.get(p.id) || 'chat' };
    row.append(deny, button(t('同意'), body, '/' + p.id + '/approve'));
    card.append(el('h3', '', p.name), el('small', '', p.address), el('strong', 'pair-code', p.code),
      el('p', '', t('核对那台设备上的数字，一样再同意')),
      picker(body.level, level => { body.level = level; chosen.set(p.id, level) }), row);
    return card;
  }
  function draw() {
    clearTimeout(timer);
    const now = Date.now(), pending = state?.pending.filter(p => !p.approved && p.expiresAt > now) || [];
    const first = pending.find(p => p.id !== dismissed);
    if (dialog.dataset.id !== first?.id) {
      if (dialog.open) dialog.close();
      dialog.replaceChildren();
      delete dialog.dataset.id;
      if (first) {
        dialog.dataset.id = first.id;
        dialog.append(el('h2', '', t('有设备申请连接')), request(first));
        dialog.showModal();
      }
    }
    box.replaceChildren();
    if (!state) return;
    const { on, devices, listening, error, pairingUntil } = state;
    const row = el('div', 'device-on'), toggle = el('input');
    toggle.type = 'checkbox'; toggle.checked = on;
    toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-label', t('允许别的设备连进来'));
    toggle.onchange = async () => {
      if (on && devices.length && !confirm(t('关闭后会马上断开并移除全部设备，确定关闭吗？'))) return toggle.checked = on;
      toggle.disabled = true;
      try { update(await api('/api/devices', { on: !on }, 'POST')) }
      catch (e) { toggle.checked = on; toggle.disabled = false; row.after(el('p', 'host-note', ts(e.data?.message) || t('没办成，请再试一次。'))) }
    };
    row.append(el('p', '', t('打开后，你点过同意的设备可以经 Tailscale 打开这台电脑的总管。每台能做什么，由你来选。')), toggle);
    box.append(row);
    if (error) box.append(el('p', 'host-note', error));
    if (!on) return;
    for (const address of listening) box.append(el('p', 'device-address', t('手机用浏览器打开 http://{0}', address)));
    if (listening.length) box.append(el('p', 'host-note', t('想像 app 一样用：手机打开后先选「分享 → 添加到主屏幕」，再从桌面图标进去申请连接。')));
    const expires = Math.min(...pending.map(p => p.expiresAt));
    if (pairingUntil > now) {
      const left = el('p');
      box.append(left, button(t('提前结束'), { pairing: false }));
      const tick = () => {
        const remaining = pairingUntil - Date.now();
        if (remaining <= 0 || expires <= Date.now()) return draw();
        const seconds = Math.ceil(remaining / 1000);
        left.textContent = t('10 分钟内可以申请，还剩 {0} 分 {1} 秒', Math.floor(seconds / 60), seconds % 60);
        timer = setTimeout(tick, Math.min(1000, remaining, expires - Date.now()));
      };
      tick();
    } else {
      box.append(button(t('添加设备'), { pairing: true }));
      if (pending.length) timer = setTimeout(draw, expires - now);
    }
    for (const p of pending) box.append(request(p));
    for (const d of devices) {
      const card = el('div', 'agent-card host-card');
      card.append(el('h3', '', d.name), el('p', '', t('{0} · 上次连接 {1}', d.kind === 'hub' ? t('电脑') : t('手机浏览器'), new Date(d.lastAt).toLocaleString(lang === 'zh-CN' ? undefined : lang))),
        picker(d.level, async (level, select) => {
          select.disabled = true;
          try { update(await api('/api/devices/' + d.id + '/level', { level }, 'POST')) }
          catch (e) { draw(); box.append(el('p', 'host-note', ts(e.data?.message) || t('没办成，请再试一次。'))) }
        }),
        button(t('移除'), {}, '/' + d.id + '/remove', t('移除「{0}」？它会马上断开。', d.name)));
      box.append(card);
    }
  }
  dialog.oncancel = () => { dismissed = dialog.dataset.id };
  function update(v) {
    if (!!state !== !!v) visibility?.(!!v);
    state = v;
    draw();
  }
  function panel(section, visible) {
    section.append(box); visibility = visible; visible(!!state);
  }
  refresh();
  return { panel, update, refresh };
}
