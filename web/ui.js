import { lang } from './i18n.js';
import { PROVIDERS } from './roster.js';
const TOOL = {
  Bash: '运行命令',
  PowerShell: '运行命令',
  CommandExecution: '运行命令',
  run_command: '运行命令',
  Read: '读文件',
  view_file: '读文件',
  Edit: '改文件',
  Write: '写文件',
  FileChange: '改文件',
  write_to_file: '写文件',
  write_file: '写文件',
  read_file: '读文件',
  edit_file: '改文件',
  run_shell_command: '运行命令',
  replace_file_content: '改文件',
  Grep: '搜索',
  Glob: '找文件',
  grep_search: '搜索',
  list_dir: '看目录',
  WebSearch: '搜网页',
  WebFetch: '读网页',
  ImageView: '看图片',
  Agent: '派子 agent',
  ToolSearch: '找工具',
  McpToolCall: '调用外部工具',
  DynamicToolCall: '调用工具',
  CollabAgentToolCall: '请其他 AI 帮忙',
  LocalShellCall: '运行命令',
  Shell: '运行命令',
  TaskCreate: '新建任务',
  TaskUpdate: '更新任务',
  TaskList: '看任务列表',
  TaskOutput: '看任务结果',
  Skill: '使用技能',
  EnterPlanMode: '开始规划',
  apply_patch: '改文件',
  list_files: '列文件',
  view_file_outline: '看文件结构',
  view_code_item: '看代码',
  read_url_content: '读网页',
  search_web: '搜网页',
  browser_subagent: '操作浏览器',
  generate_image: '生成图片',
  send_message: '发消息',
  spawn_agent: '请其他 AI 帮忙',
  wait_agent: '等其他 AI 回答',
  MultiEdit: '批量改文件',
  TodoWrite: '更新待办',
  Task: '分派任务',
  NotebookEdit: '改笔记本',
  AskUserQuestion: '问你问题',
  ExitPlanMode: '结束规划',
  exec_command: '运行命令',
  write_stdin: '输入命令',
  search_files: '搜索文件',
  list_directory: '看目录',
  read_many_files: '读多个文件',
  view_image: '看图片',
  update_plan: '更新计划',
  web_search: '搜网页',
  find_by_name: '找文件',
  multi_replace_file_content: '批量改文件',
  command_status: '看命令进度',
  SendUserFile: '发文件',
  mcp__ccd_session_mgmt__get_usage: '看额度',
  Extension: '用插件',
  SubagentHandback: '子 agent 交回',
  SubAgentActivity: '子 agent',
  SendMessage: '发消息',
  webview_browser: '用浏览器',
  Artifact: '做网页',
  update_focus: '更新进度',
  update_steps: '更新进度',
  TaskStop: '停止任务',
  Workflow: '跑流程',
  Monitor: '盯进度'
};
// 外接工具按来源归类，同一来源的动作不必分太细
const SOURCE = {
  Claude_Browser: '用浏览器', 'claude-in-chrome': '用浏览器', 'computer-use': '操作电脑', terminal: '用终端',
  gpt: '请 GPT 帮忙', gemini: '请 Gemini 帮忙', jev: '问 Jev', 'claude-artifacts': '做网页', visualize: '画图',
  '1a59c906-04da-521d-bda7-7f71b9f9e01c': '写文档', claude_ai_Claude_Docs: '写文档', 'scheduled-tasks': '定时任务',
  ccd_turn: '更新进度', ccd_view: '切换面板', ccd_session: '管理会话', ccd_session_mgmt: '管理会话', ccd_pr: '看合并请求'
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
  if (!name) return '工具';
  return knownTool(name) || (/^[\x20-\x7e]+$/.test(name) ? '其他工具' : name);
}

export function states(items, running) {
  const result = new Map(), rank = ['done', 'error', 'needs_you'];
  for (const { threadId, kind } of items) {
    if (rank.indexOf(kind) > rank.indexOf(result.get(threadId))) result.set(threadId, kind);
  }
  for (const id of running) result.set(id, 'running');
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

export function encodeDrafts(map) {
  return JSON.stringify(Object.fromEntries(recent(map)));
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
  delete next.who;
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
  if (mins < 1) return '刚刚';
  if (mins < 60) return mins + '分钟前';
  const d = new Date(at), today = new Date(now);
  if (lang !== 'zh-CN') return d.toDateString() === today.toDateString() ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString(lang, { year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const clock = d.toTimeString().slice(0, 5);
  if (d.toDateString() === today.toDateString()) return clock;
  return (d.getFullYear() === today.getFullYear() ? '' : d.getFullYear() + '年') + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + clock;
}
export function speechText(text) {
  return text.replace(/^ *(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\1[ \t]*$|(?![\s\S]))/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(?:https?|file):\/\/[^\s，。]+/g, '')
    .replace(/^ *[-+>] +|[*#_\x60~|]/gm, '').trim();
}
export function quoteText(text, selected = '') {
  return (selected.trim() || Array.from(text).slice(0, 200).join('')).replace(/^/gm, '> ') + '\n\n';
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
    const label = !f.updatedAt ? '时间不明' : d >= today ? '今天' : d >= yesterday ? '昨天' : !month ? '最近 7 天' : lang !== 'zh-CN' ? d.toLocaleDateString(lang, { year: 'numeric', month: 'long' }) : d.getFullYear() + '年' + (d.getMonth() + 1) + '月';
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
export const projectName = p => projectTitle(p, '没有项目', 'ChatGPT 项目');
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
  return [['项目', projects, 'project'], ['标题', titles, 'title'], ['聊天内容', chats, 'chat']].filter(([, items]) => items.length);
}

export function flowHighlights(text, term) {
  const parts = [], lower = text.toLowerCase(), needle = term.toLowerCase();
  let start = 0, at;
  while (needle && (at = lower.indexOf(needle, start)) >= 0) {
    if (at > start) parts.push({ text: text.slice(start, at), hit: false });
    start = at + needle.length;
    parts.push({ text: text.slice(at, start), hit: true });
  }
  if (start < text.length) parts.push({ text: text.slice(start), hit: false });
  return parts;
}
