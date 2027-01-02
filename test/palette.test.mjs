import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`export const resolve=(s,c,n)=>/^\\/[a-z-]+\\.js$/.test(s)?n(new URL('../web'+s,${JSON.stringify(import.meta.url)}).href,c):n(s,c)`));
const { arrange, score } = await import('../web/palette.js');
const { fastest } = await import('../web/compare.js');

const threads = [{ id: 'a', title: '登录报错' }, { id: 'b', title: '周报' }], commands = [{ title: '设置' }, { title: '换成「神奈川」', also: '风格' }];
const names = q => arrange(q, { threads, commands, hits: [{ threadId: 'a' }, { threadId: 'c' }] }).map(g => g.name + g.items.length);
test('短词先找东西，最后总能派活；搜到的同一个会话不重复列', () => {
  assert.deepEqual(names('登录'), ['会话1', '会话提及1', '直接委派1']);
  assert.deepEqual(names('风格'), ['命令1', '会话提及2', '直接委派1']);
});
test('长句又没命中就当成交代活，排第一', () => {
  assert.equal(names('帮我把这个页面的颜色改淡一点')[0], '直接委派1');
});
test('> 只看命令，@ 只派活', () => {
  assert.deepEqual(names('>'), ['命令2']);
  assert.deepEqual(names('>设'), ['命令1']);
  assert.equal(arrange('@ 干活', {})[0].items[0].send, '干活');
  assert.deepEqual(arrange('  ', { threads }), []);
});
test('越靠前分越高，多个词拆开也算', () => {
  assert.ok(score('登录报错', '登录') > score('修一下登录', '登录'));
  assert.ok(score('page login fix', 'login page') > 0);
  assert.equal(score('周报', '登录'), 0);
});
test('最快只看真写完的', () => {
  const m = (s, a, b, answer = 'x') => ({ status: s, startedAt: a, endedAt: b, answer });
  const l = [m('done', 0, 9), m('done', 0, 5), m('error', 0, 1), m('done', 0, 2, '')];
  assert.equal(fastest(l), l[1]);
  assert.equal(fastest([m('running', 0, null), m('running', 0, null)]), null);
});

test('同一会话能展开多处结果，每处都保留原来的位置', () => {
  const hit = { threadId: 'c', hits: 2, ord: 3 };
  const items = h => arrange('周报', { hits: [h] })[0].items;
  assert.equal(items(hit)[1].expand, hit);
  const details = [hit, { ...hit, ord: 9 }];
  assert.deepEqual(items({ ...hit, details }).map(o => o.hit.ord), [3, 9]);
});

test('按住 Ctrl+K 打开面板，重复按键不会立即关闭它', async t => {
  const { commandPalette } = await import('../web/palette.js');
  let box;
  globalThis.document = { body: { append(d) { box = d } }, querySelector: () => null };
  t.after(() => { delete globalThis.document });
  const el = () => ({
    append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() {},
    showModal() { this.open = true }, close() { this.open = false },
    addEventListener(name, fn) { this[name] = fn }
  });
  commandPalette({
    el, enabled: () => ['claude'], scope: () => '', inLens: () => true, threads: () => [], waiting: () => [], commands: () => []
  }).show();
  const press = repeat => box.keydown({ key: 'k', ctrlKey: true, repeat, stopPropagation() {}, preventDefault() {} });
  press(true);
  assert.equal(box.open, true);
  press(false);
  assert.equal(box.open, false);
});

async function panel(t, api, scope = '') {
  const { commandPalette } = await import('../web/palette.js');
  let box, input, opened;
  const rows = [];
  const el = (tag, cls) => {
    const node = {
      dataset: {}, classList: { add() {} }, querySelector: () => node,
      append() {}, replaceChildren() { if (this.id === 'pal-list') rows.length = 0 }, setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {},
      showModal() { this.open = true }, close() { this.open = false },
      addEventListener(name, fn) { this[name] = fn }
    };
    if (tag === 'input') input = node;
    if (cls === 'pal-row') rows.push(node);
    return node;
  };
  globalThis.document = { body: { append(d) { box = d } }, querySelector: () => null, createElementNS: () => el() };
  t.after(() => { delete globalThis.document });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  commandPalette({
    el, api, NAME: { claude: 'Claude' }, enabled: () => ['claude'], scope: () => scope, inLens: () => true,
    threads: () => [], waiting: () => [], commands: () => [], open: (thread, ord) => { opened = [thread.id, ord] }
  }).show();
  const press = key => box.keydown({ key, stopPropagation() {}, preventDefault() {} });
  const search = q => { input.value = q; input.oninput(); t.mock.timers.tick(180) };
  return { rows, press, search, opened: () => opened };
}
test('等展开结果时移到下一会话，回车仍打开选中的那一处', async t => {
  const a = { threadId: 'a', hits: 3, ord: 7 }, b = { threadId: 'b', ord: 4 };
  const { press, search, opened } = await panel(t, async url => ({ results: url.includes('thread=') ? [a, { ...a, ord: 5 }, { ...a, ord: 1 }] : [a, b] }));
  await search('周报');
  press('ArrowDown');
  press('ArrowDown');
  press('Enter');
  press('ArrowDown');
  await Promise.resolve();
  press('Enter');
  assert.deepEqual(opened(), ['b', 4]);
});

test('点击和回车每次多看四个会话，换词后忽略迟到的下一页', async t => {
  const calls = [], late = Promise.withResolvers(), hits = Array.from({ length: 8 }, (_, ord) => ({ threadId: String(ord), ord }));
  const { rows, press, search, opened } = await panel(t, url => {
    calls.push(url);
    if (!url.includes('offset=')) return Promise.resolve({ results: hits, next: 8 });
    return calls.length === 2 ? late.promise : Promise.resolve({ results: [{ threadId: '新', ord: 9 }], next: null });
  }, 'claude');
  await search('日报');
  assert.match(calls[0], /provider=claude/);
  assert.equal(rows.length, 6); // 4 个会话、显示更多、直接委派
  rows[4].onclick({});
  assert.equal(rows.length, 10);
  for (let i = 0; i < 4; i++) press('ArrowDown');
  press('Enter');
  assert.match(calls[1], /offset=8/);
  await search('周报');
  late.resolve({ results: [{ threadId: '旧', ord: 99 }], next: null });
  await Promise.resolve();
  assert.equal(rows.length, 6);
  rows[4].onclick({});
  rows[8].onpointermove();
  press('Enter');
  await Promise.resolve();
  press('Enter');
  assert.deepEqual(opened(), ['新', 9]);
});
