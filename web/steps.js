import { t, ts, sep } from './i18n.js';
import { tool, toolId } from './ui.js';

export const EFFORT = { off: t('关#effort'), minimal: t('最低#effort'), low: t('低#effort'), medium: t('中#effort'), high: t('高#effort'), xhigh: t('很高#effort'), max: t('最高#effort') };

// 把一串工具记录说成人话。界面上：一段过程一条胶囊，点开是时间轴。
// 用户自己打断的不算没成
// 计划交出来时总管会让它停下等人，原厂记成「没成」
export const failed = i => i.toolName !== 'ExitPlanMode' && /error|fail/i.test(i.toolStatus || '') && !/^The user doesn't want to (proceed with|take) this/.test(i.toolOutput || '');
const KINDS = [
  ['ask', /ask_gpt|ask_gemini|ask_jev|^(Agent|Task|spawn_agent|wait_agent|CollabAgentToolCall|SubAgentActivity|SubagentHandback)$/i],
  ['plan', /^(TodoWrite|Task(Create|Update|List|Output|Stop)|update_(plan|focus|steps)|EnterPlanMode|ExitPlanMode|ToolSearch|Skill)$|ccd_turn/i],
  ['browser', /browser|chrome/i],
  ['web', /web_?(search|fetch)|search_web|read_url/i],
  ['run', /bash|shell|command|exec|terminal|write_stdin/i],
  ['edit', /edit|write|patch|replace|filechange/i],
  ['read', /^(read|view|image)|read_file/i],
  ['look', /grep|glob|list|search|find/i]
];
// 直播协议和旧记录里有原始中文工具名，先归一化再分类。
const rawNames = {
  浏览器:'browser', 网页:'web_search', 搜网页:'web_search', 读网页:'read_url',
  运行命令:'exec', 改文件:'edit', 写文件:'write', 读文件:'read',
  看图片:'image', 看文件:'read', 看代码:'read', 目录:'list', 看目录:'list', 搜索:'search', 找文件:'find',
  搜索网页:'web_search', 读取网页:'read_url', 编辑文件:'edit', 写入文件:'write', 读取文件:'read', 查看图片:'image', 查看代码:'read', 查看目录:'list', 查找文件:'find'
};
export function kindOf(name) {
  const id = Object.hasOwn(rawNames, name) ? rawNames[name] : name;
  return KINDS.find(([, re]) => re.test(id || ''))?.[0] || 'other';
}
const base = p => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || String(p);
const clip = (s, n = 60) => { const a = Array.from(String(s).replace(/\s+/g, ' ').trim()); return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join('') };

// 命令开头的「先进某文件夹」对人没有信息
const cmd = s => String(s).replace(/^\s*(?:cd|Set-Location)\s+(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*(?:;|&&)\s*/i, '');
function input(raw) {
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : { text: String(v) } } catch { }
  // 太长被截断的记录不是完整 JSON，按字段名把开头捞出来
  const m = /"(file_path|TargetFile|AbsolutePath|path|command|CommandLine|cmd|query|url|pattern|description|prompt|task|intention)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw || '');
  if (!m) return {};
  try { return { [m[1]]: JSON.parse('"' + m[2] + '"') } } catch { return { [m[1]]: m[2] } }
}
const FILE = ['file_path', 'TargetFile', 'AbsolutePath', 'notebook_path', 'path'];
export function filesOf(i) {
  const o = input(i.toolInput);
  const list = Array.isArray(o) ? o : Array.isArray(o.changes) ? o.changes : [o];
  return list.map(x => FILE.map(k => x?.[k]).find(v => typeof v === 'string' && v)).filter(Boolean);
}
// 这一步对着什么：文件名、命令开头、搜的词
export function noteOf(i) {
  const kind = kindOf(i.toolName), o = input(i.toolInput);
  if (kind === 'edit' || kind === 'read') { const f = filesOf(i); if (f.length) return f.slice(0, 3).map(base).join(sep.list) + (f.length > 3 ? t(' 等 {0} 个', f.length) : '') }
  if (Array.isArray(o)) return clip(kind === 'run' ? cmd(o.at(-1) ?? '') : '', 160);
  const v = ['description', 'command', 'CommandLine', 'cmd', 'pattern', 'query', 'url', 'intention', 'action', 'task', 'prompt', 'path', 'DirectoryPath'].map(k => o[k]).find(v => typeof v === 'string' && v.trim());
  return v ? clip(kind === 'run' ? cmd(v) : v, 160) : '';
}
const VERB = { read: t('读取#step'), edit: t('编辑#step'), run: t('运行#step'), look: t('搜索#step'), web: t('查网页'), browser: t('浏览器'), plan: t('制定计划') };
export const stepLabel = i => i.kind === 'thinking' ? t('思考#step') : VERB[kindOf(i.toolName)] || tool(i.toolName);
// 上下文明细里按用途归类，单说「跑」「改」看不懂
const USE = { read: t('读取文件'), edit: t('编辑文件'), run: t('运行命令中'), look: t('搜索文件'), web: t('查网页'), browser: t('操作浏览器'), plan: t('制定计划') };
export function toolUse(name) {
  const kind = kindOf(name), server = /^mcp__(.+?)__/.exec(name)?.[1];
  if (USE[kind]) return USE[kind];
  return kind === 'ask' || !server ? tool(name) : /^ccd_/.test(server) ? t('Claude 桌面版功能') : t('外部工具：{0}', server.replaceAll('_', ' '));
}

export function summary(items) {
  const files = { read: new Map(), edit: new Map() }, n = {}, others = [];
  let think = 0;
  for (const i of items) {
    if (i.kind === 'thinking') { think++; continue }
    const k = kindOf(i.toolName);
    n[k] = (n[k] || 0) + 1;
    if (files[k]) {
      const f = filesOf(i);
      if (!f.length) files[k].set(n[k], '');
      for (const x of f) {
        const key = x.replaceAll('\\', '/').toLowerCase();
        if (!files[k].has(key)) files[k].set(key, x);
      }
    }
    if (k === 'ask' || k === 'other') others.push(toolId(i.toolName));
  }
  for (const f of files.edit.keys()) files.read.delete(f); // 改之前总要先读，不必说两遍
  const file = (k, one, many) => {
    if (!files[k].size) return '';
    const only = files[k].size === 1 && files[k].values().next().value;
    return only ? one(base(only)) : many(files[k].size);
  };
  const parts = [
    file('edit', f => t('修改了 {0}', f), n => t('修改了 {0} 个文件', n)), file('read', f => t('读取了 {0}', f), n => t('读取了 {0} 个文件', n)),
    n.run && t('运行了 {0} 条命令', n.run), n.look && t('搜索了 {0} 次', n.look), n.web && t('搜索了 {0} 次网页', n.web), n.browser && t('使用了浏览器'),
    ...[...new Set(others)].map(tool)
  ].filter(Boolean);
  if (!parts.length) parts.push(n.plan ? t('制定了计划') : think ? t('思考了片刻') : t('执行了操作'));
  const bad = items.filter(failed).length;
  return { text: parts.slice(0, 4).join(sep.comma) + (parts.length > 4 ? t('等#etc') : ''), bad };
}
// 最后一步就没成，才把原因露出来；中间错了又绕过去的，只记个数
export function lastError(items) {
  const last = items.filter(i => i.kind !== 'thinking').at(-1);
  if (!last || !failed(last)) return '';
  const line = String(last.toolOutput || '').split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^(exit code|<\/?\w+>?$)/i.test(s))[0];
  return clip((line || '').replace(/^<\w+>|<\/\w+>$/g, ''), 110);
}

// 系统报的英文错换成人话；认不出的原样给
export function plainError(text) {
  const s = String(text || '');
  if (/spawn .*ENOENT/i.test(s)) return t('未找到对应的命令行程序，可能未安装或路径已更改。');
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(s)) return t('网络连接失败，请检查网络或代理设置后重试。');
  if (/ENOSPC/.test(s)) return t('磁盘空间不足，无法写入文件。');
  if (/\b(EACCES|EPERM)\b/.test(s)) return t('没有读写权限，文件可能正被其他程序占用。');
  return ts(s);
}

// 直播里的一步：「工具名：说明」→ 正在做什么
export function doing(text) {
  const m = /^([^：]+)(?:：([\s\S]*))?$/.exec(text || '') || [], name = m[1] || '', note = (m[2] || '').trim(), kind = kindOf(name);
  if (kind === 'run') return /\b(vitest|jest|pytest|node --test|(npm|pnpm|yarn)( run)? test|cargo test|go test)\b/.test(note) ? t('正在运行测试') : /\bgit (commit|push)\b/.test(note) ? t('正在提交代码') : note ? t('正在运行 {0}', clip(cmd(note), 44)) : t('正在运行命令');
  if (kind === 'edit' || kind === 'read') {
    const what = note ? note.split('、').map(base).join(sep.list) : t('文件');
    return kind === 'edit' ? t('正在编辑 {0}', what) : t('正在读取 {0}', what);
  }
  if (kind === 'look') return t('正在查找{0}', note ? ' ' + clip(note, 36) : t('相关内容'));
  return { web: t('正在搜索网页'), browser: t('正在使用浏览器'), plan: t('正在制定计划'), ask: t('正在等待 {0} 回复', /gpt/i.test(name) ? 'GPT' : /gemini/i.test(name) ? 'Gemini' : t('助手')) }[kind] || t('正在执行：{0}', tool(name));
}
// 直播的步骤也换成记录的样子，写完以后两边说法一致
export function fromLive(b) {
  const m = /^([^：]+)(?:：([\s\S]*))?$/.exec(b.text || '') || [];
  const toolName = m[1] || '工具', note = m[2]; // 不翻
  const k = kindOf(toolName), key = k === 'edit' || k === 'read' ? 'path' : 'command';
  return { kind: 'tool', toolName, toolInput: note ? JSON.stringify({ [key]: note }) : '' };
}

// 同一家、同一个型号、隔得不久、中间没有别人，才算接着说，不再挂头
export function needHead(prev, i) {
  return !prev || prev.author !== i.author || (i.model && prev.model && i.model !== prev.model) || (i.createdAt && prev.createdAt && i.createdAt - prev.createdAt > 5 * 60000);
}
// claude-opus-5-5 → Opus 5.5，gpt-6.2-sol → 6.2 Sol：前面已经写了是谁，不重复
export function modelName(m) {
  return String(m).replace(/^(claude|gpt|gemini)-/i, '').replace(/-\d{8}$/, '').replace(/(\d)-(\d)(?=-|$)/, '$1.$2').split('-').map(w => w && w[0].toUpperCase() + w.slice(1)).join(' ');
}
