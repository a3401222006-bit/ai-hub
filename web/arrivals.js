import { t, ts, sep } from './i18n.js';
import { face } from '/faces.js';
import { inApp, ask, embedded } from '/desktop.js';

// 报到：看三家的命令行装没装、登没登录。有一家到位就能开工。
export function arrivals({ el, api, NAME, PROVIDERS, onReady, start }) {
  const box = el('dialog'); box.id = 'arrivals'; box.setAttribute('aria-labelledby', 'arr-title');
  const title = el('h1', '', t('先看看哪几位到位了')), cards = el('div', 'arr-cards'), extra = el('div', 'arr-extra'), foot = el('footer');
  title.id = 'arr-title';
  const again = el('button', '', t('重新检查')), go = el('button', 'arr-go');
  again.type = go.type = 'button'; again.dataset.icon = 'refresh';
  const hint = el('p', 'arr-hint', t('不知道终端在哪？{0}装好切回来，这里会自己再查一遍。', /Windows/.test(navigator.userAgent) ? t('按 Win 键，输入「终端」，回车。') : /Mac/.test(navigator.userAgent) ? t('按 ⌘ 加空格，输入「终端」，回车。') : t('在应用菜单里搜「终端」。')));
  if (embedded) hint.textContent = t('点命令复制，到那台机器自己的终端里粘贴回车。装好切回来，这里会自己再查一遍。');
  if (inApp) {
    const term = el('button', '', t('打开终端')); term.type = 'button'; term.dataset.icon = 'terminal'; term.onclick = () => ask('terminal', {});
    hint.textContent = t('点命令复制，再点「打开终端」粘贴回车。装好切回来，这里会自己再查一遍。'); foot.append(term);
  }
  foot.append(again, go);
  box.append(title, el('p', 'arr-sub', t('AI 总管用的是你电脑上装好的命令行和你自己的账号，对话直接发给各家官方，不经过我们的服务器。装好一家就能用，另外两家以后再加。')), cards, extra, hint, foot);
  document.body.append(box);
  let last = {}, asking = false, askedAt = 0;
  const ready = i => i && i.state !== 'bad' && !(i.state === 'warn' && !i.version);

  function command(text) {
    const copy = el('button', 'arr-cmd', text); copy.type = 'button'; copy.title = t('点一下复制'); copy.setAttribute('aria-label', t('复制命令：{0}', text));
    copy.onclick = async () => { try { await navigator.clipboard.writeText(text); copy.dataset.done = '1'; setTimeout(() => delete copy.dataset.done, 1500) } catch { getSelection().selectAllChildren(copy) } };
    return copy;
  }
  function card(id) {
    const i = last[id], ok = ready(i), n = el('section', 'arr-card p-' + id + (ok ? ' ok' : ''));
    const mood = !i ? 'listen' : ok ? 'done' : i.version || i.state === 'warn' ? 'wait' : 'sleep';
    n.append(face(id, mood, { size: 72, key: id, live: true }), el('h2', '', NAME[id]));
    n.append(el('span', 'arr-state', !i ? t('正在敲门…') : ok ? t('已到位') : i.version ? t('差一步登录') : i.state === 'warn' ? t('没查成') : t('还没装')));
    if (ok) n.append(el('small', '', i.name + ' ' + (i.version || '')));
    else if (i) {
      n.append(el('small', '', i.version ? t('点下面这行复制，到「终端」里粘贴回车，按提示登录：') : i.state === 'warn' ? ts(i.message) : t('点下面这行复制，到「终端」里粘贴回车就能装：')));
      if (i.fix) n.append(command(i.fix));
    }
    return n;
  }
  function draw() {
    cards.replaceChildren(...PROVIDERS.map(card));
    const here = PROVIDERS.filter(p => ready(last[p])), git = last.git;
    extra.replaceChildren(...git?.state === 'bad' ? [el('span', '', t('还没装 Git，装了才能撤回 AI 改的文件：')), command(git.fix)] : []);
    again.disabled = asking; again.textContent = asking ? t('正在检查…') : t('重新检查');
    hint.hidden = here.length === PROVIDERS.length;
    go.textContent = here.length === PROVIDERS.length ? t('三家齐了，开工') : here.length ? t('先用 {0} 开工', here.map(p => NAME[p]).join(sep.list)) : asking ? t('先看看界面') : t('先看看界面，回头再装');
    go.classList.toggle('main', here.length > 0);
  }
  async function check(fresh) {
    if (asking) return;
    asking = true; askedAt = Date.now(); if (fresh !== 'quiet') draw();
    try {
      const { items } = await api('/api/health' + (fresh ? '?fresh=1' : ''));
      last = Object.fromEntries(items.map(i => [i.id, i]));
      if (PROVIDERS.some(p => ready(last[p]))) onReady();
    } catch (e) { extra.textContent = e.message || t('没查成，再点一次「重新检查」。'); asking = false; again.disabled = false; again.textContent = t('重新检查'); return }
    asking = false; draw();
  }
  again.onclick = () => check(true);
  go.onclick = () => { box.close(); start(PROVIDERS.find(p => ready(last[p]))) };
  // 装好、登好切回来，自己再看一遍
  window.addEventListener('focus', () => { if (box.open && Date.now() - askedAt > 4000 && PROVIDERS.some(p => !ready(last[p]))) check('quiet') });
  return { show() { if (box.open) return; box.showModal(); draw(); check(false); go.focus() } };
}
