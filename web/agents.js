import { face, fish, sample, artwork } from './faces.js';
import { validId } from './roster.js';

const states = {
  needs_allow: '请确认它要运行的命令或访问的网址。', needs_key: '还差一把密钥。',
  needs_check: '先试试能不能用。', ready: '可以聊天了。', missing: '还没装好。', bad: '说明文件有误。'
};
const steps = { start: '能启动', reply: '能回话', stop: '能停', resume: '能接着聊', readonly: '只读可靠' };

export function agentPanel({ api, el, agents, recheck }) {
  const list = el('div', 'preference agent-list'), notice = el('div', 'agent-note'), cards = el('div');
  notice.setAttribute('role', 'status');
  cards.setAttribute('aria-live', 'polite');
  list.append(notice, cards);
  agents.append(list);
  let version = 0, loaded = false;
  const pending = new Set(), rows = new Map();

  function button(label, run, name = '') {
    const b = el('button', '', label);
    b.type = 'button';
    if (name) b.setAttribute('aria-label', label + '，' + name);
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      const waiting = document.createTextNode('请稍候…');
      notice.replaceChildren(waiting);
      try {
        await run(b);
        waiting.remove();
      } catch (e) {
        notice.textContent = e.data?.message || (e.message && !/^[a-z]/i.test(e.message) ? e.message : '没办成，请再试一次。');
      } finally { b.disabled = false }
    };
    return b;
  }
  function copy(label, text) {
    const b = button(label, async () => {
      await navigator.clipboard.writeText(text);
      b.textContent = '已复制';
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
    if (a.install) box.append(el('code', '', a.install), copy('复制安装命令', a.install));
    else box.append(el('p', '', '请按这家 AI 的说明安装。'));
  }
  function keyField(box, a) {
    const input = el('input');
    input.type = 'password'; input.spellcheck = false; input.autocomplete = 'off'; input.placeholder = '粘贴密钥';
    input.setAttribute('aria-label', a.name + ' 的密钥');
    const save = button('存好', () => post(a.id, 'key', { key: input.value.trim() }), a.name);
    save.disabled = true;
    input.oninput = () => { save.disabled = !input.value.trim() };
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save.click() } };
    box.append(input, save);
    try {
      const url = new URL(a.home);
      if (url.protocol !== 'https:' || url.username || url.password) return;
      const link = el('a', '', '去拿密钥');
      link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      box.append(link);
    } catch { }
  }
  // 让它按同一份说明和素材画自己的脸和小鱼，桌面水滴和这里都会换上
  function drawing(box, a, action) {
    const art = a.art ?? {};
    if (art.drawing) { box.append(el('p', '', art.done ? `正在画自己的表情和小鱼，已画 ${art.done} / 39 张…` : '正在想怎么画自己的表情和小鱼，要等几分钟…')); return }
    if (art.message) box.append(el('p', 'bad', art.message));
    if (!art.has) { box.append(action('让它画自己的表情和小鱼', 'draw'), el('p', 'explain', '现在的脸是借来的。画一次要几分钟，会用掉它的一点额度。')); return }
    const mine = el('details', 'agent-art'), grid = el('div', 'agent-faces');
    mine.append(el('summary', '', '它画的表情和小鱼'));
    mine.ontoggle = () => {
      if (!mine.open || grid.children.length || artwork(a.id) !== a.id) return;
      for (const n of ['待机1', '待机4', '待机6', '待机8', '干活1', '干活3', '说话1', '倾听1', '等你定1', '做完1', '做完3', '撞1', '低额度1', '用完1', '睡着1']) { const f = sample(a.id, n, 40); f.append(document.createElementNS(f.namespaceURI, 'title')); f.lastChild.textContent = n; grid.append(f) }
      const f = fish(a.id); if (f) grid.append(f);
    };
    mine.append(grid, action('重画一套', 'draw'));
    if (art.back) mine.append(action('换回上一套', 'undraw'));
    box.append(mine);
  }
  function card(a) {
    const box = el('article', 'agent-card'), title = el('h3', '', a.name || a.id);
    if (validId(a.id)) title.prepend(face(a.id, 'idle', { size: 32, key: a.id }));
    box.append(title, el('p', '', a.busy ? '正在自检…' : a.message || states[a.state] || '暂时不可用。'));
    if (!a.canReadOnly) box.append(el('p', 'explain', '不能当军师和复核，也不能参加对比'));
    if (!validId(a.id)) return box;
    const action = (label, route, data) => button(label, () => post(a.id, route, data), a.name);
    const passed = !a.busy && a.state === 'ready' && a.check?.steps?.every(s => s.ok); // 全过了就不占地方
    if (!passed && (a.busy || a.check?.steps?.length && ['needs_check', 'ready'].includes(a.state))) {
      const progress = el('ol', 'agent-steps');
      for (const [id, label] of Object.entries(steps)) {
        const step = a.check?.steps?.find(s => s.id === id);
        const item = el('li', step?.ok ? 'passed' : step?.ok === false ? 'bad' : '', label);
        if (step) item.append(step.ok ? ' · 通过' : ' · ' + (step.message || (step.ok === false ? '没通过' : '未测试')));
        progress.append(item);
      }
      box.append(progress);
    }
    if (a.busy) return box;
    if (a.state === 'needs_allow') {
      const target = a.kind === 'openai' ? a.baseUrl : JSON.stringify(a.command, null, 2) + (a.readOnlyEnv ? '\n只读时另加：' + JSON.stringify(a.readOnlyEnv) : '');
      box.append(el('code', '', target || '没有可确认的命令。'), action('允许', 'allow', { hash: a.hash }));
    }
    if (a.state === 'needs_key') keyField(box, a);
    if (a.state === 'needs_check') {
      if (a.login) box.append(el('code', '', a.login), copy('复制登录命令', a.login));
      box.append(action('自检', 'check'));
    }
    if (a.state === 'missing') install(box, a);
    if (a.state === 'ready') box.append(button('开始聊', () => recheck(a.id), a.name));
    if (a.state === 'ready') drawing(box, a, action);
    const more = el('details');
    more.append(el('summary', '', '更多'));
    if (a.state === 'ready') more.append(action('重新自检', 'check'));
    if (a.kind === 'openai' && (a.state === 'ready' || a.hasKey)) {
      const change = el('details');
      change.append(el('summary', '', '换密钥'));
      keyField(change, a);
      more.append(change);
    }
    const remove = el('details');
    remove.append(el('summary', '', '移除'), el('p', '', '旧对话会留着，密钥会删除。'), action('确认移除', 'remove'));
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
    if (!nodes.length) nodes.push(el('p', 'explain', '还没加过其他 AI。'));
    nodes.push(el('h3', '', '常见的 AI'));
    const options = presets.filter(p => !p.added && !keep.has(p.id) && validId(p.id)).sort((a, b) => Number(b.installed) - Number(a.installed));
    if (!options.length) nodes.push(el('p', 'explain', '暂时没有可添加的推荐。'));
    for (const p of options) {
      const box = el('div', 'agent-card agent-row'), text = el('div');
      text.append(el('strong', '', p.name), el('p', '', p.about || (p.installed ? '已经装好，可以直接加' : p.install || '')));
      box.append(text);
      if (p.installed) box.append(button('添加', () => post(p.id, '', { preset: p.id }), p.name));
      else box.append(copy('复制安装命令', p.install));
      nodes.push(box);
    }
    nodes.push(el('h3', '', '没列出来？让你的 AI 来接'), el('p', '', '发给任意一家，它装好后这里会自己多出一张卡，等你点允许。'), copy('复制给你的 AI', guide));
    let cursor = cards.firstChild;
    for (const node of nodes) {
      if (node !== cursor) cards.insertBefore(node, cursor);
      cursor = node.nextSibling;
    }
    while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next }
  }
  async function refresh() {
    const token = ++version;
    if (!loaded) notice.textContent = '正在读取…';
    try {
      const result = await api('/api/agents');
      if (token !== version) return;
      draw(result);
      loaded = true;
      notice.textContent = '';
    } catch {
      if (token !== version) return;
      notice.replaceChildren('没读到名单。', button('重试', refresh));
    }
  }
  return { refresh };
}
