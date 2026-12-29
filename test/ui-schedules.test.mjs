import test from 'node:test';
import assert from 'node:assert/strict';
import { schedulesFeature } from '../web/schedules.js';

function mount(t, api) {
  const nodes = [];
  function el(tag, cls) {
    const node = {
      tag, cls, dataset: {}, value: '', append() {}, replaceChildren() {}, prepend() {},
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
  schedulesFeature({
    $: el, el, api, NAME: {}, PROVIDERS: ['codex'], notify() {},
    currentProject: () => process.cwd(), readLocal() {}, getOptions() {}, loadOptions() {}
  });
  return key => nodes.find(n => n.tag === key || n.cls === key);
}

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
