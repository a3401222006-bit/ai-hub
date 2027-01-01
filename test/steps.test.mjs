import test from 'node:test';
import assert from 'node:assert/strict';
import { summary, noteOf, lastError, plainError, doing, needHead, fromLive, kindOf, modelName } from '../web/steps.js';

const t = (toolName, o, x = {}) => ({ kind: 'tool', toolName, toolInput: o && JSON.stringify(o), toolStatus: 'done', ...x });
test('一段过程说成人话，同一个文件只算一次', () => {
  assert.equal(summary([t('Read', { file_path: 'C:\\a\\x.js' }), t('Read', { file_path: 'C:/a/X.js' }), t('Edit', { file_path: 'C:/a/x.js' }), t('Bash', { command: 'ls' })]).text, '修改了 x.js，运行了 1 条命令');
  assert.equal(summary([t('FileChange', { changes: [{ path: 'a/b.js' }, { path: 'a/c.js' }] })]).text, '修改了 2 个文件');
  assert.equal(summary([t('Read', { file_path: 'a' }), t('Read', { file_path: 'b' })]).text, '读取了 2 个文件');
  assert.equal(summary([{ kind: 'thinking', text: '…' }]).text, '思考了片刻');
  assert.equal(summary([t('mcp__gpt__ask_gpt', { task: 'x' })]).text, '请 GPT 帮忙');
  assert.equal(summary([t('Bash', { command: 'x' }, { toolStatus: 'failed' })]).bad, 1);
  assert.equal(summary([t('没见过的')]).text, '没见过的');
});
test('先读两个文件再改第一个，摘要写出另一个读过的文件', () => {
  assert.equal(summary([t('Read', { path: 'a.js' }), t('Read', { path: 'b.js' }), t('Edit', { path: 'a.js' })]).text, '修改了 a.js，读取了 b.js');
});
test('每一步写清对着什么，截断的记录也认得', () => {
  assert.equal(noteOf(t('CommandExecution', ['pwsh.exe', '-Command', 'git status'])), 'git status');
  assert.equal(noteOf({ toolName: 'Write', toolInput: '{"file_path":"C:\\\\a\\\\b.md","content":"没写完' }), 'b.md');
  assert.equal(noteOf(t('Bash', { command: 'cd "C:/a b" && npm test' })), 'npm test');
  assert.equal(noteOf(t('Bash', { command: 'cdrecord x; y' })), 'cdrecord x; y');
  assert.equal(noteOf(t('Grep', { pattern: 'foo' })), 'foo');
  assert.equal(noteOf({ toolName: 'Extension', toolInput: null }), '');
});
test('只有最后一步没成才露出原因', () => {
  const bad = t('Bash', { command: 'x' }, { toolStatus: 'error', toolOutput: 'Exit code 1\n找不到文件\n后面' });
  assert.equal(lastError([bad]), '找不到文件');
  assert.equal(lastError([bad, t('Bash', { command: 'y' })]), '');
});
test('直播时说正在做的那件事', () => {
  assert.equal(doing('Bash：npm test'), '正在运行测试');
  assert.equal(doing('改文件：a/style.css'), '正在编辑 style.css');
  assert.equal(doing('mcp__gemini__ask_gemini'), '正在等待 Gemini 回复');
  assert.equal(doing('工具'), '正在执行：工具');
  assert.equal(summary([fromLive({ text: 'Edit：C:/a/style.css' })]).text, '修改了 style.css');
});
test('隔久了、换人了、换型号了才重新挂头', () => {
  const a = { author: 'claude', model: 'opus', createdAt: 1000 };
  assert.equal(needHead(null, a), true);
  assert.equal(needHead(a, { ...a, createdAt: 2000 }), false);
  assert.equal(needHead(a, { ...a, createdAt: 400000 }), true);
  assert.equal(needHead(a, { ...a, model: 'sonnet' }), true);
  assert.equal(needHead(a, { ...a, author: 'codex' }), true);
  assert.equal(kindOf('list_dir'), 'look');
});
test('型号写得好认', () => {
  assert.deepEqual(['claude-opus-5-5', 'gpt-6.2-sol', 'gemini-4-neon-high', 'claude-haiku-4-5-20251001', 'sonnet'].map(modelName), ['Opus 5.5', '6.2 Sol', '4 Neon High', 'Haiku 4.5', 'Sonnet']);
});
test('系统报的错换成人话，认不出的原样留着', () => {
  assert.match(plainError('spawn C:/x/none.exe ENOENT'), /未安装/);
  assert.match(plainError('connect ECONNREFUSED 127.0.0.1:7897'), /网络/);
  assert.equal(plainError('额度用完了'), '额度用完了');
  assert.equal(plainError(null), '');
});
