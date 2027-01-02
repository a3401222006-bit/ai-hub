import { t, ts } from './i18n.js';
import { inApp, ask } from './desktop.js';

// 软件更新：设置里的一栏，加左下角那个「换上新版」
export function updateUi({ api, el, $, notify }) {
  const box = el('div', 'update-box'), pill = $('update-btn'), gear = $('settings-btn');
  let v;
  const refresh = () => api('/api/update').then(update).catch(() => update(null));
  const post = (action, b) => {
    if (b) b.disabled = true;
    return api('/api/update/' + action, {}, 'POST').then(r => { if (r.version) update(r); return true })
      .catch(e => {
        const why = ts(e.data?.message) || t('操作失败，请重试。');
        if (b) b.disabled = false;
        if (b === pill) return void notify(why);
        box.querySelector(':scope>.bad')?.remove(); box.append(el('p', 'explain bad', why));
      });
  };
  // Windows 的窗口自己停后台、换文件、再打开；忙着的时候它会先问
  const swap = b => v?.platform === 'win32' ? ask('update') : post('apply', b).then(ok => {
    if (!ok) { b.disabled = false; return; }
    b.textContent = t('正在更新，请稍后刷新');
    setTimeout(refresh, 60000); // 还是老样子就把按钮放回来
  });
  const canSwap = () => v.platform === 'linux' || inApp;
  pill.onclick = () => swap(pill);
  function words() {
    if (v.state === 'checking') return t('正在检查…');
    if (v.state === 'downloading') return t('正在下载 {0}：{1}%', v.latest, v.percent);
    if (v.state === 'ready') return canSwap() ? t('{0} 已下载完成，重启即可更新，或在下次打开软件时自动安装。', v.latest) : t('{0} 已下载完成，从系统托盘全部退出并重新打开即可更新。', v.latest);
    if (v.failed) return t('{0} 上次更新失败，已回退至当前版本。', v.latest);
    if (v.state === 'available') return v.mode === 'git' ? t('发现新版本 {0}。当前通过 git 安装，请拉取最新代码后重启。', v.latest) : t('发现新版本 {0}。', v.latest);
    return v.latest ? t('已是最新版本。') : '';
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
    if (!pill.hidden) { pill.title = t('更新至 {0}', v.latest); pill.disabled = false; pill.textContent = t('立即更新') }
    const row = el('div', 'preference'), copy = el('div'), acts = el('div', 'choice');
    copy.append(el('strong', '', t('当前版本：{0}', v.version)), el('div', 'explain', words()));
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
    if (v.state === 'ready' && canSwap()) acts.append(button(t('重启并更新'), swap));
    if (v.state !== 'idle' && v.latest) {
      const a = el('a', '', t('查看更新日志'));
      a.href = v.page; a.target = '_blank'; a.rel = 'noreferrer';
      acts.append(a);
    }
    row.append(copy, acts);
    box.replaceChildren(row);
  }
  function update(next) { v = next; draw() }
  refresh();
  return { box, update, refresh };
}
