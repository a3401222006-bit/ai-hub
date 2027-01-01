import { t as tr } from './i18n.js';

// 常用的给一句大白话，其余用它自己的说明。先后就是列表里的先后
const KNOWN = {
  compact: () => tr('将前面的对话压缩为摘要，释放上下文空间'), plan: () => tr('先规划步骤，再开始执行'), goal: () => tr('设定目标，持续执行直至完成'),
  context: () => tr('查看当前上下文用量'), usage: () => tr('查看用量'), 'code-review': () => tr('检查本次改动是否存在问题'),
  'security-review': () => tr('检查本次改动的安全性'), simplify: () => tr('简化刚修改的代码'), verify: () => tr('实际运行以验证改动是否生效'),
  init: () => tr('为 AI 生成项目说明文档'), browser: () => tr('让 AI 自动操作浏览器完成任务'), 'deep-research': () => tr('多方检索资料并撰写报告'),
  'grill-me': () => tr('先向你提问，梳理清楚需求与想法'), recap: () => tr('用一句话汇报当前进度'), batch: () => tr('拆分大型改动并并行处理'),
  teamwork: () => tr('多个 AI 分工协作完成大型项目（消耗较多额度）'), boost: () => tr('由多个 AI 协作处理复杂任务（消耗额外额度）'), swarm: () => tr('多个 AI 同时处理同一任务（消耗较多额度）'),
  learn: () => tr('保存刚学到的经验，供下次使用'), insights: () => tr('查看你的 Claude Code 使用习惯'), doctor: () => tr('检查 Claude Code 的安装与配置')
};
const order = Object.keys(KNOWN);
const rank = name => { const i = order.indexOf(name); return i < 0 ? order.length : i };

// 整句开头的「/」才算，后面一有空格就收起
export const slashQuery = before => /^\/([\w:.-]*)$/.exec(before)?.[1];
export function pickCommands(list, query) {
  const q = query.toLowerCase(), score = c => {
    const name = c.name.toLowerCase();
    return name.startsWith(q) ? 0 : name.split(/[:.-]/).some(w => w.startsWith(q)) ? 1 : name.includes(q) ? 2 : (c.text + (KNOWN[c.name]?.() || '')).toLowerCase().includes(q) && q.length > 1 ? 3 : 9;
  };
  return list.map(c => [score(c), c]).filter(([s]) => s < 9).sort(([a, x], [b, y]) => a - b || rank(x.name) - rank(y.name) || x.name.localeCompare(y.name)).map(([, c]) => c);
}
export const say = c => KNOWN[c.name]?.() || c.text;
