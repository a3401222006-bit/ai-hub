import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const root = new URL('../', import.meta.url), read = f => fs.readFileSync(new URL(f, root), 'utf8');

test('说明里提到的图和文件都在', () => {
  const md = read('README.md');
  for (const [, f] of md.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) assert.ok(fs.existsSync(new URL(f, root)), f);
  for (const f of ['server/main.mjs', 'launcher/build.ps1', 'launcher/pack.ps1', 'SPEC.md', 'UI-PLAN.md', 'LICENSE']) assert.ok(fs.existsSync(new URL(f, root)), f);
});
test('各语言说明用自己语言的图，图都在', () => {
  const dir = new URL('docs/i18n/', root), files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  assert.equal(files.length, 9);
  for (const f of files) {
    const lang = f.slice(7, -3), pics = [...read('docs/i18n/' + f).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m => m[1]);
    assert.deepEqual(pics, [lang === 'en' ? 'demo.en.gif' : 'compare.' + lang + '.jpg', 'board.' + lang + '.jpg'], f);
    for (const p of pics) assert.ok(fs.existsSync(new URL(p, dir)), p);
  }
});
test('说明里的安装命令和报到页给的一样', () => {
  const md = read('README.md');
  for (const [, cmd] of read('server/health.mjs').matchAll(/'((?:npm|winget) install [^']+)'/g)) if (!cmd.includes('Git.Git')) assert.ok(md.includes(cmd), cmd);
});
test('仓库里没有谁的个人目录', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(f => /\.(m?js|md|css|html|cs|ps1|cmd|json|sql)$/.test(f));
  for (const f of files) {
    const hit = /C:[\\/]+Users[\\/]+(?!me\b|you\b|test\b|x\b|a\b|你)[\w.-]+/i.exec(read(f));
    assert.equal(hit, null, f + ' ' + hit?.[0]);
  }
});
