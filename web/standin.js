// 额度用完时让别家先接手，恢复了自动换回原来那家
import { t as tr } from './i18n.js';
// 现在该说哪句：offer 问要不要换人，going 已经选好接手的还没发，until 正在替，back 恢复了该换回
export function standState({ full, standIn, provider, next, stay, now = Date.now() }) {
  if (standIn && next === provider && !stay) return now < standIn.until ? 'until' : 'back';
  if (!full || full.provider !== provider || now >= full.resetsAt) return '';
  return next === provider ? 'offer' : 'going';
}
// 谁来接：能用的里面剩得最多的；查不到额度的排在后面，用完的不选
export function bestStandIn(ids, left) {
  const score = id => left(id) ?? 1;
  return ids.filter(id => left(id) !== 0).sort((a, b) => score(b) - score(a))[0];
}
export function standRow({ el, box, name, time, state, full, standIn, provider, best, take, keep }) {
  box.hidden = state !== 'offer' && state !== 'until';
  box.replaceChildren();
  if (box.hidden) return;
  const offer = state === 'offer', b = el('button', '', offer ? tr('让 {0} 暂时接替', name(best)) : tr('始终使用 {0}', name(provider)));
  b.type = 'button';
  b.onclick = offer ? take : keep;
  box.append(el('span', '', offer ? tr('{0} 的额度已用完，预计 {1} 恢复。', name(provider), time(full.resetsAt))
    : tr('当前暂由 {0} 接替 {1} 回复，预计 {2} 恢复后自动切回。', name(provider), name(standIn.from), time(standIn.until))));
  if (!offer || best) box.append(b);
}
