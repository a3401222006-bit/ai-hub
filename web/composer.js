import { t } from './i18n.js';
// 输入框底下的几个小按钮：谁来答、用什么模型、忙的时候怎么办。
// 真正的选择仍存在藏起来的下拉框里，这里只负责显示和点选，免得两边各记一份。
import { face } from './faces.js';

const EFFORT = { off: t('关#effort'), minimal: t('最低#effort'), low: t('低#effort'), medium: t('中#effort'), high: t('高#effort'), xhigh: t('很高#effort'), max: t('最高#effort') };
const MODES = { steer: t('加进它正在做的这一轮'), queue: t('等这一轮做完再发'), interrupt: t('停下这一轮，马上做新的') };
const MODEL_NOTE = { auto: t('看问题难不难，自己挑'), '': t('用它平时用的那个') };
export const GOOD_AT = { claude: t('想清楚，拿主意'), codex: t('照着做，查得严'), antigravity: t('出点子，看得广') };

export function initComposer({ $, el, NAME, leftOf, openSettings }) {
  const who = $('who'), model = $('model'), effort = $('effort'), mode = $('mode');
  const pops = { who: $('who-pop'), model: $('model-pop'), mode: $('mode-pop') };
  const set = (sel, value) => { if (sel.value !== value) { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })) } };
  const done = pop => { pop.hidePopover(); $('input').focus() };

  function item(label, note, on, pick, { lead, off, side } = {}) {
    const b = el('button', 'pick-item'), text = el('span', 'pick-tx');
    b.type = 'button'; b.disabled = !!off;
    b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(on));
    text.append(el('b', '', label)); if (note) text.append(el('small', '', note));
    if (lead) b.append(lead);
    b.append(text); if (side) b.append(el('span', 'pick-side', side));
    b.onclick = pick;
    return b;
  }
  const drawn = {
    who(pop) {
      const nodes = [];
      for (const group of who.querySelectorAll('optgroup')) {
        const isAI = group.label === 'AI', list = [];
        for (const o of group.children) {
          const id = o.value.slice(2);
          list.push(item(o.text, isAI && GOOD_AT[id], o.value === who.value, () => { set(who, o.value); done(pop) }, {
            off: o.disabled, side: isAI ? o.disabled ? t('还不能用') : leftOf(id) : '',
            lead: isAI ? face(id, o.disabled ? 'off' : o.value === who.value ? 'done' : 'idle', { size: 28, key: id }) : null
          }));
        }
        if (isAI) nodes.unshift(...list); else nodes.push(el('div', 'pick-head', t('按角色')), ...list);
      }
      pop.replaceChildren(...nodes);
    },
    model(pop) {
      const nodes = [...model.options].map(o => item(o.value ? o.text : t('默认'), o.dataset.note || MODEL_NOTE[o.value], o.value === model.value, () => {
        set(model, o.value);
        if (effort.hidden) return done(pop);
        drawn.model(pop); pop.querySelector('.pick-seg button[aria-pressed=true]')?.focus(); // 还能选强度，先别关
      }));
      if (!effort.hidden) {
        const seg = el('div', 'pick-seg');
        seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', t('想多深'));
        for (const o of effort.options) {
          const b = el('button', '', o.value ? EFFORT[o.value] || o.value : t('默认'));
          b.type = 'button'; b.setAttribute('aria-pressed', String(o.value === effort.value));
          b.onclick = () => { set(effort, o.value); done(pop) };
          seg.append(b);
        }
        nodes.push(el('div', 'pick-head', t('想多深')), seg);
      }
      pop.replaceChildren(...nodes);
    },
    mode(pop) {
      pop.replaceChildren(...[...mode.options].map(o => item(o.text, MODES[o.value], o.value === mode.value, () => { mode.value = o.value; sync(); done(pop) })));
    }
  };
  for (const [name, pop] of Object.entries(pops)) {
    const btn = $(name + '-btn');
    pop.addEventListener('beforetoggle', e => {
      btn.setAttribute('aria-expanded', String(e.newState === 'open'));
      if (e.newState === 'open') drawn[name](pop);
    });
    pop.addEventListener('toggle', e => {
      if (e.newState === 'open') (pop.querySelector('[aria-checked=true]:not(:disabled)') || pop.querySelector('button:not(:disabled)'))?.focus();
    });
    pop.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      const list = [...pop.querySelectorAll('button:not(:disabled)')], i = list.indexOf(document.activeElement);
      list[(i + step + list.length) % list.length]?.focus();
    });
  }
  $('review-on').onclick = openSettings;

  function sync(provider) {
    if (provider !== undefined) $('compose').className = provider ? 'p-' + provider : '';
    const id = who.value.slice(2), isRole = who.value.startsWith('r:');
    const wb = $('who-btn'), mb = $('model-btn'), sb = $('mode-btn');
    wb.hidden = who.hidden; wb.disabled = who.disabled; wb.title = who.title || t('谁来答');
    wb.replaceChildren(el('span', 'dot drop'), el('span', 'pill-tx', isRole ? who.selectedOptions[0]?.text || '' : NAME[id] || t('选 AI')));
    mb.hidden = model.hidden;
    const name = model.value ? model.selectedOptions[0]?.text || t('自动') : model.selectedOptions.length ? t('默认') : t('自动');
    mb.replaceChildren(el('span', 'pill-tx', name + (!effort.hidden && effort.value ? ' · ' + (EFFORT[effort.value] || effort.value) : '')));
    mb.title = t('用哪个模型、想多深');
    sb.hidden = mode.hidden;
    sb.replaceChildren(el('span', 'pill-tx', mode.selectedOptions[0]?.text || ''));
    sb.title = t('它正忙时，这句怎么发');
    $('review-on').hidden = !$('auto-review').checked || $('cooperate').hidden;
  }
  return { sync };
}
