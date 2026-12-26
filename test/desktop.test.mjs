import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { inApp, ask, quotePaths } = await import('../web/desktop.js');

test('普通浏览器里不认作软件窗口，叫外壳也不出错', () => {
  assert.equal(inApp, false);
  assert.doesNotThrow(() => ask('theme', { bg: '#000000' }));
});
test('拖进来的路径带空格就加引号', () => {
  assert.equal(quotePaths(['C:\\a\\b.txt', 'C:\\我的 文件\\c.md']), 'C:\\a\\b.txt "C:\\我的 文件\\c.md" ');
});
test('网页会叫的，外壳都认；外壳会说的，网页都听', () => {
  const shell = fs.readFileSync(new URL('../launcher/launcher.cs', import.meta.url), 'utf8');
  const web = ['app', 'settings', 'panel', 'arrivals', 'desktop'].map(f => fs.readFileSync(new URL('../web/' + f + '.js', import.meta.url), 'utf8')).join('\n');
  const known = new Set([...shell.matchAll(/case "([a-z]+)":/g)].map(m => m[1])), asked = [...web.matchAll(/\bask\('([a-z]+)'|cmd: '([a-z]+)'/g)].map(m => m[1] || m[2]);
  assert.ok(asked.length > 6);
  for (const cmd of asked) assert.ok(known.has(cmd), cmd);
  const heard = new Set([...web.matchAll(/\bon\('([a-z]+)'/g)].map(m => m[1]));
  for (const [, event] of shell.matchAll(/@event = "([a-z]+)"/g)) assert.ok(heard.has(event), event);
});
test('外壳不接收要执行的命令，只认自己的网址', () => {
  const shell = fs.readFileSync(new URL('../launcher/launcher.cs', import.meta.url), 'utf8');
  assert.match(shell, /if \(!Ours\(e\.Source\)\) return;/);
  assert.match(shell, /AreHostObjectsAllowed = false/);
});
