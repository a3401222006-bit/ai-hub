import { t, lang, ts } from './i18n.js';
import { PROVIDERS } from './roster.js';
const TOOL = {
  Bash: t('运行命令'),
  PowerShell: t('运行命令'),
  CommandExecution: t('运行命令'),
  run_command: t('运行命令'),
  Read: t('读取文件'),
  view_file: t('读取文件'),
  Edit: t('编辑文件'),
  Write: t('写入文件'),
  FileChange: t('编辑文件'),
  write_to_file: t('写入文件'),
  write_file: t('写入文件'),
  read_file: t('读取文件'),
  edit_file: t('编辑文件'),
  run_shell_command: t('运行命令'),
  replace_file_content: t('编辑文件'),
  Grep: t('搜索'),
  Glob: t('查找文件'),
  grep_search: t('搜索'),
  list_dir: t('查看目录'),
  WebSearch: t('搜索网页'),
  WebFetch: t('读取网页'),
  ImageView: t('查看图片'),
  Agent: t('运行子 Agent'),
  ToolSearch: t('查找工具'),
  McpToolCall: t('调用外部工具'),
  DynamicToolCall: t('调用工具'),
  CollabAgentToolCall: t('请其他 AI 帮忙'),
  LocalShellCall: t('运行命令'),
  Shell: t('运行命令'),
  TaskCreate: t('新建任务'),
  TaskUpdate: t('更新任务'),
  TaskList: t('查看任务列表'),
  TaskOutput: t('查看任务结果'),
  Skill: t('使用技能'),
  EnterPlanMode: t('开始规划'),
  apply_patch: t('编辑文件'),
  list_files: t('列出文件'),
  view_file_outline: t('查看文件结构'),
  view_code_item: t('查看代码'),
  read_url_content: t('读取网页'),
  search_web: t('搜索网页'),
  browser_subagent: t('操作浏览器'),
  generate_image: t('生成图片'),
  send_message: t('发送消息'),
  spawn_agent: t('请其他 AI 帮忙'),
  wait_agent: t('等待其他 AI 回复'),
  MultiEdit: t('批量编辑文件'),
  TodoWrite: t('更新待办'),
  Task: t('委派任务'),
  NotebookEdit: t('编辑笔记本'),
  AskUserQuestion: t('向你提问'),
  ExitPlanMode: t('结束规划'),
  exec_command: t('运行命令'),
  write_stdin: t('输入命令'),
  search_files: t('搜索文件'),
  list_directory: t('查看目录'),
  read_many_files: t('读取多个文件'),
  view_image: t('查看图片'),
  update_plan: t('更新计划'),
  web_search: t('搜索网页'),
  find_by_name: t('查找文件'),
  multi_replace_file_content: t('批量编辑文件'),
  command_status: t('查看命令进度'),
  SendUserFile: t('发送文件'),
  mcp__ccd_session_mgmt__get_usage: t('查看额度'),
  Extension: t('使用插件'),
  SubagentHandback: t('子 Agent返回结果'),
  SubAgentActivity: t('子 Agent'),
  SendMessage: t('发送消息'),
  webview_browser: t('使用浏览器'),
  Artifact: t('创建网页'),
  update_focus: t('更新进度'),
  update_steps: t('更新进度'),
  TaskStop: t('停止任务'),
  Workflow: t('运行流程'),
  Monitor: t('跟踪进度')
};
// 外接工具按来源归类，同一来源的动作不必分太细
const SOURCE = {
  Claude_Browser: t('使用浏览器'), 'claude-in-chrome': t('使用浏览器'), 'computer-use': t('操作电脑'), terminal: t('使用终端'),
  gpt: t('请 GPT 帮忙'), gemini: t('请 Gemini 帮忙'), jev: t('向 Jev 提问'), 'claude-artifacts': t('创建网页'), visualize: t('画图'),
  '1a59c906-04da-521d-bda7-7f71b9f9e01c': t('写文档'), claude_ai_Claude_Docs: t('写文档'), 'scheduled-tasks': t('定时任务'),
  'ai-hub': t('使用右侧栏'), ccd_turn: t('更新进度'), ccd_view: t('切换面板'), ccd_session: t('管理会话'), ccd_session_mgmt: t('管理会话'), ccd_pr: t('查看合并请求')
};
function knownTool(name) {
  if (Object.hasOwn(TOOL, name)) return TOOL[name];
  const from = /^mcp__(.+?)__/.exec(name)?.[1];
  if (from && Object.hasOwn(SOURCE, from)) return SOURCE[from];
}
// 多个协议名可代表同一动作，汇总按动作去重。
const aliases = {
  PowerShell:'Bash', CommandExecution:'Bash', run_command:'Bash', view_file:'Read', FileChange:'Edit',
  write_to_file:'Write', write_file:'Write', read_file:'Read', edit_file:'Edit', run_shell_command:'Bash',
  replace_file_content:'Edit', grep_search:'Grep', LocalShellCall:'Bash', Shell:'Bash', apply_patch:'Edit',
  read_url_content:'WebFetch', search_web:'WebSearch', spawn_agent:'CollabAgentToolCall', exec_command:'Bash', list_directory:'list_dir',
  view_image:'ImageView', web_search:'WebSearch', find_by_name:'Glob', multi_replace_file_content:'MultiEdit', SendMessage:'send_message',
};
export function toolId(name) {
  if (Object.hasOwn(aliases, name)) return aliases[name];
  if (otherTool(name)) return 'unknown';
  const from = /^mcp__(.+?)__/.exec(name)?.[1];
  if (!from || !Object.hasOwn(SOURCE, from)) return name;
  const id = from === 'claude-in-chrome' ? 'Claude_Browser' : from === 'ccd_session_mgmt' ? 'ccd_session' :
    from === 'claude_ai_Claude_Docs' ? '1a59c906-04da-521d-bda7-7f71b9f9e01c' : from;
  return 'mcp__' + id + '__';
}
export const otherTool = name => !!name && !knownTool(name) && /^[\x20-\x7e]+$/.test(name);
export function tool(name) {
  if (!name) return t('工具');
  return knownTool(name) || (/^[\x20-\x7e]+$/.test(name) ? t('其他工具') : ts(name));
}

export function states(items, running) {
  const result = new Map(), rank = ['done', 'error', 'needs_you'];
  for (const { threadId, kind } of items) {
    if (rank.indexOf(kind) > rank.indexOf(result.get(threadId))) result.set(threadId, kind);
  }
  for (const id of running) result.set(id, 'running');
  for (const i of items) if (i.quiet) result.set(i.threadId, 'needs_you'); // 还在跑，但很久没动静，要人看一眼
  return result;
}

export function canStop({ dialog, popup, otherInput, text, pictures, visible, disabled }) {
  return visible && !disabled && !dialog && !popup && !otherInput && !text && !pictures;
}

const provider = id => PROVIDERS.includes(id);
export function clean(key, d) {
  if (!d || typeof d.text !== 'string') return;
  const out = { text: d.text };
  if (Number.isFinite(d.savedAt)) out.savedAt = d.savedAt;
  const direct = typeof d.who === 'string' && d.who.startsWith('p:');
  const known = direct && provider(d.who.slice(2));
  if (d.picked === true && (!direct || known)) {
    out.picked = true;
    out.model = typeof d.model === 'string' ? d.model : '';
    out.effort = typeof d.effort === 'string' ? d.effort : '';
  }
  if (known || typeof d.who === 'string' && /^r:(decide|do|advise|review|c_[a-z0-9]{8})(?::[a-z][a-z0-9-]{1,23})?$/.test(d.who)) out.who = d.who;
  if (key === '__new__' && d.who === 'compare') out.who = 'compare';
  const g = d.group;
  if (key === '__new__' && d.who === 'group' && Array.isArray(g?.members) &&
      g.members.every(provider) && (g.members.length ? g.members.includes(g.host) : g.host === '')) {
    out.who = 'group';
    out.group = { members: [...new Set(g.members)], host: g.host };
  }
  if (out.text || out.who || out.picked) return out;
}

export function toolPics(s) {
  const head = s && /^\[(?:\{"type":"image"\}(?:,|\]|$))+/.exec(s);
  return head ? head[0].split('{"type"').length - 1 : 0;
}
export function toolText(s) {
  if (!toolPics(s)) return s;
  try { return JSON.parse(s).slice(toolPics(s)).map(b => b?.text ?? JSON.stringify(b)).join('\n') }
  catch { return s.replace(/^\[(?:\{"type":"image"\},?)+/, '') }
}

export function recent(map) {
  const entries = [];
  for (const [key, value] of map) {
    const draft = clean(key, value);
    if (draft) entries.push([key, draft]);
  }
  return entries.sort((a, b) => (a[1].savedAt || 0) - (b[1].savedAt || 0)).slice(-50);
}

export function mergeDraft(draft, text) {
  return { ...draft, text: [text, draft?.text].filter(Boolean).join('\n') };
}

export function mergeRunning(ids, changes) {
  const result = new Set(ids);
  for (const [id, on] of changes) {
    if (on) result.add(id);
    else result.delete(id);
  }
  return result;
}

// 草稿只留在本浏览器，随备份轮换。同一轮恢复只写一次。
export function backupDrafts(storage, { file, files }) {
  const drafts = {};
  for (const key of Object.keys(storage)) {
    if (key.startsWith('hub:draft:')) drafts[key] = storage.getItem(key);
    if (key.startsWith('hub:backup:') && !files.includes(key.slice(11))) storage.removeItem(key);
  }
  storage.setItem('hub:backup:' + file, JSON.stringify(drafts));
}
export function restoreDrafts(storage, { file, id }) {
  const raw = storage.getItem('hub:backup:' + file);
  if (!raw || storage.getItem('hub:restored') === id) return false;
  const drafts = JSON.parse(raw);
  for (const [key, value] of Object.entries(drafts)) if (key.startsWith('hub:draft:')) storage.setItem(key, value);
  for (const key of Object.keys(storage)) if (key.startsWith('hub:draft:') && !Object.hasOwn(drafts, key)) storage.removeItem(key);
  storage.setItem('hub:restored', id);
  return true;
}

export function decodeDrafts(raw) {
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data))
      return new Map(recent(Object.entries(data)));
  } catch { }
  return new Map();
}

export function afterSend(draft, sent, isNew, unchanged) {
  if (!unchanged || draft.who !== sent.who) return draft;
  const next = { ...draft };
  for (const k of ['who', 'standIn', 'stay', 'back']) delete next[k];
  if (isNew && draft.model === sent.model && draft.effort === sent.effort) next.picked = false;
  return next;
}

export function rowIndex(rows, id) {
  return rows.findIndex(row => row.dataset.id === id);
}

export function canResume(token, dialog) {
  return !token && !dialog;
}

export function relativeTime(at, now = Date.now()) {
  const mins = Math.floor((now - at) / 60000);
  if (mins < 1) return t('刚刚');
  if (mins < 60) return t('{0}分钟前', mins);
  const d = new Date(at), today = new Date(now);
  if (lang !== 'zh-CN') return d.toDateString() === today.toDateString() ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString(lang, { year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const clock = d.toTimeString().slice(0, 5);
  if (d.toDateString() === today.toDateString()) return clock;
  return t('{0}月{1}日 {2}', (d.getFullYear() === today.getFullYear() ? '' : t('{0}年', d.getFullYear())) + (d.getMonth() + 1), d.getDate(), clock);
}
export function speechText(text) {
  return text.replace(/^[^\S\r\n]*(?=([\x60~]))(\x60{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[^\S\r\n]*\2\1*[^\S\r\n]*$|(?![\s\S]))|$)/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(?:https?|file):\/\/[^\s，。；、）]+/g, '')
    .replace(/^ *[-+>] +|[*#_\x60~|]/gm, '').trim();
}
export function quoteText(text, selected = '') {
  return (selected.trim() || Array.from(text).slice(0, 200).join('')).replace(/\r\n/g, '\n').replace(/^/gm, '> ') + '\n\n';
}
// 这句话落在哪一轮的起止时间里。启动命令行、自动选模型要好几秒，不能只比开始时间；插话算同一轮，只认第一句。
export function undoMatch(item, users, runs, from = 0) {
  const inside = (u, r) => u.createdAt >= r.startedAt - 2000 && u.createdAt <= r.endedAt;
  const matches = runs.filter(r => inside(item, r)), run = matches[0];
  if (matches.length !== 1 || !run.canUndo || run.undone) return;
  if (run.startedAt - 2000 < from) return; // 这一轮的开头还没加载，眼前这句可能是插话
  if (!users.some(u => u !== item && u.createdAt <= item.createdAt && inside(u, run))) return run;
}


export function foldedGroups(raw) {
  try {
    const keys = JSON.parse(raw);
    if (Array.isArray(keys)) return new Set(keys.filter(k => typeof k === 'string'));
  } catch { }
  return new Set();
}

export function flowGroups(flows, now = Date.now()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const week = new Date(today);
  week.setDate(week.getDate() - 6);
  const groups = new Map();
  for (const f of [...flows].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const d = new Date(f.updatedAt);
    const month = d < week;
    const label = !f.updatedAt ? t('时间未知') : d >= today ? t('今天') : d >= yesterday ? t('昨天') : !month ? t('最近 7 天') : lang !== 'zh-CN' ? d.toLocaleDateString(lang, { year: 'numeric', month: 'long' }) : t('{0}年{1}月', d.getFullYear(), d.getMonth() + 1);
    const key = !f.updatedAt ? 'unknown' : d >= today ? 'today' : d >= yesterday ? 'yesterday' : !month ? 'week' : d.getFullYear() + '-' + d.getMonth();
    if (!groups.has(key)) groups.set(key, { key, label, month, rows: [] });
    groups.get(key).rows.push(f);
  }
  return [...groups.values()];
}

export function hiddenSteps(count, expanded) {
  return count > 8 && !expanded ? count - 5 : 0;
}

export function noticeDelay(ms, hovered, focused) {
  return hovered || focused ? null : ms;
}

let chatgptProjects = {};
export function setProjectNames(names = {}) { // 有变化才返回 true，好决定要不要重画
  if (JSON.stringify(names) === JSON.stringify(chatgptProjects)) return false;
  chatgptProjects = names;
  return true;
}
function projectTitle(p, empty, unnamed) {
  if (!p) return empty;
  if (!/^g-p-[0-9a-f]+$/.test(p)) return p;
  return Object.hasOwn(chatgptProjects, p) ? chatgptProjects[p] : unnamed;
}
export const projectName = p => projectTitle(p, t('没有项目'), t('ChatGPT 项目'));
export const legacyProjectName = p => projectTitle(p, '没有项目', 'ChatGPT 项目'); // 不翻

export function flowProjects(rows) {
  const groups = new Map();
  for (const f of rows) {
    const project = f.project || '';
    if (!groups.has(project)) groups.set(project, { project, name: projectName(project), count: 0, updatedAt: 0 });
    const group = groups.get(project);
    group.count++;
    group.updatedAt = Math.max(group.updatedAt, f.updatedAt || 0);
  }
  return [...groups.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function flowSections(rows, query, project, chats) {
  const term = query.trim().toLowerCase();
  const projects = project === null ? flowProjects(rows).filter(p => p.name.toLowerCase().includes(term)) : [];
  const titles = rows.filter(f => (project === null || (f.project || '') === project) && f.title.toLowerCase().includes(term));
  return [[t('项目'), projects, 'project'], [t('标题'), titles, 'title'], [t('聊天内容'), chats, 'chat']].filter(([, items]) => items.length);
}

export function flowHighlights(text, term) {
  const parts = [], lower = text.toLowerCase(), needle = term.toLowerCase();
  // İ 等字符转小写后变长，切片要用原文位置。
  const offsets = [];
  if (lower.length !== text.length) {
    for (let i = 0; i < text.length; i++) {
      offsets.push(i);
      if (text[i] === 'İ') offsets.push(i);
    }
  }
  let start = 0, at, pos = 0;
  while (needle && (at = lower.indexOf(needle, pos)) >= 0) {
    pos = at + needle.length;
    const begin = offsets[at] ?? at;
    if (begin > start) parts.push({ text: text.slice(start, begin), hit: false });
    start = offsets.length ? offsets[pos - 1] + 1 : pos;
    parts.push({ text: text.slice(begin, start), hit: true });
  }
  if (start < text.length) parts.push({ text: text.slice(start), hit: false });
  return parts;
}

export function pageDirection(up, top, max, older, newer) {
  if (up && older && top <= 600) return 'older';
  if (!up && newer && max - top <= 600) return 'newer';
}

export function steerPending(live, index) {
  if (live[index]?.read != null) return !live[index].read; // Claude 会说读到了没有；手上正写着的动作冒出来不算
  return live[index]?.steered && !live.slice(index + 1).some(b =>
    b.kind === 'tool' || b.kind === 'text' && b.text?.trim());
}

export function nextCanSend({text, pics}) {
  return !!text.trim() || pics.length > 0;
}
