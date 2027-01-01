import { t, ts, sep } from './i18n.js';
import { face, fish, sample, artwork } from './faces.js';
import { validId } from './roster.js';

const states = {
  needs_allow: t('请确认它要运行的命令或访问的网址。'), needs_key: t('尚未配置密钥。'),
  needs_check: t('请先检测是否可用。'), ready: t('可以聊天了。'), missing: t('尚未安装。'), bad: t('配置文件有误。')
};
const steps = { start: t('正常启动'), reply: t('正常回复'), stop: t('正常停止'), resume: t('正常继续对话'), readonly: t('只读可用') };

const FACES = ['待机1', '待机4', '待机6', '待机8', '干活1', '干活3', '说话1', '倾听1', '等你定1', '做完1', '做完3', '撞1', '低额度1', '用完1', '睡着1']; // 不翻：图的编号
const MOODS = { '待机': t('待机'), '干活': t('干活'), '说话': t('说话'), '倾听': t('倾听'), '等你定': t('等你定'), '做完': t('做完'), '撞': t('出错了'), '低额度': t('低额度'), '用完': t('额度已用完'), '睡着': t('睡着') };
export function agentPanel({ api, el, agents, recheck }) {
  const list = el('div', 'preference agent-list'), notice = el('div', 'agent-note'), cards = el('div');
  notice.setAttribute('role', 'status');
  cards.setAttribute('aria-live', 'polite');
  const reading = el('div', 'agent-note');
  reading.setAttribute('role', 'status');
  list.append(notice, reading, cards);
  agents.append(list);
  let version = 0, loaded = false;
  const pending = new Set(), rows = new Map();

  function button(label, run, name = '') {
    const b = el('button', '', label);
    b.type = 'button';
    if (name) b.setAttribute('aria-label', label + sep.comma + name);
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      const waiting = document.createTextNode(t('请稍候…'));
      notice.replaceChildren(waiting);
      try {
        await run(b);
        waiting.remove();
      } catch (e) {
        notice.textContent = ts(e.data?.message) || (e.message && !/^[a-z]/i.test(e.message) ? e.message : t('操作失败，请重试。'));
      } finally { b.disabled = false }
    };
    return b;
  }
  function copy(label, text) {
    const b = button(label, async () => {
      await navigator.clipboard.writeText(text);
      b.textContent = t('已复制');
      setTimeout(() => { b.textContent = label }, 1600);
    });
    b.disabled = !text;
    return b;
  }
  async function post(id, action, body = {}) {
    if (pending.has(id)) return;
    pending.add(id);
    const card = rows.get(id)?.node;
    if (card) card.inert = true;
    try {
      await api('/api/agents' + (action ? '/' + encodeURIComponent(id) + '/' + action : ''), body, 'POST');
      await Promise.all([recheck(), refresh()]);
    } finally {
      pending.delete(id);
      if (card) card.inert = false;
    }
  }
  function install(box, a) {
    if (a.install) box.append(el('code', '', a.install), copy(t('复制安装命令'), a.install));
    else box.append(el('p', '', t('请按这家 AI 的说明安装。')));
  }
  function keyField(box, a) {
    const input = el('input');
    input.type = 'password'; input.spellcheck = false; input.autocomplete = 'off'; input.placeholder = t('粘贴密钥');
    input.setAttribute('aria-label', t('{0} 的密钥', a.name));
    const save = button(t('保存'), () => post(a.id, 'key', { key: input.value.trim() }), a.name);
    save.disabled = true;
    input.oninput = () => { save.disabled = !input.value.trim() };
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save.click() } };
    box.append(input, save);
    try {
      const url = new URL(a.home);
      if (url.protocol !== 'https:' || url.username || url.password) return;
      const link = el('a', '', t('获取密钥'));
      link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      box.append(link);
    } catch { }
  }
  // 让它按同一份说明和素材画自己的脸和小鱼，桌面水滴和这里都会换上
  function drawing(box, a, action) {
    const art = a.art ?? {};
    if (art.drawing) { box.append(el('p', '', art.done ? t('正在绘制专属表情和小鱼，已完成 {0} / 39 张…', art.done) : t('正在构思专属表情和小鱼，需要几分钟…'))); return }
    if (art.message) box.append(el('p', 'bad', ts(art.message)));
    if (!art.has) { box.append(action(t('绘制专属表情和小鱼'), 'draw'), el('p', 'explain', t('当前使用的是默认形象。绘制一次需要几分钟，会消耗少量额度。'))); return }
    const mine = el('details', 'agent-art'), grid = el('div', 'agent-faces');
    mine.append(el('summary', '', t('专属表情和小鱼')));
    mine.ontoggle = () => {
      if (!mine.open || grid.children.length || artwork(a.id) !== a.id) return;
      for (const n of FACES) { const f = sample(a.id, n, 40); f.append(document.createElementNS(f.namespaceURI, 'title')); f.lastChild.textContent = MOODS[n.slice(0, -1)]; grid.append(f) }
      const f = fish(a.id); if (f) grid.append(f);
    };
    mine.append(grid, action(t('重新绘制'), 'draw'));
    if (art.back) mine.append(action(t('恢复上一套'), 'undraw'));
    box.append(mine);
  }
  function card(a) {
    const box = el('article', 'agent-card'), title = el('h3', '', a.name || a.id);
    if (validId(a.id)) title.prepend(face(a.id, 'idle', { size: 32, key: a.id }));
    box.append(title, el('p', '', a.busy ? t('正在检测…') : ts(a.message) || states[a.state] || t('暂时不可用。')));
    if (!a.canReadOnly) box.append(el('p', 'explain', t('无法担任顾问或复核，也不能参与同题对比')));
    if (!validId(a.id)) return box;
    const action = (label, route, data) => button(label, () => post(a.id, route, data), a.name);
    const passed = !a.busy && a.state === 'ready' && a.check?.steps?.every(s => s.ok); // 全过了就不占地方
    if (!passed && (a.busy || a.check?.steps?.length && ['needs_check', 'ready'].includes(a.state))) {
      const progress = el('ol', 'agent-steps');
      for (const [id, label] of Object.entries(steps)) {
        const step = a.check?.steps?.find(s => s.id === id);
        const item = el('li', step?.ok ? 'passed' : step?.ok === false ? 'bad' : '', label);
        if (step) item.append(' · ' + (step.ok ? t('通过') : ts(step.message) || (step.ok === false ? t('未通过') : t('未测试'))));
        progress.append(item);
      }
      box.append(progress);
    }
    if (a.busy) return box;
    if (a.state === 'needs_allow') {
      const target = a.kind === 'openai' ? a.baseUrl : JSON.stringify(a.command, null, 2) + (a.readOnlyEnv ? t('\n只读模式附加：{0}', JSON.stringify(a.readOnlyEnv)) : '');
      box.append(el('code', '', target || t('没有可确认的命令。')), action(t('允许'), 'allow', { hash: a.hash }));
    }
    if (a.state === 'needs_key') keyField(box, a);
    if (a.state === 'needs_check') {
      if (a.login) box.append(el('code', '', a.login), copy(t('复制登录命令'), a.login));
      box.append(action(t('检测'), 'check'));
    }
    if (a.state === 'missing') install(box, a);
    if (a.state === 'ready') box.append(button(t('开始聊天'), () => recheck(a.id), a.name));
    if (a.state === 'ready') drawing(box, a, action);
    const more = el('details');
    more.append(el('summary', '', t('更多')));
    if (a.state === 'ready') more.append(action(t('重新检测'), 'check'));
    if (a.kind === 'openai' && (a.state === 'ready' || a.hasKey)) {
      const change = el('details');
      change.append(el('summary', '', t('更换密钥')));
      keyField(change, a);
      more.append(change);
    }
    const remove = el('details');
    remove.append(el('summary', '', t('移除')), el('p', '', t('历史对话会保留，密钥将被删除。')), action(t('确认移除'), 'remove'));
    more.append(remove);
    box.append(more);
    return box;
  }
  function draw({ agents, presets, guide }) {
    const nodes = [], keep = new Set();
    for (const a of agents) {
      const signature = JSON.stringify(a);
      if (rows.get(a.id)?.signature !== signature) rows.set(a.id, { signature, node: card(a) });
      keep.add(a.id);
      nodes.push(rows.get(a.id).node);
    }
    for (const id of rows.keys()) if (!keep.has(id)) rows.delete(id);
    if (!nodes.length) nodes.push(el('p', 'explain', t('尚未添加其他 AI。')));
    nodes.push(el('h3', '', t('常用 AI')));
    const options = presets.filter(p => !p.added && !keep.has(p.id) && validId(p.id)).sort((a, b) => Number(b.installed) - Number(a.installed));
    if (!options.length) nodes.push(el('p', 'explain', t('暂时没有可添加的推荐。')));
    for (const p of options) {
      const box = el('div', 'agent-card agent-row'), text = el('div');
      text.append(el('strong', '', p.name), el('p', '', ts(p.about) || (p.installed ? t('已安装，可直接添加') : ts(p.install) || '')));
      box.append(text);
      if (p.installed) box.append(button(t('添加'), () => post(p.id, '', { preset: p.id }), p.name));
      else box.append(copy(t('复制安装命令'), p.install));
      nodes.push(box);
    }
    nodes.push(el('h3', '', t('未在列表中？让你的 AI 来接入')), el('p', '', t('发送给任意一家 AI，配置完成后这里会自动出现卡片，待你确认允许。')), copy(t('复制给你的 AI'), guide));
    let cursor = cards.firstChild;
    for (const node of nodes) {
      if (node !== cursor) cards.insertBefore(node, cursor);
      cursor = node.nextSibling;
    }
    while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next }
  }
  async function refresh() {
    const token = ++version;
    if (!loaded) reading.textContent = t('正在加载…');
    try {
      const result = await api('/api/agents');
      if (token !== version) return;
      draw(result);
      loaded = true;
      reading.textContent = '';
    } catch {
      if (token !== version) return;
      reading.replaceChildren(t('加载列表失败。'), button(t('重试'), refresh));
    }
  }
  return { refresh };
}
