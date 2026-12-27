const builtins = { claude: 'Claude', codex: 'GPT', antigravity: 'Gemini' };
export const NAME = Object.assign(Object.create(null), builtins, {
  jev: 'Jev', user: '你', peer: '别的会话', system: '系统'
});
export const BUILTINS = Object.keys(builtins);
export const PROVIDERS = [...BUILTINS];
export const TARGETS = [...PROVIDERS, 'group', 'compare'];
const reserved = new Set([...Object.keys(NAME), 'hub', 'group', 'compare', 'all', 'review']);
const agents = new Map();
export const canRead = id => BUILTINS.includes(id) || agents.get(id)?.canReadOnly === true;
export const validId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{1,23}$/.test(id) && !reserved.has(id);
const colors = ['#db83cf', '#dbb54e', '#ae91ed', '#ef7895', '#59cbd6'];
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
    rules.push(`.p-${id}{--who:color-mix(in srgb,${a.color} 54%,white)}
      :is([data-style=claude-light],[data-style=day]) .p-${id}{--who:color-mix(in srgb,${a.color} 47%,black)}`);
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
