import { t, LANGS, lang, ts, pageLanguage } from './i18n.js';
import { relang } from './relang.js';
import { NAME, BUILTINS, PROVIDERS, canRead } from './roster.js';
import { agentPanel } from './agents.js';
export const styles = {
  auto: t('跟随系统'), 'claude-dark': t('深色'), 'claude-light': t('浅色'), kanagawa: t('神奈川'),
  catppuccin: t('猫布奇诺'), 'rose-pine': t('玫瑰松'), tokyonight: t('东京夜'),
  terminal: t('终端'), rack: t('机架'), chart: t('夜图'), nord: t('北境'), gruvbox: t('暖木'),
  day: t('白昼'), dawn: t('晨曦'), latte: t('拿铁'), celadon: t('青瓷')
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
  if (!name) return t('请写个名字。');
  if ([...name].length > 12) return t('名字最多 12 个字。');
  if (/[\r\n【】:：·/@]/.test(value)) return t('名字里不能有换行、{0}。', '【】:：·/@');
  if (reserved.includes(name) ||
      list.some(r => r.id !== id && !r.off && r.name.toLowerCase() === name.toLowerCase())) return t('这个名字已经有人用了。');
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
    steer: t('直接加进它正在做的这一轮。Gemini 不支持，会改成排队。'),
    queue: t('等它做完这一轮再发。'),
    interrupt: t('停下现在这一轮，马上做新的。')
  }[value];
  if (key === 'sendKey') return value === 'enter' ? t('Shift + Enter 换行。') : t('Enter 换行。');
  if (key === 'snapshotDays') return value ? t('过期后，这一轮就不能撤回了。0 表示一直留。') : t('一直留，直到你改保留天数。');
  if (key === 'claudePick') return value === 'auto' ? t('简单的给 Sonnet，难的给 Opus。') : t('每一句都用 Opus 中档，不看难度。单独选了模型的那句除外。');
  if (key === 'autoPick') return value ? t('会把这句话发给 Jev 判断难度，密码和密钥会先遮掉。Jev 连不上时会请 GPT 判断。') : t('用各家默认的模型和强度。');
  if (key === 'delegate') return value ? t('会多用一点额度，被请的 AI 只能看，不能改。') : t('AI 不会自己找别家帮忙。');
  if (key === 'autoReview') return value ? t('会把你的原话、最后的回答和改动发给另一家，密钥会先遮住。') : t('改完文件后不会自动发给别家看。');
  return '';
}

export function visibleRole(role, members) {
  return !role?.provider || members.includes(role.provider) ? role : { ...role, provider: members[0], model: '', effort: '' };
}
export function optionalInstalls(items, ids) {
  const ai = items.filter(i => ids.includes(i.id));
  return new Set(ai.some(i => i.state === 'ok') ? ai.filter(i => i.state === 'bad' && !i.version) : []);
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
  search.placeholder = t('找设置');
  search.setAttribute('aria-label', t('找设置'));
  nav.setAttribute('aria-label', t('设置分类'));
  const find = el('div', 'pref-find'); find.append(search);
  const empty = el('div', '', t('没有找到')), all = el('button', '', t('全部恢复默认'));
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
  field(look, 'language', t('语言'), t('只换界面文字，不影响对话内容'), { auto: t('跟随系统'), ...Object.fromEntries(LANGS.map(x => [x.code, x.name])) });
  field(look, 'style', t('风格'), '', styles);
  field(look, 'fontSize', t('字号'), t('只管这台设备，电脑和手机各调各的。'), { small: t('小'), normal: t('标准'), large: t('大'), xlarge: t('特大') });
  field(look, 'density', t('间距'), '', { comfy: t('宽松'), compact: t('紧凑') });
  const chat = section(t('聊天'));
  field(chat, 'defaultPermission', t('新会话默认权限'), '', { read: t('只读'), ask: t('改前先问'), full: t('全放行') });
  field(chat, 'sendKey', t('按哪个键发送'), '', { enter: 'Enter', 'ctrl-enter': 'Ctrl / ⌘ + Enter' });
  field(chat, 'busyMode', t('AI 忙时再发一句'), '', { steer: t('插话'), queue: t('排队'), interrupt: t('打断') });
  field(chat, 'decisionHint', t('定完事提醒我记成决定'), t('同题对比选好、回答完 AI 提问后，在输入框上面问你要不要记下来。'));
  field(chat, 'suggest', t('猜我下一句想说什么'), t('Claude 和 GPT 答完后，在空的输入框里显示，按 Tab 填入。每轮会多花一点它自己的额度。'));
  field(chat, 'desktopSync', t('新会话也放进各家桌面端'), t('在这里新建的会话，Claude、ChatGPT、Gemini 自己的桌面应用里也能看到。Gemini 桌面端开着时，要重开它才会出现。'));
  const notifications = section(t('通知'));
  const toggle = field(notifications, 'notify', t('做完、出错、等我决定时通知我'), t('没在看这条会话时，弹出通知。'));
  const trial = el('button', '', t('试试浏览器通知')), message = el('div', 'bad');
  message.setAttribute('role', 'alert');
  toggle.parentElement.append(trial, message);
  async function notify(test) {
    const on = toggle.checked;
    toggle.disabled = trial.disabled = true;
    message.textContent = '';
    try {
      if ((test || on) && (!window.Notification || (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted')))
        return message.textContent = t('浏览器没允许通知，请在网站设置里打开通知权限。');
      if (test) {
        const n = new Notification(t('AI 总管'), { body: t('收到这条通知就可以了。') });
        n.onerror = () => { message.textContent = t('没能打开通知，请再试一次。') };
      } else await save('notify', on);
    } catch { message.textContent = t('没能打开通知，请再试一次。') }
    finally {
      toggle.disabled = trial.disabled = false;
      toggle.checked = !!settings.notify;
    }
  }
  trial.onclick = () => notify(true);
  toggle.onchange = () => notify(false);
  const phone = field(notifications, 'bark', t('手机通知（Bark）'), t('先在手机装 Bark，把它给你的地址粘进来。'));
  const help = phone.parentElement.parentElement.querySelector('.explain');
  const address = el('input'), state = el('span'), store = el('button', '', t('保存地址'));
  address.type = 'password';
  address.autocomplete = 'off';
  address.placeholder = t('粘贴 Bark 地址或密钥');
  address.setAttribute('aria-label', address.placeholder);
  const replace = el('button', '', t('换一个')), remove = el('button', '', t('删掉'));
  const test = el('button', '', t('发一条试试')), result = el('div', 'explain');
  result.setAttribute('role', 'status');
  phone.parentElement.append(state, replace, remove, address, store, test, result);
  let info = {}, editing = false, busy = false, phoneVersion = 0;
  function drawPhone() {
    const { ready, tail, last } = info;
    phone.disabled = busy || !ready;
    help.textContent = ready ? t('手机上只显示你自己起的标题；没起过的只写项目名。') : t('先在手机装 Bark，把它给你的地址粘进来。');
    state.textContent = ready && !editing ? t('已设好 ····{0}', tail) : '';
    replace.hidden = remove.hidden = test.hidden = !ready;
    replace.textContent = editing ? t('取消') : t('换一个');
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
        if (action === 'save' && !key) throw new Error(t('先粘贴 Bark 地址。'));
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
      result.textContent = e.message || t('没连上总管，请稍后再试。');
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
  field(notifications, 'barkWhen', t('什么时候推'), t('两分钟没操作就算离开。'), { away: t('离开时'), always: t('随时') });
  field(notifications, 'barkEvents', t('推哪些'), '', { all: t('全部'), wait: t('等我处理和没做成') });
  field(notifications, 'quietFrom', t('安静时段开始'), t('按电脑时间算，可以跨零点。留空就关闭。'));
  field(notifications, 'quietTo', t('安静时段结束'), t('等你处理的事会合成一条发来。'));
  drawPhone();
  const keys = el('button', '', t('快捷键'));
  keys.onclick = () => {
    const list = $('key-list');
    list.replaceChildren();
    for (const [action, key] of [[t('发送'), settings.sendKey === 'enter' ? 'Enter' : 'Ctrl / ⌘ + Enter'],
      [t('换行'), settings.sendKey === 'enter' ? 'Shift + Enter' : 'Enter'], [t('找会话、调命令、派活'), 'Ctrl / ⌘ + K'],
      [t('新会话'), 'Ctrl / ⌘ + Shift + O'], [t('切换会话'), 'Alt + ↑ / ↓'], [t('换谁来答'), 'Alt + 1 / 2 / 3'], [t('收放左栏'), 'Ctrl / ⌘ + B'], [t('停止当前任务（输入框为空时）'), 'Esc']]) {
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
    field(app, 'autoUpdate', t('自动更新'), t('每天去 GitHub 查一次，有新版先在后台下好，等你重启或下次打开时换上。只对下载包有效。'));
  }
  if (inApp) {
    for (const [key, title, note] of [['autostart', t('开机时自动开'), mac ? '' : t('开机后先藏在右下角托盘里，定时任务就不会漏跑。')],
      ['closeExits', t('点关闭就关掉窗口'), t('不留托盘图标。正在干的活和定时任务照常跑。')],
      ['drops', t('桌面水滴'), t('屏幕上放几颗小球，看得到谁在干活、额度剩多少，点一下能直接说一句。')]].slice(0, mac ? 1 : 3)) {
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
  field(models, 'autoPick', t('新的一句怎么选模型'), '', { true: t('按难度自动'), false: t('用各家默认') });
  field(models, 'claudePick', t('自动选时，Claude 用哪一档'), '', { fixed: t('固定 Opus 中'), auto: t('按难度') });
  field(models, 'lowQuota', t('额度用到多少提醒'), t('到这条线，额度条变黄，自动选的档降一档，也不再自动请这一家帮忙。'));
  const roleSection = section(t('角色')), roleBox = el('div', 'role-list');
  const addRole = el('button', '', t('新建角色')), example = el('select'), undoBox = el('div');
  example.setAttribute('aria-label', t('从例子开始'));
  example.append(new Option(t('从例子开始'), ''), ...examples.map(([name], i) => new Option(name, i)));
  roleSection.tabIndex = -1;
  roleSection.append(el('p', 'explain', t('给 AI 一个身份：写清它负责什么、能不能改文件。开新会话时选它，或在输入框左边换。')), roleBox, undoBox, addRole, example);
  const names = NAME;

  function aiOptions(input, current, auto = false, readOnly = false) {
    input.replaceChildren();
    if (auto) input.append(new Option(t('自动'), 'auto'));
    for (const p of PROVIDERS) {
      const name = names[p];
      if (!shown().includes(p) && p !== current) continue;
      const blocked = (auto || readOnly) && !canRead(p);
      const suffix = blocked ? t('（不支持只读）') : shown().includes(p) ? '' : t('（没装）');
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
    const name = custom && control(t('名字'), 'input'), warning = el('div', 'bad');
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
    const prompt = control(t('说明（最多 2000 字）'), 'textarea'), ai = control('AI'), model = control(t('模型')), effort = control(t('强度'));
    const read = control(t('只看不改'), 'input');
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
      summary.textContent = [title, names[r.provider] || r.provider || t('谁来答都行'), r.readOnly && t('只读')].filter(Boolean).join(' · ');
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
      effort.replaceChildren(new Option(t('默认强度'), ''));
      for (const v of list) effort.append(new Option(v, v));
      effort.value = list.includes(r.effort) ? r.effort : '';
      effort.disabled = !list.length;
      read.disabled = key === 'review' || (!!r.provider && !canRead(r.provider) && !r.readOnly);
      read.checked = r.readOnly;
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
    addRole.textContent = addRole.disabled ? t('最多建 30 个角色') : t('新建角色');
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
  const agents = section(t('加一家 AI'));
  agents.tabIndex = -1;
  const panel = agentPanel({ api, el, agents, recheck });
  function localPanel(ui, title) {
    const box = section(title);
    ui.panel(box, available => {
      box.dataset.unavailable = available ? '' : '1';
      filter();
    });
  }
  if (hosts) localPanel(hosts, t('别的机器'));
  if (devices) localPanel(devices, t('允许别的设备连进来'));
  const team = section(t('协作'));
  field(team, 'autoReview', t('改了文件自动请别家复核'));
  const reviewer = field(team, 'reviewer', t('谁来复核'), t('自动时会选另一家来看这一轮。'), { auto: t('自动'), ...Object.fromEntries(BUILTINS.map(id => [id, names[id]])) });
  editors.push(() => aiOptions(reviewer, settings.reviewer, true));
  field(team, 'delegate', t('让 AI 自己找别家帮忙'));
  $('auto-review').onchange = () => save('autoReview', $('auto-review').checked);
  const undo = section(t('改动和撤回'));
  undo.append(el('p', 'preference', t('AI 改文件、跑命令不会问你；每轮前后自动存一份，文件改动可以撤回。.gitignore 里排除的文件、文件夹以外的改动和联网操作撤不回；文件夹太大存不了时会提示。')));
  field(advanced(undo), 'snapshotDays', t('撤回能保留几天'));
  const backups = el('div', 'preference'), backupInfo = el('div'), backupActions = el('div');
  const backupNow = el('button', '', t('现在备份一份')), backupFolder = el('button', '', t('打开备份文件夹'));
  backupActions.append(backupNow, backupFolder);
  backups.append(backupInfo, backupActions);
  const backupList = el('div'), restoreStatus = el('p', 'explain');
  restoreStatus.setAttribute('role', 'status');
  undo.append(backups, restoreStatus, backupList);
  function drawBackups(data) {
    backupList.replaceChildren();
    restoreStatus.textContent = data.pending ? t('请从托盘全部退出总管，再打开就会恢复。') :
      data.restoreError ? t('上次恢复失败：{0}', ts(data.restoreError)) : '';
    if (data.pending) {
      const undoRestore = el('button', '', t('取消恢复'));
      undoRestore.onclick = () => backup('/cancel');
      backupList.append(undoRestore);
    }
    for (const item of data.files) {
      const row = el('div', 'preference'), restore = el('button', '', t('恢复到这一份'));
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
        dialog.append(el('p', '', t('恢复到 {0}？全部退出总管再打开后生效，索引、设置和草稿会回到当时。AI 自己的原始会话文件不受影响，之后会重新读进来。', time)),
          el('p', '', t('只有这份备份里保存的设置和本浏览器当时留存的草稿能恢复。')), form);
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
        backupInfo.textContent = data.count ? t('上次备份 {0} · 共 {1} 份 · {2} MB', new Date(data.at).toLocaleString(lang), data.count, (data.bytes / 1048576).toFixed(2)) : t('还没备份过');
      }
    } catch (e) { backupInfo.textContent = ts(e.message) }
    finally { backupNow.disabled = backupFolder.disabled = false; filter() }
  }
  backupNow.onclick = () => backup('/now');
  backupFolder.onclick = () => backup('/folder');
  all.onclick = () => $('reset-settings').showModal();
  $('reset-ok').onclick = () => save(Object.fromEntries(Object.keys(original).filter(key => key !== 'sidebar').map(key => [key, null])));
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
    for (const draw of editors) draw();
    $('auto-review').checked = !!settings.autoReview;
    for (const key of ['style', 'fontSize', 'density']) {
      root[key] = key === 'style' ? styleNow(settings.style) : settings[key];
      try { localStorage[key] = settings[key] } catch { }
    }
    for (const draw of controls) draw();
    filter();
    changed();
  }
  light?.addEventListener('change', () => { root.style = styleNow(settings.style) });
  async function reload() {
    const version = ++revision;
    try {
      const data = await api('/api/settings');
      if (version !== revision || pending.length || !data.settings) return;
      accept(data);
      apply();
    } catch { error.hidden = false; error.textContent = t('没读到设置，先按默认的来。') }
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
        error.textContent = t('没保存成功，已恢复原值。');
      }
      pending.shift();
      apply();
    }
    syncLanguage();
    reload();
  }

  const health = section(t('自检')), retry = el('button', '', t('重新检查')), results = el('div');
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
      $('health-link').textContent = t('自检 {0} 项', count);
      results.replaceChildren();
      const list = el('details');
      if (items.every(i => i.state === 'ok')) {
        list.append(el('summary', '', t('{0} 项都正常', items.length)));
        results.append(list);
      }
      for (const i of items) {
        const row = el('div', 'health-row');
        if (skipped.has(i)) row.style.color = 'var(--mu)';
        row.append(el('strong', i.state === 'bad' && !skipped.has(i) ? 'bad' : '', [i.name, i.version, skipped.has(i) ? t('没装，想用再装') : states[i.state]].filter(Boolean).join(' · ')));
        if (i.message && !skipped.has(i)) row.append(el('div', '', ts(i.message)));
        if (i.fix) row.append(el('code', '', i.fix));
        (list.isConnected ? list : results).append(row);
      }
    } catch { results.textContent = t('没查成，请稍后重试。') }
    finally { retry.disabled = false; filter() }
  }
  retry.onclick = () => check(true);
  function open(target) {
    if (show() === false) return;
    phoneRequest();
    if (!pending.length) error.hidden = true;
    page.hidden = false;
    if (target === health || target === agents || target === roleSection) search.value = '';
    filter();
    $('settings-btn').setAttribute('aria-current', 'true');
    document.title = t('设置 · AI 总管');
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
