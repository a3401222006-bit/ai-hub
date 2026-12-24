const styles = {
  'claude-dark': 'Claude 深色', 'claude-light': 'Claude 浅色', kanagawa: '神奈川',
  catppuccin: '猫布奇诺', 'rose-pine': '玫瑰松', tokyonight: '东京夜',
  terminal: '终端', rack: '机架', chart: '夜图', day: '白昼'
};
const root = document.documentElement.dataset;
export const settings = {
  style: Object.hasOwn(styles, root.style) ? root.style : 'claude-dark',
  fontSize: root.fontSize || 'normal', density: root.density || 'comfy',
  sendKey: 'enter', busyMode: 'steer', autoPick: false, // 没读到设置前不自动选：自动选会把话发给 Jev
  lowQuota: 70, snapshotDays: 30
};

export function initSettings(api, $, el, changed, show) {
  const page = $('settings'), error = el('div', 'alert'), controls = new Map();
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const back = el('button', 'mob-back', '会话'), head = el('div', 'flow-head');
  back.onclick = () => document.body.classList.remove('reading');
  head.append(back, el('h1', '', '设置'));
  page.append(head, error);
  function section(title) {
    const box = el('section');
    box.append(el('h2', '', title));
    page.append(box);
    return box;
  }
  function field(box, key, title, choices) {
    const label = el('label', 'setting', title);
    const input = el(choices ? 'select' : 'input');
    if (choices) {
      for (const [value, name] of Object.entries(choices)) input.append(new Option(name, value));
    } else {
      input.type = 'number';
      [input.min, input.max] = key === 'lowQuota' ? [50, 95] : [0, 365];
      input.required = true;
    }
    input.onchange = () => {
      if (!input.checkValidity()) {
        input.reportValidity();
        input.value = settings[key];
        return;
      }
      const value = ['autoPick', 'autoReview'].includes(key) ? input.value === 'true' : choices ? input.value : input.valueAsNumber;
      save(key, value);
    };
    controls.set(key, input);
    label.append(input);
    box.append(label);
  }
  const look = section('外观'), grid = el('div', 'styles');
  look.append(grid);
  for (const [value, name] of Object.entries(styles)) {
    const label = el('label'), radio = el('input'), mini = el('span', 'mini');
    radio.type = 'radio'; radio.name = 'style'; radio.value = value;
    radio.onchange = () => save('style', value);
    mini.dataset.style = value;
    mini.setAttribute('aria-hidden', 'true');
    mini.append(el('b', '', 'Aa'), el('i'), el('i'), el('i'));
    label.append(radio, mini, name);
    grid.append(label);
  }
  field(look, 'fontSize', '字号', { small: '小', normal: '标准', large: '大', xlarge: '特大' });
  field(look, 'density', '疏密', { comfy: '宽松', compact: '紧凑' });
  const chat = section('聊天');
  field(chat, 'sendKey', '发送键', { enter: 'Enter', 'ctrl-enter': 'Ctrl / ⌘ + Enter' });
  field(chat, 'busyMode', '忙时发送', { steer: '插话', queue: '排队', interrupt: '打断' });
  field(chat, 'autoPick', '默认自动选模型和强度', { true: '开', false: '关' });
  chat.append(el('p', 'note', '自动选择时，会把这句话发给 Jev 判断难度，Jev 连不上时改由 GPT 判断，多等几秒。里面的密码和密钥会先遮掉。'));
  const team = section('协作');
  field(team, 'autoReview', '自动复核', { false: '关', true: '开' });
  field(team, 'reviewer', '谁来复核', { auto: '自动', claude: 'Claude', codex: 'GPT', antigravity: 'Gemini' });
  team.append(el('p', 'note', '做完改了文件，就请另一家看这一轮。会发给它你的原话、最后的回答和改动，密钥会先遮住。'));
  $('auto-review').onchange = () => save('autoReview', $('auto-review').checked);
  const limits = section('额度和快照');
  field(limits, 'lowQuota', '用到多少提醒（50–95%）');
  field(limits, 'snapshotDays', '快照保留天数（0 表示一直留）');
  limits.append(el('p', 'note', '快照过期后，这一轮就不能撤回了。'));

  // 按顺序保存，尚未写完的改动始终叠在最近一次成功的结果上。
  let saved = { ...settings }, pending = [], revision = 0;
  function apply() {
    Object.assign(settings, saved, ...pending);
    $('auto-review').checked = !!settings.autoReview;
    for (const key of ['style', 'fontSize', 'density']) {
      root[key] = settings[key];
      try { localStorage[key] = settings[key] } catch { }
    }
    for (const radio of grid.querySelectorAll('input')) radio.checked = radio.value === settings.style;
    for (const [key, input] of controls) {
      if (input.value !== String(settings[key])) input.value = settings[key];
    }
    changed();
  }
  async function reload() {
    const version = ++revision;
    try {
      const data = await api('/api/settings');
      if (version !== revision || pending.length || !data.settings) return;
      saved = data.settings;
      apply();
    } catch { error.hidden = false; error.textContent = '没读到设置，先按默认的来。' }
  }
  async function save(key, value) {
    ++revision;
    pending.push({ [key]: value });
    apply();
    if (pending.length > 1) return;
    error.hidden = true;
    while (pending.length) {
      try {
        const data = await api('/api/settings', pending[0]);
        if (!data.settings) throw new Error();
        saved = data.settings;
      } catch {
        error.hidden = false;
        error.textContent = '没保存成功，已恢复原值。';
      }
      pending.shift();
      apply();
    }
    reload();
  }

  const health = section('自检'), retry = el('button', '', '重新检查'), results = el('div');
  health.tabIndex = -1;
  health.append(retry, results);
  const states = { ok: '正常', warn: '提醒', bad: '有问题' };
  async function check(fresh = false) {
    if (retry.disabled) return;
    retry.disabled = true;
    results.textContent = '正在检查…';
    try {
      const { items } = await api('/api/health' + (fresh ? '?fresh=1' : ''));
      const count = items.filter(i => i.state === 'bad').length;
      $('health-link').hidden = !count;
      $('health-link').textContent = '自检发现 ' + count + ' 项问题，查看';
      results.replaceChildren();
      for (const i of items) {
        const row = el('div', 'health-row');
        row.append(el('strong', i.state === 'bad' ? 'bad' : '', [i.name, i.version, states[i.state]].filter(Boolean).join(' · ')));
        if (i.message) row.append(el('div', '', i.message));
        if (i.fix) row.append(el('code', '', i.fix));
        results.append(row);
      }
    } catch { results.textContent = '没查成，请稍后重试。' }
    finally { retry.disabled = false }
  }
  retry.onclick = () => check(true);
  function open(target) {
    show();
    if (!pending.length) error.hidden = true;
    page.hidden = false;
    $('settings-btn').setAttribute('aria-current', 'true');
    document.title = '设置 · AI 总管';
    page.scrollTop = 0;
    target.focus({ preventScroll: true });
    if (target === health) health.scrollIntoView({ block: 'start' });
  }
  $('settings-btn').onclick = () => open(page);
  $('health-link').onclick = () => open(health);
  apply();
  reload();
  check();
  setInterval(check, 600000);
  return reload;
}
