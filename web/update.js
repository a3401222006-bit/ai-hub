import { t, ts } from './i18n.js';
import { inApp, ask } from './desktop.js';

// 软件更新：设置里的一栏，加左下角那个「换上新版」
export function updateUi({ api, el, $ }) {
  const box = el('div', 'update-box'), pill = $('update-btn'), gear = $('settings-btn');
  let v;
  const refresh = () => api('/api/update').then(update).catch(() => update(null));
  const post = (action, b) => {
    if (b) b.disabled = true;
    return api('/api/update/' + action, {}, 'POST').then(r => { if (r.version) update(r); return true })
      .catch(e => { box.append(el('p', 'explain bad', ts(e.data?.message) || t('没办成，请再试一次。'))) });
  };
  // Windows 的窗口自己停后台、换文件、再打开；忙着的时候它会先问
  const swap = b => v?.platform === 'win32' ? ask('update') : post('apply', b).then(ok => {
    if (!ok) { b.disabled = false; return; }
    b.textContent = t('正在换，一会儿刷新就好');
    setTimeout(refresh, 60000); // 还是老样子就把按钮放回来
  });
  const canSwap = () => v.platform === 'linux' || inApp;
  pill.onclick = () => swap(pill);
  function words() {
    if (v.state === 'checking') return t('正在查…');
    if (v.state === 'downloading') return t('正在下载 {0}：{1}%', v.latest, v.percent);
    if (v.state === 'ready') return canSwap() ? t('{0} 已经下好，重启就换上。下次打开软件时也会自动换。', v.latest) : t('{0} 已经下好，从托盘全部退出再打开就换上。', v.latest);
    if (v.failed) return t('{0} 上次没换成，已经退回现在这版。', v.latest);
    if (v.state === 'available') return v.mode === 'git' ? t('有新版 {0}。这份是用 git 装的，拉一下代码再重开就行。', v.latest) : t('有新版 {0}。', v.latest);
    return v.latest ? t('已经是最新。') : '';
  }
  function button(label, run) {
    const b = el('button', '', label);
    b.type = 'button'; b.onclick = () => run(b);
    return b;
  }
  function draw() {
    pill.hidden = !v || v.state !== 'ready' || !canSwap();
    gear.classList.toggle('has-new', !!v && v.state === 'available' && !v.failed);
    if (!v) return box.replaceChildren();
    if (!pill.hidden) pill.title = t('换上新版 {0}', v.latest);
    const row = el('div', 'preference'), copy = el('div'), acts = el('div', 'choice');
    copy.append(el('strong', '', t('现在是 {0}', v.version)), el('div', 'explain', words()));
    copy.lastChild.setAttribute('role', 'status');
    if (v.state === 'checking' || v.state === 'downloading') {
      const wave = el('span', 'up-wave');
      wave.setAttribute('aria-hidden', 'true');
      wave.append(el('i'), el('i'), el('i'), el('i'));
      copy.lastChild.prepend(wave);
    }
    if (v.error) copy.append(el('div', 'explain bad', ts(v.error)));
    if (v.state === 'idle') acts.append(button(t('检查更新'), b => post('check', b)));
    if (v.state === 'available' && v.mode === 'package') acts.append(button(v.failed ? t('再试一次') : t('下载'), b => post('download', b)));
    if (v.state === 'ready' && canSwap()) acts.append(button(t('重启换上'), swap));
    if (v.state !== 'idle' && v.latest) {
      const a = el('a', '', t('看看改了什么'));
      a.href = v.page; a.target = '_blank'; a.rel = 'noreferrer';
      acts.append(a);
    }
    row.append(copy, acts);
    box.replaceChildren(row);
  }
  function update(next) { v = next; draw() }
  refresh();
  return { box, update, refresh, get mode() { return v?.mode } };
}
