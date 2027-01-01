// 在右侧网页的隔离环境里跑：列出看得见、点得到的东西，或找到其中一个。由 launcher.cs 内嵌，参数由它填。
// find = [第几个, 当时的名字, 要选的项, 只查光标, 当时的种类, 当时是不是提交]；对不上说明网页变了，不点。
((find) => {
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const name = e => clean(e.getAttribute('aria-label') || e.labels?.[0]?.innerText || (/^(button|submit|reset)$/.test(e.type) && e.value) || e.innerText || e.placeholder || e.title || e.alt || e.querySelector?.('img')?.alt || e.name);
  const secret = e => e.type === 'password' || /cc-|one-time-code|password/.test(e.autocomplete || '') || /passw|密码|密碼|验证码|驗證碼|卡号|卡號|cvv|cvc|card.?number|\botp\b|(verification|security|one.?time).?code/i.test([e.name, e.id, e.placeholder, e.getAttribute('aria-label'), ...[...e.labels || []].map(l => l.innerText)].join(' '));
  const kind = e => {
    const t = e.tagName.toLowerCase();
    if (e.type === 'checkbox' || e.type === 'radio') return '勾选框';
    if (t === 'select') return '下拉框';
    if (t === 'textarea' || e.isContentEditable || t === 'input' && !/^(button|submit|reset|image|file)$/.test(e.type)) return secret(e) ? '密码框' : '输入框';
    return t === 'a' ? '链接' : '按钮';
  };
  const submits = e => !!e.form && /^(submit|image)$/.test(e.type);
  const all = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[contenteditable=""],[contenteditable=true]')]
    .filter(e => !e.disabled && e.getClientRects().length && e.checkVisibility({ visibilityProperty: true, opacityProperty: true })).slice(0, 150);
  if (!find) return JSON.stringify({ title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 20000),
    items: all.map(e => ({ kind: kind(e), name: name(e), ...kind(e) === '输入框' && e.value ? { value: clean(e.value) } : {}, ...e.checked ? { on: true } : {}, ...submits(e) ? { submit: true } : {} })) });
  const e = all[find[0]], pick = find[2];
  if (!e || name(e) !== find[1] || kind(e) !== find[4] || submits(e) !== find[5]) return JSON.stringify({ changed: true });
  if (find[3]) return JSON.stringify(e === document.activeElement || e.contains(document.activeElement) ? {} : { changed: true }); // 点完光标真在这个框里才打字
  if (kind(e) === '密码框') return JSON.stringify({ secret: true });
  e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = e.getClientRects()[0], x = Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2));
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot?.elementFromPoint(x, y) && hit.shadowRoot.elementFromPoint(x, y) !== hit) hit = hit.shadowRoot.elementFromPoint(x, y);
  if (!hit || !(e.contains(hit) || hit.contains(e) || [...e.labels || []].some(l => l.contains(hit)))) return JSON.stringify({ covered: true });
  if (e.tagName === 'SELECT') {
    const o = [...e.options].find(o => !o.disabled && clean(o.label) === clean(pick));
    if (!o) return JSON.stringify({ options: [...e.options].slice(0, 60).map(o => clean(o.label)) });
    e.selectedIndex = o.index;
    for (const type of ['input', 'change']) e.dispatchEvent(new Event(type, { bubbles: true }));
    return JSON.stringify({ done: true });
  }
  return JSON.stringify({ x, y, kind: kind(e), name: name(e) });
})
