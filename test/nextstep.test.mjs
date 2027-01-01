import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep } from '../web/nextstep.js';

const wrap = (input, id = 'w1', ord = 2) => ({
  id, ord, kind: 'tool', author: 'claude',
  toolName: 'mcp__ccd_turn__wrap_up',
  toolInput: typeof input === 'string' ? input : JSON.stringify(input)
});
const msg = (author, text, ord = 1, id = 'm' + ord) => ({ id, ord, kind: 'message', author, text });

test('nextStep：正常解析 wrap_up 并保留应用动作与自定义动作', () => {
  const res = nextStep([
    msg('user', '帮我改一下', 1),
    wrap({
      recap: '  已经修好了样式问题。 ',
      ask: ' 要不要现在提交？ ',
      actions: [
        { action: 'commit', label: '忽略我' },
        { label: '  先看 diff  ' },
        { action: 'create_pr' },
        { action: 'verify' },
        { label: '第五个会被裁掉' }
      ]
    }, 'w10', 2),
    msg('claude', '改好了', 3)
  ]);
  assert.deepEqual(res, {
    id: 'w10',
    recap: '已经修好了样式问题。',
    ask: '要不要现在提交？',
    actions: [
      { label: '提交这次改动', text: '提交这次改动', action: 'commit' },
      { label: '先看 diff', text: '先看 diff', action: '' },
      { label: '创建 PR', text: '创建 PR', action: 'create_pr' },
      { label: '在界面里实际验证一遍', text: '在界面里实际验证一遍', action: 'verify' }
    ]
  });
});

test('nextStep：全部内置动作都按表映射，archive / new_session / 不认识的跳过', () => {
  const mapped = nextStep([wrap({
    ask: '选一个',
    actions: [
      { action: 'archive' },
      { action: 'merge' },
      { action: 'new_session' },
      { action: 'fix_ci' },
      { action: 'unknown_op' },
      { action: 'address_comments' },
      { action: 'resolve_conflicts' }
    ]
  })]);
  assert.deepEqual(mapped.actions, [
    { label: '合并这个 PR', text: '合并这个 PR', action: 'merge' },
    { label: '修复未通过的检查', text: '修复未通过的检查', action: 'fix_ci' },
    { label: '处理评审意见', text: '处理评审意见', action: 'address_comments' },
    { label: '解决合并冲突', text: '解决合并冲突', action: 'resolve_conflicts' }
  ]);
});

test('nextStep：坏 JSON、用户新话在后、recap/ask 都空均返回 null', () => {
  assert.equal(nextStep([wrap('{bad json')]), null);
  assert.equal(nextStep([wrap('[]')]), null);
  assert.equal(nextStep([wrap({ recap: 'done', ask: 'ok?' }, 'w1', 1), msg('user', '继续', 2)]), null);
  assert.equal(nextStep([wrap({ recap: '   ', ask: '', actions: [{ label: '好' }] })]), null);
  assert.equal(nextStep([]), null);
});

test('nextStep：超长裁掉、非字符串忽略、没有 ask 仍返回对象且 actions 可为空', () => {
  const res = nextStep([wrap({
    recap: '测'.repeat(700),
    ask: '问'.repeat(250),
    actions: ['bad', null, { label: '   ' }, { label: '字'.repeat(80) }]
  }, 'w2')]);
  assert.equal([...res.recap].length, 600);
  assert.equal([...res.ask].length, 200);
  assert.equal(res.actions.length, 1);
  assert.equal([...res.actions[0].label].length, 60);
  assert.equal(res.actions[0].text, res.actions[0].label);

  const onlyRecap = nextStep([wrap({ recap: '只做了总结', ask: 123, actions: [{ action: 'archive' }] }, 'w3')]);
  assert.deepEqual(onlyRecap, { id: 'w3', recap: '只做了总结', ask: '', actions: [] });
});

test('后面又接着干活了，旧框作废', () => {
  const box = { id: 'w', kind: 'tool', author: 'claude', toolName: 'mcp__ccd_turn__wrap_up', toolInput: '{"ask":"改吗？","actions":[{"label":"编辑"}]}' };
  assert.ok(nextStep([box, { kind: 'message', author: 'claude', text: '完成' }]));
  assert.equal(nextStep([box, { kind: 'tool', author: 'claude', toolName: 'Bash', toolInput: '{}' }]), null);
});
