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

test('等展开结果时移到下一会话，回车仍打开选中的那一处', async t => {
  const { commandPalette } = await import('../web/palette.js');
  let box, input, opened;
  const el = tag => {
    const node = {
      dataset: {}, classList: { add() {} }, querySelector: () => node,
      append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {},
      showModal() { this.open = true }, close() { this.open = false },
      addEventListener(name, fn) { this[name] = fn }
    };
    if (tag === 'input') input = node;
    return node;
  };
  globalThis.document = { body: { append(d) { box = d } }, querySelector: () => null, createElementNS: () => el() };
  t.after(() => { delete globalThis.document });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = { threadId: 'a', hits: 3, ord: 7 }, b = { threadId: 'b', ord: 4 };
  commandPalette({
    el, NAME: { claude: 'Claude' }, enabled: () => ['claude'], scope: () => '', inLens: () => true,
    threads: () => [], waiting: () => [], commands: () => [], open: (thread, ord) => { opened = [thread.id, ord] },
    api: async url => ({ results: url.includes('thread=') ? [a, { ...a, ord: 5 }, { ...a, ord: 1 }] : [a, b] })
  }).show();
  const press = key => box.keydown({ key, stopPropagation() {}, preventDefault() {} });
  input.value = '周报';
  input.oninput();
  t.mock.timers.tick(180);
  await Promise.resolve();
  press('ArrowDown');
  press('ArrowDown');
  press('Enter');
  press('ArrowDown');
  await Promise.resolve();
  press('Enter');
  assert.deepEqual(opened, ['b', 4]);
});
