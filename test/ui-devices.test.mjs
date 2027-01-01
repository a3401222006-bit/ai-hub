import test from 'node:test';
import assert from 'node:assert/strict';
import { devicesUi } from '../web/devices.js';
import { hostsUi } from '../web/hosts.js';

function el(tag, className, textContent) {
  return {
    tag, className, textContent, dataset: {}, children: [], value: '',
    append(...nodes) {
      for (const n of nodes) {
        n.parentNode = this;
        this.children.push(n);
        if (this.tag === 'select' && !this.value) this.value = n.value;
      }
    },
    replaceChildren(...nodes) { this.children = []; this.append(...nodes) },
    setAttribute(key, value) { this[key] = value },
    showModal() { this.open = true }, close() { this.open = false },
    reset() {}, before() {},
    set innerHTML(value) { assert.fail(value) }
  };
}
function all(node) { return [node, ...node.children.flatMap(all)] }
const find = (node, text) => all(node).find(n => n.textContent === text);
const tag = (node, name) => all(node).find(n => n.tag === name);
function mount(t, factory, api) {
  const body = el('body'), section = el('section'), events = {};
  const addEventListener = (name, fn) => { events[name] = fn };
  for (const [key, value] of Object.entries({ document: { body, addEventListener, createDocumentFragment: () => el('fragment') }, window: { addEventListener } })) {
    const old = globalThis[key];
    globalThis[key] = value;
    t.after(() => { if (old === undefined) delete globalThis[key]; else globalThis[key] = old });
  }
  const ui = factory({ api, el, $: () => el('button') });
  ui.panel(section, shown => { section.hidden = !shown });
  return { ui, section, events, dialog: tag(body, 'dialog') };
}
const base = { on: true, listening: ['100.64.1.2:4790'], devices: [], pending: [], pairingUntil: 0 };

test('关闭和移除前先确认，添加设备可以提前结束', async t => {
  const calls = [], state = { ...base, devices: [{ name: 'Mac', id: 'd1', kind: 'hub', level: 'view', lastAt: Date.now() }] };
  const { ui, section } = mount(t, devicesUi, async (...args) => { calls.push(args); return state });
  await ui.refresh();
  t.after(() => delete globalThis.confirm);
  globalThis.confirm = () => false;
  await tag(section, 'input').onchange();
  await find(section, '移除').onclick();
  assert.equal(calls.filter(c => c[2]).length, 0);
  globalThis.confirm = message => message.includes('断开');
  await tag(section, 'input').onchange();
  assert.deepEqual(calls.at(-1), ['/api/devices', { on: false }, 'POST']);
  await find(section, '移除').onclick();
  assert.deepEqual(calls.at(-1), ['/api/devices/d1/remove', {}, 'POST']);
  await find(section, '添加设备').onclick();
  assert.deepEqual(calls.at(-1)[1], { pairing: true });
  ui.update({ ...base, pairingUntil: Date.now() + 600000 });
  await find(section, '提前结束').onclick();
  assert.deepEqual(calls.at(-1)[1], { pairing: false });
});

test('申请同时显示在设置和主界面，名字按文字显示，默认拒绝', async t => {
  const calls = [], { ui, section, dialog } = mount(t, devicesUi, async (...args) => { calls.push(args); return base });
  await ui.refresh();
  const p = { id: 'd2', address: '100.64.1.3', name: '<img onerror=alert(1)>', code: '012345', expiresAt: Date.now() + 30000 };
  for (const [label, action] of [['同意', 'approve'], ['拒绝', 'deny']]) {
    ui.update({ ...base, pending: [p], pairingUntil: p.expiresAt });
    assert.equal(dialog.open, true);
    for (const root of [section, dialog]) {
      assert.ok(find(root, p.name));
      assert.ok(find(root, p.code));
      assert.equal(tag(root, 'img'), undefined);
    }
    assert.equal(find(dialog, '拒绝').autofocus, true);
    await find(dialog, label).onclick();
    assert.deepEqual(calls.at(-1), ['/api/devices/d2/' + action, action === 'approve' ? { level: 'chat' } : {}, 'POST']);
    assert.equal(dialog.open, false);
  }
  ui.update({ ...base, pending: [p] });
  ui.update({ ...base, pending: [{ ...p, expiresAt: Date.now() }] });
  assert.equal(dialog.open, false);
});

test('远程 403 隐藏两个分区', async t => {
  for (const factory of [devicesUi, hostsUi]) {
    const { ui, section } = mount(t, factory, async () => { throw Object.assign(Error(), { status: 403 }) });
    await ui.refresh();
    assert.equal(section.hidden, true);
  }
});

test('默认连总管，核对六位数，回到页面和恢复联网只敲总管', async t => {
  const calls = [], h = { id: 'h1', kind: 'hub', name: '家', target: '100.64.1.2', state: 'pairing', code: '001234' };
  const { ui, section, events } = mount(t, hostsUi, async (...args) => {
    calls.push(args);
    return { hosts: args[1] ? [h] : [] };
  });
  await ui.refresh();
  const form = tag(section, 'form'), inputs = all(form).filter(n => n.tag === 'input');
  assert.equal(inputs[2].parentNode.hidden, true);
  inputs[0].value = h.target + ':4790'; inputs[1].value = h.name;
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(calls.at(-2), ['/api/hosts', { kind: 'hub', target: h.target, name: h.name }, 'POST']);
  assert.equal(calls.at(-1)[0], '/api/hosts/h1/connect');
  assert.ok(find(section, h.code));
  assert.ok(find(section, '算了'));
  ui.update({ hosts: [{ ...h, state: 'connected' }, { ...h, id: 'h2', kind: 'ssh', state: 'off' }] });
  assert.equal(find(section, '停掉那边的后台'), undefined);
  document.hidden = true; events.visibilitychange();
  document.hidden = false; events.visibilitychange(); events.online();
  assert.deepEqual(calls.filter(c => c[0].endsWith('/poke')), Array(2).fill(['/api/hosts/h1/poke', {}, 'POST']));
});

test('主机刷新晚到时保留推送的配对码', async t => {
  const pending = Promise.withResolvers();
  const { ui, section } = mount(t, hostsUi, () => pending.promise);
  const h = { id: 'h1', kind: 'hub', name: '家', target: '100.64.1.2' };
  ui.update({ hosts: [{ ...h, state: 'pairing', code: '001234' }] });
  pending.resolve({ hosts: [{ ...h, state: 'checking' }] });
  await pending.promise;
  assert.ok(find(section, '001234'));
});

test('同时添加机器时只连接自己刚加的那台', async t => {
  const calls = [], hosts = ['mac', 'linux'].map(target => ({ id: 'h' + target, target, name: target, state: 'off' }));
  const { section } = mount(t, hostsUi, async (path, body) => {
    calls.push(path);
    return { hosts: body ? hosts : [] };
  });
  const form = tag(section, 'form');
  tag(section, 'select').value = 'ssh';
  tag(form, 'input').value = 'linux';
  await form.onsubmit({ preventDefault() {} });
  assert.equal(calls.at(-1), '/api/hosts/hlinux/connect');
});

test('连接响应晚到时保留推送的配对码', async t => {
  const pending = Promise.withResolvers(), h = { id: 'h1', name: '家', state: 'off' };
  let hosts = [h];
  const { section, ui } = mount(t, hostsUi, async (path, body) => body ? pending.promise : { hosts });
  await Promise.resolve();
  const click = find(section, '连接').onclick();
  hosts = [{ ...h, state: 'pairing', code: '001234' }];
  ui.update({ hosts });
  pending.resolve({ hosts: [{ ...h, state: 'checking' }] });
  await click;
  assert.ok(find(section, '001234'));
});

test('加完 SSH 后回到默认总管方式，隐藏端口并更新地址提示', async t => {
  const { section } = mount(t, hostsUi, async () => ({ hosts: [] }));
  const kind = tag(section, 'select'), form = tag(section, 'form');
  const [target, , port] = all(form).filter(n => n.tag === 'input');
  kind.value = 'ssh';
  kind.onchange();
  target.value = 'me@mac';
  form.reset = () => { target.value = '' };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(kind.value, 'hub');
  assert.equal(port.parentNode.hidden, true);
  assert.equal(target.placeholder, '100.开头的地址');
});
