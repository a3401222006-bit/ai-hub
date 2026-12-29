import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeStatus, currentStep, shouldShowTodo } from '../web/todo.js';

const item = (text, status) => ({ text, status });

test('normalizeStatus：常见状态与未知状态归一', () => {
  assert.equal(normalizeStatus('done'), 'done');
  assert.equal(normalizeStatus('completed'), 'done');
  assert.equal(normalizeStatus(' DONE '), 'done');
  assert.equal(normalizeStatus('doing'), 'doing');
  assert.equal(normalizeStatus('in_progress'), 'doing');
  assert.equal(normalizeStatus('running'), 'doing');
  assert.equal(normalizeStatus('todo'), 'todo');
  assert.equal(normalizeStatus('unknown'), 'todo');
  assert.equal(normalizeStatus(''), 'todo');
  assert.equal(normalizeStatus(null), 'todo');
  assert.equal(normalizeStatus(undefined), 'todo');
  assert.equal(normalizeStatus(123), 'todo');
});

test('currentStep：空清单、只有 doing、没有 doing、全完成、未知状态', () => {
  assert.equal(currentStep([]), 0);
  assert.equal(currentStep(null), 0);
  assert.equal(currentStep([item('改代码', 'doing')]), 1);
  assert.equal(currentStep([item('读代码', 'done'), item('改代码', 'doing'), item('跑测试', 'todo')]), 2);
  assert.equal(currentStep([item('一', 'todo'), item('二', 'todo')]), 1);
  assert.equal(currentStep([item('一', 'done'), item('二', 'todo'), item('三', 'todo')]), 2);
  assert.equal(currentStep([item('一', 'done'), item('二', 'done'), item('三', 'done')]), 3);
  assert.equal(currentStep([item('一', 'done'), item('二', 'mystery')]), 2);
});

test('shouldShowTodo：空清单和全完成', () => {
  assert.equal(shouldShowTodo({ items: [], at: 200, running: true, lastUserAt: 100, now: 300 }), false);
  assert.equal(shouldShowTodo({ items: [], at: 200, running: false, lastUserAt: 100, now: 300 }), false);
  const allDone = [item('一', 'done'), item('二', 'done')];
  assert.equal(shouldShowTodo({ items: allDone, at: 200, running: false, lastUserAt: 100, now: 300 }), false);
  assert.equal(shouldShowTodo({ items: allDone, at: 200, running: true, lastUserAt: 100, now: 300 }), true);
});

test('shouldShowTodo：只有 doing、没有 doing、未知状态', () => {
  const onlyDoing = [item('一', 'doing')];
  assert.equal(shouldShowTodo({ items: onlyDoing, at: 200, running: true, lastUserAt: 100, now: 300 }), true);
  assert.equal(shouldShowTodo({ items: onlyDoing, at: 200, running: false, lastUserAt: 100, now: 300 }), true);
  assert.equal(shouldShowTodo({ items: onlyDoing, at: 100, running: false, lastUserAt: 100, now: 300 }), true);

  const noDoing = [item('一', 'done'), item('二', 'todo')];
  assert.equal(shouldShowTodo({ items: noDoing, at: 200, running: false, lastUserAt: 100, now: 300 }), true);
  assert.equal(shouldShowTodo({ items: noDoing, at: null, running: false, lastUserAt: null, now: 300 }), true);

  const unknown = [item('一', 'done'), item('二', 'weird')];
  assert.equal(shouldShowTodo({ items: unknown, at: 200, running: false, lastUserAt: 100, now: 300 }), true);
});

test('shouldShowTodo：旧清单不显示', () => {
  const unfinished = [item('一', 'done'), item('二', 'doing')];
  assert.equal(shouldShowTodo({ items: unfinished, at: 99, running: false, lastUserAt: 100, now: 3e7 }), false);
  assert.equal(shouldShowTodo({ items: unfinished, at: null, running: false, lastUserAt: 100, now: 3e7 }), false);
  assert.equal(shouldShowTodo({ items: [item('一', 'todo')], at: 50, running: false, lastUserAt: 100, now: 3e7 }), false);
});
