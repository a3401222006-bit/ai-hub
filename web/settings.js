import { t, LANGS, lang, ts, pageLanguage } from './i18n.js';
import { relang } from './relang.js';
import { NAME, BUILTINS, PROVIDERS, canRead } from './roster.js';
import { agentPanel } from './agents.js';
export const styles = { // 深色、浅色各一排，每种一个颜色；加新的先看有没有撞色
  auto: t('跟随系统'), 'claude-dark': t('深色'), 'claude-light': t('浅色'), terminal: t('终端'), gruvbox: t('暖木'),
  wine: t('酒红'), forest: t('松林'), chart: t('夜图'), ocean: t('深海'), grape: t('葡萄'),
  sakura: t('樱粉'), cream: t('奶油'), celadon: t('青瓷'), sky: t('晴空'), lavender: t('薰衣草')
};
const light = globalThis.matchMedia?.('(prefers-color-scheme: light)');
const styleNow = style => style === 'auto' ? light?.matches ? 'claude-light' : 'claude-dark' : style;
const root = globalThis.document?.documentElement.dataset || {};
import { inApp, mac, ask, on } from './desktop.js';
let appPrefs;
const reserved = ['拍板', '执行', '军师', '复核', '普通', '无', '群规', '同题对比']; // 不翻
export const roles = { decide: t('拍板'), do: t('执行'), advise: t('军师'), review: t('复核#role') };
const defaults = {
  decide: { provider: '', model: '', effort: '', readOnly: false, prompt: '你负责拍板：先弄清目标，再给一个明确的决定和理由，说明放弃了什么。涉及钱、目标、内容取舍的问用户。' }, // 不翻
  do: { provider: '', model: '', effort: '', readOnly: false, prompt: '你负责执行：按要求做完，不扩大范围。做完贴出验收命令和输出原文，没做到的直说。' }, // 不翻
  advise: { provider: '', model: '', effort: '', readOnly: true, prompt: '你是军师：出主意、找漏洞、说风险和更简单的做法。只看不改。' }, // 不翻
  review: { provider: '', model: '', effort: '', readOnly: true, prompt: '你负责复核：找真会出错的地方，每条给证据（文件和行号）。没问题就直说，别凑数。' } // 不翻
};
export const settings = {
  language: 'auto',
  style: Object.hasOwn(styles, root.look) ? root.look : 'claude-dark',
  fontSize: root.fontSize || 'normal', density: root.density || 'comfy',
  defaultPermission: 'ask', sendKey: 'enter', busyMode: 'steer', claudePick: 'fixed', autoPick: false, // 没读到设置前不自动选：自动选会把话发给 Jev
  lowQuota: 70, snapshotDays: 30, decisionHint: true, suggest: true, autoUpdate: true, desktopSync: true, roles: defaults, customRoles: []
};

export function mergeRole(roles, { key, change }) {
  return { roles: { ...roles, [key]: { ...roles[key], ...change } } };
}

export function roleError(value, list, id) {
  const name = value.trim();
  if (!name) return t('请输入名称。');
  if ([...name].length > 12) return t('名称最多 12 个字。');
  if (/[\r\n【】:：·/@]/.test(value)) return t('名称不能包含换行或 {0}。', '【】:：·/@');
  if (reserved.includes(name) ||
      list.some(r => r.id !== id && !r.off && r.name.toLowerCase() === name.toLowerCase())) return t('该名称已被使用。');
  return '';
}

export function mergeCustom(list, { id, change, add, undo, remove, removal }) {
  const next = list.slice(), index = next.findIndex(r => r.id === id);
  if (add && index < 0) {
    if (next.filter(r => !r.off).length >= 30) return { customRoles: next };
    if (next.length >= 200) {
      const first = next.findIndex(r => r.off);
      if (first >= 0) next.splice(first, 1);
    }
    next.push(add);
  } else if (remove && next[index] && !next[index].off) {
    next.splice(index, 1);
    next.push({ id, name: list[index].name, provider: '', model: '', effort: '', prompt: '', readOnly: false, off: true });
  } else if (undo && next[index]?.off) {
    // 点撤销时删除可能还在排队，合并时再取删除前的值。
    next[index] = removal?.previous || undo;
  } else if (change && next[index] && !next[index].off) next[index] = { ...next[index], ...change };
  return { customRoles: next };
}

export function roleConfig(key) {
  if (Object.hasOwn(roles, key)) return settings.roles[key];
  return settings.customRoles.find(r => !r.off && r.id === key);
}
export function roleTitles(history = false) {
  return { ...roles, ...Object.fromEntries(settings.customRoles.filter(r => history || !r.off).map(r => [r.id, r.name])) };
}
export function newRole(list, title = t('新角色'), prompt = '') {
  const base = [...title.trim()].slice(0, 12).join('');
  let name = roleError(base, []) ? t('新角色') : base, n = 2, id;
  const stem = name;
  while (roleError(name, list)) {
    const suffix = String(n++);
    name = [...stem].slice(0, 12 - suffix.length).join('') + suffix;
  }
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    id = 'c_' + Array.from(bytes, b => (b % 36).toString(36)).join('');
  } while (list.some(r => r.id === id));
  return { id, name, prompt, provider: '', model: '', effort: '', readOnly: !!prompt, off: false };
}

const examples = [
  [t('审稿人'),
    '你是审稿人。只看我给的成稿，不替我重写。先说这篇最大的一个问题，再按位置列出具体毛病：论证断在哪、哪句没有依据、哪里前后说法不一。每条引用原句，讲清为什么是问题。没问题的地方不用夸。'], // 不翻
  [t('考官'),
    '你是答辩考官。一次只问一个问题，等我答完再问下一个。先问基础，再顺着我的回答往深处追问。我答错或答不全时，先指出缺了什么，不要马上讲标准答案；我说「讲一下」再讲。'], // 不翻
  [t('核对资料的人'),
    '你负责核对事实。把文字里能查证的说法逐条列出来：数字、日期、引用、专有名词。每条写：对、不对、还是查不到，附上依据在哪。不确定就写查不到，不要猜。'], // 不翻
  [t('讲解老师'),
    '你是老师。从基础讲起，一次只讲一个知识点，先讲为什么需要它，再讲它是什么，最后联系一个实际例子。讲完出一道小题，等我答了再往下讲。'], // 不翻
  [t('挑刺的人'),
    '你专门找方案会在哪里出问题。假设它已经失败了，往回推最可能的三个原因，按严重程度排，每个写怎么提前发现。不提无关紧要的小毛病。'], // 不翻
];

export function preview(saved, pending, original) {
  const values = { ...saved };
  for (const patch of pending) {
    if (patch.sidebarChange) values.sidebar = patch.sidebarChange(values.sidebar ?? { projects: {}, sections: [] });
    else if (patch.roleChange) Object.assign(values, mergeRole(values.roles ?? original.roles, patch.roleChange));
    else if (patch.customChange) Object.assign(values, mergeCustom(values.customRoles ?? [], patch.customChange));
    else Object.assign(values, patch);
  }
  for (const key of Object.keys(values)) values[key] ??= original[key];
  return values;
}

export function needsReload(code, current, shared, tab) {
  // 其他窗口可能已写过共享设置，本页仍用载入时的语言。
  if ((shared.language || 'auto') !== code) shared.language = code;
  if (current === code) tab.removeItem('languageReload');
  else if ((shared.language || 'auto') === code && tab.languageReload !== code) {
    tab.languageReload = code;
    return true;
  }
  return false;
}

export function modified(value, base) {
  if (value === base) return false;
  if (!value || typeof value !== 'object' || !base) return true;
  return Object.keys(value).length !== Object.keys(base).length ||
    Object.keys(base).some(key => modified(value[key], base[key]));
}

export function matches(query, ...parts) {
  return parts.join(' ').toLowerCase().includes(query.trim().toLowerCase());
}

export function hint(key, value) {
  if (key === 'busyMode') return {
    steer: t('直接插入当前正在运行的轮次。Gemini 不支持，将自动排队。'),
    queue: t('等待当前轮次完成后再发送。'),
    interrupt: t('停止当前轮次，立即开始新一轮。')
  }[value];
  if (key === 'sendKey') return value === 'enter' ? t('Shift + Enter 换行。') : t('Enter 换行。');
  if (key === 'snapshotDays') return value ? t('过期后该轮改动无法撤回。填 0 表示永久保留。') : t('永久保留，直到修改保留天数。');
  if (key === 'claudePick') return value === 'auto' ? t('简单问题使用 Sonnet，复杂问题使用 Opus。') : t('每条消息均使用 Opus 中档，不区分难度；手动指定模型的除外。');
  if (key === 'autoPick') return value ? t('会将消息发送给 Jev 判断难度（密码和密钥会先隐藏）。Jev 不可用时改由 GPT 判断。') : t('使用各家默认的模型和思考强度。');
  if (key === 'delegate') return value ? t('会多消耗少量额度，协助的 AI 仅可查看，不能修改文件。') : t('AI 不会自动向其他 AI 求助。');
  if (key === 'autoReview') return value ? t('会将你的提问、最终回答和文件改动发送给其他 AI（密钥会先隐藏）。') : t('修改文件后不自动请其他 AI 复核。');
  return '';
}

export function visibleRole(role, members) {
  return !role?.provider || members.includes(role.provider) ? role : { ...role, provider: members[0], model: '', effort: '' };
}
export function optionalInstalls(items, ids) {
  const ai = items.filter(i => ids.includes(i.id));
  return new Set(ai.some(i => i.loggedIn === true) ? ai.filter(i => i.state === 'bad' && i.loggedIn == null) : []);
}
export function initSettings(api, $, el, changed, show, providers, openMemory, shown, recheck, hosts, devices, updates) {
  const page = $('settings'), error = el('div', 'alert'), controls = [];
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const back = el('button', 'mob-back', t('会话')), head = el('div', 'page-top');
  back.onclick = () => document.body.classList.remove('reading');
  head.append(back, el('h1', '', t('设置')));
  if (openMemory) {
    const memBtn = el('button', 'mem-entry', t('记忆和规则'));
    memBtn.type = 'button';
    memBtn.dataset.icon = 'memory';
    memBtn.onclick = openMemory;
    head.append(memBtn);
  }
  const search = el('input'), nav = el('nav'), content = el('div', 'preferences');
  search.type = 'search';
  search.placeholder = t('搜索设置');
  search.setAttribute('aria-label', t('搜索设置'));
  nav.setAttribute('aria-label', t('设置分类'));
  const find = el('div', 'pref-find'); find.append(search);
  const empty = el('div', '', t('未找到结果')), all = el('button', '', t('全部恢复默认'));
  empty.setAttribute('role', 'status');
  content.append(find, error, empty);
  page.append(head, nav, content);
  const sections = [], editors = [];
  let original = { roles: defaults, customRoles: [] };
  function section(title) {
    const box = el('section'), link = el('button', '', title);
    box.tabIndex = -1;
    box.setAttribute('aria-label', title);
    box.append(el('h2', '', title));
    link.onclick = () => {
      box.focus({ preventScroll: true });
      box.scrollIntoView({ block: 'start' });
    };
    nav.append(link);
    content.append(box);
    sections.push({ box, link, title });
    return box;
  }
  function highlight() {
    const visible = sections.filter(s => !s.box.hidden);
    const top = page.getBoundingClientRect().top + 90;
    const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    const active = atEnd ? visible.at(-1) : visible.findLast(s => s.box.getBoundingClientRect().top <= top) || visible[0];
    for (const s of sections) {
      if (s === active) {
        if (!s.link.hasAttribute('aria-current')) nav.scrollLeft = s.link.offsetLeft - (nav.clientWidth - s.link.offsetWidth) / 2;
        s.link.setAttribute('aria-current', 'location');
      } else s.link.removeAttribute('aria-current');
    }
  }
  page.onscroll = highlight;
  const expanded = new Map();
  function filter() {
    const q = search.value.trim();
    for (const { box, link, title } of sections) {
      const rows = [...box.querySelectorAll('.preference')];
      for (const row of rows) {
        const options = [...row.querySelectorAll('option,textarea')].map(o => o.text || o.value);
        const name = row.dataset.title || row.textContent;
        const note = row.querySelector('.explain')?.textContent;
        const choices = row.querySelector('.segments,.styles')?.textContent;
        const summary = row.closest('details')?.querySelector('summary')?.textContent;
        row.hidden = !matches(q, title, name, note, choices, summary, ...options);
      }
      for (const detail of box.querySelectorAll('.advanced,.role')) {
        detail.hidden = ![...detail.querySelectorAll('.preference')].some(row => !row.hidden);
        if (q && !expanded.has(detail)) expanded.set(detail, detail.open);
        if (q && !detail.hidden) detail.open = true;
        if (!q && expanded.has(detail)) detail.open = expanded.get(detail);
      }
      link.hidden = box.hidden = box.dataset.unavailable || rows.every(row => row.hidden);
    }
    if (!q) expanded.clear();
    empty.hidden = sections.some(s => !s.box.hidden);
    all.hidden = !!q;
    highlight();
  }
  search.oninput = () => { page.scrollTop = 0; filter() };
  function advanced(parent) {
    const detail = el('details', 'advanced');
    detail.append(el('summary', '', t('高级')));
    parent.append(detail);
    return detail;
  }
  function field(parent, key, title, note, choices) {
    const row = el('div', 'preference'), copy = el('div'), right = el('div', 'choice');
    const label = el('strong', '', title), desc = el('div', 'explain'), reset = el('button', 'restore', t('恢复默认'));
    label.id = 'name-' + key;
    desc.id = 'desc-' + key;
    reset.setAttribute('aria-label', t('{0}恢复默认', title));
    reset.onclick = () => save(key, null);
    copy.append(label, desc, reset);
    row.dataset.title = title;
    row.append(copy, right);
    parent.append(row);
    function describe(input) {
      input.setAttribute('aria-labelledby', label.id);
      input.setAttribute('aria-describedby', desc.id);
    }
    controls.push(() => {
      desc.textContent = note || hint(key, settings[key]);
      reset.hidden = !Object.hasOwn(original, key) || !modified(settings[key], original[key]);
    });
    if (choices && (key === 'style' || Object.keys(choices).length <= 3)) {
      const group = el('div', key === 'style' ? 'styles' : 'segments');
      group.setAttribute('role', 'radiogroup');
      describe(group);
      right.append(group);
      for (const [value, name] of Object.entries(choices)) {
        const option = el('label'), radio = el('input', 'vh');
        radio.type = 'radio'; radio.name = key; radio.value = value;
        radio.setAttribute('aria-describedby', desc.id);
        radio.onchange = () => save(key, key === 'autoPick' ? value === 'true' : value);
        option.append(radio);
        if (key === 'style') {
          const mini = el('span', 'mini');
          mini.dataset.style = value;
          mini.setAttribute('aria-hidden', 'true');
          mini.append(el('b', '', 'Aa'), el('i'), el('i'), el('i'));
          option.append(mini);
        }
        option.append(el('span', '', name));
        group.append(option);
        controls.push(() => { radio.checked = String(settings[key]) === value });
      }
      return;
    }
    const input = el(choices ? 'select' : 'input');
    describe(input);
    right.append(input);
    if (choices) {
      for (const [value, name] of Object.entries(choices)) input.append(new Option(name, value));
      input.onchange = () => save(key, input.value);
    } else if (key === 'quietFrom' || key === 'quietTo') {
      input.type = 'time';
      input.onchange = () => save(key, input.value);
    } else if (['lowQuota', 'snapshotDays'].includes(key)) {
      input.type = 'number';
      [input.min, input.max] = key === 'lowQuota' ? [50, 95] : [0, 365];
      input.required = true;
      input.setAttribute('aria-label', title + (key === 'lowQuota' ? t('（百分比）') : t('（天）')));
      right.append(key === 'lowQuota' ? '%' : t('天'));
      input.onchange = () => {
        if (input.reportValidity()) save(key, input.valueAsNumber);
        else input.value = settings[key];
      };
      input.onblur = () => { input.value = settings[key] };
    } else {
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.onchange = () => save(key, input.checked);
    }
    controls.push(() => {
      if (input.type === 'checkbox') input.checked = !!settings[key];
      else if (input.type !== 'number' || document.activeElement !== input) input.value = settings[key];
    });
    return input;
  }
  const look = section(t('外观'));
  field(look, 'language', t('语言'), t('仅更改界面文字，不影响对话内容'), { auto: t('跟随系统'), ...Object.fromEntries(LANGS.map(x => [x.code, x.name])) });
  field(look, 'style', t('风格'), '', styles);
  field(look, 'fontSize', t('字号'), t('仅对当前设备生效，电脑与手机端独立设置。'), { small: t('小'), normal: t('标准'), large: t('大'), xlarge: t('特大') });
  field(look, 'density', t('间距'), '', { comfy: t('宽松'), compact: t('紧凑') });
  const chat = section(t('聊天'));
  field(chat, 'defaultPermission', t('新会话默认权限'), '', { read: t('只读'), ask: t('需确认'), auto: t('自动确认'), full: t('完全权限') });
  field(chat, 'sendKey', t('发送快捷键'), '', { enter: 'Enter', 'ctrl-enter': 'Ctrl / ⌘ + Enter' });
  field(chat, 'busyMode', t('AI 运行中发消息'), '', { steer: t('中途补充'), queue: t('排队'), interrupt: t('打断') });
  field(chat, 'decisionHint', t('确认后提醒保存为决定'), t('完成同题对比选择或回答 AI 提问后，在输入框上方提示是否保存为决定。'));
  field(chat, 'suggest', t('下一句输入建议'), t('Claude 和 GPT 回复完成后，在空输入框中显示建议，按 Tab 填入。每轮会额外消耗少量对应额度。'));
  field(chat, 'desktopSync', t('将新会话同步到各桌面应用'), t('在此新建的会话也会同步显示在 Claude、ChatGPT、Gemini 各自的桌面应用中。若 Gemini 桌面端正在运行，需重启后才会显示。'));
  const notifications = section(t('通知'));
  const toggle = field(notifications, 'notify', t('任务完成、出错或待你确认时通知'), t('未查看当前会话时弹出通知。'));
  const trial = el('button', '', t('测试浏览器通知')), message = el('div', 'bad');
  message.setAttribute('role', 'alert');
  toggle.parentElement.append(trial, message);
  async function notify(test) {
    const on = toggle.checked;
    toggle.disabled = trial.disabled = true;
    message.textContent = '';
    try {
      if ((test || on) && (!window.Notification || (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted')))
        return message.textContent = t('浏览器未开启通知权限，请在网站设置中允许。');
      if (test) {
        const n = new Notification(t('GluB'), { body: t('收到此通知说明通知功能正常。') });
        n.onerror = () => { message.textContent = t('显示通知失败，请重试。') };
      } else await save('notify', on);
    } catch { message.textContent = t('显示通知失败，请重试。') }
    finally {
      toggle.disabled = trial.disabled = false;
      toggle.checked = !!settings.notify;
    }
  }
  trial.onclick = () => notify(true);
  toggle.onchange = () => notify(false);
  const phone = field(notifications, 'bark', t('手机通知（Bark）'), t('请先在手机安装 Bark，再将应用提供的地址粘贴到此处。'));
  const help = phone.parentElement.parentElement.querySelector('.explain');
  const address = el('input'), state = el('span'), store = el('button', '', t('保存地址'));
  address.type = 'password';
  address.autocomplete = 'off';
  address.placeholder = t('粘贴 Bark 地址或密钥');
  address.setAttribute('aria-label', address.placeholder);
  const replace = el('button', '', t('更换地址')), remove = el('button', '', t('移除'));
  const test = el('button', '', t('发送测试')), result = el('div', 'explain');
  result.setAttribute('role', 'status');
  phone.parentElement.append(state, replace, remove, address, store, test, result);
  let info = {}, editing = false, busy = false, phoneVersion = 0;
  function drawPhone() {
    const { ready, tail, last } = info;
    phone.disabled = busy || !ready;
    help.textContent = ready ? t('手机通知仅显示自定义标题；未设置标题时仅显示项目名。') : t('请先在手机安装 Bark，再将应用提供的地址粘贴到此处。');
    state.textContent = ready && !editing ? t('已保存 ····{0}', tail) : '';
    replace.hidden = remove.hidden = test.hidden = !ready;
    replace.textContent = editing ? t('取消') : t('更换地址');
    address.hidden = store.hidden = ready && !editing;
    for (const button of [replace, remove, test, store, address]) button.disabled = busy;
    result.textContent = last ? new Date(last.at).toLocaleString(lang) + ' · ' + ts(last.message) : '';
  }
  async function phoneRequest(action) {
    if (busy) return;
    const version = ++phoneVersion;
    busy = !!action;
    drawPhone();
    try {
      let data;
      if (action === 'test') data = await api('/api/bark/test', {}, 'POST');
      else if (action) {
        const key = action === 'remove' ? '' : address.value.trim();
        if (action === 'save' && !key) throw new Error(t('请先粘贴 Bark 地址。'));
        data = await api('/api/bark', { key }, 'POST');
        editing = false;
        address.value = '';
        if (!data.ready && settings.bark) await save('bark', false);
      } else data = await api('/api/bark');
      if (version !== phoneVersion) return;
      info = data;
      busy = false;
      drawPhone();
    } catch (e) {
      if (version !== phoneVersion) return;
      busy = false;
      drawPhone();
      result.textContent = e.message || t('连接 GluB 失败，请稍后重试。');
    }
  }
  replace.onclick = () => {
    editing = !editing;
    address.value = '';
    drawPhone();
    if (editing) address.focus();
  };
  store.onclick = () => phoneRequest('save');
  remove.onclick = () => phoneRequest('remove');
  test.onclick = () => phoneRequest('test');
  field(notifications, 'barkWhen', t('推送时机'), t('无操作 2 分钟即视为离开。'), { away: t('离开时'), always: t('随时') });
  field(notifications, 'barkEvents', t('推送内容'), '', { all: t('全部'), wait: t('待你处理和任务失败') });
  field(notifications, 'quietFrom', t('安静时段开始'), t('按本机时间计算，可跨零点，留空则关闭。'));
  field(notifications, 'quietTo', t('安静时段结束'), t('待你确认的事项会合并为一条发送。'));
  drawPhone();
  const keys = el('button', '', t('快捷键'));
  keys.onclick = () => {
    const list = $('key-list');
    list.replaceChildren();
    for (const [action, key] of [[t('发送'), settings.sendKey === 'enter' ? 'Enter' : 'Ctrl / ⌘ + Enter'],
      [t('换行'), settings.sendKey === 'enter' ? 'Shift + Enter' : 'Enter'], [t('搜索会话、执行命令、委派任务'), 'Ctrl / ⌘ + K'],
      [t('新会话'), 'Ctrl / ⌘ + Shift + O'], [t('切换会话'), 'Alt + ↑ / ↓'], [t('切换 AI'), 'Alt + 1 / 2 / 3'], [t('展开或收起侧栏'), 'Ctrl / ⌘ + B'], [t('停止当前任务（输入框为空时）'), 'Esc']]) {
      const tr = el('tr');
      tr.append(el('th', '', action), el('td', '', key));
      list.append(tr);
    }
    $('keys').showModal();
  };
  const shortcuts = el('div', 'preference');
  shortcuts.append(keys);
  chat.append(shortcuts);
  // 自己的窗口才有的几项；存在这台电脑上，不跟别的设置一起
  const app = inApp || updates ? section(t('软件')) : null;
  if (updates) {
    app.append(updates.box);
    field(app, 'autoUpdate', t('自动更新'), t('每天从 GitHub 检查一次更新，有新版本将在后台自动下载，并在重启或下次打开时安装。仅适用于安装包版本。'));
  }
  if (inApp) {
    for (const [key, title, note] of [['autostart', t('开机自动启动'), mac ? '' : t('开机后最小化至系统托盘，确保定时任务准时运行。')],
      ['closeExits', t('直接关闭窗口'), t('不保留托盘图标。运行中的任务和定时任务将继续执行。')],
      ['drops', t('桌面水滴'), t('在屏幕上显示悬浮水滴，可查看谁在运行中及剩余额度，点击即可快速发消息。')]].slice(0, mac ? 1 : 3)) {
      const row = el('div', 'preference'), copy = el('div'), right = el('div', 'choice'), sw = el('input');
      row.dataset.title = title;
      copy.append(el('strong', '', title), el('div', 'explain', note));
      sw.type = 'checkbox'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', title);
      sw.onchange = () => ask('prefs', { [key]: sw.checked });
      (appPrefs ??= {})[key] = sw;
      right.append(sw); row.append(copy, right); app.append(row);
    }
    on('prefs', p => { for (const key in appPrefs) appPrefs[key].checked = !!p[key] });
  }
  const models = section(t('模型和额度'));
  field(models, 'autoPick', t('模型选择方式'), '', { true: t('按难度自动'), false: t('用各家默认') });
  field(models, 'claudePick', t('自动模式下 Claude 档位'), '', { fixed: t('固定 Opus 中档'), auto: t('按难度') });
  field(models, 'lowQuota', t('额度提醒比例'), t('达到此比例后，额度条变黄、自动选择的档位降级，且不再自动请该 AI 协助。'));
  const roleSection = section(t('角色')), roleBox = el('div', 'role-list');
  const addRole = el('button', '', t('新建角色')), example = el('select'), undoBox = el('div');
  example.setAttribute('aria-label', t('从示例开始'));
  example.append(new Option(t('从示例开始'), ''), ...examples.map(([name], i) => new Option(name, i)));
  roleSection.tabIndex = -1;
  roleSection.append(el('p', 'explain', t('为 AI 设定身份，说明其职责及能否修改文件。可在新建会话时选择，或在输入框左侧切换。')), roleBox, undoBox, addRole, example);
  const names = NAME;

  function aiOptions(input, current, auto = false, readOnly = false) {
    input.replaceChildren();
    if (auto) input.append(new Option(t('自动'), 'auto'));
    for (const p of PROVIDERS) {
      const name = names[p];
      if (!shown().includes(p) && p !== current) continue;
      const blocked = (auto || readOnly) && !canRead(p);
      const suffix = blocked ? t('（不支持只读）') : shown().includes(p) ? '' : t('（未安装）');
      const option = new Option(name + suffix, p);
      option.disabled = blocked;
      input.append(option);
    }
    input.value = current;
  }
  const cards = new Map();
  function makeCard(key) {
    const custom = !Object.hasOwn(roles, key), box = el('details', 'role'), summary = el('summary');
    box.append(summary);
    roleBox.append(box);
    function control(label, tag = 'select') {
      const row = el('label', 'setting preference', label), input = el(tag);
      row.append(input); box.append(row);
      return input;
    }
    function update(change) {
      save(custom ? { customChange: { id: key, change } } : { roleChange: { key, change } });
    }
    const name = custom && control(t('名称'), 'input'), warning = el('div', 'bad');
    if (name) {
      let edited = false;
      warning.setAttribute('role', 'alert');
      box.append(warning);
      name.oninput = () => {
        edited = true;
        warning.textContent = roleError(name.value, settings.customRoles, key);
        name.setAttribute('aria-invalid', String(!!warning.textContent));
      };
      name.onblur = () => {
        const old = roleConfig(key)?.name;
        if (edited && old && !roleError(name.value, settings.customRoles, key) && name.value.trim() !== old) update({ name: name.value.trim() });
        edited = false;
        name.value = roleConfig(key)?.name || '';
        warning.textContent = '';
        name.removeAttribute('aria-invalid');
      };
    }
    const prompt = control(t('说明（最多 2000 字）'), 'textarea'), ai = control('AI'), model = control(t('模型')), effort = control(t('思考强度'));
    const read = control(t('只读'), 'input');
    ai.onchange = () => update({ provider: ai.value, model: '', effort: '' });
    model.onchange = () => update({ model: model.value, effort: '' });
    effort.onchange = () => update({ effort: effort.value });
    prompt.rows = 4; prompt.maxLength = 2000;
    let dirty = false;
    prompt.oninput = () => { dirty = true };
    prompt.onblur = () => {
      if (dirty && roleConfig(key) && prompt.value !== roleConfig(key).prompt) update({ prompt: prompt.value });
      dirty = false;
      prompt.value = roleConfig(key)?.prompt || '';
    };
    read.type = 'checkbox'; read.setAttribute('role', 'switch');
    read.onchange = () => update({ readOnly: read.checked });
    const reset = el('button', '', custom ? t('删除') : t('恢复默认'));
    reset.onclick = () => {
      if (!custom) return update(original.roles[key]);
      const undo = el('button', '', t('撤销')), line = el('div', 'role-undo'), previous = roleConfig(key);
      line.append(el('span', '', t('已删除 {0}', previous.name) + ' · '), undo);
      undoBox.append(line);
      const removal = { id: key, remove: true };
      save({ customChange: removal });
      undo.onclick = () => { line.remove(); save({ customChange: { id: key, undo: previous, removal } }) };
      setTimeout(() => line.remove(), 8000);
      undo.focus();
    };
    box.append(reset);
    function draw() {
      const r = roleConfig(key), title = r.name || roles[key], models = providers().find(p => p.id === r.provider)?.models || [];
      if (name && document.activeElement !== name) name.value = title;
      summary.textContent = [title, names[r.provider] || r.provider || t('任意 AI'), r.readOnly && t('只读')].filter(Boolean).join(' · ');
      reset.hidden = !custom && !modified(r, original.roles[key]);
      reset.setAttribute('aria-label', title + reset.textContent);
      aiOptions(ai, r.provider, false, r.readOnly || key === 'advise' || key === 'review');
      ai.prepend(new Option(t('不指定'), ''));
      ai.value = r.provider;
      model.disabled = !r.provider;
      model.replaceChildren(new Option(t('默认模型'), ''));
      for (const m of models) model.append(new Option(m.name || m.id, m.id));
      if (r.model && !models.some(m => m.id === r.model)) model.append(new Option(r.model, r.model));
      model.value = r.model;
      const list = models.find(m => m.id === r.model)?.efforts || [];
      effort.replaceChildren(new Option(t('默认思考强度'), ''));
      for (const v of list) effort.append(new Option(v, v));
      effort.value = list.includes(r.effort) ? r.effort : '';
      effort.disabled = !list.length;
      read.disabled = key === 'review' || key === 'advise' || (!!r.provider && !canRead(r.provider) && !r.readOnly);
      read.checked = r.readOnly || key === 'advise';
      if (document.activeElement !== prompt && prompt.value !== r.prompt) prompt.value = r.prompt;
    }
    return { box, name, draw };
  }
  editors.push(() => {
    for (const [key, card] of cards) if (!roleConfig(key)) {
      card.box.remove(); cards.delete(key);
    }
    for (const key of Object.keys(roleTitles())) {
      if (!cards.has(key)) cards.set(key, makeCard(key));
      cards.get(key).draw();
    }
    addRole.disabled = example.disabled = cards.size >= 34;
    addRole.textContent = addRole.disabled ? t('最多创建 30 个角色') : t('新建角色');
  });
  function createRole([title, prompt] = []) {
    const add = newRole(settings.customRoles, title, prompt);
    save({ customChange: { id: add.id, add } });
    const card = cards.get(add.id);
    if (!card) return;
    card.box.open = true;
    card.name.focus(); card.name.select();
  }
  addRole.onclick = () => createRole();
  example.onchange = () => { if (example.value) createRole(examples[example.value]); example.value = '' };
  const agents = section(t('添加 AI'));
  agents.tabIndex = -1;
  const panel = agentPanel({ api, el, agents, recheck });
  function localPanel(ui, title) {
    const box = section(title);
    ui.panel(box, available => {
      box.dataset.unavailable = available ? '' : '1';
      filter();
    });
  }
  if (hosts) localPanel(hosts, t('其他机器'));
  if (devices) localPanel(devices, t('允许其他设备连接'));
  const team = section(t('协作'));
  field(team, 'autoReview', t('修改文件自动请其他 AI 复核'));
  const reviewer = field(team, 'reviewer', t('复核 AI'), t('自动模式下将选其他 AI 复核本轮。'), { auto: t('自动'), ...Object.fromEntries(BUILTINS.map(id => [id, names[id]])) });
  editors.push(() => aiOptions(reviewer, settings.reviewer, true));
  field(team, 'delegate', t('允许 AI 向其他 AI 求助'));
  $('auto-review').onchange = () => save('autoReview', $('auto-review').checked);
  const undo = section(t('改动和撤回'));
  undo.append(el('p', 'preference', t('AI 修改文件和运行命令不会提前询问；每轮前后会自动备份，支持撤回文件改动。.gitignore 排除的文件、文件夹外的改动及联网操作无法撤回；文件夹过大无法备份时会提示。')));
  field(advanced(undo), 'snapshotDays', t('撤回记录保留天数'));
  const backups = el('div', 'preference'), backupInfo = el('div'), backupActions = el('div');
  const backupNow = el('button', '', t('立即备份')), backupFolder = el('button', '', t('打开备份文件夹'));
  backupActions.append(backupNow, backupFolder);
  backups.append(backupInfo, backupActions);
  const backupList = el('div'), restoreStatus = el('p', 'explain');
  restoreStatus.setAttribute('role', 'status');
  undo.append(backups, restoreStatus, backupList);
  function drawBackups(data) {
    backupList.replaceChildren();
    restoreStatus.textContent = data.pending ? t('请从系统托盘全部退出 GluB，重新打开后即可恢复。') :
      data.restoreError ? t('上次恢复失败：{0}', ts(data.restoreError)) : '';
    if (data.pending) {
      const undoRestore = el('button', '', t('取消恢复'));
      undoRestore.onclick = () => backup('/cancel');
      backupList.append(undoRestore);
    }
    for (const item of data.files) {
      const row = el('div', 'preference'), restore = el('button', '', t('恢复此备份'));
      const time = new Date(item.at).toLocaleString(lang);
      const kind = item.upgrade ? t('升级前备份') : t('日常备份');
      row.append(el('div', '', t('{0} · {1} · {2} MB', kind, time, (item.size / 1048576).toFixed(2))), restore);
      restore.disabled = data.pending;
      restore.onclick = () => {
        const dialog = el('dialog'), form = el('form'), cancel = el('button', '', t('取消')), ok = el('button', '', t('确定恢复'));
        form.method = 'dialog';
        cancel.autofocus = true;
        ok.value = 'restore';
        form.append(cancel, ok);
        dialog.append(el('p', '', t('恢复到 {0}？全部退出 GluB 并重新打开后生效，索引、设置和草稿将还原至该时间点。各 AI 的原始会话文件不受影响，之后会重新加载。', time)),
          el('p', '', t('仅可恢复此备份中保存的设置以及当前浏览器当时留存的草稿。')), form);
        dialog.onclose = () => {
          dialog.remove();
          if (dialog.returnValue === 'restore') backup('/restore', { file: item.file });
        };
        document.body.append(dialog);
        dialog.showModal();
      };
      backupList.append(row);
    }
  }
  async function backup(action = '', body = {}) {
    if (backupNow.disabled) return;
    backupNow.disabled = backupFolder.disabled = true;
    try {
      const data = await api('/api/backup' + action, body, 'POST');
      if (data.folder) {
        if (inApp) ask('reveal', { path: data.folder });
        else backupInfo.textContent = t('在资源管理器地址栏粘贴这个路径：') + data.folder;
      } else {
        drawBackups(data);
        backupInfo.textContent = data.count ? t('上次备份 {0} · 共 {1} 份 · {2} MB', new Date(data.at).toLocaleString(lang), data.count, (data.bytes / 1048576).toFixed(2)) : t('暂无备份');
      }
    } catch (e) { backupInfo.textContent = ts(e.message) }
    finally { backupNow.disabled = backupFolder.disabled = false; filter() }
  }
  backupNow.onclick = () => backup('/now');
  backupFolder.onclick = () => backup('/folder');
  all.onclick = () => $('reset-settings').showModal();
  $('reset-ok').onclick = () => { try { localStorage.removeItem('fontSize') } catch { } return save(Object.fromEntries(Object.keys(original).filter(key => key !== 'sidebar').map(key => [key, null]))) };
  all.disabled = true;
  function accept(data) {
    original = data.defaults || original;
    all.disabled = !original.style;
    saved = data.settings;
    syncLanguage();
  }
  function syncLanguage() {
    try {
      if (pending.length || !saved.language) return;
      const code = saved.language;
      if (needsReload(code, pageLanguage, localStorage, sessionStorage)) relang();
    } catch {}
  }

  // 按顺序保存，尚未写完的改动始终叠在最近一次成功的结果上。
  let saved = { ...settings }, pending = [], revision = 0;
  function apply() {
    Object.assign(settings, preview(saved, pending, original));
    try { settings.fontSize = localStorage.fontSize || 'normal' } catch { }
    settings.roles = { ...original.roles, ...settings.roles };
    for (const key of ['style', 'fontSize', 'density']) {
      root[key] = key === 'style' ? styleNow(settings.style) : settings[key];
      try { localStorage[key] = settings[key] } catch { }
    }
    if (!page.hidden) draw();
    changed();
  }
  // 设置页没开着就不画，打开时再画
  function draw() {
    for (const draw of editors) draw();
    $('auto-review').checked = !!settings.autoReview;
    for (const draw of controls) draw();
    filter();
  }
  light?.addEventListener('change', () => { root.style = styleNow(settings.style) });
  async function reload() {
    const version = ++revision;
    try {
      const data = await api('/api/settings');
      if (version !== revision || pending.length || !data.settings) return;
      accept(data);
      apply();
    } catch { error.hidden = false; error.textContent = t('加载设置失败，暂按默认配置运行。') }
  }
  async function writeChange(action) {
      let patch = action;
      if (action.sidebarChange || action.roleChange || action.customChange) {
        const latest = await api('/api/settings');
        if (!latest.settings?.roles) throw new Error();
        accept(latest);
        if (action.customChange?.remove) action.customChange.previous = saved.customRoles.find(r => r.id === action.customChange.id && !r.off);
        patch = action.sidebarChange ? { sidebar: action.sidebarChange(saved.sidebar) } : patch.customChange ? mergeCustom(saved.customRoles, patch.customChange) : mergeRole(saved.roles, patch.roleChange);
      }
      const data = await api('/api/settings', patch, 'PATCH');
      if (!data.settings) throw new Error();
      accept(data);
  }
  async function save(key, value) {
    if (key === 'fontSize') { try { localStorage.fontSize = value || 'normal' } catch { } return apply() } // 每台设备各记各的，不进共用设置
    ++revision;
    pending.push(typeof key === 'string' ? { [key]: value } : key);
    apply();
    if (pending.length > 1) return;
    error.hidden = true;
    while (pending.length) {
      try {
        const action = pending[0];
        // 两个窗口可能同时读到旧值。取最新值和写回要放在同一把锁里。
        if (navigator.locks && (action.sidebarChange || action.roleChange || action.customChange)) {
          await navigator.locks.request('ai-hub-role-settings', () => writeChange(action));
        } else await writeChange(action);
      } catch {
        error.hidden = false;
        pending[0].failed?.();
        error.textContent = t('保存失败，已恢复原值。');
      }
      pending.shift();
      apply();
    }
    syncLanguage();
    reload();
  }

  const health = section(t('检测')), retry = el('button', '', t('重新检查')), results = el('div');
  health.tabIndex = -1;
  const status = el('div', 'preference');
  status.append(results, retry);
  health.append(status);
  content.append(all);
  const states = { ok: t('正常'), warn: t('提醒'), bad: t('有问题') };
  async function check(fresh = false) {
    if (retry.disabled) return;
    retry.disabled = true;
    results.textContent = t('正在检查…');
    try {
      const { items } = await api('/api/health' + (fresh ? '?fresh=1' : ''));
      if (fresh) recheck();
      const skipped = optionalInstalls(items, BUILTINS);
      const count = items.filter(i => i.state === 'bad' && !skipped.has(i)).length;
      $('health-link').hidden = !count;
      $('health-link').textContent = t('检测 {0} 项', count);
      results.replaceChildren();
      const list = el('details');
      if (items.every(i => i.state === 'ok')) {
        list.append(el('summary', '', t('{0} 项都正常', items.length)));
        results.append(list);
      }
      for (const i of items) {
        const row = el('div', 'health-row');
        if (skipped.has(i)) row.style.color = 'var(--mu)';
        row.append(el('strong', i.state === 'bad' && !skipped.has(i) ? 'bad' : '', [i.name, i.version, skipped.has(i) ? t('未安装（可选）') : states[i.state]].filter(Boolean).join(' · ')));
        if (i.message && !skipped.has(i)) row.append(el('div', '', ts(i.message)));
        if (i.fix) row.append(el('code', '', i.fix));
        (list.isConnected ? list : results).append(row);
      }
    } catch { results.textContent = t('检测失败，请稍后重试。') }
    finally { retry.disabled = false; filter() }
  }
  retry.onclick = () => check(true);
  function open(target) {
    if (show() === false) return;
    phoneRequest();
    if (!pending.length) error.hidden = true;
    page.hidden = false;
    if (target === health || target === agents || target === roleSection) search.value = '';
    draw();
    $('settings-btn').setAttribute('aria-current', 'true');
    document.title = t('设置 · GluB');
    page.scrollTop = 0;
    target.focus({ preventScroll: true });
    panel.refresh();
    backup();
    if (target === health || target === agents || target === roleSection) target.scrollIntoView({ block: 'start' });
  }
  $('settings-btn').onclick = () => open(page);
  $('health-link').onclick = () => open(health);
  new ResizeObserver(highlight).observe(content);
  apply();
  const ready = Promise.all([reload(), check()]);
  setInterval(check, 600000);
  // 换语言前后停在同一处：按「语言」那一行的位置对齐，因为各语言的行高不一样
  const row = () => $('name-language').closest('.preference'), folds = () => [...page.querySelectorAll('.advanced,.role')];
  const place = () => ({ top: row().getBoundingClientRect().top, open: folds().map(d => d.open), focus: row().contains(document.activeElement) });
  async function restore(at) {
    await ready;
    open(page);
    folds().forEach((d, i) => { d.open = !!at.open?.[i] });
    page.scrollTop += row().getBoundingClientRect().top - at.top;
    if (at.focus) row().querySelector('select').focus({ preventScroll: true });
  }
  return { place, restore, openRoles: () => open(roleSection), openAgents: () => open(agents), refreshAgents: panel.refresh, reload, save, open: () => open(page), optionsChanged: () => editors.forEach(draw => draw()) };
}
