import { t as tr } from './i18n.js';

// wrap_up 的应用动作换成按钮文字和要发的话
const ACTIONS = {
  commit: tr('提交这次改动'),
  create_pr: tr('开一个 PR'),
  merge: tr('合并这个 PR'),
  fix_ci: tr('修好没过的检查'),
  address_comments: tr('处理评审意见'),
  resolve_conflicts: tr('解决合并冲突'),
  verify: tr('在界面里实际验证一遍')
};

const cut = (v, max) => typeof v === 'string' ? [...v.trim()].slice(0, max).join('') : '';

// 从会话末尾找最近一次 wrap_up；后面已经有用户新话就不显示
export function nextStep(items) {
  if (!Array.isArray(items) || !items.length) return null;
  for (let k = items.length - 1; k >= 0; k--) {
    const i = items[k];
    if (!i) continue;
    if (i.kind === 'message' && i.author === 'user') return null;
    if (i.kind !== 'tool') continue;
    if (i.toolName !== 'mcp__ccd_turn__wrap_up') return null; // 后面又接着干活了，旧框作废
    if (typeof i.toolInput !== 'string') return null;
    let data;
    try { data = JSON.parse(i.toolInput) } catch { return null }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const recap = cut(data.recap, 600), ask = cut(data.ask, 200);
    if (!recap && !ask) return null;
    const actions = [];
    if (Array.isArray(data.actions)) {
      for (const a of data.actions) {
        if (actions.length >= 4) break;
        if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
        if (a.action != null && a.action !== '') {
          if (!Object.hasOwn(ACTIONS, a.action)) continue;
          const label = ACTIONS[a.action];
          actions.push({ label, text: label, action: a.action });
        } else {
          const label = cut(a.label, 60);
          if (!label) continue;
          actions.push({ label, text: label, action: '' });
        }
      }
    }
    return { id: i.id, recap, ask, actions };
  }
  return null;
}
