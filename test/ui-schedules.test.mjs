import test from 'node:test';
import assert from 'node:assert/strict';
import { schedulesFeature } from '../web/schedules.js';

function mount(t, api) {
  const nodes = [];
  function el(tag, cls, textContent) {
    const node = {
      tag, cls, textContent, dataset: {}, value: '', children: [],
      querySelector(selector) {
        for (const child of this.children) {
          if ('.' + child.cls === selector) return child;
          const match = child.querySelector?.(selector);
          if (match) return match;
        }
      },
      append(...xs) { this.children.push(...xs) },
      replaceChildren(...xs) { this.children = xs }, prepend() {}, add() {},
      setAttribute() {}, addEventListener() {}, focus() {},
      showModal() { this.open = true }, close() { this.open = false }
    };
    nodes.push(node);
    return node;
  }
  globalThis.document = { body: el('body') };
  globalThis.Option = class {};
  t.after(() => {
    delete globalThis.document;
    delete globalThis.Option;
  });
  const feature = schedulesFeature({
    $: el, el, api, NAME: {}, PROVIDERS: ['codex'], notify() {}, enter() {},
    currentProject: () => process.cwd(), readLocal() {}, storeLocal() {}, getOptions() {}, loadOptions() {}
  });
  return Object.assign(key => nodes.find(n => n.tag === key || n.cls === key), feature);
}

const item = {
  id: 'a', provider: 'codex', model: 'm', effort: 'high', cwd: process.cwd(),
  rule: { type: 'daily', time: '08:30' }, text: '检查项目'
};

test('修改间隔任务时按原定的下次时间预览，改间隔后重新起算', async t => {
  const now = +new Date(2026, 5, 1, 10);
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now });
  const task = { ...item, rule: { type: 'every', hours: 6 }, nextAt: now + 3600000 };
  const find = mount(t, async () => ({ schedules: [task] }));
  find.show();
  await Promise.resolve();
  find('s-acts').children[1].onclick();
  assert.match(find('s-preview').textContent, /11:00.*17:00.*23:00/);
  const hours = find('s-row').children.find(n => n.type === 'number');
  hours.value = '2';
  hours.oninput();
  assert.match(find('s-preview').textContent, /12:00.*14:00.*16:00/);
});

test('倒计时刷新保留键盘操作中的按钮并更新剩余时间', async t => {
  const now = +new Date(2026, 5, 1, 10);
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now });
  const find = mount(t, async () => ({ schedules: [{ ...item, nextAt: now + 90000 }] }));
  find.show();
  await Promise.resolve();
  const grid = find('s-grid');
  const button = grid.querySelector('.s-acts').children[0];
  assert.equal(find('s-next').textContent, '2 分钟后运行');
  t.mock.timers.tick(30000);
  assert.ok(grid.querySelector('.s-acts').children[0] === button);
  assert.equal(grid.querySelector('.s-next').textContent, '即将运行');
});

test('刷新失败后计时器不会恢复旧卡片', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let calls = 0;
  const find = mount(t, async () => {
    if (++calls > 1) throw new Error('读取失败');
    return { schedules: [item] };
  });
  find.show();
  await Promise.resolve();
  assert.equal(find('s-grid').children.length, 1);
  find.onUpdate();
  await Promise.resolve();
  assert.equal(find('s-grid').children.length, 0);
  t.mock.timers.tick(30000);
  assert.equal(find('s-grid').children.length, 0);
});

test('清空每天的时间后不能按默认时间保存', async t => {
  let saved = false;
  const find = mount(t, async () => { saved = true });
  find('s-add').onclick();
  find('textarea').value = '检查项目';
  const time = find('s-row').children[1];
  time.value = '';
  time.oninput();
  await find('form').onsubmit({ preventDefault() {} });
  assert.equal(saved, false);
});

test('修改已过期的一次性任务要重新选时间才能保存', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const past = Date.now() - 3600000;
  let saved = false;
  const find = mount(t, async (_, body, method) => {
    if (method === 'PATCH') saved = true;
    return { schedules: [{ ...item, rule: { type: 'once', at: past } }] };
  });
  find.show();
  await Promise.resolve();
  find('s-acts').children[1].onclick();
  await find('form').onsubmit({ preventDefault() {} });
  assert.equal(saved, false);
});

test('模型选项未加载时修改任务保留原强度', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let saved;
  const find = mount(t, async (_, body, method) => {
    if (method === 'PATCH') saved = body;
    return { schedules: [item] };
  });
  find.show();
  await Promise.resolve();
  find('s-acts').children[1].onclick();
  find('textarea').value = '检查测试';
  await find('form').onsubmit({ preventDefault() {} });
  assert.equal(saved.effort, 'high');
});

for (const success of [true, false]) {
  test(`上次保存${success ? '成功' : '失败'}不影响重新打开的定时弹窗`, async t => {
    const pending = Promise.withResolvers();
    const find = mount(t, () => pending.promise);
    find('s-add').onclick();
    find('textarea').value = '检查项目';
    const saving = find('form').onsubmit({ preventDefault() {} });
    assert.equal(find('s-primary').disabled, true);
    find('dialog').close();
    find('s-add').onclick();
    find('textarea').value = '另一份草稿';
    if (success) pending.resolve({});
    else pending.reject(new Error('保存失败'));
    await saving;
    assert.equal(find('dialog').open, true);
    assert.equal(find('s-err').textContent, '');
  });
}

test('只修改任务内容时保留一次性任务的准确时间', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const at = new Date(2099, 5, 1, 10, 30, 45).getTime();
  let saved;
  const find = mount(t, async (_, body, method) => {
    if (method === 'PATCH') saved = body;
    return { schedules: [{ ...item, rule: { type: 'once', at } }] };
  });
  find.show();
  await Promise.resolve();
  find('s-acts').children[1].onclick();
  find('textarea').value = '检查测试';
  await find('form').onsubmit({ preventDefault() {} });
  assert.equal(saved.rule.at, at);
});
