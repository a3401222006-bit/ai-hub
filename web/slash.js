import { t as tr } from './i18n.js';

// 常用的给一句大白话，其余用它自己的说明。先后就是列表里的先后
const KNOWN = {
  compact: () => tr('把前面的对话压成摘要，腾出地方'), plan: () => tr('先想好步骤，再动手'), goal: () => tr('定个目标，一直干到完成'),
  context: () => tr('看上下文用了多少'), usage: () => tr('看用量'), 'code-review': () => tr('检查这次改动有没有错'),
  'security-review': () => tr('检查这次改动安不安全'), simplify: () => tr('把刚改的代码写得更简单'), verify: () => tr('实际跑一遍，看改动管不管用'),
  init: () => tr('给项目写一份说明给 AI 看'), browser: () => tr('让它自己用浏览器办事'), 'deep-research': () => tr('多方查资料，写成报告'),
  'grill-me': () => tr('先反过来问你，把想法问清楚'), recap: () => tr('一句话说说做到哪了'), batch: () => tr('把大改动拆开，同时做'),
  teamwork: () => tr('一组 AI 分工做大项目，很费额度'), boost: () => tr('复杂任务请几个 AI 一起做，费额度'), swarm: () => tr('几个 AI 同时做一件事，很费额度'),
  learn: () => tr('把刚学到的经验记下来，下次用'), insights: () => tr('看看你平时怎么用 Claude Code'), doctor: () => tr('检查 Claude Code 装得对不对')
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
