import { t } from './i18n.js';
const builtins = { claude: 'Claude', codex: 'GPT', antigravity: 'Gemini' };
export const NAME = Object.assign(Object.create(null), builtins, {
  jev: 'Jev', user: t('你'), peer: t('其他会话'), system: t('系统')
});
export const BUILTINS = Object.keys(builtins);
export const PROVIDERS = [...BUILTINS];
export const TARGETS = [...PROVIDERS, 'group', 'compare'];
const reserved = new Set([...Object.keys(NAME), 'hub', 'group', 'compare', 'all', 'review']);
const agents = new Map();
export const canRead = id => BUILTINS.includes(id) || agents.get(id)?.canReadOnly === true;
export const validId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{1,23}$/.test(id) && !reserved.has(id);
const colors = ['#4fc6d6', '#ef7895', '#b5cc5a', '#c9b08a', '#8f9bd9']; // 避开自带三家、DeepSeek 的蓝和「等你定」的黄
const light = c => [.2126, .7152, .0722].reduce((sum, k, i) => sum + k * ((c[i] / 255 + .055) / 1.055) ** 2.4, 0);
// 够亮就用原色，太暗才一点点掺白；浅色主题反过来，太亮才掺黑
export function tone(color, dark = true) {
  const from = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), to = dark ? 255 : 0;
  let c = from;
  for (let k = 1; k <= 20 && (dark ? light(c) < .24 : light(c) > .12); k++) c = from.map(v => Math.round(v + (to - v) * k * .05));
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}
export function colorOf(id, color) {
  if (typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color)) return color;
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length];
}
let sheet;
export function updateRoster(list) {
  if (!Array.isArray(list)) return false;
  const next = new Map();
  for (const a of list) {
    if (!validId(a?.id)) continue;
    const name = typeof a.name === 'string' && /^[^\r\n]{1,20}$/u.test(a.name) ? a.name : a.id;
    next.set(a.id, { id: a.id, name, color: colorOf(a.id, a.color), canReadOnly: a.canReadOnly === true, ready: a.ready === true });
  }
  const saved = JSON.stringify([...next.values()]);
  if (saved === JSON.stringify([...agents.values()])) return false;
  for (const id of agents.keys()) delete NAME[id];
  agents.clear();
  const rules = [];
  for (const [id, a] of next) {
    agents.set(id, a);
    NAME[id] = a.name;
    rules.push(`.p-${id}{--who:${tone(a.color)}}
      :is([data-style=claude-light],[data-style=sakura],[data-style=cream],[data-style=celadon],[data-style=sky],[data-style=lavender]) .p-${id}{--who:${tone(a.color, false)}}`);
  }
  PROVIDERS.splice(BUILTINS.length, Infinity, ...agents.keys());
  TARGETS.splice(0, Infinity, ...PROVIDERS, 'group', 'compare');
  if (typeof document !== 'undefined' && 'adoptedStyleSheets' in document && typeof CSSStyleSheet !== 'undefined') {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    sheet.replaceSync(rules.join('\n'));
  }
  try { localStorage.setItem('hub:ai-roster', saved) } catch { }
  return true;
}
try { updateRoster(JSON.parse(localStorage.getItem('hub:ai-roster'))) } catch { }
